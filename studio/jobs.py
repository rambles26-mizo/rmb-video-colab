"""คิวงาน Multi-Shot: สร้าง workflow ทีละช็อต, เชื่อมเฟรมสุดท้าย, Post-Upscale, ต่อไฟล์ _FULL.mp4

งานทั้งหมดบันทึกใน WORK_DIR/outputs/_jobs.json (รีเฟรชหน้า/รีสตาร์ท Studio แล้วประวัติไม่หาย)
"""
from __future__ import annotations

import asyncio
import copy
import json
import math
import os
import random
import re
import shutil
import tempfile
import time
import uuid
from datetime import datetime

import naming
import notify
import workflow_builder as wb
from comfy_client import ComfyError


# Pipeline Stepper: 1 เตรียมระบบ → 2 สร้างภาพ/ช็อต → 3 เรนเดอร์วิดีโอ → 4 อัปสเกล → 5 บันทึก Drive
PHASES = ("prepare", "shots", "render", "upscale", "save")


VIDEO_EXT = (".mp4", ".mov", ".webm", ".mkv")
IMAGE_EXT = (".png", ".jpg", ".jpeg", ".webp")
IMAGE_UPSCALE_WF = "upscale_image.json"
CRF_INTERMEDIATE = 12   # ไฟล์กลางของอัพสเกล 2 ต่อ (เหมือน AutoFlow) ไม่เสียคุณภาพตอนเข้ารหัสซ้ำ


def is_image(path: str) -> bool:
    return str(path).lower().endswith(IMAGE_EXT)


def image_capable(reg: dict, key: str) -> bool:
    """สูตรอัพสเกลที่ใช้กับภาพนิ่งได้ (ทุกตัวใน chain ต้องตั้ง image: true)"""
    ups = reg.get("upscalers", {})
    up = ups.get(key) or {}
    steps = [x["use"] for x in up.get("chain") or []] or ([key] if up.get("workflow") else [])
    return bool(steps) and all((ups.get(k) or {}).get("image") for k in steps)


def phase_skip(mode: str, has_upscale: bool) -> list[str]:
    """ขั้นที่งานชนิดนี้ไม่มี (หน้าเว็บแสดงเป็นขั้นที่ข้าม)"""
    skip = []
    if mode == "upscale":
        skip += ["shots", "render"]
    elif mode == "faceswap":
        skip += ["shots"]
    elif mode == "image":
        skip += ["render"]
    if not has_upscale or mode in ("image", "cpp3d", "faceswap"):
        skip.append("upscale")
    return skip


STAGES = ("load", "encode", "sample", "decode", "save")


def node_stage(cls: str) -> str | None:
    """จัดโหนด ComfyUI เข้าขั้น Load → Encode → Sample → Decode → Save (ไม่รู้จัก = None: นับเวลาให้ขั้นเดิมต่อ)"""
    c = (cls or "").lower()
    if not c:
        return None
    if c.startswith("save") or "createvideo" in c or "videocombine" in c or "previewimage" in c:
        return "save"
    if "decode" in c:
        return "decode"
    if "sampler" in c or "sigmas" in c or "guider" in c or "randomnoise" in c or c.startswith("ksampler") or c.startswith("reactor"):
        return "sample"
    if "encode" in c or "conditioning" in c or "imagetovideo" in c or "emptylatent" in c or "latent" in c:
        return "encode"
    if "load" in c or "lora" in c or c.startswith("modelsampling") or "upscalemodel" in c:
        return "load"
    return None


def stage_tick(job: dict, stage: str | None, now: float | None = None) -> None:
    """ปิดเวลาของขั้นปัจจุบันแล้วเริ่มขั้นใหม่ · stage=None = ปิดอย่างเดียว (จบ prompt) · เก็บเป็นวินาทีใน job["timing"]"""
    now = time.time() if now is None else now
    timing = job.setdefault("timing", {k: 0.0 for k in STAGES})
    cur, t0 = job.get("stage"), job.get("stage_at")
    if cur in timing and t0:
        timing[cur] = round(timing[cur] + max(0.0, now - t0), 2)
    if stage in STAGES:
        job["stage"] = stage
        job["stage_at"] = now
        done = job.setdefault("stage_done", [])
        for k in STAGES[:STAGES.index(stage)]:
            if k not in done:
                done.append(k)
    else:
        job["stage_at"] = None


def set_phase(job: dict, key: str) -> None:
    """ย้ายไปขั้น key (ขั้นก่อนหน้าที่ไม่ได้ข้าม = เสร็จแล้ว) ไม่ถอยหลัง"""
    if key not in PHASES:
        return
    cur = job.get("phase")
    if cur in PHASES and PHASES.index(key) < PHASES.index(cur):
        return
    job["phase"] = key
    skip = job.get("phase_skip") or []
    job["phase_done"] = [p for p in PHASES[:PHASES.index(key)] if p not in skip]


def expand_long_takes(shots: list[dict], max_segment: float = 15.0) -> list[dict]:
    """คลิปยาว: แยกบทด้วย || เป็นช่วง ๆ และช่วงที่ยาวเกิน max_segment วินาทีถูกแบ่งย่อยต่อภาพกันอัตโนมัติ
    (MiniMax H3 เทรนที่ ~5–15 วินาที การเรนเดอร์ยาวรวดเดียวกิน VRAM มากและคุณภาพตก)"""
    out = []
    for shot in shots:
        if not str(shot.get("prompt", "")).strip():
            continue
        seconds = float(shot.get("seconds", 5) or 5)
        beats = [b.strip() for b in re.split(r"\|\|", shot["prompt"]) if b.strip()] or [shot["prompt"]]
        per_beat = seconds / len(beats)
        k = max(1, math.ceil(per_beat / max_segment - 1e-9))
        first = True
        for beat in beats:
            for _ in range(k):
                part = dict(shot, prompt=beat, seconds=round(per_beat / k, 3))
                if not first:
                    part["chain"] = True
                    part.pop("first_frame", None)
                    part.pop("last_frame", None)
                elif len(beats) * k > 1:
                    part.pop("last_frame", None)
                first = False
                out.append(part)
    return out


