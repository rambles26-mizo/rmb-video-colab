"""ทดสอบ studio/pipeline_manifest.py: ไฟล์กลาง job_manifest.json ของ Automate Flow (One-Click Pipeline)

    python tests/test_pipeline_manifest.py

- สร้าง / เติมค่าเริ่มต้น / ตรวจ schema (ฟิลด์พิมพ์ผิด, path หลุด refmods, @tag ไม่มีจริง, shot ซ้ำ ฯลฯ)
- โหลด / บันทึก atomic ใต้ _System/pipelines/<pipeline_id>/job_manifest.json (ไม่ผ่าน = ไฟล์เดิมไม่ถูกแตะ)
- Checkpoint: ลำดับสถานะช็อต, upscaler off, concat_done, กู้งานหลังล่ม (resume), ไฟล์ล็อก + เขียนพร้อมกันหลายเธรด
"""
from __future__ import annotations

import copy
import json
import os
import shutil
import sys
import tempfile
import threading
import time

import yaml

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "studio"))

import pipeline_manifest as pm  # noqa: E402

CHECKS = 0


def ok(cond, msg):
    global CHECKS
    if not cond:
        raise AssertionError(msg)
    CHECKS += 1
    print("✓", msg)


def raises(exc, fn, msg, contains=None):
    try:
        fn()
    except exc as ex:
        if contains is not None:
            text = " | ".join(getattr(ex, "errors", None) or [str(ex)])
            ok(contains in text, f"{msg} ({contains!r} ใน {text[:160]!r})")
        else:
            ok(True, msg)
        return
    raise AssertionError(f"{msg}: ไม่เกิด {exc.__name__}")


def sample(**over) -> dict:
    m = {
        "schema_version": "1.0",
        "pipeline_id": "20261217_RainyBangkok",
        "title": "Rainy Bangkok MV",
        "mode": "cross_colab",
        "options": {"auto_approve": False, "preset": "h3_ref2va_singularity_turbo", "upscaler": "smart",
                    "aspect_ratio": "16:9", "resolution": "864x480", "target_fps": 24,
                    "resume_from_checkpoint": True},
        "assets": {
            "images": [{"tag": "@hero", "source": "refmods/from_image/hero_front.png", "required": True},
                       {"tag": "@city", "source": "refmods/from_image/city.png", "required": False}],
            "music": {"source": "refmods/from_music/rainy.wav", "volume": 0.8, "fade_out_sec": 2.5, "required": True},
        },
        "shots": [
            {"shot_id": "S01", "order": 1, "duration_sec": 6, "prompt": "<Picture 1> walks in the rain", "refs": ["@hero"],
             "transition_next": "crossfade"},
            {"shot_id": "S02", "order": 2, "duration_sec": 6, "prompt": "Neon street, slow dolly", "refs": ["@city"],
             "transition_next": "cut"},
            {"shot_id": "S03", "order": 3, "duration_sec": 6, "prompt": "Close up, smile", "refs": ["@hero", "@city"],
             "transition_next": "fade_black"},
        ],
        "webhooks": {"enabled": True, "on_step_done": "https://nas.example/webhook/rmb-step",
                     "on_pipeline_done": "https://nas.example/webhook/rmb-done", "on_error": None,
                     "headers": {"X-RMB-Token": "abc"}},
        "output": {"concat_endpoint": "/api/story/concat", "save_dir": "pipelines/20261217_RainyBangkok",
                   "final_filename": "RainyBangkok_final.mp4"},
    }
    m.update(over)
    return m


def errs_of(m, **kw):
    return pm.validate(pm.normalize(m), **kw)


def has(errs, part):
    return any(part in e for e in errs)


