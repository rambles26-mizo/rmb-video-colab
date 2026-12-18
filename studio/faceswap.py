"""🎭 Face Swap (ComfyUI-ReActor): ภาพหน้า 1 ภาพ + วิดีโอต้นแบบ 1 คลิป → วิดีโอที่เปลี่ยนหน้าแล้ว (เสียงเดิมครบ)

โหนด: Gourieff/ComfyUI-ReActor (ReActorFaceSwap) · โมเดลสลับหน้า inswapper_128.onnx (InsightFace)
     + ซ่อมหน้า (ไม่บังคับ) CodeFormer v0.1.0 / GFPGAN v1.4
⚠ inswapper_128.onnx ของ InsightFace อนุญาตเฉพาะงานวิจัย / ไม่ใช่เชิงพาณิชย์ (non-commercial) ห้ามนำผลงานไปใช้หารายได้

ติดตั้งเฉพาะสิ่งที่ยังไม่มี (ไม่โหลดซ้ำ):
  - โมเดล: มีใน ComfyUI/models แล้ว = ใช้เลย · มีบน Drive (RMB_Video_Source/models/) = ลิงก์ · ไม่มีทั้งคู่ = โหลดลง Drive (.part) แล้วลิงก์
  - โหนด: ComfyUI ไม่รู้จัก ReActorFaceSwap และยังไม่มีโฟลเดอร์ custom_nodes/ComfyUI-ReActor = git clone + install.py
    (ต้องรีสตาร์ท ComfyUI หนึ่งครั้งให้โหลดโหนดใหม่) · notebook ขั้นที่ 2/3 ก็ติดตั้งให้เมื่อติ๊กชุด faceswap_reactor

workflow (โหนดหลักของ ComfyUI + ReActor):
  LoadImage(ภาพหน้า) ─┐
  LoadVideo → GetVideoComponents ─ images → ReActorFaceSwap → CreateVideo(images, audio เดิม, fps เดิม) → SaveVideo
หลังเรนเดอร์ ถ้าไฟล์ผลไม่มีเสียงแต่ต้นฉบับมี → ffmpeg remux เสียงต้นฉบับเข้า (-c:v copy ไม่เข้ารหัสภาพใหม่)
จบงาน = ล้าง VRAM (กติกา L4 24GB)
"""
from __future__ import annotations

import asyncio
import json
import os
import shutil
import subprocess
import sys
import urllib.request

NODE = "ReActorFaceSwap"
NODE_REPO = "https://github.com/Gourieff/ComfyUI-ReActor"
NODE_DIR = "ComfyUI-ReActor"
HF = "https://huggingface.co/datasets/Gourieff/ReActor/resolve/main/models"
SWAP_MODEL = {"folder": "insightface", "file": "inswapper_128.onnx", "url": f"{HF}/inswapper_128.onnx", "size_gb": 0.53}
RESTORERS = {
    "none": None,
    "codeformer": {"folder": "facerestore_models", "file": "codeformer-v0.1.0.pth", "url": f"{HF}/facerestore_models/codeformer-v0.1.0.pth", "size_gb": 0.36},
    "gfpgan": {"folder": "facerestore_models", "file": "GFPGANv1.4.pth", "url": f"{HF}/facerestore_models/GFPGANv1.4.pth", "size_gb": 0.33},
}
DETECTORS = ["retinaface_resnet50", "retinaface_mobile0.25", "YOLOv5l", "YOLOv5n"]
GENDERS = ["no", "female", "male"]
MAX_SECONDS = 120          # ReActor เก็บทุกเฟรมใน RAM: จำกัดความยาวกันหน่วยความจำ Colab เต็ม
SUBDIR = "faceswap"
LICENSE_NOTE = ("inswapper_128.onnx (InsightFace) อนุญาตเฉพาะงานส่วนตัว / วิจัย ไม่ใช่เชิงพาณิชย์ (non-commercial) · "
                "ห้ามใช้หน้าบุคคลจริงโดยไม่ได้รับอนุญาต")
VIDEO_EXT = (".mp4", ".mov", ".webm", ".mkv", ".m4v")
IMAGE_EXT = (".png", ".jpg", ".jpeg", ".webp")


# ---------------------------------------------------------------- ตัวช่วยล้วน (ทดสอบได้)
def clamp(v, lo, hi, default):
    try:
        return min(max(float(v), lo), hi)
    except (TypeError, ValueError):
        return default


