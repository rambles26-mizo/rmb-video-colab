"""DrivePaths + ชื่อไฟล์แบบมีโครงสร้าง (Studio v2.24 · v3 P6) ไม่ต้องมี ComfyUI / Drive จริง"""
from __future__ import annotations

import os
import sys
import tempfile

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "studio"))
import drive_paths as dp  # noqa: E402
import naming  # noqa: E402

N = 0


def ok(cond, msg):
    global N
    if not cond:
        raise AssertionError(msg)
    N += 1
    print("✓", msg)


with tempfile.TemporaryDirectory() as tmp:
    old, new = os.path.join(tmp, "RMB_AutoFlow"), os.path.join(tmp, "RMB_Studio")
    ok(dp.resolve_root({}, tmp) == (old, "default"), "ไม่มีโฟลเดอร์ = ค่าเริ่มต้น RMB_AutoFlow (ไม่สร้างให้)")
    ok(dp.resolve_root({"RMB_AUTOFLOW_ROOT": old}, tmp) == (old, "default"), "env ชี้โฟลเดอร์ที่ยังไม่มี = ใช้ค่านั้น")
    os.makedirs(old)
    ok(dp.resolve_root({"RMB_AUTOFLOW_ROOT": old}, tmp) == (old, "env:RMB_AUTOFLOW_ROOT"), "env RMB_AUTOFLOW_ROOT ที่มีอยู่จริง")
    ok(dp.resolve_root({}, tmp) == (old, "found"), "ไม่มี env → เจอ RMB_AutoFlow")
    os.rename(old, new)
    ok(dp.resolve_root({"RMB_AUTOFLOW_ROOT": old}, tmp) == (new, "renamed"), "เปลี่ยนชื่อเป็น RMB_Studio แล้ว env เก่ายังหาเจอ (renamed)")
    ok(dp.resolve_root({}, tmp) == (new, "found"), "ไม่มี env → เจอ RMB_Studio ก่อน")
    ok(dp.resolve_root({"RMB_STUDIO_ROOT": new, "RMB_AUTOFLOW_ROOT": old}, tmp)[1] == "env:RMB_STUDIO_ROOT", "RMB_STUDIO_ROOT มาก่อน")

    work = os.path.join(tmp, "ComfyUI", "RMB_Video_Source")
    P = dp.DrivePaths(root=new, work_dir=work)
    ok(P.path("trash", None, "refmods") == os.path.join(new, "_System", "trash", "refmods"), "trash/refmods")
    ok(P.path("gallery") == os.path.join(new, "02_Gallery_Global") and P.path("inbox") == os.path.join(new, "00_Inbox"), "gallery + inbox")
    ok(P.path("final", "20261215_Rain") == os.path.join(new, "Projects", "20261215_Rain", "06_Final"), "06_Final ของโปรเจกต์ (ชื่อเดิม)")
    ok(P.path("input", "x") .endswith(os.path.join("x", "01_Input")) and P.path("manifest", "x").endswith("manifest.json"), "01_Input + manifest")
    ok(P.path("outputs") == os.path.join(work, "outputs") and P.path("refmods") == os.path.join(work, "refmods"), "Manual: outputs/ refmods/ เดิม")
    for bad, args in (("ต้องระบุโปรเจกต์", ("final",)), ("../", ("final", "../x")), ("ส่วนต่อ", ("trash", None, "../x"))):
        try:
            P.path(*args)
            ok(False, bad)
        except ValueError:
            ok(True, f"ปฏิเสธ {args}")
    try:
        P.path("nope")
        ok(False, "role")
    except KeyError:
        ok(True, "บทบาทที่ไม่รู้จัก → KeyError")
    d = P.describe("20261215_Rain")
    ok(d["renamed"] and d["roles"]["root"]["exists"] and not d["roles"]["gallery"]["exists"] and d["project"]["roles"]["final"]["exists"] is False
       and d["project_roles"]["final"] == "06_Final", "describe: มีอยู่จริงไหม (ไม่สร้างโฟลเดอร์)")
    ok(not os.path.exists(os.path.join(new, "02_Gallery_Global")), "describe ไม่สร้างโฟลเดอร์")

# ---------------- ชื่อไฟล์ ----------------
n = naming.structured_name("20261218", "Rainy Bangkok_MV", "i2v", "1080p", "A", "3f9c2a", "MP4")
ok(n == "20261218_Rainy-Bangkok_MV_i2v_1080p_A_3f9c2a.mp4", "ชื่อ {date}_{project}_{source}_{res}_{take}_{id}.ext: " + n)
p = naming.parse_structured(n)
ok(p == {"date": "20261218", "project": "Rainy-Bangkok_MV", "source": "i2v", "res": "1080p", "take": "A", "id": "3f9c2a", "ext": ".mp4"}, "อ่านกลับได้")
ok(naming.parse_structured("H3_Ref2VA_20261214_150002_864x480.mp4") is None, "ชื่อแบบเดิม → None")
ok(naming.parse_structured(naming.structured_name("20261218", "ฝนตก", "up-sv2-fvsr", "2K", "full", "abcdef", ".mp4"))["source"] == "up-sv2-fvsr",
   "source มีขีด + โปรเจกต์ภาษาไทย + full")
ok(naming.short_source("ref2va") == "i2v" and naming.short_source("upscale", "seedvr2_flashvsr") == "up-sv2-fvsr"
   and naming.short_source("cpp3d") == "3d" and naming.short_source("weird mode") == "weird-mode", "source สั้น ตรงกับชิปหน้าเว็บ")
ok([naming.take_label(x) for x in (None, 0, 1, "1", "full", "B", "zz")] == ["A", "A", "B", "B", "full", "B", "A"], "take: 0 → A, 1 → B, full")
ok(naming.res_label((864, 480)) == "480p" and naming.res_label((1920, 1080)) == "1080p" and naming.res_label(None) == "na", "res")
ok(naming.slug("a__b  c") == "a_b-c" and naming.slug("20261215_RainyBangkok") == "20261215_RainyBangkok" and naming.slug("") == "rmb"
   and len(naming.slug("x" * 99)) == 40, "slug: คงรหัสโปรเจกต์ (_) ยาวไม่เกิน 40")
ok(naming.structured_name("20261218", "20261215_RainyBangkok", "i2v", "480p", "A", "abcdef", ".mp4") == "20261218_RainyBangkok_i2v_480p_A_abcdef.mp4",
   "รหัสโปรเจกต์ YYYYMMDD_Name → ไม่ใส่วันที่ซ้ำ")
ok(naming.short_id("a", 1) == naming.short_id("a", 1) != naming.short_id("a", 2), "short id คงที่ต่อไฟล์")

print(f"ALL OK ({N} checks)")
