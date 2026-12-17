"""ทดสอบ studio/music_bridge.py: ย้ายเพลงจาก WORK_DIR/audio/ → refmods/from_music/ แบบปลอดภัย (ไม่ลบต้นฉบับ)

    python tests/test_music_bridge.py
"""
from __future__ import annotations

import json
import os
import shutil
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "studio"))

import music_bridge as mb  # noqa: E402

CHECKS = 0


def ok(cond, msg):
    global CHECKS
    if not cond:
        raise AssertionError(msg)
    CHECKS += 1
    print("✓", msg)


def write(path, data: bytes | str):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb" if isinstance(data, bytes) else "w") as fh:
        fh.write(data)


def main():
    tmp = tempfile.mkdtemp(prefix="rmb_music_")
    try:
        work = os.path.join(tmp, "RMB_Video_Source")
        inp = os.path.join(work, "refmods")
        dest = os.path.join(inp, "from_music")
        r = mb.migrate_legacy_audio(work, inp)
        ok(r["copied"] == [] and not os.path.exists(dest), "ไม่มี audio/ → ไม่ทำอะไร ไม่สร้างโฟลเดอร์")

        src = os.path.join(work, "audio")
        write(os.path.join(src, "song_a.wav"), b"A" * 100)
        write(os.path.join(src, "song_a.json"), json.dumps({"title": "เพลง A", "bpm": 120, "seed": 7}))
        write(os.path.join(src, "song_b.flac"), b"B" * 50)
        write(os.path.join(src, "album", "song_c.mp3"), b"C" * 30)
        write(os.path.join(src, "notes.txt"), "not audio")
        write(os.path.join(src, "half.wav.part"), b"x")
        write(os.path.join(src, ".hidden.wav"), b"x")
        write(os.path.join(dest, "song_b.flac"), b"b" * 10)        # ชื่อชน เนื้อหาต่าง → ห้ามเขียนทับ
        before = {p: open(os.path.join(src, p), "rb").read() for p in ("song_a.wav", "song_b.flac", "album/song_c.mp3")}

        r = mb.migrate_legacy_audio(work, inp)
        ok(sorted(r["copied"]) == ["album/song_c.mp3", "song_a.wav", "song_b_from_audio.flac"] and r["errors"] == [],
           f"คัดลอกเฉพาะไฟล์เสียง (รวมโฟลเดอร์ย่อย) ข้าม .txt / .part / ไฟล์ซ่อน ({r['copied']})")
        ok(all(open(os.path.join(src, p), "rb").read() == b for p, b in before.items()) and os.path.exists(os.path.join(src, "notes.txt")),
           "ไฟล์ต้นฉบับใน audio/ อยู่ครบ ไม่ถูกแก้/ลบ")
        ok(open(os.path.join(dest, "song_b.flac"), "rb").read() == b"b" * 10
           and open(os.path.join(dest, "song_b_from_audio.flac"), "rb").read() == b"B" * 50 and r["renamed"] == ["song_b_from_audio.flac"],
           "ชื่อชนแต่เนื้อหาต่าง: เก็บทั้งคู่ (เติม _from_audio) ไม่เขียนทับของเดิมใน from_music/")
        ok(os.path.isfile(os.path.join(dest, "song_a.json")), ".json ข้อมูลเพลงคัดลอกตามไฟล์เสียง")
        ok(not [f for f in os.listdir(dest) if f.endswith(".part")], "ไม่มีไฟล์ .part ค้าง (เขียน .part → rename)")
        marker = json.load(open(os.path.join(dest, mb.MARKER), encoding="utf-8"))
        ok(set(marker["files"]) == {"song_a.wav", "song_b.flac", "album/song_c.mp3"}
           and marker["files"]["song_b.flac"]["dest"] == "song_b_from_audio.flac", "จำไฟล์ที่คัดลอกแล้วใน .migrated_from_audio.json")

        r = mb.migrate_legacy_audio(work, inp)
        ok(r["copied"] == [] and r["skipped"] == 3, "รันซ้ำ: ไม่คัดลอกซ้ำ (ครั้งเดียวต่อไฟล์)")
        os.remove(os.path.join(dest, "song_a.wav"))
        r = mb.migrate_legacy_audio(work, inp)
        ok(r["copied"] == [] and not os.path.exists(os.path.join(dest, "song_a.wav")),
           "ผู้ใช้ลบเพลงออกจาก from_music/ เอง → ไม่ฟื้นกลับมา")
        write(os.path.join(src, "song_new.wav"), b"N" * 20)
        write(os.path.join(dest, "song_d.wav"), b"D" * 40)
        write(os.path.join(src, "song_d.wav"), b"D" * 40)
        r = mb.migrate_legacy_audio(work, inp)
        ok(r["copied"] == ["song_new.wav"] and r["skipped"] == 4,
           "เพลงใหม่ที่ music-colab รุ่นเก่ายังส่งเข้า audio/ ถูกคัดลอกรอบถัดไป · ปลายทางมีไฟล์ขนาดเท่ากันแล้ว → ข้าม")

        audios = ["from_music/album/song_c.mp3", "from_music/song_a.wav", "voice.wav"]
        write(os.path.join(dest, "song_a.json"), json.dumps({"title": "เพลง A", "bpm": 120, "seed": 7, "x": {"a": 1}}))
        lst = mb.music_list(inp, audios)
        ok(lst == [{"file": "from_music/album/song_c.mp3"}, {"file": "from_music/song_a.wav", "title": "เพลง A", "bpm": 120}],
           "music_list: เฉพาะ from_music/ พร้อม title/bpm จาก .json (ไม่เอาฟิลด์อื่น)")
        write(os.path.join(dest, "album", "song_c.json"), "{not json")
        ok(mb.music_list(inp, audios)[0] == {"file": "from_music/album/song_c.mp3"}, "music_list: .json เสียไม่ทำให้ล้ม")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    print(f"ALL OK ({CHECKS} checks)")


if __name__ == "__main__":
    main()
