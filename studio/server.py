"""RMB Video Studio — เว็บเซิร์ฟเวอร์ (aiohttp) ที่คุม ComfyUI ผ่าน API 127.0.0.1:8188

    python studio/server.py --work-dir /content/drive/MyDrive/ComfyUI/RMB_Video_Source --port 7860

- หน้าเว็บ Studio + Dashboard ที่ /
- ComfyUI เต็มรูปแบบผ่าน proxy ที่ /comfy/  (จึงใช้ tunnel แค่เส้นเดียว)
- สถานะสดผ่าน WebSocket /ws/live (ส่งทุก 1 วินาที) และ GET /api/system-status สำรอง
"""
from __future__ import annotations

import argparse
import asyncio
import base64
import collections
import json
import os
import re
import shutil
import urllib.parse
import subprocess
import sys
import threading
import time

import yaml
from aiohttp import ClientConnectorError, ClientSession, ClientTimeout, WSMsgType, web

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import notify  # noqa: E402
from autoflow import AutoFlow  # noqa: E402
from comfy_client import ComfyClient  # noqa: E402
from gemini import Gemini, GeminiUnavailable  # noqa: E402
from jobs import JobManager, is_image, image_capable  # noqa: E402
from autoflow_worker import AutoflowWorker  # noqa: E402
from monitor import Monitor  # noqa: E402
from stats import Stats  # noqa: E402
from cu_ledger import CULedger  # noqa: E402
from elevenlabs import ElevenLabs, ElevenLabsError  # noqa: E402
import naming  # noqa: E402
import workflow_builder as wb  # noqa: E402
import userdata  # noqa: E402
import music_bridge  # noqa: E402
import studios  # noqa: E402
import overview  # noqa: E402
import charsheet  # noqa: E402
import assets as assetlib  # noqa: E402
import clone_mode  # noqa: E402
import compare_tools  # noqa: E402
import drive_paths  # noqa: E402
import pipeline_manifest as pm  # noqa: E402
import pipeline_runner  # noqa: E402
import pipeline_webhook  # noqa: E402
from cpp3d import Cpp3D, LICENSE_NOTE as CPP3D_LICENSE  # noqa: E402

STATIC = os.path.join(HERE, "static")
IMAGE_EXT = (".png", ".jpg", ".jpeg", ".webp")
VIDEO_EXT = (".mp4", ".mov", ".webm", ".mkv")
AUDIO_EXT = (".wav", ".mp3", ".flac", ".m4a", ".ogg", ".aac")
UI_VERSION = "2.34.0"
DEFAULT_WORK_DIR = "/content/drive/MyDrive/ComfyUI/RMB_Video_Source"


# ======================================================================= log tail
class LogTail:
    """อ่านเฉพาะส่วนที่เพิ่มของไฟล์ log (ตาม offset) เก็บไว้ 3000 บรรทัด พร้อมเลขลำดับและระดับ"""

    def __init__(self, path: str):
        self.path = path
        self.lines = collections.deque(maxlen=3000)   # (seq, level, text)
        self.seq = 0
        threading.Thread(target=self._loop, daemon=True).start()

    @staticmethod
    def level(text: str) -> str:
        t = text.lower()
        if any(k in t for k in ("error", "traceback", "exception", "!!! ", "out of memory", "failed")):
            return "error"
        if "warn" in t:
            return "warn"
        return "info"

    def _loop(self):
        pos, buf = 0, ""
        while True:
            try:
                size = os.path.getsize(self.path)
                if size < pos:
                    pos = 0
                if size > pos:
                    with open(self.path, encoding="utf-8", errors="replace") as fh:
                        fh.seek(pos)
                        buf += fh.read(1_000_000)
                        pos = fh.tell()
                    *done, buf = buf.split("\n")
                    for ln in done:
                        ln = re.sub(r"\x1b\[[0-9;]*m", "", ln.rstrip("\r"))
                        if ln.strip():
                            self.seq += 1
                            self.lines.append((self.seq, self.level(ln), ln))
            except OSError:
                pass
            time.sleep(1)

    def since(self, seq: int, level: str = "all", limit: int = 400) -> list:
        out = [l for l in self.lines if l[0] > seq and (level == "all" or l[1] == level or
                                                         (level == "warn" and l[1] == "error"))]
        return out[-limit:]


# ======================================================================= context
class Ctx:
    def __init__(self, args):
        self.args = args
        self.work_dir = args.work_dir
        self.repo_dir = args.repo_dir
        self.input_dir = args.input_dir
        self.output_dir = args.output_dir
        self.models_dir = os.path.join(self.work_dir, "models")
        self.local_models_dir = args.local_models_dir
        self.comfy = ComfyClient(args.comfy_url)
        self.monitor = Monitor(self.work_dir)
        self.stats = Stats(self.work_dir)
        self.cu = CULedger("ComfyUI", path=os.environ.get("RMB_CU_LEDGER") or
                           os.path.join(os.path.dirname(os.path.abspath(self.work_dir)), "colab_cu_ledger.json"))
        self._cu_read_at = 0.0
        self.log = LogTail(args.comfy_log)
        self.slog = userdata.StudioLog()                    # log ของ Studio / Backend API
        self.hidden = userdata.HiddenHistory(self.work_dir)  # การ์ดที่ "ลบเฉพาะจากหน้าเว็บ"
        self.chips = userdata.ChipStore(self.work_dir)       # สถิติ/พรีเซตคีย์ลัด Prompt
        self.story_takes = userdata.StoryTakes(self.work_dir)  # Take ของ Pro Storyboard (รูปแบบ takes[] ของ AutoFlow)
        self.clones = clone_mode.ClonePlans(self.work_dir, self.input_dir)  # 🧬 Clone Mode (Auto-Slice V2V) v3 P6.5
        self._registry = None
        self._registry_at = 0
        self._studios = (0.0, None)   # (เวลาอ่าน, ผล) ของ config/studios.yaml แคช 30 วิ เหมือน registry
        self.gemini = Gemini((self.registry() or {}).get("gemini"))
        self.cpp3d = Cpp3D(getattr(args, "cpp3d_dir", None), (self.registry() or {}).get("cpp3d"))   # 🧊 C++ 3D Scene
        self.eleven = ElevenLabs(self.work_dir)
        self.autoflow = AutoFlow()
        self.tunnel_url = os.environ.get("RMB_TUNNEL_URL")
        self.needs_restart = False
        self.git = self._git_info()
        self.started_at = time.time()
        self._models_cache = (0, {})
        self.jobs: JobManager | None = None
        self.af_worker: AutoflowWorker | None = None   # 🤖 AutoFlow Background Worker (เฟส 4)
        self.gpu_lock: asyncio.Lock | None = None
        # กิจกรรมของผู้ใช้ในหน้าเว็บ (POST /api/activity) ใช้กัน Auto-Unassign ปิดเครื่องระหว่างทำงาน Manual ที่ไม่ใช้ GPU
        self.activity: dict = {"at": 0.0, "source": None}

    def touch(self, source: str | None = None):
        self.activity = {"at": time.time(), "source": source or "ui"}

    # ------------------------------------------------------------ registry + workflows
    def registry(self, force=False) -> dict:
        if self._registry is None or force or time.time() - self._registry_at > 30:
            with open(os.path.join(self.repo_dir, "config", "models_registry.yaml"), encoding="utf-8") as fh:
                reg = yaml.safe_load(fh)
            local = os.path.join(self.work_dir, "models_registry.local.yaml")
            if os.path.exists(local):
                with open(local, encoding="utf-8") as fh:
                    reg = _merge(reg, yaml.safe_load(fh) or {})
            self._registry, self._registry_at = reg, time.time()
        return self._registry

    def studios(self, force=False) -> dict:
        at, data = self._studios
        if data is None or force or time.time() - at > 30:
            data = studios.load(self.repo_dir, self.work_dir)
            self._studios = (time.time(), data)
        return data

    def workflow_path(self, name: str) -> str:
        for base in (os.path.join(self.work_dir, "workflows"), os.path.join(self.repo_dir, "workflows")):
            p = os.path.join(base, name)
            if os.path.exists(p):
                return p
        raise FileNotFoundError(f"ไม่พบ workflow {name}")

    def model_files(self) -> dict:
        """ไฟล์โมเดลที่มีจริง (Drive + ดิสก์ Colab) แคช 30 วินาที"""
        at, cache = self._models_cache
        if time.time() - at < 30:
            return cache
        found: dict[str, set] = collections.defaultdict(set)
        for base in (self.models_dir, self.local_models_dir):
            if not base or not os.path.isdir(base):
                continue
            for folder in os.listdir(base):
                p = os.path.join(base, folder)
                if os.path.isdir(p):
                    for root, _, files in os.walk(p):
                        for f in files:
                            if f.endswith((".safetensors", ".gguf", ".pt", ".pth", ".ckpt", ".bin")):
                                found[folder].add(os.path.relpath(os.path.join(root, f), p).replace("\\", "/"))
        self._models_cache = (time.time(), found)
        return found

    def _git_info(self) -> dict:
        try:
            out = subprocess.run(["git", "-C", self.repo_dir, "log", "-1", "--format=%h|%s|%cI"],
                                 capture_output=True, text=True, timeout=5).stdout.strip()
            h, s, d = out.split("|", 2)
            return {"commit": h, "subject": s, "date": d}
        except Exception:
            return {"commit": None, "subject": None, "date": None}

    def refmods(self, ext=IMAGE_EXT) -> list[str]:
        out = []
        if os.path.isdir(self.input_dir):
            for root, dirs, files in os.walk(self.input_dir):
                dirs[:] = [d for d in dirs if not d.startswith((".", "_"))]
                for f in sorted(files):
                    if f.lower().endswith(ext) and not f.startswith("."):
                        out.append(os.path.relpath(os.path.join(root, f), self.input_dir).replace("\\", "/"))
        return sorted(out)

    def ref_media(self) -> dict:
        audios = self.refmods(AUDIO_EXT)
        # music: เพลงจาก rmb-music-colab ใน refmods/from_music/ (+ title/bpm จาก .json คู่กัน) ให้เมนู @ / ช่องเสียงแสดงก่อน
        return {"images": self.refmods(IMAGE_EXT), "videos": self.refmods(VIDEO_EXT), "audios": audios,
                "music": music_bridge.music_list(self.input_dir, audios)}

    # ------------------------------------------------------------ Preset ค่าที่ชอบ (เก็บบน Drive)
    @property
    def favorites_path(self) -> str:
        return os.path.join(self.work_dir, "studio_favorites.json")

    def favorites(self) -> dict:
        try:
            with open(self.favorites_path, encoding="utf-8") as fh:
                data = json.load(fh)
            return data if isinstance(data, dict) else {}
        except (OSError, ValueError):
            return {}

    def save_favorites(self, data: dict) -> None:
        tmp = self.favorites_path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(data, fh, ensure_ascii=False, indent=1)
        os.replace(tmp, self.favorites_path)


def _merge(a: dict, b: dict) -> dict:
    out = dict(a)
    for k, v in (b or {}).items():
        out[k] = _merge(out[k], v) if isinstance(v, dict) and isinstance(out.get(k), dict) else v
    return out


# ======================================================================= payloads
def models_check(ctx: Ctx) -> dict:
    reg, have = ctx.registry(), ctx.model_files()

    def ok(fk):
        f = reg["files"][fk]
        return f["file"] in have.get(f["folder"], set())

    bundles = []
    for key, b in reg["bundles"].items():
        files = [{"folder": reg["files"][fk]["folder"], "file": reg["files"][fk]["file"], "ready": ok(fk),
                  "size_gb": reg["files"][fk].get("size_gb")} for fk in b["files"]]
        bundles.append({"key": key, "label": b["label"], "category": b.get("category"),
                        "ready": all(f["ready"] for f in files), "files": files})

    def missing(keys):
        return sorted({f"{f['folder']}/{f['file']}" for b in bundles if b["key"] in (keys or []) for f in b["files"]
                       if not f["ready"]})

    return {"bundles": bundles, "missing": missing, "categories": reg.get("categories", {})}


_WF_INFO: dict = {}


def wf_info(ctx: Ctx, name: str | None) -> dict:
    """ความสามารถของ workflow (ใช้ซ่อน/แสดงตัวเลือกในหน้าเว็บ) แคชตามเวลาแก้ไขไฟล์"""
    if not name:
        return {}
    try:
        path = ctx.workflow_path(name)
        key = (path, os.path.getmtime(path))
        if key not in _WF_INFO:
            with open(path, encoding="utf-8") as fh:
                wf = json.load(fh)
            nodes = [v for v in wf.values() if isinstance(v, dict) and "class_type" in v]
            titles = {v.get("_meta", {}).get("title", "") for v in nodes}
            classes = {v["class_type"] for v in nodes}
            _WF_INFO[key] = {
                "audio": "RMB:audio_vae" in titles,
                "ref_media": "MiniMaxH3ReferenceToVideo" in classes,
                "ref_size": "MiniMaxH3ReferenceToVideo" in classes,
                "shift": "h3" if "RMB:audio_vae" in titles else ("sd3" if any(t.startswith("RMB:shift") for t in titles) else None),
                "precision": "UNETLoader" in classes,
                "video": "SaveVideo" in classes,
                "v2v": "WanVaceToVideo" in classes,
            }
        return _WF_INFO[key]
    except (OSError, ValueError):
        return {}


def upscaler_info(reg: dict, key: str) -> dict:
    """ตัวคูณรวม + ชื่อเครื่องมือ (ใช้แสดงความละเอียดปลายทางโดยประมาณ และตั้งชื่อไฟล์)"""
    ups = reg.get("upscalers", {})
    key = wb.resolve_smart(ups, key)
    up = ups.get(key) or {}
    steps = up.get("chain") or ([{"use": key}] if up.get("workflow") else [])
    factor, img_factor, tools = 1.0, 1.0, []
    for st in steps:
        base = ups.get(st["use"]) or {}
        factor *= float(st.get("scale", base.get("scale", 2.0)))
        img_factor *= float(base.get("image_scale", st.get("scale", base.get("scale", 2.0))))
        tools.append(str(base.get("tag") or st["use"]))
    return {"factor": factor, "image_factor": img_factor, "tools": tools, "image": image_capable(reg, key),
            "fixed_level": "4x" if tools == ["UltraSharp"] else None}


def ui_state(ctx: Ctx) -> dict:
    reg = ctx.registry()
    mc = models_check(ctx)
    presets = []
    for key, p in reg["presets"].items():
        sm = p.get("sampling", {})
        presets.append({"key": key, "label": p["label"], "mode": p["mode"], "has_workflow": bool(p.get("workflow")),
                        "frames": p.get("frames") or {"fps": 24, "rule": "h3"},
                        "steps": {"turbo": (sm.get("turbo") or {}).get("steps"), "base": (sm.get("base") or sm.get("turbo") or {}).get("steps")},
                        "sampler": (sm.get("base") or sm.get("turbo") or {}).get("sampler"),
                        "caps": wf_info(ctx, p.get("workflow")),
                        "has_turbo": bool(p.get("turbo_lora")), "refs": bool(p.get("refs")),
                        "chain": p.get("chain", "none"), "last_frame": bool(p.get("last_frame_input")),
                        "v2v": p.get("v2v"),
                        "fps": (p.get("frames") or {}).get("fps"),
                        "bundles": p.get("bundles", []),
                        "missing": mc["missing"](p.get("bundles")),
                        "chain_missing": mc["missing"](p.get("variant_i2v", {}).get("bundles"))})
    upscalers = [{"key": k, "label": u["label"], "missing": mc["missing"](u.get("bundles")),
                  **upscaler_info(reg, k)} for k, u in reg.get("upscalers", {}).items()]
    loras = sorted(ctx.model_files().get("loras", set()))
    return {"presets": presets, "upscalers": upscalers, "aspect_ratios": reg.get("aspect_ratios", {}),
            "video": reg.get("video", {}), "loras": loras, "refmods": ctx.refmods(), "media": ctx.ref_media(),
            "favorites": sorted(ctx.favorites()), "ui_version": UI_VERSION,
            "guard": reg.get("guard", {}), "timing": ctx.stats.timing(), "chips": reg.get("prompt_chips", []),
            "work_dir": ctx.work_dir, "output_dir": ctx.output_dir, "ai": ctx.gemini.status(),
            "webhook": notify.kind(notify.webhook_url()), "quota": reg.get("quota", {}),
            "cpp3d": ctx.cpp3d.status()}


def system_status(ctx: Ctx) -> dict:
    snap = ctx.monitor.snapshot()
    c = ctx.comfy
    job = ctx.jobs.jobs.get(ctx.jobs.current) if ctx.jobs and ctx.jobs.current else None
    render = dict(c.render)
    if job:
        render.update(job_id=job["id"], job_name=job["name"], mode=job["mode"], preset=job["preset_label"],
                      shot=job["shot"], shots=job["shots"], job_progress=job["progress"], detail=job["detail"])
    return {"time": time.time(), "comfy": {"online": c.online, "ws": c.ws_connected, "queue": c.queue,
                                           "url": ctx.args.comfy_url},
            "render": render, **snap, "git": ctx.git, "needs_restart": ctx.needs_restart,
            "tunnel_url": ctx.tunnel_url, "log_seq": ctx.log.seq, "studio_uptime_s": time.time() - ctx.started_at,
            "preview": {"seq": c.preview["seq"], "at": c.preview["at"], "prompt_id": c.preview["prompt_id"]},
            "ui_version": UI_VERSION, "cu": cu_brief(ctx), "gemini": gemini_brief(ctx), "eleven": eleven_brief(ctx),
            "autoflow": ctx.autoflow.brief(),
            "busy": {"rendering": bool(c.render.get("prompt_id") or (ctx.jobs and ctx.jobs.current)),
                     "node": c.render.get("node_title"), "started_at": (job or {}).get("started_at"),
                     "queued": sum(1 for j in (ctx.jobs.jobs.values() if ctx.jobs else []) if j.get("status") == "queued")}}


def cu_brief(ctx: Ctx) -> dict:
    s = ctx.cu.summary()
    return {"balance": s["balance"], "rate": s["rate"], "gpu_key": s["gpu_key"], "session_cu": s["session"]["cu"],
            "updated_at": s["updated_at"], "error": s["error"]}


def gemini_brief(ctx: Ctx) -> dict:
    g = ctx.gemini
    if not g.enabled:
        return {"state": "off", "text": "ไม่มี GEMINI_API_KEY ใน Colab Secrets"}
    cached = getattr(g, "_health", None)
    return cached[1] if cached else {"state": "warn", "text": f"มีคีย์แล้ว กำลังตรวจ ({g.model})"}


def eleven_brief(ctx: Ctx) -> dict:
    el = ctx.eleven
    k, src = el.key()
    if not k:
        return {"state": "off", "text": "ไม่มี ELEVENLABS_API_KEY"}
    hit = el._cache.get("sub")
    if not hit:
        return {"state": "warn", "text": f"มีคีย์แล้ว ({'Colab Secrets' if src == 'secrets' else 'กรอกในหน้าเว็บ'}) ยังไม่ได้ตรวจ"}
    sub = hit[1]
    rem = max(0, int(sub.get("character_limit") or 0) - int(sub.get("character_count") or 0))
    return {"state": "ok", "text": f"พร้อม · เหลือ {rem:,} ตัวอักษร", "remaining": rem}


