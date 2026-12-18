"""🧬 Clone Mode (Auto-Slice V2V) · v3 P6.5

ตัดวิดีโอต้นแบบเป็นชิ้นละไม่เกิน 6 วิ → เรนเดอร์ทีละชิ้นเป็นงานปกติของคิว (1 ชิ้น = 1 งาน = 1 ช็อต
Draft 864×480 และล้าง VRAM หลังจบทุกช็อตตามระบบเดิม) → เลือก Take ต่อชิ้น → ต่อกลับเป็น MP4 เดียว

แผนงาน 1 ไฟล์ = WORK_DIR/clone_plans/<id>.json · ชิ้นวิดีโอ = refmods/_clone/<id>/cNN.mp4
("_" นำหน้า = ไม่โผล่ในรายการไฟล์อ้างอิงของหน้าเว็บ เหมือน _v2v/)

Global Style & Override (ไม่บังคับ, ซ่อนไว้ตั้งต้น)
  global.prompt       ต่อท้ายพรอมต์ของทุกชิ้น (โทนสี แสง สไตล์)
  global.refs.prop    ภาพสิ่งของ  → <Picture 2>
  global.refs.background ภาพฉาก   → <Picture 3> (หรือ 2 ถ้าไม่มี prop)
  <Picture 1> = ใบหน้า (face) เสมอ
Per-chunk override: chunks[i].prompt_override แทนพรอมต์ของชิ้น · chunks[i].refs_override ทับภาพ global เฉพาะชิ้น
("" = ไม่ใช้ภาพนั้นในชิ้นนี้ · ไม่ส่ง/None = ใช้ของ global) · Re-roll ชิ้นเดียวไม่แตะ global

ฟังก์ชันด้านบนเป็นฟังก์ชันล้วน (ทดสอบได้โดยไม่ต้องมี ffmpeg / ComfyUI)
"""
from __future__ import annotations

import json
import math
import os
import re
import shutil
import subprocess
import tempfile
import threading
import time
import uuid

CHUNK_SECONDS = 6.0          # กติกาโปรเจกต์: ตัวร่าง 6 วิ
MAX_SECONDS = 180.0          # วิดีโอต้นแบบยาวสุด 3 นาที (30 ชิ้น)
MIN_SECONDS = 1.0
MIN_TAIL = 0.5               # เศษท้ายสั้นกว่านี้ไม่ทำเป็นชิ้น
DRAFT = (864, 480)           # กติกาโปรเจกต์: ตัวร่าง 864×480 (แนวตั้ง = 480×864)
FPS = 24
REF_ROLES = ("prop", "background")
MAX_TAKES = 12
IMAGE_EXT = (".png", ".jpg", ".jpeg", ".webp")
VIDEO_EXT = (".mp4", ".mov", ".webm", ".mkv")
ENGINES = {
    # h3 = MiniMax H3 Ref2VA: ชิ้นวิดีโอเป็น <Video 1> + ภาพ <Picture 1..3> (รองรับ Global Asset ครบ)
    "h3": {"preset": "h3_ref2va_singularity_turbo", "refs": True},
    # vace = Wan 2.1 VACE: คุมการเคลื่อนไหวด้วยเส้นขอบ + ภาพหน้า 1 ภาพ (Prop/ฉากใช้ได้แค่ทางพรอมต์)
    "vace": {"preset": "wan21_vace_1_3b_v2v", "refs": False},
}
LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
PENDING = ("waiting", "queued", "running")   # waiting = รอชิ้นก่อนหน้าเสร็จ (Chain Last Frame)


