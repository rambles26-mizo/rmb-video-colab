"""Automate Flow (One-Click Pipeline) · ไฟล์กลาง job_manifest.json (PR A)

ที่อยู่ไฟล์: /RMB_AutoFlow/_System/pipelines/<pipeline_id>/job_manifest.json (Google Drive = ศูนย์กลาง, NAS ไม่เก็บไฟล์)

โมดูลนี้ทำแค่ 3 อย่าง (ไม่มี GPU / HTTP / ComfyUI · ไม่แตะ autoflow_broker / autoflow_worker / jobs / โหมด Manual):
1. สร้าง + เติมค่าเริ่มต้น + ตรวจ schema (`new_manifest`, `normalize`, `validate`)
2. โหลด / บันทึกแบบ atomic (.tmp → fsync → os.replace) ใต้ไฟล์ล็อกข้ามโปรเซส (`ManifestStore`)
3. Checkpoint I/O: สถานะรายช็อต (pending → draft_running → draft_done → approved → upscaling → upscaled, failed),
   assets_ready, concat_done, final_path และการกู้งานหลัง Colab ล่ม (`recover_interrupted`) เพื่อ Resume

mode
  local_auto   จบใน rmb-video-colab ไม่ยิง webhook
  cross_colab  ตรวจไฟล์ใน refmods/ (from_image / from_music จาก Colab อื่น) + ยิง webhook เข้า n8n / LINE OA (PR D)

ใช้แค่ stdlib (ไม่เพิ่ม dependency ใน requirements.txt)
"""
from __future__ import annotations

import copy
import json
import os
import re
import threading
import time
from datetime import datetime, timezone

SCHEMA_VERSION = "1.0"
FILENAME = "job_manifest.json"
PIPELINES_SUB = os.path.join("_System", "pipelines")
DEFAULT_AUTOFLOW_ROOT = "/content/drive/MyDrive/RMB_AutoFlow"
MAX_BYTES = 2 * 1024 * 1024
MAX_SHOTS = 60                      # เท่ากับเพดานของ /api/story/concat

MODES = ("local_auto", "cross_colab")
STATUSES = ("queued", "importing", "drafting", "awaiting_approval", "upscaling", "concatenating",
            "done", "failed", "cancelled")
SHOT_STATES = ("pending", "draft_running", "draft_done", "approved", "upscaling", "upscaled", "failed")
TRANSITIONS_NEXT = ("cut", "crossfade", "fade_black")
ASPECT_RATIOS = {"16:9": "864x480", "9:16": "480x864", "21:9": "960x416"}   # ตัวร่าง (standard) ของแต่ละสัดส่วน
UPSCALERS = ("off", "seedvr2", "ultrasharp", "relayvsr", "flashvsr", "seedvr2_flashvsr", "smart")
IMAGE_DIR = "refmods/from_image/"
MUSIC_DIR = "refmods/from_music/"

# การเปลี่ยนสถานะที่อนุญาต (เดินหน้าตามลำดับ + ถอย/ลองใหม่ที่จำเป็น)
SHOT_TRANSITIONS = {
    "pending": {"draft_running", "failed"},
    "draft_running": {"draft_done", "failed", "pending"},        # pending = กู้งานหลังล่ม
    "draft_done": {"approved", "pending", "failed"},             # pending = ไม่ผ่าน ให้เรนเดอร์ใหม่
    "approved": {"upscaling", "upscaled", "pending", "failed"},  # upscaled ตรง = upscaler "off"
    "upscaling": {"upscaled", "failed", "approved"},             # approved = กู้งานหลังล่ม
    "upscaled": {"approved", "pending"},                         # ทำซ้ำเมื่อสั่ง
    "failed": {"pending", "approved"},                           # ลองใหม่: วาดใหม่ / อัปสเกลใหม่ (ต้องมี draft_path)
}

DEFAULT_OPTIONS = {
    "auto_approve": False,
    "preset": "h3_ref2va_singularity_turbo",
    "upscaler": "smart",
    "aspect_ratio": "16:9",
    "resolution": None,              # None = ตามสัดส่วน (16:9 → 864x480)
    "target_fps": 24,
    "resume_from_checkpoint": True,
}
DEFAULT_WEBHOOKS = {"enabled": False, "on_step_done": None, "on_pipeline_done": None, "on_error": None, "headers": {}}