# ======================================================================= routes
routes = web.RouteTableDef()


def J(data, status=200):
    return web.json_response(data, status=status, dumps=lambda o: json.dumps(o, ensure_ascii=False))


def _safe(base: str, rel: str) -> str | None:
    p = os.path.realpath(os.path.join(base, rel))
    return p if p.startswith(os.path.realpath(base) + os.sep) and os.path.isfile(p) else None


@routes.get("/")
async def index(request):
    return web.FileResponse(os.path.join(STATIC, "index.html"), headers={"Cache-Control": "no-store"})


@routes.get("/api/state")
async def api_state(request):
    return J(await asyncio.to_thread(ui_state, request.app["ctx"]))


@routes.get("/api/studios")
async def api_studios(request):
    """เมนูซ้าย + การ์ด Home ของ Unified Shell (config/studios.yaml) · ?force=1 อ่านไฟล์ใหม่ทันที"""
    data = await asyncio.to_thread(request.app["ctx"].studios, request.query.get("force") == "1")
    return J({**data, "ui_version": UI_VERSION})


@routes.get("/api/autoflow")
async def api_autoflow_status(request):
    """สถานะ AutoFlow worker (สวิตช์ 🤖 ในหน้า Studio)"""
    af = request.app["ctx"].af_worker
    return J(af.status() if af else {"enabled": False, "state": "off", "configured": False})


@routes.post("/api/autoflow")
async def api_autoflow_set(request):
    """เปิด/ปิด AutoFlow worker: {"enabled": true|false, "auto_unassign": true|false, "audio_mode": "fully_copy"|"reference"}"""
    ctx = request.app["ctx"]
    body = await request.json()
    af = ctx.af_worker
    if body.get("enabled") is False:
        await af.stop()
    af.configure(enabled=True if body.get("enabled") is True else None, auto_unassign=body.get("auto_unassign"),
                 audio_mode=body.get("audio_mode"))
    if body.get("enabled") is True and not af.broker.enabled:
        return J({**af.status(), "error": "ยังไม่ได้ตั้ง RMB_BROKER_URL / RMB_BROKER_TOKEN ใน Colab Secrets"}, 400)
    return J(af.status())


@routes.get("/api/system-status")
async def api_system_status(request):
    return J(system_status(request.app["ctx"]))


@routes.get("/api/models-check")
async def api_models_check(request):
    ctx = request.app["ctx"]
    if request.query.get("refresh"):
        ctx._models_cache = (0, {})
        ctx.monitor.refresh_sizes()
    mc = await asyncio.to_thread(models_check, ctx)
    return J({"bundles": mc["bundles"], "categories": mc["categories"]})


@routes.get("/api/logs")
async def api_logs(request):
    ctx = request.app["ctx"]
    src = ctx.slog if request.query.get("src") == "studio" else ctx.log
    lines = src.since(int(request.query.get("since", 0)), request.query.get("level", "all"),
                      int(request.query.get("limit", 400)))
    return J({"seq": src.seq, "lines": lines})


@routes.get("/api/refmods")
async def api_refmods(request):
    return J({"files": request.app["ctx"].refmods()})


@routes.get("/api/refmods/{path:.+}")
async def api_refmod_file(request):
    p = _safe(request.app["ctx"].input_dir, request.match_info["path"])
    return web.FileResponse(p) if p else J({"error": "not found"}, 404)


def _paths(ctx) -> drive_paths.DrivePaths:
    """v3 P6: path บน Drive ตามบทบาท (หา root ใหม่ทุกครั้ง เผื่อ Drive mount ทีหลัง / เปลี่ยนชื่อ RMB_AutoFlow → RMB_Studio)"""
    return drive_paths.DrivePaths(work_dir=ctx.work_dir, input_dir=ctx.input_dir, output_dir=ctx.output_dir)


def _trash_dir(ctx) -> str:
    """ถังขยะของ refmods/: <root>/_System/trash/refmods (root = RMB_Studio / RMB_AutoFlow บน Drive) ไม่มี root = WORK_DIR/_System/trash/refmods"""
    dp = _paths(ctx)
    return dp.path("trash", None, "refmods") if os.path.isdir(dp.root) else os.path.join(ctx.work_dir, "_System", "trash", "refmods")


@routes.get("/api/paths")
async def api_paths(request):
    """v3 P6 (อ่านอย่างเดียว): path ทุกบทบาท + มีอยู่จริงไหม · ?project=<id> = บทบาทในโปรเจกต์ (01_Input … 06_Final)"""
    ctx = request.app["ctx"]
    pid = request.query.get("project") or None
    try:
        if pid:
            drive_paths.check_project(pid)
    except ValueError as e:
        return J({"error": str(e)}, 400)
    return J(await asyncio.to_thread(_paths(ctx).describe, pid))


def _copy_atomic(src: str, dst: str) -> None:
    """คัดลอกเป็น .part แล้วเปลี่ยนชื่อ (กติกาข้อ 7: ผู้อ่านข้ามไฟล์ .part)"""
    tmp = dst + ".part"
    shutil.copyfile(src, tmp)
    os.replace(tmp, dst)


@routes.post("/api/finalize")
async def api_finalize(request):
    """v3 P6 Finalize: คัดลอกไฟล์จาก outputs/ ไป Projects/<project>/06_Final/ ด้วยชื่อแบบมีโครงสร้าง
    {"project": "<id>", "files": [{"file": "<outputs rel>", "source"?: "i2v", "take"?: 0 | "full"}], "create"?: bool}
    ไฟล์เดิมใน outputs/ ไม่ถูกย้าย/เปลี่ยนชื่อ · ชื่อปลายทางเดิมมีอยู่แล้ว = ข้าม (กดซ้ำได้) · create = สร้าง Projects/<id>/06_Final/
    ให้โปรเจกต์ Manual (ไม่มี manifest.json จึงไม่กระทบ AutoFlow)"""
    ctx = request.app["ctx"]
    try:
        b = await request.json()
    except ValueError:
        return J({"error": "ข้อมูลไม่ถูกต้อง"}, 400)
    dp = _paths(ctx)
    try:
        pid = drive_paths.check_project(b.get("project"))
    except ValueError as e:
        return J({"error": str(e)}, 400)
    files = b.get("files") if isinstance(b.get("files"), list) else []
    if not files or len(files) > 200:
        return J({"error": "เลือกไฟล์ 1–200 ไฟล์"}, 400)
    pdir, final = dp.path("project", pid), dp.path("final", pid)
    if not os.path.isdir(pdir) and b.get("create") is not True:
        return J({"error": f"ไม่พบโปรเจกต์ Projects/{pid}/ บน Drive (ส่ง create: true เพื่อสร้างโฟลเดอร์ 06_Final ให้โปรเจกต์ Manual)",
                  "missing": True}, 404)
    items = []
    for f in files:
        f = f if isinstance(f, dict) else {"file": f}
        rel = str(f.get("file") or "").strip()
        p = _safe(ctx.output_dir, rel)
        if not p or not os.path.isfile(p):
            return J({"error": f"ไม่พบไฟล์ใน outputs/: {rel}"}, 404)
        items.append((rel, p, f))
    os.makedirs(final, exist_ok=True)
    date = time.strftime("%Y%m%d")
    out = []
    for rel, p, f in items:
        base = os.path.basename(rel)
        full = rel.startswith("story/") or "_FULL_" in base
        source = str(f.get("source") or "") or ("story" if full else "out")
        if "_UP" in base and not f.get("source") and not full:
            m = re.search(r"_UP-[0-9A-Za-z.]+_([0-9A-Za-z.\-]+)", base)
            source = "up" + ("-" + m.group(1).lower().replace(".", "") if m else "")
        take = naming.take_label("full" if full and f.get("take") is None else f.get("take"))
        size = await asyncio.to_thread(naming.probe, p)
        sid = naming.short_id(rel, os.path.getmtime(p), os.path.getsize(p))
        name = naming.structured_name(date, pid, source, naming.res_label(size), take, sid, os.path.splitext(base)[1] or ".mp4")
        existing = [x for x in os.listdir(final) if x.endswith(f"_{sid}{os.path.splitext(name)[1]}")]
        if existing:
            out.append({"file": rel, "name": existing[0], "skipped": True})
            continue
        await asyncio.to_thread(_copy_atomic, p, os.path.join(final, name))
        out.append({"file": rel, "name": name, "skipped": False})
    done = [x for x in out if not x["skipped"]]
    ctx.slog.add(f"🏁 Finalize {len(done)} ไฟล์ → Projects/{pid}/06_Final/" + (f" (ข้ามที่มีอยู่แล้ว {len(out) - len(done)})" if len(done) < len(out) else ""))
    return J({"ok": True, "project": pid, "final_dir": final, "rel_dir": f"Projects/{pid}/06_Final", "files": out})


@routes.post("/api/delete_refmod")
async def api_delete_refmod(request):
    """🗑 ลบไฟล์ใน WORK_DIR/refmods/ {"file": "char/alice.png"} · v2.23: ย้ายไปถังขยะ _System/trash/refmods/ (กู้คืนได้)
    จำกัดให้อยู่ใต้ refmods/ เท่านั้น และเป็นไฟล์สื่อ (ภาพ/วิดีโอ/เสียง) ไม่ลบโฟลเดอร์"""
    ctx = request.app["ctx"]
    try:
        b = await request.json()
    except ValueError:
        return J({"error": "ข้อมูลไม่ถูกต้อง"}, 400)
    rel = str(b.get("file") or "").strip()
    root = os.path.realpath(ctx.input_dir)
    p = os.path.realpath(os.path.join(root, rel))
    if not rel or not p.startswith(root + os.sep):
        ctx.slog.add(f"🗑 ปฏิเสธการลบนอก refmods/: {rel}", "warn")
        return J({"error": "อนุญาตเฉพาะไฟล์ในโฟลเดอร์ refmods/ ของโปรเจกต์"}, 400)
    if not os.path.isfile(p):
        return J({"error": "ไม่พบไฟล์"}, 404)
    if not p.lower().endswith(IMAGE_EXT + VIDEO_EXT + AUDIO_EXT):
        return J({"error": "ลบได้เฉพาะไฟล์ภาพ/วิดีโอ/เสียง"}, 400)
    rel = os.path.relpath(p, root).replace("\\", "/")
    try:
        name = await asyncio.to_thread(assetlib.trash_file, root, rel, _trash_dir(ctx))
    except FileNotFoundError:
        return J({"error": "ไม่พบไฟล์"}, 404)
    except OSError as e:
        return J({"error": f"ลบไม่สำเร็จ: {e.strerror}"}, 500)
    ctx.slog.add(f"🗑 ย้าย refmods/{rel} ไปถังขยะ _System/trash/refmods/{name}")
    return J({"ok": True, "deleted": rel, "trashed": name, "media": ctx.ref_media()})


# ------------------------------------------------------------ v3 P5 คลัง Asset
@routes.get("/api/assets")
async def api_assets(request):
    """ไฟล์ใน refmods/ พร้อมข้อมูลเสริม (.meta.json) + ตัวละครที่ใช้ไฟล์ + จำนวนไฟล์ในถังขยะ"""
    ctx = request.app["ctx"]

    def build():
        media = ctx.ref_media()
        return {"items": assetlib.list_assets(ctx.input_dir, media, _load_chars(ctx)), "kinds": list(assetlib.KINDS),
                "trash": len(assetlib.list_trash(_trash_dir(ctx))), "media": media}
    return J(await asyncio.to_thread(build))


@routes.post("/api/assets/meta")
async def api_assets_meta(request):
    """บันทึกข้อมูลเสริม {"file", "kind"?, "scope"?, "tags"?, "note"?, "fav"?} → refmods/<file>.meta.json"""
    ctx = request.app["ctx"]
    try:
        b = await request.json()
    except ValueError:
        return J({"error": "ข้อมูลไม่ถูกต้อง"}, 400)
    rel = str(b.get("file") or "").strip()
    p = _safe(ctx.input_dir, rel)
    if not p or not os.path.isfile(p) or not p.lower().endswith(IMAGE_EXT + VIDEO_EXT + AUDIO_EXT):
        return J({"error": "ไม่พบไฟล์ใน refmods/"}, 404)
    try:
        meta = await asyncio.to_thread(assetlib.write_meta, ctx.input_dir, rel, b)
    except ValueError as e:
        return J({"error": str(e)}, 400)
    return J({"ok": True, "file": rel, "meta": meta})


@routes.get("/api/assets/trash")
async def api_assets_trash(request):
    return J({"items": await asyncio.to_thread(assetlib.list_trash, _trash_dir(request.app["ctx"]))})


@routes.post("/api/assets/restore")
async def api_assets_restore(request):
    """กู้คืนจากถังขยะ {"name": "<ชื่อในถัง>"} → กลับที่เดิมใน refmods/"""
    ctx = request.app["ctx"]
    try:
        b = await request.json()
    except ValueError:
        return J({"error": "ข้อมูลไม่ถูกต้อง"}, 400)
    try:
        rel = await asyncio.to_thread(assetlib.restore, ctx.input_dir, _trash_dir(ctx), str(b.get("name") or ""))
    except ValueError as e:
        return J({"error": str(e)}, 400)
    except (FileNotFoundError, KeyError):
        return J({"error": "ไม่พบไฟล์ในถังขยะ"}, 404)
    except OSError as e:
        return J({"error": f"กู้คืนไม่สำเร็จ: {e.strerror}"}, 500)
    ctx.slog.add(f"♻ กู้คืน refmods/{rel} จากถังขยะ")
    return J({"ok": True, "file": rel, "media": ctx.ref_media()})


@routes.post("/api/refmods/upload")
async def api_refmod_upload(request):
    ctx = request.app["ctx"]
    b = await request.json()
    name = os.path.basename(b.get("name", "")).strip()
    if not name.lower().endswith(IMAGE_EXT):
        return J({"error": "รองรับเฉพาะ .png .jpg .jpeg .webp"}, 400)
    os.makedirs(ctx.input_dir, exist_ok=True)
    raw = base64.b64decode(b["data"].split(",", 1)[-1])

    def write():
        with open(os.path.join(ctx.input_dir, name), "wb") as fh:
            fh.write(raw)

    await asyncio.to_thread(write)
    return J({"ok": True, "name": name})


@routes.get("/api/refs")
async def api_refs(request):
    return J(await asyncio.to_thread(request.app["ctx"].ref_media))


def _clean_name(name: str) -> str:
    base, ext = os.path.splitext(os.path.basename(name or "").strip())
    base = re.sub(r"[^\w\-ก-๙]+", "_", base).strip("_") or "ref"
    return base[:60] + ext.lower()


@routes.post("/api/refs/upload")
async def api_refs_upload(request):
    """อัปโหลดไฟล์อ้างอิง (multipart: file) ภาพ / วิดีโอ / เสียง ลง refmods/
    วิดีโอถูกแปลงเป็น 24 fps, H.264, ยาวไม่เกิน 15 วินาที ตามที่ MiniMax H3 ต้องการ"""
    ctx = request.app["ctx"]
    reader = await request.multipart()
    part = await reader.next()
    while part is not None and part.name != "file":
        part = await reader.next()
    if part is None or not part.filename:
        return J({"error": "ไม่พบไฟล์"}, 400)
    name = _clean_name(urllib.parse.unquote(part.filename))
    ext = os.path.splitext(name)[1]
    kind = "image" if ext in IMAGE_EXT else "video" if ext in VIDEO_EXT else "audio" if ext in AUDIO_EXT else None
    if not kind:
        return J({"error": "รองรับภาพ (.png .jpg .webp), วิดีโอ (.mp4 .mov .webm) และเสียง (.wav .mp3 .flac .m4a)"}, 400)
    os.makedirs(ctx.input_dir, exist_ok=True)
    raw_path = os.path.join(ctx.input_dir, ("_upload_" if kind == "video" else "") + name)
    with open(raw_path, "wb") as fh:
        while chunk := await part.read_chunk(1 << 20):
            fh.write(chunk)
    if kind == "video":
        final = os.path.join(ctx.input_dir, os.path.splitext(name)[0] + ".mp4")
        proc = await asyncio.create_subprocess_exec(
            "ffmpeg", "-y", "-loglevel", "error", "-i", raw_path, "-t", "15", "-r", "24",
            "-vf", "scale='min(1280,iw)':-2", "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-b:a", "192k", final, stderr=asyncio.subprocess.PIPE)
        _, err = await proc.communicate()
        os.remove(raw_path)
        if proc.returncode != 0:
            return J({"error": "แปลงวิดีโอไม่สำเร็จ: " + err.decode()[-300:]}, 400)
        name = os.path.basename(final)
    return J({"ok": True, "name": name, "kind": kind, "media": ctx.ref_media()})


@routes.get("/api/favorites")
async def api_favorites(request):
    return J(request.app["ctx"].favorites())


@routes.post("/api/favorites")
async def api_favorites_save(request):
    ctx = request.app["ctx"]
    b = await request.json()
    name = str(b.get("name", "")).strip()[:60]
    if not name or not isinstance(b.get("settings"), dict):
        return J({"error": "ตั้งชื่อ Preset ก่อน"}, 400)
    data = ctx.favorites()
    data[name] = {"settings": b["settings"], "saved_at": time.time()}
    await asyncio.to_thread(ctx.save_favorites, data)
    return J({"ok": True, "names": sorted(data)})


@routes.delete("/api/favorites/{name}")
async def api_favorites_delete(request):
    ctx = request.app["ctx"]
    data = ctx.favorites()
    data.pop(request.match_info["name"], None)
    await asyncio.to_thread(ctx.save_favorites, data)
    return J({"ok": True, "names": sorted(data)})


@routes.get("/api/preview")
async def api_preview(request):
    pv = request.app["ctx"].comfy.preview
    if not pv["data"]:
        return J({"error": "ยังไม่มีภาพพรีวิว"}, 404)
    return web.Response(body=pv["data"], content_type=pv["mime"], headers={"Cache-Control": "no-store"})


@routes.get("/api/outputs")
async def api_outputs(request):
    ctx = request.app["ctx"]

    def scan():
        items = []
        for root, dirs, files in os.walk(ctx.output_dir):
            dirs[:] = [d for d in dirs if not d.startswith((".", "_"))]
            for f in files:
                if f.lower().endswith(IMAGE_EXT + VIDEO_EXT) and not f.startswith("."):
                    p = os.path.join(root, f)
                    rel = os.path.relpath(p, ctx.output_dir).replace("\\", "/")
                    if ctx.hidden.file_hidden(rel):
                        continue
                    items.append({"path": rel,
                                  "size_mb": round(os.path.getsize(p) / 1024**2, 1), "mtime": os.path.getmtime(p)})
        return sorted(items, key=lambda x: -x["mtime"])[:int(request.query.get("limit", 60))]

    return J({"dir": ctx.output_dir, "items": await asyncio.to_thread(scan)})


