"""คลัง Asset (RMB Studio v3 · P5): ไฟล์อ้างอิงใน refmods/ + ข้อมูลเสริมไม่บังคับ + ถังขยะ

- ไฟล์ข้อมูลเสริม (ไม่บังคับ) วางคู่กับไฟล์: refmods/<rel>.meta.json
      {"kind": "character|location|prop|style|other", "scope": "global" | "<project id>",
       "tags": ["hero", "rain"], "note": "...", "fav": true}
  ไม่มีไฟล์ = ค่าเริ่มต้น (kind ตามชนิดไฟล์, scope global) · ไฟล์เดิมใน refmods/ ใช้ได้เหมือนเดิมทุกอย่าง
- ลบ = ย้ายไปถังขยะ <root>/_System/trash/refmods/<เวลา>__<ชื่อไฟล์> (+ ไฟล์ .meta.json และ .json คู่กันของเพลง)
  พร้อมไฟล์ <ชื่อในถัง>.origin.json บอกที่อยู่เดิม → กู้คืนกลับที่เดิมได้ (ชื่อชน = ต่อท้าย _restored)
"""
from __future__ import annotations

import json
import os
import re
import shutil
import time

KINDS = ("character", "location", "prop", "style", "other")
META_SUFFIX = ".meta.json"
ORIGIN_SUFFIX = ".origin.json"
TAG_RE = re.compile(r"[^\wก-๙\-]+")
SCOPE_RE = re.compile(r"^[\w\-ก-๙]{1,80}$")
MAX_TAGS = 12


def _rel_ok(rel: str) -> bool:
    return bool(rel) and not rel.startswith(("/", "\\")) and ".." not in rel.replace("\\", "/").split("/")


def meta_path(root: str, rel: str) -> str:
    return os.path.join(root, rel + META_SUFFIX)


def clean_tags(value) -> list[str]:
    """'hero, #rain  @city' หรือ ["hero", "rain"] → ["hero", "rain", "city"] (ไม่ซ้ำ ตัวเล็กไม่บังคับ สูงสุด 12)"""
    raw = value if isinstance(value, list) else re.split(r"[,\s]+", str(value or ""))
    out, seen = [], set()
    for t in raw:
        t = TAG_RE.sub("", str(t).strip().lstrip("#@"))[:32]
        if t and t.lower() not in seen:
            seen.add(t.lower())
            out.append(t)
        if len(out) >= MAX_TAGS:
            break
    return out


def clean_meta(b: dict) -> dict:
    """ค่าจากหน้าเว็บ → ข้อมูลที่เก็บ (ค่าเริ่มต้นไม่ถูกเขียน: kind ว่าง, scope global, tags ว่าง, note ว่าง, fav false)"""
    b = b if isinstance(b, dict) else {}
    out: dict = {}
    kind = str(b.get("kind") or "").strip().lower()
    if kind:
        if kind not in KINDS:
            raise ValueError(f"ชนิดต้องเป็น {' / '.join(KINDS)}")
        out["kind"] = kind
    scope = str(b.get("scope") or "global").strip()
    if scope != "global":
        if not SCOPE_RE.match(scope):
            raise ValueError("scope ต้องเป็น global หรือรหัสโปรเจกต์")
        out["scope"] = scope
    tags = clean_tags(b.get("tags"))
    if tags:
        out["tags"] = tags
    note = str(b.get("note") or "").strip()[:300]
    if note:
        out["note"] = note
    if b.get("fav") is True:
        out["fav"] = True
    return out


def read_meta(root: str, rel: str) -> dict:
    try:
        with open(meta_path(root, rel), encoding="utf-8") as fh:
            data = json.load(fh)
        return clean_meta(data) if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def write_meta(root: str, rel: str, meta: dict) -> dict:
    """เขียนแบบ atomic · ข้อมูลว่าง (ค่าเริ่มต้นทั้งหมด) = ลบไฟล์ .meta.json ทิ้ง"""
    p = meta_path(root, rel)
    meta = clean_meta(meta)
    if not meta:
        try:
            os.remove(p)
        except FileNotFoundError:
            pass
        return {}
    tmp = p + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(meta, fh, ensure_ascii=False, indent=1)
    os.replace(tmp, p)
    return meta


def list_assets(root: str, media: dict, chars: list[dict] | None = None) -> list[dict]:
    """ภาพ / วิดีโอ / เสียงใน refmods/ + ข้อมูลเสริม + ตัวละครที่ใช้ไฟล์นี้ · ใหม่สุดก่อน"""
    used: dict[str, list[str]] = {}
    for c in chars or []:
        files = {c.get("image")} | set((c.get("views") or {}).values())
        for f in filter(None, files):
            used.setdefault(f, []).append(c.get("name", ""))
    titles = {m["file"]: m.get("title") for m in media.get("music") or [] if m.get("title")}
    out = []
    for typ, key in (("image", "images"), ("video", "videos"), ("audio", "audios")):
        for rel in media.get(key) or []:
            p = os.path.join(root, rel)
            try:
                st = os.stat(p)
            except OSError:
                continue
            parts = rel.split("/")
            item = {"file": rel, "type": typ, "folder": parts[0] if len(parts) > 1 else "", "size": st.st_size,
                    "mtime": round(st.st_mtime, 1), "meta": read_meta(root, rel)}
            if rel in used:
                item["chars"] = sorted(set(used[rel]))
            if rel in titles:
                item["title"] = titles[rel]
            out.append(item)
    out.sort(key=lambda x: (-x["mtime"], x["file"]))
    return out