_PID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_\-]{2,63}$")
_SHOT_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_\-]{0,31}$")
_TAG = re.compile(r"^@[A-Za-z0-9_]{1,32}$")
_RES = re.compile(r"^(\d{3,4})x(\d{3,4})$")
_FILE = re.compile(r"^[\w\-. ]{1,120}\.mp4$")
_HEADER = re.compile(r"^[A-Za-z0-9\-]{1,64}$")
_ISO = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$")


class ManifestError(ValueError):
    """manifest ไม่ผ่านการตรวจ · `errors` = รายการข้อความ (ขึ้นต้นด้วยตำแหน่งฟิลด์)"""

    def __init__(self, errors):
        self.errors = list(errors) if isinstance(errors, (list, tuple)) else [str(errors)]
        super().__init__("; ".join(self.errors[:5]) + (f" (+{len(self.errors) - 5})" if len(self.errors) > 5 else ""))


class TransitionError(ValueError):
    pass


def now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def valid_pipeline_id(pid) -> bool:
    return isinstance(pid, str) and bool(_PID.match(pid))


def manifest_path(root: str, pipeline_id: str) -> str:
    if not valid_pipeline_id(pipeline_id):
        raise ManifestError([f"pipeline_id ไม่ถูกต้อง: {pipeline_id!r}"])
    return os.path.join(root, PIPELINES_SUB, pipeline_id, FILENAME)


def webhooks_active(m: dict) -> bool:
    """ยิง webhook เฉพาะ cross_colab ที่เปิด enabled (local_auto ไม่ยิงเสมอ)"""
    return m.get("mode") == "cross_colab" and bool((m.get("webhooks") or {}).get("enabled"))


def draft_size(m: dict) -> tuple[int, int]:
    o = m.get("options") or {}
    res = o.get("resolution") or ASPECT_RATIOS.get(o.get("aspect_ratio"), "864x480")
    w, h = _RES.match(res).groups()
    return int(w), int(h)


# --------------------------------------------------------------------------- สร้าง / เติมค่าเริ่มต้น
def _new_shot_checkpoint() -> dict:
    return {"state": "pending", "draft_path": None, "upscaled_path": None, "error": None,
            "attempts": 0, "updated_at": None}


def normalize(m: dict) -> dict:
    """คืนสำเนาที่เติมค่าเริ่มต้นครบ (ไม่แก้ dict เดิม) · ไม่ตรวจ ให้เรียก validate ต่อ"""
    m = copy.deepcopy(m)
    if not isinstance(m, dict):
        return m
    m.setdefault("schema_version", SCHEMA_VERSION)
    m.setdefault("status", "queued")
    ts = now_iso()
    m.setdefault("created_at", ts)
    m.setdefault("updated_at", m["created_at"])
    if isinstance(m.get("options", {}), dict):
        m["options"] = {**DEFAULT_OPTIONS, **(m.get("options") or {})}
    a = m.setdefault("assets", {})
    if isinstance(a, dict):
        a.setdefault("images", [])
        a.setdefault("music", None)
        for img in a["images"] if isinstance(a["images"], list) else []:
            if isinstance(img, dict):
                img.setdefault("required", True)
        mu = a.get("music")
        if isinstance(mu, dict):
            mu.setdefault("volume", 1.0)
            mu.setdefault("fade_out_sec", 0.0)
            mu.setdefault("required", True)
    shots = m.setdefault("shots", [])
    if isinstance(shots, list):
        for i, s in enumerate(shots):
            if isinstance(s, dict):
                s.setdefault("order", i + 1)
                s.setdefault("duration_sec", 6)
                s.setdefault("refs", [])
                s.setdefault("transition_next", "cut")
    if isinstance(m.get("webhooks", {}), dict):
        w = {**DEFAULT_WEBHOOKS, **(m.get("webhooks") or {})}
        w["headers"] = dict(w.get("headers") or {}) if isinstance(w.get("headers") or {}, dict) else w["headers"]
        m["webhooks"] = w
    pid = m.get("pipeline_id") if valid_pipeline_id(m.get("pipeline_id")) else "pipeline"
    if isinstance(m.get("output", {}), dict):
        m["output"] = {"concat_endpoint": "/api/story/concat", "save_dir": f"pipelines/{pid}",
                       "final_filename": f"{pid}_final.mp4", **(m.get("output") or {})}
    cp = m.setdefault("checkpoints", {})
    if isinstance(cp, dict):
        cp.setdefault("assets_ready", False)
        cp.setdefault("concat_done", False)
        cp.setdefault("final_path", None)
        cs = cp.setdefault("shots", {})
        if isinstance(cs, dict) and isinstance(shots, list):
            for s in shots:
                if isinstance(s, dict) and isinstance(s.get("shot_id"), str):
                    c = cs.setdefault(s["shot_id"], _new_shot_checkpoint())
                    if isinstance(c, dict):
                        for k, v in _new_shot_checkpoint().items():
                            c.setdefault(k, v)
    return m