# ------------------------------------------------------------ เฟรมสุดท้าย → ภาพเรฟสำหรับช็อตถัดไป
LASTFRAME_DIR = "lastframes"
LASTFRAME_KEEP = 40


@routes.post("/api/last-frame")
async def api_last_frame(request):
    """ดึงเฟรมสุดท้ายของวิดีโอใน outputs/ ด้วย ffmpeg แล้วบันทึกเป็น refmods/lastframes/<ชื่อ>_last.png"""
    ctx = request.app["ctx"]
    b = await request.json()
    src = _safe(ctx.output_dir, b.get("path", ""))
    if not src or not src.lower().endswith((".mp4", ".webm", ".mov")):
        return J({"error": "ไม่พบไฟล์วิดีโอใน outputs/"}, 404)
    out_dir = os.path.join(ctx.input_dir, LASTFRAME_DIR)
    os.makedirs(out_dir, exist_ok=True)
    name = _clean_name(os.path.splitext(os.path.basename(src))[0] + "_last.png")
    dst = os.path.join(out_dir, name)
    # -sseof อ่านจากท้ายไฟล์ แล้ว -update 1 เขียนทับจนได้เฟรมสุดท้ายจริง (ไม่ต้อง decode ทั้งคลิป)
    proc = await asyncio.create_subprocess_exec(
        "ffmpeg", "-y", "-loglevel", "error", "-sseof", "-0.5", "-i", src, "-update", "1", "-frames:v", "30",
        "-q:v", "1", dst, stderr=asyncio.subprocess.PIPE)
    _, err = await proc.communicate()
    if proc.returncode != 0 or not os.path.exists(dst):
        return J({"error": "ดึงเฟรมไม่สำเร็จ: " + err.decode()[-300:]}, 500)

    def prune():   # เก็บเฉพาะ 40 ไฟล์ล่าสุด กัน refmods รก
        files = sorted((os.path.join(out_dir, f) for f in os.listdir(out_dir)), key=os.path.getmtime, reverse=True)
        for f in files[LASTFRAME_KEEP:]:
            try:
                os.remove(f)
            except OSError:
                pass
    await asyncio.to_thread(prune)
    return J({"ok": True, "name": f"{LASTFRAME_DIR}/{name}", "media": ctx.ref_media()})


KEYFRAME_DIR = "keyframes"


def _ref_video_path(ctx, b: dict) -> str | None:
    """วิดีโอต้นแบบ: จาก refmods/ (video) หรือจาก outputs/ (file)"""
    if b.get("video"):
        p = _safe(ctx.input_dir, str(b["video"]))
    else:
        p = _safe(ctx.output_dir, str(b.get("file") or ""))
    return p if p and os.path.isfile(p) and p.lower().endswith(VIDEO_EXT) else None


@routes.post("/api/v2i/keyframes")
async def api_v2i_keyframes(request):
    """🎥 Ref Video → Image: ดึงคีย์เฟรมเว้นระยะเท่ากัน N ภาพ → refmods/keyframes/<ชื่อ>_kNN.jpg
    ใช้เป็นภาพอ้างอิง <Picture N> / เฟรมแรก หรือส่งให้ Gemini อ่านสไตล์"""
    ctx, b = request.app["ctx"], await request.json()
    src = _ref_video_path(ctx, b)
    if not src:
        return J({"error": "ไม่พบไฟล์วิดีโอต้นแบบ"}, 404)
    try:
        n = max(1, min(12, int(b.get("n") or 6)))
    except (TypeError, ValueError):
        n = 6
    dur = await asyncio.to_thread(_media_duration, src) or 0.0
    if dur <= 0:
        return J({"error": "อ่านความยาววิดีโอไม่ได้ (ไฟล์เสียหรือไม่ใช่วิดีโอ)"}, 400)
    out_dir = os.path.join(ctx.input_dir, KEYFRAME_DIR)
    os.makedirs(out_dir, exist_ok=True)
    stem = _clean_name(os.path.splitext(os.path.basename(src))[0])[:60] or "video"
    names = []
    for i in range(n):
        t = dur * (i + 0.5) / n                  # กลางแต่ละช่วง (ไม่เอาเฟรมดำต้น/ท้ายคลิป)
        name = f"{stem}_k{i + 1:02d}.jpg"
        proc = await asyncio.create_subprocess_exec(
            "ffmpeg", "-y", "-loglevel", "error", "-ss", f"{t:.3f}", "-i", src, "-frames:v", "1", "-q:v", "2",
            os.path.join(out_dir, name), stderr=asyncio.subprocess.PIPE)
        _, err = await proc.communicate()
        if proc.returncode == 0 and os.path.exists(os.path.join(out_dir, name)):
            names.append({"name": f"{KEYFRAME_DIR}/{name}", "t": round(t, 2)})
    if not names:
        return J({"error": "ดึงคีย์เฟรมไม่สำเร็จ"}, 500)
    return J({"ok": True, "frames": names, "duration": dur, "media": ctx.ref_media()})


@routes.post("/api/outputs/to-ref")
async def api_outputs_to_ref(request):
    """ส่งผลงานใน outputs/ (ภาพหรือวิดีโอ) ไปเป็นไฟล์อ้างอิงใน refmods/outputs/ (ภาพหลักของ Storyboard / วิดีโอต้นแบบ V2V)"""
    ctx, b = request.app["ctx"], await request.json()
    src = _safe(ctx.output_dir, str(b.get("file") or ""))
    if not src or not os.path.isfile(src) or not src.lower().endswith(IMAGE_EXT + VIDEO_EXT):
        return J({"error": "ไม่พบไฟล์ภาพ/วิดีโอใน outputs/"}, 404)
    dst_dir = os.path.join(ctx.input_dir, "outputs")
    os.makedirs(dst_dir, exist_ok=True)
    name = os.path.basename(src)
    dst = os.path.join(dst_dir, name)
    if not os.path.exists(dst):
        await asyncio.to_thread(_copy_part, src, dst)
    return J({"ok": True, "name": f"outputs/{name}", "media": ctx.ref_media()})


# ------------------------------------------------------------ โปรไฟล์ตัวละคร (เก็บบน Drive)
def _chars_path(ctx) -> str:
    return os.path.join(ctx.work_dir, "studio_characters.json")


def _load_chars(ctx) -> list[dict]:
    try:
        with open(_chars_path(ctx), encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return []


def _save_chars(ctx, data: list[dict]) -> None:
    tmp = _chars_path(ctx) + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, indent=1)
    os.replace(tmp, _chars_path(ctx))


def _chars_out(ctx, data: list[dict]) -> list[dict]:
    """v2.14 Character Sheet: เติม views_auto / sheet (ภาพ 4 มุมจากชื่อไฟล์ใน refmods/) ให้หน้าเว็บ · ไฟล์บน Drive ไม่เปลี่ยน"""
    return charsheet.enrich(data, ctx.refmods(IMAGE_EXT))


@routes.get("/api/characters")
async def api_characters(request):
    ctx = request.app["ctx"]
    return J(await asyncio.to_thread(lambda: _chars_out(ctx, _load_chars(ctx))))


@routes.post("/api/characters")
async def api_characters_save(request):
    ctx = request.app["ctx"]
    b = await request.json()
    name = re.sub(r"[^\wก-๙\- ]+", "", str(b.get("name", ""))).strip()[:40]
    image = str(b.get("image", ""))
    if not name or not _safe(ctx.input_dir, image):
        return J({"error": "ใส่ชื่อตัวละครและเลือกภาพใน refmods/ ก่อน"}, 400)
    old = next((c for c in _load_chars(ctx) if c.get("name") == name), {})
    data = [c for c in _load_chars(ctx) if c["name"] != name]
    item = {"name": name, "image": image, "desc": str(b.get("desc", "")).strip()[:300], "saved_at": time.time()}
    # views (ไม่บังคับ): ส่งมา = แทนที่ · ไม่ส่ง (ฟอร์มเดิมในหน้าสร้างงาน) = เก็บค่าเดิมไว้
    views = charsheet.clean_views(b["views"] if isinstance(b.get("views"), dict) else old.get("views"),
                                  lambda rel: bool(_safe(ctx.input_dir, rel)))
    if views:
        item["views"] = views
    data.append(item)
    data.sort(key=lambda c: c["name"].lower())
    await asyncio.to_thread(_save_chars, ctx, data)
    return J(_chars_out(ctx, data))


@routes.post("/api/characters/{name}/views")
async def api_characters_view(request):
    """ตั้ง / ล้างภาพ 1 มุมของ Character Sheet {"view": "front|back|side|face|sheet", "image": "<refmods>" | ""}"""
    ctx = request.app["ctx"]
    b = await request.json()
    view = charsheet.ALIAS.get(str(b.get("view", "")).lower(), str(b.get("view", "")).lower())
    image = str(b.get("image") or "")
    if view not in charsheet.SLOTS:
        return J({"error": f"มุมภาพต้องเป็น {' / '.join(charsheet.SLOTS)}"}, 400)
    if image and not _safe(ctx.input_dir, image):
        return J({"error": "เลือกภาพที่อยู่ใน refmods/ เท่านั้น"}, 400)
    data = _load_chars(ctx)
    c = next((x for x in data if x.get("name") == request.match_info["name"]), None)
    if c is None:
        return J({"error": "ไม่พบโปรไฟล์ตัวละครนี้"}, 404)
    views = dict(c.get("views") or {})
    if image:
        views[view] = image
    else:
        views.pop(view, None)
    if views:
        c["views"] = views
    else:
        c.pop("views", None)
    await asyncio.to_thread(_save_chars, ctx, data)
    return J(_chars_out(ctx, data))


@routes.delete("/api/characters/{name}")
async def api_characters_delete(request):
    ctx = request.app["ctx"]
    data = [c for c in _load_chars(ctx) if c["name"] != request.match_info["name"]]
    await asyncio.to_thread(_save_chars, ctx, data)
    return J(_chars_out(ctx, data))


_PROBE: dict = {}


def _media_duration(path: str) -> float | None:
    key = (path, os.path.getmtime(path))
    if key not in _PROBE:
        try:
            out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path],
                                 capture_output=True, text=True, timeout=15)
            _PROBE[key] = round(float(out.stdout.strip()), 2)
        except Exception:
            _PROBE[key] = None
    return _PROBE[key]


def dashboard_data(ctx: Ctx) -> dict:
    """ข้อมูลหน้า Dashboard: สถิติสะสม, สัดส่วนพื้นที่ Drive, ผลงานล่าสุด 6 ชิ้น และสถานะบริการ"""
    st = ctx.stats.summary()
    by_file = ctx.stats.by_file()
    # ผลงานล่าสุด
    items = []
    for root, dirs, files in os.walk(ctx.output_dir):
        dirs[:] = [d for d in dirs if not d.startswith((".", "_"))]
        for f in files:
            if f.lower().endswith((".mp4", ".webm", ".mov", ".png", ".jpg", ".jpeg", ".webp")) and not f.startswith("."):
                p = os.path.join(root, f)
                if ctx.hidden.file_hidden(os.path.relpath(p, ctx.output_dir).replace("\\", "/")):
                    continue
                try:
                    items.append((os.path.getmtime(p), p))
                except OSError:
                    pass
    items.sort(reverse=True)
    mem = {}   # งานที่อยู่ในหน่วยความจำ (กรณียังไม่มีใน stats เช่นไฟล์จากเวอร์ชันเก่า)
    for j in ctx.jobs.jobs.values() if ctx.jobs else []:
        for r in j.get("results", []):
            for k in ("file", "upscaled"):
                if r.get(k):
                    mem["/".join(x for x in (r[k].get("subfolder"), r[k].get("filename")) if x)] = j
        if j.get("full"):
            mem["/".join(x for x in (j["full"].get("subfolder"), j["full"].get("filename")) if x)] = j
    recent = []
    for mtime, p in items[:6]:
        rel = os.path.relpath(p, ctx.output_dir).replace("\\", "/")
        is_video = rel.lower().endswith((".mp4", ".webm", ".mov"))
        info = by_file.get(rel)
        j = mem.get(rel)
        if not info and j and j.get("started_at"):
            info = {"group": j.get("preset_label"), "mode": j.get("mode"),
                    "render_s": round((j.get("finished_at") or time.time()) - j["started_at"], 1)}
        recent.append({"path": rel, "kind": "video" if is_video else "image", "mtime": mtime,
                       "size_mb": round(os.path.getsize(p) / 1024**2, 1),
                       "duration_s": _media_duration(p) if is_video else None,
                       "mode": (info or {}).get("mode"), "group": (info or {}).get("group"),
                       "render_s": (info or {}).get("render_s"),
                       "full": "_FULL" in rel, "upscaled": "_UP" in rel.upper()})
    # Model Registry
    mc = models_check(ctx)
    ready = sum(b["ready"] for b in mc["bundles"])
    c = ctx.comfy
    gem = ctx.gemini.health()
    el = eleven_brief(ctx)
    af = ctx.autoflow.brief()
    drive = ctx.monitor.drive
    g = ctx.monitor.gpu
    gk = ctx.cu.summary()["gpu_key"]
    vram_pct = 100 * g["vram_used_gb"] / g["vram_total_gb"] if g.get("vram_total_gb") else 0
    gpu_svc = {"key": "gpu", "name": f"GPU {gk if gk not in ('default', 'CPU') else ''}".strip(),
               "state": "bad" if not g.get("available") else "run" if g.get("load", 0) >= 30 else "warn" if vram_pct >= 92 else "ok",
               "text": (f"{g.get('name')} · โหลด {g.get('load')}% · {g.get('temp_c')}°C" if g.get("available")
                        else "ไม่พบ GPU (Runtime → Change runtime type → L4)")}
    services = [
        {"key": "comfy", "name": "ComfyUI Backend",
         "state": "bad" if not c.online else "run" if (c.render.get("prompt_id") or ctx.jobs.current) else "ok" if c.ws_connected else "warn",
         "text": ("กำลังเรนเดอร์" if (c.render.get("prompt_id") or ctx.jobs.current) else "พร้อม") if c.online else "ไม่ตอบ (รันขั้นที่ 5 ใหม่)"},
        {"key": "drive", "name": "Google Drive Mount",
         "state": "ok" if drive.get("ok") else "warn" if drive.get("mounted") else "bad",
         "text": f"ตอบใน {drive.get('latency_ms')} ms" if drive.get("ok") else "ช้า / เขียนไม่ได้" if drive.get("mounted") else "ยังไม่ได้ mount"},
        {"key": "gemini", "name": "Gemini API", "state": {"off": "warn"}.get(gem["state"], gem["state"]), "text": gem["text"]},
        gpu_svc,
        {"key": "eleven", "name": "ElevenLabs TTS", "state": "warn" if el["state"] == "off" else el["state"], "text": el["text"]},
        {"key": "autoflow", "name": "AutoFlow (Broker / Webhook)", "state": {"unset": "off"}.get(af["state"], af["state"]),
         "text": af["text"]},
        {"key": "registry", "name": "Model Registry",
         "state": "ok" if ready == len(mc["bundles"]) else "warn" if ready else "bad",
         "text": f"พร้อม {ready}/{len(mc['bundles'])} ชุด", "ready": ready, "total": len(mc["bundles"])},
    ]
    order = {"drive": 0, "comfy": 1, "gemini": 2, "gpu": 3, "eleven": 4, "autoflow": 5, "registry": 6}
    services.sort(key=lambda x: order.get(x["key"], 9))
    return {"stats": st, "storage": {"folders": drive.get("folders") or [], "free_gb": drive.get("free_gb"),
                                     "total_gb": drive.get("total_gb"), "sizes_at": drive.get("sizes_at")},
            "recent": recent, "services": services}


@routes.get("/api/dashboard")
async def api_dashboard(request):
    return J(await asyncio.to_thread(dashboard_data, request.app["ctx"]))


@routes.get("/api/cu")
async def api_cu(request):
    ctx = request.app["ctx"]
    if time.time() - ctx._cu_read_at > 10:      # อ่านไฟล์กลางใหม่ (อีกโปรเจกต์อาจหักยอด/ปรับยอด)
        await asyncio.to_thread(ctx.cu.refresh)
        ctx._cu_read_at = time.time()
    return J(ctx.cu.summary())


@routes.post("/api/cu")
async def api_cu_update(request):
    ctx = request.app["ctx"]
    b = await request.json()
    try:
        if b.get("action") == "set":
            res = await asyncio.to_thread(ctx.cu.set_balance, b.get("balance"))
        elif b.get("action") == "add":
            res = await asyncio.to_thread(ctx.cu.add, b.get("amount"))
        else:
            return J({"error": "action ต้องเป็น set หรือ add"}, 400)
    except (TypeError, ValueError) as e:
        return J({"error": str(e) or "ตัวเลขไม่ถูกต้อง"}, 400)
    except (OSError, TimeoutError) as e:
        return J({"error": f"เขียนไฟล์บัญชีไม่ได้: {e}"}, 503)
    return J(res)


ACTIVITY_SOURCES = {"ui", "storyboard", "cpp3d", "gemini", "elevenlabs", "upscale", "gallery"}


@routes.post("/api/activity")
async def api_activity(request):
    """หน้าเว็บแจ้งว่าผู้ใช้ยังทำงานอยู่ (พิมพ์/คลิก แก้ Storyboard ฯลฯ ส่งไม่เกินนาทีละครั้ง) ใช้กับ Auto-Unassign เท่านั้น"""
    try:
        body = await request.json()
    except Exception:
        body = {}
    src = str((body or {}).get("source") or "ui")
    request.app["ctx"].touch(src if src in ACTIVITY_SOURCES else "ui")
    return J({"ok": True})


@routes.post("/api/free")
async def api_free(request):
    """ล้าง VRAM / RAM ของ ComfyUI (เอาโมเดลออกจากหน่วยความจำ)"""
    ctx = request.app["ctx"]
    if ctx.jobs.current:
        return J({"error": "มีงานกำลังเรนเดอร์อยู่"}, 409)
    if ctx.gpu_lock and ctx.gpu_lock.locked():          # AutoFlow worker กำลังใช้ GPU (ถือ gpu_lock ระหว่างช็อต)
        return J({"error": "AutoFlow กำลังเรนเดอร์อยู่ (ล้าง VRAM ให้เองหลังจบทุกช็อต)"}, 409)
    r = await ctx.comfy.free()
    if not r["ok"]:
        return J({"error": r["error"] or "ComfyUI ไม่ตอบ"}, 502)
    ctx.touch("ui")
    return J({"ok": True})


# ----------------------------------------------------------------------- ElevenLabs
TTS_DIR = "tts"


def _el_error(e: Exception):
    if isinstance(e, ElevenLabsError):
        return J({"error": str(e)}, e.status)
    return J({"error": f"{type(e).__name__}: {str(e)[:200]}"}, 500)


@routes.get("/api/elevenlabs/status")
async def api_el_status(request):
    ctx = request.app["ctx"]
    return J(await asyncio.to_thread(ctx.eleven.status, request.query.get("fresh") == "1"))


