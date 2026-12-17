"""AutoFlow · ประกอบ prompt ของ MiniMax H3 จาก storyboard, content_hash, seed และการเชื่อมเฟรม (Frame Bridging)

ฟังก์ชันในไฟล์นี้ไม่แตะ GPU / ComfyUI จึงทดสอบได้บนเครื่องธรรมดา
"""
from __future__ import annotations

import hashlib
import json
import re
import subprocess

import numpy as np

TAG_RE = re.compile(r"<Picture ([1-9])>")
SLOTS = ("picture_1", "picture_2", "picture_3")
CHAIN_MAX = 4                         # continuous ติดกันได้ไม่เกิน 4 ช็อต (กฎ AutoFlow)
SEED_MAX = 4294967295


# ---------------------------------------------------------------- prompt
def _ensure_lock(text: str, lock: str) -> str:
    text = re.sub(r"\s+", " ", text or "").strip()
    if lock and not text.startswith(lock):
        text = lock.rstrip(". ") + ". " + text
    return text


def _quote(s: str | None, n: int = 90) -> str:
    s = re.sub(r"\s+", " ", str(s or "")).replace('"', "'").replace("“", "'").replace("”", "'").strip()
    return s[:n]


SHOT_TYPES = ("VOCAL_SYNC", "NATIVE_DIALOGUE", "B_ROLL")


def shot_type_of(shot: dict) -> str:
    """shot_type ของช็อต (storyboard / manifest เก่าที่ไม่มีฟิลด์นี้ อนุมานจาก label)
    VOCAL_SYNC = ลิปซิงก์กับ <Audio 1>, NATIVE_DIALOGUE = H3 พูดเองจากข้อความในเครื่องหมายคำพูด, B_ROLL = ไม่มีเสียงพูด"""
    st = (shot or {}).get("shot_type")
    if st in SHOT_TYPES:
        return st
    return "B_ROLL" if (shot or {}).get("label", "B-ROLL") == "B-ROLL" else "VOCAL_SYNC"


def build_prompt(shot: dict, sb: dict, override: str | None = None) -> str:
    """prompt ที่ส่งเข้า H3 = look_bible.style_lock_en + คำบรรยายฉาก (prompt_override ถ้ามี) + Camera: camera_movement

    - VOCAL_SYNC (VOCAL / DIALOGUE เดิม): มีเนื้อร้อง/บทพูดในเครื่องหมายคำพูดและ <Audio 1> เสมอ (ใส่ให้ถ้าบทไม่มี)
    - NATIVE_DIALOGUE: ไม่มี <Audio 1> (ไม่ส่งเสียงอ้างอิง) แต่ต้องมีบทพูดในเครื่องหมายคำพูดให้ H3 เจนเสียงพูดเอง
    - B_ROLL: ไม่มี <Audio 1> (ไม่ส่งเสียงอ้างอิง)
    """
    lb = sb.get("look_bible") or {}
    lock = lb.get("style_lock_en") or (sb.get("style") or {}).get("visual_style_en") or ""
    text = _ensure_lock(override or shot.get("prompt_override") or shot["prompt_en"], lock)
    label = shot.get("label", "B-ROLL")
    st = shot_type_of(shot)
    if st == "B_ROLL":
        text = text.replace("<Audio 1>", "the soundtrack")
    elif st == "NATIVE_DIALOGUE":
        text = re.sub(r"\s*(in sync with|lip-?synced to|matching) <Audio 1>", "", text)
        text = text.replace("<Audio 1>", "their own voice")
        if '"' not in text:
            line = (shot.get("dialogue") or {}).get("line") or shot.get("lyrics")
            if line:
                sent = f'<Picture 1> says "{_quote(line)}" in a natural voice.'
                i = text.find(" Sound:")
                text = text[:i] + " " + sent + text[i:] if i >= 0 else text + " " + sent
        if " Sound:" not in text:
            text += " Sound: the spoken line in the character's own natural voice, light room tone."
    else:
        if '"' not in text:
            line = shot.get("lyrics") if label == "VOCAL" else (shot.get("dialogue") or {}).get("line")
            if line:
                verb = "sings" if label == "VOCAL" else "says"
                sent = f'<Picture 1> {verb} "{_quote(line)}" in sync with <Audio 1>.'
                i = text.find(" Sound:")
                text = text[:i] + " " + sent + text[i:] if i >= 0 else text + " " + sent
        if "<Audio 1>" not in text:
            text += " Sound: the sung vocal from <Audio 1>." if label == "VOCAL" else " Sound: the spoken line from <Audio 1>."
    cam = (shot.get("camera_movement") or "").strip().rstrip(".")
    if cam and cam.lower() not in text.lower():
        text += f" Camera: {cam}."
    return re.sub(r"\s{2,}", " ", text).strip()


def renumber_refs(prompt: str, refs: dict, bridge: bool = False) -> tuple[str, list[str]]:
    """H3 จับคู่ <Picture n> กับภาพลำดับที่ n ของ ref_images จึงต้องเรียงใหม่ให้ต่อกัน
    เช่น refs = {picture_1: None, picture_3: loc_x} → prompt ใช้ <Picture 1> แทน <Picture 3> และ ref_ids = [loc_x]
    bridge = True: <Picture 4> (เฟรมเชื่อมจากช็อตก่อน) กลายเป็นภาพลำดับถัดจาก refs และ ref_ids ต่อท้ายด้วย __bridge__"""
    ordered, mapping = [], {}
    for i, slot in enumerate(SLOTS, start=1):
        rid = (refs or {}).get(slot)
        if rid:
            ordered.append(rid)
            mapping[str(i)] = str(len(ordered))
    if bridge:
        ordered.append("__bridge__")
        mapping["4"] = str(len(ordered))
    had_tag = "<Picture 4>" in prompt
    out = TAG_RE.sub(lambda m: f"<Picture {mapping[m.group(1)]}>" if m.group(1) in mapping else "the subject", prompt)
    if bridge and not had_tag:              # อ้างถึงช็อตก่อนด้วยคำพูด: ระบุช่องภาพของเฟรมเชื่อมให้ชัด
        tag = f"<Picture {mapping['4']}>"
        out, n = re.subn(r"(the )?(previous shot|last frame)", lambda m: f"{m.group(0)} ({tag})", out, count=1, flags=re.I)
        if not n:
            out += f" Continue from {tag}."
    return out, ordered