def main():
    # ---------------------------------------------------------------- ค่าเริ่มต้น + ตรวจผ่าน
    m = pm.normalize(sample())
    ok(pm.validate(m) == [], "ตัวอย่างเต็ม (cross_colab) ผ่านการตรวจ")
    ok(set(m["checkpoints"]["shots"]) == {"S01", "S02", "S03"} and m["checkpoints"]["shots"]["S01"]["state"] == "pending",
       "normalize สร้าง checkpoint ทุกช็อตเป็น pending")
    ok(m["checkpoints"]["assets_ready"] is False and m["checkpoints"]["concat_done"] is False
       and m["checkpoints"]["final_path"] is None, "checkpoint รวมเริ่มต้น assets_ready/concat_done = false")
    ok(m["status"] == "queued" and m["created_at"].endswith("Z") and m["updated_at"] == m["created_at"],
       "status = queued + created_at/updated_at ISO 8601")
    raw = sample()
    pm.normalize(raw)
    ok("checkpoints" not in raw, "normalize ไม่แก้ dict เดิม")

    mini = pm.new_manifest("p_minimal", "Minimal", [{"shot_id": "A", "prompt": "a cat"}])
    ok(mini["mode"] == "local_auto" and mini["options"] == pm.DEFAULT_OPTIONS,
       "new_manifest ค่าเริ่มต้น: local_auto + options ตามค่าเริ่มต้น")
    ok(mini["options"]["preset"] == "h3_ref2va_singularity_turbo" and mini["options"]["auto_approve"] is False
       and mini["options"]["resume_from_checkpoint"] is True, "preset H3 Singularity Turbo, auto_approve ปิด, resume เปิด")
    s = mini["shots"][0]
    ok(s["order"] == 1 and s["duration_sec"] == 6 and s["refs"] == [] and s["transition_next"] == "cut",
       "ช็อตค่าเริ่มต้น: ตัวร่าง 6 วินาที, ตัดตรง")
    ok(pm.draft_size(mini) == (864, 480), "ตัวร่าง 16:9 = 864x480 (L4)")
    ok(pm.draft_size(pm.new_manifest("p_vert", "V", [{"shot_id": "A", "prompt": "x"}],
                                     options={"aspect_ratio": "9:16"})) == (480, 864), "ตัวร่าง 9:16 = 480x864")
    ok(mini["output"] == {"concat_endpoint": "/api/story/concat", "save_dir": "pipelines/p_minimal",
                          "final_filename": "p_minimal_final.mp4"}, "output ค่าเริ่มต้นชี้ /api/story/concat")
    ok(mini["assets"] == {"images": [], "music": None}, "assets ว่างได้ (local_auto ไม่มีภาพอ้างอิง)")
    ok(not pm.webhooks_active(mini), "local_auto ไม่ยิง webhook")
    ok(pm.webhooks_active(m), "cross_colab + enabled = ยิง webhook")
    lw = pm.normalize(sample(mode="local_auto"))
    ok(pm.validate(lw) == [] and not pm.webhooks_active(lw), "local_auto ที่ใส่ webhook ไว้ยังผ่าน แต่ไม่ยิง")
    ok(pm.normalize(sample(assets={"images": [], "music": {"source": "refmods/from_music/a.mp3"}}))["assets"]["music"]
       == {"source": "refmods/from_music/a.mp3", "volume": 1.0, "fade_out_sec": 0.0, "required": True},
       "music ค่าเริ่มต้น volume 1.0 / fade 0 / required")

    # ---------------------------------------------------------------- ตรวจข้อผิดพลาด
    cases = [
        (sample(schema_version="2.0"), "schema_version"),
        (sample(pipeline_id="../evil"), "pipeline_id"),
        (sample(pipeline_id="ab"), "pipeline_id"),
        (sample(title="  "), "title"),
        (sample(mode="auto"), "mode"),
        (sample(status="weird"), "status"),
        (sample(created_at="yesterday"), "created_at"),
        (sample(extra_field=1), "$.extra_field"),
    ]
    for bad, part in cases:
        ok(has(errs_of(bad), part), f"ตรวจพบ {part} ผิด")

    def opt(**kw):
        x = sample()
        x["options"].update(kw)
        return x
    for kw, part in [({"auto_approve": "yes"}, "options.auto_approve"), ({"upscaler": "magic"}, "options.upscaler"),
                     ({"aspect_ratio": "4:3"}, "options.aspect_ratio"), ({"resolution": "860x480"}, "options.resolution"),
                     ({"resolution": "big"}, "options.resolution"), ({"target_fps": 24.0}, "options.target_fps"),
                     ({"target_fps": 120}, "options.target_fps"), ({"resume_from_checkpoint": 1}, "options.resume_from"),
                     ({"auto_aprove": True}, "options.auto_aprove")]:
        ok(has(errs_of(opt(**kw)), part), f"options ผิด {kw} → {part}")
    reg = yaml.safe_load(open(os.path.join(ROOT, "config", "models_registry.yaml"), encoding="utf-8"))
    presets, ups = pm.registry_keys(reg)
    ok(set(pm.UPSCALERS) == ups, f"รายการ upscaler ในตัวตรงกับ models_registry.yaml: {sorted(ups)}")
    ok("h3_ref2va_singularity_turbo" in presets and errs_of(sample(), presets=presets, upscalers=ups) == [],
       "ตรวจ preset/upscaler กับ registry จริงผ่าน")
    ok(has(errs_of(opt(preset="nope"), presets=presets), "options.preset"), "preset ที่ไม่มีใน registry ถูกปฏิเสธ")

    def asset(fn):
        x = sample()
        fn(x["assets"])
        return x
    for fn, part, why in [
        (lambda a: a["images"][0].update(source="/content/hero.png"), "assets.images[0].source", "path เต็ม"),
        (lambda a: a["images"][0].update(source="refmods/from_image/../../secret.png"), "assets.images[0].source", ".."),
        (lambda a: a["images"][0].update(source="refmods/from_music/hero.png"), "assets.images[0].source", "ผิดโฟลเดอร์"),
        (lambda a: a["images"][0].update(source="refmods/from_image/"), "assets.images[0].source", "ไม่มีชื่อไฟล์"),
        (lambda a: a["images"][0].update(tag="hero"), "assets.images[0].tag", "ไม่มี @"),
        (lambda a: a["images"][1].update(tag="@hero"), "assets.images[1].tag", "tag ซ้ำ"),
        (lambda a: a["music"].update(source="refmods/from_image/x.wav"), "assets.music.source", "เพลงผิดโฟลเดอร์"),
        (lambda a: a["music"].update(volume=3), "assets.music.volume", "volume เกิน"),
        (lambda a: a["music"].update(fade_out_sec=-1), "assets.music.fade_out_sec", "fade ติดลบ"),
    ]:
        ok(has(errs_of(asset(fn)), part), f"assets ผิด ({why}) → {part}")

    def shot(i, **kw):
        x = sample()
        x["shots"][i].update(kw)
        return x
    for x, part, why in [
        (shot(1, shot_id="S01"), "shots[1].shot_id", "shot_id ซ้ำ"),
        (shot(1, shot_id="S 2"), "shots[1].shot_id", "shot_id มีช่องว่าง"),
        (shot(1, order=1), "shots[1].order", "order ซ้ำ"),
        (shot(0, order=0), "shots[0].order", "order < 1"),
        (shot(0, duration_sec=0), "shots[0].duration_sec", "ยาว 0 วิ"),
        (shot(0, prompt=""), "shots[0].prompt", "prompt ว่าง"),
        (shot(0, refs=["@ghost"]), "shots[0].refs", "@tag ที่ไม่มีใน assets"),
        (shot(0, transition_next="wipe"), "shots[0].transition_next", "transition ไม่รู้จัก"),
        (shot(0, seed=1), "shots[0].seed", "ฟิลด์เกิน"),
        (sample(shots=[]), "shots", "ไม่มีช็อต"),
        (sample(shots=[{"shot_id": f"S{i}", "prompt": "x"} for i in range(61)]), "ไม่เกิน 60", "เกิน 60 ช็อต"),
    ]:
        ok(has(errs_of(x), part), f"shots ผิด ({why})")

    def hook(**kw):
        x = sample()
        x["webhooks"].update(kw)
        return x
    ok(has(errs_of(hook(on_error="ftp://x")), "webhooks.on_error"), "webhook URL ต้องเป็น http(s)")
    ok(has(errs_of(hook(headers={"Bad Header": "x"})), "webhooks.headers"), "ชื่อ header ผิดถูกปฏิเสธ")
    ok(has(errs_of(hook(headers={"X-A": "a\r\nInjected: 1"})), "webhooks.headers"), "ค่า header ขึ้นบรรทัดใหม่ถูกปฏิเสธ")
    ok(has(errs_of(hook(on_step_done=None, on_pipeline_done=None)), "ไม่มี URL"), "cross_colab enabled ต้องมี URL อย่างน้อย 1")
    ok(errs_of(hook(enabled=False, on_step_done=None, on_pipeline_done=None)) == [], "ปิด webhook ไม่ต้องมี URL")

    def out(**kw):
        x = sample()
        x["output"].update(kw)
        return x
    for kw, part in [({"concat_endpoint": "http://evil/"}, "output.concat_endpoint"),
                     ({"save_dir": "../../etc"}, "output.save_dir"), ({"save_dir": "/content"}, "output.save_dir"),
                     ({"final_filename": "a/b.mp4"}, "output.final_filename"),
                     ({"final_filename": "final.mov"}, "output.final_filename")]:
        ok(has(errs_of(out(**kw)), part), f"output ผิด {kw}")

    x = pm.normalize(sample())
    x["checkpoints"]["shots"]["S01"]["state"] = "draft_done"
    ok(has(pm.validate(x), "ต้องมี draft_path"), "checkpoint draft_done ไม่มี draft_path = ผิด")
    x = pm.normalize(sample())
    x["checkpoints"]["shots"]["S99"] = pm._new_shot_checkpoint()
    ok(has(pm.validate(x), "S99"), "checkpoint ของช็อตที่ไม่มีจริง = ผิด")
    x = pm.normalize(sample())
    x["checkpoints"]["concat_done"] = True
    ok(has(pm.validate(x), "final_path"), "concat_done ไม่มี final_path = ผิด")
    x = pm.normalize(sample())
    x["checkpoints"]["shots"]["S01"]["state"] = "rendering"
    ok(has(pm.validate(x), "checkpoints.shots.S01.state"), "state ไม่รู้จัก = ผิด")
    ok(pm.validate([]) == ["manifest ต้องเป็น JSON object"], "ไม่ใช่ object")
    raises(pm.ManifestError, lambda: pm.new_manifest("bad id!", "x", [{"shot_id": "A", "prompt": "x"}]),
           "new_manifest ที่ไม่ผ่าน → ManifestError", "pipeline_id")

    # ---------------------------------------------------------------- Checkpoint state machine
    m = pm.normalize(sample())
    c = pm.set_shot_state(m, "S01", "draft_running")
    ok(c["state"] == "draft_running" and c["attempts"] == 1 and c["updated_at"], "pending → draft_running (+attempts)")
    raises(pm.TransitionError, lambda: pm.set_shot_state(m, "S01", "draft_running"), "กำลังเรนเดอร์อยู่แล้ว เริ่มซ้ำไม่ได้")
    raises(pm.TransitionError, lambda: pm.set_shot_state(m, "S01", "draft_done"), "draft_done ต้องมี draft_path")
    pm.set_shot_state(m, "S01", "draft_done", draft_path="pipelines/x/S01_864x480.mp4")
    raises(pm.TransitionError, lambda: pm.set_shot_state(m, "S01", "upscaling"), "ข้าม approved ไม่ได้", "draft_done")
    raises(pm.TransitionError, lambda: pm.set_shot_state(m, "S01", "upscaled", upscaled_path="x"), "draft_done → upscaled ไม่ได้")
    raises(pm.TransitionError, lambda: pm.set_shot_state(m, "S02", "approved"), "pending → approved ไม่ได้")
    raises(pm.TransitionError, lambda: pm.set_shot_state(m, "S09", "pending"), "ช็อตไม่มีจริง")
    raises(pm.TransitionError, lambda: pm.set_shot_state(m, "S01", "done"), "สถานะไม่รู้จัก")
    pm.set_shot_state(m, "S01", "approved")
    raises(pm.TransitionError, lambda: pm.set_shot_state(m, "S01", "upscaled", upscaled_path="u.mp4"),
           "upscaler ไม่ใช่ off ต้องผ่าน upscaling", "upscaling")
    pm.set_shot_state(m, "S01", "upscaling")
    pm.set_shot_state(m, "S01", "upscaled", upscaled_path="pipelines/x/S01_864x480_UP-1080p_SeedVR2.mp4")
    c = m["checkpoints"]["shots"]["S01"]
    ok(c["state"] == "upscaled" and c["attempts"] == 2 and c["draft_path"].endswith("S01_864x480.mp4")
       and c["upscaled_path"].endswith("SeedVR2.mp4") and c["error"] is None, "เดินครบถึง upscaled เก็บทั้งสอง path")
    ok(pm.validate(m) == [], "manifest หลังเปลี่ยนสถานะยังผ่านการตรวจ")

    pm.set_shot_state(m, "S02", "draft_running")
    pm.set_shot_state(m, "S02", "failed", error="CUDA out of memory" * 300)
    c = m["checkpoints"]["shots"]["S02"]
    ok(c["state"] == "failed" and c["error"].startswith("CUDA out of memory") and len(c["error"]) == 2000,
       "failed เก็บ error (ตัดที่ 2000 ตัว)")
    raises(pm.TransitionError, lambda: pm.set_shot_state(m, "S02", "approved"), "failed ไม่มีตัวร่าง → อัปสเกลใหม่ไม่ได้")
    pm.set_shot_state(m, "S02", "pending")
    ok(m["checkpoints"]["shots"]["S02"]["error"] is None, "ลองใหม่ (failed → pending) ล้าง error")
    pm.set_shot_state(m, "S02", "draft_running")
    pm.set_shot_state(m, "S02", "draft_done", draft_path="d2.mp4")
    pm.set_shot_state(m, "S02", "approved")
    pm.set_shot_state(m, "S02", "upscaling")
    pm.set_shot_state(m, "S02", "failed", error="SeedVR2 crash")
    pm.set_shot_state(m, "S02", "approved")
    ok(m["checkpoints"]["shots"]["S02"]["draft_path"] == "d2.mp4", "อัปสเกลล้ม → approved (ตัวร่างเดิมยังอยู่)")
    pm.set_shot_state(m, "S02", "upscaling")
    pm.set_shot_state(m, "S02", "upscaled", upscaled_path="u2.mp4")
    ok(m["checkpoints"]["shots"]["S02"]["attempts"] == 4, "attempts นับทุกครั้งที่เริ่มงาน GPU")

    raises(pm.TransitionError, lambda: pm.set_concat_done(m, "pipelines/x/final.mp4"), "ยังอัปสเกลไม่ครบ ต่อคลิปไม่ได้")
    ok(pm.shots_in(m, "pending") == ["S03"] and pm.shots_in(m, "upscaled") == ["S01", "S02"], "shots_in เรียงตาม order")
    for st, kw in [("draft_running", {}), ("draft_done", {"draft_path": "d3.mp4"}), ("approved", {}),
                   ("upscaling", {}), ("upscaled", {"upscaled_path": "u3.mp4"})]:
        pm.set_shot_state(m, "S03", st, **kw)
    pm.set_concat_done(m, "pipelines/x/RainyBangkok_final.mp4")
    ok(m["checkpoints"]["concat_done"] and m["checkpoints"]["final_path"].endswith("_final.mp4"), "ครบทุกช็อต → concat_done")
    p = pm.progress(m)
    ok(p["total"] == 3 and p["states"]["upscaled"] == 3 and p["concat_done"], "progress นับตามสถานะ")
    pm.set_shot_state(m, "S02", "approved")
    ok(m["checkpoints"]["concat_done"] is False and m["checkpoints"]["final_path"] is None,
       "ทำช็อตใหม่หลังต่อคลิปแล้ว → ล้าง concat_done/final_path")
    pm.set_shot_state(m, "S02", "upscaling")
    pm.set_shot_state(m, "S02", "upscaled", upscaled_path="u2b.mp4")
    raises(pm.TransitionError, lambda: pm.set_concat_done(m, ""), "concat_done ต้องมี final_path", "final_path")

    off = pm.normalize(sample(options={**sample()["options"], "upscaler": "off"}))
    pm.set_shot_state(off, "S01", "draft_running")
    pm.set_shot_state(off, "S01", "draft_done", draft_path="d1.mp4")
    pm.set_shot_state(off, "S01", "approved")
    pm.set_shot_state(off, "S01", "upscaled")
    ok(off["checkpoints"]["shots"]["S01"]["upscaled_path"] == "d1.mp4", "upscaler off: approved → upscaled ใช้ตัวร่างเป็นไฟล์สุดท้าย")

    # ---------------------------------------------------------------- กู้งานหลังล่ม
    r = pm.normalize(sample())
    pm.set_shot_state(r, "S01", "draft_running")
    for st, kw in [("draft_running", {}), ("draft_done", {"draft_path": "d2.mp4"}), ("approved", {}), ("upscaling", {})]:
        pm.set_shot_state(r, "S02", st, **kw)
    ok(pm.recover_interrupted(r) == ["S01", "S02"], "recover_interrupted คืนช็อตที่ค้าง")
    ok(r["checkpoints"]["shots"]["S01"]["state"] == "pending" and r["checkpoints"]["shots"]["S02"]["state"] == "approved"
       and r["checkpoints"]["shots"]["S02"]["draft_path"] == "d2.mp4",
       "draft_running → pending, upscaling → approved (เก็บตัวร่างไว้ ไม่เรนเดอร์ซ้ำ)")
    ok(pm.recover_interrupted(r) == [], "ไม่มีช็อตค้าง = ไม่เปลี่ยนอะไร")

    # ---------------------------------------------------------------- ไฟล์ + ล็อก
    root = tempfile.mkdtemp(prefix="rmb_pipe_")
    try:
        store = pm.ManifestStore(root, presets=presets, upscalers=ups)
        pid = "20261217_RainyBangkok"
        path = store.path(pid)
        ok(path == os.path.join(root, "_System", "pipelines", pid, "job_manifest.json"),
           "ที่อยู่ไฟล์ = _System/pipelines/<pipeline_id>/job_manifest.json")
        raises(pm.ManifestError, lambda: store.path("../x"), "pipeline_id ที่หลุดโฟลเดอร์ถูกปฏิเสธ")
        ok(store.list() == [], "ยังไม่มี pipeline")
        created = store.create(sample())
        ok(os.path.isfile(path) and store.list() == [pid], "create เขียนไฟล์ + list เห็น")
        raises(FileExistsError, lambda: store.create(sample()), "create ซ้ำ → FileExistsError")
        loaded = store.load(pid)
        ok(loaded == created, "โหลดกลับได้ค่าเดิมทุกฟิลด์")
        with open(path, encoding="utf-8") as fh:
            text = fh.read()
        ok("\"S01\"" in text and text.endswith("\n") and not os.path.exists(path + ".lock")
           and [f for f in os.listdir(os.path.dirname(path)) if f.endswith(".tmp")] == [],
           "ไฟล์ JSON อ่านได้ ไม่มี .tmp/.lock ค้าง")
        ok(pm.loads(json.dumps(sample(), ensure_ascii=False))["checkpoints"]["shots"]["S03"]["state"] == "pending",
           "loads จากข้อความ (ไฟล์ที่ผู้ใช้เขียนเอง ไม่มี checkpoints) เติมให้ครบ")

        time.sleep(1.1)
        m2 = store.shot(pid, "S01", "draft_running")
        ok(m2["checkpoints"]["shots"]["S01"]["state"] == "draft_running" and m2["updated_at"] > created["updated_at"],
           "store.shot บันทึกสถานะ + updated_at ใหม่")
        ok(store.load(pid)["checkpoints"]["shots"]["S01"]["state"] == "draft_running", "สถานะคงอยู่บนดิสก์")
        before = open(path, encoding="utf-8").read()
        raises(pm.TransitionError, lambda: store.shot(pid, "S01", "upscaled", upscaled_path="x"), "เปลี่ยนสถานะผิดลำดับ")
        ok(open(path, encoding="utf-8").read() == before, "เปลี่ยนสถานะผิด → ไฟล์เดิมไม่ถูกแตะ")

        def corrupt(mm):
            mm["shots"][0]["refs"] = ["@ghost"]
        raises(pm.ManifestError, lambda: store.update(pid, corrupt), "update ที่ทำให้ schema เสีย → ไม่บันทึก", "@ghost")
        ok(open(path, encoding="utf-8").read() == before and not os.path.exists(path + ".lock"),
           "schema เสีย → ไฟล์เดิมไม่ถูกแตะ + ปล่อยล็อก")
        m3, _ = store.update(pid, pm.set_assets_ready)
        ok(m3["checkpoints"]["assets_ready"] is True, "set_assets_ready ผ่าน store.update")
        ok(store.set_status(pid, "drafting")["status"] == "drafting", "set_status")
        raises(pm.ManifestError, lambda: store.set_status(pid, "nope"), "status ไม่รู้จัก")

        # resume: ช็อตที่ค้าง draft_running ถูกกู้
        m4, fixed = store.resume(pid)
        ok(fixed == ["S01"] and m4["checkpoints"]["shots"]["S01"]["state"] == "pending"
           and m4["checkpoints"]["assets_ready"] is True, "resume (resume_from_checkpoint) กู้ช็อตค้าง เก็บ checkpoint อื่น")
        store.shot(pid, "S02", "draft_running")
        store.shot(pid, "S02", "draft_done", draft_path="d2.mp4")

        def no_resume(mm):
            mm["options"]["resume_from_checkpoint"] = False
        store.update(pid, no_resume)
        m5, fixed = store.resume(pid)
        ok(fixed == ["S01", "S02", "S03"] and m5["checkpoints"]["assets_ready"] is False
           and all(c["state"] == "pending" and c["draft_path"] is None for c in m5["checkpoints"]["shots"].values()),
           "resume_from_checkpoint = false → เริ่มใหม่หมด")

        # ไฟล์เสีย / ไม่ตรง
        with open(path, "w", encoding="utf-8") as fh:
            fh.write("{broken")
        raises(pm.ManifestError, lambda: store.load(pid), "JSON เสีย → ManifestError", "JSON เสีย")
        other = pm.normalize(sample(pipeline_id="another_pipe"))
        pm.save(path, other)
        raises(pm.ManifestError, lambda: store.load(pid), "pipeline_id ในไฟล์ไม่ตรงโฟลเดอร์", "ไม่ตรง")
        raises(FileNotFoundError, lambda: store.load("missing_pipe"), "ไม่พบไฟล์ → FileNotFoundError")
        big = os.path.join(root, "big.json")
        with open(big, "w") as fh:
            fh.write(" " * (pm.MAX_BYTES + 1))
        raises(pm.ManifestError, lambda: pm.load(big), "ไฟล์ใหญ่เกิน → ปฏิเสธ", "ใหญ่เกิน")
        raises(pm.ManifestError, lambda: pm.save(os.path.join(root, "x.json"), sample(title="")), "save ไม่ผ่าน → ไม่เขียน")
        ok(not os.path.exists(os.path.join(root, "x.json")), "save ไม่ผ่าน → ไม่มีไฟล์เกิดขึ้น")

        # missing_assets (cross_colab)
        work = os.path.join(root, "work")
        os.makedirs(os.path.join(work, "refmods", "from_image"))
        ok(pm.missing_assets(m5, work) == ["refmods/from_image/hero_front.png", "refmods/from_music/rainy.wav"],
           "missing_assets รายงานเฉพาะไฟล์ required ที่ยังไม่มี (city ไม่บังคับ)")
        open(os.path.join(work, "refmods", "from_image", "hero_front.png"), "wb").close()
        os.makedirs(os.path.join(work, "refmods", "from_music"))
        open(os.path.join(work, "refmods", "from_music", "rainy.wav"), "wb").close()
        ok(pm.missing_assets(m5, work) == [], "ไฟล์ครบ → ไม่มีรายการขาด")

        # ล็อก: ล็อกค้างเกินเวลา = ตาย / ล็อกสดเกิน timeout = TimeoutError
        pid2 = "lock_test"
        s2 = pm.ManifestStore(root, lock_timeout=0.5, stale_s=30)
        s2.create(sample(pipeline_id=pid2))
        lock = s2.path(pid2) + ".lock"
        open(lock, "w").close()
        raises(TimeoutError, lambda: s2.set_status(pid2, "drafting"), "ล็อกสดค้างอยู่ → TimeoutError")
        os.utime(lock, (time.time() - 60, time.time() - 60))
        ok(s2.set_status(pid2, "drafting")["status"] == "drafting" and not os.path.exists(lock), "ล็อกค้างเกิน stale_s → ถือว่าตาย")

        # หลายเธรด / หลาย store เขียนพร้อมกัน ไม่มีการเขียนทับหาย
        s3 = pm.ManifestStore(root)
        s4 = pm.ManifestStore(root)
        errs = []

        def run(st, sid):
            try:
                for state, kw in [("draft_running", {}), ("draft_done", {"draft_path": f"{sid}.mp4"}), ("approved", {})]:
                    st.shot(pid2, sid, state, **kw)
            except Exception as ex:  # pragma: no cover
                errs.append(ex)
        ts = [threading.Thread(target=run, args=(s3 if i % 2 else s4, sid)) for i, sid in enumerate(["S01", "S02", "S03"])]
        [t.start() for t in ts]
        [t.join() for t in ts]
        final = s3.load(pid2)
        ok(not errs and all(c["state"] == "approved" for c in final["checkpoints"]["shots"].values()),
           "เขียนพร้อมกัน 3 เธรด (2 store) ทุกช็อตถึง approved ไม่มีข้อมูลหาย")
        ok(sorted(os.listdir(os.path.dirname(s3.path(pid2)))) == ["job_manifest.json"], "ไม่มี .tmp / .lock ค้างหลังเขียนพร้อมกัน")
    finally:
        shutil.rmtree(root, ignore_errors=True)

    # ---------------------------------------------------------------- ไม่แตะไฟล์ที่ห้ามแตะ
    src = open(os.path.join(ROOT, "studio", "pipeline_manifest.py"), encoding="utf-8").read()
    ok(not any(f"import {n}" in src for n in ("autoflow_broker", "autoflow_worker", "jobs", "server")),
       "pipeline_manifest ไม่ import Broker / worker / jobs / server")
    print(f"ALL OK ({CHECKS} checks)")


if __name__ == "__main__":
    main()