@routes.post("/api/elevenlabs/key")
async def api_el_key(request):
    """บันทึกคีย์ที่กรอกในหน้าเว็บลง WORK_DIR/studio_elevenlabs.json (ส่งค่าว่าง = ลบ) ไม่ส่งคีย์กลับ"""
    ctx = request.app["ctx"]
    body = await request.json()
    try:
        await asyncio.to_thread(ctx.eleven.set_key, str(body.get("api_key") or ""))
    except Exception as e:
        return _el_error(e)
    return J(await asyncio.to_thread(ctx.eleven.status, True))


@routes.get("/api/elevenlabs/voices")
async def api_el_voices(request):
    ctx = request.app["ctx"]
    try:
        return J({"voices": await asyncio.to_thread(ctx.eleven.voices, request.query.get("fresh") == "1")})
    except Exception as e:
        return _el_error(e)


@routes.post("/api/elevenlabs/tts")
async def api_el_tts(request):
    """สร้างเสียง → WORK_DIR/outputs/tts/<ชื่อ>.mp3 และคัดลอกเข้า input ของ ComfyUI (refmods/tts/) สำหรับช่อง <Audio 1>"""
    ctx = request.app["ctx"]
    b = await request.json()
    text = str(b.get("text") or "")
    try:
        audio = await asyncio.to_thread(
            ctx.eleven.tts, text, str(b.get("voice_id") or ""), model_id=str(b.get("model_id") or ""),
            stability=float(b.get("stability", 0.5)), similarity_boost=float(b.get("similarity_boost", 0.75)),
            speed=float(b.get("speed", 1.0)), style=float(b.get("style", 0.0)))
    except (TypeError, ValueError):
        return J({"error": "ค่าที่ส่งมาไม่ถูกต้อง"}, 400)
    except Exception as e:
        return _el_error(e)
    voice = re.sub(r"[^\w-]+", "_", str(b.get("voice_name") or "voice"))[:24].strip("_") or "voice"
    name = f"{time.strftime('%Y%m%d_%H%M%S')}_{voice}.mp3"
    out_dir, in_dir = os.path.join(ctx.output_dir, TTS_DIR), os.path.join(ctx.input_dir, TTS_DIR)

    def write():
        for d in (out_dir, in_dir):
            os.makedirs(d, exist_ok=True)
            tmp = os.path.join(d, "." + name + ".part")
            with open(tmp, "wb") as fh:
                fh.write(audio)
            os.replace(tmp, os.path.join(d, name))
        return _media_duration(os.path.join(in_dir, name))
    try:
        seconds = await asyncio.to_thread(write)
    except OSError as e:
        return J({"error": f"บันทึกไฟล์เสียงไม่ได้: {e}"}, 500)
    st = await asyncio.to_thread(ctx.eleven.status)
    return J({"file": f"{TTS_DIR}/{name}", "output": f"{TTS_DIR}/{name}", "seconds": seconds, "characters": len(text),
              "remaining": st.get("remaining"), "model_id": b.get("model_id")})


@routes.get("/api/outputs/{path:.+}")
async def api_output_file(request):
    p = _safe(request.app["ctx"].output_dir, request.match_info["path"])
    return web.FileResponse(p) if p else J({"error": "not found"}, 404)


@routes.get("/api/jobs")
async def api_jobs(request):
    ctx = request.app["ctx"]
    return J([j for j in ctx.jobs.list() if not ctx.hidden.job_hidden(j)])


@routes.post("/api/jobs")
async def api_jobs_create(request):
    try:
        job = request.app["ctx"].jobs.submit(await request.json())
    except ValueError as e:
        return J({"error": str(e)}, 400)
    return J(request.app["ctx"].jobs.public(job["id"]))


# ----------------------------------------------------------------------- 🗑 ลบการ์ดประวัติ
@routes.post("/api/history/delete")
async def api_history_delete(request):
    """{"job_id": "..."} หรือ {"file": "clip.mp4"} + {"mode": "ui_only" | "both"}
    ui_only = ซ่อนจากหน้าเว็บ (จำใน hidden_history.json) · both = ลบไฟล์ .mp4 + ภาพปก + .json ออกจาก outputs/ ถาวร"""
    ctx = request.app["ctx"]
    try:
        b = await request.json()
    except ValueError:
        return J({"error": "ข้อมูลไม่ถูกต้อง"}, 400)
    mode, jid, file = b.get("mode"), b.get("job_id") or "", b.get("file") or ""
    if mode not in ("ui_only", "both"):
        return J({"error": "mode ต้องเป็น ui_only หรือ both"}, 400)
    job = ctx.jobs.jobs.get(jid) if jid else None
    if jid and not job:
        return J({"error": "ไม่พบงานนี้"}, 404)
    if not job and not file:
        return J({"error": "ระบุ job_id หรือ file"}, 400)
    if job and job.get("status") in ("running", "queued"):
        return J({"error": "งานนี้ยังทำงานอยู่ หยุดงานก่อนแล้วค่อยลบ"}, 409)
    main = userdata.job_files(job) if job else [file]
    for rel in main:
        if not userdata.safe_output(ctx.output_dir, rel):
            ctx.slog.add(f"🗑 ปฏิเสธการลบนอก outputs/: {rel}", "warn")
            return J({"error": "อนุญาตเฉพาะไฟล์ในโฟลเดอร์ outputs/ ของโปรเจกต์"}, 400)
    if file and not job and not os.path.isfile(os.path.join(ctx.output_dir, file)):
        return J({"error": "ไม่พบไฟล์"}, 404)
    if mode == "ui_only":
        ctx.hidden.hide(jobs=[jid] if job else [], files=main)
        ctx.slog.add(f"🙈 ซ่อนการ์ด {job['name'] if job else file} (ไฟล์ใน Drive ยังอยู่)")
        return J({"ok": True, "mode": mode, "hidden": ctx.hidden.count()})

    def run():
        targets = []
        for rel in main:
            for c in userdata.companions(ctx.output_dir, rel):
                if c not in targets:
                    targets.append(c)
        return userdata.delete_outputs(ctx.output_dir, targets)
    res = await asyncio.to_thread(run)
    gone = set(res["deleted"]) | set(res["missing"])
    if job:
        ctx.jobs.remove(jid)
        ctx.hidden.forget(jobs=[jid])
    removed_jobs = ctx.jobs.drop_files(gone)
    ctx.hidden.forget(files=gone)
    ctx.monitor.refresh_sizes()
    ctx.slog.add(f"🗑 ลบถาวร {len(res['deleted'])} ไฟล์: {', '.join(res['deleted'])[:400]}",
                 "warn" if res["refused"] else "info")
    return J({"ok": not res["refused"], "mode": mode, **res, "removed_jobs": removed_jobs + ([jid] if job else [])})


@routes.get("/api/history/hidden")
async def api_history_hidden(request):
    h = request.app["ctx"].hidden
    return J({"count": h.count(), "jobs": sorted(h.jobs), "files": sorted(h.files)})


@routes.post("/api/history/unhide")
async def api_history_unhide(request):
    """ไม่ส่งอะไร = แสดงการ์ดที่ซ่อนทั้งหมดกลับมา · v2.32 {"job_id"} / {"file"} = Undo เฉพาะรายการนั้น (ปุ่ม Undo 5 วิ)"""
    ctx = request.app["ctx"]
    try:
        b = await request.json() if request.can_read_body else {}
    except ValueError:
        b = {}
    jid, file = (b or {}).get("job_id") or "", (b or {}).get("file") or ""
    if jid or file:
        job = ctx.jobs.jobs.get(jid) if jid else None
        files = (userdata.job_files(job) if job else []) + ([file] if file else [])
        before = ctx.hidden.count()
        ctx.hidden.forget(jobs=[jid] if jid else [], files=files)
        n = before - ctx.hidden.count()
        ctx.slog.add(f"↶ Undo ซ่อน {job['name'] if job else file} ({n} รายการ)")
        return J({"ok": True, "restored": n})
    n = ctx.hidden.clear()
    ctx.slog.add(f"👁 แสดงการ์ดที่ซ่อนไว้กลับมา {n} รายการ")
    return J({"ok": True, "restored": n})


# ----------------------------------------------------------------------- ⌨ คีย์ลัด Prompt
def _chips(ctx):
    return J(ctx.chips.state(ctx.registry().get("prompt_chips", [])))


@routes.get("/api/chips")
async def api_chips(request):
    return _chips(request.app["ctx"])


@routes.post("/api/chips/use")
async def api_chips_use(request):
    ctx, b = request.app["ctx"], await request.json()
    if b.get("id"):
        await asyncio.to_thread(ctx.chips.use, str(b["id"])[:120])
    return J({"ok": True})


@routes.post("/api/chips/sync")
async def api_chips_sync(request):
    ctx, b = request.app["ctx"], await request.json()
    await asyncio.to_thread(ctx.chips.merge, b.get("usage") or {})
    return _chips(ctx)


@routes.post("/api/chips/custom")
async def api_chips_add(request):
    ctx, b = request.app["ctx"], await request.json()
    try:
        c = ctx.chips.add(b.get("label", ""), b.get("text", ""))
    except ValueError as e:
        return J({"error": str(e)}, 400)
    ctx.slog.add(f"➕ เพิ่มพรีเซตคีย์ลัด {c['label']}")
    return _chips(ctx)


@routes.post("/api/chips/remove")
async def api_chips_remove(request):
    ctx, b = request.app["ctx"], await request.json()
    ctx.chips.remove(str(b.get("id") or ""))
    return _chips(ctx)


@routes.post("/api/chips/restore")
async def api_chips_restore(request):
    ctx = request.app["ctx"]
    ctx.chips.restore()
    return _chips(ctx)


# ----------------------------------------------------------------------- 🧊 C++ 3D Scene
@routes.get("/api/cpp3d/status")
async def api_cpp3d_status(request):
    return J(await asyncio.to_thread(request.app["ctx"].cpp3d.status))


@routes.get("/api/cpp3d/styles")
async def api_cpp3d_styles(request):
    eng, q = request.app["ctx"].cpp3d, request.query
    if not eng.available:
        return J({"items": [], "collections": [], "total": 0})
    items = await asyncio.to_thread(eng.search, q.get("q", ""), min(200, int(q.get("limit", 60))), q.get("collection", ""))
    cols = sorted({s["collection"] for s in eng.styles() if s["collection"]})
    return J({"items": items, "collections": cols, "total": len(eng.styles())})


@routes.get("/api/cpp3d/styles/{n}")
async def api_cpp3d_style(request):
    eng = request.app["ctx"].cpp3d
    try:
        d = eng.recipe(int(request.match_info["n"]))
    except Exception:
        return J({"error": "ไม่พบสไตล์"}, 404)
    r = d.get("recipe") or {}
    return J({"n": d["number"], "id": d["id"], "style": d.get("style"), "title": d.get("title"), "action": d.get("action"),
              "mechanism": d.get("mechanism"), "transfer": d.get("transfer"), "risk": d.get("risk"), "poster": d.get("poster"),
              "collection": d.get("collection"), "recipe": {k: r.get(k) for k in ("mood", "scale", "camera", "movement", "light",
                                                                                  "tags", "form", "surface", "optics", "timing")},
              "license": CPP3D_LICENSE})


@routes.get("/api/cpp3d/still/{n}")
async def api_cpp3d_still(request):
    try:
        p = request.app["ctx"].cpp3d.still(int(request.match_info["n"]))
    except ValueError:
        p = None
    if not p:
        return J({"error": "not found"}, 404)
    return web.FileResponse(p, headers={"Cache-Control": "max-age=86400"})


@routes.post("/api/render_cpp_3d")
async def api_render_cpp_3d(request):
    try:
        job = request.app["ctx"].jobs.submit_cpp3d(await request.json())
    except ValueError as e:
        return J({"error": str(e)}, 400)
    return J(request.app["ctx"].jobs.public(job["id"]))


@routes.post("/api/cpp3d/to-ref")
async def api_cpp3d_to_ref(request):
    """ส่งคลิปจาก outputs/ ไปเป็นวิดีโออ้างอิง (refmods/cpp3d/) สำหรับโหมด V2V/Ref2VA ของ ComfyUI"""
    ctx, b = request.app["ctx"], await request.json()
    src = _safe(ctx.output_dir, str(b.get("file") or ""))
    if not src or not src.lower().endswith(VIDEO_EXT):
        return J({"error": "ไม่พบไฟล์วิดีโอใน outputs/"}, 404)
    dst_dir = os.path.join(ctx.input_dir, "cpp3d")
    os.makedirs(dst_dir, exist_ok=True)
    name = os.path.basename(src)   # ชื่อใน outputs/ ไม่ซ้ำอยู่แล้ว ถ้าเคยส่งไปแล้วใช้ไฟล์เดิม
    dst = os.path.join(dst_dir, name)
    if not os.path.exists(dst):
        await asyncio.to_thread(_copy_part, src, dst)
    return J({"ok": True, "name": f"cpp3d/{name}", "media": ctx.ref_media()})


def _copy_part(src, dst):
    import shutil
    shutil.copyfile(src, dst + ".part")
    os.replace(dst + ".part", dst)


# ----------------------------------------------------------------------- ✨ Upscale Video Only
UPLOAD_SUB = "uploads"
STORY_SUB = "story"


def concat_trims(raw, durations: list[float | None]) -> list[tuple[float, float] | None]:
    """v2.15 Mini-Timeline: Trim In/Out ต่อคลิป (ไม่บังคับ) [[in, out] | {"in", "out"} | null, ...] คู่กับ files
    คืน (in, out) วินาทีที่ตัดให้อยู่ในความยาวคลิปแล้ว หรือ None = ใช้ทั้งคลิป (ผลเหมือนเดิม)
    ช่วงที่เหลือสั้นกว่า 0.2 วิ หรือค่าไม่ใช่ตัวเลข → ValueError"""
    out: list[tuple[float, float] | None] = []
    raw = raw if isinstance(raw, list) else []
    for i, dur in enumerate(durations):
        t = raw[i] if i < len(raw) else None
        if isinstance(t, dict):
            t = [t.get("in"), t.get("out")]
        if not t:
            out.append(None)
            continue
        if not isinstance(t, (list, tuple)) or len(t) != 2:
            raise ValueError(f"trim ช็อตที่ {i + 1} ต้องเป็น [in, out]")
        try:
            a = max(0.0, float(t[0] or 0))
            b = float(t[1]) if t[1] not in (None, "") else (dur or 0.0)
        except (TypeError, ValueError):
            raise ValueError(f"trim ช็อตที่ {i + 1} ต้องเป็นตัวเลข (วินาที)") from None
        if dur:
            b = min(b, dur)
        if b - a < 0.2:
            raise ValueError(f"ช็อตที่ {i + 1}: ช่วง Trim สั้นเกินไป (In {a:.2f} · Out {b:.2f})")
        if a <= 0.001 and (not dur or b >= dur - 0.001):
            out.append(None)           # ครบทั้งคลิป = ไม่ตัด
            continue
        out.append((round(a, 3), round(b, 3)))
    return out


@routes.post("/api/story/concat")
async def api_story_concat(request):
    """🎬 รวมทุกช็อตของสตอรี่บอร์ดเป็น 1 MP4 {"files": ["a.mp4", ...], "name": "...", "trims": [[in, out] | null, ...]}
    ปรับทุกคลิปเป็นขนาด/fps ของคลิปแรก (ครอปไม่บิดสัดส่วน) และเติมเสียงเงียบให้คลิปที่ไม่มีเสียง แล้วต่อด้วย ffmpeg
    trims (ไม่บังคับ, v2.15 Mini-Timeline) ตัดหัว/ท้ายคลิปก่อนต่อ · ไม่ส่ง = ผลเหมือนเดิมทุกอย่าง
    เขียนลงดิสก์ Colab ก่อนแล้วค่อยย้ายเข้า outputs/story/ บน Drive"""
    ctx = request.app["ctx"]
    try:
        b = await request.json()
    except ValueError:
        return J({"error": "ข้อมูลไม่ถูกต้อง"}, 400)
    files = [str(f) for f in (b.get("files") or [])][:60]
    paths = []
    for f in files:
        p = _safe(ctx.output_dir, f)
        if not p or not p.lower().endswith((".mp4", ".mov", ".webm", ".mkv")):
            return J({"error": f"ไม่พบวิดีโอ outputs/{f}"}, 404)
        paths.append(p)
    if len(paths) < 2:
        return J({"error": "ต้องมีอย่างน้อย 2 ช็อตที่มีวิดีโอแล้ว"}, 400)
    res, status = await _concat_paths(ctx, paths, b.get("name"), b.get("fps"), b.get("trims"))
    return J(res, status)


