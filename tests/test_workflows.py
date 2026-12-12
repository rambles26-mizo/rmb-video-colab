"""ตรวจว่า workflow ที่ Studio สร้างถูกต้อง

    python tests/test_workflows.py                       # ตรวจโครงสร้างอย่างเดียว
    COMFY_URL=http://127.0.0.1:8188 python tests/test_workflows.py   # ส่งให้ ComfyUI จริง validate ด้วย

ตอนส่งให้ ComfyUI จริง ต้องมีไฟล์ชื่อตรงกับใน registry ในโฟลเดอร์ models (ไฟล์ว่างก็ได้ เพราะตรวจแค่ validate),
ภาพ tine00.png / cat00.png ในโฟลเดอร์ input และวิดีโอ test.mp4 ในโฟลเดอร์ output
"""
import json
import os
import sys
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "studio"))
import yaml  # noqa: E402
import workflow_builder as wb  # noqa: E402

REG = yaml.safe_load(open(os.path.join(ROOT, "config", "models_registry.yaml"), encoding="utf-8"))
WF = lambda n: wb.load_workflow(os.path.join(ROOT, "workflows", n))  # noqa: E731
CHARS = [{"name": "tine00", "image": "tine00.png", "lora": "", "strength": 1.0},
         {"name": "cat00", "image": "cat00.png", "lora": "", "strength": 1.0}]
COMFY = os.environ.get("COMFY_URL")


def check_links(name, wf):
    for nid, node in wf.items():
        for k, v in node["inputs"].items():
            if isinstance(v, list) and len(v) == 2 and isinstance(v[0], str):
                assert v[0] in wf, f"{name}: node {nid}.{k} ชี้ไป {v[0]} ที่ไม่มีอยู่"


def validate(name, wf):
    check_links(name, wf)
    if not COMFY:
        print(f"✓ {name} (structure)")
        return
    # ใช้ endpoint /prompt แต่ไม่ให้รันจริง: ส่ง front=True แล้วลบออกจากคิวทันที
    body = json.dumps({"prompt": wf}).encode()
    req = urllib.request.Request(COMFY + "/prompt", data=body, headers={"Content-Type": "application/json"})
    try:
        res = json.loads(urllib.request.urlopen(req).read())
    except urllib.error.HTTPError as e:
        raise AssertionError(f"{name}: ComfyUI ไม่ผ่าน validate\n{e.read().decode()[:3000]}")
    urllib.request.urlopen(urllib.request.Request(COMFY + "/queue", data=json.dumps(
        {"delete": [res["prompt_id"]]}).encode(), headers={"Content-Type": "application/json"}))
    print(f"✓ {name} (ComfyUI validate)")


def main():
    P = REG["presets"]
    # Ref2VA: 2 ตัวละคร + turbo + LoRA เพิ่ม + เชื่อมภาพต่อเนื่อง
    wf = wb.build_video_shot(WF("ref2va_multishot.json"), P["h3_ref2va_singularity_turbo"], mode="ref2va",
                             prompt="@tine00 hugs @cat00 on a rooftop.", width=864, height=480, seconds=5, seed=1,
                             characters=CHARS, loras=[{"file": "minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors", "strength": 0.5}],
                             use_turbo=True, first_frame="tine00.png", last_frame=None, filename_prefix="t_ref")
    cond = wf[wb.find(wf, "RMB:cond")]["inputs"]
    assert cond["prompt"] == "<Picture 1> hugs <Picture 2> on a rooftop.", cond["prompt"]
    assert cond["length"] == 124 and "ref_images.ref_image_1" in cond
    assert wf[wb.find(wf, "RMB:guider")]["inputs"]["conditioning"][0] == wb.find(wf, "RMB:chain_guide")
    assert sum(1 for n in wf.values() if n["class_type"] == "LoraLoaderModelOnly") == 2
    validate("ref2va chain + 2 refs + 2 LoRA", wf)

    # Ref2VA: ไม่มีภาพ ไม่มี turbo
    wf = wb.build_video_shot(WF("ref2va_multishot.json"), P["h3_ref2va_official_turbo"], mode="ref2va",
                             prompt="A quiet street.", width=480, height=864, seconds=3, seed=2, characters=[],
                             loras=[], use_turbo=False, first_frame=None, last_frame=None, filename_prefix="t_ref2")
    assert wf[wb.find(wf, "RMB:scheduler")]["inputs"]["steps"] == 20
    assert not any(n["class_type"] == "LoraLoaderModelOnly" for n in wf.values())
    validate("ref2va no refs / no turbo", wf)

    # FL2VA: first + last frame
    wf = wb.build_video_shot(WF("fl2va_t2v.json"), P["h3_fl2va_turbo"], mode="fl2va", prompt="Waves.",
                             width=960, height=416, seconds=10, seed=3, characters=CHARS, loras=[], use_turbo=True,
                             first_frame="tine00.png", last_frame="cat00.png", filename_prefix="t_fl")
    assert wf[wb.find(wf, "RMB:cond")]["inputs"]["length"] == 243
    validate("fl2va first+last frame", wf)

    # T2V (ไม่มีเฟรม)
    wf = wb.build_video_shot(WF("fl2va_t2v.json"), P["h3_fl2va_turbo"], mode="fl2va", prompt="Waves.",
                             width=864, height=480, seconds=8, seed=4, characters=[], loras=[], use_turbo=True,
                             first_frame=None, last_frame=None, filename_prefix="t_t2v")
    validate("t2v", wf)

    # Image turnaround
    wf = wb.build_image(WF("image_turnaround.json"), P["h3_image_turnaround"], prompt="Turnaround of @tine00",
                        width=1920, height=1088, seed=5, characters=CHARS[:1], loras=[], filename_prefix="t_img")
    validate("image turnaround", wf)

    # Upscale ทั้ง 2 แบบ
    for key in ("seedvr2", "ultrasharp"):
        wf = wb.build_upscale(WF("upscale_video.json"), REG["upscalers"][key], video_file="test.mp4 [output]",
                              seed=6, filename_prefix=f"t_up_{key}")
        assert all(not n["_meta"]["title"].startswith(("seedvr2/", "ultrasharp/")) or n["_meta"]["title"].startswith(key)
                   for n in wf.values())
        validate(f"upscale {key}", wf)

    assert [wb.frames_for_seconds(s) for s in (3, 4, 5, 8, 10)] == [73, 107, 124, 192, 243]
    print("ALL OK")


if __name__ == "__main__":
    main()
