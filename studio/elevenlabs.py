"""เชื่อม ElevenLabs API: สร้างเสียงพากย์ (TTS) แล้วส่งเข้าช่อง <Audio 1> ของ MiniMax H3 ให้ Lip-Sync

คีย์: ELEVENLABS_API_KEY จาก Colab Secrets (notebook ส่งเป็น environment variable) มาก่อนเสมอ
ถ้าไม่มี ใช้คีย์ที่กรอกในหน้าเว็บ ซึ่งเก็บใน WORK_DIR/studio_elevenlabs.json บน Drive (สิทธิ์ไฟล์ 600)
คีย์ไม่ถูกส่งกลับไปที่หน้าเว็บ ไม่ลง log และถูกตัดออกจากข้อความ error ทุกครั้ง

ไม่มีคีย์ = การ์ด ElevenLabs เป็นสีเทา ส่วนอื่นของ Studio ทำงานปกติ
"""
from __future__ import annotations

import json
import os
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

API_BASE = "https://api.elevenlabs.io"
OUTPUT_FORMAT = "mp3_44100_128"

# ตัวอักษรสูงสุดต่อคำขอ และภาษาไทย (ตรวจกับเอกสาร ElevenLabs Models เมื่อ 2026-12)
MODELS = {
    "eleven_v3": {"label": "Eleven v3 (รองรับภาษาไทย, อารมณ์ดีสุด)", "max_chars": 5000, "thai": True,
                  "language_code": True},
    "eleven_multilingual_v2": {"label": "Multilingual v2 (29 ภาษา, เสถียร)", "max_chars": 10000, "thai": False,
                               "language_code": False},
    "eleven_flash_v2_5": {"label": "Flash v2.5 (เร็ว ราคาถูก, 32 ภาษา)", "max_chars": 40000, "thai": False,
                          "language_code": True},
}
DEFAULT_MODEL = "eleven_multilingual_v2"
THAI = re.compile(r"[฀-๿]")


class ElevenLabsError(RuntimeError):
    def __init__(self, msg: str, status: int = 502, code: int | None = None):
        super().__init__(msg)
        self.status = status
        self.code = code          # HTTP status ที่ ElevenLabs ตอบ (ถ้ามี)