async def _concat_paths(ctx, paths: list, name_in, fps_in=None, trims_in=None, sub: str = STORY_SUB) -> tuple[dict, int]:
    """แกนของ 🎬 รวมไฟล์ (ใช้ทั้ง /api/story/concat และ 🧬 Clone Mode /api/clone/join) → (ผลลัพธ์, HTTP status)"""
    import tempfile
    size = await asyncio.to_thread(naming.probe, paths[0])
    if not size:
        return {"error": "อ่านขนาดวิดีโอช็อตแรกไม่ได้"}, 400
    w, h = size
    fps = fps_in if fps_in in (24, 25, 30) else 24      # v3 P4: Frame rate ตอน Export (ไม่ส่ง = 24 เหมือนเดิม)

    def has_audio(p):
        r = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "a", "-show_entries", "stream=index",
                            "-of", "csv=p=0", p], capture_output=True, text=True, timeout=30)
        return bool(r.stdout.strip())
    audio = [await asyncio.to_thread(has_audio, p) for p in paths]
    trims: list = [None] * len(paths)
    if trims_in:
        try:
            trims = concat_trims(trims_in, [await asyncio.to_thread(_media_duration, p) for p in paths])
        except ValueError as e:
            return {"error": str(e)}, 400
    args, filt = ["ffmpeg", "-y", "-loglevel", "error"], []
    for p in paths:
        args += ["-i", p]
    n = len(paths)
    for i, p in enumerate(paths):
        tr = trims[i]
        vt = f"trim=start={tr[0]}:end={tr[1]},setpts=PTS-STARTPTS," if tr else ""
        at = f"atrim=start={tr[0]}:end={tr[1]},asetpts=PTS-STARTPTS," if tr else ""
        filt.append(f"[{i}:v]{vt}scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h},setsar=1,fps={fps},format=yuv420p[v{i}]")
        if audio[i]:
            filt.append(f"[{i}:a]{at}aresample=48000,aformat=channel_layouts=stereo[a{i}]")
        else:
            silent = round(tr[1] - tr[0], 3) if tr else (_media_duration(p) or 5)
            filt.append(f"anullsrc=r=48000:cl=stereo,atrim=0:{silent}[a{i}]")
    filt.append("".join(f"[v{i}][a{i}]" for i in range(n)) + f"concat=n={n}:v=1:a=1[v][a]")
    name = re.sub(r"[^\w\-]+", "_", str(name_in or "story")).strip("_") or "story"
    stamp = time.strftime("%Y%m%d_%H%M%S")
    tmpdir = os.path.join(tempfile.gettempdir(), "rmb_concat")
    os.makedirs(tmpdir, exist_ok=True)
    part = os.path.join(tmpdir, f"story_{stamp}_{os.getpid()}.mp4")
    args += ["-filter_complex", ";".join(filt), "-map", "[v]", "-map", "[a]", "-c:v", "libx264", "-crf", "18",
             "-preset", "medium", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", part]
    try:
        proc = await asyncio.create_subprocess_exec(*args, stderr=asyncio.subprocess.PIPE)
        _, err = await proc.communicate()
        if proc.returncode != 0 or not os.path.exists(part):
            return {"error": "รวมไฟล์ไม่สำเร็จ: " + err.decode()[-300:]}, 500
        d = os.path.join(ctx.output_dir, sub)
        os.makedirs(d, exist_ok=True)
        dst = await asyncio.to_thread(naming.unique, os.path.join(d, f"{name}_{stamp}_FULL_{w}x{h}.mp4"))
        await asyncio.to_thread(shutil.move, part, dst)
    finally:
        if os.path.exists(part):
            os.remove(part)
    rel = os.path.relpath(dst, ctx.output_dir).replace(os.sep, "/")
    cut = sum(1 for t in trims if t)
    ctx.slog.add(f"🎬 รวม {n} ช็อตเป็น outputs/{rel}" + (f" (Trim {cut} ช็อต)" if cut else ""))
    return {"ok": True, "file": rel, "size": [w, h], "shots": n, "seconds": _media_duration(dst),
              "trims": [list(t) if t else None for t in trims]}, 200


# ---------------------------------------------------------------- 🧬 Clone Mode (Auto-Slice V2V) · v3 P6.5
CLONE_SUB = "clone"


def _clone_view(ctx, plan: dict) -> dict:
    """แผน + ตัวช่วยหน้าเว็บ: พรอมต์ที่ส่งจริงของแต่ละชิ้น (ดูก่อนเรนเดอร์ได้)"""
    out = dict(plan)
    out["chunks"] = []
    for i, ch in enumerate(plan["chunks"]):
        c = dict(ch)
        c["effective_prompt"] = clone_mode.build_request(plan, i)["shots"][0]["prompt"]
        c["effective_refs"] = clone_mode.chunk_refs((plan.get("global") or {}).get("refs"), ch.get("refs_override"))
        c["chain_on"] = clone_mode.chain_on(plan, i)
        c["take"] = clone_mode.take_index(ch)
        out["chunks"].append(c)
    out["summary"] = clone_mode.summary(plan)
    return out


@routes.get("/api/clone/plans")
async def api_clone_plans(request):
    ctx = request.app["ctx"]
    return J({"plans": await asyncio.to_thread(ctx.clones.list), "engines": list(clone_mode.ENGINES),
              "chunk_seconds": clone_mode.CHUNK_SECONDS, "max_seconds": clone_mode.MAX_SECONDS})


@routes.get("/api/clone/plan")
async def api_clone_plan_get(request):
    """แผนเดียว (อัปเดตสถานะ Take จากคิวงานก่อนส่ง)"""
    ctx = request.app["ctx"]
    plan = await asyncio.to_thread(ctx.clones.sync, request.query.get("id", ""), ctx.jobs.jobs if ctx.jobs else {})
    if not plan:
        return J({"error": "ไม่พบแผน Clone นี้"}, 404)
    return J(_clone_view(ctx, plan))


@routes.post("/api/clone/plan")
async def api_clone_plan_create(request):
    """สร้างแผน: {"source": "<วิดีโอใน refmods>", "face": "<ภาพหน้าใน refmods>", "name"?, "engine": "h3"|"vace", "audio": "source"|"ai"}
    ตัดวิดีโอเป็นชิ้น ≤ 6 วิ (เท่า ๆ กัน) ครอป 864×480 / 480×864 ที่ 24 fps → refmods/_clone/<id>/cNN.mp4"""
    ctx = request.app["ctx"]
    try:
        b = await request.json()
        if b.get("kind") == "mv":      # 🎤 v3 P6.6 MV / Concert: {"kind": "mv", "song", "chars": [...], "theme", "aspect"}
            plan = await asyncio.to_thread(ctx.clones.create_mv, b.get("song") or b.get("source"), b.get("chars") or [],
                                           b.get("theme", ""), b.get("name", ""), b.get("aspect", "16:9"),
                                           b.get("chunk_seconds") or clone_mode.CHUNK_SECONDS)
        else:
            plan = await asyncio.to_thread(ctx.clones.create, b.get("source"), b.get("face", ""), b.get("name", ""),
                                           b.get("engine", "h3"), b.get("chunk_seconds") or clone_mode.CHUNK_SECONDS,
                                           b.get("audio", "source"), b.get("chain", True) is not False)
    except ValueError as e:
        return J({"error": str(e) or "ข้อมูลไม่ถูกต้อง"}, 400)
    except RuntimeError as e:
        return J({"error": str(e)}, 500)
    ctx.slog.add(f"{'🎤 MV' if plan.get('kind') == 'mv' else '🧬 Clone'}: สร้างแผน {plan['id']} จาก refmods/{plan['source']} · {len(plan['chunks'])} ชิ้น")
    return J(_clone_view(ctx, plan))


@routes.post("/api/clone/update")
async def api_clone_update(request):
    """แก้แผน: {"id", "face"?, "audio"?, "global"?: {"prompt", "refs": {"prop", "background"}},
    "chunks"?: [{"i", "prompt"?, "prompt_override"?, "refs_override"?: {...}|null, "selected"?, "approved"?}]}"""
    ctx = request.app["ctx"]
    try:
        b = await request.json()
        plan = await asyncio.to_thread(ctx.clones.update, b.get("id", ""), b)
    except KeyError as e:
        return J({"error": e.args[0]}, 404)
    except (ValueError, AttributeError) as e:
        return J({"error": str(e) or "ข้อมูลไม่ถูกต้อง"}, 400)
    return J(_clone_view(ctx, plan))


@routes.post("/api/clone/render")
async def api_clone_render(request):
    """เรนเดอร์ชิ้น: {"id", "chunks": [0, 2] | "all" | "missing", "seed"?} · 1 ชิ้น = 1 งานในคิว (ล้าง VRAM ทุกชิ้น)
    Re-roll ชิ้นเดียว = ส่ง chunks: [i] → ได้ Take ใหม่ของชิ้นนั้น ไม่แตะ Global / ชิ้นอื่น"""
    ctx = request.app["ctx"]
    try:
        b = await request.json()
    except ValueError:
        return J({"error": "ข้อมูลไม่ถูกต้อง"}, 400)
    plan = await asyncio.to_thread(ctx.clones.sync, b.get("id", ""), ctx.jobs.jobs)
    if not plan:
        return J({"error": "ไม่พบแผน Clone นี้"}, 404)
    n = len(plan["chunks"])
    want = b.get("chunks", "missing")
    if want == "all":
        idx = list(range(n))
    elif want == "missing":
        idx = [i for i, c in enumerate(plan["chunks"])
               if not clone_mode.selected_take(c) and not any(t.get("status") in ("queued", "running") for t in c.get("takes") or [])]
    else:
        try:
            idx = sorted({int(i) for i in want})
        except (TypeError, ValueError):
            return J({"error": "chunks ต้องเป็นรายการเลขชิ้น"}, 400)
        if any(not 0 <= i < n for i in idx):
            return J({"error": "เลขชิ้นไม่ถูกต้อง"}, 400)
    if not idx:
        return J({"error": "ไม่มีชิ้นที่ต้องเรนเดอร์ (ทุกชิ้นมีผลแล้วหรือกำลังเรนเดอร์)"}, 400)
    jobs, seed = [], (b.get("seed") if len(idx) == 1 else None)
    try:
        for i in idx:
            if clone_mode.chain_on(plan, i):        # Chain Last Frame: รอชิ้นก่อนหน้า แล้วตัวส่งงานจะเติมเฟรมแรกให้
                plan = await asyncio.to_thread(ctx.clones.add_take, plan["id"], i, None, {"seed": seed})
                jobs.append({"chunk": i, "job": None, "waiting": True})
            else:
                job = ctx.jobs.submit(clone_mode.build_request(plan, i, seed))
                plan = await asyncio.to_thread(ctx.clones.add_take, plan["id"], i, job)
                jobs.append({"chunk": i, "job": job["id"]})
        sent = await _clone_dispatch(ctx, plan["id"])
    except ValueError as e:
        return J({"error": str(e), "jobs": jobs}, 400)
    for x in sent:
        for j in jobs:
            if j["chunk"] == x["chunk"] and j.get("waiting"):
                j.update({"job": x["job"], "waiting": False, "chained": x["chained"]})
    plan = ctx.clones.get(plan["id"])
    ctx.slog.add(f"🧬 Clone {plan['id']}: ส่งเรนเดอร์ {len(jobs)} ชิ้น ({', '.join(str(i + 1) for i in idx)})")
    return J({"ok": True, "jobs": jobs, "plan": _clone_view(ctx, plan)})


async def _clone_dispatch(ctx, pid: str) -> list[dict]:
    """ส่ง Take ที่รอชิ้นก่อนหน้า (Chain Last Frame) · งานไฟล์/ffmpeg ทำใน thread · jobs.submit ทำบน event loop"""
    loop = asyncio.get_running_loop()

    async def _submit(req):
        return ctx.jobs.submit(req)

    def submit(req):
        return asyncio.run_coroutine_threadsafe(_submit(req), loop).result(timeout=60)
    return await asyncio.to_thread(ctx.clones.dispatch, pid, ctx.jobs.jobs, submit, ctx.output_dir)


async def _clone_loop(ctx):
    """ทุก 6 วิ: แผนที่มีชิ้นรอ Chain Last Frame → ส่งเข้าคิวเมื่อชิ้นก่อนหน้าเสร็จ (ไม่ต้องเปิดหน้าเว็บค้างไว้)"""
    while True:
        await asyncio.sleep(6)
        try:
            for pid in await asyncio.to_thread(ctx.clones.waiting):
                await _clone_dispatch(ctx, pid)
        except Exception as e:      # noqa: BLE001 ห้าม loop ตาย
            ctx.slog.add(f"🧬 Clone: ส่งชิ้นที่รอไม่สำเร็จ: {e}", "warn")


@routes.post("/api/clone/upscale")
async def api_clone_upscale(request):
    """Manual Upscale Gate: {"id", "chunks": [i, ...], "upscale": "<สูตร>"} → งาน Upscale 1 งาน (Take ที่เลือกของแต่ละชิ้น)"""
    ctx = request.app["ctx"]
    try:
        b = await request.json()
    except ValueError:
        return J({"error": "ข้อมูลไม่ถูกต้อง"}, 400)
    plan = await asyncio.to_thread(ctx.clones.sync, b.get("id", ""), ctx.jobs.jobs)
    if not plan:
        return J({"error": "ไม่พบแผน Clone นี้"}, 404)
    try:
        idx = sorted({int(i) for i in b.get("chunks") or []})
    except (TypeError, ValueError):
        return J({"error": "chunks ต้องเป็นรายการเลขชิ้น"}, 400)
    picks = []
    for i in idx:
        if not 0 <= i < len(plan["chunks"]):
            return J({"error": "เลขชิ้นไม่ถูกต้อง"}, 400)
        k = clone_mode.take_index(plan["chunks"][i])
        if k is None:
            return J({"error": f"ชิ้นที่ {i + 1} ยังไม่มีผลเรนเดอร์"}, 400)
        picks.append((i, k, plan["chunks"][i]["takes"][k]["file"], plan["chunks"][i].get("shot")))
    if not picks:
        return J({"error": "เลือกชิ้นที่จะ Upscale ก่อน"}, 400)
    jobs = []
    try:
        reg = ctx.registry() or {}
        for i, k, f, shot in picks:     # 1 ไฟล์ = 1 งาน (ล้าง VRAM ทุกไฟล์ และติดตามผลรายชิ้นได้)
            key = clone_mode.smart_upscaler(reg, b.get("upscale") or "", shot)   # Smart: vocal → SeedVR2 · broll → FlashVSR
            job = ctx.jobs.submit_upscale({"files": [f], "upscale": key, "name": f"{plan['name']}_c{i + 1:02d}"})
            jobs.append((i, k, job["id"]))
    except ValueError as e:
        return J({"error": str(e)}, 400)
    plan = await asyncio.to_thread(ctx.clones.set_upscale, plan["id"], jobs)
    ctx.slog.add(f"🧬 Clone {plan['id']}: ส่ง Upscale {len(jobs)} ชิ้น ({b.get('upscale')})")
    return J({"ok": True, "jobs": [{"chunk": i, "job": j, "upscale": ctx.jobs.jobs[j]["request"]["upscale"]} for i, _, j in jobs],
              "plan": _clone_view(ctx, plan)})


def _clone_project_dir(ctx, plan: dict) -> str:
    """โฟลเดอร์ 04_Chunks ของแผนนี้: RMB_Studio/Projects/<ชื่อ>_<id>/04_Chunks (ไม่พบ root บน Drive = WORK_DIR/Projects/...)"""
    pid = clone_mode.project_id(plan)
    dp = _paths(ctx)
    if dp.root and os.path.isdir(dp.root):
        return dp.path("chunks", pid)
    return os.path.join(ctx.work_dir, "Projects", drive_paths.check_project(pid), drive_paths.PROJECT_ROLES["chunks"])


@routes.post("/api/clone/pairs")
async def api_clone_pairs(request):
    """v2.31 บันทึกคู่ช็อตลง Drive: {"id", "chunks": [i] | "all"} → Projects/<ชื่อ>_<id>/04_Chunks/source_shot_NN.mp4 + output_shot_NN.mp4"""
    ctx = request.app["ctx"]
    try:
        b = await request.json()
    except ValueError:
        return J({"error": "ข้อมูลไม่ถูกต้อง"}, 400)
    plan = await asyncio.to_thread(ctx.clones.sync, b.get("id", ""), ctx.jobs.jobs)
    if not plan:
        return J({"error": "ไม่พบแผน Clone นี้"}, 404)
    try:
        dest = _clone_project_dir(ctx, plan)
        res = await asyncio.to_thread(clone_mode.export_pairs, plan, ctx.input_dir, ctx.output_dir, dest, b.get("chunks", "all"))
    except (TypeError, ValueError) as e:
        return J({"error": str(e)}, 400)
    except OSError as e:
        return J({"error": f"บันทึกลง Drive ไม่สำเร็จ: {e}"}, 500)
    if not res["files"]:
        return J({"error": "ยังไม่มีช็อตที่เรนเดอร์เสร็จ", **res}, 400)
    root = _paths(ctx).root
    shown = os.path.relpath(dest, os.path.dirname(root)) if root and dest.startswith(root) else os.path.relpath(dest, ctx.work_dir)
    ctx.slog.add(f"🧬 Clone {plan['id']}: บันทึกคู่ช็อต {len(res['files']) // 2} คู่ → {shown}")
    return J({"ok": True, "dir": shown.replace(os.sep, "/"), "project": clone_mode.project_id(plan), **res})


@routes.post("/api/clone/zip")
async def api_clone_zip(request):
    """Download Individual Chunks: Take ที่เลือกของทุกชิ้นที่มีผล (Upscale แล้ว = ใช้ไฟล์นั้น) → outputs/clone/<ชื่อ>_chunks.zip"""
    import zipfile
    ctx = request.app["ctx"]
    try:
        b = await request.json()
    except ValueError:
        return J({"error": "ข้อมูลไม่ถูกต้อง"}, 400)
    plan = await asyncio.to_thread(ctx.clones.sync, b.get("id", ""), ctx.jobs.jobs)
    if not plan:
        return J({"error": "ไม่พบแผน Clone นี้"}, 404)
    up = b.get("upscaled", True) is not False
    items = []
    for i, ch in enumerate(plan["chunks"]):
        t = clone_mode.selected_take(ch)
        if t:
            f = (up and t.get("upscaled")) or t["file"]
            p = _safe(ctx.output_dir, f)
            if p:
                k = clone_mode.take_index(ch)
                items.append((p, f"chunk_{i + 1:02d}_{clone_mode.take_letter(k)}{'_up' if f != t['file'] else ''}{os.path.splitext(p)[1]}"))
    if not items:
        return J({"error": "ยังไม่มีชิ้นที่เรนเดอร์เสร็จ"}, 400)
    d = os.path.join(ctx.output_dir, CLONE_SUB)

    def build():
        import tempfile
        os.makedirs(d, exist_ok=True)
        dst = naming.unique(os.path.join(d, f"{plan['name']}_{time.strftime('%Y%m%d_%H%M%S')}_chunks.zip"))
        tmp = os.path.join(tempfile.gettempdir(), os.path.basename(dst) + ".part")
        with zipfile.ZipFile(tmp, "w", zipfile.ZIP_STORED) as z:     # MP4 บีบอัดอยู่แล้ว = เก็บเฉย ๆ เร็วกว่า
            for p, arc in items:
                z.write(p, arc)
        shutil.move(tmp, dst)
        return dst
    dst = await asyncio.to_thread(build)
    rel = os.path.relpath(dst, ctx.output_dir).replace(os.sep, "/")
    ctx.slog.add(f"🧬 Clone {plan['id']}: แพ็ก {len(items)} ชิ้นเป็น outputs/{rel}")
    return J({"ok": True, "file": rel, "chunks": len(items), "missing": len(plan["chunks"]) - len(items)})


@routes.post("/api/clone/join")
async def api_clone_join(request):
    """ต่อ Take ที่เลือกของทุกชิ้นเป็น MP4 เดียว → outputs/clone/ · audio=source = ใช้เสียงต้นฉบับแทนเสียง AI"""
    ctx = request.app["ctx"]
    try:
        b = await request.json()
    except ValueError:
        return J({"error": "ข้อมูลไม่ถูกต้อง"}, 400)
    plan = await asyncio.to_thread(ctx.clones.sync, b.get("id", ""), ctx.jobs.jobs)
    if not plan:
        return J({"error": "ไม่พบแผน Clone นี้"}, 404)
    try:
        files = clone_mode.join_list(plan, b.get("upscaled", True) is not False)
    except ValueError as e:
        return J({"error": str(e)}, 400)
    paths = []
    for f in files:
        p = _safe(ctx.output_dir, f)
        if not p:
            return J({"error": f"ไม่พบวิดีโอ outputs/{f}"}, 404)
        paths.append(p)
    # ตัดแต่ละคลิปให้ยาวเท่าชิ้นต้นฉบับ (เช่น H3 ปัดเป็น 17k+5 เฟรม → 6.58 วิ) ภาพจึงตรงกับเสียงต้นฉบับ / master ทั้งเพลง
    trims = []
    for p, ch in zip(paths, plan["chunks"]):
        want = round(float(ch["end"]) - float(ch["start"]), 3)
        dur = await asyncio.to_thread(_media_duration, p) or 0
        trims.append([0, want] if dur > want + 0.02 else None)
    res, status = await _concat_paths(ctx, paths, plan["name"], b.get("fps"), trims if any(trims) else None, sub=CLONE_SUB)
    if status != 200:
        return J(res, status)
    audio = b.get("audio") if b.get("audio") in ("source", "ai") else plan.get("audio", "source")
    if audio == "source":
        out = os.path.join(ctx.output_dir, res["file"])
        try:
            await asyncio.to_thread(clone_mode.mux_source_audio, out, os.path.join(ctx.input_dir, plan["source"]), 0.0, out)
        except RuntimeError as e:
            res["warning"] = str(e)
    res["audio"] = audio
    res["seconds"] = _media_duration(os.path.join(ctx.output_dir, res["file"]))
    plan = await asyncio.to_thread(ctx.clones.set_joined, plan["id"], {"file": res["file"], "audio": audio, "at": time.time(),
                                                                         "takes": files})
    ctx.slog.add(f"🧬 Clone {plan['id']}: ต่อ {len(files)} ชิ้นเป็น outputs/{res['file']}")
    return J({**res, "plan": _clone_view(ctx, plan)})


@routes.get("/api/story/takes")
async def api_story_takes_get(request):
    """Take ของ Pro Storyboard ที่บันทึกบน Drive: WORK_DIR/story_takes/{project}.json"""
    ctx = request.app["ctx"]
    return J(await asyncio.to_thread(ctx.story_takes.get, request.query.get("project", "")))


@routes.post("/api/story/takes")
async def api_story_takes_put(request):
    """บันทึก Take ทุกช็อต {"project": "...", "shots": [{sid, prompt, approved, selected_take_id, takes: [...]}]}
    ชื่อฟิลด์ของ Take เหมือน takes[] ใน AutoFlow manifest (take_id, attempt, file_path, seed, qc_status, created_at)"""
    ctx = request.app["ctx"]
    try:
        b = await request.json()
    except ValueError:
        return J({"error": "ข้อมูลไม่ถูกต้อง"}, 400)
    if not isinstance(b, dict) or not isinstance(b.get("shots"), list):
        return J({"error": "ต้องส่ง shots เป็นรายการ"}, 400)
    doc = await asyncio.to_thread(ctx.story_takes.put, b.get("project", ""), b["shots"])
    return J({"ok": True, "project": doc["project"], "shots": len(doc["shots"]),
              "takes": sum(len(s["takes"]) for s in doc["shots"])})


@routes.post("/api/upscale")
async def api_upscale(request):
    try:
        job = request.app["ctx"].jobs.submit_upscale(await request.json())
    except ValueError as e:
        return J({"error": str(e)}, 400)
    return J(request.app["ctx"].jobs.public(job["id"]))


# ------------------------------------------------------------ 🎭 Face Swap (ComfyUI-ReActor) · v2.34
@routes.get("/api/faceswap/status")
async def api_faceswap_status(request):
    """โหนด / โมเดลที่มีแล้ว + ตัวเลือก + หมายเหตุลิขสิทธิ์ inswapper (ไม่ติดตั้งอะไร)"""
    import faceswap
    ctx = request.app["ctx"]
    node = await ctx.comfy.has_node(faceswap.NODE)
    return J(faceswap.status(ctx, node))


@routes.post("/api/faceswap")
async def api_faceswap(request):
    try:
        job = request.app["ctx"].jobs.submit_faceswap(await request.json())
    except ValueError as e:
        return J({"error": str(e)}, 400)
    return J(request.app["ctx"].jobs.public(job["id"]))


@routes.get("/api/upscale/sources")
async def api_upscale_sources(request):
    """วิดีโอใน outputs/ (ใหม่สุดก่อน) ให้เลือกมาอัพสเกล · ?kind=image = ภาพนิ่ง .png/.jpg/.webp"""
    ctx = request.app["ctx"]
    exts = IMAGE_EXT if request.query.get("kind") == "image" else (".mp4", ".mov", ".webm", ".mkv")

    def scan():
        out = []
        for root, dirs, files in os.walk(ctx.output_dir):
            dirs[:] = [d for d in dirs if not d.startswith((".", "_"))]
            for f in files:
                if f.lower().endswith(exts) and not f.startswith("."):
                    p = os.path.join(root, f)
                    if ctx.hidden.file_hidden(os.path.relpath(p, ctx.output_dir).replace(os.sep, "/")):
                        continue
                    out.append({"file": os.path.relpath(p, ctx.output_dir).replace(os.sep, "/"),
                                "mtime": os.path.getmtime(p), "size_mb": round(os.path.getsize(p) / 1024**2, 1)})
        return sorted(out, key=lambda x: -x["mtime"])[:300]
    return J({"files": await asyncio.to_thread(scan)})


def compare_pair(ctx, rel: str) -> dict | None:
    """หาไฟล์ Before ของไฟล์อัพสเกล (After) สำหรับตัวเทียบ Before/After · อ่านอย่างเดียว ไม่สร้าง/ย้ายไฟล์
    1) ประวัติงาน: ผลที่ upscaled ตรงกับไฟล์นี้ → file ของผลเดียวกัน (แม่นที่สุด แม้ชื่อเปลี่ยน)
    2) ชื่อไฟล์: ตัด _UP-... → ไฟล์ชนิดเดียวกัน (ภาพ/วิดีโอ) ชื่อเดียวกันในโฟลเดอร์เดียวกัน ใหม่สุดก่อน"""
    rel = rel.replace("\\", "/").lstrip("/")
    after = _safe(ctx.output_dir, rel)
    if not after:
        return None
    image = rel.lower().endswith(IMAGE_EXT)
    exts = IMAGE_EXT if image else VIDEO_EXT
    before = None
    for j in (ctx.jobs.jobs.values() if ctx.jobs else []):
        for r in j.get("results") or []:
            up, src = r.get("upscaled"), r.get("file")
            if up and src and JobManager._rel(up) == rel and JobManager._rel(src) != rel \
                    and _safe(ctx.output_dir, JobManager._rel(src)):
                before = JobManager._rel(src)
    how = "history"
    if not before:
        how = "name"
        stems = naming.source_stems(rel)
        if stems:
            # โฟลเดอร์เดียวกันก่อน แล้วทั้ง outputs/ (เช่นไฟล์ใน uploads/ ที่ผลอัพสเกลไปอยู่ราก) · ไม่เข้าโฟลเดอร์ . / _
            found: dict[str, list[tuple[int, float, str]]] = {st: [] for st in stems}
            here = os.path.dirname(rel)
            for root, dirs, files in os.walk(ctx.output_dir):
                dirs[:] = [d for d in dirs if not d.startswith((".", "_"))]
                sub = os.path.relpath(root, ctx.output_dir).replace("\\", "/")
                sub = "" if sub == "." else sub
                for f in files:
                    st = os.path.splitext(f)[0]
                    if st in found and f.lower().endswith(exts):
                        found[st].append((sub != here, -os.path.getmtime(os.path.join(root, f)), "/".join(x for x in (sub, f) if x)))
            for st in stems:
                if found[st]:
                    before = sorted(found[st])[0][2]
                    break
    if not before:
        return None
    sb, sa = naming.probe(os.path.join(ctx.output_dir, before)), naming.probe(after)
    return {"before": before, "after": rel, "kind": "image" if image else "video", "how": how,
            "before_size": list(sb) if sb else None, "after_size": list(sa) if sa else None}


@routes.get("/api/compare")
async def api_compare(request):
    """⇆ Before/After: ?file=<ไฟล์อัพสเกลใน outputs/> → {before, after, kind, before_size, after_size}"""
    rel = request.query.get("file") or ""
    pair = await asyncio.to_thread(compare_pair, request.app["ctx"], rel)
    if not pair:
        return J({"error": "ไม่พบไฟล์ต้นฉบับของไฟล์นี้ (ต้องเป็นไฟล์อัพสเกล _UP- ที่ต้นฉบับยังอยู่ในโฟลเดอร์เดียวกัน)"}, 404)
    return J(pair)


def _recipe(ctx, rel: str) -> dict:
    """สูตรของไฟล์ (ประวัติงาน → stats) + ขนาด / fps / ความยาวจริง"""
    jobs = ctx.jobs.jobs if ctx.jobs else {}
    r = compare_tools.recipe_for(jobs, rel, ctx.registry() or {})
    if not r.get("preset"):
        rec = ctx.stats.by_file().get(rel) or {}
        if rec.get("preset"):
            r.update({"preset": rec["preset"], "model": compare_tools.short_model(rec.get("label")), "mode": rec.get("mode")})
    p = _safe(ctx.output_dir, rel)
    info = compare_tools.probe(p) if p and not is_image(p) else {"size": list(naming.probe(p) or []) or None} if p else {}
    r = compare_tools.with_media(r, info)
    r["audio"] = bool(info.get("audio"))
    r["badge"] = compare_tools.badge(r)
    return r


@routes.get("/api/recipe")
async def api_recipe(request):
    """⇆ v3 P6.7 สูตรของไฟล์ผลงาน: ?file=<outputs/...> [&b=<ไฟล์ที่ 2> → เพิ่ม diff]"""
    ctx = request.app["ctx"]
    a = (request.query.get("file") or "").replace("\\", "/").lstrip("/")
    if not _safe(ctx.output_dir, a):
        return J({"error": "ไม่พบไฟล์"}, 404)
    ra = await asyncio.to_thread(_recipe, ctx, a)
    b = (request.query.get("b") or "").replace("\\", "/").lstrip("/")
    if not b:
        return J(ra)
    if not _safe(ctx.output_dir, b):
        return J({"error": "ไม่พบไฟล์ B"}, 404)
    rb = await asyncio.to_thread(_recipe, ctx, b)
    return J({"a": ra, "b": rb, "diff": compare_tools.diff_rows(ra, rb)})


@routes.post("/api/compare/export")
async def api_compare_export(request):
    """⇆ v3 P6.7 Export วิดีโอเทียบ (FFmpeg บน CPU): {"a", "b", "mode": "sbs"|"slider", "pos": 0-100, "badges": bool, "audio": "a"|"b"}
    → outputs/compare/compare_<เวลา>_<mode>.mp4"""
    ctx = request.app["ctx"]
    try:
        b = await request.json()
    except ValueError:
        return J({"error": "ข้อมูลไม่ถูกต้อง"}, 400)
    pa, pb = _safe(ctx.output_dir, str(b.get("a") or "")), _safe(ctx.output_dir, str(b.get("b") or ""))
    if not pa or not pb or is_image(pa) or is_image(pb):
        return J({"error": "เลือกวิดีโอ A และ B ใน outputs/ ก่อน"}, 400)
    mode = "slider" if b.get("mode") == "slider" else "sbs"
    try:
        pos = float(b.get("pos", 50))
    except (TypeError, ValueError):
        pos = 50.0
    badges = None
    if b.get("badges"):
        ra = await asyncio.to_thread(_recipe, ctx, b["a"])
        rb = await asyncio.to_thread(_recipe, ctx, b["b"])
        badges = ("A  " + ra["badge"], "B  " + rb["badge"])
    dst = await asyncio.to_thread(naming.unique, os.path.join(ctx.output_dir, "compare",
                                                              f"compare_{time.strftime('%Y%m%d_%H%M%S')}_{mode}.mp4"))
    try:
        info = await asyncio.to_thread(compare_tools.export_compare, pa, pb, dst, mode, pos, badges,
                                       "b" if b.get("audio") == "b" else "a")
    except (ValueError, RuntimeError) as e:
        return J({"error": str(e)}, 400 if isinstance(e, ValueError) else 500)
    rel = os.path.relpath(dst, ctx.output_dir).replace(os.sep, "/")
    ctx.slog.add(f"⇆ Export วิดีโอเทียบ ({mode}) → outputs/{rel}")
    return J({"ok": True, "file": rel, "mode": mode, "badges": bool(badges), **info, "seconds": _media_duration(dst)})


@routes.get("/api/upscale/probe")
async def api_upscale_probe(request):
    """ขนาดจริง (ffprobe) + ความละเอียดปลายทางโดยประมาณ และชื่อไฟล์ที่จะได้ ของทุกสูตรอัพสเกล"""
    ctx = request.app["ctx"]
    p = _safe(ctx.output_dir, request.query.get("file", ""))
    if not p:
        return J({"error": "ไม่พบไฟล์"}, 404)
    size = await asyncio.to_thread(naming.probe, p)
    if not size:
        return J({"error": "อ่านขนาดไฟล์ไม่ได้ (ไฟล์เสีย?)"}, 400)
    reg = ctx.registry()
    targets = {}
    for k in reg.get("upscalers", {}):
        info = upscaler_info(reg, k)
        img = is_image(p)
        if not info["tools"] or (img and not info["image"]):
            continue
        f = info["image_factor"] if img else info["factor"]
        w, h = (int(round(size[0] * f / 2) * 2), int(round(size[1] * f / 2) * 2))
        ext = os.path.splitext(p)[1].lower() if img else ".mp4"
        targets[k] = {"size": [w, h], "level": info["fixed_level"] or naming.level(w, h),
                      "name": naming.upscaled_name(os.path.basename(p), (w, h), info["tools"], ext, info["fixed_level"])}
    return J({"file": request.query.get("file"), "size": list(size), "image": is_image(p),
              "seconds": None if is_image(p) else _media_duration(p),
              "level": naming.level(*size), "targets": targets})


@routes.post("/api/upscale/upload")
async def api_upscale_upload(request):
    """อัปโหลด .mp4 จากเครื่องลง outputs/uploads/ (ไม่แปลงไฟล์ ไม่ตัดความยาว) เพื่ออัพสเกล"""
    ctx = request.app["ctx"]
    reader = await request.multipart()
    part = await reader.next()
    while part is not None and part.name != "file":
        part = await reader.next()
    if part is None or not part.filename:
        return J({"error": "ไม่พบไฟล์"}, 400)
    name = _clean_name(urllib.parse.unquote(part.filename))
    if os.path.splitext(name)[1].lower() not in (".mp4", ".mov", ".webm", ".mkv") + IMAGE_EXT:
        return J({"error": "รองรับวิดีโอ .mp4 .mov .webm .mkv หรือภาพ .png .jpg .webp"}, 400)
    d = os.path.join(ctx.output_dir, UPLOAD_SUB)
    os.makedirs(d, exist_ok=True)
    dst = naming.unique(os.path.join(d, name))
    tmp = os.path.join(d, "." + os.path.basename(dst) + ".part")
    try:
        with open(tmp, "wb") as fh:
            while chunk := await part.read_chunk(1 << 20):
                fh.write(chunk)
        os.replace(tmp, dst)
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)
    size = await asyncio.to_thread(naming.probe, dst)
    if not size:
        os.remove(dst)
        return J({"error": "ไฟล์นี้ไม่ใช่วิดีโอ/ภาพที่อ่านได้"}, 400)
    return J({"file": f"{UPLOAD_SUB}/{os.path.basename(dst)}", "size": list(size)})