# ---------------------------------------------------------------- ฟังก์ชันล้วน
def plan_chunks(duration: float, chunk: float = CHUNK_SECONDS) -> list[list[float]]:
    """ตัดทีละ chunk วิ (≤ 6) เก็บเศษท้ายเป็นชิ้นสั้นกว่า: 30 วิ → 5×6 · 33 วิ → 6+6+6+6+6+3
    เศษท้ายสั้นกว่า MIN_TAIL วิ (เช่น 0.1 วิจากการปัดเฟรม) ถูกตัดทิ้ง เพราะสั้นเกินกว่าโมเดลจะเรนเดอร์ได้"""
    d = float(duration or 0)
    if d < MIN_SECONDS:
        raise ValueError(f"วิดีโอต้นแบบสั้นเกินไป (ต้องยาวอย่างน้อย {MIN_SECONDS:g} วิ)")
    if d > MAX_SECONDS + 0.05:
        raise ValueError(f"วิดีโอต้นแบบยาวเกิน {MAX_SECONDS:g} วิ ตัดให้สั้นลงก่อน")
    chunk = min(max(float(chunk or CHUNK_SECONDS), 2.0), CHUNK_SECONDS)
    out, a = [], 0.0
    while d - a > 1e-6:
        b = min(a + chunk, d)
        if b - a < MIN_TAIL and out:
            break
        out.append([round(a, 3), round(b, 3)])
        a = b
    return out


def chunk_name(i: int) -> str:
    return f"chunk_{i + 1:02d}.mp4"


def draft_size(src_size) -> tuple[int, int]:
    """ขนาดตัวร่างตามทิศของต้นฉบับ: แนวนอน 864×480 · แนวตั้ง 480×864"""
    w, h = (src_size or DRAFT)
    return DRAFT if w >= h else (DRAFT[1], DRAFT[0])


def take_letter(k: int) -> str:
    k = int(k)
    return LETTERS[k] if 0 <= k < len(LETTERS) else str(k + 1)


def clean_text(v, n: int = 2000) -> str:
    return re.sub(r"[ \t]+", " ", str(v or "")).strip()[:n]


def chunk_refs(global_refs: dict | None, override: dict | None) -> dict:
    """ภาพ Prop / ฉาก ที่ใช้จริงของชิ้นนี้: override ทับ global ทีละช่อง ("" = ปิดช่องนั้นเฉพาะชิ้นนี้)"""
    g = global_refs or {}
    o = override if isinstance(override, dict) else {}
    out = {}
    for r in REF_ROLES:
        v = o[r] if r in o and o[r] is not None else g.get(r)
        if v:
            out[r] = str(v)
    return out


def characters_for(face: str, refs: dict) -> list[dict]:
    """ลำดับภาพที่ส่งเข้าโมเดล = เลข <Picture n>: face=1 · prop · background (เลขต่อกันไม่เว้นช่อง)"""
    out = [{"name": "face", "image": face, "strength": 1.0}] if face else []
    for r, name in (("prop", "prop"), ("background", "scene")):
        if refs.get(r):
            out.append({"name": name, "image": refs[r], "strength": 1.0})
    return out


def chain_on(plan: dict, i: int) -> bool:
    """Chain Last Frame ของชิ้น i (ชิ้นแรกไม่มีชิ้นก่อน = ปิดเสมอ)"""
    if i <= 0:
        return False
    v = plan["chunks"][i].get("chain")
    return bool(plan.get("chain_default", True)) if v is None else bool(v)


def compose_prompt(chunk: dict, global_prompt: str = "", refs: dict | None = None, engine: str = "h3",
                   has_face: bool = True) -> str:
    """พรอมต์ของชิ้น = คำสั่งโคลน (ตามภาพที่ใช้จริง) + (override ของชิ้น หรือ พรอมต์ชิ้น) + Global Prompt Override"""
    refs = refs or {}
    body = clean_text(chunk.get("prompt_override")) or clean_text(chunk.get("prompt"))
    g = clean_text(global_prompt)
    head = []
    if engine == "h3":
        head.append("Re-enact the exact motion, timing and camera of <Video 1>.")
        n = 1
        if has_face:
            head.append("<Picture 1> is the main character; keep the face identical to <Picture 1>.")
            n = 2
        if refs.get("prop"):
            head.append(f"<Picture {n}> is the key prop held or used in the scene.")
            n += 1
        if refs.get("background"):
            head.append(f"The setting and background match <Picture {n}>.")
    else:
        head.append("Follow the motion of the reference video.")
    return " ".join(x for x in (" ".join(head), body, g) if x).strip()