def normalize(req: dict) -> dict:
    """คำขอจากหน้าเว็บ → ค่าที่ใช้จริง (ค่าแปลก ๆ กลับเป็นค่าตั้งต้น)"""
    restore = str(req.get("restore") or "codeformer").lower()
    return {
        "face": str(req.get("face") or "").strip(),
        "video": str(req.get("video") or "").strip(),
        "restore": restore if restore in RESTORERS else "codeformer",
        "visibility": clamp(req.get("visibility"), 0.1, 1.0, 1.0),
        "codeformer_weight": clamp(req.get("codeformer_weight"), 0.0, 1.0, 0.5),
        "detector": req.get("detector") if req.get("detector") in DETECTORS else DETECTORS[0],
        "gender": req.get("gender") if req.get("gender") in GENDERS else "no",
        "faces_index": str(req.get("faces_index") or "0").strip() or "0",
        "keep_audio": req.get("keep_audio", True) is not False,
        "name": str(req.get("name") or "faceswap").strip() or "faceswap",
    }


def build_prompt(face: str, video: str, opts: dict, prefix: str = "RMB_faceswap") -> dict:
    """workflow แบบ API ของ ComfyUI (face / video = ชื่อไฟล์ในโฟลเดอร์ input = refmods/)"""
    rest = RESTORERS.get(opts.get("restore", "none"))
    p = {
        "1": {"class_type": "LoadImage", "inputs": {"image": face}, "_meta": {"title": "RMB:face"}},
        "2": {"class_type": "LoadVideo", "inputs": {"file": video}, "_meta": {"title": "RMB:video_in"}},
        "3": {"class_type": "GetVideoComponents", "inputs": {"video": ["2", 0]}, "_meta": {"title": "RMB:components"}},
        "4": {"class_type": NODE, "inputs": {
            "enabled": True, "input_image": ["3", 0], "source_image": ["1", 0], "swap_model": SWAP_MODEL["file"],
            "facedetection": opts.get("detector", DETECTORS[0]), "face_restore_model": rest["file"] if rest else "none",
            "face_restore_visibility": float(opts.get("visibility", 1.0)), "codeformer_weight": float(opts.get("codeformer_weight", 0.5)),
            "detect_gender_input": opts.get("gender", "no"), "detect_gender_source": "no",
            "input_faces_index": opts.get("faces_index", "0"), "source_faces_index": "0", "console_log_level": 1},
            "_meta": {"title": "RMB:reactor"}},
        "5": {"class_type": "CreateVideo", "inputs": {"images": ["4", 0], "fps": ["3", 2]}, "_meta": {"title": "RMB:video"}},
        "6": {"class_type": "SaveVideo", "inputs": {"video": ["5", 0], "filename_prefix": prefix, "format": "mp4", "format.codec": "auto"},
              "_meta": {"title": "RMB:save"}},
    }
    if opts.get("keep_audio", True):
        p["5"]["inputs"]["audio"] = ["3", 1]
    return p


def models_needed(restore: str) -> list[dict]:
    out = [SWAP_MODEL]
    if RESTORERS.get(restore):
        out.append(RESTORERS[restore])
    return out


# ---------------------------------------------------------------- สถานะ + ติดตั้งเฉพาะที่ขาด
def comfy_root(ctx) -> str:
    return os.path.dirname(os.path.abspath(ctx.local_models_dir))


def _ok(p: str) -> bool:
    return os.path.exists(p) and os.path.getsize(p) > 0


def model_state(ctx, m: dict) -> str:
    """local = อยู่ใน ComfyUI/models แล้ว · drive = มีบน Drive (ยังไม่ลิงก์) · missing = ต้องโหลด"""
    if _ok(os.path.join(ctx.local_models_dir, m["folder"], m["file"])):
        return "local"
    if _ok(os.path.join(ctx.models_dir, m["folder"], m["file"])):
        return "drive"
    return "missing"


def node_dir(ctx) -> str:
    return os.path.join(comfy_root(ctx), "custom_nodes", NODE_DIR)


def status(ctx, node: bool | None = None) -> dict:
    return {
        "node": node, "node_dir": os.path.isdir(node_dir(ctx)), "repo": NODE_REPO,
        "models": {k: (model_state(ctx, m) if m else None) for k, m in [("inswapper", SWAP_MODEL), *[(k, v) for k, v in RESTORERS.items() if v]]},
        "restorers": list(RESTORERS), "detectors": DETECTORS, "genders": GENDERS, "max_seconds": MAX_SECONDS,
        "license": LICENSE_NOTE,
    }


