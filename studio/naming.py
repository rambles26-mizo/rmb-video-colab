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


# ------------------------------------------------------------------ v3 P6 ชื่อไฟล์แบบมีโครงสร้าง (ใช้ตอน Finalize)
#   {YYYYMMDD}_{project_or_cat}_{source}_{res}_{take}_{shortid}.{ext}
#   เช่น 20261218_RainyBangkok_i2v_1080p_A_3f9c2a.mp4 · 20261218_drama_story_480p_full_8b1d0e.mp4
# ไฟล์ใน outputs/ ของโหมด Manual ยังตั้งชื่อแบบเดิม (render_name / upscaled_name) เพื่อไม่ให้ของเดิมพัง
SOURCE_SHORT = {"ref2va": "i2v", "ref2v": "i2v", "i2v": "i2v", "i2va": "i2v", "t2v": "t2v", "t2va": "t2v", "fl2v": "fl2v",
                "fl2va": "fl2v", "v2v": "v2v", "v2x": "v2v", "image": "img", "p2i": "img", "cpp3d": "3d", "story": "story"}
UP_SHORT = {"seedvr2": "sv2", "flashvsr": "fvsr", "seedvr2_flashvsr": "sv2-fvsr", "ultrasharp": "usharp", "relayvsr": "rvsr",
            "smart": "smart"}
STRUCT_RE = re.compile(r"^(?P<date>\d{8})_(?P<project>.+)_(?P<source>[a-z0-9][a-z0-9\-]*)_(?P<res>\d{3,4}p|\d[Kk]|na)_"
                       r"(?P<take>[A-Z]{1,2}|full|\d{1,3})_(?P<id>[0-9a-f]{6})(?P<ext>\.[A-Za-z0-9]+)$")


def short_source(mode: str | None, upscale: str | None = None) -> str:
    """โหมดงาน → ชื่อสั้น {source} (ตรงกับชิปในหน้าเว็บ v3) · อัพสเกล = up-<สูตร>"""
    m = str(mode or "").lower()
    if m == "upscale" or upscale:
        u = str(upscale or "").lower()
        return "up" + (f"-{UP_SHORT.get(u, re.sub(r'[^a-z0-9]+', '-', u).strip('-'))}" if u else "")
    return SOURCE_SHORT.get(m, re.sub(r"[^a-z0-9]+", "-", m).strip("-") or "out")


def slug(text: str, limit: int = 40) -> str:
    """ชื่อโปรเจกต์ / หมวด ในชื่อไฟล์: ตัวอักษร ตัวเลข ไทย _ - (รหัสโปรเจกต์เดิมเช่น 20261215_RainyBangkok คงไว้) · อื่น ๆ → -
    อ่านกลับได้เพราะส่วนหลังโปรเจกต์ (source / res / take / id) ไม่มี _"""
    s = re.sub(r"[^\w\-ก-๙]+", "-", str(text or "")).strip("-_")
    return re.sub(r"-{2,}", "-", re.sub(r"_{2,}", "_", s))[:limit].strip("-_") or "rmb"


def res_label(size: tuple[int, int] | None) -> str:
    return level(*size) if size else "na"


def take_label(take) -> str:
    """0 → A, 1 → B … · "full" = ไฟล์รวมทั้งตอน · None = A"""
    if take in (None, ""):
        return "A"
    if isinstance(take, str) and not take.isdigit():
        t = take.strip()
        return t if t == "full" or re.fullmatch(r"[A-Z]{1,2}", t) else "A"
    n = int(take)
    return chr(65 + n) if 0 <= n < 26 else str(n + 1)


def short_id(*parts) -> str:
    import hashlib
    return hashlib.sha1("|".join(str(p) for p in parts).encode("utf-8")).hexdigest()[:6]


def structured_name(date: str, project: str, source: str, res: str, take: str, sid: str, ext: str) -> str:
    ext = ext if ext.startswith(".") else "." + ext
    src = re.sub(r"[^a-z0-9\-]+", "-", str(source).lower()).strip("-") or "out"
    proj = re.sub(r"^\d{8}_(?=.)", "", slug(project))          # รหัสโปรเจกต์ YYYYMMDD_Name → Name (ไม่ให้วันที่ซ้ำ 2 ครั้ง)
    return f"{date}_{proj}_{src}_{res}_{take}_{sid}{ext.lower()}"


def parse_structured(name: str) -> dict | None:
    """ชื่อแบบมีโครงสร้าง → {date, project, source, res, take, id, ext} · ชื่อแบบเดิม → None"""
    m = STRUCT_RE.match(os.path.basename(str(name or "")))
    return m.groupdict() if m else None