# ------------------------------------------------------------------ ถังขยะ
def _companions(root: str, rel: str) -> list[str]:
    """ไฟล์ที่ย้ายไปด้วย: .meta.json และ .json คู่กันของเพลงจาก rmb-music-colab"""
    out = [rel + META_SUFFIX]
    side = os.path.splitext(rel)[0] + ".json"
    if rel.startswith("from_music/") and os.path.isfile(os.path.join(root, side)):
        out.append(side)
    return [x for x in out if os.path.isfile(os.path.join(root, x))]


def trash_file(root: str, rel: str, trash_dir: str, now: float | None = None) -> str:
    """ย้าย refmods/<rel> (+ ไฟล์คู่) ไปถังขยะ · คืนชื่อในถัง"""
    if not _rel_ok(rel):
        raise ValueError("ชื่อไฟล์ไม่ถูกต้อง")
    src = os.path.join(root, rel)
    if not os.path.isfile(src):
        raise FileNotFoundError(rel)
    os.makedirs(trash_dir, exist_ok=True)
    stamp = time.strftime("%Y%m%d_%H%M%S", time.localtime(now or time.time()))
    base = f"{stamp}__{os.path.basename(rel)}"
    name, k = base, 2
    while os.path.exists(os.path.join(trash_dir, name)):
        stem, ext = os.path.splitext(base)
        name = f"{stem}_{k}{ext}"
        k += 1
    comps = _companions(root, rel)
    shutil.move(src, os.path.join(trash_dir, name))
    moved = []
    for c in comps:
        dst = name + c[len(rel):] if c.startswith(rel) else name + "__" + os.path.basename(c)
        shutil.move(os.path.join(root, c), os.path.join(trash_dir, dst))
        moved.append([c, dst])
    with open(os.path.join(trash_dir, name + ORIGIN_SUFFIX), "w", encoding="utf-8") as fh:
        json.dump({"file": rel, "trashed_at": now or time.time(), "companions": moved}, fh, ensure_ascii=False)
    return name


def list_trash(trash_dir: str) -> list[dict]:
    out = []
    if not os.path.isdir(trash_dir):
        return out
    for f in os.listdir(trash_dir):
        if not f.endswith(ORIGIN_SUFFIX):
            continue
        name = f[: -len(ORIGIN_SUFFIX)]
        try:
            with open(os.path.join(trash_dir, f), encoding="utf-8") as fh:
                o = json.load(fh)
        except (OSError, ValueError):
            continue
        if os.path.isfile(os.path.join(trash_dir, name)):
            out.append({"name": name, "file": o.get("file", ""), "trashed_at": o.get("trashed_at", 0)})
    out.sort(key=lambda x: -float(x["trashed_at"] or 0))
    return out


def restore(root: str, trash_dir: str, name: str) -> str:
    """ย้ายกลับที่เดิม · ชื่อชน = <ชื่อ>_restored[_n] · คืนที่อยู่ใหม่ใน refmods/"""
    if not name or "/" in name or "\\" in name or name.startswith("."):
        raise ValueError("ชื่อไม่ถูกต้อง")
    op = os.path.join(trash_dir, name + ORIGIN_SUFFIX)
    with open(op, encoding="utf-8") as fh:
        o = json.load(fh)
    rel = str(o.get("file") or "")
    if not _rel_ok(rel) or not os.path.isfile(os.path.join(trash_dir, name)):
        raise FileNotFoundError(name)
    stem, ext = os.path.splitext(rel)
    dst, k = rel, 1
    while os.path.exists(os.path.join(root, dst)):
        dst = f"{stem}_restored{'' if k == 1 else f'_{k}'}{ext}"
        k += 1
    os.makedirs(os.path.dirname(os.path.join(root, dst)) or root, exist_ok=True)
    shutil.move(os.path.join(trash_dir, name), os.path.join(root, dst))
    for orig, tname in o.get("companions") or []:
        tp = os.path.join(trash_dir, tname)
        if not os.path.isfile(tp) or not _rel_ok(orig):
            continue
        target = dst + orig[len(rel):] if orig.startswith(rel) else (os.path.splitext(dst)[0] + ".json" if orig.endswith(".json") else orig)
        if not os.path.exists(os.path.join(root, target)):
            shutil.move(tp, os.path.join(root, target))
    os.remove(op)
    return dst