def new_manifest(pipeline_id: str, title: str, shots: list, mode: str = "local_auto", **kw) -> dict:
    """สร้าง manifest ใหม่ที่ผ่านการตรวจแล้ว (kw: options, assets, webhooks, output)"""
    m = {"schema_version": SCHEMA_VERSION, "pipeline_id": pipeline_id, "title": title, "mode": mode,
         "shots": shots, **{k: v for k, v in kw.items() if k in ("options", "assets", "webhooks", "output")}}
    m = normalize(m)
    errs = validate(m)
    if errs:
        raise ManifestError(errs)
    return m


# --------------------------------------------------------------------------- ตรวจ schema
def _rel_ok(p, prefix: str) -> bool:
    if not isinstance(p, str) or not p.startswith(prefix) or len(p) > 240 or "\\" in p or "\x00" in p:
        return False
    parts = p.split("/")
    return all(x not in ("", ".", "..") for x in parts) and len(p) > len(prefix)


def _num(v, lo, hi) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and lo <= v <= hi


def _url(v) -> bool:
    return v is None or (isinstance(v, str) and bool(re.match(r"^https?://[^\s]{3,2000}$", v)))


def _unknown(d: dict, allowed, where: str, errs: list):
    for k in d:
        if k not in allowed:
            errs.append(f"{where}.{k}: ไม่รู้จักฟิลด์นี้ (พิมพ์ผิด?)")


