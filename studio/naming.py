"""Smart Output Naming: ตั้งชื่อไฟล์ผลลัพธ์ตามความละเอียดจริง (ffprobe) และเครื่องมืออัพสเกล

    เรนเดอร์ครั้งแรก : {ชื่องาน}_{YYYYmmdd_HHMMSS}[_s02]_{W}x{H}.mp4      เช่น H3_Ref2VA_20261214_150002_864x480.mp4
    อัพสเกล          : {ชื่อเดิม}_UP-{ระดับ}_{เครื่องมือ}.mp4             เช่น ..._864x480_UP-1080p_SeedVR2.mp4
    อัพสเกล 2 ต่อ     : {ชื่อเดิม}_UP-2K_SeedVR2-FlashVSR1.1.mp4
    ไฟล์รวม           : {ชื่องาน}_FULL_{W}x{H}.mp4 หรือ {ชื่องาน}_FULL_UP-2K_SeedVR2-FlashVSR1.1.mp4

ไม่เขียนทับไฟล์เดิมเสมอ (ชื่อชนกันจะต่อท้าย _v2, _v3, ...) และไม่ต่อ tag เดิมซ้ำ
"""
from __future__ import annotations

import json
import math
import os
import re
import subprocess

# ระดับความละเอียดมาตรฐาน (กว้าง×สูงแนวนอน) ใช้ตัวที่ใกล้ที่สุดตามจำนวนพิกเซล (สเกล log)
LEVELS = [("480p", 854 * 480), ("720p", 1280 * 720), ("1080p", 1920 * 1080), ("2K", 2560 * 1440), ("4K", 3840 * 2160),
          ("8K", 7680 * 4320)]
UP_TAG = re.compile(r"_UP-[0-9A-Za-z.]+_[0-9A-Za-z.\-]+$")
RES_TAG = re.compile(r"_\d{2,5}x\d{2,5}$")
COMFY_SUFFIX = re.compile(r"_\d{5}_?$")


def probe(path: str) -> tuple[int, int] | None:
    """ขนาดภาพจริงของวิดีโอ/ภาพ (กว้าง, สูง) ด้วย ffprobe คืน None ถ้าอ่านไม่ได้"""
    try:
        out = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
                              "stream=width,height:stream_side_data=rotation", "-of", "json", path],
                             capture_output=True, text=True, timeout=20)
        st = (json.loads(out.stdout or "{}").get("streams") or [{}])[0]
        w, h = int(st["width"]), int(st["height"])
        rot = next((abs(int(d.get("rotation", 0))) for d in st.get("side_data_list") or [] if "rotation" in d), 0)
        return (h, w) if rot in (90, 270) else (w, h)
    except Exception:
        return None


def level(w: int, h: int) -> str:
    px = max(1, w * h)
    return min(LEVELS, key=lambda lv: abs(math.log(px / lv[1])))[0]


def up_tag(w: int, h: int, tools: list[str], fixed_level: str | None = None) -> str:
    return f"_UP-{fixed_level or level(w, h)}_{'-'.join(tools)}"


def unique(path: str) -> str:
    """ไม่เขียนทับไฟล์ที่มีอยู่: ต่อท้าย _v2, _v3, ..."""
    if not os.path.exists(path):
        return path
    base, ext = os.path.splitext(path)
    n = 2
    while os.path.exists(f"{base}_v{n}{ext}"):
        n += 1
    return f"{base}_v{n}{ext}"


def clean_stem(name: str) -> str:
    """ชื่อเดิมโดยตัด counter ของ ComfyUI (_00001_) ออก"""
    stem = os.path.splitext(os.path.basename(name))[0]
    return COMFY_SUFFIX.sub("", stem)


UP_SPLIT = re.compile(r"_UP[-_]")


def source_stems(name: str) -> list[str]:
    """ชื่อไฟล์ต้นฉบับที่เป็นไปได้ (ไม่มีนามสกุล) ของไฟล์อัพสเกล ใกล้สุดก่อน: ตัดที่ _UP- / _UP_ ตัวท้ายสุดก่อน
    ..._864x480_UP-1080p_SeedVR2_v2.mp4 → [..._864x480] · a_UP-480p_X_UP-4x_Y.mp4 → [a_UP-480p_X, a]
    ไฟล์ที่ไม่ใช่ผลอัพสเกล → [] · ใช้หาไฟล์ Before ให้ตัวเทียบ Before/After"""
    stem = os.path.splitext(os.path.basename(name))[0]
    return [stem[:m.start()] for m in reversed(list(UP_SPLIT.finditer(stem))) if m.start() > 0]


def render_name(job_name: str, shot: int, n_shots: int, size: tuple[int, int] | None, ext: str) -> str:
    s = job_name + (f"_s{shot:02d}" if n_shots > 1 else "")
    return f"{s}_{size[0]}x{size[1]}{ext}" if size else f"{s}{ext}"


def upscaled_name(src_name: str, size: tuple[int, int] | None, tools: list[str], ext: str = ".mp4",
                  fixed_level: str | None = None) -> str:
    stem = clean_stem(src_name)
    if not size:
        return f"{stem}_UP_{'-'.join(tools)}{ext}"
    tag = up_tag(size[0], size[1], tools, fixed_level)
    if stem.endswith(tag):                      # อัพสเกลซ้ำด้วยสูตรเดิม: ไม่ต่อ tag ซ้ำ (unique() จะเติม _v2)
        return stem + ext
    return stem + tag + ext


def rename_output(output_dir: str, item: dict, new_name: str) -> dict:
    """เปลี่ยนชื่อไฟล์ใน outputs/ (โฟลเดอร์เดิม) คืน item ใหม่ ถ้าเปลี่ยนไม่ได้คืน item เดิม"""
    sub = item.get("subfolder") or ""
    src = os.path.join(output_dir, sub, item["filename"])
    if os.path.basename(src) == new_name or not os.path.exists(src):
        return item
    dst = unique(os.path.join(output_dir, sub, new_name))
    try:
        os.rename(src, dst)
    except OSError:
        return item
    return {**item, "filename": os.path.basename(dst)}
