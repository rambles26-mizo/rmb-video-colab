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
# ถ้ารุ่นที่ตั้งไว้ใช้ไม่ได้ (ไม่พบรุ่น / ปิดให้บริการ / คีย์นี้ไม่มีสิทธิ์) ลองรุ่นสำรองตามลำดับอัตโนมัติ
FALLBACK_MODELS = ("gemini-3.8-flash", "gemini-3.6-flash", "gemini-2.5-flash", "gemini-3.5-flash-lite")
TIMEOUT_MS = 60_000   # ไม่ให้ปุ่มค้าง "กำลังทำ" ตลอดไปเมื่อเน็ต/เซิร์ฟเวอร์ช้า
_SECRET = re.compile(r"(api[_-]?key|token|secret|password)\s*[=:]\s*\S+", re.I)
_URL_TOKEN = re.compile(r"(https?://)[^/\s:@]+:[^/\s@]+@")


class GeminiUnavailable(RuntimeError):
    pass


def model_missing(e: Exception) -> bool:
    """รุ่นไม่มี/เลิกให้บริการ/ไม่รองรับ generateContent (ไม่ใช่ปัญหาคีย์หรือโควตา)"""
    msg = str(e)
    return (("NOT_FOUND" in msg or " 404" in msg or "is not found" in msg or "not supported" in msg.lower())
            and "API_KEY" not in msg)


def error_state(e: Exception) -> str:
    """สีไฟของ error: คีย์ผิด/ไม่มีสิทธิ์ = แดง (bad) · โควตาเต็ม/timeout/เน็ตหลุด = ส้ม (warn ชั่วคราว คีย์ยังใช้ได้)"""
    msg = str(e)
    if ("RESOURCE_EXHAUSTED" in msg or " 429" in msg or "timed out" in msg.lower()
            or any(k in type(e).__name__ for k in ("Timeout", "Connect", "Network"))):
        return "warn"
    return "bad"


def friendly_error(e: Exception) -> str:
    msg = str(e)
    if "API_KEY_INVALID" in msg or "API key not valid" in msg:
        return "GEMINI_API_KEY ไม่ถูกต้อง: ตรวจคีย์ใน Colab Secrets แล้วรันขั้นที่ 5 ใหม่"
    if "PERMISSION_DENIED" in msg or " 403" in msg:
        return "คีย์นี้ไม่มีสิทธิ์ใช้ Gemini API (เปิด Generative Language API / สร้างคีย์ใหม่ที่ aistudio.google.com)"
    if "RESOURCE_EXHAUSTED" in msg or " 429" in msg:
        return "ใช้เกินโควตาชั่วคราว รอสักครู่แล้วลองใหม่"
    if "timed out" in msg.lower() or "Timeout" in type(e).__name__:
        return "Gemini ไม่ตอบภายในเวลาที่กำหนด (timeout)"
    if any(k in type(e).__name__ for k in ("Connect", "Network")):
        return "ต่ออินเทอร์เน็ตไปที่ Gemini ไม่ได้"
    return f"{type(e).__name__}: {msg[:120]}"


