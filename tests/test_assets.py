"""คลัง Asset (Studio v2.23 · v3 P5): ข้อมูลเสริม .meta.json + ถังขยะ + กู้คืน (ไม่ต้องมี ComfyUI)"""
from __future__ import annotations

import json
import os
import sys
import tempfile

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "studio"))
import assets as al  # noqa: E402

N = 0


def ok(cond, msg):
    global N
    if not cond:
        raise AssertionError(msg)
    N += 1
    print("✓", msg)


ok(al.clean_tags("hero, #rain  @city hero") == ["hero", "rain", "city"], "แท็ก: ตัด # @ ช่องว่าง ไม่ซ้ำ")
ok(al.clean_tags(["ตัวเอก", "a b", ""]) == ["ตัวเอก", "ab"], "แท็ก: ภาษาไทย + ตัดอักขระพิเศษ")
ok(len(al.clean_tags([f"t{i}" for i in range(30)])) == al.MAX_TAGS, "แท็ก: สูงสุด 12")
ok(al.clean_meta({}) == {} and al.clean_meta({"scope": "global", "fav": False, "tags": ""}) == {}, "ค่าเริ่มต้นไม่ถูกเขียน")
m = al.clean_meta({"kind": "Character", "scope": "20261215_RainyBangkok", "tags": "hero", "note": " x " * 200, "fav": True})
ok(m["kind"] == "character" and m["scope"] == "20261215_RainyBangkok" and m["tags"] == ["hero"] and len(m["note"]) <= 300 and m["fav"] is True,
   "meta: kind / scope โปรเจกต์ / note ≤ 300 / fav")
for bad in ({"kind": "monster"}, {"scope": "../x"}):
    try:
        al.clean_meta(bad)
        ok(False, f"ต้องปฏิเสธ {bad}")
    except ValueError:
        ok(True, f"ปฏิเสธ {bad}")

with tempfile.TemporaryDirectory() as tmp:
    root, trash = os.path.join(tmp, "refmods"), os.path.join(tmp, "_System", "trash", "refmods")
    os.makedirs(os.path.join(root, "from_music"))
    os.makedirs(os.path.join(root, "from_image"))
    for f in ("hero.png", "from_image/city.png", "from_music/song.mp3", "clip.mp4"):
        open(os.path.join(root, f), "wb").write(b"x" * 10)
    json.dump({"title": "Rain Song"}, open(os.path.join(root, "from_music", "song.json"), "w"))
    os.utime(os.path.join(root, "hero.png"), (1, 1))

    ok(al.write_meta(root, "hero.png", {"kind": "character", "tags": "hero"}) == {"kind": "character", "tags": ["hero"]}
       and os.path.isfile(os.path.join(root, "hero.png.meta.json")), "เขียน hero.png.meta.json คู่กับไฟล์")
    ok(al.read_meta(root, "hero.png")["kind"] == "character" and al.read_meta(root, "city.png") == {}, "อ่าน meta / ไม่มีไฟล์ = {}")
    open(os.path.join(root, "from_image", "city.png.meta.json"), "w").write("{bad json")
    ok(al.read_meta(root, "from_image/city.png") == {}, "meta เสีย = {} (ไม่ล้ม)")

    media = {"images": ["from_image/city.png", "hero.png"], "videos": ["clip.mp4"], "audios": ["from_music/song.mp3"],
             "music": [{"file": "from_music/song.mp3", "title": "Rain Song"}]}
    items = al.list_assets(root, media, [{"name": "Hero", "image": "hero.png", "views": {"front": "hero.png"}}])
    by = {x["file"]: x for x in items}
    ok(len(items) == 4 and items[-1]["file"] == "hero.png", "รายการ 4 ไฟล์ ใหม่สุดก่อน")
    ok(by["hero.png"]["type"] == "image" and by["hero.png"]["chars"] == ["Hero"] and by["hero.png"]["meta"]["tags"] == ["hero"],
       "ภาพ hero: ตัวละครที่ใช้ + meta")
    ok(by["from_music/song.mp3"]["type"] == "audio" and by["from_music/song.mp3"]["title"] == "Rain Song"
       and by["from_music/song.mp3"]["folder"] == "from_music", "เพลง: ชื่อเพลง + โฟลเดอร์ต้นทาง")
    ok(by["clip.mp4"]["type"] == "video" and by["clip.mp4"]["folder"] == "", "วิดีโอที่ root")

    ok(al.write_meta(root, "hero.png", {}) == {} and not os.path.exists(os.path.join(root, "hero.png.meta.json")), "meta ว่าง = ลบ .meta.json")
    al.write_meta(root, "hero.png", {"tags": "hero"})
    name = al.trash_file(root, "hero.png", trash, now=1765000000)
    ok(not os.path.exists(os.path.join(root, "hero.png")) and not os.path.exists(os.path.join(root, "hero.png.meta.json"))
       and os.path.isfile(os.path.join(trash, name)) and os.path.isfile(os.path.join(trash, name + ".meta.json")),
       f"ลบ = ย้ายไปถังขยะพร้อม .meta.json ({name})")
    sname = al.trash_file(root, "from_music/song.mp3", trash, now=1765000001)
    ok(not os.path.exists(os.path.join(root, "from_music", "song.json")), "เพลง: .json คู่กันย้ายไปด้วย")
    lt = al.list_trash(trash)
    ok([x["file"] for x in lt] == ["from_music/song.mp3", "hero.png"], "รายการถังขยะ ใหม่สุดก่อน + ที่อยู่เดิม")
    open(os.path.join(root, "hero.png"), "wb").write(b"new")
    back = al.restore(root, trash, name)
    ok(back == "hero_restored.png" and os.path.isfile(os.path.join(root, "hero_restored.png"))
       and al.read_meta(root, "hero_restored.png") == {"tags": ["hero"]}, "กู้คืน: ชื่อชน → hero_restored.png พร้อม meta")
    ok(al.restore(root, trash, sname) == "from_music/song.mp3" and os.path.isfile(os.path.join(root, "from_music", "song.json")),
       "กู้คืนเพลงกลับที่เดิมพร้อม .json")
    ok(al.list_trash(trash) == [], "ถังขยะว่างหลังกู้คืน")
    for bad in ("../x", ""):
        try:
            al.restore(root, trash, bad)
            ok(False, "ต้องปฏิเสธ")
        except ValueError:
            ok(True, f"restore ปฏิเสธชื่อ {bad!r}")
    for bad in ("../outside.png", "/etc/passwd"):
        try:
            al.trash_file(root, bad, trash)
            ok(False, "ต้องปฏิเสธ")
        except ValueError:
            ok(True, f"trash ปฏิเสธ {bad}")
    a1 = al.trash_file(root, "clip.mp4", trash, now=1765000002)
    open(os.path.join(root, "clip.mp4"), "wb").write(b"y")
    a2 = al.trash_file(root, "clip.mp4", trash, now=1765000002)
    ok(a1 != a2 and a2.endswith("_2.mp4"), "ชื่อในถังไม่ชนกัน (เวลาเดียวกัน)")

print(f"ALL OK ({N} checks)")
