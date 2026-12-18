"""ทดสอบ studio/studios.py: Studio Registry ของ Unified Shell (เมนูซ้าย + การ์ด Home)

    python tests/test_studios.py
"""
from __future__ import annotations

import json
import os
import shutil
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "studio"))

import studios  # noqa: E402

CHECKS = 0


def ok(cond, msg):
    global CHECKS
    if not cond:
        raise AssertionError(msg)
    CHECKS += 1
    print("✓", msg)


def ids(d):
    return [x["id"] for x in d["items"]]


def main():
    # ---------------------------------------------------------------- ไฟล์จริงใน repo
    d = studios.load(ROOT, None, {})
    ok(d["errors"] == [], "config/studios.yaml ไม่มี error")
    want = ["home", "image", "image_edit", "video", "enhance", "drama", "music", "cpp3d", "gallery", "flow"]
    ok(ids(d) == want, f"ลำดับเมนูตาม groups แล้วตามไฟล์: {ids(d)}")
    by = {x["id"]: x for x in d["items"]}
    ok(by["enhance"]["view"] == "tools" and by["enhance"]["sub"] == "up", "Enhance / Upscale → หน้าเครื่องมือเสริม Upscale เดิม")
    ok(by["cpp3d"]["sub"] == "c3", "C++ 3D Scene ยังมีทางเข้าในเมนู (ไม่หายจาก UI)")
    ok(by["drama"]["view"] == "story" and by["gallery"]["view"] == "gallery" and by["flow"]["view"] == "dashboard",
       "Drama → Storyboard, Gallery → คลังผลงาน, Flow Manager → Dashboard")
    ok(by["image"]["in_modes"] == ["p2i"] and "p2i" not in by["video"]["in_modes"], "Image / Video แยกตามโหมดอินพุต")
    ok(by["music"]["kind"] == "external" and by["music"]["url"] is None and "RMB_MUSIC_STUDIO_URL" in by["music"]["hint"],
       "Music Studio ยังไม่ตั้ง URL → การ์ดบอกให้ใส่ RMB_MUSIC_STUDIO_URL")
    ok(by["image_edit"]["status"] == "soon" and by["image_edit"]["hint"] == "", "Image Edit = เร็ว ๆ นี้ (ไม่ต้องตั้งลิงก์)")

    # ---------------------------------------------------------------- env URL
    d = studios.load(ROOT, None, {"RMB_MUSIC_STUDIO_URL": "https://abc.trycloudflare.com/",
                                  "RMB_IMAGE_STUDIO_URL": "javascript:alert(1)"})
    by = {x["id"]: x for x in d["items"]}
    ok(by["music"]["url"] == "https://abc.trycloudflare.com/" and by["music"]["hint"] == "", "url_env ใส่ลิงก์ Music Studio ได้")
    ok(by["image"]["url"] is None, "url_env ที่ไม่ใช่ http(s) ถูกทิ้ง (กัน javascript:)")

    # ---------------------------------------------------------------- validate: รายการผิดถูกตัดทิ้ง ไม่ล้ม
    raw = {"groups": [{"id": "g"}, {"id": "g"}],
           "items": [{"id": "ok1", "label": "OK", "view": "gallery", "group": "g"},
                     {"id": "Bad-ID", "view": "gallery"},
                     {"id": "ok1", "view": "studio"},
                     {"id": "v", "view": "nope"},
                     {"id": "s", "view": "studio", "sub": "up"},
                     {"id": "m", "view": "tools", "in_modes": ["p2i"]},
                     {"id": "m2", "view": "studio", "in_modes": ["zzz"]},
                     {"id": "st", "view": "gallery", "status": "beta"},
                     {"id": "e", "url_env": "lower"},
                     {"id": "none"},
                     {"id": "u", "url": "ftp://x", "view": "home"},
                     {"id": "ext", "url": "http://x.example/a", "group": "missing"},
                     {"id": "hid", "view": "home", "hidden": True},
                     "not a dict"]}
    v = studios.validate(raw, {})
    ok(ids(v) == ["ok1", "u", "ext"], f"เหลือเฉพาะรายการที่ถูกต้อง: {ids(v)}")
    ok(len(v["groups"]) == 1, "group id ซ้ำถูกตัด")
    ok(len(v["errors"]) == 13, f"ทุกรายการที่ผิดมีข้อความบอก ({len(v['errors'])})")
    u = {x["id"]: x for x in v["items"]}
    ok(u["u"]["url"] is None and u["ext"]["url"] == "http://x.example/a" and u["ext"]["group"] == "g",
       "url ไม่ใช่ http(s) ถูกทิ้ง · group ที่ไม่มีย้ายไปกลุ่มแรก")
    ok(u["ext"]["kind"] == "external" and u["ok1"]["kind"] == "view", "kind: view / external")

    # ---------------------------------------------------------------- studios.local.yaml
    tmp = tempfile.mkdtemp(prefix="rmb_studios_")
    try:
        with open(os.path.join(tmp, "studios.local.yaml"), "w", encoding="utf-8") as fh:
            fh.write("items:\n  - id: cpp3d\n    hidden: true\n  - id: music\n    url: https://music.example/\n"
                     "  - id: lipsync\n    label: LipSync Studio\n    icon: \"👄\"\n    group: production\n"
                     "    url_env: RMB_LIPSYNC_URL\n    order: 6.5\n")
        d = studios.load(ROOT, tmp, {})
        by = {x["id"]: x for x in d["items"]}
        ok("cpp3d" not in by and by["music"]["url"] == "https://music.example/", "local: ซ่อนรายการ + ใส่ลิงก์ทับทีละฟิลด์")
        ok(by["music"]["label"] == "Music Studio" and by["music"]["group"] == "production", "local: ฟิลด์อื่นของรายการเดิมคงอยู่")
        ok("lipsync" in by and ids(d).index("lipsync") == ids(d).index("music") + 1,
           "เพิ่มสตูดิโอใหม่ได้จาก config อย่างเดียว (order 6.5 ต่อจาก Music)")
        with open(os.path.join(tmp, "studios.local.yaml"), "w", encoding="utf-8") as fh:
            fh.write("items: [unclosed\n")
        d = studios.load(ROOT, tmp, {})
        ok(len(d["items"]) == 10 and d["errors"][0].startswith("ข้าม studios.local.yaml"), "local เสีย → ใช้ไฟล์หลัก + แจ้ง error")
        os.makedirs(os.path.join(tmp, "config"))
        with open(os.path.join(tmp, "config", "studios.yaml"), "w", encoding="utf-8") as fh:
            fh.write("- just a list\n")
        d = studios.load(tmp, None, {})
        ok(d["items"] == [] and d["errors"], "ไฟล์หลักเสีย → เมนูว่าง (หน้าเว็บกลับไปใช้แท็บบนแบบเดิม) ไม่ล้ม")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    # ---------------------------------------------------------------- เฟส 3b: Colab แจ้งลิงก์ผ่าน _System/studios/<id>.json
    af = tempfile.mkdtemp(prefix="rmb_af_")
    try:
        bd = os.path.join(af, "_System", "studios")
        os.makedirs(bd)
        now = 1_800_000_000.0

        def beacon(bid, **kw):
            with open(os.path.join(bd, f"{bid}.json"), "w", encoding="utf-8") as fh:
                json.dump(kw, fh)

        ok(studios.read_beacons(os.path.join(af, "nope")) == {} and studios.read_beacons(None) == {}, "beacon: ไม่มีโฟลเดอร์ = ว่าง ไม่ล้ม")
        beacon("music", id="music", url="https://abc-def.trycloudflare.com", state="running", updated_at=now - 20, ttl_s=180)
        bc = studios.read_beacons(af, now)
        ok(bc["music"]["live"] == "on" and bc["music"]["url"] == "https://abc-def.trycloudflare.com" and bc["music"]["age_s"] == 20,
           "beacon: ไฟล์สด (20 วิ) = live on + ลิงก์")
        d = studios.load(ROOT, None, {}, af)
        m = {x["id"]: x for x in d["items"]}["music"]
        ok(m["url"] == "https://abc-def.trycloudflare.com" and m["source"] == "beacon" and m["live"] == "on" and not m["hint"],
           "Music ได้ลิงก์จากไฟล์บน Drive โดยไม่ต้องกรอก Secret")
        d = studios.load(ROOT, None, {"RMB_MUSIC_STUDIO_URL": "https://manual.example/"}, af)
        m = {x["id"]: x for x in d["items"]}["music"]
        ok(m["url"] == "https://manual.example/" and m["source"] == "env" and m["live"] == "on", "Secret ที่ตั้งเองชนะไฟล์แจ้งลิงก์ (ไฟยังบอกสถานะ Colab)")
        ok(studios.read_beacons(af, now + 600)["music"]["live"] == "stale", "beacon: เงียบเกิน ttl (timeout) = stale")
        d = studios.validate(studios._read(os.path.join(ROOT, "config", "studios.yaml")), {}, studios.read_beacons(af, now + 600))
        m = {x["id"]: x for x in d["items"]}["music"]
        ok(m["live"] == "stale" and m["url"] and "อาจปิดไปแล้ว" in m["hint"] and "10 นาที" in m["hint"], "stale: ยังให้ลิงก์ล่าสุด + เตือนว่าอาจปิดแล้ว")
        beacon("music", id="music", url="https://abc-def.trycloudflare.com", state="stopped", updated_at=now)
        d = studios.validate(studios._read(os.path.join(ROOT, "config", "studios.yaml")), {}, studios.read_beacons(af, now))
        m = {x["id"]: x for x in d["items"]}["music"]
        ok(m["live"] == "off" and m["url"] is None and "ปิดอยู่" in m["hint"], "stopped: ไม่ให้ลิงก์ที่ตายแล้ว + บอกว่า Colab ปิดอยู่")
        beacon("music", id="music", url="javascript:alert(1)", state="running", updated_at=now)
        beacon("image", id="other", url="https://x.example/", updated_at=now)
        beacon("Bad-Name", url="https://x.example/", updated_at=now)
        with open(os.path.join(bd, "video.json"), "w") as fh:
            fh.write("{broken")
        bc = studios.read_beacons(af, now)
        ok(bc["music"]["url"] is None and "image" not in bc and "video" not in bc and len(bc) == 1,
           "beacon: ลิงก์ไม่ใช่ http(s) / id ไม่ตรงชื่อไฟล์ / ชื่อไฟล์ผิด / JSON เสีย → ข้าม")
        beacon("music", url="https://abc.trycloudflare.com", updated_at="x")
        ok("music" not in studios.read_beacons(af, now), "beacon: updated_at ไม่ใช่ตัวเลข → ข้าม")
        beacon("gallery", url="https://evil.example/", state="running", updated_at=now)
        d = studios.validate(studios._read(os.path.join(ROOT, "config", "studios.yaml")), {}, studios.read_beacons(af, now))
        g = {x["id"]: x for x in d["items"]}["gallery"]
        ok(g["kind"] == "view" and g["url"] is None and g["live"] is None, "beacon ใช้กับรายการ external เท่านั้น (หน้าเดิมไม่ถูกเปลี่ยนเป็นลิงก์)")
    finally:
        shutil.rmtree(af, ignore_errors=True)

    # ---------------------------------------------------------------- v3: categories / cat / color (Classic ไม่ใช้)
    d = studios.load(ROOT, None, {})
    ok([c["id"] for c in d["categories"]] == list(studios.CATS) and all(c["color"] for c in d["categories"]),
       "v3: ไฟล์จริงมี 6 หมวดพร้อมสี")
    ok(all(x["cat"] in studios.CATS for x in d["items"]), "v3: ทุกรายการในไฟล์จริงมีหมวด")
    raw = {"groups": [{"id": "main"}], "categories": [{"id": "create", "color": "#123456", "label_en": "Create"}, {"id": "create"},
                                                      {"id": "nope"}, {"id": "system", "color": "red"}],
           "items": [{"id": "a", "view": "home", "cat": "create", "color": "#ABCDEF"}, {"id": "b", "view": "home", "cat": "zzz", "color": "blue"}]}
    v = studios.validate(raw, {})
    cats = {c["id"]: c for c in v["categories"]}
    ok(list(cats) == ["create", "system"] and cats["create"]["color"] == "#123456" and cats["system"]["color"] is None,
       "v3: หมวดซ้ำ / id ผิด ถูกข้าม · สีผิดรูปแบบ → ใช้สีเริ่มต้น")
    it = {x["id"]: x for x in v["items"]}
    ok(it["a"]["cat"] == "create" and it["a"]["color"] == "#ABCDEF" and it["b"]["cat"] is None and it["b"]["color"] is None,
       "v3: cat / color ของรายการ ผิด = ไม่ใช้ (รายการยังอยู่)")
    ok(sum(e.startswith("item b:") for e in v["errors"]) == 2, "v3: แจ้ง error ของ cat / color ที่ผิด")
    m = studios.merge({"categories": [{"id": "create", "color": "#111111"}]}, {"categories": [{"id": "create", "color": "#222222"}]})
    ok(m["categories"] == [{"id": "create", "color": "#222222"}], "v3: studios.local.yaml ทับสีหมวดได้")
    print(f"ALL OK ({CHECKS} checks)")


if __name__ == "__main__":
    main()