class ElevenLabs:
    def __init__(self, work_dir: str, base_url: str | None = None):
        self.cfg_path = os.path.join(work_dir, "studio_elevenlabs.json")
        self.base = (base_url or os.environ.get("RMB_ELEVENLABS_BASE") or API_BASE).rstrip("/")
        self._lock = threading.Lock()
        self._cache: dict[str, tuple[float, object]] = {}

    # ------------------------------------------------------------ key
    def _saved(self) -> dict:
        try:
            with open(self.cfg_path, encoding="utf-8") as fh:
                return json.load(fh) or {}
        except (OSError, ValueError):
            return {}

    def key(self) -> tuple[str, str]:
        """(คีย์, ที่มา) ที่มา = secrets | web | none"""
        env = os.environ.get("ELEVENLABS_API_KEY", "").strip()
        if env:
            return env, "secrets"
        saved = str(self._saved().get("api_key") or "").strip()
        return (saved, "web") if saved else ("", "none")

    @property
    def enabled(self) -> bool:
        return bool(self.key()[0])

    def set_key(self, api_key: str) -> None:
        api_key = (api_key or "").strip()
        if api_key and not re.fullmatch(r"[A-Za-z0-9_\-]{16,200}", api_key):
            raise ElevenLabsError("รูปแบบคีย์ไม่ถูกต้อง (คัดลอกจาก elevenlabs.io → Developers → API Keys)", 400)
        data = self._saved()
        if api_key:
            data["api_key"] = api_key
        else:
            data.pop("api_key", None)
        os.makedirs(os.path.dirname(self.cfg_path) or ".", exist_ok=True)
        tmp = self.cfg_path + ".tmp"
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(data, fh)
        os.replace(tmp, self.cfg_path)
        self._cache.clear()

    def _scrub(self, text: str) -> str:
        k = self.key()[0]
        text = text.replace(k, "***") if k else text
        return re.sub(r"(xi-api-key|api[_-]?key)\W+\S+", r"\1=***", text, flags=re.I)

    # ------------------------------------------------------------ HTTP
    def _req(self, method: str, path: str, *, body: dict | None = None, query: dict | None = None,
             timeout: float = 30, raw: bool = False):
        k = self.key()[0]
        if not k:
            raise ElevenLabsError("ยังไม่มี ELEVENLABS_API_KEY (ใส่ใน Colab Secrets หรือกรอกในการ์ด ElevenLabs)", 400)
        url = self.base + path + ("?" + urllib.parse.urlencode(query) if query else "")
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(url, data=data, method=method, headers={
            "xi-api-key": k, "Accept": "audio/mpeg" if raw else "application/json",
            **({"Content-Type": "application/json"} if data else {})})
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                payload = r.read()
        except urllib.error.HTTPError as e:
            detail = e.read().decode("utf-8", "replace")[:800]
            try:
                d = json.loads(detail).get("detail")
                detail = d.get("message") or d.get("status") or json.dumps(d) if isinstance(d, dict) else str(d)
            except (ValueError, AttributeError):
                pass
            hint = {401: "คีย์ไม่ถูกต้องหรือหมดอายุ", 402: "เครดิตไม่พอ", 429: "เรียกถี่เกินไป/คิวเต็ม ลองใหม่อีกครู่"}.get(e.code, "")
            raise ElevenLabsError(self._scrub(f"ElevenLabs {e.code}{' · ' + hint if hint else ''}: {detail}"[:600]),
                                  400 if e.code in (400, 401, 402, 422) else 502, e.code) from None
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            raise ElevenLabsError(self._scrub(f"เชื่อมต่อ ElevenLabs ไม่ได้: {type(e).__name__}: {e}")[:300]) from None
        return payload if raw else json.loads(payload or b"{}")

    def _cached(self, name: str, ttl: float, fn):
        with self._lock:
            hit = self._cache.get(name)
            if hit and time.time() - hit[0] < ttl:
                return hit[1]
        val = fn()
        with self._lock:
            self._cache[name] = (time.time(), val)
        return val

    # ------------------------------------------------------------ API
    def status(self, fresh: bool = False) -> dict:
        k, src = self.key()
        base = {"enabled": bool(k), "source": src, "masked": ("•••• " + k[-4:]) if k else None,
                "models": [{"id": m, **v} for m, v in MODELS.items()], "default_model": DEFAULT_MODEL}
        if not k:
            return {**base, "state": "off", "text": "ไม่มี ELEVENLABS_API_KEY"}
        if fresh:
            self._cache.pop("sub", None)
        try:
            sub = self._cached("sub", 60, lambda: self._req("GET", "/v1/user/subscription", timeout=15))
        except ElevenLabsError as e:
            return {**base, "state": "bad", "text": str(e)}
        used, limit = int(sub.get("character_count") or 0), int(sub.get("character_limit") or 0)
        return {**base, "state": "ok", "text": f"พร้อม · เหลือ {max(0, limit - used):,} ตัวอักษร",
                "character_count": used, "character_limit": limit, "remaining": max(0, limit - used),
                "tier": sub.get("tier"), "reset_unix": sub.get("next_character_count_reset_unix")}

    def voices(self, fresh: bool = False) -> list[dict]:
        if fresh:
            self._cache.pop("voices", None)

        def load():
            out, token = [], None
            try:
                for _ in range(5):          # สูงสุด 500 เสียง
                    q = {"page_size": 100, **({"next_page_token": token} if token else {})}
                    page = self._req("GET", "/v2/voices", query=q, timeout=20)
                    out += page.get("voices") or []
                    token = page.get("next_page_token")
                    if not page.get("has_more") or not token:
                        break
            except ElevenLabsError as e:
                if out or e.code not in (404, 405):
                    raise
                out = self._req("GET", "/v1/voices", timeout=20).get("voices") or []   # บัญชี/เวอร์ชันที่ยังไม่มี /v2
            return [{"voice_id": v.get("voice_id"), "name": v.get("name"), "category": v.get("category"),
                     "preview_url": v.get("preview_url"),
                     "labels": {k: v2 for k, v2 in (v.get("labels") or {}).items() if isinstance(v2, str)}}
                    for v in out if v.get("voice_id")]
        return self._cached("voices", 600, load)

    def tts(self, text: str, voice_id: str, *, model_id: str = DEFAULT_MODEL, stability: float = 0.5,
            similarity_boost: float = 0.75, speed: float = 1.0, style: float = 0.0) -> bytes:
        text = (text or "").strip()
        if not text:
            raise ElevenLabsError("ยังไม่มีบทพูด", 400)
        if not re.fullmatch(r"[A-Za-z0-9]{8,64}", voice_id or ""):
            raise ElevenLabsError("ยังไม่ได้เลือกเสียง", 400)
        m = MODELS.get(model_id)
        if not m:
            raise ElevenLabsError(f"ไม่รู้จักโมเดล {model_id}", 400)
        if len(text) > m["max_chars"]:
            raise ElevenLabsError(f"บทพูดยาว {len(text):,} ตัวอักษร เกินที่ {model_id} รับได้ ({m['max_chars']:,})", 400)
        clamp = lambda v, lo, hi: max(lo, min(hi, float(v)))  # noqa: E731
        stability = clamp(stability, 0, 1)
        if model_id == "eleven_v3":               # v3 รับ stability 3 ระดับ: 0 Creative / 0.5 Natural / 1 Robust
            stability = min((0.0, 0.5, 1.0), key=lambda s: abs(s - stability))
        body = {"text": text, "model_id": model_id,
                "voice_settings": {"stability": stability, "similarity_boost": clamp(similarity_boost, 0, 1),
                                   "style": clamp(style, 0, 1), "use_speaker_boost": True,
                                   "speed": clamp(speed, 0.7, 1.2)}}
        if m["language_code"] and m["thai"] and THAI.search(text):
            body["language_code"] = "th"
        audio = self._req("POST", f"/v1/text-to-speech/{voice_id}", body=body,
                          query={"output_format": OUTPUT_FORMAT}, timeout=180, raw=True)
        if len(audio) < 512:
            raise ElevenLabsError("ElevenLabs ส่งไฟล์เสียงว่างกลับมา")
        self._cache.pop("sub", None)               # ยอดตัวอักษรเปลี่ยนแล้ว
        return audio
