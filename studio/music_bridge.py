"""🎵 เพลงจาก rmb-music-colab → Studio (มาตรฐานเดียวกับภาพใน refmods/from_image/)

ที่เก็บมาตรฐาน: WORK_DIR/refmods/from_music/  (= input ของ ComfyUI → LoadAudio อ่านได้ตรง ๆ, Studio สแกนเห็นเอง)
  MyDrive/ComfyUI/RMB_Video_Source/refmods/from_music/<ชื่อเพลง>.wav|.flac (+ <ชื่อเพลง>.json ข้อมูลเพลง ไม่บังคับ)

ย้ายของเดิม (ครั้งเดียวต่อไฟล์ ไม่ลบต้นฉบับ):
  rmb-music-colab รุ่นก่อนส่งเพลงไป WORK_DIR/audio/ ซึ่งอยู่นอก input ของ ComfyUI (Studio ไม่เห็น, LoadAudio อ่านไม่ได้)
  migrate_legacy_audio() คัดลอกไฟล์เสียง + .json คู่กัน จาก audio/ → refmods/from_music/ โดย
  - ไม่ลบ/ไม่แก้ไฟล์ใน audio/ เลย
  - เขียนแบบ .part → rename (Drive ไม่เห็นไฟล์ครึ่ง ๆ)
  - ปลายทางมีไฟล์ชื่อเดียวกันขนาดเท่ากันแล้ว → ข้าม · ชื่อซ้ำแต่ขนาดต่าง → เก็บทั้งคู่ (เติม _from_audio) ไม่เขียนทับ
  - จำไฟล์ที่คัดลอกแล้วใน refmods/from_music/.migrated_from_audio.json (ขนาด + เวลาแก้ไข)
    ไฟล์ที่เคยคัดลอกจะไม่ถูกคัดลอกซ้ำ แม้ผู้ใช้ลบออกจาก from_music/ ภายหลัง (ไม่ฟื้นไฟล์ที่ตั้งใจลบ)
  - ไฟล์ใหม่ที่ music-colab รุ่นเก่ายังส่งเข้า audio/ (ก่อนอัปเดต) จะถูกคัดลอกตอนเปิด Studio ครั้งถัดไป
"""
from __future__ import annotations

import json
import os
import shutil
import time

MUSIC_SUBDIR = "from_music"
LEGACY_SUBDIR = "audio"
MARKER = ".migrated_from_audio.json"
AUDIO_EXT = (".wav", ".mp3", ".flac", ".m4a", ".ogg", ".aac")
SIDECAR_KEYS = ("title", "bpm", "duration", "duration_s", "key", "style_prompt", "lyrics_language")


def music_dir(input_dir: str) -> str:
    return os.path.join(input_dir, MUSIC_SUBDIR)


def _load_marker(path: str) -> dict:
    try:
        with open(path, encoding="utf-8") as fh:
            data = json.load(fh)
        return data if isinstance(data, dict) and isinstance(data.get("files"), dict) else {"files": {}}
    except (OSError, ValueError):
        return {"files": {}}


def _save_marker(path: str, data: dict) -> None:
    tmp = path + ".part"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, indent=1)
    os.replace(tmp, path)


def _copy_atomic(src: str, dst: str) -> None:
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    part = dst + ".part"
    shutil.copy2(src, part)
    os.replace(part, dst)


def _free_name(dst: str) -> str:
    """ชื่อว่างสำหรับไฟล์ที่ชื่อชนแต่เนื้อหาต่าง: song.wav → song_from_audio.wav → song_from_audio_2.wav"""
    base, ext = os.path.splitext(dst)
    cand, k = f"{base}_from_audio{ext}", 2
    while os.path.exists(cand):
        cand, k = f"{base}_from_audio_{k}{ext}", k + 1
    return cand


def migrate_legacy_audio(work_dir: str, input_dir: str) -> dict:
    """คัดลอกเพลงจาก WORK_DIR/audio/ → input_dir/from_music/ (ไม่ลบต้นฉบับ) คืนสรุปผล"""
    src_root = os.path.join(work_dir, LEGACY_SUBDIR)
    out = {"copied": [], "skipped": 0, "renamed": [], "errors": [], "source": src_root, "dest": music_dir(input_dir)}
    if not os.path.isdir(src_root):
        return out
    dest_root = music_dir(input_dir)
    if os.path.realpath(src_root) == os.path.realpath(dest_root):
        return out
    marker_path = os.path.join(dest_root, MARKER)
    marker = _load_marker(marker_path)
    changed = False
    for root, dirs, files in os.walk(src_root):
        dirs[:] = sorted(d for d in dirs if not d.startswith((".", "_")))
        for f in sorted(files):
            if f.startswith(".") or f.endswith(".part") or not f.lower().endswith(AUDIO_EXT):
                continue
            src = os.path.join(root, f)
            rel = os.path.relpath(src, src_root).replace("\\", "/")
            try:
                st = os.stat(src)
                sig = {"size": st.st_size, "mtime": int(st.st_mtime)}
                seen = marker["files"].get(rel)
                if seen and seen.get("size") == sig["size"] and seen.get("mtime") == sig["mtime"]:
                    out["skipped"] += 1
                    continue
                dst = os.path.join(dest_root, rel)
                if os.path.exists(dst) and os.path.getsize(dst) == st.st_size:
                    out["skipped"] += 1           # มีอยู่แล้ว (เช่น music-colab รุ่นใหม่ส่งมาตรงแล้ว)
                else:
                    if os.path.exists(dst):
                        dst = _free_name(dst)
                        out["renamed"].append(os.path.relpath(dst, dest_root).replace("\\", "/"))
                    _copy_atomic(src, dst)
                    side = os.path.splitext(src)[0] + ".json"
                    side_dst = os.path.splitext(dst)[0] + ".json"
                    if os.path.isfile(side) and not os.path.exists(side_dst):
                        _copy_atomic(side, side_dst)
                    out["copied"].append(os.path.relpath(dst, dest_root).replace("\\", "/"))
                marker["files"][rel] = {**sig, "dest": os.path.relpath(dst, dest_root).replace("\\", "/"),
                                        "at": time.strftime("%Y-%m-%dT%H:%M:%S")}
                changed = True
            except OSError as e:
                out["errors"].append(f"{rel}: {e.strerror or e}")
    if changed:
        try:
            os.makedirs(dest_root, exist_ok=True)
            _save_marker(marker_path, marker)
        except OSError as e:
            out["errors"].append(f"{MARKER}: {e.strerror or e}")
    return out


def music_list(input_dir: str, audios: list[str]) -> list[dict]:
    """เพลงใน from_music/ (จากรายการเสียงที่สแกนแล้ว) พร้อมข้อมูลจาก .json คู่กัน (title, bpm, ความยาว) ถ้ามี"""
    out = []
    prefix = MUSIC_SUBDIR + "/"
    for rel in audios:
        if not rel.startswith(prefix):
            continue
        item = {"file": rel}
        try:
            with open(os.path.join(input_dir, os.path.splitext(rel)[0] + ".json"), encoding="utf-8") as fh:
                meta = json.load(fh)
            if isinstance(meta, dict):
                item.update({k: meta[k] for k in SIDECAR_KEYS if isinstance(meta.get(k), (str, int, float))})
        except (OSError, ValueError):
            pass
        out.append(item)
    return out