@routes.get("/api/jobs/{jid}")
async def api_job(request):
    jm = request.app["ctx"].jobs
    jid = request.match_info["jid"]
    return J(jm.public(jid)) if jid in jm.jobs else J({"error": "not found"}, 404)


@routes.post("/api/jobs/{jid}/cancel")
async def api_job_cancel(request):
    request.app["ctx"].jobs.cancel(request.match_info["jid"])
    return J({"ok": True})


@routes.post("/api/jobs/{jid}/rerun")
async def api_job_rerun(request):
    b = await request.json() if request.can_read_body else {}
    jm = request.app["ctx"].jobs
    jid = request.match_info["jid"]
    if jid not in jm.jobs:
        return J({"error": "not found"}, 404)
    job = jm.rerun(jid, int(b.get("from_shot", 1)), bool(b.get("same_seed", True)))
    return J(jm.public(job["id"]))


@routes.post("/api/interrupt")
async def api_interrupt(request):
    ctx = request.app["ctx"]
    if ctx.jobs.current:
        ctx.jobs.cancel(ctx.jobs.current)
    try:
        await ctx.comfy.interrupt()
    except Exception as e:
        return J({"error": str(e)}, 502)
    return J({"ok": True})


@routes.post("/api/git-pull")
async def api_git_pull(request):
    ctx = request.app["ctx"]
    before = ctx.git.get("commit")

    def pull():
        r = subprocess.run(["git", "-C", ctx.repo_dir, "pull", "--ff-only"], capture_output=True, text=True, timeout=120)
        changed = subprocess.run(["git", "-C", ctx.repo_dir, "diff", "--name-only", f"{before}..HEAD"],
                                 capture_output=True, text=True).stdout.split() if before else []
        return r, changed

    r, changed = await asyncio.to_thread(pull)
    ctx.git = ctx._git_info()
    ctx.registry(force=True)
    ctx._studios = (0.0, None)
    if any(f.startswith("studio/") and f.endswith(".py") for f in changed):
        ctx.needs_restart = True
    out = (r.stdout + r.stderr).strip()
    return J({"ok": r.returncode == 0, "output": out[-1500:], "changed": changed, "git": ctx.git,
              "needs_restart": ctx.needs_restart}, 200 if r.returncode == 0 else 500)


@routes.post("/api/restart")
async def api_restart(request):
    ctx = request.app["ctx"]
    if ctx.jobs.current:
        return J({"error": "มีงานกำลังเรนเดอร์อยู่ รอให้เสร็จหรือยกเลิกก่อน"}, 409)

    async def later():
        await asyncio.sleep(0.5)
        os.execv(sys.executable, [sys.executable] + sys.argv)

    asyncio.create_task(later())
    return J({"ok": True})


@routes.post("/api/tunnel")
async def api_tunnel(request):
    if request.remote not in ("127.0.0.1", "::1") or request.headers.get("CF-Connecting-IP"):
        return J({"error": "forbidden"}, 403)
    request.app["ctx"].tunnel_url = (await request.json()).get("url")
    return J({"ok": True})


# ------------------------------------------------------------ translate + AI
async def _plain_translate(text: str) -> str:
    keep = {}

    def protect(m):
        key = f"ZXQ{len(keep)}QXZ"
        keep[key] = m.group(0)
        return key

    masked = re.sub(r"@[\w\-ก-๙]+|<(?:Picture|Video|Audio) \d+>|\[\d+s-\d+s\]|\|\|", protect, text)

    def run():
        try:   # ทางหลัก: deep-translator
            from deep_translator import GoogleTranslator
            return GoogleTranslator(source="auto", target="en").translate(masked)
        except Exception as e:
            first = e
        try:   # ทางสำรอง: endpoint สาธารณะของ Google Translate โดยตรง (กรณีไม่ได้ติดตั้ง deep-translator / ไลบรารีพัง)
            return _gtx_translate(masked)
        except Exception:
            raise first

    out = await asyncio.wait_for(asyncio.to_thread(run), 25)
    for k, v in keep.items():
        out = re.sub(r"\s*".join(re.escape(ch) for ch in k), v, out, flags=re.I)
    return re.sub(r"\s+", " ", out).strip()


def _gtx_translate(text: str, timeout: float = 15) -> str:
    import urllib.request
    q = urllib.parse.urlencode({"client": "gtx", "sl": "auto", "tl": "en", "dt": "t", "q": text})
    with urllib.request.urlopen(urllib.request.Request(
            "https://translate.googleapis.com/translate_a/single?" + q, headers={"User-Agent": "Mozilla/5.0"}),
            timeout=timeout) as r:
        data = json.loads(r.read().decode("utf-8"))
    return "".join(seg[0] for seg in data[0] if seg and seg[0])