def _download(url: str, dest: str, log) -> None:
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    part = dest + ".part"
    log(f"⬇️ โหลด {os.path.basename(dest)} (ครั้งแรกครั้งเดียว เก็บบน Drive)")
    headers = {"User-Agent": "rmb-studio"}
    tok = os.environ.get("HF_TOKEN")
    if tok:
        headers["Authorization"] = f"Bearer {tok}"
    with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=60) as r, open(part, "wb") as fo:
        shutil.copyfileobj(r, fo, 8 * 1024 * 1024)
    if os.path.getsize(part) < 1024:
        os.remove(part)
        raise RuntimeError(f"ไฟล์ที่โหลดเล็กผิดปกติ: {url}")
    os.replace(part, dest)


def ensure_models(ctx, restore: str, log=print, fetch=_download) -> list[str]:
    """โมเดลที่ขาด: Drive → ลิงก์เข้า ComfyUI/models · ไม่มีบน Drive → โหลดลง Drive ก่อน (คืนรายชื่อไฟล์ที่โหลดใหม่)"""
    fetched = []
    for m in models_needed(restore):
        st = model_state(ctx, m)
        if st == "local":
            continue
        drive = os.path.join(ctx.models_dir, m["folder"], m["file"])
        if st == "missing":
            fetch(m["url"], drive, log)
            fetched.append(m["file"])
        local = os.path.join(ctx.local_models_dir, m["folder"], m["file"])
        os.makedirs(os.path.dirname(local), exist_ok=True)
        if os.path.lexists(local):
            os.remove(local)
        try:
            os.symlink(drive, local)
        except OSError:
            shutil.copyfile(drive, local)
        log(f"🔗 models/{m['folder']}/{m['file']} พร้อมใช้")
    return fetched


def ensure_node(ctx, log=print, run=subprocess.run) -> bool:
    """ยังไม่มีโฟลเดอร์โหนด = git clone + ติดตั้ง (True = ติดตั้งใหม่ ต้องรีสตาร์ท ComfyUI) · มีแล้ว = ไม่ทำอะไร"""
    dest = node_dir(ctx)
    if os.path.isdir(dest):
        return False
    log(f"⬇️ ติดตั้ง custom node {NODE_REPO}")
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    run(["git", "clone", "--depth", "1", NODE_REPO, dest], check=True, capture_output=True, timeout=300)
    if os.path.exists(os.path.join(dest, "install.py")):
        run([sys.executable, "install.py"], cwd=dest, check=False, capture_output=True, timeout=900)
    elif os.path.exists(os.path.join(dest, "requirements.txt")):
        run([sys.executable, "-m", "pip", "install", "-q", "-r", "requirements.txt"], cwd=dest, check=False, capture_output=True, timeout=900)
    return True


# ---------------------------------------------------------------- ไฟล์ + เสียง
def media_info(path: str) -> dict:
    """{"seconds": float | None, "audio": bool} จาก ffprobe (ไม่มี ffprobe = ไม่รู้)"""
    try:
        r = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration:stream=codec_type", "-of", "json", path],
                           capture_output=True, text=True, timeout=30)
        d = json.loads(r.stdout or "{}")
    except Exception:
        return {"seconds": None, "audio": False}
    try:
        sec = float(d.get("format", {}).get("duration"))
    except (TypeError, ValueError):
        sec = None
    return {"seconds": sec, "audio": any(s.get("codec_type") == "audio" for s in d.get("streams", []))}


def remux_audio(video: str, source: str) -> bool:
    """ใส่เสียงต้นฉบับกลับเข้าไฟล์ผล (ภาพไม่เข้ารหัสใหม่) · True = remux แล้ว"""
    tmp = video + ".remux.mp4"
    r = subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", video, "-i", source, "-map", "0:v:0", "-map", "1:a:0",
                        "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart", tmp],
                       capture_output=True, text=True, timeout=600)
    if r.returncode != 0 or not _ok(tmp):
        if os.path.exists(tmp):
            os.remove(tmp)
        return False
    os.replace(tmp, video)
    return True


