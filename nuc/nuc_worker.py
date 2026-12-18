"""RMB AutoFlow · Intel NUC Local Worker (เฟส 2)

งานที่ทำบน NUC (CPU + FFmpeg) แทน GPU ของ Colab:
  1. หั่นเสียงตามกริดเฟรม 17k+5 (24 fps) จับจุดหายใจ / จุดลงห้อง / ขอบท่อน แล้วเขียน audio_map.json
  2. รวมเสียงพากย์ ElevenLabs รายช็อตเป็นเสียงมาสเตอร์ของละครสั้น (voice master)
  3. ภาพตาราง 3x3 ติดเลขช็อต (#01-#09, #10-#18, ...) ขนาด < 500KB + ภาพย่อสำหรับ LINE
  4. ภาพย่อของภาพอ้างอิง (Gate 2)
  5. Image Proxy URL แบบมีลายเซ็นและวันหมดอายุ ให้ LINE ดึงรูปผ่าน Cloudflare Tunnel โดยไม่ต้องเปิดไฟล์ Drive เป็นสาธารณะ
  6. ต่อคลิปตัวเต็ม 2-5 นาที ตัดด้วยเลขเฟรม ทิ้งเสียงที่ H3 สร้าง แล้ววางเสียงมาสเตอร์ทับชั้นเดียว เข้ารหัสครั้งเดียว
  7. ล้าง 04_Chunks/ หลังจบงาน

สถาปัตยกรรม
  - n8n สั่งงานผ่าน HTTP (ลายเซ็น HMAC + timestamp + idempotency key) NUC ตอบ 202 ทันทีแล้วทำงานในคิวพื้นหลังทีละงาน
  - เสร็จแล้วแจ้งผลกลับ n8n (N8N_CALLBACK_URL) และบันทึกสถานะผ่าน State Broker (Apps Script) ซึ่งเป็นผู้เขียน manifest คนเดียว
  - Broker ล่ม: เขียนไฟล์เหตุการณ์สำรองใน _System/events/ (outbox) ให้ n8n นำเข้าทีหลัง
  - NUC เขียนไฟล์ลง Google Drive (Drive for desktop) แบบ .part แล้วเปลี่ยนชื่อ ผู้อ่านข้ามไฟล์ .part เสมอ
  - เป็นผู้เขียนคนเดียวของ 02_Storyboard/audio_map.json, 04_Chunks/audio_6s/, 05_LINE_Previews/, 06_Final/FINAL_*.mp4

รัน
    python nuc_worker.py serve            # เปิด webhook server (ค่าเริ่มต้น)
    python nuc_worker.py check            # ตรวจ ffmpeg, โฟลเดอร์ Drive, Broker, demucs
    python nuc_worker.py sign <project_id> <path>      # สร้าง URL รูปที่มีลายเซ็น
    python nuc_worker.py run <kind> <json-args>        # รันงานทันทีแบบไม่ผ่าน HTTP (ทดสอบ)

ตั้งค่าใน .env (ดู .env.example)
"""
from __future__ import annotations

import argparse
import hashlib
import hmac
import json
import logging
import math
import mimetypes
import os
import queue
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import traceback
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import Any, Callable

import numpy as np
import requests
import soundfile as sf
from flask import Flask, Response, abort, jsonify, request, send_file
from PIL import Image, ImageDraw, ImageFont

try:
    from dotenv import load_dotenv
except ImportError:  # pragma: no cover
    load_dotenv = None

__version__ = "2.1.0"

HERE = Path(__file__).resolve().parent
TZ_BKK = timezone(timedelta(hours=7))

# ----------------------------------------------------------------------------- ค่าคงที่ของกริดเฟรม (ตรงกับ schema)
FPS = 24
SAMPLE_RATE = 48000
SAMPLES_PER_FRAME = SAMPLE_RATE // FPS          # 2000 ตัวอย่างเสียงต่อ 1 เฟรมวิดีโอ: ตัดเสียงได้ตรงเฟรมเป๊ะ
RENDER_FRAMES = (124, 141, 158, 175)            # 17k + 5, k = 7..10
TARGET_FRAMES, MIN_FRAMES, MAX_FRAMES, LAST_MIN_FRAMES = 144, 120, 175, 24
DISSOLVE_FRAMES = 12     # dissolve / fade_in ยาว 0.5 วินาที
PROJECT_RE = re.compile(r"^[0-9]{8}_[A-Za-z0-9][A-Za-z0-9_-]{0,47}$")
SHOT_RE = re.compile(r"^S(0[1-9]|[1-5][0-9]|60)$")
PROXY_PREFIXES = ("05_LINE_Previews/", "03_References/")
FILES_RE = re.compile(r"^01_Input/(voice/)?[^/\\:*?\"<>|]+\.(mp3|wav|flac|m4a|txt|md)$")
PROXY_EXTS = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png"}
DEFAULT_WEIGHTS = {"length": 1.0, "vocal_energy": 4.0, "beat": 1.0, "downbeat": 1.5, "section": 6.0}
BREATH_LEVEL = 0.12      # พลังงานเสียงร้อง (0-1) ต่ำกว่านี้ถือเป็นจุดหายใจ
VOCAL_LEVEL = 0.20       # สูงกว่านี้ถือว่ามีเสียงร้อง
VOCAL_RATIO_FOR_LABEL = 0.35

log = logging.getLogger("nuc_worker")

ROOT_NAMES = ("RMB_Studio", "RMB_AutoFlow")   # P7: เปลี่ยนชื่อ RMB_AutoFlow → RMB_Studio ในที่ (folder ID เดิม)


def renamed_root(p: Path) -> Path:
    """RMB_ROOT ที่ชี้ชื่อเดิมซึ่งถูกเปลี่ยนชื่อไปแล้ว → ใช้โฟลเดอร์ข้างกัน (RMB_Studio / RMB_AutoFlow) ที่มีอยู่จริง"""
    p = Path(p)
    if p.is_dir() or p.name not in ROOT_NAMES:
        return p
    for n in ROOT_NAMES:
        alt = p.with_name(n)
        if alt.is_dir():
            log.warning("RMB_ROOT %s ไม่มีแล้ว ใช้ %s แทน (ให้แก้ RMB_ROOT ใน .env)", p, alt)
            return alt
    return p


# ============================================================================= config
def _env(name: str, default: str | None = None) -> str | None:
    v = os.environ.get(name)
    return v if v not in (None, "") else default


# ---- config.yaml (ค่าตั้งค่าจุดเดียว) + Feature Flags
DEFAULT_FEATURES = {"enable_auto_silence_trim": False, "enable_asr_qc": False, "enable_audio_spike_check": False}
_as_path = lambda v: Path(str(v))  # noqa: E731
_strip_slash = lambda v: str(v).rstrip("/")  # noqa: E731
# (ฟิลด์, คีย์ใน config.yaml, ตัวแปร env ที่ทับได้, แปลงชนิด)
CONFIG_MAP = [
    ("rmb_root", "paths.rmb_root", "RMB_ROOT", _as_path),
    ("work_dir", "paths.work_dir", "NUC_WORK_DIR", _as_path),
    ("lut_path", "paths.lut_path", "FINAL_LUT_PATH", str),
    ("font_path", "paths.font_path", "FONT_PATH", str),
    ("subtitle_fonts_dir", "paths.subtitle_fonts_dir", "SUBTITLE_FONTS_DIR", str),
    ("host", "server.host", "NUC_HOST", str),
    ("port", "server.port", "NUC_PORT", int),
    ("public_base_url", "server.public_base_url", "PUBLIC_BASE_URL", _strip_slash),
    ("image_ttl_days", "server.image_ttl_days", "IMAGE_URL_TTL_DAYS", int),
    ("request_max_skew_s", "server.request_max_skew_s", "REQUEST_MAX_SKEW_S", int),
    ("broker_url", "broker.url", "BROKER_URL", str),
    ("n8n_callback_url", "broker.n8n_callback_url", "N8N_CALLBACK_URL", str),
    ("ffmpeg", "ffmpeg.ffmpeg_bin", "FFMPEG_BIN", str),
    ("ffprobe", "ffmpeg.ffprobe_bin", "FFPROBE_BIN", str),
    ("vocal_separation", "audio.vocal_separation", "VOCAL_SEPARATION", str),
    ("demucs_model", "audio.demucs_model", "DEMUCS_MODEL", str),
    ("silence_threshold_db", "audio.silence_threshold_db", "SILENCE_THRESHOLD_DB", float),
    ("silence_keep_ms", "audio.silence_keep_ms", "SILENCE_KEEP_MS", int),
    ("final_crf", "final.crf", "FINAL_CRF", int),
    ("final_preset", "final.preset", "FINAL_PRESET", str),
    ("audio_bitrate", "final.audio_bitrate", "AUDIO_BITRATE", str),
    ("grid_width", "grid.width", "GRID_WIDTH", int),
    ("grid_max_bytes", "grid.max_bytes", "GRID_MAX_BYTES", int),
    ("drive_sync_timeout_s", "timeouts.drive_sync_s", "DRIVE_SYNC_TIMEOUT_S", int),
]
SECRET_ENV = {"shared_secret": "NUC_SHARED_SECRET", "image_secret": "IMAGE_PROXY_SECRET",
              "broker_token": "BROKER_TOKEN", "broker_secret": "BROKER_SECRET"}
SECRET_YAML_KEYS = ["server.shared_secret", "server.image_secret", "broker.token", "broker.secret", "secrets"]


def _dig(d: Any, dotted: str) -> Any:
    for part in dotted.split("."):
        if not isinstance(d, dict) or part not in d:
            return None
        d = d[part]
    return d


def load_yaml_config(path: Path) -> dict:
    """อ่าน config.yaml (ไม่มีไฟล์ = {} ใช้ค่าเริ่มต้น/.env แบบเดิม)"""
    if not path.is_file():
        return {}
    try:
        import yaml  # PyYAML (เบา ไม่มี dependency อื่น)
    except ImportError as e:  # pragma: no cover
        raise SystemExit("อ่าน config.yaml ต้องติดตั้ง PyYAML: pip install -r requirements.txt") from e
    with open(path, "r", encoding="utf-8-sig") as fh:
        data = yaml.safe_load(fh) or {}
    if not isinstance(data, dict):
        raise SystemExit(f"{path} ต้องเป็น mapping (key: value)")
    return data


def trim_voice(data: np.ndarray, head_s: float | None, tail_s: float | None, auto: bool,
               threshold_db: float = -45.0, keep_ms: int = 40) -> tuple[np.ndarray, dict]:
    """ตัดหัว/ท้ายเสียงพากย์ 1 บรรทัด (int16 scale stereo) คืน (ข้อมูลใหม่, {head_s, tail_s, auto})
    - ค่า trim_head_s / trim_tail_s ที่ระบุมา ใช้ก่อน (วินาที)
    - auto = True: ตัดความเงียบที่เหลือ (RMS ช่วง 10 ms ต่ำกว่า threshold_db) เผื่อไว้ keep_ms"""
    n = data.shape[0]
    a = int(round(max(0.0, float(head_s or 0)) * SAMPLE_RATE))
    b = n - int(round(max(0.0, float(tail_s or 0)) * SAMPLE_RATE))
    a, b = min(a, n), max(min(b, n), 0)
    if b - a < SAMPLE_RATE // 10:  # ตัดจนเหลือน้อยกว่า 0.1 วินาที = ค่าผิด ไม่ตัด
        a, b = 0, n
    if auto and b > a:
        win = SAMPLE_RATE // 100
        seg = data[a:b].astype(np.float64)
        frames = (b - a) // win
        if frames > 0:
            x = seg[: frames * win].reshape(frames, win, -1)
            rms = np.sqrt(np.mean(x * x, axis=(1, 2))) / 32768.0
            db = 20 * np.log10(np.maximum(rms, 1e-9))
            loud = np.nonzero(db > threshold_db)[0]
            if len(loud):
                keep = int(SAMPLE_RATE * keep_ms / 1000)
                a2 = a + max(0, loud[0] * win - keep)
                b2 = min(b, a + (loud[-1] + 1) * win + keep)
                if b2 - a2 >= SAMPLE_RATE // 10:
                    a, b = a2, b2
    return data[a:b], {"head_s": round(a / SAMPLE_RATE, 3), "tail_s": round((n - b) / SAMPLE_RATE, 3), "auto": bool(auto)}