def build_request(plan: dict, i: int, seed: int | None = None, first_frame: str | None = None) -> dict:
    """คำขอของคิวงานเดิม (jobs.submit) สำหรับชิ้นที่ i · 1 ชิ้น = 1 ช็อต ⇒ ล้าง VRAM ทุกชิ้นตามระบบเดิม"""
    ch = plan["chunks"][i]
    eng = ENGINES.get(plan.get("engine")) or ENGINES["h3"]
    refs = chunk_refs((plan.get("global") or {}).get("refs"), ch.get("refs_override"))
    face = plan.get("face") or ""
    w, h = plan.get("size") or DRAFT
    seconds = round(float(ch["end"]) - float(ch["start"]), 3)
    prompt = compose_prompt(ch, (plan.get("global") or {}).get("prompt", ""), refs if eng["refs"] else {},
                            plan.get("engine", "h3"), bool(face))
    req = {"preset": plan.get("preset") or eng["preset"], "name": f"{plan['name']}_c{i + 1:02d}",
           "width": w, "height": h, "upscale": "off", "concat": False, "free_vram_each_shot": True,
           "shots": [{"prompt": prompt, "seconds": seconds, "chain": False, **({"first_frame": first_frame} if first_frame else {})}],
           "clone": {"plan": plan["id"], "chunk": i}}
    if seed:
        req["seed"] = int(seed)
    if eng["refs"]:
        req["characters"] = characters_for(face, refs)
        req["ref_videos"] = [ch["file"]]
        req["render"] = {"audio_mode": "generate"}
    else:
        req["control"] = {"video": ch["file"], "type": "canny", "reference": face or None}
    return req


def selected_take(ch: dict) -> dict | None:
    takes = [t for t in ch.get("takes") or [] if t.get("file")]
    if not takes:
        return None
    k = ch.get("selected")
    if isinstance(k, int) and 0 <= k < len(ch.get("takes") or []) and (ch["takes"][k] or {}).get("file"):
        return ch["takes"][k]
    return takes[-1]


def join_list(plan: dict, upscaled: bool = True) -> list[str]:
    """ไฟล์ที่จะต่อ ตามลำดับชิ้น (Take ที่เลือก ไม่เลือก = Take ล่าสุดที่เสร็จ · มีไฟล์ Upscale = ใช้ไฟล์นั้น)
    ขาดชิ้นไหน = ValueError"""
    out, miss = [], []
    for i, ch in enumerate(plan.get("chunks") or []):
        t = selected_take(ch)
        if t:
            out.append((upscaled and t.get("upscaled")) or t["file"])
        else:
            miss.append(str(i + 1))
    if miss:
        raise ValueError("ยังไม่มีผลเรนเดอร์ของชิ้นที่ " + ", ".join(miss))
    return out


def summary(plan: dict) -> dict:
    chunks = plan.get("chunks") or []
    done = sum(1 for c in chunks if selected_take(c))
    running = sum(1 for c in chunks for t in c.get("takes") or [] if t.get("status") in PENDING)
    return {"id": plan["id"], "name": plan["name"], "source": plan["source"], "duration": plan["duration"],
            "chunks": len(chunks), "done": done, "running": running, "joined": (plan.get("joined") or {}).get("file"),
            "updated_at": plan.get("updated_at"), "engine": plan.get("engine")}


# ---------------------------------------------------------------- ffmpeg
def media_duration(path: str) -> float:
    try:
        r = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path],
                           capture_output=True, text=True, timeout=30)
        return float(r.stdout.strip() or 0)
    except (OSError, ValueError, subprocess.SubprocessError):
        return 0.0


def video_size(path: str) -> tuple[int, int] | None:
    try:
        r = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height",
                            "-of", "csv=p=0:s=x", path], capture_output=True, text=True, timeout=30)
        w, h = r.stdout.strip().split("\n")[0].split("x")[:2]
        return int(w), int(h)
    except (OSError, ValueError, subprocess.SubprocessError):
        return None