class Gemini:
    def __init__(self, cfg: dict | None = None):
        cfg = cfg or {}
        self.model = (os.environ.get("RMB_GEMINI_MODEL") or os.environ.get("GEMINI_MODEL") or "").strip() \
            or cfg.get("model") or DEFAULT_MODEL
        self.configured_model = self.model
        self.fallbacks = [m for m in (cfg.get("fallback_models") or FALLBACK_MODELS) if m]
        self.vision_max_px = int(cfg.get("vision_max_px", 1024))
        self.diagnose_lines = int(cfg.get("diagnose_lines", 50))
        self._client = None

    @property
    def enabled(self) -> bool:
        return bool(os.environ.get("GEMINI_API_KEY", "").strip())

    def status(self) -> dict:
        return {"enabled": self.enabled, "model": self.model, "configured_model": self.configured_model,
                "hint": None if self.enabled else "ใส่ GEMINI_API_KEY ใน Colab Secrets (ไอคอนกุญแจด้านซ้าย) แล้วรันขั้นที่ 5 ใหม่"}

    def health(self, max_age: float = 600) -> dict:
        """ตรวจว่าคีย์ใช้ได้จริง (models.get ไม่เสียโควตาการสร้างข้อความ) แคชไว้ 10 นาที"""
        import time
        if not self.enabled:
            return {"state": "off", "text": "ไม่มี GEMINI_API_KEY"}
        cached = getattr(self, "_health", None)
        if cached and time.time() - cached[0] < max_age:
            return cached[1]
        res = None
        for m in self._candidates():
            try:
                self._c().models.get(model=m)
            except Exception as e:
                if model_missing(e):
                    continue
                res = {"state": error_state(e), "text": friendly_error(e)}
                break
            if m != self.model:
                self.model = m
            note = f" (ใช้แทน {self.configured_model} ที่ใช้ไม่ได้)" if m != self.configured_model else ""
            res = {"state": "ok", "text": f"พร้อม · {m}{note}", "model": m}
            break
        if res is None:
            res = {"state": "bad", "text": f"ไม่พบรุ่น {self.configured_model} และรุ่นสำรอง: ตั้ง GEMINI_MODEL ในขั้นที่ 5 เป็นรุ่น Flash ที่ใช้ได้"}
        self._health = (time.time(), res)
        return res

    def _candidates(self) -> list[str]:
        return list(dict.fromkeys([self.model, self.configured_model, *self.fallbacks]))

    def _c(self):
        if not self.enabled:
            raise GeminiUnavailable("ยังไม่ได้ตั้ง GEMINI_API_KEY ใน Colab Secrets")
        if self._client is None:
            from google import genai
            from google.genai import types
            self._client = genai.Client(api_key=os.environ["GEMINI_API_KEY"].strip(),
                                        http_options=types.HttpOptions(timeout=TIMEOUT_MS))
        return self._client

    def _generate(self, contents, *, json_mode=False, temperature=0.7) -> str:
        from google.genai import types
        cfg = types.GenerateContentConfig(temperature=temperature,
                                          response_mime_type="application/json" if json_mode else None)
        last = None
        for m in self._candidates():
            try:
                resp = self._c().models.generate_content(model=m, contents=contents, config=cfg)
            except Exception as e:
                if model_missing(e):   # รุ่นนี้ใช้ไม่ได้ → ลองรุ่นถัดไป แล้วจำรุ่นที่ใช้ได้ไว้
                    last = e
                    continue
                self._mark(error_state(e), friendly_error(e))   # ไฟ Gemini บนแถบด้านบนเปลี่ยนตามผลเรียกจริงทันที
                raise
            if m != self.model:
                self.model = m
            note = f" (ใช้แทน {self.configured_model} ที่ใช้ไม่ได้)" if m != self.configured_model else ""
            self._mark("ok", f"พร้อม · {m}{note}", model=m)
            return (resp.text or "").strip()
        self._mark("bad", f"ไม่พบรุ่น {self.configured_model} และรุ่นสำรอง: ตั้ง GEMINI_MODEL ในขั้นที่ 5 เป็นรุ่น Flash ที่ใช้ได้")
        raise last or GeminiUnavailable("ไม่พบรุ่น Gemini ที่ใช้ได้")

    def _mark(self, state: str, text: str, **extra) -> None:
        """บันทึกผลเรียกจริงล่าสุดเป็นสถานะไฟ (แทนผลตรวจ health เดิม) ให้แถบด้านบนตรงกับที่ผู้ใช้เพิ่งเจอ"""
        import time
        self._health = (time.time(), {"state": state, "text": text, **extra})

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

    def fix_prompt(self, prompt: str, instruction: str, *, style: str, mode: str, seconds: float | None) -> str:
        """🪄 AI Fix Shot: แก้ Prompt เดิมเฉพาะจุดตามคำสั่ง (ไทย/อังกฤษ) คงส่วนอื่นไว้"""
        instr = (
            "You edit prompts for an AI video model. Apply ONLY the requested change to the existing prompt and keep "
            "everything else (subject identity, wording, @handles, reference tags like <Picture 1>, || separators, "
            "dialogue in quotes) unchanged.\n"
            f"Target model guidance: {style}\nMode: {mode}. Shot length: {seconds or '-'} seconds.\n"
            "Return only the full revised English prompt, no quotes, no explanations.\n\n"
            f"Current prompt:\n{prompt}\n\nRequested change (may be Thai):\n{instruction}")
        return self._generate(instr, temperature=0.4).strip().strip('"')

    def split_script(self, script: str, *, style: str, mode: str, characters: list[str],
                     shots: int | None, durations: list[int], lock: dict | None = None) -> list[dict]:
        chars = ", ".join(f"@{c}" for c in characters) or "(none)"
        lock_txt = ""
        if lock and (lock.get("character") or lock.get("style")):
            lock_txt = (
                "LOCKED LOOK from the key image (<Picture 1>): every shot must keep the same character and visual style. "
                f"Character: {lock.get('character') or '-'}. Style: {lock.get('style') or '-'}. "
                "Refer to the character as <Picture 1> in every shot where the model supports reference tags, and repeat "
                "the identity details and the style words in every prompt so shots stay consistent.\n")
        instr = (
            "Break the user's Thai script into a sequence of continuous shots for an AI video model.\n"
            f"Target model guidance: {style}\nMode: {mode}\n"
            f"Character handles to keep verbatim: {chars}\n" + lock_txt +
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
    def _jpeg(self, image_bytes: bytes, quality: int = 88) -> bytes:
        from PIL import Image
        im = Image.open(io.BytesIO(image_bytes)).convert("RGB")
        im.thumbnail((self.vision_max_px, self.vision_max_px))
        buf = io.BytesIO()
        im.save(buf, "JPEG", quality=quality)
        return buf.getvalue()

    def lock_reference(self, image_bytes: bytes) -> dict:
        """🎬 แตกเป็น Storyboard: อ่านภาพหลัก แล้วสรุปตัวละคร + สไตล์ภาพ เพื่อล็อกให้ทุกช็อตเหมือนกัน"""
        from google.genai import types
        instr = ("This key image starts a storyboard. Return JSON {\"character\": \"identity details of the main subject "
                 "(age group, hair, face, outfit, colors, props) in at most 30 English words\", \"style\": \"visual style "
                 "(medium, palette, lighting, lens, mood) in at most 25 English words\", \"th\": \"one short Thai summary\"}. "
                 "No names.")
        raw = self._generate([types.Part.from_bytes(data=self._jpeg(image_bytes), mime_type="image/jpeg"), instr],
                             json_mode=True, temperature=0.3)
        d = json.loads(raw)
        return {k: str(d.get(k, ""))[:300] for k in ("character", "style", "th")}

    def video_style(self, frames: list[bytes], *, style: str, mode: str) -> dict:
        """🎥 V2I: อ่านคีย์เฟรมจากวิดีโอต้นแบบ แล้วสรุปสไตล์ + เขียน prompt ตั้งต้นสำหรับโมเดลปลายทาง"""
        from google.genai import types
        parts = [types.Part.from_bytes(data=self._jpeg(b, 85), mime_type="image/jpeg") for b in frames[:6]]
        instr = ("These are keyframes from one reference video, in order. Return JSON "
                 "{\"style\": \"reusable visual style line in English: medium, palette, lighting, lens, texture, mood "
                 "(at most 30 words)\", \"motion\": \"camera and subject motion in English (at most 25 words)\", "
                 "\"prompt\": \"a starting prompt for the target model that recreates this look\", "
                 "\"th\": \"short Thai summary of the style\"}.\n"
                 f"Target model guidance: {style}\nMode: {mode}")
        d = json.loads(self._generate(parts + [instr], json_mode=True, temperature=0.4))
        return {k: str(d.get(k, ""))[:900] for k in ("style", "motion", "prompt", "th")}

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

    # ------------------------------------------------------------ 4) 🧊 C++ 3D Scene
    CPP_RULES = (
        "Hard rules for the C++ you return:\n"
        "- C++20, single program, compiled as: c++ -std=c++20 -O3 {main} -o render. Keep every #include that is already "
        "there; you may only add these standard headers: {headers}. Quoted includes must name files of this program.\n"
        "- Keep main()'s command line exactly: argv = [take_letter, width, height, first_frame, frame_count]. "
        "Write exactly frame_count packed RGB24 images (width*height*3 bytes each) to stdout and nothing else; "
        "diagnostics go to stderr. Work for any width/height, including portrait (9:16).\n"
        "- No files, no environment, no processes, no threads, no networking, no inline asm. Pure computation only.\n"
        "- The new timeline has {frames} frames at {fps} fps (frame indices 0..{last}). Retime the action so it "
        "completes inside that range (replace any hard-coded 143 / 144-frame normalisation with {last}).\n"
        "- Aspect {aspect}: frame the camera so the subject reads well in that aspect.\n"
        "- Change as little as needed. Keep the style's rendering technique (lighting, materials, optics) intact.\n"
    )

    def adapt_cpp(self, *, recipe: dict, files: dict[str, str], focus: list[str], main: str, brief: str,
                  frames: int, fps: int, aspect: str, headers: list[str]) -> dict:
        """ให้ Gemini ดัดแปลงโค้ดของสไตล์ตามคำบรรยายฉาก คืน {"files": {ชื่อ: โค้ดทั้งไฟล์}, "notes": "..."}"""
        r = recipe.get("recipe") or {}
        guide = {k: recipe.get(k) for k in ("style", "title", "action", "mechanism", "transfer", "risk")}
        guide.update({k: r.get(k) for k in ("form", "surface", "optics", "timing", "check", "source")})
        guide["entry"] = recipe.get("entry")
        shown = {n: files[n] for n in focus if n in files}
        others = [n for n in files if n not in shown]
        instr = (
            "You adapt a working C++ 3D film program from the C++ 3D Styles library (MIT) to a new scene brief.\n"
            "Keep the style's look; replace the subject and action following the recipe's transfer notes.\n"
            + self.CPP_RULES.format(main=main, headers=", ".join(headers), frames=frames, fps=fps, last=frames - 1,
                                    aspect=aspect)
            + "Return JSON only: {\"files\": {\"<file name>\": \"<complete new file content>\"}, \"notes\": \"<short Thai "
              "summary of what changed>\"}. Include only files you changed, each in full. Never truncate a file.\n\n"
            f"SCENE BRIEF (from the user, may be Thai):\n{brief.strip()[:2000]}\n\n"
            f"STYLE RECIPE:\n{json.dumps(guide, ensure_ascii=False)}\n\n"
            f"OTHER FILES (unchanged, available to include): {', '.join(others) or '-'}\n\n"
            + "\n\n".join(f"=== FILE {n} ===\n{src}" for n, src in shown.items()))
        return self._parse_cpp(self._generate(instr, json_mode=True, temperature=0.4), files)

    def fix_cpp(self, *, files: dict[str, str], changed: list[str], errors: str, main: str, frames: int, fps: int,
                aspect: str, headers: list[str]) -> dict:
        """ส่ง error จากการตรวจ/คอมไพล์กลับให้ Gemini แก้"""
        instr = (
            "The C++20 program below failed to build or failed a safety check. Fix it with minimal changes.\n"
            + self.CPP_RULES.format(main=main, headers=", ".join(headers), frames=frames, fps=fps, last=frames - 1,
                                    aspect=aspect)
            + "Return JSON only: {\"files\": {\"<file name>\": \"<complete fixed file>\"}, \"notes\": \"<short Thai>\"}.\n\n"
            f"ERRORS:\n{errors[-4000:]}\n\n"
            + "\n\n".join(f"=== FILE {n} ===\n{files[n]}" for n in changed if n in files))
        return self._parse_cpp(self._generate(instr, json_mode=True, temperature=0.2), files)

    @staticmethod
    def _parse_cpp(raw: str, files: dict[str, str]) -> dict:
        try:
            data = json.loads(re.sub(r"^```(?:json)?|```$", "", raw.strip()))
        except ValueError as e:
            raise RuntimeError(f"Gemini ตอบกลับไม่ใช่ JSON ({e})") from e
        out = {}
        for name, src in (data.get("files") or {}).items():
            if isinstance(src, str) and src.strip() and re.fullmatch(r"[A-Za-z0-9_\-]+\.(cpp|cc|hpp|h|hh|inl)", name):
                out[name] = src
        if not out:
            raise RuntimeError("Gemini ไม่ได้ส่งโค้ดที่แก้กลับมา")
        return {"files": out, "notes": str(data.get("notes") or "")[:1500]}