def _preset_style(ctx, key):
    p = ctx.registry()["presets"].get(key) or {}
    return p.get("prompt_style", "Cinematic English prompt."), p.get("mode", "fl2va")


@routes.post("/api/translate")
async def api_translate(request):
    ctx = request.app["ctx"]
    b = await request.json()
    text = b.get("text", "")
    note = None
    if ctx.gemini.enabled:
        style, mode = _preset_style(ctx, b.get("preset"))
        try:
            out = await asyncio.to_thread(ctx.gemini.smart_prompt, text, style=style, mode=mode,
                                          characters=b.get("characters", []), seconds=b.get("seconds"))
            return J({"prompt": out, "engine": "gemini", "model": ctx.gemini.model})
        except Exception as e:
            note = f"Gemini ใช้ไม่ได้ ({_gemini_error(e)}) จึงแปลด้วย Google Translate แทน"
            ctx.slog.add(f"✨ แปลง Prompt: {note}", "warn")
    else:
        note = "ไม่มี GEMINI_API_KEY จึงแปลด้วย Google Translate (ใส่คีย์ใน Colab Secrets เพื่อให้เรียบเรียงตามโมเดล)"
    if not text.strip():
        return J({"error": "ยังไม่มีข้อความให้แปล"}, 400)
    try:
        return J({"prompt": await _plain_translate(text), "engine": "google-translate", "note": note})
    except Exception as e:
        why = ("เชื่อมต่อบริการแปลไม่ได้" if any(k in type(e).__name__ for k in ("Connection", "Proxy", "Timeout", "URLError"))
               or isinstance(e, asyncio.TimeoutError) else str(e)[:160])
        return J({"error": (note + " · " if note else "") + f"แปลไม่สำเร็จ ({type(e).__name__}: {why})"}, 502)


def _gemini_error(e: Exception) -> str:
    msg = str(e)
    if "API_KEY_INVALID" in msg or "API key not valid" in msg:
        return "GEMINI_API_KEY ไม่ถูกต้อง: ตรวจคีย์ใน Colab Secrets (สร้างใหม่ได้ที่ aistudio.google.com) แล้วรันขั้นที่ 5 ใหม่"
    if "RESOURCE_EXHAUSTED" in msg or " 429" in msg:
        return "Gemini ใช้เกินโควตาชั่วคราว รอสักครู่แล้วลองใหม่"
    if "NOT_FOUND" in msg and "model" in msg.lower():
        return "ไม่พบรุ่น Gemini ที่ตั้งไว้และรุ่นสำรอง เปลี่ยน GEMINI_MODEL ในขั้นที่ 5 เป็นรุ่น Flash ที่ใช้ได้"
    if "timed out" in msg.lower() or "Timeout" in type(e).__name__:
        return "Gemini ไม่ตอบภายใน 60 วินาที ลองใหม่อีกครั้ง"
    return f"Gemini ตอบผิดพลาด: {type(e).__name__}: {msg[:400]}"


async def _ai(request, fn):
    ctx = request.app["ctx"]
    if not ctx.gemini.enabled:
        return J({"error": ctx.gemini.status()["hint"]}, 400)
    try:
        return J(await fn(ctx, await request.json()))
    except (GeminiUnavailable, FileNotFoundError) as e:
        return J({"error": str(e)}, 400)
    except Exception as e:
        return J({"error": _gemini_error(e)}, 502)


@routes.post("/api/autoflow/check")
async def api_autoflow_check(request):
    """กดที่ไฟ AutoFlow: ตรวจ Broker ใหม่ทันที ถ้ามีแค่ Webhook ส่งข้อความทดสอบ 1 ครั้ง (ผู้ใช้กดเอง)"""
    ctx = request.app["ctx"]
    cfg = __import__("autoflow").config()
    if cfg["webhook"] and not cfg["broker"]:
        await asyncio.to_thread(notify.send_sync, "ping", "🔔 RMB Studio ทดสอบ AutoFlow", "ทดสอบการเชื่อมต่อจาก RMB Video Studio")
    if cfg["broker"]:
        await asyncio.to_thread(ctx.autoflow.check)
    return J(ctx.autoflow.brief())


@routes.post("/api/ai/split")
async def api_ai_split(request):
    async def fn(ctx, b):
        style, mode = _preset_style(ctx, b.get("preset"))
        durations = ctx.registry().get("video", {}).get("durations", [3, 4, 5, 8, 10])
        lock = None
        if b.get("lock_image"):        # 🎬 แตกเป็น Storyboard จากภาพหลัก: ล็อกตัวละคร + สไตล์ทุกช็อต
            p = _safe(ctx.input_dir, str(b["lock_image"]))
            if not p or not os.path.isfile(p):
                raise FileNotFoundError("ไม่พบภาพหลักใน refmods/")
            data = await asyncio.to_thread(lambda: open(p, "rb").read())
            lock = await asyncio.to_thread(ctx.gemini.lock_reference, data)
        shots = await asyncio.to_thread(ctx.gemini.split_script, b.get("script", ""), style=style, mode=mode,
                                        characters=b.get("characters", []), shots=b.get("shots"), durations=durations,
                                        lock=lock)
        return {"shots": shots, "lock": lock}
    return await _ai(request, fn)


@routes.post("/api/ai/fix-shot")
async def api_ai_fix_shot(request):
    """🪄 AI Fix Shot {prompt, instruction, preset, seconds} → {prompt}"""
    async def fn(ctx, b):
        prompt, ins = str(b.get("prompt") or "").strip(), str(b.get("instruction") or "").strip()
        if not prompt or not ins:
            raise ValueError("ต้องมีทั้ง Prompt เดิมและคำสั่งแก้")
        style, mode = _preset_style(ctx, b.get("preset"))
        out = await asyncio.to_thread(ctx.gemini.fix_prompt, prompt, ins[:600], style=style, mode=mode,
                                      seconds=b.get("seconds"))
        return {"prompt": out, "model": ctx.gemini.model}
    return await _ai(request, fn)


@routes.post("/api/ai/image-prompt")
async def api_ai_image(request):
    async def fn(ctx, b):
        p = _safe(ctx.input_dir, b.get("image", ""))
        if not p:
            raise FileNotFoundError("ไม่พบภาพใน refmods/")
        style, mode = _preset_style(ctx, b.get("preset"))

        def read():
            with open(p, "rb") as fh:
                return fh.read()

        data = await asyncio.to_thread(read)
        return await asyncio.to_thread(ctx.gemini.image_prompt, data, style=style, mode=mode,
                                       name=b.get("name") or os.path.splitext(os.path.basename(p))[0])
    return await _ai(request, fn)


@routes.post("/api/ai/video-style")
async def api_ai_video_style(request):
    """🎥 V2I: ให้ Gemini อ่านคีย์เฟรม (ภาพใน refmods/) แล้วสรุปสไตล์ + prompt ตั้งต้น"""
    async def fn(ctx, b):
        paths = [_safe(ctx.input_dir, str(x)) for x in (b.get("images") or [])[:6]]
        paths = [p for p in paths if p and os.path.isfile(p)]
        if not paths:
            raise FileNotFoundError("ยังไม่มีคีย์เฟรม: กด 🖼 ดึงคีย์เฟรม ก่อน")
        style, mode = _preset_style(ctx, b.get("preset"))
        frames = await asyncio.to_thread(lambda: [open(p, "rb").read() for p in paths])
        return await asyncio.to_thread(ctx.gemini.video_style, frames, style=style, mode=mode)
    return await _ai(request, fn)


@routes.post("/api/ai/describe-character")
async def api_ai_describe(request):
    async def fn(ctx, b):
        p = _safe(ctx.input_dir, b.get("image", ""))
        if not p:
            raise FileNotFoundError("ไม่พบภาพใน refmods/")
        data = await asyncio.to_thread(lambda: open(p, "rb").read())
        desc = await asyncio.to_thread(ctx.gemini.describe_character, data,
                                       name=b.get("name") or os.path.splitext(os.path.basename(p))[0])
        return {"desc": desc}
    return await _ai(request, fn)


@routes.post("/api/ai/diagnose")
async def api_ai_diagnose(request):
    async def fn(ctx, b):
        lines = [l[2] for l in ctx.log.since(0)][-200:]
        job = ctx.jobs.jobs.get(b.get("job_id") or "") or {}
        if job.get("log"):
            lines += ["--- studio job log ---"] + job["log"][-20:]
        err_idx = max((i for i, l in enumerate(lines) if LogTail.level(l) == "error"), default=len(lines) - 1)
        window = lines[max(0, err_idx - 40): err_idx + 10]
        context = f"preset={job.get('preset_label')}, error={job.get('error')}" if job else ""
        return {"answer": await asyncio.to_thread(ctx.gemini.diagnose, window, context), "lines_sent": len(window)}
    return await _ai(request, fn)


# ------------------------------------------------------------ live WebSocket
@routes.get("/ws/live")
async def ws_live(request):
    ctx = request.app["ctx"]
    ws = web.WebSocketResponse(heartbeat=25)
    await ws.prepare(request)
    seq = max(0, ctx.log.seq - 300)
    sseq = max(0, ctx.slog.seq - 300)
    watch = {"job": None}

    async def reader():
        async for msg in ws:
            if msg.type == WSMsgType.TEXT:
                try:
                    watch["job"] = json.loads(msg.data).get("job")
                except Exception:
                    pass

    rt = asyncio.create_task(reader())
    try:
        while not ws.closed:
            payload = {"type": "tick", "status": system_status(ctx)}
            new = ctx.log.since(seq, limit=300)
            if new:
                seq = new[-1][0]
                payload["log"] = new
            snew = ctx.slog.since(sseq, limit=300)
            if snew:
                sseq = snew[-1][0]
                payload["slog"] = snew
            jid = watch["job"] or ctx.jobs.current
            if jid and jid in ctx.jobs.jobs:
                payload["job"] = ctx.jobs.public(jid)
            await ws.send_str(json.dumps(payload, ensure_ascii=False))
            await asyncio.sleep(1)
    except (ConnectionResetError, RuntimeError):
        pass
    finally:
        rt.cancel()
    return ws


# ------------------------------------------------------------ ComfyUI proxy (/comfy/...)
HOP = {"connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailers",
       "transfer-encoding", "upgrade", "host", "content-length"}


@routes.route("*", "/comfy")
async def comfy_root(request):
    raise web.HTTPFound("/comfy/")


@routes.route("*", "/comfy/{tail:.*}")
async def comfy_proxy(request):
    ctx = request.app["ctx"]
    tail = request.match_info["tail"]
    target = ctx.args.comfy_url.rstrip("/") + "/" + tail + (("?" + request.query_string) if request.query_string else "")
    session: ClientSession = request.app["proxy_session"]
    if request.headers.get("Upgrade", "").lower() == "websocket":
        ws_client = web.WebSocketResponse(heartbeat=25)
        await ws_client.prepare(request)
        async with session.ws_connect(target.replace("http", "ws", 1), heartbeat=25,
                                      origin=ctx.args.comfy_url.rstrip("/")) as ws_up:
            async def up():
                async for m in ws_client:
                    if m.type == WSMsgType.TEXT:
                        await ws_up.send_str(m.data)
                    elif m.type == WSMsgType.BINARY:
                        await ws_up.send_bytes(m.data)

            async def down():
                async for m in ws_up:
                    if m.type == WSMsgType.TEXT:
                        await ws_client.send_str(m.data)
                    elif m.type == WSMsgType.BINARY:
                        await ws_client.send_bytes(m.data)

            done, pending = await asyncio.wait([asyncio.create_task(up()), asyncio.create_task(down())],
                                               return_when=asyncio.FIRST_COMPLETED)
            for t in pending:
                t.cancel()
        return ws_client
    headers = {k: v for k, v in request.headers.items() if k.lower() not in HOP}
    if "Origin" in headers:          # ComfyUI ปฏิเสธ request ที่ Origin ไม่ตรงกับ Host (กัน CSRF) จึงแปลงเป็นของ ComfyUI
        headers["Origin"] = ctx.args.comfy_url.rstrip("/")
    headers.pop("Referer", None)
    data = await request.read() if request.can_read_body else None
    try:
        upstream = await session.request(request.method, target, headers=headers, data=data, allow_redirects=False)
    except (ClientConnectorError, asyncio.TimeoutError):
        return J({"error": "ComfyUI ยังไม่พร้อม (กำลังเปิด หรือหยุดทำงาน)"}, 502)
    async with upstream as r:
        resp = web.StreamResponse(status=r.status, headers={k: v for k, v in r.headers.items() if k.lower() not in HOP})
        if "Location" in resp.headers and resp.headers["Location"].startswith("/"):
            resp.headers["Location"] = "/comfy" + resp.headers["Location"]
        await resp.prepare(request)
        async for chunk in r.content.iter_chunked(64 * 1024):
            await resp.write(chunk)
        await resp.write_eof()
        return resp


# ======================================================================= app
async def _music_migrate(ctx: Ctx) -> dict:
    """🎵 ย้ายเพลงเดิม (WORK_DIR/audio/ ของ music-colab รุ่นก่อน) เข้า refmods/from_music/ แบบคัดลอก ไม่ลบต้นฉบับ"""
    try:
        r = await asyncio.to_thread(music_bridge.migrate_legacy_audio, ctx.work_dir, ctx.input_dir)
    except Exception as e:  # noqa: BLE001 ห้ามทำให้ Studio เริ่มไม่ได้
        ctx.slog.add(f"🎵 ย้ายเพลงจาก audio/ ไม่สำเร็จ: {e}", "warn")
        return {"error": str(e)}
    if r["copied"]:
        ctx.slog.add(f"🎵 คัดลอกเพลงเดิม {len(r['copied'])} ไฟล์จาก audio/ → refmods/{music_bridge.MUSIC_SUBDIR}/ "
                     f"(ไฟล์ต้นฉบับยังอยู่)" + (f" · ชื่อชนจึงเติม _from_audio: {', '.join(r['renamed'])}" if r["renamed"] else ""))
    for err in r["errors"][:5]:
        ctx.slog.add(f"🎵 คัดลอกเพลงไม่สำเร็จ {err}", "warn")
    return r


@routes.post("/api/music/migrate")
async def api_music_migrate(request):
    """สั่งคัดลอกเพลงจาก WORK_DIR/audio/ → refmods/from_music/ อีกครั้ง (ไม่ลบต้นฉบับ ไฟล์ที่เคยคัดลอกแล้วข้าม)"""
    ctx = request.app["ctx"]
    r = await _music_migrate(ctx)
    return J({**r, "media": await asyncio.to_thread(ctx.ref_media)}, 500 if r.get("error") else 200)


# ----------------------------------------------------------------------- ▶ Automate Flow (One-Click Pipeline)
def _pipelines(app) -> pipeline_runner.PipelineManager:
    """สร้างครั้งแรกที่ใช้ (ไม่เปิด = ไม่มีอะไรรันเพิ่ม) · manifest อยู่ใน RMB_AUTOFLOW_ROOT/_System/pipelines/"""
    ctx = app["ctx"]
    mgr = getattr(ctx, "pipelines", None)
    if mgr is None:
        presets, ups = pm.registry_keys(ctx.registry() or {})
        store = pm.ManifestStore(drive_paths.autoflow_root(),   # P7: RMB_Studio / RMB_AutoFlow
                                 presets=presets or None, upscalers=ups or None)
        base = os.environ.get("RMB_PIPELINE_API") or f"http://127.0.0.1:{getattr(ctx.args, 'port', 7860)}"
        hook = getattr(ctx, "pipeline_on_event", None)
        if hook is None:   # webhook n8n / LINE OA: เฉพาะ cross_colab + enabled, non-blocking, ล้มก็ไม่หยุด pipeline
            ctx.pipeline_webhook = pipeline_webhook.PipelineWebhook(log_fn=lambda t: ctx.slog.add(t, "warn"))
            hook = ctx.pipeline_webhook.on_event

        def on_event(kind, data, m):
            ctx.slog.add(f"▶ Pipeline {data['pipeline_id']}: {kind} · {data.get('step', '')} · {data['status']}",
                         "error" if kind == "error" else "info")
            return hook(kind, data, m) if hook else None
        runner = pipeline_runner.PipelineRunner(store, pipeline_runner.StudioAPI(base), input_dir=ctx.input_dir,
                                                output_dir=ctx.output_dir, on_event=on_event)
        mgr = ctx.pipelines = pipeline_runner.PipelineManager(runner)
    return mgr


def _pipe_summary(mgr, m: dict) -> dict:
    return {"pipeline_id": m["pipeline_id"], "title": m["title"], "mode": m["mode"], "status": m["status"],
            "auto_approve": m["options"]["auto_approve"], "updated_at": m["updated_at"], "progress": pm.progress(m),
            "running": mgr.running(m["pipeline_id"])}


async def _pipe_load(mgr, pid: str):
    """(manifest, None) หรือ (None, response error)"""
    try:
        return await asyncio.to_thread(mgr.runner.store.load, pid), None
    except FileNotFoundError:
        return None, J({"error": f"ไม่พบ pipeline {pid}"}, 404)
    except pm.ManifestError as e:
        return None, J({"error": str(e), "errors": e.errors}, 400)


@routes.get("/api/pipeline")
async def api_pipeline_list(request):
    mgr = _pipelines(request.app)
    out = []
    for pid in await asyncio.to_thread(mgr.runner.store.list):
        try:
            out.append(_pipe_summary(mgr, await asyncio.to_thread(mgr.runner.store.load, pid)))
        except (OSError, pm.ManifestError) as e:
            out.append({"pipeline_id": pid, "status": "invalid", "error": str(e)[:300], "running": False})
    return J({"root": mgr.runner.store.root, "pipelines": out})


@routes.get("/api/overview")
async def api_overview(request):
    """v3 Command Center (อ่านอย่างเดียว): โปรเจกต์ AutoFlow จาก Drive (stage จริง → ขั้น 1–5) + Automate Flow
    พร้อมกล่องรออนุมัติ + สรุปคิวงาน · ไม่เขียนไฟล์ ไม่เรียก Broker"""
    ctx = request.app["ctx"]
    mgr = _pipelines(request.app)
    pipes = []
    for pid in await asyncio.to_thread(mgr.runner.store.list):
        try:
            m = await asyncio.to_thread(mgr.runner.store.load, pid)
        except (OSError, pm.ManifestError) as e:
            pipes.append({"pipeline_id": pid, "status": "invalid", "error": str(e)[:300], "running": False, "inbox": []})
            continue
        running = mgr.running(pid)
        pipes.append({**_pipe_summary(mgr, m), "inbox": [] if running else overview.pipeline_inbox(m),
                      "final_path": (m.get("checkpoints") or {}).get("final_path")})
    af = ctx.af_worker
    st = af.status() if af else {"enabled": False, "state": "off", "configured": False}
    projects = await asyncio.to_thread(overview.autoflow_projects, getattr(af, "root", None)) if af else []
    jobs = ctx.jobs.list() if ctx.jobs else []
    jsum = {"running": sum(j.get("status") == "running" for j in jobs), "queued": sum(j.get("status") == "queued" for j in jobs),
            "failed": sum(j.get("status") == "error" for j in jobs), "recent": jobs[:8]}
    return J({"at": time.time(), "pipelines": pipes, "jobs": jsum,
              "autoflow": {"enabled": st.get("enabled"), "state": st.get("state"), "configured": st.get("configured"),
                           "current": st.get("current"), "projects": projects}})