def slice_chunk(src: str, dst: str, start: float, end: float, size: tuple[int, int]) -> None:
    """ตัด 1 ชิ้น → 24 fps ครอปเข้าขนาดตัวร่าง (เขียนดิสก์เครื่องก่อน แล้วย้ายเข้า Drive)"""
    w, h = size
    tmp = os.path.join(tempfile.gettempdir(), f"rmb_clone_{uuid.uuid4().hex[:6]}.mp4")
    vf = f"fps={FPS},scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h},setsar=1"
    args = ["ffmpeg", "-y", "-loglevel", "error", "-ss", f"{start:.3f}", "-i", src, "-t", f"{end - start:.3f}",
            "-vf", vf, "-c:v", "libx264", "-crf", "16", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k", tmp]
    r = subprocess.run(args, capture_output=True, text=True, timeout=600)
    if r.returncode != 0 or not os.path.exists(tmp):
        raise RuntimeError("ตัดวิดีโอไม่สำเร็จ: " + (r.stderr or "")[-300:])
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    shutil.move(tmp, dst)


def last_frame(video: str, dst: str) -> None:
    """เฟรมสุดท้ายของ Take → PNG (ใช้เป็นเฟรมแรกของชิ้นถัดไปเมื่อเปิด Chain Last Frame)"""
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    tmp = dst + ".part.png"
    r = subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-sseof", "-0.25", "-i", video, "-update", "1",
                        "-frames:v", "1", tmp], capture_output=True, text=True, timeout=120)
    if r.returncode != 0 or not os.path.exists(tmp):
        if os.path.exists(tmp):
            os.remove(tmp)
        raise RuntimeError("ดึงเฟรมสุดท้ายไม่สำเร็จ: " + (r.stderr or "")[-200:])
    os.replace(tmp, dst)


def mux_source_audio(video: str, src: str, start: float, out: str) -> None:
    """แทนเสียงของไฟล์ที่ต่อแล้วด้วยเสียงต้นฉบับ (ช่วงเดียวกัน) ไม่เข้ารหัสภาพใหม่"""
    tmp = out + ".part.mp4"
    args = ["ffmpeg", "-y", "-loglevel", "error", "-i", video, "-ss", f"{start:.3f}", "-i", src,
            "-map", "0:v:0", "-map", "1:a:0?", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest",
            "-movflags", "+faststart", tmp]
    r = subprocess.run(args, capture_output=True, text=True, timeout=600)
    if r.returncode != 0 or not os.path.exists(tmp):
        if os.path.exists(tmp):
            os.remove(tmp)
        raise RuntimeError("ใส่เสียงต้นฉบับไม่สำเร็จ: " + (r.stderr or "")[-300:])
    os.replace(tmp, out)


