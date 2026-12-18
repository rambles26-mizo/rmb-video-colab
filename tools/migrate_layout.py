#!/usr/bin/env python3
"""RMB Studio v3 · P7 ย้ายโครงสร้าง Drive: RMB_AutoFlow → RMB_Studio (เปลี่ยนชื่อในที่ folder ID เดิม)

ใช้บน Colab หลัง Mount Drive (หรือเครื่องที่มี Drive for desktop):

    python tools/migrate_layout.py                 # ดูแผนเฉย ๆ ไม่แตะอะไร (dry run)
    python tools/migrate_layout.py --apply         # เปลี่ยนชื่อ root + สร้างโฟลเดอร์บทบาทที่ยังไม่มี (เช่น 02_Gallery_Global)
    python tools/migrate_layout.py --apply --move-manual
                                                   # + ย้าย RMB_Video_Source/refmods → 00_Assets_Clone
                                                   #   และ outputs → 02_Gallery_Global (ทางเลือก ทำทีหลังได้)
    python tools/migrate_layout.py --verify        # ตรวจ: ต้องไม่มีบทบาทที่หายไป (exit 1 ถ้ามี)

กติกา
- ไม่ลบไฟล์ใด ๆ · ไม่เขียนทับ: ปลายทางมีไฟล์อยู่แล้ว = ข้ามและแจ้ง
- เปลี่ยนชื่อโฟลเดอร์ใน Drive = folder ID เดิม → State Broker (หา root ด้วย ROOT_FOLDER_ID) ใช้ได้ต่อ
- โฟลเดอร์ย่อยในโปรเจกต์ (01_Input … 06_Final) ไม่เปลี่ยนชื่อ
- Studio / Worker / NUC หา RMB_Studio เองอยู่แล้ว (drive_paths.resolve_root) จึงย้อนกลับได้โดยเปลี่ยนชื่อกลับ
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "studio"))
import drive_paths as dp  # noqa: E402

DEFAULT_WORK_DIR = "/content/drive/MyDrive/ComfyUI/RMB_Video_Source"
CREATE_ROLES = ("system", "pipelines", "studios", "events", "trash", "inbox", "assets", "gallery", "projects")
REQUIRED_ROLES = CREATE_ROLES                      # --verify: ทุกบทบาทระดับ root ต้องมีจริง
PROJECT_DIRS = tuple(v for k, v in dp.PROJECT_ROLES.items() if v and k != "manifest")
MANUAL_MOVES = (("refmods", "assets"), ("outputs", "gallery"))
LAYOUT_FILE = ("_System", "layout.json")


def _empty_dir(p: str) -> bool:
    return os.path.isdir(p) and not [f for f in os.listdir(p) if not f.startswith(".")]


def plan(parent: str, work_dir: str, move_manual: bool = False) -> dict:
    """คืนขั้นตอนที่จะทำ (ยังไม่แตะ Drive) + ปัญหาที่ต้องแก้ก่อน"""
    old, new = os.path.join(parent, dp.NAMES[1]), os.path.join(parent, dp.NAMES[0])
    steps, problems = [], []
    if os.path.isdir(old) and os.path.isdir(new):
        problems.append(f"มีทั้ง {old} และ {new}: รวมเองใน Drive ก่อน (สคริปต์ไม่รวมโฟลเดอร์ให้)")
        root = new
    elif os.path.isdir(old):
        steps.append({"op": "rename", "src": old, "dst": new})
        root = new
    elif os.path.isdir(new):
        root = new
    else:
        problems.append(f"ไม่พบ {old} หรือ {new} (ยังไม่ได้ Mount Drive?)")
        root = new
    for role in CREATE_ROLES:
        p = os.path.join(root, *dp.ROOT_ROLES[role].split("/"))
        src_root_p = os.path.join(old, *dp.ROOT_ROLES[role].split("/"))
        if not os.path.isdir(p) and not os.path.isdir(src_root_p):
            steps.append({"op": "mkdir", "role": role, "dst": p})
    if move_manual:
        for legacy_name, role in MANUAL_MOVES:
            src = os.path.join(work_dir, legacy_name)
            dst = os.path.join(root, dp.ROOT_ROLES[role])
            dst_now = os.path.join(old, dp.ROOT_ROLES[role]) if not os.path.isdir(root) else dst
            if not os.path.isdir(src):
                continue
            if os.path.isdir(dst_now) and not _empty_dir(dst_now):
                problems.append(f"{dst} มีไฟล์อยู่แล้ว ไม่ย้าย {src} ทับ (ย้ายเองใน Drive)")
                continue
            steps = [s for s in steps if s.get("dst") != dst]          # ย้ายทั้งโฟลเดอร์แทนการสร้างว่าง
            steps.append({"op": "move", "role": role, "src": src, "dst": dst})
    return {"parent": parent, "root": root, "work_dir": work_dir, "steps": steps, "problems": problems}


def apply(p: dict, log=print) -> dict:
    """ทำตามแผน (หยุดถ้ามีปัญหา) แล้วบันทึก _System/layout.json"""
    if p["problems"]:
        raise SystemExit("ยังมีปัญหา ไม่ทำอะไร:\n  - " + "\n  - ".join(p["problems"]))
    done = []
    for s in p["steps"]:
        if s["op"] == "rename":
            os.rename(s["src"], s["dst"])
        elif s["op"] == "mkdir":
            os.makedirs(s["dst"], exist_ok=True)
        elif s["op"] == "move":
            if _empty_dir(s["dst"]):
                os.rmdir(s["dst"])
            os.makedirs(os.path.dirname(s["dst"]), exist_ok=True)
            os.rename(s["src"], s["dst"])
        done.append(s)
        log(f"  ✓ {s['op']:<6} {s.get('src', '') + ' → ' if s.get('src') else ''}{s['dst']}")
    rec_path = os.path.join(p["root"], *LAYOUT_FILE)
    rec = {}
    if os.path.isfile(rec_path):
        try:
            rec = json.load(open(rec_path, encoding="utf-8"))
        except (OSError, ValueError):
            rec = {}
    rec.update({"layout": "rmb-studio-v3", "updated_at": time.strftime("%Y-%m-%dT%H:%M:%S%z")})
    rec.setdefault("history", []).append({"at": rec["updated_at"], "steps": done})
    os.makedirs(os.path.dirname(rec_path), exist_ok=True)
    tmp = rec_path + ".part"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(rec, fh, ensure_ascii=False, indent=2)
    os.replace(tmp, rec_path)
    return {"done": done, "record": rec_path}


def verify(parent: str, work_dir: str, env: dict | None = None) -> dict:
    """missing = บทบาทระดับ root ที่ไม่มี (ต้องเป็น 0) · warnings = เรื่องที่ควรแก้แต่ไม่หยุดงาน"""
    env = {} if env is None else env
    root, source = dp.resolve_root(env, parent)
    missing, warnings = [], []
    if os.path.basename(root) != dp.NAMES[0]:
        missing.append({"role": "root", "path": os.path.join(parent, dp.NAMES[0])})
    if os.path.isdir(os.path.join(parent, dp.NAMES[1])):
        warnings.append(f"ยังมีโฟลเดอร์ชื่อเดิม {os.path.join(parent, dp.NAMES[1])}")
    for role in REQUIRED_ROLES:
        p = os.path.join(root, *dp.ROOT_ROLES[role].split("/"))
        if not os.path.isdir(p):
            missing.append({"role": role, "path": p})
    projects = []
    pdir = os.path.join(root, "Projects")
    if os.path.isdir(pdir):
        for pid in sorted(os.listdir(pdir)):
            full = os.path.join(pdir, pid)
            if pid.startswith(".") or not os.path.isfile(os.path.join(full, "manifest.json")):
                continue
            gaps = [d for d in PROJECT_DIRS if not os.path.isdir(os.path.join(full, d))]
            projects.append({"id": pid, "missing": gaps})
            if gaps:
                warnings.append(f"โปรเจกต์ {pid} ไม่มี {', '.join(gaps)} (Broker / Worker สร้างเองตอนใช้)")
    for k in ("RMB_STUDIO_ROOT", "RMB_AUTOFLOW_ROOT"):
        v = env.get(k)
        if v and os.path.basename(os.path.normpath(v)) == dp.NAMES[1]:
            warnings.append(f"env {k} ยังชี้ชื่อเดิม {v} (หาเจอเองได้ แต่ควรแก้เป็น RMB_Studio)")
    manual = dp.manual_dirs(work_dir, root)
    for key in ("refmods", "outputs"):
        if manual["layout"][key] == "legacy":
            warnings.append(f"โหมด Manual ยังใช้ {manual[key]} (ย้ายได้ด้วย --apply --move-manual หรือคงไว้ก็ได้)")
    return {"root": root, "source": source, "ok": not missing, "missing": missing, "warnings": warnings,
            "projects": projects, "manual": manual}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--parent", default=dp.DEFAULT_PARENT, help="โฟลเดอร์ที่มี RMB_AutoFlow / RMB_Studio (MyDrive)")
    ap.add_argument("--work-dir", default=os.environ.get("RMB_WORK_DIR") or DEFAULT_WORK_DIR, help="WORK_DIR ของโหมด Manual")
    ap.add_argument("--apply", action="store_true", help="ทำจริง (ไม่ใส่ = ดูแผน)")
    ap.add_argument("--move-manual", action="store_true", help="ย้าย refmods → 00_Assets_Clone และ outputs → 02_Gallery_Global")
    ap.add_argument("--verify", action="store_true", help="ตรวจหลังย้าย: exit 1 ถ้ามีบทบาทที่หายไป")
    ap.add_argument("--json", action="store_true", help="พิมพ์ผลเป็น JSON")
    a = ap.parse_args(argv)

    if a.verify and not a.apply:
        r = verify(a.parent, a.work_dir, dict(os.environ))
        if a.json:
            print(json.dumps(r, ensure_ascii=False, indent=2))
        else:
            print(f"root: {r['root']} ({r['source']})")
            print(f"บทบาทที่หายไป: {len(r['missing'])}")
            for m in r["missing"]:
                print(f"  ✗ {m['role']:<10} {m['path']}")
            for w in r["warnings"]:
                print(f"  ⚠ {w}")
            print(f"โปรเจกต์ AutoFlow: {len(r['projects'])} · Manual refmods: {r['manual']['refmods']} · outputs: {r['manual']['outputs']}")
            print("✅ ผ่าน" if r["ok"] else "❌ ยังไม่ผ่าน")
        return 0 if r["ok"] else 1

    p = plan(a.parent, a.work_dir, a.move_manual)
    if a.json and not a.apply:
        print(json.dumps(p, ensure_ascii=False, indent=2))
        return 1 if p["problems"] else 0
    print(f"แผน ({'ทำจริง' if a.apply else 'ดูอย่างเดียว ใส่ --apply เพื่อทำจริง'}): root ปลายทาง {p['root']}")
    for s in p["steps"]:
        print(f"  • {s['op']:<6} {s.get('src', '') + ' → ' if s.get('src') else ''}{s['dst']}")
    if not p["steps"]:
        print("  (ไม่มีอะไรต้องทำ)")
    for pr in p["problems"]:
        print(f"  ✗ {pr}")
    if not a.apply:
        return 1 if p["problems"] else 0
    if p["problems"]:
        print("ยังมีปัญหา ไม่ทำอะไร")
        return 2
    apply(p)
    r = verify(a.parent, a.work_dir, dict(os.environ))
    print(f"ตรวจหลังย้าย: บทบาทที่หายไป {len(r['missing'])} · {'✅ ผ่าน' if r['ok'] else '❌ ยังไม่ผ่าน'}")
    for w in r["warnings"]:
        print(f"  ⚠ {w}")
    return 0 if r["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