def validate(m, presets=None, upscalers=None) -> list[str]:
    """ตรวจ manifest (ควร normalize ก่อน) คืนรายการข้อผิดพลาด ว่าง = ผ่าน
    presets / upscalers: ชุดคีย์จาก config/models_registry.yaml (ไม่ส่ง = ไม่ตรวจ preset, upscaler ใช้รายการในตัว)"""
    e: list[str] = []
    if not isinstance(m, dict):
        return ["manifest ต้องเป็น JSON object"]
    _unknown(m, ("schema_version", "pipeline_id", "title", "created_at", "updated_at", "status", "mode", "options",
                 "assets", "shots", "webhooks", "output", "checkpoints"), "$", e)
    if m.get("schema_version") != SCHEMA_VERSION:
        e.append(f"schema_version: ต้องเป็น \"{SCHEMA_VERSION}\" (ได้ {m.get('schema_version')!r})")
    if not valid_pipeline_id(m.get("pipeline_id")):
        e.append("pipeline_id: ต้องเป็น A-Z a-z 0-9 _ - ยาว 3–64 ตัว ขึ้นต้นด้วยตัวอักษร/ตัวเลข")
    if not isinstance(m.get("title"), str) or not m["title"].strip() or len(m["title"]) > 200:
        e.append("title: ต้องเป็นข้อความ 1–200 ตัว")
    for k in ("created_at", "updated_at"):
        if not isinstance(m.get(k), str) or not _ISO.match(m[k]):
            e.append(f"{k}: ต้องเป็นเวลา ISO 8601 เช่น 2026-12-17T12:00:00Z")
    if m.get("status") not in STATUSES:
        e.append(f"status: ต้องเป็นหนึ่งใน {', '.join(STATUSES)}")
    if m.get("mode") not in MODES:
        e.append("mode: ต้องเป็น local_auto หรือ cross_colab")

    # options
    o = m.get("options")
    if not isinstance(o, dict):
        e.append("options: ต้องเป็น object")
    else:
        _unknown(o, DEFAULT_OPTIONS, "options", e)
        for k in ("auto_approve", "resume_from_checkpoint"):
            if not isinstance(o.get(k), bool):
                e.append(f"options.{k}: ต้องเป็น true/false")
        if not isinstance(o.get("preset"), str) or (presets is not None and o.get("preset") not in presets):
            e.append(f"options.preset: ไม่พบ preset {o.get('preset')!r}")
        if o.get("upscaler") not in (upscalers if upscalers is not None else UPSCALERS):
            e.append(f"options.upscaler: ไม่พบ upscaler {o.get('upscaler')!r}")
        if o.get("aspect_ratio") not in ASPECT_RATIOS:
            e.append(f"options.aspect_ratio: ต้องเป็น {' / '.join(ASPECT_RATIOS)}")
        res = o.get("resolution")
        if res is not None:
            mt = _RES.match(res) if isinstance(res, str) else None
            if not mt or any(int(x) % 16 or not 256 <= int(x) <= 1920 for x in mt.groups()):
                e.append("options.resolution: ต้องเป็น WxH (คูณ 16 ลงตัว, 256–1920) เช่น 864x480 หรือ null")
        if not isinstance(o.get("target_fps"), int) or isinstance(o.get("target_fps"), bool) \
                or not 8 <= o["target_fps"] <= 60:
            e.append("options.target_fps: ต้องเป็นจำนวนเต็ม 8–60")

    # assets
    a = m.get("assets")
    tags: set = set()
    if not isinstance(a, dict):
        e.append("assets: ต้องเป็น object")
    else:
        _unknown(a, ("images", "music"), "assets", e)
        imgs = a.get("images")
        if not isinstance(imgs, list):
            e.append("assets.images: ต้องเป็น array")
        else:
            for i, img in enumerate(imgs):
                w = f"assets.images[{i}]"
                if not isinstance(img, dict):
                    e.append(f"{w}: ต้องเป็น object")
                    continue
                _unknown(img, ("tag", "source", "required"), w, e)
                t = img.get("tag")
                if not isinstance(t, str) or not _TAG.match(t):
                    e.append(f"{w}.tag: ต้องขึ้นต้นด้วย @ ตามด้วย A-Z a-z 0-9 _ เช่น @hero")
                elif t in tags:
                    e.append(f"{w}.tag: {t} ซ้ำ")
                else:
                    tags.add(t)
                if not _rel_ok(img.get("source"), IMAGE_DIR):
                    e.append(f"{w}.source: ต้องอยู่ใน {IMAGE_DIR} (ห้าม .. หรือ path เต็ม)")
                if not isinstance(img.get("required"), bool):
                    e.append(f"{w}.required: ต้องเป็น true/false")
        mu = a.get("music")
        if mu is not None:
            if not isinstance(mu, dict):
                e.append("assets.music: ต้องเป็น object หรือ null")
            else:
                _unknown(mu, ("source", "volume", "fade_out_sec", "required"), "assets.music", e)
                if not _rel_ok(mu.get("source"), MUSIC_DIR):
                    e.append(f"assets.music.source: ต้องอยู่ใน {MUSIC_DIR} (ห้าม .. หรือ path เต็ม)")
                if not _num(mu.get("volume"), 0, 2):
                    e.append("assets.music.volume: ต้องเป็นตัวเลข 0–2")
                if not _num(mu.get("fade_out_sec"), 0, 30):
                    e.append("assets.music.fade_out_sec: ต้องเป็นตัวเลข 0–30")
                if not isinstance(mu.get("required"), bool):
                    e.append("assets.music.required: ต้องเป็น true/false")

    # shots
    shots = m.get("shots")
    ids: list = []
    if not isinstance(shots, list) or not shots:
        e.append("shots: ต้องมีอย่างน้อย 1 ช็อต")
    elif len(shots) > MAX_SHOTS:
        e.append(f"shots: ได้ไม่เกิน {MAX_SHOTS} ช็อต")
    else:
        orders = set()
        for i, s in enumerate(shots):
            w = f"shots[{i}]"
            if not isinstance(s, dict):
                e.append(f"{w}: ต้องเป็น object")
                continue
            _unknown(s, ("shot_id", "order", "duration_sec", "prompt", "refs", "transition_next"), w, e)
            sid = s.get("shot_id")
            if not isinstance(sid, str) or not _SHOT_ID.match(sid):
                e.append(f"{w}.shot_id: ต้องเป็น A-Z a-z 0-9 _ - ยาว 1–32 ตัว")
            elif sid in ids:
                e.append(f"{w}.shot_id: {sid} ซ้ำ")
            else:
                ids.append(sid)
            od = s.get("order")
            if not isinstance(od, int) or isinstance(od, bool) or od < 1:
                e.append(f"{w}.order: ต้องเป็นจำนวนเต็ม ≥ 1")
            elif od in orders:
                e.append(f"{w}.order: {od} ซ้ำ")
            else:
                orders.add(od)
            if not _num(s.get("duration_sec"), 1, 60):
                e.append(f"{w}.duration_sec: ต้องเป็นตัวเลข 1–60 วินาที")
            if not isinstance(s.get("prompt"), str) or not s["prompt"].strip() or len(s["prompt"]) > 4000:
                e.append(f"{w}.prompt: ต้องเป็นข้อความ 1–4000 ตัว")
            refs = s.get("refs")
            if not isinstance(refs, list):
                e.append(f"{w}.refs: ต้องเป็น array ของ @tag")
            else:
                for r in refs:
                    if not isinstance(r, str) or r not in tags:
                        e.append(f"{w}.refs: {r!r} ไม่มีใน assets.images")
            if s.get("transition_next") not in TRANSITIONS_NEXT:
                e.append(f"{w}.transition_next: ต้องเป็น {' / '.join(TRANSITIONS_NEXT)}")

    # webhooks
    wh = m.get("webhooks")
    if not isinstance(wh, dict):
        e.append("webhooks: ต้องเป็น object")
    else:
        _unknown(wh, DEFAULT_WEBHOOKS, "webhooks", e)
        if not isinstance(wh.get("enabled"), bool):
            e.append("webhooks.enabled: ต้องเป็น true/false")
        for k in ("on_step_done", "on_pipeline_done", "on_error"):
            if not _url(wh.get(k)):
                e.append(f"webhooks.{k}: ต้องเป็น URL http(s) หรือ null")
        h = wh.get("headers")
        if not isinstance(h, dict) or len(h) > 20 or any(
                not isinstance(k, str) or not _HEADER.match(k) or not isinstance(v, str) or len(v) > 2000
                or "\n" in v or "\r" in v for k, v in h.items()):
            e.append("webhooks.headers: ต้องเป็น object ชื่อ header → ข้อความ (ไม่เกิน 20 รายการ)")
        if wh.get("enabled") is True and m.get("mode") == "cross_colab" and not any(
                wh.get(k) for k in ("on_step_done", "on_pipeline_done", "on_error")):
            e.append("webhooks: enabled แต่ไม่มี URL ใดเลย")

    # output
    out = m.get("output")
    if not isinstance(out, dict):
        e.append("output: ต้องเป็น object")
    else:
        _unknown(out, ("concat_endpoint", "save_dir", "final_filename"), "output", e)
        ce = out.get("concat_endpoint")
        if not isinstance(ce, str) or not re.match(r"^/api/[a-z0-9_/\-]{1,80}$", ce):
            e.append("output.concat_endpoint: ต้องเป็น path ของ Studio เช่น /api/story/concat")
        sd = out.get("save_dir")
        if not isinstance(sd, str) or not sd or sd.startswith("/") or "\\" in sd or len(sd) > 200 \
                or any(x in ("", ".", "..") for x in sd.split("/")):
            e.append("output.save_dir: ต้องเป็น path ย่อยใน outputs/ (ห้าม .. หรือ path เต็ม)")
        if not isinstance(out.get("final_filename"), str) or not _FILE.match(out["final_filename"]):
            e.append("output.final_filename: ต้องเป็นชื่อไฟล์ .mp4 (ไม่มี / )")

    # checkpoints
    cp = m.get("checkpoints")
    if not isinstance(cp, dict):
        e.append("checkpoints: ต้องเป็น object")
    else:
        _unknown(cp, ("assets_ready", "shots", "concat_done", "final_path"), "checkpoints", e)
        for k in ("assets_ready", "concat_done"):
            if not isinstance(cp.get(k), bool):
                e.append(f"checkpoints.{k}: ต้องเป็น true/false")
        if cp.get("final_path") is not None and not isinstance(cp.get("final_path"), str):
            e.append("checkpoints.final_path: ต้องเป็นข้อความหรือ null")
        if cp.get("concat_done") is True and not cp.get("final_path"):
            e.append("checkpoints.concat_done: true แต่ไม่มี final_path")
        cs = cp.get("shots")
        if not isinstance(cs, dict):
            e.append("checkpoints.shots: ต้องเป็น object {shot_id: {...}}")
        else:
            for sid, c in cs.items():
                w = f"checkpoints.shots.{sid}"
                if ids and sid not in ids:
                    e.append(f"{w}: ไม่มีช็อตนี้ใน shots[]")
                if not isinstance(c, dict):
                    e.append(f"{w}: ต้องเป็น object")
                    continue
                _unknown(c, _new_shot_checkpoint(), w, e)
                st = c.get("state")
                if st not in SHOT_STATES:
                    e.append(f"{w}.state: ต้องเป็นหนึ่งใน {', '.join(SHOT_STATES)}")
                for k in ("draft_path", "upscaled_path", "error", "updated_at"):
                    if c.get(k) is not None and not isinstance(c.get(k), str):
                        e.append(f"{w}.{k}: ต้องเป็นข้อความหรือ null")
                if not isinstance(c.get("attempts"), int) or isinstance(c.get("attempts"), bool) or c["attempts"] < 0:
                    e.append(f"{w}.attempts: ต้องเป็นจำนวนเต็ม ≥ 0")
                if st in ("draft_done", "approved", "upscaling", "upscaled") and not c.get("draft_path"):
                    e.append(f"{w}: สถานะ {st} ต้องมี draft_path")
                if st == "upscaled" and not c.get("upscaled_path"):
                    e.append(f"{w}: สถานะ upscaled ต้องมี upscaled_path")
            for sid in ids:
                if sid not in cs:
                    e.append(f"checkpoints.shots.{sid}: ไม่มี checkpoint ของช็อตนี้ (เรียก normalize ก่อน)")
    return e


