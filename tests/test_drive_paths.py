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


# ---------------------------------------------------------------- P7: autoflow_root / manual_dirs / NUC / migrate_layout
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools"))
import migrate_layout as ml  # noqa: E402

with tempfile.TemporaryDirectory() as tmp:
    old, new = os.path.join(tmp, "RMB_AutoFlow"), os.path.join(tmp, "RMB_Studio")
    work = os.path.join(tmp, "ComfyUI", "RMB_Video_Source")
    os.makedirs(os.path.join(old, "_System", "pipelines"))
    os.makedirs(os.path.join(old, "Projects", "20261218_Rain", "01_Input"))
    open(os.path.join(old, "Projects", "20261218_Rain", "manifest.json"), "w").write("{}")
    for d in ("refmods/from_image", "outputs"):
        os.makedirs(os.path.join(work, d))
    open(os.path.join(work, "refmods", "from_image", "alice.png"), "wb").write(b"x")
    open(os.path.join(work, "outputs", "a.mp4"), "wb").write(b"x")

    ok(dp.autoflow_root("/x/given", {}) == "/x/given", "autoflow_root: ส่งค่าตรง = ใช้ค่านั้น")
    ok(dp.autoflow_root(None, {"RMB_AUTOFLOW_ROOT": old}) == old, "autoflow_root: env ที่มีอยู่จริง")
    m = dp.manual_dirs(work, old)
    ok(m["refmods"] == os.path.join(work, "refmods") and m["layout"] == {"refmods": "legacy", "outputs": "legacy"},
       "manual_dirs: ของเดิมยังอยู่ = ใช้ของเดิม")
    ok(ml.verify(tmp, work)["ok"] is False, "verify ก่อนย้าย = ยังไม่ผ่าน (root ยังชื่อเดิม)")

    p = ml.plan(tmp, work)
    ops = [s["op"] for s in p["steps"]]
    ok(ops[0] == "rename" and p["steps"][0]["dst"] == new and "gallery" in [s.get("role") for s in p["steps"]]
       and "pipelines" not in [s.get("role") for s in p["steps"]] and not p["problems"],
       "plan: เปลี่ยนชื่อ + สร้างเฉพาะบทบาทที่ยังไม่มี (02_Gallery_Global ใช่ _System/pipelines ไม่)")
    ok(os.path.isdir(old) and not os.path.isdir(new), "plan = dry run ไม่แตะอะไร")
    ok(ml.main(["--parent", tmp, "--work-dir", work]) == 0 and os.path.isdir(old), "CLI ไม่มี --apply = ดูแผนอย่างเดียว")

    ok(ml.main(["--parent", tmp, "--work-dir", work, "--apply"]) == 0, "--apply ผ่าน + verify ในตัว")
    ok(not os.path.exists(old) and os.path.isfile(os.path.join(new, "Projects", "20261218_Rain", "manifest.json"))
       and os.path.isdir(os.path.join(new, "02_Gallery_Global")) and os.path.isdir(os.path.join(new, "00_Assets_Clone"))
       and os.path.isfile(os.path.join(new, "_System", "layout.json")), "เปลี่ยนชื่อในที่ ไฟล์เดิมอยู่ครบ + 02_Gallery_Global + layout.json")
    ok(dp.resolve_root({"RMB_AUTOFLOW_ROOT": old}, tmp) == (new, "renamed"), "env เดิมชี้ RMB_AutoFlow → หา RMB_Studio เจอ")
    v = ml.verify(tmp, work, {"RMB_AUTOFLOW_ROOT": old})
    ok(v["ok"] and v["missing"] == [] and any("ชื่อเดิม" in w for w in v["warnings"])
       and any("20261218_Rain" in w for w in v["warnings"]) and v["projects"][0]["id"] == "20261218_Rain",
       "verify: บทบาทที่หายไป 0 · เตือน env ชื่อเดิม + โฟลเดอร์ย่อยโปรเจกต์ที่ยังไม่มี")
    m = dp.manual_dirs(work, new)
    ok(m["refmods"] == os.path.join(work, "refmods") and m["outputs"] == os.path.join(work, "outputs"),
       "หลังเปลี่ยนชื่อ Manual ยังใช้ refmods/ outputs/ เดิม (ไม่ย้ายเอง)")
    ok(ml.main(["--parent", tmp, "--work-dir", work, "--apply"]) == 0, "--apply ซ้ำ = ไม่มีอะไรต้องทำ")

    open(os.path.join(new, "02_Gallery_Global", "keep.mp4"), "wb").write(b"x")
    p = ml.plan(tmp, work, move_manual=True)
    ok(any("02_Gallery_Global" in pr for pr in p["problems"]) and [s["role"] for s in p["steps"]] == ["assets"],
       "--move-manual: ปลายทางมีไฟล์แล้ว = ไม่ย้ายทับ แจ้งเป็นปัญหา")
    ok(ml.main(["--parent", tmp, "--work-dir", work, "--apply", "--move-manual"]) == 2, "มีปัญหา = ไม่ทำ (exit 2)")
    ok(os.path.isfile(os.path.join(work, "refmods", "from_image", "alice.png")), "มีปัญหา = ไม่ย้ายอะไรเลย")
    os.remove(os.path.join(new, "02_Gallery_Global", "keep.mp4"))
    ok(ml.main(["--parent", tmp, "--work-dir", work, "--apply", "--move-manual"]) == 0, "--move-manual ทำจริง")
    m = dp.manual_dirs(work, new)
    ok(os.path.isfile(os.path.join(new, "00_Assets_Clone", "from_image", "alice.png")) and os.path.isfile(os.path.join(new, "02_Gallery_Global", "a.mp4"))
       and m["refmods"] == os.path.join(new, "00_Assets_Clone") and m["layout"] == {"refmods": "studio", "outputs": "studio"},
       "ย้าย refmods → 00_Assets_Clone, outputs → 02_Gallery_Global · ชื่อไฟล์ข้างในเหมือนเดิม (@tag ไม่เปลี่ยน)")
    ok(not [w for w in ml.verify(tmp, work)["warnings"] if "Manual" in w], "verify หลังย้ายครบ: ไม่มีคำเตือนเรื่อง Manual")
    ok(len(__import__("json").load(open(os.path.join(new, "_System", "layout.json")))["history"]) == 3, "layout.json เก็บประวัติทุกครั้งที่ --apply")

with tempfile.TemporaryDirectory() as tmp:
    for n in ("RMB_AutoFlow", "RMB_Studio"):
        os.makedirs(os.path.join(tmp, n))
    ok(ml.plan(tmp, os.path.join(tmp, "w"))["problems"] and ml.main(["--parent", tmp, "--work-dir", os.path.join(tmp, "w"), "--apply"]) == 2
       and os.path.isdir(os.path.join(tmp, "RMB_AutoFlow")), "มีทั้งสองชื่อ = ไม่ทำ ให้รวมเองก่อน")
    ok(dp.manual_dirs(os.path.join(tmp, "w"), os.path.join(tmp, "RMB_Studio"))["layout"]["outputs"] == "studio",
       "ติดตั้งใหม่หลัง P7 (ไม่มีของเดิม) = ใช้ 02_Gallery_Global")
    ok(dp.manual_dirs(os.path.join(tmp, "w"), os.path.join(tmp, "RMB_AutoFlow"))["layout"]["outputs"] == "legacy",
       "ยังไม่ย้าย + ไม่มีของเดิม = ของเดิม (outputs/)")

print(f"ALL OK ({N} checks)")