# ---------------------------------------------------------------- hash / seed
def canonical(obj) -> str:
    return json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def content_hash(*, prompt_en: str, ref_sha256: list, audio_sha256: str | None, seed: int, render_frames: int,
                 preset: str, width: int, height: int, steps: int | None, extra: dict | None = None) -> str:
    """sha256 ของ JSON มาตรฐานตาม schema (manifest.shots[].draft.content_hash)"""
    d = {"prompt_en": prompt_en, "ref_sha256": list(ref_sha256), "audio_sha256": audio_sha256, "seed": int(seed),
         "render_frames": int(render_frames), "preset": preset, "width": int(width), "height": int(height),
         "steps": steps}
    if extra:
        d["extra"] = extra
    return hashlib.sha256(canonical(d).encode("utf-8")).hexdigest()


def upscale_hash(draft_hash: str, recipe: str) -> str:
    return hashlib.sha256(canonical({"draft": draft_hash, "recipe": recipe}).encode()).hexdigest()


def pick_seed(seed_base: int, index: int, attempt: int, history: list, new_seed: bool) -> int:
    """seed คงที่ตามช็อต (resume ได้ผลเดิม) รอบ retry หรือ new_seed เลื่อนไปค่าที่ไม่ซ้ำ seed_history"""
    s = (int(seed_base) + index * 7919 + max(0, attempt - 1) * 104729) % SEED_MAX
    used = set(int(x) for x in history or [])
    if new_seed and attempt <= 1:
        s = (s + 104729) % SEED_MAX
    while s in used or s == 0:
        s = (s + 104729) % SEED_MAX
    return s


# ---------------------------------------------------------------- transitions
def bridge_plan(sb_shots: list[dict]) -> dict:
    """shot_id -> shot_id ก่อนหน้าที่ต้องเชื่อมเฟรม (เฉพาะ continuous; cut / match_cut ไม่เชื่อม)
    สาย continuous ยาวเกิน CHAIN_MAX ช็อต ตัดเป็นช็อตใหม่ (ไม่เชื่อม) กันภาพเพี้ยนสะสม"""
    plan, run = {}, 0
    for i, s in enumerate(sb_shots):
        if i > 0 and s.get("transition_in") == "continuous":
            run += 1
            if run + 1 <= CHAIN_MAX:
                plan[s["shot_id"]] = (s.get("continuity") or {}).get("carry_over_from") or sb_shots[i - 1]["shot_id"]
            else:
                run = 0
        else:
            run = 0
    return plan


def laplacian_var(gray: np.ndarray) -> float:
    g = gray.astype(np.float32)
    lap = (-4 * g[1:-1, 1:-1] + g[:-2, 1:-1] + g[2:, 1:-1] + g[1:-1, :-2] + g[1:-1, 2:])
    return float(lap.var())


def sharpest_tail_frame(video: str, end_frame: int, out_png: str, n: int = 5, ffmpeg: str = "ffmpeg",
                        size: tuple[int, int] | None = None) -> dict:
    """เลือกเฟรมที่คมที่สุด (Laplacian variance สูงสุด) จาก n เฟรมก่อน end_frame (= trim_frames ของช็อตก่อน
    เพราะส่วนเกินของ render_frames ถูกตัดทิ้งตอนต่อไฟล์) แล้วบันทึกเป็น PNG ให้ LoadImage"""
    start = max(0, int(end_frame) - n)
    w, h = size or (0, 0)
    if not w:
        pr = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height",
                             "-of", "csv=p=0", video], capture_output=True, text=True, timeout=30)
        w, h = (int(x) for x in pr.stdout.strip().split(",")[:2])
    raw = subprocess.run([ffmpeg, "-v", "error", "-i", video, "-vf", f"select='between(n\\,{start}\\,{end_frame - 1})'",
                          "-vsync", "0", "-f", "rawvideo", "-pix_fmt", "gray", "-"], capture_output=True, timeout=120).stdout
    fsz = w * h
    frames = [np.frombuffer(raw[i * fsz:(i + 1) * fsz], np.uint8).reshape(h, w) for i in range(len(raw) // fsz)] if fsz else []
    if not frames:
        raise ValueError(f"อ่านเฟรม {start}-{end_frame - 1} จาก {video} ไม่ได้")
    scores = [laplacian_var(f) for f in frames]
    best = int(np.argmax(scores))
    idx = start + best
    subprocess.run([ffmpeg, "-v", "error", "-y", "-i", video, "-vf", f"select='eq(n\\,{idx})'", "-vsync", "0",
                    "-frames:v", "1", out_png], check=True, timeout=120)
    return {"frame": idx, "scores": [round(s, 2) for s in scores], "path": out_png}


def prompt_mentions_bridge(prompt: str) -> bool:
    """ใส่เฟรมเชื่อมเป็นภาพอ้างอิงด้วย เมื่อ prompt อ้างถึง <Picture 4> (ช่องถัดจาก 3 กล่อง) หรือเฟรมของช็อตก่อน"""
    return "<Picture 4>" in prompt or bool(re.search(r"previous shot|last frame|same frame", prompt, re.I))