def registry_keys(reg: dict) -> tuple[set, set]:
    """(presets, upscalers) จาก config/models_registry.yaml ที่โหลดแล้ว ใช้ส่งให้ validate / ManifestStore"""
    return set((reg or {}).get("presets") or {}), set((reg or {}).get("upscalers") or {})


def ordered_shots(m: dict) -> list[dict]:
    return sorted(m["shots"], key=lambda s: s["order"])


# --------------------------------------------------------------------------- Checkpoint (แก้ dict ในหน่วยความจำ)
def set_shot_state(m: dict, shot_id: str, state: str, *, draft_path=None, upscaled_path=None, error=None) -> dict:
    """เปลี่ยนสถานะช็อตตาม SHOT_TRANSITIONS (ผิดลำดับ → TransitionError) คืน checkpoint ของช็อต"""
    if state not in SHOT_STATES:
        raise TransitionError(f"ไม่รู้จักสถานะ {state!r}")
    cs = m["checkpoints"]["shots"]
    if shot_id not in cs:
        raise TransitionError(f"ไม่มีช็อต {shot_id!r}")
    c = cs[shot_id]
    cur = c["state"]
    if cur == state:
        if state in ("draft_running", "upscaling"):
            raise TransitionError(f"{shot_id}: กำลัง {state} อยู่แล้ว")
    elif state not in SHOT_TRANSITIONS[cur]:
        raise TransitionError(f"{shot_id}: เปลี่ยนจาก {cur} เป็น {state} ไม่ได้")
    if state == "upscaled" and cur == "approved" and m["options"]["upscaler"] != "off":
        raise TransitionError(f"{shot_id}: ต้องผ่าน upscaling ก่อน (upscaler = {m['options']['upscaler']})")
    if state == "approved" and cur == "failed" and not c.get("draft_path"):
        raise TransitionError(f"{shot_id}: ยังไม่มีตัวร่าง ต้องเริ่มที่ pending")
    if state == "draft_done" and not (draft_path or c.get("draft_path")):
        raise TransitionError(f"{shot_id}: draft_done ต้องมี draft_path")
    if state == "upscaled" and not upscaled_path and not (cur == "approved" and c.get("draft_path")):
        raise TransitionError(f"{shot_id}: upscaled ต้องมี upscaled_path")
    if state in ("draft_running", "upscaling"):
        c["attempts"] = int(c.get("attempts") or 0) + 1
    if state == "pending":
        c["draft_path"] = None
        c["upscaled_path"] = None
    if draft_path is not None:
        c["draft_path"] = draft_path
    if state == "upscaled":
        c["upscaled_path"] = upscaled_path or c["draft_path"]      # upscaler off → ใช้ตัวร่างเป็นไฟล์สุดท้าย
    elif upscaled_path is not None:
        c["upscaled_path"] = upscaled_path
    c["error"] = (str(error)[:2000] if error else None) if state == "failed" else None
    c["state"] = state
    c["updated_at"] = now_iso()
    if state != "upscaled" and m["checkpoints"].get("concat_done"):
        m["checkpoints"]["concat_done"] = False      # ช็อตถูกทำใหม่ → MP4 รวมเดิมใช้ไม่ได้
        m["checkpoints"]["final_path"] = None
    return c