# ---------------------------------------------------------------- งานในคิว GPU
async def run(jm, job: dict):
    import naming
    from jobs import ComfyError, set_phase
    ctx, req = jm.ctx, job["request"]
    log = lambda m: jm._log(job, m)  # noqa: E731
    root = os.path.realpath(ctx.input_dir)
    face_p, video_p = os.path.join(root, req["face"]), os.path.join(root, req["video"])
    set_phase(job, "prepare")
    log(f"⚠️ {LICENSE_NOTE}")
    # 1) โมเดลที่ขาด (โหลดเฉพาะที่ไม่มี)
    job["detail"] = "ตรวจโมเดล ReActor"
    try:
        got = await asyncio.to_thread(ensure_models, ctx, req["restore"], log)
    except Exception as e:
        raise ComfyError(f"เตรียมโมเดล Face Swap ไม่สำเร็จ: {e}")
    if got:
        log(f"✅ โหลดโมเดลใหม่ {len(got)} ไฟล์: {', '.join(got)}")
    # 2) โหนด ReActor
    has = await ctx.comfy.has_node(NODE)
    if has is False:
        try:
            fresh = await asyncio.to_thread(ensure_node, ctx, log)
        except Exception as e:
            raise ComfyError(f"ติดตั้งโหนด ComfyUI-ReActor ไม่สำเร็จ: {e}")
        raise ComfyError("ติดตั้งโหนด ComfyUI-ReActor แล้ว ต้องรีสตาร์ท ComfyUI หนึ่งครั้ง (notebook ขั้นที่ 7 → ขั้นที่ 5) แล้วกดเรนเดอร์ใหม่"
                         if fresh else "ComfyUI ยังไม่โหลดโหนด ReActorFaceSwap: รีสตาร์ท ComfyUI (ขั้นที่ 7 → ขั้นที่ 5) แล้วลองใหม่")
    # 3) เรนเดอร์
    set_phase(job, "render")
    src = await asyncio.to_thread(media_info, video_p)
    log(f"🎭 สลับหน้า: {req['face']} → {req['video']}" + (f" ({src['seconds']:.1f} วิ)" if src["seconds"] else "")
        + f" · ซ่อมหน้า {req['restore']} · {req['detector']}")
    prompt = build_prompt(req["face"], req["video"], req, prefix="RMB_faceswap")
    outputs = await jm._run_prompt(job, prompt, 0, 1, "Face Swap")
    saved = jm._first(outputs, "6")
    if not saved:
        raise ComfyError("ComfyUI ไม่ส่งไฟล์วิดีโอกลับมา ดูสาเหตุใน log")
    # 4) เสียงต้นฉบับ
    set_phase(job, "save")
    path = jm._path(saved)
    if req.get("keep_audio", True) and src["audio"]:
        out = await asyncio.to_thread(media_info, path)
        if not out["audio"]:
            ok = await asyncio.to_thread(remux_audio, path, video_p)
            log("🔊 ใส่เสียงต้นฉบับกลับแล้ว (remux)" if ok else "⚠️ ใส่เสียงต้นฉบับไม่สำเร็จ ไฟล์ผลไม่มีเสียง")
        else:
            log("🔊 เสียงต้นฉบับอยู่ครบ")
    # 5) ตั้งชื่อ + ย้ายเข้า outputs/faceswap/
    size = await asyncio.to_thread(naming.probe, path)
    os.makedirs(os.path.join(ctx.output_dir, SUBDIR), exist_ok=True)
    new = naming.render_name(job["name"], 1, 1, size, ".mp4")
    dst_rel = f"{SUBDIR}/{new}"
    await asyncio.to_thread(shutil.move, path, os.path.join(ctx.output_dir, dst_rel))
    item = {"filename": new, "subfolder": SUBDIR, "type": "output"}
    meta = {"face": req["face"], "video": req["video"], "restore": req["restore"], "detector": req["detector"],
            "swap_model": SWAP_MODEL["file"], "node": NODE_REPO, "license": LICENSE_NOTE}
    with open(os.path.join(ctx.output_dir, SUBDIR, os.path.splitext(new)[0] + ".json"), "w", encoding="utf-8") as fh:
        json.dump(meta, fh, ensure_ascii=False, indent=1)
    job["results"].append({"shot": 1, "file": item, "upscaled": None, "last_frame": None, "seed": None})
    job["full"] = item
    job["progress"] = 100.0
    log(f"💾 บันทึกแล้ว outputs/{dst_rel}")
    # 6) ล้าง VRAM ทุกครั้งหลังจบ (L4 24GB)
    try:
        fr = await ctx.comfy.free()
        log("🧹 ล้าง VRAM แล้ว" if not isinstance(fr, dict) or fr.get("ok", True) else f"⚠️ ล้าง VRAM ไม่ผ่าน ({fr.get('error')})")
    except Exception as e:
        log(f"⚠️ ล้าง VRAM ไม่ผ่าน ({e})")
