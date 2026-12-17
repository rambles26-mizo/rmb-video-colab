"""post_render_hook: ASR QC ด้วย faster-whisper (Feature Flag: enable_asr_qc) · ช่องเสียบสำหรับเฟส 5

ถอดคำพูดของไฟล์ แล้วเทียบกับเนื้อร้อง/บทพูดที่ควรได้ยินในช่วงเวลาของแต่ละช็อต (difflib)
ช็อตที่ความคล้ายต่ำกว่า min_similarity แจ้งเตือน ASR_MISMATCH (ระดับ warn ไม่บล็อกงาน)

faster-whisper ไม่อยู่ใน requirements หลัก ติดตั้งเองเมื่อจะเปิดใช้:
    pip install faster-whisper
ถ้ายังไม่ติดตั้ง hook นี้คืน skipped (ไม่ทำให้งานล้ม)
"""
from __future__ import annotations

import difflib
import re

from . import HookContext, HookResult, register

_MODEL_CACHE: dict = {}


def normalize(s: str) -> str:
    return re.sub(r"[\s\"'“”‘’.,!?…\-–—()\[\]]+", "", (s or "").lower())


def similarity(a: str, b: str) -> float:
    a, b = normalize(a), normalize(b)
    if not a and not b:
        return 1.0
    return difflib.SequenceMatcher(None, a, b).ratio()


def compare(segments: list[dict], expected: list[dict], min_sim: float) -> tuple[list[dict], dict]:
    """segments = [{start, end, text}] จาก ASR · expected = [{shot_id, start_s, end_s, text}]"""
    issues, scores = [], {}
    for e in expected:
        heard = " ".join(s["text"] for s in segments if s["end"] > e["start_s"] and s["start"] < e["end_s"])
        sc = round(similarity(heard, e["text"]), 3)
        scores[e["shot_id"]] = sc
        if sc < min_sim:
            issues.append({"code": "ASR_MISMATCH", "severity": "warn", "shot_id": e["shot_id"],
                           "message_th": f"{e['shot_id']} ได้ยิน \"{heard[:60]}\" ไม่ตรงบท \"{e['text'][:60]}\" (คล้าย {sc:.2f})"})
    return issues, scores


def transcribe(path, settings: dict) -> list[dict]:
    from faster_whisper import WhisperModel  # โหลดเมื่อเปิดใช้เท่านั้น

    key = (settings.get("model", "small"), settings.get("compute_type", "int8"))
    if key not in _MODEL_CACHE:
        _MODEL_CACHE[key] = WhisperModel(key[0], device="cpu", compute_type=key[1])
    segs, _ = _MODEL_CACHE[key].transcribe(str(path), language=settings.get("language") or None, vad_filter=True)
    return [{"start": float(s.start), "end": float(s.end), "text": s.text} for s in segs]


@register("asr_qc", flag="enable_asr_qc")
def asr_qc(ctx: HookContext) -> HookResult:
    st = ctx.settings or {}
    if not ctx.expected_lines:
        return HookResult("asr_qc", "skipped", message_th="ไม่มีเนื้อร้อง/บทพูดให้เทียบ")
    try:
        segments = st.get("_segments") if "_segments" in st else transcribe(ctx.video_path, st)  # _segments ใช้ในเทสต์
    except ImportError:
        return HookResult("asr_qc", "skipped", message_th="ยังไม่ได้ติดตั้ง faster-whisper (pip install faster-whisper)")
    issues, scores = compare(segments, ctx.expected_lines, float(st.get("min_similarity", 0.55)))
    return HookResult("asr_qc", "warn" if issues else "passed", issues,
                      metrics={"segments": len(segments), "scores": scores})