def shot_type_of(s: dict) -> str:
    """shot_type ของช็อต (manifest เก่าไม่มีฟิลด์ = อนุมานจาก label)"""
    st = (s or {}).get("shot_type")
    if st in ("VOCAL_SYNC", "NATIVE_DIALOGUE", "B_ROLL"):
        return st
    return "B_ROLL" if (s or {}).get("label") == "B-ROLL" else "VOCAL_SYNC"


def selected_draft(s: dict) -> tuple[str | None, int | None]:
    """ไฟล์ตัวร่างของเทคที่เลือก (selected_take_id) และขนาดไบต์ที่คาดไว้ ไม่มี takes[] = draft.path แบบเดิม"""
    sel = s.get("selected_take_id")
    for tk in s.get("takes") or []:
        if tk.get("take_id") == sel:
            return tk.get("file_path"), ((tk.get("probe") or {}).get("bytes"))
    d = s.get("draft") or {}
    return d.get("path"), ((d.get("probe") or {}).get("bytes"))


@dataclass
class Config:
    rmb_root: Path
    work_dir: Path
    host: str = "127.0.0.1"
    port: int = 8790
    public_base_url: str = ""
    shared_secret: str = ""
    image_secret: str = ""
    image_ttl_days: int = 7
    broker_url: str = ""
    broker_token: str = ""
    broker_secret: str = ""
    n8n_callback_url: str = ""
    ffmpeg: str = "ffmpeg"
    ffprobe: str = "ffprobe"
    vocal_separation: str = "none"
    demucs_model: str = "htdemucs"
    final_crf: int = 17
    final_preset: str = "slow"
    audio_bitrate: str = "320k"
    lut_path: str = ""
    grid_width: int = 1040
    grid_max_bytes: int = 500_000
    font_path: str = ""
    subtitle_fonts_dir: str = ""
    drive_sync_timeout_s: int = 600
    request_max_skew_s: int = 300
    weights: dict = field(default_factory=lambda: dict(DEFAULT_WEIGHTS))
    silence_threshold_db: float = -45.0
    silence_keep_ms: int = 40
    features: dict = field(default_factory=lambda: dict(DEFAULT_FEATURES))
    post_render_hooks: list = field(default_factory=list)
    hooks: dict = field(default_factory=dict)
    config_path: str = ""

    def feature(self, name: str) -> bool:
        return bool((self.features or {}).get(name, False))

    @classmethod
    def from_env(cls) -> "Config":
        """โหลด config.yaml (ค่าตั้งค่าจุดเดียว) แล้วให้ .env / environment ทับ (ความลับอ่านจาก env เท่านั้น)"""
        if load_dotenv:
            load_dotenv(HERE / ".env")
        path = Path(_env("NUC_CONFIG", str(HERE / "config.yaml")))
        y = load_yaml_config(path)
        kw: dict[str, Any] = {}
        for fld, ykey, envname, cast in CONFIG_MAP:
            v = _env(envname) if envname else None
            if v is None and ykey:
                v = _dig(y, ykey)
                if v in ("", None):
                    v = None
            if v is not None:
                kw[fld] = cast(v)
        if "rmb_root" not in kw:
            raise SystemExit("ต้องตั้ง RMB_ROOT ใน .env หรือ paths.rmb_root ใน config.yaml (เช่น G:\\My Drive\\RMB_Studio)")
        kw["rmb_root"] = renamed_root(kw["rmb_root"])
        kw.setdefault("work_dir", Path(tempfile.gettempdir()) / "rmb_nuc")
        for secret_field, envname in SECRET_ENV.items():
            kw[secret_field] = _env(envname, "") or ""
        leaked = [k for k in SECRET_YAML_KEYS if _dig(y, k) not in (None, "")]
        if leaked:
            log.warning("ไม่อ่านความลับจาก config.yaml (%s) ให้ย้ายไป .env", ", ".join(leaked))
        feats = dict(DEFAULT_FEATURES)
        feats.update({k: bool(v) for k, v in ((y.get("features") or {}) if isinstance(y, dict) else {}).items()})
        for name in list(feats):
            ev = _env(name.upper())
            if ev is not None:
                feats[name] = ev.strip().lower() in ("1", "true", "yes", "on")
        kw["features"] = feats
        kw["post_render_hooks"] = [str(x) for x in (y.get("post_render_hooks") or [])] if isinstance(y, dict) else []
        kw["hooks"] = dict(y.get("hooks") or {}) if isinstance(y, dict) else {}
        kw["config_path"] = str(path) if path.is_file() else ""
        cfg = cls(**kw)
        cfg.validate()
        return cfg

    def validate(self) -> None:
        unknown = set(self.features or {}) - set(DEFAULT_FEATURES)
        if unknown:
            log.warning("Feature Flag ที่ไม่รู้จักใน config.yaml: %s", ", ".join(sorted(unknown)))
        if self.vocal_separation not in ("none", "demucs"):
            raise SystemExit("VOCAL_SEPARATION ต้องเป็น none หรือ demucs")
        for name in ("shared_secret", "image_secret"):
            if len(getattr(self, name)) < 32:
                raise SystemExit(f"{name.upper()} ต้องยาวอย่างน้อย 32 ตัวอักษร (สร้างด้วย python -c \"import secrets;print(secrets.token_hex(32))\")")
        if not 0 < self.grid_max_bytes <= 512_000:
            raise SystemExit("GRID_MAX_BYTES ต้องไม่เกิน 512000 (กฎ LINE preview < 500KB)")
        self.work_dir.mkdir(parents=True, exist_ok=True)