class JobManager:
    def __init__(self, app_ctx):
        self.ctx = app_ctx                       # มี .comfy, .registry(), .workflow_path(), .output_dir
        self.jobs: dict[str, dict] = {}
        self.order: list[str] = []
        self.queue: asyncio.Queue = asyncio.Queue()
        self.current: str | None = None
        self.cpu_queue: asyncio.Queue = asyncio.Queue()   # 🧊 C++ 3D Scene (ใช้ CPU ไม่แย่ง GPU ของ ComfyUI)
        self.cpu_current: str | None = None
        self.path = os.path.join(app_ctx.output_dir, "_jobs.json")
        self._load()

    # ------------------------------------------------------------ persistence
    def _load(self):
        try:
            data = json.load(open(self.path, encoding="utf-8"))
            for j in data[-50:]:
                if j.get("status") in ("running", "queued"):
                    j["status"] = "stopped"
                    j["error"] = "Studio ถูกรีสตาร์ทระหว่างทำงาน"
                self.jobs[j["id"]] = j
                self.order.append(j["id"])
        except Exception:
            pass

    def save(self):
        try:
            data = [self._public(self.jobs[i], full=True) for i in self.order[-50:]]
            tmp = self.path + ".tmp"
            with open(tmp, "w", encoding="utf-8") as fh:
                json.dump(data, fh, ensure_ascii=False)
            os.replace(tmp, self.path)
        except OSError:
            pass

    @staticmethod
    def _public(job: dict, full=False) -> dict:
        j = {k: v for k, v in job.items() if not k.startswith("_")}
        if not full:
            j["log"] = job["log"][-200:]
            j["eta_s"] = JobManager.eta(job)
        return j

    @staticmethod
    def eta(job: dict) -> float | None:
        """เวลาที่เหลือโดยประมาณของทั้งงาน (จากความคืบหน้าจริง) ใช้ในแถบ Pipeline Stepper"""
        p, t0 = float(job.get("progress") or 0), job.get("started_at")
        if job.get("status") != "running" or not t0 or p < 3:
            return None
        return round((time.time() - t0) * (100 - p) / p, 1)

    def public(self, jid: str) -> dict:
        return self._public(self.jobs[jid])

    def list(self) -> list[dict]:
        out = []
        for i in reversed(self.order[-50:]):
            j = self.jobs[i]
            item = {k: v for k, v in j.items() if k not in ("log", "request") and not k.startswith("_")}
            req = j.get("request") or {}
            shots = req.get("shots_input") or req.get("shots") or []
            item["prompt"] = (shots[0].get("prompt", "") if shots and isinstance(shots[0], dict) else req.get("brief", ""))[:300]
            item["aspect_wh"] = [req.get("width"), req.get("height")] if req.get("width") else None
            item["pipeline_id"] = req.get("pipeline_id")      # v3 แถบผลงาน Automate Flow
            item["upscale"] = req.get("upscale") if j.get("mode") == "upscale" else None
            item["seed"] = req.get("seed")                     # v2.30 แถวข้อมูลใต้จอพรีวิว (VRAM · steps · seed)
            out.append(item)
        return out

    # ------------------------------------------------------------ API
    def submit(self, request: dict) -> dict:
        jid = uuid.uuid4().hex[:8]
        name = re.sub(r"[^\w\-]+", "_", request.get("name") or "").strip("_") or "rmb"
        reg = self.ctx.registry()
        preset = reg["presets"].get(request.get("preset"))
        if not preset:
            raise ValueError("ไม่พบ preset ที่เลือก")
        max_seg = float(reg.get("video", {}).get("max_segment", 15))
        if preset["mode"] == "v2v":
            if not str((request.get("control") or {}).get("video") or "").strip():
                raise ValueError("โหมด V2V ต้องเลือกวิดีโอต้นแบบ (Ref Video) ก่อน")
            lim = float((preset.get("v2v") or {}).get("max_seconds", 10))
            shots = [dict(x) for x in request.get("shots", []) if str(x.get("prompt", "")).strip()][:1]
            for x in shots:
                x["prompt"] = re.sub(r"\s*\|\|\s*", " ", x["prompt"])
                x["seconds"] = min(float(x.get("seconds", 5) or 5), lim)
                x["chain"] = False
            request["shots"] = shots
        if preset["mode"] != "image":
            request.setdefault("shots_input", [dict(x) for x in request.get("shots", [])])   # ไว้ "ดึงค่าเดิม" กลับไปแก้
            request["shots"] = expand_long_takes(request.get("shots", []), max_seg)
        if request.get("seed") in (None, "", 0, -1, "-1"):
            request["seed"] = random.randint(1, 2**31)
        job = {"id": jid, "name": f"{name}_{datetime.now().strftime('%Y%m%d_%H%M%S')}", "request": request,
               "mode": preset["mode"], "preset_label": preset["label"], "status": "queued", "progress": 0.0,
               "shot": 0, "shots": len([s for s in request.get("shots", []) if s.get("prompt", "").strip()]),
               "detail": "", "log": [], "results": [], "full": None, "error": None,
               "created_at": time.time(), "finished_at": None, "phase": "prepare", "phase_done": [],
               "phase_skip": phase_skip(preset["mode"], preset["mode"] != "image" and request.get("upscale", "off") != "off")}
        self.jobs[jid] = job
        self.order.append(jid)
        self._log(job, f"รับงานแล้ว ({job['shots']} {'ภาพ' if job['mode'] == 'image' else 'ช็อต'}) รอคิว")
        self.queue.put_nowait(jid)
        self.save()
        return job

    def submit_upscale(self, request: dict) -> dict:
        """✨ Upscale Video Only: อัพสเกลไฟล์ .mp4 ที่มีอยู่ใน outputs/ โดยไม่เจนใหม่
        request = {"files": ["clip.mp4", "uploads/x.mp4"], "upscale": "seedvr2_flashvsr", "name": "..."}"""
        reg = self.ctx.registry()
        key = request.get("upscale") or ""
        up = reg.get("upscalers", {}).get(key)
        if not up or not (up.get("workflow") or up.get("chain")):
            raise ValueError("เลือกสูตรอัพสเกลก่อน")
        files = []
        root = os.path.realpath(self.ctx.output_dir)
        for f in request.get("files") or []:
            p = os.path.realpath(os.path.join(root, str(f)))
            if not p.startswith(root + os.sep) or not os.path.isfile(p) or not p.lower().endswith(VIDEO_EXT + IMAGE_EXT):
                raise ValueError(f"ไม่พบไฟล์วิดีโอ/ภาพ outputs/{f}")
            files.append(os.path.relpath(p, root).replace(os.sep, "/"))
        if not files:
            raise ValueError("ยังไม่ได้เลือกไฟล์วิดีโอหรือภาพ")
        if any(is_image(f) for f in files) and not image_capable(reg, key):
            raise ValueError("สูตรนี้อัพสเกลภาพนิ่งไม่ได้ เลือก 4x-UltraSharp หรือ SeedVR2 สำหรับไฟล์ภาพ (.png / .jpg / .webp)")
        files = list(dict.fromkeys(files))[:50]
        jid = uuid.uuid4().hex[:8]
        name = re.sub(r"[^\w\-]+", "_", request.get("name") or "upscale").strip("_") or "upscale"
        req = {"kind": "upscale", "files": files, "upscale": key, "name": name,
               "seed": request.get("seed") or random.randint(1, 2**31), "preset": f"upscale:{key}"}
        job = {"id": jid, "name": f"{name}_{datetime.now().strftime('%Y%m%d_%H%M%S')}", "request": req,
               "mode": "upscale", "preset_label": f"Upscale · {up['label']}", "status": "queued", "progress": 0.0,
               "shot": 0, "shots": len(files), "detail": "", "log": [], "results": [], "full": None, "error": None,
               "created_at": time.time(), "finished_at": None, "phase": "prepare", "phase_done": [],
               "phase_skip": phase_skip("upscale", True)}
        self.jobs[jid] = job
        self.order.append(jid)
        self._log(job, f"รับงานอัพสเกล {len(files)} ไฟล์ ({up['label']}) รอคิว")
        self.queue.put_nowait(jid)
        self.save()
        return job

    def submit_faceswap(self, request: dict) -> dict:
        """🎭 Face Swap (ComfyUI-ReActor): {"face": "<refmods ภาพ>", "video": "<refmods วิดีโอ>", "restore": "none|codeformer|gfpgan", ...}"""
        import faceswap
        req = faceswap.normalize(request)
        root = os.path.realpath(self.ctx.input_dir)
        for key, exts, label in (("face", faceswap.IMAGE_EXT, "ภาพหน้า"), ("video", faceswap.VIDEO_EXT, "วิดีโอต้นแบบ")):
            p = os.path.realpath(os.path.join(root, req[key]))
            if not req[key] or not p.startswith(root + os.sep) or not os.path.isfile(p) or not p.lower().endswith(exts):
                raise ValueError(f"เลือก{label}ก่อน" if not req[key] else f"ไม่พบ{label} refmods/{req[key]}")
            req[key] = os.path.relpath(p, root).replace(os.sep, "/")
        info = faceswap.media_info(os.path.join(root, req["video"]))
        if info["seconds"] and info["seconds"] > faceswap.MAX_SECONDS:
            raise ValueError(f"วิดีโอยาว {info['seconds']:.0f} วิ เกิน {faceswap.MAX_SECONDS} วิ ตัดให้สั้นลงก่อน (ReActor เก็บทุกเฟรมใน RAM)")
        jid = uuid.uuid4().hex[:8]
        name = re.sub(r"[^\w\-]+", "_", req["name"]).strip("_") or "faceswap"
        req.update({"kind": "faceswap", "name": name, "preset": "faceswap:reactor", "seed": None})
        job = {"id": jid, "name": f"{name}_{datetime.now().strftime('%Y%m%d_%H%M%S')}", "request": req,
               "mode": "faceswap", "preset_label": "Face Swap · ReActor (inswapper_128)", "status": "queued", "progress": 0.0,
               "shot": 0, "shots": 1, "detail": "", "log": [], "results": [], "full": None, "error": None,
               "created_at": time.time(), "finished_at": None, "phase": "prepare", "phase_done": [],
               "phase_skip": phase_skip("faceswap", False)}
        self.jobs[jid] = job
        self.order.append(jid)
        self._log(job, f"รับงาน Face Swap ({req['face']} → {req['video']}) รอคิว")
        self.queue.put_nowait(jid)
        self.save()
        return job

    def submit_cpp3d(self, request: dict) -> dict:
        """🧊 C++ 3D Scene: {"brief", "style": 503 | "#503", "seconds": 3-6, "aspect": "16:9" | "9:16", "use_ai": true}"""
        eng = getattr(self.ctx, "cpp3d", None)
        if not eng or not eng.available:
            raise ValueError("ยังไม่ได้ติดตั้งคลังสไตล์ C++ 3D: ติ๊ก CPP3D ในขั้นที่ 2 ของ notebook แล้วรันใหม่")
        if not eng.compiler().get("ok"):
            raise ValueError("ไม่พบคอมไพเลอร์ C++20 (g++/clang++) รันขั้นที่ 2 ของ notebook ใหม่")
        try:
            n = int(str(request.get("style", "")).strip().lstrip("#"))
            rec = eng.recipe(n)
        except Exception:
            raise ValueError("เลือกสไตล์ก่อน (เช่น #503)")
        aspect = request.get("aspect") or "16:9"
        if aspect not in eng.cfg["sizes"]:
            raise ValueError("สัดส่วนภาพต้องเป็น 16:9 หรือ 9:16")
        lo, hi = eng.cfg["seconds"]
        try:
            seconds = float(request.get("seconds") or hi)
        except (TypeError, ValueError):
            raise ValueError("ความยาวไม่ถูกต้อง")
        if not lo <= seconds <= hi:
            raise ValueError(f"ความยาวต้องอยู่ระหว่าง {lo}-{hi} วินาที")
        brief = str(request.get("brief") or "").strip()[:2000]
        name = re.sub(r"[^\w\-]+", "_", request.get("name") or "").strip("_") or "C3D"
        jid = uuid.uuid4().hex[:8]
        req = {"kind": "cpp3d", "style": n, "brief": brief, "seconds": seconds, "aspect": aspect, "name": name,
               "use_ai": request.get("use_ai", True) is not False, "preset": f"cpp3d:{n}"}
        job = {"id": jid, "name": f"{name}_{datetime.now().strftime('%Y%m%d_%H%M%S')}", "request": req,
               "mode": "cpp3d", "preset_label": f"C++ 3D · #{n} {rec.get('style', '')}"[:60], "status": "queued",
               "progress": 0.0, "shot": 0, "shots": 1, "detail": "", "log": [], "results": [], "full": None,
               "error": None, "created_at": time.time(), "finished_at": None, "phase": "prepare", "phase_done": [],
               "phase_skip": phase_skip("cpp3d", False)}
        self.jobs[jid] = job
        self.order.append(jid)
        self._log(job, f"รับงาน C++ 3D แล้ว (#{n}, {seconds:g} วิ, {aspect}) รอคิว CPU")
        self.cpu_queue.put_nowait(jid)
        self.save()
        return job

    def cancel(self, jid: str):
        job = self.jobs.get(jid)
        if not job:
            return
        job["_cancel"] = True
        if job["status"] == "queued":
            job["status"] = "cancelled"
            self._log(job, "ยกเลิกก่อนเริ่ม")
        self.save()

    def remove(self, jid: str) -> bool:
        """เอางานออกจากประวัติ (หลังลบไฟล์ถาวร)"""
        job = self.jobs.get(jid)
        if not job or job.get("status") in ("running", "queued"):
            return False
        self.jobs.pop(jid, None)
        self.order = [i for i in self.order if i != jid]
        self.save()
        return True

    def drop_files(self, rels: set) -> list[str]:
        """ไฟล์ถูกลบจาก outputs/ → ตัดการอ้างอิงในประวัติงาน งานที่ไม่เหลือไฟล์เลยถูกเอาออก (คืน id ที่เอาออก)"""
        def keep(item):
            return item if item and "/".join(x for x in (item.get("subfolder"), item.get("filename")) if x) not in rels else None
        removed = []
        for jid in list(self.order):
            job = self.jobs.get(jid)
            if not job or job.get("status") in ("running", "queued"):
                continue
            results = []
            for r in job.get("results") or []:
                r["file"], r["upscaled"] = keep(r.get("file")), keep(r.get("upscaled"))
                if r.get("stage_files"):
                    r["stage_files"] = [f for f in r["stage_files"] if keep(f)]
                if r["file"] or r["upscaled"]:
                    if not r["file"]:
                        r["file"] = r["upscaled"]
                    results.append(r)
            job["results"] = results
            job["full"] = keep(job.get("full"))
            if not results and not job["full"] and job.get("status") not in ("error", "cancelled", "stopped"):
                removed.append(jid)
        for jid in removed:
            self.jobs.pop(jid, None)
        self.order = [i for i in self.order if i not in removed]
        self.save()
        return removed

    def rerun(self, jid: str, from_shot: int = 1, same_seed: bool = True) -> dict:
        old = self.jobs[jid]
        if old.get("mode") == "cpp3d":
            return self.submit_cpp3d(copy.deepcopy(old["request"]))
        req = copy.deepcopy(old["request"])
        req.pop("shots_input", None)
        shots = [s for s in req["shots"] if s.get("prompt", "").strip()]
        start = max(1, int(from_shot)) - 1
        req["shots"] = shots[start:]
        if start > 0:
            prev = next((r for r in old["results"] if r["shot"] == start), None)
            if prev and prev.get("last_frame") and req["shots"] and req["shots"][0].get("chain"):
                req["shots"][0]["first_frame"] = prev["last_frame"]
            req["seed"] = int(old["request"]["seed"]) + start if same_seed else None
        elif not same_seed:
            req["seed"] = None
        req["name"] = old["request"].get("name") or "rmb"
        return self.submit(req)

    # ------------------------------------------------------------ worker
    async def cpu_worker(self):
        """คิวงาน CPU: เรนเดอร์ C++ 3D Scene ทีละงาน ขนานกับคิว GPU"""
        while True:
            jid = await self.cpu_queue.get()
            job = self.jobs.get(jid)
            if not job or job["status"] != "queued":
                continue
            self.cpu_current = jid
            try:
                await self._execute(job)
            finally:
                self.cpu_current = None

    async def worker(self):
        while True:
            jid = await self.queue.get()
            job = self.jobs.get(jid)
            if not job or job["status"] != "queued":
                continue
            self.current = jid
            try:
                lock = getattr(self.ctx, "gpu_lock", None)
                if lock:                       # AutoFlow worker ปล่อย GPU ระหว่างช็อต งาน Manual จึงรอไม่เกิน 1 ช็อต
                    async with lock:
                        await self._execute(job)
                else:
                    await self._execute(job)
            finally:
                self.current = None

    async def _execute(self, job: dict):
        job["status"] = "running"
        job["started_at"] = time.time()
        job.setdefault("phase_skip", phase_skip(job.get("mode", ""), False))
        job["phase"], job["phase_done"] = "prepare", []
        try:
            await self._run(job)
            job["status"] = "done"
            job["progress"] = 100.0
            set_phase(job, "save")
            job["phase_done"] = [p for p in PHASES if p not in (job.get("phase_skip") or [])]
            self._log(job, "✅ เสร็จทั้งหมด")
            notify.send("job_done", f"🎬 RMB Studio: งานเสร็จ {job['name']}",
                        f"{job['shots']} {'ภาพ' if job['mode'] == 'image' else 'ช็อต'} · {job['preset_label']}"
                        + (f"\nไฟล์รวม: {job['full']['filename']}" if job.get("full") else ""), job=job["id"])
        except Exception as e:
            job["status"] = "cancelled" if job.get("_cancel") else "error"
            job["error"] = str(e)
            self._log(job, f"❌ {e}")
            if job.get("mode") != "cpp3d" and re.search(r"out of memory|OutOfMemory|CUDA error: out|allocat", str(e), re.I):
                self._log(job, "💡 VRAM/RAM ไม่พอ: ลดความละเอียด (เช่น 864×480) หรือความยาว, ปิดอัพสเกล, "
                               "หรือใส่ --reserve-vram 1 ใน EXTRA_ARGS ขั้นที่ 5 · ล้างหน่วยความจำ ComfyUI ให้แล้ว")
                await self.ctx.comfy.free()
            if job["status"] == "error":
                notify.send("error", f"⚠️ RMB Studio: เรนเดอร์ไม่ผ่าน {job['name']}", str(e)[:800], job=job["id"])
        finally:
            job["finished_at"] = time.time()
            self.save()
            stats = getattr(self.ctx, "stats", None)
            if stats:
                await asyncio.to_thread(stats.record, job)

    def _log(self, job: dict, msg: str):
        job["log"].append(f"[{datetime.now().strftime('%H:%M:%S')}] {msg}")
        job["log"] = job["log"][-600:]
        print(f"[studio {job['id']}] {msg}", flush=True)
        slog = getattr(self.ctx, "slog", None)
        if slog:
            lv = "error" if ("❌" in msg or "error" in msg.lower()) else "warn" if "⚠" in msg else "info"
            slog.add(f"[งาน {job['id']}] {msg}", lv)

    async def _run_prompt(self, job: dict, prompt: dict, idx: int, total: int, label: str) -> dict:
        if job.get("_cancel"):
            raise ComfyError("ยกเลิกโดยผู้ใช้")
        pid = await self.ctx.comfy.submit(prompt)
        job["prompt_id"] = pid
        self._log(job, f"{label}: ส่งเข้า ComfyUI แล้ว")

        def on_event(ev):
            if ev["type"] == "node":
                job["detail"] = f"{label} · {ev['title']}"
                st = node_stage(ev.get("cls") or ev.get("title"))
                if st and st != job.get("stage"):
                    stage_tick(job, st)
            elif ev["type"] == "progress" and ev["max"]:
                if job.get("stage") == "sample":
                    job["steps"] = ev["max"]
                if job.get("phase") == "shots" and job.get("mode") not in ("image",):
                    set_phase(job, "render")
                job["progress"] = round(100 * (idx + ev["value"] / ev["max"]) / max(total, 1), 1)
                job["detail"] = f"{label} · สเต็ป {ev['value']}/{ev['max']}"

        waiter = asyncio.create_task(self.ctx.comfy.wait(pid, on_event))
        try:
            while not waiter.done():
                if job.get("_cancel"):
                    try:
                        await self.ctx.comfy.interrupt()
                    except Exception:
                        pass
                await asyncio.sleep(0.5)
            res = waiter.result()
        finally:
            stage_tick(job, None)      # ปิดเวลาขั้นสุดท้ายของ prompt นี้
        if job.get("stage") == "save" and "save" not in job.get("stage_done", []):
            job["stage_done"].append("save")
        return res

    @staticmethod
    def _first(outputs: dict, node_id: str | None):
        items = (outputs.get(node_id) or {}).get("images") or [] if node_id else []
        return items[0] if items else None

    @staticmethod
    def _annotated(item: dict) -> str:
        sub = item.get("subfolder") or ""
        return f"{sub + '/' if sub else ''}{item['filename']} [{item.get('type', 'output')}]"

    async def _run(self, job: dict):
        if job.get("mode") == "upscale":
            return await self._run_upscale_only(job)
        if job.get("mode") == "cpp3d":
            import cpp3d_job
            return await cpp3d_job.run(self, job)
        if job.get("mode") == "faceswap":
            import faceswap
            return await faceswap.run(self, job)
        req = job["request"]
        reg = self.ctx.registry()
        preset = reg["presets"][req["preset"]]
        mode = preset["mode"]
        upscaler_key = req.get("upscale", "off") if mode != "image" else "off"
        stages = self._upscale_stages(reg, upscaler_key)
        shots = [s for s in req["shots"] if s.get("prompt", "").strip()]
        if not shots:
            raise ComfyError("ยังไม่มีช็อตที่ใส่ prompt")
        chars = [c for c in req.get("characters", []) if c.get("image") and float(c.get("strength", 1)) > 0]
        if chars and not preset.get("refs"):
            self._log(job, "ℹ️ preset นี้ไม่รับภาพตัวละคร จะใช้แค่ LoRA ตัวละคร (ถ้ามี) และชื่อใน prompt")
        loras = req.get("loras", [])
        opts = dict(req.get("render") or {})
        ref_videos = [v for v in req.get("ref_videos", []) if v] if preset.get("refs") else []
        ref_audios = [a for a in req.get("ref_audios", []) if a] if preset.get("refs") else []
        if opts.get("audio_mode") == "ref":
            opts["soundtrack"] = (req.get("ref_audios") or [None])[0]
            if not opts["soundtrack"]:
                self._log(job, "ℹ️ โหมดเสียง 'ใช้เสียงเรฟ' แต่ยังไม่มีไฟล์เสียงอ้างอิง จึงให้ AI สร้างเสียงแทน")
        width, height = int(req["width"]) // 32 * 32, int(req["height"]) // 32 * 32
        style = (req.get("style") or "").strip()
        control = None
        if mode == "v2v":
            control = await self._prep_control(job, preset, req, shots, width, height)
        base_seed = int(req["seed"])
        per_shot = 1 + len(stages)
        total = len(shots) * per_shot
        prev_last = None
        results = []
        job["shot_states"] = ["queued"] * len(shots)
        self._log(job, f"เริ่ม {job['name']}: {preset['label']} · {width}×{height} · upscale={upscaler_key} · seed {base_seed}")

        for i, shot in enumerate(shots):
            n = i + 1
            job["shot"] = n
            job["shot_states"][i] = "running"
            set_phase(job, "shots")
            label = f"{'ภาพ' if mode == 'image' else 'ช็อต'} {n}/{len(shots)}"
            body = re.sub(r"\s*\|\|\s*", " ", shot["prompt"]).strip()
            text = f"{style} {body}".strip() if style else body
            seed = base_seed + i
            prefix = f"{job['name']}_s{n:02d}"
            if mode == "image":
                prompt = wb.build_image(wb.load_workflow(self.ctx.workflow_path(preset["workflow"])), preset,
                                        prompt=text, width=width, height=height, seed=seed, characters=chars,
                                        loras=loras, filename_prefix=prefix, opts=opts)
            else:
                first = None
                if shot.get("chain") and i > 0:
                    first = prev_last
                    if not first:
                        self._log(job, f"{label}: ⚠️ ไม่มีเฟรมสุดท้ายของช็อตก่อน จึงไม่ได้เชื่อมภาพ")
                elif shot.get("first_frame"):
                    first = shot["first_frame"]
                if first and preset.get("chain", "none") == "none":
                    self._log(job, f"{label}: ℹ️ preset นี้ไม่รองรับเฟรมแรก จึงสร้างจากข้อความอย่างเดียว")
                    first = None
                eff, wf_name = wb.resolve_variant(preset, first)
                prompt = wb.build_video_shot(
                    wb.load_workflow(self.ctx.workflow_path(wf_name)), eff, mode=mode, prompt=text,
                    width=width, height=height, seconds=float(shot.get("seconds", 5)), seed=seed,
                    characters=chars, loras=loras, use_turbo=bool(req.get("turbo", True)), first_frame=first,
                    last_frame=shot.get("last_frame") or None, filename_prefix=prefix, opts=opts,
                    ref_videos=ref_videos, ref_audios=ref_audios, control=control)
                if first:
                    self._log(job, f"{label}: เชื่อมภาพจาก {'เฟรมสุดท้ายของช็อตก่อน' if first == prev_last else first}"
                              + (" (สลับไป workflow I2V)" if wf_name != preset.get("workflow") else ""))
            try:
                outputs = await self._run_prompt(job, prompt, i, total, label)
            except Exception:
                job["shot_states"][i] = "error"
                raise
            saved = self._first(outputs, wb.find(prompt, "RMB:save"))
            if not saved:
                job["shot_states"][i] = "error"
                raise ComfyError(f"{label}: ComfyUI ไม่ได้ส่งไฟล์ผลลัพธ์กลับมา")
            saved = await self._name_render(job, saved, n, len(shots))
            self._log(job, f"{label}: 💾 บันทึกแล้ว outputs/{self._rel(saved)}")
            lf = self._first(outputs, wb.find(prompt, "RMB:last_frame", False))
            prev_last = self._annotated(lf) if lf else None
            result = {"shot": n, "file": saved, "upscaled": None, "last_frame": prev_last, "seed": seed}
            job["results"].append(result)
            results.append((result, label, prefix, seed))
            job["shot_states"][i] = "upscale" if stages else "done"
            job["progress"] = round(100 * (i + 1) / total, 1)
            if len(shots) > 1:
                notify.send("shot_done", f"RMB Studio: {label} เสร็จ", f"{job['name']} · {saved['filename']}",
                            job=job["id"])
            self.save()
            # ⚡ Draft Mode ของ Storyboard: ล้าง VRAM หลังจบทุกช็อต (กติกา L4 24GB) โหมดปกติไม่เปลี่ยนพฤติกรรม
            if req.get("free_vram_each_shot") and mode != "image":
                fr = await self.ctx.comfy.free()
                if not isinstance(fr, dict) or fr.get("ok"):
                    self._log(job, f"{label}: 🧹 ล้าง VRAM หลังจบช็อตแล้ว")
                else:   # เดิมกลืน error แล้วเขียนว่าล้างแล้วเสมอ
                    self._log(job, f"{label}: ⚠️ ล้าง VRAM ไม่ผ่าน ({fr.get('error')}) ช็อตถัดไปอาจ VRAM ไม่พอ")

        # อัพสเกลทีหลังทุกช็อต ทีละรอบ (stage): ล้าง VRAM ก่อนทุกรอบ แล้วโหลดโมเดลอัพสเกลรอบนั้นครั้งเดียวใช้กับทุกช็อต
        # เช่น อัพสเกล 2 ต่อ: H3 → free → SeedVR2 ทุกช็อต → free → FlashVSR ทุกช็อต (ลดโอกาส OOM บน L4 24GB)
        if stages and results:
            await self._upscale(job, stages, results, len(shots), total)
        set_phase(job, "save")
        finals = [r["upscaled"] or r["file"] for r, *_ in results]
        if len({tuple(r.get("stages", [])) for r, *_ in results}) > 1:
            # อัพสเกลผ่านไม่ครบทุกช็อต = ขนาดภาพไม่เท่ากัน ต่อไฟล์ไม่ได้ จึงต่อจากไฟล์ต้นฉบับแทน (ไฟล์อัพสเกลยังอยู่ครบ)
            self._log(job, "ℹ️ อัพสเกลผ่านไม่ครบทุกช็อต จึงต่อไฟล์รวมจากไฟล์ต้นฉบับ (ขนาดภาพเท่ากันทุกช็อต)")
            finals = [r["file"] for r, *_ in results]

        if mode != "image" and len(finals) > 1 and req.get("concat", True):
            tools = self._tools_of(results, stages) if finals[0] is not results[0][0]["file"] else None
            await self._concat(job, finals, f"{job['name']}_FULL.mp4", tools)

    async def _prep_control(self, job: dict, preset: dict, req: dict, shots: list, width: int, height: int) -> dict:
        """🎥 V2V: แปลงวิดีโอต้นแบบเป็น 16 fps (ตาม Wan) ตัดความยาวเท่าช็อต และครอปเข้าขนาดเรนเดอร์
        เขียนลง refmods/_v2v/ (โฟลเดอร์ input ของ ComfyUI) ไฟล์เดิมใน refmods ไม่ถูกแตะ"""
        c = dict(req.get("control") or {})
        conf = preset.get("v2v") or {}
        root = os.path.realpath(self.ctx.input_dir)
        src = os.path.realpath(os.path.join(root, str(c.get("video") or "")))
        if not src.startswith(root + os.sep) or not os.path.isfile(src):
            raise ComfyError(f"ไม่พบวิดีโอต้นแบบ refmods/{c.get('video')}")
        fps = float((preset.get("frames") or {}).get("fps", 16))
        sec = float(shots[0].get("seconds", 5)) if shots else 5.0
        frames = wb.frames_for(sec, preset.get("frames"))
        out_dir = os.path.join(root, "_v2v")   # "_" = ไม่โผล่ในรายการไฟล์อ้างอิงของหน้าเว็บ
        os.makedirs(out_dir, exist_ok=True)
        stem_ = re.sub(r"[^\w\-]+", "_", os.path.splitext(os.path.basename(src))[0])[:60]
        name = f"{stem_}_{int(fps)}fps_{frames}f_{width}x{height}.mp4"
        dst = os.path.join(out_dir, name)
        self._log(job, f"🎥 เตรียมวิดีโอต้นแบบ: {os.path.relpath(src, root)} → {int(fps)} fps · {frames} เฟรม · {width}×{height}")
        if not os.path.exists(dst):
            tmp = os.path.join(tempfile.gettempdir(), f"rmb_v2v_{job['id']}.mp4")
            vf = (f"fps={fps:g},scale={width}:{height}:force_original_aspect_ratio=increase,"
                  f"crop={width}:{height},setsar=1")
            proc = await asyncio.create_subprocess_exec(
                "ffmpeg", "-y", "-loglevel", "error", "-i", src, "-an", "-vf", vf, "-frames:v", str(frames),
                "-c:v", "libx264", "-crf", "16", "-pix_fmt", "yuv420p", tmp, stderr=asyncio.subprocess.PIPE)
            _, err = await proc.communicate()
            if proc.returncode != 0 or not os.path.exists(tmp):
                raise ComfyError("แปลงวิดีโอต้นแบบไม่สำเร็จ: " + err.decode(errors="replace")[-300:])
            await asyncio.to_thread(shutil.move, tmp, dst)
        kind = c.get("type") if c.get("type") in ("canny", "raw") else conf.get("control", "canny")
        ref = str(c.get("reference") or "").strip()
        if ref and not os.path.isfile(os.path.join(root, ref)):
            self._log(job, f"⚠️ ไม่พบภาพอ้างอิง refmods/{ref} จึงไม่ใช้")
            ref = ""
        self._log(job, f"🎥 V2V ควบคุมด้วย {'เส้นขอบ (Canny)' if kind == 'canny' else 'ภาพจริงทั้งเฟรม'}"
                  + (f" + ภาพอ้างอิง {ref}" if ref else ""))
        return {"video": f"_v2v/{name}", "type": kind, "strength": c.get("strength", conf.get("strength", 1.0)),
                "reference": ref or None}

    async def _run_upscale_only(self, job: dict):
        req = job["request"]
        reg = self.ctx.registry()
        files = req["files"]
        has_vid, has_img = any(not is_image(f) for f in files), any(is_image(f) for f in files)
        stages = self._upscale_stages(reg, req["upscale"]) if has_vid else []
        img_stages = self._upscale_stages(reg, req["upscale"], image=True) if has_img else []
        job["shot_states"] = ["upscale"] * len(files)
        results, img_results = [], []
        for i, rel in enumerate(files):
            sub, fn = os.path.split(rel)
            item = {"filename": fn, "subfolder": sub, "type": "output"}
            size = await asyncio.to_thread(naming.probe, self._path(item))
            result = {"shot": i + 1, "file": item, "upscaled": None, "last_frame": None, "seed": int(req["seed"]),
                      "source_size": list(size) if size else None}
            job["results"].append(result)
            (img_results if is_image(rel) else results).append((result, f"ไฟล์ {i + 1}/{len(files)} ({fn})", "", int(req["seed"])))
            self._log(job, f"ไฟล์ {i + 1}: outputs/{rel}" + (f" · {size[0]}×{size[1]}" if size else "")
                      + (" · ภาพนิ่ง" if is_image(rel) else ""))
        total = len(results) * len(stages) + len(img_results) * len(img_stages)
        if results:
            await self._upscale(job, stages, results, 0, total)
        if img_results:
            await self._upscale(job, img_stages, img_results, len(results) * len(stages), total)
        results = results + img_results
        ok = [r for r, *_ in results if r["upscaled"]]
        if not ok:
            raise ComfyError("อัพสเกลไม่สำเร็จสักไฟล์ ดูสาเหตุใน log")
        if len(ok) < len(results):
            self._log(job, f"⚠️ อัพสเกลสำเร็จ {len(ok)}/{len(results)} ไฟล์")

    # ------------------------------------------------------------ Smart Output Naming
    @staticmethod
    def _rel(item: dict) -> str:
        return "/".join(x for x in (item.get("subfolder"), item["filename"]) if x)

    def _path(self, item: dict) -> str:
        return os.path.join(self.ctx.output_dir, item.get("subfolder") or "", item["filename"])

    async def _name_render(self, job: dict, item: dict, shot: int, n_shots: int) -> dict:
        """ไฟล์เรนเดอร์ครั้งแรก: {ชื่องาน}_{เวลา}[_sNN]_{W}x{H}.ext (ขนาดจริงจาก ffprobe)"""
        if item.get("type", "output") != "output":
            return item
        size = await asyncio.to_thread(naming.probe, self._path(item))
        ext = os.path.splitext(item["filename"])[1] or ".mp4"
        return await asyncio.to_thread(naming.rename_output, self.ctx.output_dir, item,
                                       naming.render_name(job["name"], shot, n_shots, size, ext))

    @staticmethod
    def _stage_tag(st: dict) -> str:
        return str(st["cfg"].get("tag") or st["key"])

    @staticmethod
    def _fixed_level(tools: list[str] | None) -> str | None:
        # 4x-UltraSharp ตั้งชื่อตามตัวคูณของโมเดล (UP-4x) ตามที่ใช้กันทั่วไป
        return "4x" if tools == ["UltraSharp"] else None

    def _tools_of(self, results: list, stages: list[dict]) -> list[str] | None:
        done = results[0][0].get("stages") or []
        tags = [self._stage_tag(st) for st in stages if st["key"] in done]
        return tags or None

    async def _name_upscaled(self, source: dict, item: dict, stages_so_far: list[dict]) -> dict:
        """ไฟล์อัพสเกล: {ชื่อไฟล์ต้นฉบับ}_UP-{ระดับจริง}_{เครื่องมือ[-เครื่องมือ]}.mp4 ไม่เขียนทับไฟล์เดิม"""
        tools = [self._stage_tag(st) for st in stages_so_far]
        size = await asyncio.to_thread(naming.probe, self._path(item))
        ext = os.path.splitext(item["filename"])[1].lower() or ".mp4"
        name = naming.upscaled_name(source["filename"], size, tools, ext, self._fixed_level(tools))
        return await asyncio.to_thread(naming.rename_output, self.ctx.output_dir, item, name)

    def _upscale_stages(self, reg: dict, key: str, label: str | None = None, image: bool = False) -> list[dict]:
        """แปลงตัวเลือก Post-Upscale เป็นรายการรอบ [{key, cfg, wf}] (ตัวเดียว = 1 รอบ, chain = หลายรอบ)
        Smart: เลือกสูตรตามชนิดช็อต (label) หรือ default ของ Smart ในโหมด Manual
        image=True ใช้ workflow ภาพนิ่ง (upscale_image.json: LoadImage → ... → SaveImage)"""
        ups = reg.get("upscalers", {})
        key = wb.resolve_smart(ups, key, label)
        up = ups.get(key) or {}
        steps = up.get("chain") or ([{"use": key}] if up.get("workflow") else [])
        out = []
        for st in steps:
            base = ups.get(st["use"])
            if not base or not base.get("workflow"):
                raise ComfyError(f"registry: chain ของ {key} อ้างถึงตัวอัพสเกล {st['use']} ที่ไม่มี")
            cfg = {**base, **{k: v for k, v in st.items() if k != "use"}}
            if image:
                cfg["workflow"] = IMAGE_UPSCALE_WF
                if "image_scale" in cfg:
                    cfg["scale"] = cfg["image_scale"]
            out.append({"key": st["use"], "cfg": cfg, "wf": self._upscale_workflow(cfg)})
        return out

    def _upscale_workflow(self, cfg: dict) -> dict:
        """ใช้ไฟล์บน Drive ก่อน แต่ถ้าเป็นไฟล์รุ่นเก่าที่ยังไม่มีทางเลือกนี้ (คัดลอกไว้ก่อนอัปเดต) ใช้ไฟล์ใน repo แทน"""
        wf = wb.load_workflow(self.ctx.workflow_path(cfg["workflow"]))
        pre = cfg["branch"] + "/"
        if not any(wb.title(n).startswith(pre) for n in wf.values()):
            repo = os.path.join(self.ctx.repo_dir, "workflows", cfg["workflow"])
            if os.path.exists(repo):
                wf = wb.load_workflow(repo)
        return wf

    async def _upscale(self, job: dict, stages: list[dict], results: list, n_shots: int, total: int):
        set_phase(job, "upscale")
        done = n_shots
        for si, st in enumerate(stages):
            key, cfg = st["key"], st["cfg"]
            tag = f"รอบ {si + 1}/{len(stages)} " if len(stages) > 1 else ""
            todo = [r for r in results if not r[0].get("_up_failed")]
            if cfg.get("advanced") and todo and await self.ctx.comfy.has_node(cfg.get("advanced_node", "")) is False:
                cfg = {k: v for k, v in cfg.items() if k != "advanced"}
                st = {**st, "cfg": cfg}
                stages[si] = st
                self._log(job, f"ℹ️ ไม่มีโหนด {st['cfg'].get('advanced_node')} ใช้ FlashVSR แบบ preset แทน")
            if cfg.get("node") and todo:
                has = await self.ctx.comfy.has_node(cfg["node"])
                if has is False:
                    self._log(job, f"⚠️ ข้ามอัพสเกล {tag}{key}: ComfyUI ยังไม่มีโหนด {cfg['node']} "
                                   "(รันขั้นที่ 2 ใหม่หลังติ๊กโหลดชุดนี้ในขั้นที่ 3 แล้วรีสตาร์ทขั้นที่ 5)")
                    done += len(results)
                    continue
            self._log(job, f"ล้าง VRAM ก่อนอัพสเกล {tag}{key} ({len(todo)} ช็อต)")
            await self.ctx.comfy.free()
            for result, label, prefix, seed in results:
                done += 1
                if result.get("_up_failed"):
                    continue
                src = result["upscaled"] or result["file"]
                ulabel = f"{label} · อัพสเกล {tag}{key}"
                # รอบกลางของสูตร 2 ต่อ (เช่น SeedVR2 ก่อน FlashVSR) บันทึกเป็นไฟล์กลางคุณภาพสูง CRF 12
                # ไม่ให้เสียรายละเอียดจากการเข้ารหัสซ้ำในรอบถัดไป (รอบสุดท้ายใช้ค่าบันทึกเดิม)
                scfg = dict(cfg, crf=CRF_INTERMEDIATE) if si < len(stages) - 1 and not cfg.get("crf") else cfg
                up = wb.build_upscale(st["wf"], scfg, video_file=self._annotated(src), seed=seed,
                                      filename_prefix=f"{prefix or 'RMB_up_' + job['id']}_{key}")
                try:
                    up_out = await self._run_prompt(job, up, done - 1, total, ulabel)
                except ComfyError as e:
                    if job.get("_cancel"):
                        raise
                    result["_up_failed"] = True
                    keep = "ไฟล์จากรอบก่อน" if result["upscaled"] else "ไฟล์ต้นฉบับ"
                    self._log(job, f"{ulabel}: ⚠️ อัพสเกลไม่ผ่าน ใช้{keep}แทน ({str(e)[:200]})")
                    # ล้าง VRAM ก่อนช็อตถัดไป: OOM/หน่วยความจำค้างจากช็อตที่ล้มไม่ให้ลามไปทั้งรอบ
                    await self.ctx.comfy.free()
                    continue
                up_saved = self._first(up_out, wb.find(up, "RMB:save"))
                if up_saved:
                    result.setdefault("stages", []).append(key)
                    up_saved = await self._name_upscaled(result["file"], up_saved,
                                                         [x for x in stages if x["key"] in result["stages"]])
                    result["upscaled"] = up_saved
                    if len(stages) > 1:
                        result.setdefault("stage_files", []).append(up_saved)
                    self._log(job, f"{ulabel}: 💾 บันทึกแล้ว outputs/{self._rel(up_saved)}")
                job["progress"] = round(100 * done / total, 1)
                self.save()
            # ล้าง VRAM หลังจบแต่ละรอบด้วย (รันหลายไฟล์ต่อเนื่อง/งานถัดไปไม่ค้างโมเดลอัพสเกลไว้)
            await self.ctx.comfy.free()
        for result, *_ in results:
            result.pop("_up_failed", None)
            job["shot_states"][result["shot"] - 1] = "done"
        self.save()

    async def _concat(self, job: dict, items: list[dict], name: str, tools: list[str] | None = None):
        """ต่อทุกช็อตเป็นไฟล์เดียว: เขียนลงดิสก์ Colab ก่อนแล้วค่อยย้ายเข้า Drive (ไม่ทิ้งไฟล์ครึ่ง ๆ ไว้บน Drive ถ้าล้ม)
        และลบไฟล์ชั่วคราวทุกครั้ง"""
        paths = [os.path.join(self.ctx.output_dir, it.get("subfolder") or "", it["filename"]) for it in items]
        tmpdir = os.path.join(tempfile.gettempdir(), "rmb_concat")
        os.makedirs(tmpdir, exist_ok=True)
        lst = os.path.join(tmpdir, f"{job['id']}.txt")
        part = os.path.join(tmpdir, f"{job['id']}_{name}")
        dst = os.path.join(self.ctx.output_dir, name)
        self._log(job, f"ต่อ {len(paths)} ช็อตเป็นไฟล์เดียว → outputs/{name}")
        try:
            with open(lst, "w") as fh:
                fh.writelines("file '" + p.replace("'", "'\\''") + "'\n" for p in paths)
            proc = await asyncio.create_subprocess_exec(
                "ffmpeg", "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", lst, "-c:v", "libx264",
                "-crf", "18", "-preset", "medium", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", part,
                stderr=asyncio.subprocess.PIPE)
            _, err = await proc.communicate()
            if proc.returncode != 0:
                self._log(job, f"⚠️ ต่อไฟล์ไม่สำเร็จ (แต่ละช็อตยังอยู่ครบ): {err.decode()[-300:]}")
                return
            size = await asyncio.to_thread(naming.probe, part)
            stem = os.path.splitext(name)[0]
            if size:
                name = (stem + naming.up_tag(*size, tools, self._fixed_level(tools)) if tools
                        else f"{stem}_{size[0]}x{size[1]}") + ".mp4"
            dst = await asyncio.to_thread(naming.unique, os.path.join(self.ctx.output_dir, name))
            await asyncio.to_thread(shutil.move, part, dst)
            name = os.path.basename(dst)
            job["full"] = {"filename": name, "subfolder": "", "type": "output"}
            self._log(job, f"💾 บันทึกแล้ว outputs/{name}")
        finally:
            for f in (lst, part):
                try:
                    os.remove(f)
                except OSError:
                    pass