def set_assets_ready(m: dict, ready: bool = True) -> None:
    m["checkpoints"]["assets_ready"] = bool(ready)


def set_concat_done(m: dict, final_path: str) -> None:
    states = {c["state"] for c in m["checkpoints"]["shots"].values()}
    if states != {"upscaled"}:
        raise TransitionError("ต้องอัปสเกลครบทุกช็อตก่อนต่อคลิป")
    if not final_path:
        raise TransitionError("ต้องมี final_path")
    m["checkpoints"]["concat_done"] = True
    m["checkpoints"]["final_path"] = final_path


def recover_interrupted(m: dict) -> list[str]:
    """หลัง Colab ล่ม/รีสตาร์ท: draft_running → pending, upscaling → approved · คืน shot_id ที่ถูกกู้"""
    fixed = []
    for sid, c in m["checkpoints"]["shots"].items():
        if c["state"] == "draft_running":
            set_shot_state(m, sid, "pending")
            fixed.append(sid)
        elif c["state"] == "upscaling":
            set_shot_state(m, sid, "approved")
            fixed.append(sid)
    return fixed


def shots_in(m: dict, *states: str) -> list[str]:
    """shot_id (เรียงตาม order) ที่อยู่ในสถานะที่ให้"""
    cs = m["checkpoints"]["shots"]
    return [s["shot_id"] for s in ordered_shots(m) if cs[s["shot_id"]]["state"] in states]


