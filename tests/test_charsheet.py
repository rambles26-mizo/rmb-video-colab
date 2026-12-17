"""Character Sheet (Studio v2.14): จับคู่ภาพ 4 มุมจากชื่อไฟล์ + views ไม่บังคับ (ไม่ต้องมี ComfyUI)"""
from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "studio"))
import charsheet as cs  # noqa: E402

N = 0


def ok(cond, msg):
    global N
    if not cond:
        raise AssertionError(msg)
    N += 1
    print("✓", msg)


ok(cs.parse_view("from_image/Alice_front.png") == ("alice", "front"), "parse: from_image/Alice_front.png")
ok(cs.parse_view("alice-back.jpg") == ("alice", "back"), "parse: ขีดกลาง")
ok(cs.parse_view("Mai Lee_side_v2.webp") == ("mai_lee", "side"), "parse: ช่องว่าง + _v2")
ok(cs.parse_view("bob_turnaround.png") == ("bob", "sheet"), "parse: turnaround = sheet")
ok(cs.parse_view("bob_closeup.png") == ("bob", "face"), "parse: closeup = face")
ok(cs.parse_view("ตินา_front.png") == ("ตินา", "front"), "parse: ชื่อไทย")
ok(cs.parse_view("frontier.png") is None and cs.parse_view("hero.png") is None, "parse: ไฟล์ทั่วไปไม่ใช่ภาพมุม")

imgs = ["alice_front.png", "from_image/alice_front.png", "from_image/alice_back_v1.png", "from_image/alice_back_v2.png",
        "alice-side.png", "bob_face.png", "lastframes/x_last.png"]
legacy = {"name": "Alice", "image": "alice_front.png", "desc": "pink bob", "saved_at": 1}
av = cs.auto_views(legacy, imgs)
ok(av["front"] == "from_image/alice_front.png", "auto: from_image/ มาก่อน")
ok(av["back"] == "from_image/alice_back_v2.png", "auto: เวอร์ชันใหม่กว่ามาก่อน")
ok(av["side"] == "alice-side.png" and "face" not in av, "auto: ไม่ดึงภาพของตัวละครอื่น")
ok(cs.keys_for({"name": "Tine", "image": "char/hero_front.png"}) == {"tine", "hero"}, "keys: ชื่อโปรไฟล์ + ชื่อไฟล์ภาพ")

ex = set(imgs).__contains__
ok(cs.clean_views({"front": "bob_face.png", "top": "bob_face.png", "back": "nope.png", "Turnaround": "alice-side.png"}, ex)
   == {"front": "bob_face.png", "sheet": "alice-side.png"}, "clean: ตัดช่องที่ไม่รู้จัก + ไฟล์ที่ไม่มี + alias")
ok(cs.clean_views(None, ex) == {} and cs.clean_views("x", ex) == {}, "clean: ค่าผิดรูปแบบ = ว่าง")

out = cs.enrich([legacy, {"name": "Bob", "image": "bob_face.png", "views": {"front": "alice-side.png"}}, "junk"], imgs)
ok(len(out) == 2 and set(out[0]["sheet"]) == set(cs.SLOTS), "enrich: ไฟล์เก่าไม่มี views อ่านได้ + ข้ามข้อมูลเสีย")
ok(out[1]["sheet"]["front"] == "alice-side.png" and out[1]["sheet"]["face"] == "bob_face.png", "enrich: views ที่เลือกเองชนะ auto")
ok("sheet" not in legacy and "views_auto" not in legacy, "enrich: ไม่แก้ dict ต้นฉบับ")
print(f"ALL OK ({N} checks)")