# ============================================================================= time / hashing / json helpers
def now_iso() -> str:
    return datetime.now(TZ_BKK).replace(microsecond=0).isoformat()


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for block in iter(lambda: fh.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def dump_json(obj: Any) -> str:
    return json.dumps(obj, ensure_ascii=False, indent=2) + "\n"


def f2s(frames: int) -> float:
    return round(frames / FPS, 3)


def render_frames_for(trim: int) -> int:
    """ค่า 17k+5 ที่เล็กที่สุดที่ครอบ trim_frames (ต่ำสุด 124 ตามช่วงที่ H3 ฝึกมา)"""
    for r in RENDER_FRAMES:
        if r >= trim:
            return r
    raise ValueError(f"trim_frames {trim} ยาวเกิน {RENDER_FRAMES[-1]} เฟรม")


# ============================================================================= Drive file IO
class DriveIO:
    """อ่าน/เขียนไฟล์ในโฟลเดอร์ RMB_AutoFlow ผ่าน Drive for desktop

    - path ทุกตัวเป็น path สัมพัทธ์จากโฟลเดอร์โปรเจกต์ (ใช้ /) แล้วแปลงเป็น path ของ Windows ที่นี่
    - เขียนเป็น ชื่อ.part ก่อนแล้ว os.replace (ผู้อ่านทุกตัวข้ามไฟล์ .part)
    """

    def __init__(self, cfg: Config):
        self.cfg = cfg

    def project_dir(self, project_id: str) -> Path:
        if not PROJECT_RE.match(project_id or ""):
            raise JobError("BAD_INPUT", f"project_id ไม่ถูกรูปแบบ: {project_id!r}")
        return self.cfg.rmb_root / "Projects" / project_id

    def abs(self, project_id: str, rel: str) -> Path:
        rel = rel.replace("\\", "/")
        if rel.startswith("/") or ".." in rel.split("/") or ":" in rel:
            raise JobError("BAD_INPUT", f"path ไม่ปลอดภัย: {rel!r}")
        return self.project_dir(project_id).joinpath(*rel.split("/"))

    def wait_for(self, path: Path, timeout_s: int | None = None, min_bytes: int = 1,
                 expect_bytes: int | None = None) -> Path:
        """รอให้ไฟล์ซิงก์ลงเครื่องครบ (มีอยู่ ขนาดคงที่ 2 รอบติดกัน และไม่ใช่ .part)
        expect_bytes = ขนาดจริงที่ Colab บันทึกใน probe.bytes: รอจนตรง กันอ่านไฟล์ที่ Drive ซิงก์มาไม่ครบ"""
        timeout_s = self.cfg.drive_sync_timeout_s if timeout_s is None else timeout_s
        deadline = time.time() + timeout_s
        last = -1
        while time.time() < deadline:
            if path.is_file():
                size = path.stat().st_size
                if size >= min_bytes and size == last and (not expect_bytes or size == expect_bytes):
                    return path
                last = size
            time.sleep(1.5)
        extra = f" (ขนาด {last} ไม่ตรง {expect_bytes} ไบต์)" if expect_bytes and last >= 0 else ""
        raise JobError("DRIVE_SYNC", f"ไฟล์ยังไม่ซิงก์ลง NUC ภายใน {timeout_s} วินาที: {path}{extra}")

    def read_json(self, path: Path) -> Any:
        with open(path, "r", encoding="utf-8-sig") as fh:
            return json.load(fh)

    def write_bytes_atomic(self, dest: Path, data: bytes) -> None:
        dest.parent.mkdir(parents=True, exist_ok=True)
        part = dest.with_name(dest.name + ".part")
        with open(part, "wb") as fh:
            fh.write(data)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(part, dest)

    def copy_atomic(self, src: Path, dest: Path) -> None:
        dest.parent.mkdir(parents=True, exist_ok=True)
        part = dest.with_name(dest.name + ".part")
        shutil.copyfile(src, part)
        os.replace(part, dest)

    def write_json_atomic(self, dest: Path, obj: Any) -> str:
        text = dump_json(obj)
        self.write_bytes_atomic(dest, text.encode("utf-8"))
        return text


# ============================================================================= errors
class JobError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


# ============================================================================= Broker client
class Broker:
    """เรียก State Broker (Apps Script Web App) พร้อม retry และ outbox เมื่อเรียกไม่ได้"""

    MUTATING = {"patch", "transition", "set_stage", "enqueue", "job_done"}

    def __init__(self, cfg: Config, drive: DriveIO):
        self.cfg = cfg
        self.drive = drive
        self.session = requests.Session()

    @property
    def enabled(self) -> bool:
        return bool(self.cfg.broker_url and self.cfg.broker_token)

    def call(self, action: str, args: dict | None = None, key: str | None = None, retries: int = 3) -> dict:
        if not self.enabled:
            raise JobError("CONFIG", "ยังไม่ได้ตั้ง BROKER_URL / BROKER_TOKEN")
        last_err = None
        for attempt in range(retries):
            body = {"token": self.cfg.broker_token, "action": action, "args": args or {}, "key": key}
            if self.cfg.broker_secret:  # ชั้นที่สองของ Broker v1.2 (กัน replay)
                ts = int(time.time())
                body["ts"] = ts
                body["sig"] = hmac.new(self.cfg.broker_secret.encode(), f"{ts}.{action}.{key or ''}".encode(), hashlib.sha256).hexdigest()
            try:
                r = self.session.post(self.cfg.broker_url, data=json.dumps(body, ensure_ascii=False).encode("utf-8"),
                                      headers={"Content-Type": "application/json"}, timeout=60, allow_redirects=True)
                r.raise_for_status()
                out = r.json()
                if out.get("ok"):
                    return out
                if out.get("code") in ("BUSY", "INTERNAL"):
                    last_err = JobError("BROKER", f"{out.get('code')}: {out.get('error')}")
                else:
                    raise JobError(out.get("code") or "BROKER", out.get("error") or "Broker ปฏิเสธคำขอ")
            except (requests.RequestException, ValueError) as e:
                last_err = JobError("BROKER", f"เรียก Broker ไม่ได้: {e}")
            time.sleep(2 * (2 ** attempt))
        raise last_err  # type: ignore[misc]

    def call_or_outbox(self, action: str, args: dict, key: str) -> dict:
        """คำขอที่เปลี่ยนข้อมูล: ถ้า Broker ล่ม เขียนเหตุการณ์ลง _System/events/ ให้ n8n นำเข้าทีหลัง"""
        try:
            return self.call(action, args, key)
        except JobError as e:
            if e.code != "BROKER" or action not in self.MUTATING:
                raise
            self.write_outbox(action, args, key)
            log.warning("Broker ล่ม เขียน outbox แทน: %s %s", action, key)
            return {"ok": True, "outbox": True, "data": None}

    def write_outbox(self, action: str, args: dict, key: str) -> Path:
        ts = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
        slug = re.sub(r"[^A-Za-z0-9_-]+", "_", key)[:60]
        dest = self.cfg.rmb_root / "_System" / "events" / f"{ts}_nuc_{slug}.json"
        self.drive.write_json_atomic(dest, {"actor": "nuc_worker", "action": action, "key": key, "args": args})
        return dest

    def get_manifest(self, project_id: str) -> dict:
        """อ่าน manifest จาก Broker (ล่าสุดเสมอ) ถ้าเรียกไม่ได้ใช้ไฟล์บน Drive แทน (อาจเก่ากว่าเล็กน้อย)"""
        try:
            return self.call("get_manifest", {"project_id": project_id})["data"]
        except JobError as e:
            if e.code not in ("BROKER", "CONFIG"):
                raise
            path = self.drive.project_dir(project_id) / "manifest.json"
            log.warning("อ่าน manifest จากไฟล์ Drive แทน Broker: %s", e.message)
            return self.drive.read_json(self.drive.wait_for(path, 60))

    def patch(self, project_id: str, ops: list[dict], key: str) -> dict:
        return self.call_or_outbox("patch", {"project_id": project_id, "ops": ops}, key)


# ============================================================================= ffmpeg helpers
class FF:
    def __init__(self, cfg: Config):
        self.cfg = cfg

    def run(self, args: list[str], timeout: int = 3600) -> subprocess.CompletedProcess:
        cmd = [self.cfg.ffmpeg, "-hide_banner", "-loglevel", "error", "-y"] + args
        log.debug("ffmpeg %s", " ".join(cmd))
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
        if p.returncode != 0:
            raise JobError("FFMPEG", (p.stderr or p.stdout or "ffmpeg error")[-2000:])
        return p

    def probe(self, path: Path) -> dict:
        cmd = [self.cfg.ffprobe, "-v", "error", "-print_format", "json", "-show_streams", "-show_format", str(path)]
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        if p.returncode != 0:
            raise JobError("FFPROBE", p.stderr[-1000:])
        return json.loads(p.stdout)

    def video_probe(self, path: Path) -> dict:
        """probe ตาม schema: width, height, fps, frames, duration_s, has_audio, bytes"""
        info = self.probe(path)
        v = next((s for s in info["streams"] if s.get("codec_type") == "video"), None)
        if not v:
            raise JobError("FFPROBE", f"ไม่มี video stream: {path}")
        num, den = (v.get("avg_frame_rate") or v.get("r_frame_rate") or "24/1").split("/")
        fps = float(num) / float(den) if float(den) else 24.0
        dur = float(v.get("duration") or info["format"].get("duration") or 0)
        frames = int(v.get("nb_frames") or 0) or int(round(dur * fps))
        return {"width": int(v["width"]), "height": int(v["height"]), "fps": round(fps, 3), "frames": frames,
                "duration_s": round(dur, 3), "has_audio": any(s.get("codec_type") == "audio" for s in info["streams"]),
                "bytes": path.stat().st_size}

    def audio_info(self, path: Path) -> dict:
        info = self.probe(path)
        a = next((s for s in info["streams"] if s.get("codec_type") == "audio"), None)
        if not a:
            raise JobError("BAD_INPUT", f"ไฟล์ไม่มีเสียง: {path}")
        return {"codec": a.get("codec_name", "unknown"), "sample_rate": int(a.get("sample_rate", 0)),
                "channels": int(a.get("channels", 0)), "duration_s": float(info["format"].get("duration") or a.get("duration") or 0)}

    def decode_wav(self, src: Path, dest: Path) -> None:
        """แปลงทุกฟอร์แมตเป็น WAV PCM16 48 kHz stereo (ฐานเดียวกันทุกการคำนวณ)"""
        self.run(["-i", str(src), "-vn", "-ac", "2", "-ar", str(SAMPLE_RATE), "-c:a", "pcm_s16le", str(dest)])

    def extract_frame(self, video: Path, at_s: float, dest: Path, width: int) -> None:
        self.run(["-ss", f"{max(0.0, at_s):.3f}", "-i", str(video), "-frames:v", "1",
                  "-vf", f"scale={width}:-2:flags=lanczos", "-q:v", "3", str(dest)])

    def version(self) -> str:
        p = subprocess.run([self.cfg.ffmpeg, "-version"], capture_output=True, text=True, timeout=30)
        return (p.stdout.splitlines() or ["?"])[0]


# ============================================================================= audio analysis + slicing
@dataclass
class AudioFeatures:
    duration_s: float
    total_frames: int
    bpm: float
    beats_s: list[float]
    downbeats_s: list[float]
    vocal_energy: np.ndarray          # ต่อเฟรมวิดีโอ (0-1)
    vocal_from_stem: bool


def load_stereo(path: Path) -> np.ndarray:
    data, sr = sf.read(str(path), dtype="int16", always_2d=True)
    if sr != SAMPLE_RATE:
        raise JobError("BAD_INPUT", f"คาดว่า {SAMPLE_RATE} Hz แต่ได้ {sr}")
    if data.shape[1] == 1:
        data = np.repeat(data, 2, axis=1)
    return data[:, :2]


def frame_energy(samples: np.ndarray, total_frames: int) -> np.ndarray:
    """RMS ต่อเฟรมวิดีโอ (2000 ตัวอย่าง) normalize ด้วย percentile 95 ให้อยู่ราว 0-1"""
    mono = samples.astype(np.float32).mean(axis=1) / 32768.0
    need = total_frames * SAMPLES_PER_FRAME
    if mono.shape[0] < need:
        mono = np.pad(mono, (0, need - mono.shape[0]))
    blocks = mono[:need].reshape(total_frames, SAMPLES_PER_FRAME)
    rms = np.sqrt((blocks ** 2).mean(axis=1) + 1e-12)
    ref = float(np.percentile(rms, 95)) or 1e-6
    return np.clip(rms / ref, 0.0, 1.5)


def analyze_audio(master_wav: Path, vocal_wav: Path | None) -> AudioFeatures:
    import librosa  # import ช้า จึงโหลดเมื่อใช้

    samples = load_stereo(master_wav)
    duration = samples.shape[0] / SAMPLE_RATE
    total_frames = int(math.floor(duration * FPS + 1e-6))
    y, sr = librosa.load(str(master_wav), sr=22050, mono=True)
    onset = librosa.onset.onset_strength(y=y, sr=sr)
    tempo, beat_frames = librosa.beat.beat_track(onset_envelope=onset, sr=sr)
    bpm = float(np.atleast_1d(tempo)[0]) if np.size(tempo) else 0.0
    beats = librosa.frames_to_time(beat_frames, sr=sr)
    beats_s = [round(float(b), 3) for b in beats if b < duration]
    # จุดลงห้อง: เลือกเฟสของบีตทุก 4 บีตที่พลังงาน onset รวมสูงสุด
    downbeats_s: list[float] = []
    if len(beat_frames) >= 4:
        strengths = onset[np.clip(beat_frames, 0, len(onset) - 1)]
        phase = int(np.argmax([strengths[p::4].sum() for p in range(4)]))
        downbeats_s = [beats_s[i] for i in range(phase, len(beats_s), 4)]
    if not bpm or bpm < 30:
        bpm = 60.0 * (len(beats_s) - 1) / (beats_s[-1] - beats_s[0]) if len(beats_s) > 2 else 120.0
    bpm = float(min(260.0, max(30.0, bpm)))
    if vocal_wav is not None:
        energy = frame_energy(load_stereo(vocal_wav), total_frames)
    else:
        energy = frame_energy(samples, total_frames)
    return AudioFeatures(duration, total_frames, round(bpm, 1), beats_s, downbeats_s, energy, vocal_wav is not None)


def _dist_to_marks(total: int, marks_frames: list[int]) -> np.ndarray:
    """ระยะ (เฟรม) จากแต่ละตำแหน่ง 0..total ถึง mark ที่ใกล้ที่สุด"""
    pos = np.arange(total + 1)
    if not marks_frames:
        return np.full(total + 1, 9999.0)
    m = np.array(sorted(marks_frames))
    idx = np.searchsorted(m, pos)
    left = m[np.clip(idx - 1, 0, len(m) - 1)]
    right = m[np.clip(idx, 0, len(m) - 1)]
    return np.minimum(np.abs(pos - left), np.abs(right - pos)).astype(float)


def plan_cuts(total_frames: int, energy: np.ndarray, beats_f: list[int], downbeats_f: list[int],
              sections_f: list[int], weights: dict | None = None) -> list[tuple[int, int, str]]:
    """เลือกจุดตัดบนกริดเฟรมทั้งเพลงด้วย dynamic programming

    ทุกท่อนยาว MIN_FRAMES-MAX_FRAMES (ท่อนสุดท้าย LAST_MIN_FRAMES-MAX_FRAMES) ใกล้ TARGET_FRAMES มากที่สุด
    และจุดตัดตกที่เสียงร้องเบา (หายใจ), จุดลงห้อง, บีต และไม่คร่อมขอบท่อนเพลง
    คืน [(start_frame, trim_frames, cut_reason)]
    """
    w = dict(DEFAULT_WEIGHTS)
    w.update(weights or {})
    n = total_frames
    if n < LAST_MIN_FRAMES:
        raise JobError("BAD_INPUT", f"เสียงสั้นเกินไป ({n} เฟรม)")
    if n <= MAX_FRAMES:
        return [(0, n, "end_of_audio")]
    # ต้นทุนของจุดตัดที่เฟรม f (ใช้พลังงานเฉลี่ยรอบจุดตัด 4 เฟรม)
    e = np.concatenate([energy, energy[-1:]]) if len(energy) else np.zeros(n + 1)
    win = np.convolve(e, np.ones(4) / 4.0, mode="same")[: n + 1]
    d_beat = _dist_to_marks(n, beats_f)
    d_down = _dist_to_marks(n, downbeats_f)
    d_sec = _dist_to_marks(n, sections_f)
    cut_cost = (w["vocal_energy"] * np.clip(win, 0, 1.5)
                + w["beat"] * np.minimum(1.0, d_beat / 6.0)
                + w["downbeat"] * np.minimum(1.0, d_down / 12.0))
    if sections_f:  # ดึงจุดตัดให้ตรงขอบท่อนเพลงพอดี (ไม่ใช่แค่ใกล้ ๆ)
        cut_cost = cut_cost + 0.5 * w["section"] * np.minimum(1.0, d_sec / 12.0)
    # จำนวนขอบท่อนเพลงสะสม: ขอบที่อยู่ลึกในท่อน (ห่างปลายทั้งสองเกิน 12 เฟรม) = cum[b-13] - cum[a+12]
    marks = np.zeros(n + 1, dtype=np.int32)
    for sfr in sections_f:
        if 0 < sfr < n:
            marks[sfr] += 1
    cum = np.cumsum(marks)

    def seg_cost(a: int, b: int) -> float:
        c = w["length"] * ((b - a - TARGET_FRAMES) / 24.0) ** 2
        hi, lo_ = b - 13, a + 12
        if hi > lo_:
            c += w["section"] * float(cum[hi] - cum[lo_])
        return c

    INF = float("inf")
    best = np.full(n + 1, INF)
    back = np.full(n + 1, -1, dtype=int)
    best[0] = 0.0
    for f in range(MIN_FRAMES, n + 1):
        is_end = f == n
        lo = LAST_MIN_FRAMES if is_end else MIN_FRAMES
        bc = 0.0 if is_end else cut_cost[f]
        for length in range(lo, MAX_FRAMES + 1):
            a = f - length
            if a < 0:
                break
            if best[a] == INF:
                continue
            if a != 0 and a < MIN_FRAMES:
                continue
            c = best[a] + seg_cost(a, f) + bc
            if c < best[f]:
                best[f] = c
                back[f] = a
    if best[n] == INF:
        raise JobError("BAD_INPUT", f"หาจุดตัดไม่ได้สำหรับความยาว {n} เฟรม")
    bounds = [n]
    while bounds[-1] > 0:
        bounds.append(int(back[bounds[-1]]))
    bounds.reverse()
    out = []
    for a, b in zip(bounds, bounds[1:]):
        if b == n:
            reason = "end_of_audio"
        elif d_sec[b] <= 2:
            reason = "section_boundary"
        elif win[b] < BREATH_LEVEL:
            reason = "breath"
        elif d_down[b] <= 2:
            reason = "downbeat"
        elif d_beat[b] <= 2:
            reason = "beat"
        else:
            reason = "length"
        out.append((a, b - a, reason))
    return out


def plan_cuts_from_storyboard(storyboard: dict, total_frames: int) -> list[tuple[int, int, str]]:
    """ละคร: ใช้เลขเฟรมของ storyboard ตรง ๆ (เสียงพากย์ถูกวางให้พอดีช่องอยู่แล้ว)"""
    out = []
    for s in storyboard["shots"]:
        out.append((s["start_frame"], s["trim_frames"], "length"))
    end = out[-1][0] + out[-1][1] if out else 0
    if end != total_frames:
        raise JobError("VALIDATION", f"เสียงพากย์ยาว {total_frames} เฟรม แต่ storyboard รวม {end} เฟรม")
    out[-1] = (out[-1][0], out[-1][1], "end_of_audio")
    return out


def breath_regions(energy: np.ndarray, min_frames: int = 3) -> list[dict]:
    regions, start = [], None
    for i, v in enumerate(list(energy) + [1.0]):
        if v < BREATH_LEVEL and start is None:
            start = i
        elif v >= BREATH_LEVEL and start is not None:
            if i - start >= min_frames:
                regions.append({"start_s": f2s(start), "end_s": f2s(i)})
            start = None
    return regions[:2000]


def snap_sections(analysis: dict | None, downbeats_s: list[float], duration_s: float) -> list[dict]:
    """ขยับขอบท่อนจาก Gemini ไปที่จุดลงห้องที่ใกล้ที่สุด (ไม่เกิน 1.5 วินาที) แล้วแปลงเป็นเฟรม"""
    if not analysis or not analysis.get("sections"):
        return []
    secs = []
    db = np.array(downbeats_s) if downbeats_s else np.array([])
    for s in analysis["sections"]:
        t = float(s["start_s"])
        if len(db):
            j = int(np.argmin(np.abs(db - t)))
            if abs(db[j] - t) <= 1.5:
                t = float(db[j])
        secs.append({"section_id": s["section_id"], "start_f": int(round(t * FPS)), "has_vocal": s.get("has_vocal", True)})
    secs[0]["start_f"] = 0
    for a, b in zip(secs, secs[1:]):
        if b["start_f"] <= a["start_f"]:
            b["start_f"] = a["start_f"] + 1
    total = int(math.floor(duration_s * FPS + 1e-6))
    for i, s in enumerate(secs):
        s["end_f"] = secs[i + 1]["start_f"] if i + 1 < len(secs) else total
    return secs


# ============================================================================= contact sheet (3x3)
def load_font(cfg: Config, size: int) -> ImageFont.ImageFont:
    candidates = [cfg.font_path, r"C:\Windows\Fonts\LeelawUI.ttf", r"C:\Windows\Fonts\tahoma.ttf",
                  r"C:\Windows\Fonts\arial.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
                  "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"]
    for c in candidates:
        if c and Path(c).is_file():
            try:
                return ImageFont.truetype(c, size)
            except OSError:
                continue
    return ImageFont.load_default()


def save_jpeg_under(img: Image.Image, dest: Path, max_bytes: int) -> int:
    """บันทึก JPEG โดยลดคุณภาพทีละขั้นจนขนาดไม่เกิน max_bytes"""
    import io

    rgb = img.convert("RGB")
    for q in (85, 80, 75, 70, 65, 60, 55, 50, 45, 40):
        buf = io.BytesIO()
        rgb.save(buf, "JPEG", quality=q, optimize=True, progressive=True)
        if buf.tell() <= max_bytes:
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(buf.getvalue())
            return buf.tell()
    # ยังใหญ่เกิน: ย่อภาพลงแล้วลองใหม่
    smaller = rgb.resize((int(rgb.width * 0.8), int(rgb.height * 0.8)), Image.LANCZOS)
    return save_jpeg_under(smaller, dest, max_bytes)


def draw_contact_sheet(cfg: Config, cells: list[dict], aspect: str, title: str) -> Image.Image:
    """cells: [{number, label, image: PIL.Image|None, flag: None|'warn'|'bad', note}] สูงสุด 9 ช่อง"""
    margin, gap, header = 8, 8, 44
    cols = 3
    rows = max(1, math.ceil(len(cells) / cols))
    cell_w = (cfg.grid_width - 2 * margin - (cols - 1) * gap) // cols
    cell_h = int(round(cell_w * (480 / 864 if aspect == "16:9" else 864 / 480)))
    height = header + margin + rows * cell_h + (rows - 1) * gap + margin
    sheet = Image.new("RGB", (cfg.grid_width, height), (16, 18, 24))
    d = ImageDraw.Draw(sheet)
    f_title = load_font(cfg, 20)
    f_num = load_font(cfg, max(18, cell_w // 9))
    f_small = load_font(cfg, 14)
    d.text((margin, 12), title, fill=(235, 235, 240), font=f_title)
    for i, c in enumerate(cells):
        r, k = divmod(i, cols)
        x = margin + k * (cell_w + gap)
        y = header + margin + r * (cell_h + gap)
        if c.get("image") is not None:
            im = c["image"].convert("RGB")
            im = im.resize((cell_w, cell_h), Image.LANCZOS)
            sheet.paste(im, (x, y))
        else:
            d.rectangle([x, y, x + cell_w - 1, y + cell_h - 1], fill=(48, 50, 58))
            d.text((x + 12, y + cell_h // 2 - 8), "pending", fill=(170, 170, 180), font=f_small)
        color = {"bad": (230, 40, 50), "warn": (245, 170, 20)}.get(c.get("flag") or "", None)
        if color:
            for t in range(4):
                d.rectangle([x + t, y + t, x + cell_w - 1 - t, y + cell_h - 1 - t], outline=color)
        num = f"#{c['number']:02d}"
        tb = d.textbbox((0, 0), num, font=f_num)
        bw, bh = tb[2] - tb[0] + 14, tb[3] - tb[1] + 12
        d.rectangle([x, y, x + bw, y + bh], fill=color or (0, 0, 0))
        d.text((x + 7, y + 4), num, fill=(255, 255, 255), font=f_num)
        lab = c.get("label") or ""
        if lab:
            lb = d.textbbox((0, 0), lab, font=f_small)
            lw = lb[2] - lb[0] + 10
            d.rectangle([x + cell_w - lw, y + cell_h - 22, x + cell_w, y + cell_h], fill=(0, 0, 0))
            d.text((x + cell_w - lw + 5, y + cell_h - 20), lab, fill=(220, 220, 220), font=f_small)
        if color:
            d.text((x + bw + 6, y + 4), "!", fill=color, font=f_num)
    return sheet


# ============================================================================= image proxy signing
def sign_path(secret: str, project_id: str, rel: str, exp: int) -> str:
    msg = f"{project_id}/{rel}|{exp}".encode("utf-8")
    return hmac.new(secret.encode("utf-8"), msg, hashlib.sha256).hexdigest()[:40]


def signed_url(cfg: Config, project_id: str, rel: str, ttl_days: int | None = None) -> str:
    exp = int(time.time()) + int((ttl_days or cfg.image_ttl_days) * 86400)
    sig = sign_path(cfg.image_secret, project_id, rel, exp)
    from urllib.parse import quote

    return f"{cfg.public_base_url}/img/{project_id}/{quote(rel)}?exp={exp}&sig={sig}"


# ============================================================================= jobs
@dataclass
class Job:
    job_id: str
    kind: str
    args: dict
    key: str
    status: str = "queued"          # queued | running | done | failed
    created_at: str = field(default_factory=now_iso)
    started_at: str | None = None
    finished_at: str | None = None
    result: dict | None = None
    error: dict | None = None

    def public(self) -> dict:
        return {"job_id": self.job_id, "kind": self.kind, "key": self.key, "status": self.status,
                "project_id": self.args.get("project_id"), "created_at": self.created_at,
                "started_at": self.started_at, "finished_at": self.finished_at, "result": self.result, "error": self.error}


class JobStore:
    """เก็บสถานะงานของ NUC ไว้บนดิสก์ของ NUC (ไม่ใช่ NAS) เพื่อกันงานซ้ำด้วย idempotency key ข้ามการรีสตาร์ท"""

    def __init__(self, path: Path, keep: int = 500):
        self.path = path
        self.keep = keep
        self.lock = threading.Lock()
        self.jobs: dict[str, Job] = {}
        if path.is_file():
            try:
                for d in json.loads(path.read_text(encoding="utf-8")):
                    j = Job(**d)
                    if j.status in ("queued", "running"):
                        j.status, j.error = "failed", {"code": "RESTARTED", "message": "NUC รีสตาร์ทระหว่างทำงาน ส่งงานใหม่ด้วย key ใหม่"}
                    self.jobs[j.job_id] = j
            except (ValueError, TypeError):
                log.warning("อ่าน jobs.json ไม่ได้ เริ่มใหม่")

    def by_key(self, key: str) -> Job | None:
        with self.lock:
            return next((j for j in self.jobs.values() if j.key == key), None)

    def add(self, job: Job) -> None:
        with self.lock:
            self.jobs[job.job_id] = job
            self._save()

    def update(self, job: Job) -> None:
        with self.lock:
            self.jobs[job.job_id] = job
            self._save()

    def get(self, job_id: str) -> Job | None:
        with self.lock:
            return self.jobs.get(job_id)

    def _save(self) -> None:
        items = sorted(self.jobs.values(), key=lambda j: j.created_at)[-self.keep:]
        self.jobs = {j.job_id: j for j in items}
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps([j.__dict__ for j in items], ensure_ascii=False, indent=1), encoding="utf-8")
        os.replace(tmp, self.path)


class Worker:
    """ตัวทำงานทั้งหมดของ NUC (เรียกจาก HTTP หรือ CLI)"""

    def __init__(self, cfg: Config):
        self.cfg = cfg
        self.drive = DriveIO(cfg)
        self.ff = FF(cfg)
        self.broker = Broker(cfg, self.drive)
        self.store = JobStore(cfg.work_dir / "jobs.json")
        self.q: "queue.Queue[str]" = queue.Queue()
        self.handlers: dict[str, Callable[[dict, str], dict]] = {
            "slice_audio": self.job_slice_audio,
            "build_voice_master": self.job_build_voice_master,
            "contact_sheet": self.job_contact_sheet,
            "ref_previews": self.job_ref_previews,
            "assemble": self.job_assemble,
            "cleanup": self.job_cleanup,
            "take_qc": self.job_take_qc,
        }
        self._thread: threading.Thread | None = None

    # ------------------------------------------------------------------ queue
    def submit(self, kind: str, args: dict, key: str) -> tuple[Job, bool]:
        if kind not in self.handlers:
            raise JobError("BAD_INPUT", f"ไม่รู้จักงาน {kind}")
        if not key or not re.match(r"^[A-Za-z0-9][A-Za-z0-9:._-]{7,127}$", key):
            raise JobError("BAD_INPUT", "ต้องมี idempotency key 8-128 ตัว (A-Z a-z 0-9 : . _ -)")
        old = self.store.by_key(key)
        if old and old.status != "failed":
            return old, True
        if old:  # งานเดิมล้ม: ส่ง key เดิมซ้ำ = ลองใหม่ (n8n ไม่ต้องสร้าง key ใหม่)
            old.key = f"{key}#retry-{old.job_id}"
            self.store.update(old)
        job = Job(job_id="N" + datetime.now(TZ_BKK).strftime("%Y%m%d%H%M%S") + "-" + uuid.uuid4().hex[:6],
                  kind=kind, args=args, key=key)
        self.store.add(job)
        self.q.put(job.job_id)
        return job, False

    def start(self) -> None:
        if self._thread is None:
            self._thread = threading.Thread(target=self._loop, name="nuc-jobs", daemon=True)
            self._thread.start()

    def _loop(self) -> None:
        while True:
            job_id = self.q.get()
            job = self.store.get(job_id)
            if job is None:
                continue
            self.run_job(job)

    def run_job(self, job: Job) -> Job:
        job.status, job.started_at = "running", now_iso()
        self.store.update(job)
        log.info("เริ่มงาน %s %s %s", job.job_id, job.kind, job.args.get("project_id"))
        try:
            job.result = self.handlers[job.kind](job.args, job.key)
            job.status = "done"
        except JobError as e:
            job.status, job.error = "failed", {"code": e.code, "message": e.message}
            log.error("งาน %s ล้ม: %s %s", job.job_id, e.code, e.message)
        except Exception as e:  # noqa: BLE001
            job.status, job.error = "failed", {"code": "UNKNOWN", "message": f"{e}\n{traceback.format_exc()[-1500:]}"}
            log.exception("งาน %s ล้ม", job.job_id)
        job.finished_at = now_iso()
        self.store.update(job)
        self.callback(job)
        return job

    def callback(self, job: Job) -> None:
        """แจ้งผลกลับ n8n (ลายเซ็นเดียวกับคำขอขาเข้า) retry 3 ครั้ง ถ้ายังไม่ได้ n8n ดูผลได้จาก GET /jobs/<id>"""
        if not self.cfg.n8n_callback_url:
            return
        body = json.dumps(job.public(), ensure_ascii=False).encode("utf-8")
        ts = str(int(time.time()))
        sig = hmac.new(self.cfg.shared_secret.encode(), ts.encode() + b"." + body, hashlib.sha256).hexdigest()
        headers = {"Content-Type": "application/json", "X-RMB-Timestamp": ts, "X-RMB-Signature": sig,
                   "X-RMB-Idempotency-Key": f"nuc-callback:{job.job_id}"}
        for attempt in range(3):
            try:
                r = requests.post(self.cfg.n8n_callback_url, data=body, headers=headers, timeout=30)
                if r.status_code < 300:
                    return
                log.warning("callback n8n ได้ %s", r.status_code)
            except requests.RequestException as e:
                log.warning("callback n8n ไม่สำเร็จ: %s", e)
            time.sleep(3 * (2 ** attempt))

    # ------------------------------------------------------------------ helpers
    def tmpdir(self, prefix: str) -> Path:
        p = Path(tempfile.mkdtemp(prefix=prefix, dir=self.cfg.work_dir))
        return p

    def cache_path(self, project_id: str, rel: str) -> Path:
        return self.cfg.work_dir / "cache" / project_id / Path(*rel.split("/"))

    def publish_image(self, project_id: str, rel: str, local: Path) -> None:
        """เก็บรูปใน cache ของ NUC (ให้ proxy เสิร์ฟเร็ว) และคัดลอกขึ้น Drive"""
        cache = self.cache_path(project_id, rel)
        cache.parent.mkdir(parents=True, exist_ok=True)
        if local.resolve() != cache.resolve():
            shutil.copyfile(local, cache)
        self.drive.copy_atomic(cache, self.drive.abs(project_id, rel))

    # ------------------------------------------------------------------ job: slice_audio
    def job_slice_audio(self, a: dict, key: str) -> dict:
        """args: {project_id, source_path: "01_Input/xxx.wav", analysis: {...Gemini...}|null,
                  kind: "master_song"|"voiceover_tts", grid: "auto"|"storyboard", separate_vocals: bool|null}"""
        pid = a["project_id"]
        kind = a.get("kind", "master_song")
        grid = a.get("grid", "auto" if kind == "master_song" else "storyboard")
        src_rel = a["source_path"]
        if not re.match(r"^01_Input/[^/\\:*?\"<>|]+\.(mp3|wav|flac|m4a)$", src_rel):
            raise JobError("BAD_INPUT", "source_path ต้องเป็นไฟล์เสียงใน 01_Input/")
        src = self.drive.wait_for(self.drive.abs(pid, src_rel))
        tmp = self.tmpdir("slice_")
        try:
            master = tmp / "master.wav"
            self.ff.decode_wav(src, master)
            info = self.ff.audio_info(src)
            vocal_full = None
            sep = (a.get("separate_vocals") if a.get("separate_vocals") is not None
                   else self.cfg.vocal_separation == "demucs") and kind == "master_song"
            if sep:
                vocal_full = self.separate_vocals(master, tmp)
            feats = analyze_audio(master, vocal_full)
            analysis = a.get("analysis")
            secs = snap_sections(analysis, feats.downbeats_s, feats.duration_s)
            if grid == "storyboard":
                sb = self.drive.read_json(self.drive.wait_for(self.drive.abs(pid, "02_Storyboard/storyboard.json")))
                cuts = plan_cuts_from_storyboard(sb, feats.total_frames)
            else:
                cuts = plan_cuts(feats.total_frames, feats.vocal_energy,
                                 [int(round(b * FPS)) for b in feats.beats_s],
                                 [int(round(b * FPS)) for b in feats.downbeats_s],
                                 [s["start_f"] for s in secs[1:]], self.cfg.weights)
            samples = load_stereo(master)
            vsamples = load_stereo(vocal_full) if vocal_full else None
            lyrics = (analysis or {}).get("lyrics_lines", [])
            out_dir = tmp / "chunks"
            out_dir.mkdir()
            chunks = []
            for i, (start_f, trim, reason) in enumerate(cuts, start=1):
                sid = f"S{i:02d}"
                s0, s1 = start_f * SAMPLES_PER_FRAME, (start_f + trim) * SAMPLES_PER_FRAME
                piece = samples[s0:s1]
                if piece.shape[0] < s1 - s0:
                    piece = np.pad(piece, ((0, s1 - s0 - piece.shape[0]), (0, 0)))
                wav = out_dir / f"{sid}.wav"
                sf.write(str(wav), piece, SAMPLE_RATE, subtype="PCM_16")
                e = feats.vocal_energy[start_f:start_f + trim]
                vocal_ratio = round(float((e >= VOCAL_LEVEL).mean()) if len(e) else 0.0, 2)
                if not feats.vocal_from_stem and analysis and analysis.get("vocal_segments"):
                    a0, a1 = f2s(start_f), f2s(start_f + trim)
                    ov = sum(max(0.0, min(a1, v["end_s"]) - max(a0, v["start_s"])) for v in analysis["vocal_segments"])
                    vocal_ratio = round(min(1.0, ov / max(a1 - a0, 1e-6)), 2)
                vocal_rel = None
                if vsamples is not None and vocal_ratio > 0:
                    vp = vsamples[s0:s1]
                    if vp.shape[0] < s1 - s0:
                        vp = np.pad(vp, ((0, s1 - s0 - vp.shape[0]), (0, 0)))
                    sf.write(str(out_dir / f"{sid}_vocal.wav"), vp, SAMPLE_RATE, subtype="PCM_16")
                    vocal_rel = f"04_Chunks/audio_6s/{sid}_vocal.wav"
                mid = start_f + trim / 2
                sec_id = next((s["section_id"] for s in secs if s["start_f"] <= mid < s["end_f"]), None)
                a0, a1 = f2s(start_f), f2s(start_f + trim)
                if kind == "voiceover_tts":
                    label = "DIALOGUE" if vocal_ratio >= 0.10 else "B-ROLL"
                else:
                    label = "VOCAL" if vocal_ratio >= VOCAL_RATIO_FOR_LABEL else "B-ROLL"
                rf = render_frames_for(trim) if trim >= 1 else RENDER_FRAMES[0]
                chunks.append({
                    "shot_id": sid, "index": i, "start_frame": start_f, "trim_frames": trim, "render_frames": rf,
                    "k": (rf - 5) // 17, "start_s": a0, "end_s": a1, "duration_s": f2s(trim),
                    "path": f"04_Chunks/audio_6s/{sid}.wav", "vocal_path": vocal_rel, "sha256": sha256_file(wav),
                    "cut_reason": reason, "section_id": sec_id, "has_vocal": vocal_ratio > 0, "vocal_ratio": vocal_ratio,
                    "lyrics_line_nos": [l["line_no"] for l in lyrics if l["start_s"] < a1 and l["end_s"] > a0],
                    "suggested_label": label,
                })
            # ไฟล์ audio_map ฉบับใหม่ (NUC เป็นผู้เขียนคนเดียว)
            am_path = self.drive.abs(pid, "02_Storyboard/audio_map.json")
            old_rev = 0
            if am_path.is_file():
                try:
                    old_rev = int(self.drive.read_json(am_path).get("rev", 0))
                except (ValueError, TypeError):
                    old_rev = 0
            src_sha = sha256_file(src)
            audio_map = {
                "schema": "rmb-autoflow/audio_map@1", "project_id": pid, "rev": old_rev + 1,
                "updated_at": now_iso(), "updated_by": "nuc_worker",
                "source": {"kind": kind, "path": src_rel, "sha256": src_sha, "duration_s": round(feats.duration_s, 3),
                           "sample_rate": info["sample_rate"] if info["sample_rate"] in (22050, 24000, 32000, 44100, 48000) else 48000,
                           "channels": min(2, max(1, info["channels"])), "codec": info["codec"]},
                "analysis": analysis,
                "timing": {"by": "nuc_worker", "analyzed_at": now_iso(), "library": "librosa " + _librosa_version(),
                           "bpm": feats.bpm, "beats_s": feats.beats_s[:3000], "downbeats_s": feats.downbeats_s[:1000],
                           "vocal_separation": "demucs" if vocal_full else "none",
                           "vocal_stem_path": "04_Chunks/audio_6s/vocals_full.wav" if vocal_full else None},
                "slicing": {"by": "nuc_worker", "sliced_at": now_iso(), "method": "frame_grid_dp", "fps": FPS,
                            "target_frames": TARGET_FRAMES, "min_frames": MIN_FRAMES, "max_frames": MAX_FRAMES,
                            "last_min_frames": LAST_MIN_FRAMES, "weights": self.cfg.weights,
                            "output_format": "wav_pcm_s16le_48000_stereo",
                            "breath_points": breath_regions(feats.vocal_energy)},
                "chunks": chunks,
            }
            validate_or_raise(audio_map, "audio_map.json")
            # คัดลอกท่อนเสียงขึ้น Drive ก่อน แล้วค่อยเขียน audio_map (ผู้อ่านจะไม่เห็น map ที่ชี้ไฟล์ที่ยังไม่มี)
            dest_dir = self.drive.abs(pid, "04_Chunks/audio_6s")
            dest_dir.mkdir(parents=True, exist_ok=True)
            for f in sorted(out_dir.iterdir()):
                self.drive.copy_atomic(f, dest_dir / f.name)
            if vocal_full:
                self.drive.copy_atomic(vocal_full, dest_dir / "vocals_full.wav")
            text = self.drive.write_json_atomic(am_path, audio_map)
            am_sha = hashlib.sha256(text.encode("utf-8")).hexdigest()
            media = {"path": src_rel, "sha256": src_sha, "duration_s": round(feats.duration_s, 3), "codec": info["codec"],
                     "sample_rate": audio_map["source"]["sample_rate"], "channels": audio_map["source"]["channels"],
                     "bytes": src.stat().st_size}
            self.broker.patch(pid, [
                {"path": "files.audio_map", "value": {"path": "02_Storyboard/audio_map.json", "rev": audio_map["rev"],
                                                      "sha256": am_sha, "approved_rev": None, "approved_sha256": None,
                                                      "updated_at": audio_map["updated_at"]}},
                {"path": "inputs.master_audio", "value": media},
            ], f"nuc:slice:{key}")
            return {"audio_map_rev": audio_map["rev"], "chunks": len(chunks), "bpm": feats.bpm,
                    "total_frames": feats.total_frames, "vocal_separation": audio_map["timing"]["vocal_separation"],
                    "labels": {lab: sum(1 for c in chunks if c["suggested_label"] == lab) for lab in ("VOCAL", "B-ROLL", "DIALOGUE")},
                    "trim_frames": [c["trim_frames"] for c in chunks]}
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def separate_vocals(self, master: Path, tmp: Path) -> Path | None:
        """แยกเสียงร้องด้วย Demucs (CPU) คืนไฟล์ vocals 48 kHz stereo หรือ None ถ้าทำไม่ได้"""
        out = tmp / "demucs"
        cmd = [sys.executable, "-m", "demucs", "--two-stems=vocals", "-n", self.cfg.demucs_model, "-d", "cpu",
               "-o", str(out), str(master)]
        try:
            p = subprocess.run(cmd, capture_output=True, text=True, timeout=3600)
        except (OSError, subprocess.TimeoutExpired) as e:
            log.warning("demucs ใช้ไม่ได้ (%s) ใช้เสียงรวมแทน", e)
            return None
        if p.returncode != 0:
            log.warning("demucs ล้ม ใช้เสียงรวมแทน: %s", p.stderr[-500:])
            return None
        found = list(out.rglob("vocals.wav"))
        if not found:
            return None
        vocals = tmp / "vocals_full.wav"
        self.ff.decode_wav(found[0], vocals)
        return vocals

    # ------------------------------------------------------------------ job: build_voice_master (ละคร)
    def job_build_voice_master(self, a: dict, key: str) -> dict:
        """args: {project_id, lines: [{shot_id, path: "01_Input/voice/S03.mp3", trim_head_s?, trim_tail_s?}],
                  lead_in_s: 0.12, tail_s: 0.2, auto_trim_silence: false}
        วางเสียงพากย์แต่ละบรรทัดในช่องเวลาของช็อตตาม storyboard (ไม่คร่อมช็อต) แล้วรวมเป็น 01_Input/voice_master.wav
        timing_mode = speech_driven: ตัดหัว/ท้ายตาม trim_head_s / trim_tail_s ของบรรทัด (หรือของช็อตใน storyboard)
        และถ้า auto_trim_silence = true + config features.enable_auto_silence_trim = true ตัดความเงียบหัว/ท้ายอัตโนมัติ
        ถ้าบรรทัดไหนยาวเกินช่อง คืน error พร้อมรายการ ให้ n8n ขอ Claude/Gemini แก้บทให้สั้นลง"""
        pid = a["project_id"]
        auto_trim = bool(a.get("auto_trim_silence")) and self.cfg.feature("enable_auto_silence_trim")
        trims: dict[str, dict] = {}
        lead = int(round(float(a.get("lead_in_s", 0.12)) * SAMPLE_RATE))
        tail = int(round(float(a.get("tail_s", 0.2)) * SAMPLE_RATE))
        sb = self.drive.read_json(self.drive.wait_for(self.drive.abs(pid, "02_Storyboard/storyboard.json")))
        shots = {s["shot_id"]: s for s in sb["shots"]}
        total = (sb["shots"][-1]["start_frame"] + sb["shots"][-1]["trim_frames"]) * SAMPLES_PER_FRAME
        mix = np.zeros((total, 2), dtype=np.float32)
        too_long, placed = [], []
        tmp = self.tmpdir("voice_")
        try:
            for ln in a.get("lines", []):
                sid = ln["shot_id"]
                if sid not in shots:
                    raise JobError("BAD_INPUT", f"ไม่มีช็อต {sid} ใน storyboard")
                s = shots[sid]
                src = self.drive.wait_for(self.drive.abs(pid, ln["path"]))
                wav = tmp / f"{sid}.wav"
                self.ff.decode_wav(src, wav)
                data = load_stereo(wav).astype(np.float32)
                head = ln.get("trim_head_s", s.get("trim_head_s"))
                tail_cut = ln.get("trim_tail_s", s.get("trim_tail_s"))
                data, info = trim_voice(data, head, tail_cut, auto_trim, self.cfg.silence_threshold_db,
                                        self.cfg.silence_keep_ms)
                if info["head_s"] or info["tail_s"]:
                    trims[sid] = info
                slot = s["trim_frames"] * SAMPLES_PER_FRAME
                if lead + data.shape[0] + tail > slot:
                    too_long.append({"shot_id": sid, "line_s": round(data.shape[0] / SAMPLE_RATE, 2),
                                     "slot_s": round(slot / SAMPLE_RATE, 2)})
                    continue
                at = s["start_frame"] * SAMPLES_PER_FRAME + lead
                mix[at:at + data.shape[0]] += data
                placed.append(sid)
            if too_long:
                raise JobError("VALIDATION", "บทพูดยาวเกินช่องเวลาของช็อต: " + json.dumps(too_long, ensure_ascii=False))
            out = tmp / "voice_master.wav"
            sf.write(str(out), np.clip(mix, -32768, 32767).astype(np.int16), SAMPLE_RATE, subtype="PCM_16")
            self.drive.copy_atomic(out, self.drive.abs(pid, "01_Input/voice_master.wav"))
            return {"path": "01_Input/voice_master.wav", "placed": placed, "duration_s": round(total / SAMPLE_RATE, 3),
                    "trimmed": trims, "auto_trim_silence": auto_trim}
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    # ------------------------------------------------------------------ job: contact_sheet
    def job_contact_sheet(self, a: dict, key: str) -> dict:
        """args: {project_id, round, flags: [{shot_id, severity: info|warn|bad, issue_th}], qc_model, shot_ids}
        ทำภาพตาราง 3x3 จากตัวร่างทุกช็อต (หรือเฉพาะ shot_ids) หน้าละ 9 ช่อง ติดเลขช็อตเลขรวม"""
        pid = a["project_id"]
        rnd = int(a.get("round", 1))
        m = self.broker.get_manifest(pid)
        aspect = m["settings"]["aspect"]
        shots = m["shots"]
        if a.get("shot_ids"):
            want = set(a["shot_ids"])
            shots = [s for s in shots if s["shot_id"] in want]
        flags = {f["shot_id"]: f for f in a.get("flags", [])}
        pages: dict[int, list[dict]] = {}
        for s in shots:
            pages.setdefault(math.ceil(s["index"] / 9), []).append(s)
        tmp = self.tmpdir("grid_")
        out = []
        try:
            thumb_w = (self.cfg.grid_width - 32) // 3
            total_pages = max(pages) if pages else 0
            for page, items in sorted(pages.items()):
                cells = []
                for s in items:
                    img = None
                    if s["draft"].get("path"):
                        video = self.drive.wait_for(self.drive.abs(pid, s["draft"]["path"]), 120)
                        jpg = tmp / f"{s['shot_id']}.jpg"
                        mid_s = (s["timing"]["trim_frames"] / 2) / FPS
                        self.ff.extract_frame(video, mid_s, jpg, thumb_w)
                        img = Image.open(jpg)
                        img.load()
                    fl = flags.get(s["shot_id"])
                    sev = fl["severity"] if fl and fl.get("severity") in ("warn", "bad") else None
                    cells.append({"number": s["index"], "label": s["label"], "image": img, "flag": sev})
                title = f"{pid.split('_', 1)[1]}  ·  Gate 3  ·  round {rnd}  ·  page {page}/{total_pages}"
                sheet = draw_contact_sheet(self.cfg, cells, aspect, title)
                rel = f"05_LINE_Previews/grid_r{rnd}_p{page}.jpg"
                prev_rel = f"05_LINE_Previews/grid_r{rnd}_p{page}_preview.jpg"
                local = tmp / Path(rel).name
                size = save_jpeg_under(sheet, local, self.cfg.grid_max_bytes)
                prev = sheet.copy()
                prev.thumbnail((240, 240 * sheet.height // sheet.width + 1), Image.LANCZOS)
                local_prev = tmp / Path(prev_rel).name
                save_jpeg_under(prev, local_prev, 200_000)
                self.publish_image(pid, rel, local)
                self.publish_image(pid, prev_rel, local_prev)
                w, h = Image.open(local).size
                out.append({
                    "page": page, "round": rnd, "shot_ids": [s["shot_id"] for s in items], "path": rel,
                    "preview_path": prev_rel, "bytes": size, "width": w, "height": h, "created_at": now_iso(),
                    "sent_at": None,
                    "vision_qc": ({"model": a.get("qc_model") or "gemini", "checked_at": now_iso(),
                                   "flags": [{"shot_id": f["shot_id"], "severity": f["severity"], "issue_th": f.get("issue_th", "")[:300]}
                                             for f in a.get("flags", []) if f["shot_id"] in {s["shot_id"] for s in items}]}
                                  if a.get("flags") is not None else None),
                    "url": signed_url(self.cfg, pid, rel), "preview_url": signed_url(self.cfg, pid, prev_rel),
                })
            # บันทึก grids ใน manifest ผ่าน Broker (แทนเฉพาะรอบเดียวกัน, ตรวจ rev กันชน)
            grids_entries = [{k: v for k, v in g.items() if k not in ("url", "preview_url")} for g in out]
            for attempt in range(3):
                cur = self.broker.get_manifest(pid)
                pages_done = {g["page"] for g in grids_entries}
                merged = [g for g in cur.get("grids", []) if not (g["round"] == rnd and g["page"] in pages_done)] + grids_entries
                try:
                    self.broker.call_or_outbox("patch", {"project_id": pid, "expected_rev": cur["rev"],
                                                         "ops": [{"path": "grids", "value": merged}]},
                                               f"nuc:grid:{pid}:r{rnd}:{key}")
                    break
                except JobError as e:
                    if e.code != "CONFLICT" or attempt == 2:
                        raise
            return {"grids": out}
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    # ------------------------------------------------------------------ job: ref_previews (Gate 2)
    def job_ref_previews(self, a: dict, key: str) -> dict:
        """args: {project_id, ref_ids?: [...]} ย่อภาพอ้างอิงเป็น 05_LINE_Previews/ref_{ref_id}.jpg (<500KB) + preview"""
        pid = a["project_id"]
        m = self.broker.get_manifest(pid)
        refs = [r for r in m["references"] if not a.get("ref_ids") or r["ref_id"] in a["ref_ids"]]
        tmp = self.tmpdir("ref_")
        out = []
        try:
            for r in refs:
                src = self.drive.abs(pid, r["path"])
                if not src.is_file():
                    out.append({"ref_id": r["ref_id"], "missing": True})
                    continue
                img = Image.open(src)
                img.load()
                img.thumbnail((1040, 1040), Image.LANCZOS)
                rel = f"05_LINE_Previews/ref_{r['ref_id']}.jpg"
                prel = f"05_LINE_Previews/ref_{r['ref_id']}_preview.jpg"
                save_jpeg_under(img, tmp / "a.jpg", self.cfg.grid_max_bytes)
                small = img.copy()
                small.thumbnail((240, 240), Image.LANCZOS)
                save_jpeg_under(small, tmp / "b.jpg", 200_000)
                self.publish_image(pid, rel, tmp / "a.jpg")
                self.publish_image(pid, prel, tmp / "b.jpg")
                out.append({"ref_id": r["ref_id"], "box": r["box"], "path": rel, "url": signed_url(self.cfg, pid, rel),
                            "preview_url": signed_url(self.cfg, pid, prel)})
            return {"refs": out}
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    # ------------------------------------------------------------------ job: assemble
    def final_size(self, m: dict) -> tuple[int, int]:
        """ขนาดไฟล์ตัวเต็ม: none = 864x480 (ตัวร่าง), 1080p = 1920x1080, 2K = 2560x1440 (9:16 สลับด้าน)"""
        up = m["settings"]["upscale"]
        portrait = m["settings"]["aspect"] == "9:16"
        if up["recipe"] == "none":
            w, h = m["settings"]["draft"]["width"], m["settings"]["draft"]["height"]
            return (min(w, h), max(w, h)) if portrait else (max(w, h), min(w, h))
        w, h = (2560, 1440) if up["target_label"] == "2K" else (1920, 1080)
        return (h, w) if portrait else (w, h)

    def job_assemble(self, a: dict, key: str) -> dict:
        """args: {project_id, allow_drafts: false}
        ต่อทุกช็อตตามลำดับ ตัดด้วยเลขเฟรม (trim_frames) ทิ้งเสียงจาก H3 แล้ววางเสียงมาสเตอร์ไฟล์เดียว
        เข้ารหัสครั้งเดียว x264 CRF 17 preset slow + faststart, AAC 320k"""
        pid = a["project_id"]
        m = self.broker.get_manifest(pid)
        allow_drafts = bool(a.get("allow_drafts"))
        recipe = m["settings"]["upscale"]["recipe"]
        sources = []
        has_audio: list[bool] = []
        for s in m["shots"]:
            path = s["upscale"]["path"] if recipe != "none" and s["status"] == "done" else None
            probe = s["upscale"].get("probe") if path else None
            dpath, dbytes = selected_draft(s)
            if path is None and (recipe == "none" or allow_drafts) and dpath and s["status"] in ("done", "review", "pending_upscale"):
                path, probe = dpath, {"bytes": dbytes, "has_audio": ((s["draft"].get("probe") or {}).get("has_audio"))}
            if path is None:
                raise JobError("BAD_STATE", f"{s['shot_id']} ยังไม่พร้อม (status {s['status']})")
            # Drive sync: รอจนขนาดตรงกับที่ Colab บันทึก (กันไฟล์ซิงก์ไม่ครบ)
            local = self.drive.wait_for(self.drive.abs(pid, path), expect_bytes=(probe or {}).get("bytes"))
            sources.append((s, local))
            has_audio.append(self.ff.video_probe(local)["has_audio"])
        if not sources:
            raise JobError("BAD_STATE", "ไม่มีช็อต")
        self._patch_final(pid, {"final.status": "assembling"}, f"nuc:assemble-start:{key}")
        sb = self.drive.read_json(self.drive.wait_for(self.drive.abs(pid, "02_Storyboard/storyboard.json")))
        trans = {s["shot_id"]: s.get("transition_in", "cut") for s in sb["shots"]}
        W, H = self.final_size(m)
        total_frames = sum(s["timing"]["trim_frames"] for s, _ in sources)
        audio_source = m["settings"]["audio_source"]
        tmp = self.tmpdir("assemble_")
        try:
            args: list[str] = []
            for _, p in sources:
                args += ["-i", str(p)]
            filters = []
            # dissolve = crossfade 12 เฟรม โดยไม่ทำให้เวลาเลื่อน: ช็อตก่อนหน้ายืดออก D เฟรม (ใช้เฟรมส่วนเกินของ render_frames
            # หรือค้างเฟรมสุดท้าย) แล้วซ้อนกับต้นช็อตถัดไป ช็อตถัดไปจึงเริ่มตรงเฟรมเดิมบนกริด
            D = DISSOLVE_FRAMES
            dissolve_next = [i + 1 < len(sources) and trans.get(sources[i + 1][0]["shot_id"]) == "dissolve"
                             for i in range(len(sources))]
            for i, (s, _) in enumerate(sources):
                n = s["timing"]["trim_frames"] + (D if dissolve_next[i] else 0)
                chain = (f"[{i}:v]settb=AVTB,fps={FPS},tpad=stop_mode=clone:stop={D},"
                         f"trim=start_frame=0:end_frame={n},setpts=PTS-STARTPTS,"
                         f"scale={W}:{H}:flags=lanczos:force_original_aspect_ratio=increase,"
                         f"crop={W}:{H},setsar=1,format=yuv420p,settb=1/{FPS}")
                if i == 0 and trans.get(s["shot_id"]) == "fade_in":
                    chain += f",fade=t=in:st=0:d={D / FPS:.3f}"
                filters.append(chain + f"[v{i}]")
            # รวมเป็นกลุ่มที่ต่อแบบ cut แล้วเชื่อมกลุ่มด้วย xfade
            groups: list[list[int]] = [[0]]
            for i in range(1, len(sources)):
                if dissolve_next[i - 1]:
                    groups.append([i])
                else:
                    groups[-1].append(i)
            glabels, gframes = [], []
            for g_no, g in enumerate(groups):
                frames = sum(sources[i][0]["timing"]["trim_frames"] + (D if dissolve_next[i] else 0) for i in g)
                if len(g) == 1:
                    glabels.append(f"v{g[0]}")
                else:
                    filters.append("".join(f"[v{i}]" for i in g) + f"concat=n={len(g)}:v=1:a=0,settb=1/{FPS}[g{g_no}]")
                    glabels.append(f"g{g_no}")
                gframes.append(frames)
            vout, acc = glabels[0], gframes[0]
            for g_no in range(1, len(groups)):
                filters.append(f"[{vout}][{glabels[g_no]}]xfade=transition=fade:duration={D / FPS:.4f}:"
                               f"offset={(acc - D) / FPS:.4f}[x{g_no}]")
                vout, acc = f"x{g_no}", acc - D + gframes[g_no]
            if acc != total_frames:
                raise JobError("INTERNAL", f"คำนวณเฟรมผิด {acc} != {total_frames}")
            if self.cfg.lut_path and Path(self.cfg.lut_path).is_file():
                lut = self.cfg.lut_path.replace("\\", "/").replace(":", "\\:")
                filters.append(f"[{vout}]lut3d=file='{lut}'[vlut]")
                vout = "vlut"
            # ซับ .ass (nuc_worker_patch.py) ฝังในการเข้ารหัสรอบเดียวกัน
            sub = self.subtitle_filter(pid, m, sb, W, H, tmp) if hasattr(self, "subtitle_filter") else None
            if sub:
                filters.append(f"[{vout}]{sub[0]}[vsub]")
                vout = "vsub"
            n_in = len(sources)
            map_audio: list[str] = []
            samples_total = total_frames * SAMPLES_PER_FRAME
            if audio_source in ("master_song", "voiceover_tts"):
                master_rel = (m["inputs"]["master_audio"] or {}).get("path")
                if not master_rel:
                    raise JobError("MISSING_FILE", "ไม่มีเสียงมาสเตอร์ใน inputs.master_audio")
                master = self.drive.wait_for(self.drive.abs(pid, master_rel))
                args += ["-i", str(master)]
                a_chain = f"[{n_in}:a]aresample={SAMPLE_RATE},atrim=end_sample={samples_total},asetpts=PTS-STARTPTS"
                voice = m["settings"].get("voice") or {}
                if audio_source == "voiceover_tts" and voice.get("bgm_path"):
                    bgm = self.drive.wait_for(self.drive.abs(pid, voice["bgm_path"]))
                    args += ["-stream_loop", "-1", "-i", str(bgm)]
                    gain = float(voice.get("bgm_gain_db", -18))
                    filters.append(a_chain + "[vo]")
                    filters.append(f"[{n_in + 1}:a]aresample={SAMPLE_RATE},volume={gain}dB,atrim=end_sample={samples_total}[bg]")
                    filters.append("[vo][bg]amix=inputs=2:duration=first:normalize=0[aout]")
                else:
                    filters.append(a_chain + "[aout]")
                map_audio = ["-map", "[aout]"]
                # ช็อต NATIVE_DIALOGUE (H3 พูดเอง) ผสมเสียงของช็อตนั้นทับเสียงมาสเตอร์ตรงตำแหน่งบนกริดเฟรม
                native = [i for i, (s, _) in enumerate(sources) if shot_type_of(s) == "NATIVE_DIALOGUE" and has_audio[i]]
                if native:
                    filters[-1] = filters[-1][: -len("[aout]")] + "[amaster]"
                    parts = self._shot_audio_parts(sources, has_audio, filters, only=set(native), tag="n")
                    filters.append("".join(parts) + f"concat=n={len(parts)}:v=0:a=1[anative]")
                    filters.append("[amaster][anative]amix=inputs=2:duration=first:normalize=0[aout]")
                map_audio = ["-map", "[aout]"]
            elif audio_source == "ai_generated":
                parts = self._shot_audio_parts(sources, has_audio, filters, only=None, tag="a")
                filters.append("".join(parts) + f"concat=n={len(parts)}:v=0:a=1[aout]")
                map_audio = ["-map", "[aout]"]
            out_local = tmp / "final.mp4"
            cmd = args + ["-filter_complex", ";".join(filters), "-map", f"[{vout}]"] + map_audio + [
                "-r", str(FPS), "-c:v", "libx264", "-preset", self.cfg.final_preset, "-crf", str(self.cfg.final_crf),
                "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-frames:v", str(total_frames)]
            if map_audio:
                cmd += ["-c:a", "aac", "-b:a", self.cfg.audio_bitrate, "-ar", str(SAMPLE_RATE)]
            cmd += [str(out_local)]
            self.ff.run(cmd, timeout=4 * 3600)
            probe = self.ff.video_probe(out_local)
            if abs(probe["frames"] - total_frames) > 1:
                raise JobError("VALIDATION", f"ไฟล์ตัวเต็มมี {probe['frames']} เฟรม ไม่ตรงกับที่ควรเป็น {total_frames}")
            name = pid.split("_", 1)[1]
            rel = f"06_Final/FINAL_{name}.mp4"
            self.drive.copy_atomic(out_local, self.drive.abs(pid, rel))
            sha = sha256_file(out_local)
            assembled = now_iso()
            values = {"final.status": "ready", "final.path": rel, "final.probe": probe,
                      "final.sha256": sha, "final.assembled_at": assembled}
            qc = self.run_final_qc(pid, m, out_local, total_frames, bool(sub)) if hasattr(self, "run_final_qc") else None
            if qc is not None:  # Final QC (ffprobe + blackdetect + volumedetect) ก่อนแจ้ง Gate 4
                values["final_qc"] = qc
                values["final.subtitles_path"] = sub[1] if sub else None
            self._patch_final(pid, values, f"nuc:assemble:{key}")
            return {"path": rel, "probe": probe, "sha256": sha, "frames": total_frames,
                    "final_qc": (qc or {}).get("status"), "subtitles": sub[2] if sub else 0,
                    "duration_s": f2s(total_frames), "width": W, "height": H, "audio_source": audio_source}
        except JobError:
            self._patch_final(pid, {"final.status": "failed"}, f"nuc:assemble-failed:{key}")
            raise
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    @staticmethod
    def _shot_audio_parts(sources: list, has_audio: list, filters: list, only: set | None, tag: str) -> list[str]:
        """เสียงรายช็อตตัดด้วยเลขตัวอย่าง (trim_frames x 2000) ช็อตที่ไม่มีเสียงหรือไม่ได้เลือก = ความเงียบยาวเท่ากัน
        (เดิม [i:a] ของไฟล์ที่ไม่มีเสียงทำให้ FFmpeg ล้มทั้งงาน)"""
        parts = []
        for i, (s, _) in enumerate(sources):
            n = s["timing"]["trim_frames"] * SAMPLES_PER_FRAME
            if has_audio[i] and (only is None or i in only):
                filters.append(f"[{i}:a]aresample={SAMPLE_RATE},aformat=channel_layouts=stereo,apad,"
                               f"atrim=end_sample={n},asetpts=PTS-STARTPTS[{tag}{i}]")
            else:
                filters.append(f"anullsrc=r={SAMPLE_RATE}:cl=stereo,atrim=end_sample={n},asetpts=PTS-STARTPTS[{tag}{i}]")
            parts.append(f"[{tag}{i}]")
        return parts

    # ------------------------------------------------------------------ job: take_qc (post_render_hooks กับตัวร่าง)
    def job_take_qc(self, a: dict, key: str) -> dict:
        """args: {project_id, shot_ids?: [...]} รัน post_render_hooks กับเทคที่เลือกของแต่ละช็อต (สถานะ review)
        แล้วส่งผลเข้า takes[].qc_status ผ่าน Broker (take_qc) hook ที่ Feature Flag ปิด = ข้าม"""
        if not hasattr(self, "run_hooks"):
            raise JobError("CONFIG", "ไม่มี nuc_worker_patch.py / hooks")
        pid = a["project_id"]
        m = self.broker.get_manifest(pid)
        want = set(a.get("shot_ids") or [])
        out = []
        for s in m["shots"]:
            if (want and s["shot_id"] not in want) or s["status"] != "review" or not s.get("selected_take_id"):
                continue
            path, nbytes = selected_draft(s)
            local = self.drive.wait_for(self.drive.abs(pid, path), expect_bytes=nbytes)
            verdict, notes, results = self.run_hooks(pid, m, local, scope="take", shot=s)
            if verdict != "pending":
                self.broker.call_or_outbox("take_qc", {"project_id": pid, "shot_id": s["shot_id"], "take_id": s["selected_take_id"],
                                                       "qc_status": verdict, "notes": notes[:10]},
                                           f"nuc:takeqc:{s['selected_take_id']}:{key}"[:128])
            out.append({"shot_id": s["shot_id"], "take_id": s["selected_take_id"], "qc_status": verdict,
                        "hooks": [r.summary() for r in results]})
        return {"checked": len(out), "takes": out}

    def _patch_final(self, pid: str, values: dict, key: str) -> None:
        self.broker.patch(pid, [{"path": k, "value": v} for k, v in values.items()], key)

    # ------------------------------------------------------------------ job: cleanup
    def job_cleanup(self, a: dict, key: str) -> dict:
        """args: {project_id, force: false} ลบไฟล์ทั้งหมดใต้ 04_Chunks/ (เมื่อไฟล์ตัวเต็มพร้อมแล้ว)"""
        pid = a["project_id"]
        m = self.broker.get_manifest(pid)
        if m["final"]["status"] not in ("ready", "delivered") and not a.get("force"):
            raise JobError("BAD_STATE", "ยังไม่มีไฟล์ตัวเต็ม ไม่ลบ 04_Chunks (ใช้ force: true ถ้าต้องการ)")
        deleted = 0
        count = 0
        chunks_dir = self.drive.abs(pid, "04_Chunks")
        if chunks_dir.is_dir():  # ทุกไฟล์ใต้ 04_Chunks (audio_6s, drafts_480p, ไฟล์อัปสเกล) เก็บโครงโฟลเดอร์ไว้
            for f in sorted(chunks_dir.rglob("*")):
                if f.is_file():
                    deleted += f.stat().st_size
                    f.unlink()
                    count += 1
        cache = self.cfg.work_dir / "cache" / pid
        self.broker.patch(pid, [{"path": "cleanup.chunks_deleted_at", "value": now_iso()},
                                {"path": "cleanup.deleted_bytes", "value": deleted}], f"nuc:cleanup:{key}")
        return {"deleted_files": count, "deleted_bytes": deleted, "cache_kept": cache.is_dir(),
                "note": "ไฟล์ที่ลบบน Drive จะอยู่ในถังขยะ 30 วันและยังนับพื้นที่ ล้างถังขยะเพื่อคืนพื้นที่ทันที"}


def _librosa_version() -> str:
    try:
        import librosa

        return librosa.__version__
    except Exception:  # noqa: BLE001
        return "unknown"


def validate_or_raise(doc: dict, name: str) -> None:
    """ตรวจด้วย validate_autoflow.py (docs/autoflow/tools) ถ้ามีใน repo"""
    tools = HERE.parent / "docs" / "autoflow" / "tools"
    if not (tools / "validate_autoflow.py").is_file():
        return
    if str(tools) not in sys.path:
        sys.path.insert(0, str(tools))
    import validate_autoflow  # noqa: E402

    rep = validate_autoflow.validate_document(doc, name)
    if rep.errors:
        raise JobError("VALIDATION", "; ".join(rep.errors[:20]))


# ============================================================================= HTTP server
def create_app(worker: Worker) -> Flask:
    cfg = worker.cfg
    app = Flask("nuc_worker")
    app.config["MAX_CONTENT_LENGTH"] = 2 * 1024 * 1024

    def verify() -> dict:
        """ตรวจลายเซ็นคำขอจาก n8n: X-RMB-Signature = HMAC-SHA256(secret, timestamp + "." + body)
        คำขอ GET ไม่มี body จึงเซ็น timestamp + "." + path พร้อม query (เช่น /files/2026..._X/01_Input/a.mp3) กันใช้ลายเซ็นซ้ำกับไฟล์อื่น"""
        ts = request.headers.get("X-RMB-Timestamp", "")
        sig = request.headers.get("X-RMB-Signature", "")
        body = request.get_data(cache=True) or b""
        signed = body if request.method != "GET" else request.full_path.rstrip("?").encode("utf-8")
        if not ts.isdigit() or abs(time.time() - int(ts)) > cfg.request_max_skew_s:
            abort(Response(json.dumps({"ok": False, "code": "STALE", "error": "timestamp เก่าหรือไม่มี"}), 401, mimetype="application/json"))
        exp = hmac.new(cfg.shared_secret.encode(), ts.encode() + b"." + signed, hashlib.sha256).hexdigest()
        if not hmac.compare_digest(exp, sig):
            abort(Response(json.dumps({"ok": False, "code": "UNAUTHORIZED", "error": "ลายเซ็นไม่ถูกต้อง"}), 401, mimetype="application/json"))
        try:
            return json.loads(body.decode("utf-8") or "{}")
        except ValueError:
            abort(Response(json.dumps({"ok": False, "code": "BAD_INPUT", "error": "body ไม่ใช่ JSON"}), 400, mimetype="application/json"))
        return {}

    @app.get("/health")
    def health():
        return jsonify({"ok": True, "service": "rmb-nuc-worker", "version": __version__, "time": now_iso(),
                        "queue": worker.q.qsize(), "drive_root": cfg.rmb_root.is_dir()})

    @app.post("/jobs/<kind>")
    def submit(kind: str):
        body = verify()
        key = request.headers.get("X-RMB-Idempotency-Key") or body.get("key")
        try:
            job, dup = worker.submit(kind, body.get("args") or {}, key or "")
        except JobError as e:
            return jsonify({"ok": False, "code": e.code, "error": e.message}), 400
        return jsonify({"ok": True, "duplicate": dup, "job": job.public()}), (200 if dup else 202)

    @app.get("/jobs")
    def job_by_key():
        """หางานจาก idempotency key (?key=...) ให้ n8n ดูผลงานเดิมได้โดยไม่ต้องส่งงานซ้ำ"""
        verify()
        job = worker.store.by_key(request.args.get("key", ""))
        if not job:
            return jsonify({"ok": False, "code": "NOT_FOUND"}), 404
        return jsonify({"ok": True, "job": job.public()})

    @app.get("/jobs/<job_id>")
    def job_status(job_id: str):
        verify()
        job = worker.store.get(job_id)
        if not job:
            return jsonify({"ok": False, "code": "NOT_FOUND"}), 404
        return jsonify({"ok": True, "job": job.public()})

    @app.get("/files/<project_id>/<path:rel>")
    def files(project_id: str, rel: str):
        """ให้ n8n ดึงไฟล์ต้นฉบับ (เพลง / เนื้อเพลง) ไปส่ง Gemini โดยไม่ต้องมี credential ของ Drive (ต้องมีลายเซ็น)"""
        verify()
        if not PROJECT_RE.match(project_id) or not FILES_RE.match(rel) or ".." in rel.split("/"):
            return jsonify({"ok": False, "code": "FORBIDDEN", "error": "ดึงได้เฉพาะไฟล์เสียง/ข้อความใน 01_Input/"}), 403
        try:
            path = worker.drive.wait_for(worker.drive.abs(project_id, rel), timeout_s=int(request.args.get("wait", "120")))
        except JobError as e:
            return jsonify({"ok": False, "code": e.code, "error": e.message}), 404
        mime = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        resp = send_file(path, mimetype=mime, conditional=False, etag=False, max_age=0)
        resp.headers["X-RMB-Sha256"] = sha256_file(path)
        if path.suffix.lower() in (".mp3", ".wav", ".flac", ".m4a"):
            try:
                resp.headers["X-RMB-Duration-S"] = f"{worker.ff.audio_info(path)['duration_s']:.3f}"
            except JobError:
                pass
        return resp

    @app.post("/validate")
    def validate():
        """ตรวจเอกสาร AutoFlow (เช่น storyboard ที่ Gemini เขียน) ด้วย validator ตัวเดียวกับใน repo"""
        body = verify()
        doc = body.get("doc")
        try:
            validate_or_raise(doc, body.get("name") or "document")
        except JobError as e:
            return jsonify({"ok": True, "valid": False, "errors": e.message.split("; ")})
        return jsonify({"ok": True, "valid": True, "errors": []})

    @app.post("/sign")
    def sign():
        body = verify()
        pid = body.get("project_id", "")
        if not PROJECT_RE.match(pid):
            return jsonify({"ok": False, "code": "BAD_INPUT", "error": "project_id"}), 400
        urls = {}
        for rel in body.get("paths", []):
            if not rel.startswith(PROXY_PREFIXES) or Path(rel).suffix.lower() not in PROXY_EXTS or ".." in rel:
                return jsonify({"ok": False, "code": "BAD_INPUT", "error": f"ไม่อนุญาต {rel}"}), 400
            urls[rel] = signed_url(cfg, pid, rel, body.get("ttl_days"))
        return jsonify({"ok": True, "urls": urls})

    @app.get("/img/<project_id>/<path:rel>")
    def img(project_id: str, rel: str):
        """Image Proxy ให้ LINE ดึงรูป: ตรวจลายเซ็น + วันหมดอายุ แล้วเสิร์ฟจาก cache ของ NUC (หรือ Drive)"""
        if not PROJECT_RE.match(project_id):
            abort(404)
        if not rel.startswith(PROXY_PREFIXES) or ".." in rel.split("/") or "\\" in rel:
            abort(404)
        ext = Path(rel).suffix.lower()
        if ext not in PROXY_EXTS:
            abort(404)
        try:
            exp = int(request.args.get("exp", "0"))
        except ValueError:
            abort(403)
        sig = request.args.get("sig", "")
        if exp < time.time() or not hmac.compare_digest(sign_path(cfg.image_secret, project_id, rel, exp), sig):
            abort(403)
        path = worker.cache_path(project_id, rel)
        if not path.is_file():
            path = worker.drive.abs(project_id, rel)
        if not path.is_file():
            abort(404)
        max_age = int(max(60, min(exp - time.time(), 7 * 86400)))
        resp = send_file(path, mimetype=PROXY_EXTS[ext], conditional=True, etag=True, max_age=max_age)
        resp.headers["Cache-Control"] = f"public, max-age={max_age}, immutable"
        resp.headers["X-Content-Type-Options"] = "nosniff"
        return resp

    return app


# ============================================================================= CLI
def setup_logging(cfg: Config) -> None:
    cfg.work_dir.mkdir(parents=True, exist_ok=True)
    fmt = logging.Formatter("%(asctime)s %(levelname)s %(message)s")
    fh = RotatingFileHandler(cfg.work_dir / "nuc_worker.log", maxBytes=5_000_000, backupCount=3, encoding="utf-8")
    fh.setFormatter(fmt)
    sh = logging.StreamHandler()
    sh.setFormatter(fmt)
    log.setLevel(logging.INFO)
    log.handlers[:] = [fh, sh]


def cmd_check(worker: Worker) -> int:
    cfg = worker.cfg
    ok = True

    def line(good: bool, msg: str) -> None:
        nonlocal ok
        ok = ok and good
        print(("✅" if good else "❌"), msg)

    try:
        line(True, worker.ff.version())
    except OSError as e:
        line(False, f"เรียก ffmpeg ไม่ได้: {e}")
    line(cfg.rmb_root.is_dir(), f"โฟลเดอร์ Drive: {cfg.rmb_root}")
    line((cfg.rmb_root / "_System").is_dir(), "มีโฟลเดอร์ _System")
    on = [k for k, v in (cfg.features or {}).items() if v]
    line(True, f"config.yaml: {cfg.config_path or '(ไม่มีไฟล์ ใช้ .env / ค่าเริ่มต้น)'} · Feature Flags เปิด: {', '.join(on) or 'ไม่มี'}"
               f" · post_render_hooks: {', '.join(cfg.post_render_hooks) or '-'}")
    if cfg.feature("enable_asr_qc"):
        try:
            import faster_whisper  # noqa: F401
            line(True, "faster-whisper พร้อมใช้ (enable_asr_qc)")
        except ImportError:
            line(False, "เปิด enable_asr_qc แต่ยังไม่ได้ติดตั้ง faster-whisper (pip install faster-whisper)")
    line(bool(cfg.public_base_url.startswith("https://")), f"PUBLIC_BASE_URL เป็น https (LINE ต้องการ): {cfg.public_base_url or '-'}")
    if worker.broker.enabled:
        try:
            r = worker.broker.call("health")
            line(True, f"State Broker ตอบ: {r['data'].get('version')}")
        except JobError as e:
            line(False, f"State Broker: {e.message}")
    else:
        line(False, "ยังไม่ได้ตั้ง BROKER_URL / BROKER_TOKEN")
    try:
        import librosa  # noqa: F401

        line(True, f"librosa {_librosa_version()}")
    except ImportError:
        line(False, "ยังไม่ได้ติดตั้ง librosa")
    if cfg.vocal_separation == "demucs":
        p = subprocess.run([sys.executable, "-m", "demucs", "--help"], capture_output=True, text=True)
        line(p.returncode == 0, "demucs พร้อมใช้ (VOCAL_SEPARATION=demucs)")
    return 0 if ok else 1


# ============================================================================= patch เสริม (ซับ .ass + Final QC)
try:
    sys.path.insert(0, str(HERE))
    import nuc_worker_patch as _patch  # noqa: E402

    _patch.install(Worker, globals())
except ImportError:  # ไม่มีไฟล์ patch: assemble ทำงานแบบเดิม
    _patch = None


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="RMB AutoFlow NUC worker")
    sub = ap.add_subparsers(dest="cmd")
    sub.add_parser("serve")
    sub.add_parser("check")
    sp = sub.add_parser("sign")
    sp.add_argument("project_id")
    sp.add_argument("path")
    rp = sub.add_parser("run")
    rp.add_argument("kind")
    rp.add_argument("args_json")
    ns = ap.parse_args(argv)
    cfg = Config.from_env()
    setup_logging(cfg)
    worker = Worker(cfg)
    cmd = ns.cmd or "serve"
    if cmd == "check":
        return cmd_check(worker)
    if cmd == "sign":
        print(signed_url(cfg, ns.project_id, ns.path))
        return 0
    if cmd == "run":
        job, _ = worker.submit(ns.kind, json.loads(ns.args_json), f"cli:{uuid.uuid4().hex}")
        worker.q.get_nowait()
        job = worker.run_job(job)
        print(json.dumps(job.public(), ensure_ascii=False, indent=2))
        return 0 if job.status == "done" else 1
    worker.start()
    app = create_app(worker)
    from waitress import serve

    log.info("NUC worker %s ฟังที่ http://%s:%s (โฟลเดอร์ %s)", __version__, cfg.host, cfg.port, cfg.rmb_root)
    serve(app, host=cfg.host, port=cfg.port, threads=8)
    return 0


if __name__ == "__main__":
    sys.exit(main())