def progress(m: dict) -> dict:
    """สรุปสำหรับ UI / webhook: นับตามสถานะ + ทั้งหมด"""
    counts = {s: 0 for s in SHOT_STATES}
    for c in m["checkpoints"]["shots"].values():
        counts[c["state"]] += 1
    return {"total": len(m["shots"]), "states": counts, "assets_ready": m["checkpoints"]["assets_ready"],
            "concat_done": m["checkpoints"]["concat_done"], "final_path": m["checkpoints"]["final_path"]}


def missing_assets(m: dict, work_dir: str) -> list[str]:
    """ไฟล์ assets ที่ required แต่ยังไม่มีใน WORK_DIR/refmods/... (cross_colab ใช้ก่อนเริ่ม)"""
    a = m.get("assets") or {}
    want = [x for x in a.get("images") or [] if x.get("required")]
    if a.get("music") and a["music"].get("required"):
        want.append(a["music"])
    return [x["source"] for x in want if not os.path.isfile(os.path.join(work_dir, *x["source"].split("/")))]


# --------------------------------------------------------------------------- โหลด / บันทึก
def loads(text: str, presets=None, upscalers=None) -> dict:
    try:
        raw = json.loads(text)
    except ValueError as ex:
        raise ManifestError([f"JSON เสีย: {ex}"]) from None
    m = normalize(raw)
    errs = validate(m, presets, upscalers)
    if errs:
        raise ManifestError(errs)
    return m


def load(path: str, presets=None, upscalers=None) -> dict:
    """โหลด + เติมค่าเริ่มต้น + ตรวจ (ไม่ผ่าน → ManifestError) · ไม่พบไฟล์ → FileNotFoundError"""
    if os.path.getsize(path) > MAX_BYTES:
        raise ManifestError([f"ไฟล์ใหญ่เกิน {MAX_BYTES // 1024} KB"])
    with open(path, encoding="utf-8") as fh:
        return loads(fh.read(), presets, upscalers)


def save(path: str, m: dict, presets=None, upscalers=None, touch: bool = True) -> dict:
    """ตรวจแล้วเขียนแบบ atomic (.tmp → fsync → os.replace) ไม่ผ่าน → ManifestError และไฟล์เดิมไม่ถูกแตะ"""
    m = normalize(m)
    if touch:
        m["updated_at"] = now_iso()
    errs = validate(m, presets, upscalers)
    if errs:
        raise ManifestError(errs)
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    tmp = f"{path}.{os.getpid()}.{threading.get_ident()}.tmp"
    try:
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(m, fh, ensure_ascii=False, indent=2)
            fh.write("\n")
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)
    return m


