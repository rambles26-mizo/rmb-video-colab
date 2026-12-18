"""ทดสอบ studio/overview.py (v3 P3 Command Center · อ่านอย่างเดียว)

    python tests/test_overview.py

- stage ของ AutoFlow ทุกค่าใน schema → ขั้น 1–5 + สถานะ (paused / failed / cancelled ใช้ขั้นก่อนหน้า)
- manifest ตัวอย่างใน docs/autoflow/examples → การ์ดโปรเจกต์ (Gate, จำนวนช็อต, ช็อตรอตรวจ)
- อ่าน Projects/*/manifest.json (ใหม่สุดก่อน, ไฟล์เสีย = ข้าม, ไม่มีโฟลเดอร์ = ว่าง) · กล่องรออนุมัติของ Automate Flow
"""
from __future__ import annotations

import json
import os
import shutil
import sys
import tempfile
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "studio"))

import overview as ov  # noqa: E402

CHECKS = 0


def ok(cond, msg):
    global CHECKS
    if not cond:
        raise AssertionError(msg)
    CHECKS += 1
    print("✓", msg)


def main():
    schema = json.load(open(os.path.join(ROOT, "docs", "autoflow", "schemas", "manifest.schema.json"), encoding="utf-8"))
    stages = schema["$defs"]["stage"]["enum"]
    ok(set(stages) == set(ov.STAGE_STEP) | set(ov.TERMINAL), "ทุก stage ใน schema มีขั้น 1–5 (ไม่ขาด ไม่เกิน)")
    ok(set(schema["$defs"]["shot_status"]["enum"]) == set(ov.SHOT_STATUSES), "สถานะช็อตตรงกับ schema")
    ok(ov.step_of_stage("gate1_storyboard") == (1, "wait") and ov.step_of_stage("gate3_drafts") == (3, "wait")
       and ov.step_of_stage("upscaling") == (4, "active") and ov.step_of_stage("done") == (5, "done"), "Gate = รอคุณตรวจ · done = ขั้น 5 เสร็จ")
    hist = [{"stage": "intake"}, {"stage": "drafting"}, {"stage": "failed"}]
    ok(ov.step_of_stage("failed", hist) == (3, "fail") and ov.step_of_stage("paused", hist[:2]) == (3, "idle")
       and ov.step_of_stage("cancelled") == (1, "fail") and ov.step_of_stage(None) == (1, "idle"),
       "failed / paused / cancelled ใช้ขั้นล่าสุดก่อนหน้า")

    ex = os.path.join(ROOT, "docs", "autoflow", "examples", "Projects")
    rb = ov.autoflow_project(json.load(open(os.path.join(ex, "20261215_RainyBangkok", "manifest.json"), encoding="utf-8")))
    ok(rb["project_id"] == "20261215_RainyBangkok" and rb["step"] == 3 and rb["state"] == "wait" and rb["gate"]["name"] == "gate3_drafts",
       "RainyBangkok: Gate 3 ตัวร่าง รอคุณตรวจ")
    ok(rb["shots"]["total"] > 0 and sum(rb["shots"]["states"].values()) == rb["shots"]["total"] and rb["review"][0] == "S01",
       f"นับช็อตตามสถานะ {rb['shots']['states']} + รายการช็อตรอตรวจ")
    lt = ov.autoflow_project(json.load(open(os.path.join(ex, "20261216_LastTrainHome", "manifest.json"), encoding="utf-8")))
    ok(lt["step"] == 1 and lt["state"] == "wait" and lt["gate"]["name"] == "gate1_storyboard", "LastTrainHome: Gate 1 Storyboard")

    tmp = tempfile.mkdtemp(prefix="rmb_ov_")
    try:
        ok(ov.autoflow_projects(None) == [] and ov.autoflow_projects(tmp) == [], "ไม่มี root / ไม่มี Projects/ = ว่าง")
        shutil.copytree(ex, os.path.join(tmp, "Projects"))
        os.makedirs(os.path.join(tmp, "Projects", "bad"))
        open(os.path.join(tmp, "Projects", "bad", "manifest.json"), "w").write("{broken")
        now = time.time()
        os.utime(os.path.join(tmp, "Projects", "20261215_RainyBangkok", "manifest.json"), (now, now))
        os.utime(os.path.join(tmp, "Projects", "20261216_LastTrainHome", "manifest.json"), (now - 60, now - 60))
        lst = ov.autoflow_projects(tmp)
        ok([p["project_id"] for p in lst] == ["20261215_RainyBangkok", "20261216_LastTrainHome"], "ใหม่สุดก่อน · ไฟล์เสียถูกข้าม")
        ok(len(ov.autoflow_projects(tmp, limit=1)) == 1, "จำกัดจำนวนโปรเจกต์")
        before = {f: os.path.getmtime(f) for f in [os.path.join(tmp, "Projects", d, "manifest.json") for d in os.listdir(os.path.join(tmp, "Projects"))]}
        ov.autoflow_projects(tmp)
        ok(all(os.path.getmtime(f) == t for f, t in before.items()), "อ่านอย่างเดียว ไม่แตะไฟล์บน Drive")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    m = {"shots": [{"shot_id": "S02", "order": 2, "prompt": "b" * 400, "duration_sec": 6}, {"shot_id": "S01", "order": 1, "prompt": "a"},
                   {"shot_id": "S03", "order": 3, "prompt": "c"}],
         "checkpoints": {"shots": {"S01": {"state": "approved", "draft_path": "d1.mp4"}, "S02": {"state": "draft_done", "draft_path": "d2.mp4"},
                                   "S03": {"state": "pending", "draft_path": None}}}}
    ib = ov.pipeline_inbox(m)
    ok([x["shot_id"] for x in ib] == ["S01", "S02"] and len(ib[1]["prompt"]) == 240 and ib[0]["state"] == "approved",
       "กล่องรออนุมัติ: ตัวร่างรอตรวจ + อนุมัติแล้วรออัพสเกล เรียงตาม order")
    src = open(os.path.join(ROOT, "studio", "overview.py"), encoding="utf-8").read()
    imports = [ln.split()[1] for ln in src.splitlines() if ln.startswith(("import ", "from "))]
    ok(not set(imports) & {"server", "jobs", "autoflow_broker", "autoflow_worker"} and '"w"' not in src and "'w'" not in src,
       "overview.py ไม่ import server / jobs / Broker / worker และไม่เขียนไฟล์")
    print(f"ALL OK ({CHECKS} checks)")


if __name__ == "__main__":
    main()