@routes.post("/api/pipeline")
async def api_pipeline_create(request):
    """สร้าง job_manifest.json ใหม่จาก body (manifest) · ?run=1 = เริ่มรันทันที"""
    mgr = _pipelines(request.app)
    try:
        body = await request.json()
    except ValueError:
        return J({"error": "ข้อมูลไม่ถูกต้อง (ต้องเป็น JSON)"}, 400)
    try:
        m = await asyncio.to_thread(mgr.runner.store.create, body)
    except pm.ManifestError as e:
        return J({"error": str(e), "errors": e.errors}, 400)
    except FileExistsError as e:
        return J({"error": str(e)}, 409)
    started = request.query.get("run") == "1" and mgr.start(m["pipeline_id"])
    return J({"ok": True, "manifest": m, "running": bool(started)})


@routes.get("/api/pipeline/{pid}")
async def api_pipeline_get(request):
    mgr = _pipelines(request.app)
    pid = request.match_info["pid"]
    if not pm.valid_pipeline_id(pid):
        return J({"error": "pipeline_id ไม่ถูกต้อง"}, 400)
    m, err = await _pipe_load(mgr, pid)
    if err:
        return err
    return J({"manifest": m, "running": mgr.running(pid), "current_job": mgr.runner.current_job.get(pid),
              "progress": pm.progress(m)})


@routes.post("/api/pipeline/{pid}/run")
async def api_pipeline_run(request):
    """▶ Run (หรือทำต่อจาก checkpoint) · body ไม่บังคับ {"end_to_end": bool}
    false = Render Drafts (หยุดรอตรวจหลังตัวร่างครบ) · true = Run End-to-End (อนุมัติเอง → อัปสเกล → รวม MP4)
    ไม่ส่ง = ตาม options.auto_approve เดิม"""
    mgr = _pipelines(request.app)
    pid = request.match_info["pid"]
    if not pm.valid_pipeline_id(pid):
        return J({"error": "pipeline_id ไม่ถูกต้อง"}, 400)
    try:
        b = await request.json() if request.can_read_body else {}
    except ValueError:
        b = {}
    b = b if isinstance(b, dict) else {}
    if "end_to_end" in b and not isinstance(b["end_to_end"], bool):
        return J({"error": "end_to_end ต้องเป็น true/false"}, 400)
    m, err = await _pipe_load(mgr, pid)
    if err:
        return err
    if mgr.running(pid):
        return J({"error": "pipeline นี้กำลังรันอยู่", "running": True}, 409)
    if "end_to_end" in b and m["options"]["auto_approve"] != b["end_to_end"]:
        try:
            await asyncio.to_thread(mgr.runner.store.update, pid,
                                    lambda mm: mm["options"].__setitem__("auto_approve", b["end_to_end"]))
        except pm.ManifestError as e:
            return J({"error": str(e), "errors": e.errors}, 400)
    if not mgr.start(pid):
        return J({"error": "pipeline นี้กำลังรันอยู่", "running": True}, 409)
    return J({"ok": True, "running": True, "pipeline_id": pid}, 202)


async def _pipe_review(request, approve: bool):
    mgr = _pipelines(request.app)
    pid = request.match_info["pid"]
    if not pm.valid_pipeline_id(pid):
        return J({"error": "pipeline_id ไม่ถูกต้อง"}, 400)
    try:
        b = await request.json() if request.can_read_body else {}
    except ValueError:
        b = {}
    b = b if isinstance(b, dict) else {}
    if mgr.running(pid):
        return J({"error": "pipeline กำลังรันอยู่ รอให้หยุดที่ขั้นรออนุมัติก่อน"}, 409)
    want = b.get("shots")

    def fn(m):
        ids = pm.shots_in(m, "draft_done") if want is None and approve else [str(x) for x in (want or [])]
        if not ids:
            raise pm.TransitionError("ไม่มีช็อตให้" + ("อนุมัติ" if approve else "ส่งกลับไปเรนเดอร์ใหม่"))
        for sid in ids:
            pm.set_shot_state(m, sid, "approved" if approve else "pending")
        return ids
    try:
        m, ids = await asyncio.to_thread(mgr.runner.store.update, pid, fn)
    except FileNotFoundError:
        return J({"error": f"ไม่พบ pipeline {pid}"}, 404)
    except (pm.TransitionError, pm.ManifestError) as e:
        return J({"error": str(e)}, 400)
    started = bool(b.get("continue", True)) and mgr.start(pid)
    return J({"ok": True, "shots": ids, "running": started, "progress": pm.progress(m)})


@routes.post("/api/pipeline/{pid}/approve")
async def api_pipeline_approve(request):
    """✅ อนุมัติตัวร่าง {"shots": [...] (ไม่ส่ง = ทุกช็อตที่ draft_done), "continue": true = รันต่อทันที}"""
    return await _pipe_review(request, True)


@routes.post("/api/pipeline/{pid}/reject")
async def api_pipeline_reject(request):
    """🔄 ส่งช็อตกลับไปเรนเดอร์ตัวร่างใหม่ {"shots": [...], "continue": true}"""
    return await _pipe_review(request, False)


@routes.post("/api/pipeline/{pid}/upscale")
async def api_pipeline_upscale(request):
    """⬆ ด่านอัปสเกลแบบเลือกเอง {"shots"?: [...]} อนุมัติช็อตที่ส่งมา (ที่ยังเป็น draft_done) แล้วอัปสเกลเฉพาะช็อต approved
    ไม่ส่ง shots = อัปสเกลทุกช็อตที่อนุมัติแล้ว · ช็อตที่เหลือยังรอตรวจต่อ · ครบทุกช็อต → รวม MP4 → done"""
    mgr = _pipelines(request.app)
    pid = request.match_info["pid"]
    if not pm.valid_pipeline_id(pid):
        return J({"error": "pipeline_id ไม่ถูกต้อง"}, 400)
    try:
        b = await request.json() if request.can_read_body else {}
    except ValueError:
        b = {}
    b = b if isinstance(b, dict) else {}
    want = b.get("shots")
    if want is not None and (not isinstance(want, list) or len(want) > 500):
        return J({"error": "shots ต้องเป็นรายการ shot_id"}, 400)
    if mgr.running(pid):
        return J({"error": "pipeline กำลังรันอยู่ รอให้หยุดที่ขั้นรออนุมัติก่อน"}, 409)

    def fn(m):
        cs = m["checkpoints"]["shots"]
        for sid in [str(x) for x in (want or [])]:
            if sid not in cs:
                raise pm.TransitionError(f"ไม่พบช็อต {sid}")
            if cs[sid]["state"] == "draft_done":
                pm.set_shot_state(m, sid, "approved")
            elif cs[sid]["state"] != "approved":
                raise pm.TransitionError(f"{sid}: สถานะ {cs[sid]['state']} อัปสเกลไม่ได้ (ต้องมีตัวร่างที่ผ่านแล้ว)")
        ids = pm.shots_in(m, "approved")
        if not ids:
            raise pm.TransitionError("ยังไม่มีช็อตที่อนุมัติให้อัปสเกล")
        return ids
    try:
        m, ids = await asyncio.to_thread(mgr.runner.store.update, pid, fn)
    except FileNotFoundError:
        return J({"error": f"ไม่พบ pipeline {pid}"}, 404)
    except (pm.TransitionError, pm.ManifestError) as e:
        return J({"error": str(e)}, 400)
    started = mgr.start(pid, upscale_only=True)
    return J({"ok": True, "shots": ids, "running": started, "progress": pm.progress(m)}, 202)


@routes.post("/api/pipeline/{pid}/options")
async def api_pipeline_options(request):
    """สลับโหมด / auto_approve ของ pipeline ที่ไม่ได้รันอยู่ {"mode"?: "local_auto"|"cross_colab", "auto_approve"?: bool}"""
    mgr = _pipelines(request.app)
    pid = request.match_info["pid"]
    if not pm.valid_pipeline_id(pid):
        return J({"error": "pipeline_id ไม่ถูกต้อง"}, 400)
    try:
        b = await request.json()
    except ValueError:
        b = None
    if not isinstance(b, dict) or not ({"mode", "auto_approve"} & set(b)):
        return J({"error": "ส่ง mode และ/หรือ auto_approve"}, 400)
    if mgr.running(pid):
        return J({"error": "pipeline กำลังรันอยู่ เปลี่ยนค่าไม่ได้ (กด ⏹ หยุดก่อน)"}, 409)

    def fn(m):
        if "mode" in b:
            m["mode"] = b["mode"]
        if "auto_approve" in b:
            m["options"]["auto_approve"] = b["auto_approve"]
    try:
        m, _ = await asyncio.to_thread(mgr.runner.store.update, pid, fn)
    except FileNotFoundError:
        return J({"error": f"ไม่พบ pipeline {pid}"}, 404)
    except pm.ManifestError as e:
        return J({"error": str(e), "errors": e.errors}, 400)
    return J({"ok": True, "manifest": m})


@routes.post("/api/pipeline/{pid}/cancel")
async def api_pipeline_cancel(request):
    mgr = _pipelines(request.app)
    pid = request.match_info["pid"]
    return J({"ok": True, "cancelling": mgr.cancel(pid)})


async def on_startup(app):
    ctx: Ctx = app["ctx"]
    ctx.monitor.start()
    ctx.cu.start()
    app["gemini_health"] = asyncio.create_task(_gemini_health_loop(ctx))
    app["janitor"] = asyncio.create_task(_janitor_loop(ctx))
    app["autoflow"] = asyncio.create_task(_autoflow_loop(ctx))
    app["clone"] = asyncio.create_task(_clone_loop(ctx))      # 🧬 Clone Mode: ส่งชิ้นที่รอ Chain Last Frame
    await ctx.comfy.start()
    ctx.jobs = JobManager(ctx)
    ctx.gpu_lock = asyncio.Lock()
    app["worker"] = asyncio.create_task(ctx.jobs.worker())
    app["cpu_worker"] = asyncio.create_task(ctx.jobs.cpu_worker())
    if ctx.cpp3d.available:
        app["cpp3d_probe"] = asyncio.create_task(asyncio.to_thread(ctx.cpp3d.status))   # หาคอมไพเลอร์ล่วงหน้า
    # AutoFlow Background Worker (เฟส 4) แยกชื่อจาก ctx.autoflow ซึ่งเป็นไฟสถานะ Broker/Webhook ของ v2.7
    ctx.af_worker = AutoflowWorker(ctx)
    if ctx.af_worker.enabled:                # RMB_AUTOFLOW=1 เปิดตั้งแต่เริ่ม (ค่าเริ่มต้นปิด: โหมด Manual เหมือนเดิม)
        ctx.af_worker.start()
    app["proxy_session"] = ClientSession(timeout=ClientTimeout(total=None, sock_connect=10), auto_decompress=False)
    ctx.slog.add(f"RMB Video Studio v{UI_VERSION} เริ่มทำงาน · ComfyUI {ctx.args.comfy_url}")
    if os.environ.get("RMB_MUSIC_MIGRATE", "1") != "0":   # คัดลอกเพลงเดิมจาก audio/ → refmods/from_music/ (ไม่ลบต้นฉบับ)
        app["music_migrate"] = asyncio.create_task(_music_migrate(ctx))


def janitor_once(ctx, max_age_s: float = 6 * 3600) -> dict:
    """ล้างไฟล์ชั่วคราวที่ค้าง กันดิสก์ Colab เต็ม: ComfyUI/temp (พรีวิว), ไฟล์ต่อคลิป, ไฟล์ .part ที่เขียนไม่จบ
    (ไม่แตะ outputs/refmods ที่เป็นผลงานจริง)"""
    import tempfile
    now, removed, freed = time.time(), 0, 0
    targets = [(os.path.join(os.path.dirname(os.path.abspath(ctx.local_models_dir)), "temp"), None),
               (os.path.join(tempfile.gettempdir(), "rmb_concat"), None),
               (os.path.join(ctx.output_dir, TTS_DIR), ".part"), (os.path.join(ctx.input_dir, TTS_DIR), ".part"),
               (os.path.join(ctx.output_dir, UPLOAD_SUB), ".part")]
    busy = bool(getattr(getattr(ctx, "jobs", None), "current", None))
    for d, only in targets:
        if not d or not os.path.isdir(d):
            continue
        for root, _, files in os.walk(d):
            for f in files:
                if only and not f.endswith(only):
                    continue
                p = os.path.join(root, f)
                try:
                    st = os.stat(p)
                    if now - st.st_mtime < (max_age_s if not only else 3600) or (busy and "rmb_concat" in p):
                        continue
                    os.remove(p)
                    removed, freed = removed + 1, freed + st.st_size
                except OSError:
                    pass
    return {"removed": removed, "freed_mb": round(freed / 1024**2, 1)}


async def _janitor_loop(ctx):
    while True:
        await asyncio.sleep(1800)
        try:
            await asyncio.to_thread(janitor_once, ctx)
        except Exception:
            pass


async def _gemini_health_loop(ctx):
    """ตรวจคีย์ Gemini ตอนเปิด Studio แล้วทุก 10 นาที (ยังไม่เขียว = ตรวจซ้ำทุก 60 วิ) error ใด ๆ ห้ามทำให้ loop ตาย
    ไม่อย่างนั้นไฟ Gemini บนแถบด้านบนจะค้างสีส้ม "กำลังตรวจ" ตลอด"""
    while True:
        gem_ok = True
        if ctx.gemini.enabled:
            try:
                gem_ok = (await asyncio.to_thread(ctx.gemini.health, 0)).get("state") == "ok"
            except Exception as e:
                gem_ok = False
                ctx.gemini._mark("bad", f"ตรวจ Gemini ไม่สำเร็จ: {type(e).__name__}: {str(e)[:100]}")
        if ctx.eleven.enabled:
            try:
                await asyncio.to_thread(ctx.eleven.status, True)
            except Exception:
                pass
        await asyncio.sleep(600 if gem_ok else 60)


async def _autoflow_loop(ctx):
    """ตรวจ Broker ทุก 5 นาที (หรือทันทีเมื่อค่าตั้งเปลี่ยน) ไม่ได้ตั้งค่า = ไม่ยิงอะไรเลย"""
    while True:
        if ctx.autoflow.due():
            try:
                await asyncio.to_thread(ctx.autoflow.check)
            except Exception as e:   # ห้ามให้ loop ตาย
                ctx.autoflow.result = {"state": "bad", "text": f"ตรวจ AutoFlow ไม่สำเร็จ: {type(e).__name__}"}
        await asyncio.sleep(15)


async def on_cleanup(app):
    app["gemini_health"].cancel()
    app["autoflow"].cancel()
    if app.get("clone"):
        app["clone"].cancel()
    app["janitor"].cancel()
    app["ctx"].cu.stop()
    app["worker"].cancel()
    if app["ctx"].af_worker:
        await app["ctx"].af_worker.stop()
    if getattr(app["ctx"], "pipelines", None):
        await app["ctx"].pipelines.close()
    if getattr(app["ctx"], "pipeline_webhook", None):
        await app["ctx"].pipeline_webhook.close()
    await app["proxy_session"].close()
    await app["ctx"].comfy.close()


QUIET_GET = ("/api/system-status", "/api/logs", "/api/jobs", "/api/dashboard", "/api/cu", "/api/outputs/",
             "/api/upscale/probe", "/api/refmods", "/api/chips")


@web.middleware
async def api_log_mw(request, handler):
    """บันทึกการเรียก Backend API ลง 📜 Live Log (คำสั่งที่เปลี่ยนข้อมูล, คำขอที่ผิดพลาด, คำขอที่ช้า)"""
    path = request.path
    if not path.startswith("/api/"):
        return await handler(request)
    ctx, t0 = request.app["ctx"], time.monotonic()
    try:
        resp = await handler(request)
    except web.HTTPException as e:
        ctx.slog.add(f"{request.method} {path} → {e.status}", "warn" if e.status < 500 else "error")
        raise
    except Exception as e:  # noqa: BLE001
        ctx.slog.add(f"{request.method} {path} → 500 {type(e).__name__}: {e}", "error")
        raise
    ms = (time.monotonic() - t0) * 1000
    st = getattr(resp, "status", 200)
    if path in ("/api/chips/use", "/api/chips/sync", "/api/activity") and st < 400:
        return resp
    if st >= 400 or request.method != "GET" or (ms > 3000 and not path.startswith(QUIET_GET)):
        ctx.slog.add(f"{request.method} {path} → {st} · {ms:.0f} ms",
                     "error" if st >= 500 else "warn" if st >= 400 else "info")
    return resp


def make_app(args) -> web.Application:
    app = web.Application(client_max_size=200 * 1024**2, middlewares=[api_log_mw])
    app["ctx"] = Ctx(args)
    app.add_routes(routes)
    app.router.add_static("/static/", STATIC)
    app.on_startup.append(on_startup)
    app.on_cleanup.append(on_cleanup)
    return app


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--work-dir", default=os.environ.get("RMB_WORK_DIR", DEFAULT_WORK_DIR))
    ap.add_argument("--repo-dir", default=os.path.dirname(HERE))
    ap.add_argument("--comfy-url", default="http://127.0.0.1:8188")
    ap.add_argument("--input-dir", default=None, help="input ของ ComfyUI (ค่าเริ่มต้น WORK_DIR/refmods)")
    ap.add_argument("--output-dir", default=None, help="output ของ ComfyUI (ค่าเริ่มต้น WORK_DIR/outputs)")
    ap.add_argument("--local-models-dir", default="/content/ComfyUI/models")
    ap.add_argument("--comfy-log", default="/content/comfyui.log")
    ap.add_argument("--cpp3d-dir", default=os.environ.get("RMB_CPP3D_DIR", "/content/cpp-3d-styles"),
                    help="sparse clone ของ petergpt/cpp-3d-styles (ขั้นที่ 2 ของ notebook)")
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=7860)
    args = ap.parse_args(argv)
    args.input_dir = args.input_dir or os.path.join(args.work_dir, "refmods")
    args.output_dir = args.output_dir or os.path.join(args.work_dir, "outputs")
    for d in ("models", "refmods", "workflows", "outputs"):
        os.makedirs(os.path.join(args.work_dir, d), exist_ok=True)
    os.makedirs(args.input_dir, exist_ok=True)
    os.makedirs(args.output_dir, exist_ok=True)
    print(f"RMB Video Studio: http://{args.host}:{args.port}  (ComfyUI {args.comfy_url}, WORK_DIR {args.work_dir})",
          flush=True)
    web.run_app(make_app(args), host=args.host, port=args.port, print=None, access_log=None)


if __name__ == "__main__":
    main()
