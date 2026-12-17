"""Character Sheet (Studio v2.14 · Phase 2b): ภาพ 4 มุมของตัวละคร

โปรไฟล์ตัวละครเดิมใน WORK_DIR/studio_characters.json = {name, image, desc, saved_at}
เพิ่มฟิลด์ไม่บังคับ `views` = {"front"|"back"|"side"|"face"|"sheet": "<ไฟล์ใน refmods/>"}
ไฟล์เก่าที่ไม่มี `views` ยังอ่านได้เหมือนเดิม

ภาพมุมต่าง ๆ หาให้อัตโนมัติจากชื่อไฟล์ใน refmods/ (เน้น refmods/from_image/ ที่ rmb-image-colab ส่งเข้ามา)
    <ชื่อตัวละคร>_front.png · alice-back.jpg · from_image/Alice_side_v2.webp · alice_turnaround.png (= sheet)
ค่าที่ผู้ใช้เลือกเองใน `views` ชนะค่าที่หาอัตโนมัติเสมอ
"""
from __future__ import annotations

import os
import re

VIEWS = ("front", "back", "side", "face")
SLOTS = VIEWS + ("sheet",)          # sheet = แผ่นรวมหลายมุม (เช่น ผลจาก preset h3_image_turnaround)
ALIAS = {"turnaround": "sheet", "profile": "side", "closeup": "face", "close": "face", "head": "face"}
_VIEW_RE = re.compile(r"^(?P<key>.+?)[ _\-](?P<view>front|back|side|face|sheet|turnaround|profile|closeup|head)"
                      r"(?:[ _\-]v?\d+)?$", re.I)


def slug(text: str) -> str:
    """ชื่อเทียบไฟล์: ตัวเล็ก ช่องว่าง/ขีด → _"""
    return re.sub(r"[\s\-]+", "_", (text or "").strip().lower()).strip("_")


def parse_view(rel: str) -> tuple[str, str] | None:
    """'from_image/Alice_front_v2.png' → ('alice', 'front') · ไม่ใช่ไฟล์มุม → None"""
    stem = os.path.splitext(os.path.basename(rel or ""))[0]
    m = _VIEW_RE.match(stem)
    if not m:
        return None
    view = m.group("view").lower()
    return slug(m.group("key")), ALIAS.get(view, view)


def keys_for(char: dict) -> set[str]:
    """ชื่อที่ใช้จับคู่ไฟล์ของตัวละคร: ชื่อโปรไฟล์ + ชื่อไฟล์ภาพโปรไฟล์ (ตัด _front ฯลฯ ออก)"""
    keys = {slug(char.get("name", ""))}
    img = char.get("image") or ""
    pv = parse_view(img)
    keys.add(pv[0] if pv else slug(os.path.splitext(os.path.basename(img))[0]))
    return {k for k in keys if k}


def auto_views(char: dict, images: list[str]) -> dict[str, str]:
    """ภาพมุมจากชื่อไฟล์ · ไฟล์ใน from_image/ ก่อน แล้วไฟล์ใหม่กว่า (ชื่อเรียงมากกว่า) ก่อน"""
    keys, out = keys_for(char), {}
    ranked = sorted(images, key=lambda f: (not f.startswith("from_image/"), [-ord(c) for c in f]))
    for f in ranked:
        pv = parse_view(f)
        if pv and pv[0] in keys and pv[1] not in out:
            out[pv[1]] = f
    return out


def clean_views(raw, exists) -> dict[str, str]:
    """รับเฉพาะช่องที่รู้จักและไฟล์ที่มีจริงใน refmods/ (exists(rel) -> bool) · ค่าว่าง = ไม่ตั้ง"""
    out = {}
    if isinstance(raw, dict):
        for k, v in raw.items():
            k = ALIAS.get(str(k).lower(), str(k).lower())
            if k in SLOTS and isinstance(v, str) and v and exists(v):
                out[k] = v
    return out


def enrich(chars: list[dict], images: list[str]) -> list[dict]:
    """เพิ่ม views_auto (จากชื่อไฟล์) และ sheet (ค่าที่ใช้จริง = views ทับ views_auto) ให้หน้าเว็บ · ไม่แก้ไฟล์บน Drive"""
    out = []
    for c in chars:
        if not isinstance(c, dict):
            continue
        auto = auto_views(c, images)
        mine = c.get("views") if isinstance(c.get("views"), dict) else {}
        d = dict(c)
        d["views_auto"] = auto
        d["sheet"] = {k: mine.get(k) or auto.get(k) or "" for k in SLOTS}
        out.append(d)
    return out
