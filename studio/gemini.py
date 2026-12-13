"""เชื่อม Gemini API (ไม่บังคับ) ช่วยงานด้านข้อความ/ภาพ เพื่อไม่ต้องใช้ VRAM บน Colab

คีย์มาจาก environment variable GEMINI_API_KEY ซึ่ง notebook อ่านจาก Colab Secrets แล้วส่งให้ตอนเปิด Studio
ไม่มีคีย์ = ปิดฟีเจอร์ AI อย่างเดียว ส่วนอื่นทำงานปกติ (ปุ่มแปลไทยถอยไปใช้ Google Translate แบบธรรมดา)
"""
from __future__ import annotations

import io
import json
import os
import re

DEFAULT_MODEL = "gemini-3.8-flash"
_SECRET = re.compile(r"(api[_-]?key|token|secret|password)\s*[=:]\s*\S+", re.I)
_URL_TOKEN = re.compile(r"(https?://)[^/\s:@]+:[^/\s@]+@")


class GeminiUnavailable(RuntimeError):
    pass


class Gemini:
    def __init__(self, cfg: dict | None = None):
        cfg = cfg or {}
        self.model = os.environ.get("RMB_GEMINI_MODEL") or cfg.get("model") or DEFAULT_MODEL
        self.vision_max_px = int(cfg.get("vision_max_px", 1024))
        self.diagnose_lines = int(cfg.get("diagnose_lines", 50))
        self._client = None

    @property
    def enabled(self) -> bool:
        return bool(os.environ.get("GEMINI_API_KEY", "").strip())

    def status(self) -> dict:
        return {"enabled": self.enabled, "model": self.model,
                "hint": None if self.enabled else "ใส่ GEMINI_API_KEY ใน Colab Secrets (ไอคอนกุญแจด้านซ้าย) แล้วรันขั้นที่ 5 ใหม่"}

    def health(self, max_age: float = 600) -> dict:
        """ตรวจว่าคีย์ใช้ได้จริง (models.get ไม่เสียโควตาการสร้างข้อความ) แคชไว้ 10 นาที"""
        import time
        if not self.enabled:
            return {"state": "off", "text": "ไม่มี GEMINI_API_KEY"}
        cached = getattr(self, "_health", None)
        if cached and time.time() - cached[0] < max_age:
            return cached[1]
        try:
            self._c().models.get(model=self.model)
            res = {"state": "ok", "text": f"พร้อม · {self.model}"}
        except Exception as e:
            res = {"state": "bad", "text": f"{type(e).__name__}: {str(e)[:120]}"}
        self._health = (time.time(), res)
        return res

    def _c(self):
        if not self.enabled:
            raise GeminiUnavailable("ยังไม่ได้ตั้ง GEMINI_API_KEY ใน Colab Secrets")
        if self._client is None:
            from google import genai
            self._client = genai.Client(api_key=os.environ["GEMINI_API_KEY"].strip())
        return self._client

    def _generate(self, contents, *, json_mode=False, temperature=0.7) -> str:
        from google.genai import types
        cfg = types.GenerateContentConfig(temperature=temperature,
                                          response_mime_type="application/json" if json_mode else None)
        resp = self._c().models.generate_content(model=self.model, contents=contents, config=cfg)
        return (resp.text or "").strip()

    # ------------------------------------------------------------ 1) Smart prompt
    def smart_prompt(self, text: str, *, style: str, mode: str, characters: list[str], seconds: float | None) -> str:
        chars = ", ".join(f"@{c}" for c in characters) or "(none)"
        instr = (
            "You are a film director's assistant writing prompts for an AI video/image model.\n"
            f"Target model guidance: {style}\n"
            f"Mode: {mode}. Shot length: {seconds or '-'} seconds.\n"
            f"Available character handles (keep them EXACTLY as written, e.g. @tine00): {chars}\n"
            "Rewrite the user's Thai description as ONE production-ready English prompt following the guidance. "
            "Keep every @handle and every reference tag such as <Picture 1>, <Video 1>, <Audio 1> verbatim. "
            "Spoken dialogue stays in its original language inside double quotes. "
            "If the text contains the beat separator || keep the same number of || separators, one beat per segment, "
            "so each segment can be rendered as a continuous part of a long take. "
            "Return only the prompt text, no quotes around it, no explanations.\n\n"
            f"Thai description:\n{text}")
        return self._generate(instr, temperature=0.6)

    def split_script(self, script: str, *, style: str, mode: str, characters: list[str],
                     shots: int | None, durations: list[int]) -> list[dict]:
        chars = ", ".join(f"@{c}" for c in characters) or "(none)"
        instr = (
            "Break the user's Thai script into a sequence of continuous shots for an AI video model.\n"
            f"Target model guidance: {style}\nMode: {mode}\n"
            f"Character handles to keep verbatim: {chars}\n"
            f"Allowed shot lengths in seconds: {durations}. "
            f"{'Make exactly ' + str(shots) + ' shots.' if shots else 'Choose 2-8 shots.'}\n"
            "Shots must flow into each other (matching action, screen direction and lighting) so the last frame of one "
            "can start the next. Return JSON: {\"shots\": [{\"seconds\": int, \"th\": \"short Thai summary\", "
            "\"prompt\": \"English prompt\", \"chain\": true|false}]} where chain=true means it continues directly "
            "from the previous shot.\n\n"
            f"Thai script:\n{script}")
        data = json.loads(self._generate(instr, json_mode=True, temperature=0.7))
        out = []
        for s in data.get("shots", [])[:20]:
            sec = int(s.get("seconds") or durations[0])
            out.append({"seconds": min(durations, key=lambda d: abs(d - sec)), "th": str(s.get("th", "")),
                        "prompt": str(s.get("prompt", "")), "chain": bool(s.get("chain", True))})
        if out:
            out[0]["chain"] = False
        return out

    # ------------------------------------------------------------ 2) Vision
    def describe_character(self, image_bytes: bytes, *, name: str) -> str:
        """คำบรรยายรูปลักษณ์ตัวละครสั้น ๆ ภาษาอังกฤษ (ใช้ต่อท้ายแท็ก <Picture N> ใน prompt)"""
        from google.genai import types
        from PIL import Image
        im = Image.open(io.BytesIO(image_bytes)).convert("RGB")
        im.thumbnail((self.vision_max_px, self.vision_max_px))
        buf = io.BytesIO()
        im.save(buf, "JPEG", quality=88)
        instr = (f"Describe the main character in this reference image (called {name}) for a video prompt. "
                 "One English phrase, at most 20 words: apparent age group, gender presentation, hair, outfit and "
                 "one distinctive feature. No names, no camera words, no full sentence, no trailing period.")
        out = self._generate([types.Part.from_bytes(data=buf.getvalue(), mime_type="image/jpeg"), instr], temperature=0.3)
        return out.strip().strip('"').rstrip(".")[:200]

    def image_prompt(self, image_bytes: bytes, *, style: str, mode: str, name: str) -> str:
        from google.genai import types
        from PIL import Image
        im = Image.open(io.BytesIO(image_bytes)).convert("RGB")
        im.thumbnail((self.vision_max_px, self.vision_max_px))
        buf = io.BytesIO()
        im.save(buf, "JPEG", quality=90)
        instr = (
            f"This is a character sheet / reference image named @{name}.\n"
            "1) Describe the character's identity-defining details (face, hair, outfit, colors, props, art style) "
            "concisely.\n2) Then write a starting prompt for the target model below, using @" + name +
            " to refer to the character.\n"
            f"Target model guidance: {style}\nMode: {mode}\n"
            "Return JSON: {\"description_th\": \"Thai description\", \"prompt\": \"English prompt\"}")
        raw = self._generate([types.Part.from_bytes(data=buf.getvalue(), mime_type="image/jpeg"), instr],
                             json_mode=True, temperature=0.5)
        return json.loads(raw)

    # ------------------------------------------------------------ 3) Diagnose
    @staticmethod
    def scrub(lines: list[str]) -> list[str]:
        out = []
        for ln in lines:
            ln = _URL_TOKEN.sub(r"\1***@", ln)
            ln = _SECRET.sub(r"\1=***", ln)
            ln = re.sub(r"/content/drive/MyDrive/[^\s'\"]*", "<drive>/…", ln)
            out.append(ln)
        return out

    def diagnose(self, lines: list[str], context: str = "") -> str:
        lines = self.scrub(lines[-self.diagnose_lines:])
        instr = (
            "You help a Thai user running ComfyUI on Google Colab (GPU L4 24GB, High-RAM) through a custom web UI. "
            "Read the log below and answer in Thai, short and practical, using this structure:\n"
            "สาเหตุ: (1-2 ประโยค)\nวิธีแก้: (ขั้นตอนเป็นข้อ ๆ สูงสุด 4 ข้อ เช่น ลดความยาว/ความละเอียด, ใช้ --lowvram, "
            "โหลดไฟล์โมเดลที่ขาดในขั้นที่ 3, อัปเดต ComfyUI ในขั้นที่ 2)\n"
            "If the log shows no error, say so.\n"
            f"Context: {context}\n\nLOG:\n" + "\n".join(lines))
        return self._generate(instr, temperature=0.2)