# ---------------------------------------------------------------- ที่เก็บแผน
class ClonePlans:
    """แผน Clone Mode บน Drive: WORK_DIR/clone_plans/<id>.json (เขียนแบบ atomic)"""

    def __init__(self, work_dir: str, input_dir: str):
        self.dir = os.path.join(work_dir, "clone_plans")
        self.input_dir = input_dir
        self.lock = threading.Lock()

    @staticmethod
    def key(v) -> str:
        return re.sub(r"[^\w\-]+", "", str(v or ""))[:40]

    def path(self, pid: str) -> str:
        return os.path.join(self.dir, self.key(pid) + ".json")

    def get(self, pid: str) -> dict | None:
        try:
            with open(self.path(pid), encoding="utf-8") as fh:
                d = json.load(fh)
            return d if isinstance(d, dict) and d.get("chunks") is not None else None
        except (OSError, ValueError):
            return None

    def save(self, plan: dict) -> dict:
        os.makedirs(self.dir, exist_ok=True)
        plan["updated_at"] = time.time()
        p = self.path(plan["id"])
        tmp = f"{p}.{uuid.uuid4().hex[:6]}.part"
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(plan, fh, ensure_ascii=False, indent=1)
        os.replace(tmp, p)
        return plan

    def list(self) -> list[dict]:
        out = []
        if os.path.isdir(self.dir):
            for f in os.listdir(self.dir):
                if f.endswith(".json"):
                    p = self.get(f[:-5])
                    if p:
                        out.append(summary(p))
        return sorted(out, key=lambda x: -(x.get("updated_at") or 0))

    # -------- ตรวจไฟล์ใน refmods/
    def ref(self, rel, exts) -> str:
        rel = str(rel or "").strip().lstrip("/")
        if not rel:
            return ""
        root = os.path.realpath(self.input_dir)
        p = os.path.realpath(os.path.join(root, rel))
        if not p.startswith(root + os.sep) or not os.path.isfile(p) or not p.lower().endswith(exts):
            raise ValueError(f"ไม่พบไฟล์ refmods/{rel}")
        return os.path.relpath(p, root).replace(os.sep, "/")

    def create(self, source: str, face: str = "", name: str = "", engine: str = "h3", chunk: float = CHUNK_SECONDS,
               audio: str = "source", chain: bool = True) -> dict:
        src_rel = self.ref(source, VIDEO_EXT)
        if not src_rel:
            raise ValueError("เลือกวิดีโอต้นแบบก่อน")
        face_rel = self.ref(face, IMAGE_EXT)
        engine = engine if engine in ENGINES else "h3"
        if engine == "h3" and not face_rel:
            raise ValueError("เลือกภาพใบหน้า (Picture 1) ก่อน")
        src = os.path.join(self.input_dir, src_rel)
        dur = media_duration(src)
        ranges = plan_chunks(dur, chunk)
        size = draft_size(video_size(src))
        pid = time.strftime("%y%m%d") + "_" + uuid.uuid4().hex[:6]
        nm = re.sub(r"[^\w\-]+", "_", name or os.path.splitext(os.path.basename(src_rel))[0]).strip("_")[:40] or "clone"
        chunks = []
        for i, (a, b) in enumerate(ranges):
            rel = f"_clone/{pid}/{chunk_name(i)}"
            slice_chunk(src, os.path.join(self.input_dir, rel), a, b, size)
            chunks.append({"i": i, "start": a, "end": b, "file": rel, "prompt": "", "prompt_override": "",
                           "refs_override": None, "chain": None, "takes": [], "selected": None, "approved": False})
        plan = {"id": pid, "name": f"clone_{nm}", "source": src_rel, "duration": round(dur, 3), "size": list(size),
                "engine": engine, "preset": ENGINES[engine]["preset"], "face": face_rel,
                "audio": audio if audio in ("source", "ai") else "source", "chunk_seconds": float(chunk or CHUNK_SECONDS),
                "chain_default": bool(chain), "global": {"prompt": "", "refs": {}}, "chunks": chunks, "joined": None,
                "created_at": time.time()}
        with self.lock:
            return self.save(plan)

    def update(self, pid: str, body: dict) -> dict:
        """แก้ Global / ใบหน้า / เสียง / Chain / ชิ้น · ภาพทุกภาพต้องอยู่ใน refmods/ · ส่งเฉพาะช่องที่แก้"""
        with self.lock:
            plan = self.get(pid)
            if not plan:
                raise KeyError("ไม่พบแผน Clone นี้")
            if "face" in body:
                f = self.ref(body.get("face"), IMAGE_EXT)
                if plan.get("engine") == "h3" and not f:
                    raise ValueError("โหมด H3 ต้องมีภาพใบหน้า (Picture 1)")
                plan["face"] = f
            if body.get("audio") in ("source", "ai"):
                plan["audio"] = body["audio"]
            if "chain_default" in body:
                plan["chain_default"] = bool(body["chain_default"])
            if isinstance(body.get("global"), dict):
                g, cur = body["global"], plan.setdefault("global", {"prompt": "", "refs": {}})
                if "prompt" in g:
                    cur["prompt"] = clean_text(g.get("prompt"), 1000)
                if isinstance(g.get("refs"), dict):
                    refs = dict(cur.get("refs") or {})
                    for r in REF_ROLES:
                        if r in g["refs"]:
                            v = self.ref(g["refs"][r], IMAGE_EXT)
                            if v:
                                refs[r] = v
                            else:
                                refs.pop(r, None)
                    cur["refs"] = refs
            for c in body.get("chunks") or []:
                if not isinstance(c, dict):
                    continue
                try:
                    i = int(c.get("i"))
                    if i < 0:
                        raise IndexError
                    ch = plan["chunks"][i]
                except (TypeError, ValueError, IndexError):
                    raise ValueError(f"ไม่มีชิ้นที่ {c.get('i')}")
                if "prompt" in c:
                    ch["prompt"] = clean_text(c.get("prompt"))
                if "prompt_override" in c:
                    ch["prompt_override"] = clean_text(c.get("prompt_override"))
                if "refs_override" in c:
                    o = c.get("refs_override")
                    if not isinstance(o, dict):
                        ch["refs_override"] = None
                    else:
                        ch["refs_override"] = {r: self.ref(o[r], IMAGE_EXT) for r in REF_ROLES if r in o and o[r] is not None} or None
                if "chain" in c:
                    ch["chain"] = None if c.get("chain") is None else bool(c.get("chain"))
                if "selected" in c:
                    k = c.get("selected")
                    ch["selected"] = k if isinstance(k, int) and 0 <= k < len(ch["takes"]) else None
                if "approved" in c:
                    ch["approved"] = bool(c.get("approved"))
            return self.save(plan)

    def add_take(self, pid: str, i: int, job: dict | None, req: dict | None = None) -> dict:
        """Take ใหม่ของชิ้น i · job=None = รอชิ้นก่อนหน้า (Chain Last Frame) แล้วค่อยส่งเข้าคิว"""
        with self.lock:
            plan = self.get(pid)
            ch = plan["chunks"][i]
            req = job["request"] if job else (req or {})
            ch["takes"] = (ch.get("takes") or [])[-(MAX_TAKES - 1):] + [
                {"job": job["id"] if job else None, "status": job.get("status", "queued") if job else "waiting",
                 "file": None, "seed": req.get("seed"), "prompt": ((req.get("shots") or [{}])[0]).get("prompt", ""),
                 "chained": bool(((req.get("shots") or [{}])[0]).get("first_frame")) or not job,
                 "upscaled": None, "created_at": time.time()}]
            ch["selected"] = None     # Take ใหม่ = ดู/ใช้ Take ล่าสุดจนกว่าจะเลือกเอง
            return self.save(plan)

    def sync(self, pid: str, jobs: dict) -> dict | None:
        """อัปเดตสถานะ Take และไฟล์ Upscale จากคิวงาน (ไฟล์ผลลัพธ์ = results[0] ใต้ outputs/) · เขียนเฉพาะเมื่อเปลี่ยน"""
        with self.lock:
            plan = self.get(pid)
            if not plan:
                return None
            changed = False
            for ch in plan["chunks"]:
                for t in ch.get("takes") or []:
                    if t.get("up_job") and t.get("up_status") not in ("done", "error"):
                        u = jobs.get(t["up_job"])
                        if not u:
                            t["up_status"], changed = "error", True
                        elif u.get("status") == "done":
                            r = (u.get("results") or [{}])[0]
                            t["upscaled"] = _rel(r.get("upscaled"))
                            t["up_status"], changed = ("done" if t["upscaled"] else "error"), True
                        elif u.get("status") in ("error", "cancelled", "canceled"):
                            t["up_status"], changed = "error", True
                        elif u.get("status") != t.get("up_status"):
                            t["up_status"], changed = u.get("status"), True
                    if t.get("status") in ("done", "error", "lost", "waiting"):
                        continue
                    j = jobs.get(t.get("job"))
                    if not j:
                        t["status"], changed = "lost", True
                        continue
                    st = j.get("status")
                    if st == "done" and j.get("results"):
                        r = j["results"][0]
                        t["file"] = _rel(r.get("file"))
                        t["seed"] = r.get("seed", t.get("seed"))
                        t["status"], changed = ("done" if t["file"] else "error"), True
                    elif st in ("error", "cancelled", "canceled") or (st == "done" and not j.get("results")):
                        t["status"], t["error"], changed = "error", (j.get("error") or st), True
                    elif st != t.get("status"):
                        t["status"], changed = st, True
            return self.save(plan) if changed else plan

    def waiting(self) -> list[str]:
        """แผนที่มี Take รอชิ้นก่อนหน้า (ให้ตัวส่งงานเบื้องหลังตรวจ)"""
        out = []
        if os.path.isdir(self.dir):
            for f in os.listdir(self.dir):
                if f.endswith(".json"):
                    p = self.get(f[:-5])
                    if p and any(t.get("status") == "waiting" for c in p["chunks"] for t in c.get("takes") or []):
                        out.append(p["id"])
        return out

    def dispatch(self, pid: str, jobs: dict, submit, output_dir: str) -> list[dict]:
        """ส่ง Take ที่รอชิ้นก่อนหน้าเข้าคิว เมื่อชิ้นก่อนหน้ามีผลแล้ว (เฟรมสุดท้าย → first_frame)
        ชิ้นก่อนหน้าไม่มีผลและไม่มีอะไรกำลังเรนเดอร์ (ล้มเหลว/ไม่เคยสั่ง) = เรนเดอร์โดยไม่เชื่อมภาพ"""
        plan = self.sync(pid, jobs)
        sent = []
        if not plan:
            return sent
        for i, ch in enumerate(plan["chunks"]):
            for k, t in enumerate(ch.get("takes") or []):
                if t.get("status") != "waiting":
                    continue
                prev = plan["chunks"][i - 1] if i > 0 else None
                if prev and prev.get("selected") is None and any(x.get("status") in PENDING for x in prev.get("takes") or []):
                    continue      # Take ล่าสุดของชิ้นก่อนหน้ากำลังเรนเดอร์ (ถ้าล็อก Take ไว้แล้ว = ใช้ Take นั้นได้เลย)
                first = None
                pt = selected_take(prev) if prev else None
                if pt:
                    png = f"_clone/{plan['id']}/last_{i:02d}_{uuid.uuid4().hex[:4]}.png"
                    try:
                        last_frame(os.path.join(output_dir, pt["file"]), os.path.join(self.input_dir, png))
                        first = png
                    except (RuntimeError, OSError, subprocess.SubprocessError):
                        first = None
                req = build_request(plan, i, t.get("seed"), first)
                job = submit(req)
                with self.lock:
                    cur = self.get(pid)
                    tt = cur["chunks"][i]["takes"][k]
                    tt.update({"job": job["id"], "status": job.get("status", "queued"), "chained": bool(first),
                               "prompt": req["shots"][0]["prompt"], "seed": job["request"].get("seed")})
                    plan = self.save(cur)
                sent.append({"chunk": i, "job": job["id"], "chained": bool(first)})
        return sent

    def set_upscale(self, pid: str, marks: list[tuple[int, int, str]]) -> dict:
        """[(ชิ้น, ลำดับ Take, job id ของงาน Upscale)]"""
        with self.lock:
            plan = self.get(pid)
            for i, k, jid in marks:
                t = plan["chunks"][i]["takes"][k]
                t.update({"up_job": jid, "up_status": "queued", "upscaled": None})
            return self.save(plan)

    def set_joined(self, pid: str, info: dict) -> dict:
        with self.lock:
            plan = self.get(pid)
            plan["joined"] = info
            return self.save(plan)


def _rel(item) -> str | None:
    if not item:
        return None
    if isinstance(item, str):
        return item
    return "/".join(x for x in (item.get("subfolder"), item.get("filename")) if x) or None


def take_index(ch: dict) -> int | None:
    """ลำดับของ Take ที่ใช้จริง (เลือกไว้ หรือ Take ล่าสุดที่เสร็จ)"""
    t = selected_take(ch)
    return (ch.get("takes") or []).index(t) if t else None