class ManifestStore:
    """อ่าน-แก้-เขียน job_manifest.json ใต้ไฟล์ล็อก (.lock ข้ามโปรเซส, ล็อกค้างเกิน stale_s ถือว่าตาย)

        store = ManifestStore(root)                     # root = /content/drive/MyDrive/RMB_AutoFlow
        store.create(manifest)                          # ไฟล์ใหม่ (มีอยู่แล้ว → FileExistsError)
        store.shot(pid, "S01", "draft_running")
        store.shot(pid, "S01", "draft_done", draft_path="pipelines/x/S01_864x480.mp4")
        store.update(pid, lambda m: pm.set_assets_ready(m))
    """

    def __init__(self, root: str | None = None, presets=None, upscalers=None,
                 lock_timeout: float = 15.0, stale_s: float = 30.0):
        if not root:   # P7: env RMB_STUDIO_ROOT / RMB_AUTOFLOW_ROOT → โฟลเดอร์ที่ถูกเปลี่ยนชื่อ RMB_Studio ก็หาเจอ
            try:
                import drive_paths
                root = drive_paths.autoflow_root()
            except ImportError:
                root = os.environ.get("RMB_AUTOFLOW_ROOT") or DEFAULT_AUTOFLOW_ROOT
        self.root = root
        self.presets, self.upscalers = presets, upscalers
        self.lock_timeout, self.stale_s = lock_timeout, stale_s
        self._tlock = threading.Lock()

    def path(self, pipeline_id: str) -> str:
        return manifest_path(self.root, pipeline_id)

    def exists(self, pipeline_id: str) -> bool:
        return os.path.isfile(self.path(pipeline_id))

    def load(self, pipeline_id: str) -> dict:
        m = load(self.path(pipeline_id), self.presets, self.upscalers)
        if m["pipeline_id"] != pipeline_id:
            raise ManifestError([f"pipeline_id ในไฟล์ ({m['pipeline_id']}) ไม่ตรงกับโฟลเดอร์ ({pipeline_id})"])
        return m

    def list(self) -> list[str]:
        d = os.path.join(self.root, PIPELINES_SUB)
        try:
            names = sorted(os.listdir(d))
        except OSError:
            return []
        return [n for n in names if valid_pipeline_id(n) and os.path.isfile(os.path.join(d, n, FILENAME))]

    def create(self, m: dict) -> dict:
        m = normalize(m)
        pid = m.get("pipeline_id")
        p = self.path(pid) if valid_pipeline_id(pid) else None
        if p is None:
            raise ManifestError(validate(m, self.presets, self.upscalers) or ["pipeline_id ไม่ถูกต้อง"])
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with self._locked(p):
            if os.path.exists(p):
                raise FileExistsError(f"มี pipeline {pid} อยู่แล้ว")
            return save(p, m, self.presets, self.upscalers)

    def update(self, pipeline_id: str, fn):
        """fn(manifest) แก้ dict ตรง ๆ แล้วบันทึก · fn ยกข้อผิดพลาด → ไม่บันทึก · คืน (manifest, ผลของ fn)"""
        p = self.path(pipeline_id)
        with self._locked(p):
            m = self.load(pipeline_id)
            result = fn(m)
            m = save(p, m, self.presets, self.upscalers)
            return m, result

    def shot(self, pipeline_id: str, shot_id: str, state: str, **kw) -> dict:
        m, _ = self.update(pipeline_id, lambda m: set_shot_state(m, shot_id, state, **kw))
        return m

    def set_status(self, pipeline_id: str, status: str) -> dict:
        if status not in STATUSES:
            raise ManifestError([f"status: ไม่รู้จัก {status!r}"])
        m, _ = self.update(pipeline_id, lambda m: m.__setitem__("status", status))
        return m

    def resume(self, pipeline_id: str) -> tuple[dict, list[str]]:
        """เปิดงานเดิมต่อ: กู้ช็อตที่ค้างกลางทาง (ถ้า resume_from_checkpoint) คืน (manifest, ช็อตที่ถูกกู้)
        resume_from_checkpoint = false → ล้าง checkpoint ทุกช็อตกลับเป็น pending (เริ่มใหม่หมด)"""
        def fn(m):
            if m["options"]["resume_from_checkpoint"]:
                return recover_interrupted(m)
            m["checkpoints"] = {"assets_ready": False, "concat_done": False, "final_path": None,
                                "shots": {s["shot_id"]: _new_shot_checkpoint() for s in m["shots"]}}
            return [s["shot_id"] for s in ordered_shots(m)]
        return self.update(pipeline_id, fn)

    # ---------------------------------------------------------------- ล็อก
    def _locked(self, path: str):
        store = self

        class _L:
            def __enter__(self_):
                store._tlock.acquire()
                lock = path + ".lock"
                t0 = time.time()
                while True:
                    try:
                        self_.fd = os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
                        os.write(self_.fd, f"{os.getpid()} {time.time():.0f}".encode())
                        self_.lock = lock
                        return self_
                    except FileExistsError:
                        try:
                            if time.time() - os.path.getmtime(lock) > store.stale_s:
                                os.remove(lock)
                                continue
                        except OSError:
                            continue
                        if time.time() - t0 > store.lock_timeout:
                            store._tlock.release()
                            raise TimeoutError(f"{os.path.basename(os.path.dirname(path))}: manifest ถูกล็อกนานเกินไป")
                        time.sleep(0.1)
                    except BaseException:
                        store._tlock.release()
                        raise

            def __exit__(self_, *a):
                try:
                    os.close(self_.fd)
                    os.remove(self_.lock)
                except OSError:
                    pass
                finally:
                    store._tlock.release()
                return False

        return _L()
