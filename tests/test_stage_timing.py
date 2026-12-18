"""v2.30 เวลาแยกขั้น Load → Encode → Sample → Decode → Save (jobs.node_stage / stage_tick + comfy_client ส่ง class_type)

    python tests/test_stage_timing.py
"""
from __future__ import annotations

import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "studio"))

import jobs  # noqa: E402
import comfy_client  # noqa: E402

checks = 0


def ok(cond, msg):
    global checks
    if not cond:
        raise SystemExit("FAIL: " + msg)
    checks += 1
    print("✓ " + msg)


CASES = {
    "CheckpointLoaderSimple": "load", "UNETLoader": "load", "LoraLoaderModelOnly": "load", "LoadImage": "load", "VAELoader": "load",
    "UpscaleModelLoader": "load", "ModelSamplingSD3": "load",
    "CLIPTextEncode": "encode", "WanImageToVideo": "encode", "EmptyHunyuanLatentVideo": "encode", "ConditioningZeroOut": "encode",
    "KSampler": "sample", "ReActorFaceSwap": "sample", "KSamplerAdvanced": "sample", "SamplerCustomAdvanced": "sample", "BasicGuider": "sample", "RandomNoise": "sample",
    "VAEDecode": "decode", "VAEDecodeTiled": "decode",
    "SaveVideo": "save", "SaveImage": "save", "CreateVideo": "save", "VHS_VideoCombine": "save",
    "PrimitiveNode": None, "ImageScale": None, "": None,
}
for cls, want in CASES.items():
    ok(jobs.node_stage(cls) == want, f"node_stage({cls!r}) = {want}")

job = {}
jobs.stage_tick(job, "load", 100)
jobs.stage_tick(job, "encode", 104)
jobs.stage_tick(job, "sample", 106)
ok(job["stage"] == "sample" and job["stage_done"] == ["load", "encode"] and job["timing"]["load"] == 4 and job["timing"]["encode"] == 2,
   "stage_tick: ปิดเวลาขั้นก่อน · ขั้นก่อนหน้า = เสร็จ")
jobs.stage_tick(job, "decode", 186)
jobs.stage_tick(job, "save", 196)
jobs.stage_tick(job, None, 197)
ok(job["timing"] == {"load": 4, "encode": 2, "sample": 80, "decode": 10, "save": 1} and job["stage_at"] is None,
   "stage_tick(None) ปิดขั้นสุดท้าย · ไม่นับเวลาซ้ำ")
jobs.stage_tick(job, None, 300)
ok(job["timing"]["save"] == 1, "ปิดซ้ำไม่บวกเวลา")
# ช็อตที่ 2: ComfyUI แคชโหนดโหลดโมเดล → เริ่มที่ encode ได้ · เวลาบวกสะสม
jobs.stage_tick(job, "encode", 400)
jobs.stage_tick(job, "sample", 401)
jobs.stage_tick(job, None, 431)
ok(job["timing"]["encode"] == 3 and job["timing"]["sample"] == 110, "หลายช็อต: เวลาสะสมต่อขั้น")
ok(all(not k.startswith("_") for k in job), "ฟิลด์เป็นสาธารณะ (stage / stage_at / stage_done / timing) ส่งถึงหน้าเว็บ")

# comfy_client: เก็บ class_type แล้วแนบ cls ใน event node
c = comfy_client.ComfyClient.__new__(comfy_client.ComfyClient)
c.titles, c.classes, c.listeners, c.waiters = {}, {}, {}, {}
c.render = c._empty_render() if hasattr(c, "_empty_render") else {}
c._step_times = []
c.titles["p1"] = {"3": "KSampler หลัก"}
c.classes["p1"] = {"3": "KSamplerAdvanced"}
got = []
c.listeners["p1"] = got.append
c._on_message({"type": "executing", "data": {"prompt_id": "p1", "node": "3"}})
ok(got and got[0] == {"type": "node", "title": "KSampler หลัก", "cls": "KSamplerAdvanced"}, "ComfyClient ส่ง cls (class_type) ไปกับ event node")

print(f"ALL OK ({checks} checks)")
