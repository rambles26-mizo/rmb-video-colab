"""ตรวจว่า workflow ที่ Studio สร้างถูกต้อง (ทุก preset ใน registry)

    python tests/test_workflows.py                                   # ตรวจโครงสร้างอย่างเดียว
    COMFY_URL=http://127.0.0.1:8188 python tests/test_workflows.py   # ส่งให้ ComfyUI จริง validate ด้วย

ตอนใช้ COMFY_URL: ต้องมีไฟล์ชื่อตรงกับใน registry ในโฟลเดอร์ models ของ ComfyUI (ไฟล์ว่างก็ได้ เพราะตรวจแค่ validate),
ภาพ tine00.png / cat00.png ในโฟลเดอร์ input และวิดีโอ test.mp4 ในโฟลเดอร์ output
(สคริปต์ tests/make_dummy_models.py สร้างให้ได้)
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
SIZE = (864, 480)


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
    body = json.dumps({"prompt": wf, "front": True}).encode()
    req = urllib.request.Request(COMFY + "/prompt", data=body, headers={"Content-Type": "application/json"})
    try:
        res = json.loads(urllib.request.urlopen(req).read())
    except urllib.error.HTTPError as e:
        raise AssertionError(f"{name}: ComfyUI ไม่ผ่าน validate\n{e.read().decode()[:3000]}")
    urllib.request.urlopen(urllib.request.Request(COMFY + "/queue", data=json.dumps(
        {"delete": [res["prompt_id"]]}).encode(), headers={"Content-Type": "application/json"}))
    print(f"✓ {name} (ComfyUI validate)")


def comfy_has(node):
    try:
        return node in json.loads(urllib.request.urlopen(f"{COMFY}/object_info/{node}").read())
    except Exception:
        return False


def video(key, *, first=None, last=None, turbo=True, chars=CHARS, loras=(), seconds=5):
    p = REG["presets"][key]
    eff, wfname = wb.resolve_variant(p, first)
    return wb.build_video_shot(WF(wfname), eff, mode=p["mode"], prompt="@tine00 waves at @cat00.", width=SIZE[0],
                               height=SIZE[1], seconds=seconds, seed=7, characters=list(chars), loras=list(loras),
                               use_turbo=turbo, first_frame=first, last_frame=last, filename_prefix=f"t_{key}")


def main():
    lora = [{"file": "minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors", "strength": 0.5}]
    for key, p in REG["presets"].items():
        if p["mode"] == "image":
            wf = wb.build_image(WF(p["workflow"]), p, prompt="Turnaround of @tine00", width=1920, height=1088, seed=5,
                                characters=CHARS[:1], loras=lora, filename_prefix=f"t_{key}")
            validate(f"{key}", wf)
            continue
        wf = video(key, loras=lora)
        validate(f"{key} · ช็อตแรก + LoRA เพิ่ม", wf)
        wf = video(key, turbo=False, chars=[])
        validate(f"{key} · ปิด turbo ไม่มีตัวละคร", wf)
        if p.get("chain") != "none":
            wf = video(key, first="tine00.png", last="cat00.png" if p.get("last_frame_input") else None, seconds=3)
            validate(f"{key} · เชื่อมภาพต่อเนื่อง", wf)

    # ตรวจรายละเอียดสำคัญ
    wf = video("h3_ref2va_singularity_turbo", first="tine00.png", loras=lora)
    cond = wf[wb.find(wf, "RMB:cond")]["inputs"]
    assert cond["prompt"] == "<Picture 1> waves at <Picture 2>.", cond["prompt"]
    assert cond["length"] == 124 and "ref_images.ref_image_1" in cond
    assert wf[wb.find(wf, "RMB:guider")]["inputs"]["conditioning"][0] == wb.find(wf, "RMB:chain_guide")
    assert sum(n["class_type"] == "LoraLoaderModelOnly" for n in wf.values()) == 2
    assert wf[wb.find(wf, "RMB:scheduler")]["inputs"]["steps"] == 4
    wf = video("h3_ref2va_official_turbo", turbo=False)
    assert wf[wb.find(wf, "RMB:scheduler")]["inputs"]["steps"] == 20
    assert not any(n["class_type"] == "LoraLoaderModelOnly" for n in wf.values())

    wf = video("wan22_14b_turbo", first="tine00.png")
    assert any(n["class_type"] == "WanImageToVideo" for n in wf.values()), "Wan เชื่อมช็อตต้องสลับไป I2V"
    assert wf[wb.find(wf, "RMB:latent")]["inputs"]["length"] == 81
    hi, lo = wf[wb.find(wf, "RMB:ksampler_high")]["inputs"], wf[wb.find(wf, "RMB:ksampler_low")]["inputs"]
    assert hi["end_at_step"] == 2 and lo["start_at_step"] == 2
    assert wf[wb.find(wf, "RMB:prompt")]["inputs"]["text"] == "tine00 waves at cat00."
    wf = video("wan22_14b_turbo")
    assert any(n["class_type"] == "EmptyHunyuanLatentVideo" for n in wf.values())

    wf = video("hunyuan15_t2v")
    assert wf[wb.find(wf, "RMB:latent")]["inputs"]["length"] == 121

    for key, up in REG["upscalers"].items():
        for st in up.get("chain") or ([{"use": key}] if up.get("workflow") else []):
            cfg = {**REG["upscalers"][st["use"]], **{k: v for k, v in st.items() if k != "use"}}
            wf = wb.build_upscale(WF("upscale_video.json"), cfg, video_file="test.mp4 [output]",
                                  seed=6, filename_prefix=f"t_up_{key}")
            br = cfg["branch"]
            assert all("/" not in wb.title(n) or wb.title(n).startswith(br + "/") for n in wf.values())
            sc = wb.find(wf, "RMB:scale", False)
            if sc:
                native = {"ultrasharp": 4.0, "flashvsr": 2.0}.get(br, 1.0)
                assert abs(wf[sc]["inputs"]["resize_type.multiplier"] * native - float(cfg["scale"])) < 1e-3, (key, br)
            if cfg.get("node") and COMFY and not comfy_has(cfg["node"]):
                check_links(f"upscale {key}/{br}", wf)
                print(f"⚠ upscale {key}/{br}: ComfyUI ไม่มีโหนด {cfg['node']} ตรวจแค่โครงสร้าง")
                continue
            validate(f"upscale {key}/{br}", wf)
    ch = REG["upscalers"]["seedvr2_flashvsr"]["chain"]
    assert [c["use"] for c in ch] == ["seedvr2", "flashvsr"] and 864 * 2 * ch[1]["scale"] == 2592  # 1080p → 2K

    # ค่าจากหน้า Workstation (render options + วิดีโอ/เสียงอ้างอิง)
    opts = {"precision": "fp8_e4m3fn", "steps": "6", "shift": "10/2.5", "attention": "on", "ref_size": "max",
            "sampler": "euler", "scheduler": "simple", "crf": "17", "audio_mode": "generate"}
    p = REG["presets"]["h3_ref2va_official_turbo"]
    wf = wb.build_video_shot(WF(p["workflow"]), p, mode="ref2va", prompt="<Video 1> @tine00 sings <Audio 1>.",
                             width=SIZE[0], height=SIZE[1], seconds=5, seed=3, characters=CHARS, loras=[],
                             use_turbo=True, first_frame=None, last_frame=None, filename_prefix="t_opts",
                             opts=opts, ref_videos=["ref_clip.mp4"], ref_audios=["ref_voice.wav"])
    cls = [n["class_type"] for n in wf.values()]
    assert "MiniMaxH3SigmaShift" in cls and "ModelAttentionBackend" in cls
    assert {"LoadVideo", "GetVideoComponents", "LoadAudio"} <= set(cls)
    cond = wf[wb.find(wf, "RMB:cond")]["inputs"]
    assert cond["ref_image_size"] == "max" and "ref_videos.ref_video_0" in cond and "ref_audios.ref_audio_0" in cond
    assert wf[wb.find(wf, "RMB:scheduler")]["inputs"]["steps"] == 6
    assert wf[wb.find(wf, "RMB:save")]["inputs"]["format.codec.encoding.crf"] == 17
    validate("h3 ref2va · render options + ref video/audio", wf)
    wf = wb.build_video_shot(WF(p["workflow"]), p, mode="ref2va", prompt="@tine00 walks.", width=SIZE[0],
                             height=SIZE[1], seconds=3, seed=3, characters=CHARS, loras=[], use_turbo=True,
                             first_frame=None, last_frame=None, filename_prefix="t_snd",
                             opts={"audio_mode": "ref", "soundtrack": "ref_voice.wav"})
    validate("h3 ref2va · เสียงจากไฟล์อ้างอิง", wf)
    wf = wb.build_video_shot(WF(p["workflow"]), p, mode="ref2va", prompt="@tine00 walks.", width=SIZE[0],
                             height=SIZE[1], seconds=3, seed=3, characters=CHARS, loras=[], use_turbo=True,
                             first_frame=None, last_frame=None, filename_prefix="t_mute", opts={"audio_mode": "off"})
    assert "audio" not in wf[wb.find(wf, "RMB:video")]["inputs"]
    validate("h3 ref2va · ปิดเสียง", wf)
    for key in ("wan22_14b_turbo", "hunyuan15_t2v"):
        p = REG["presets"][key]
        wf = wb.build_video_shot(WF(p["workflow"]), p, mode=p["mode"], prompt="a cat runs.", width=SIZE[0],
                                 height=SIZE[1], seconds=3, seed=3, characters=[], loras=[], use_turbo=True,
                                 first_frame=None, last_frame=None, filename_prefix=f"t_o_{key}",
                                 opts={"shift": "7", "steps": "8", "attention": "on", "crf": "20"})
        assert all(n["inputs"]["shift"] == 7 for n in wf.values() if wb.title(n).startswith("RMB:shift"))
        validate(f"{key} · render options", wf)

    # 🎥 V2V (Wan VACE): วิดีโอควบคุม Canny / ภาพจริง + ภาพอ้างอิง + ตัด latent ส่วนอ้างอิงออก
    p = REG["presets"]["wan21_vace_1_3b_v2v"]
    def v2v(control):
        return wb.build_video_shot(WF(p["workflow"]), p, mode="v2v", prompt="@tine00 as a silver knight.", width=SIZE[0],
                                   height=SIZE[1], seconds=5, seed=9, characters=CHARS, loras=[], use_turbo=True,
                                   first_frame=None, last_frame=None, filename_prefix="t_v2v", control=control)
    wf = v2v({"video": "_v2v/clip_16fps.mp4", "type": "canny", "strength": 0.8, "reference": "tine00.png"})
    lat = wf[wb.find(wf, "RMB:latent")]["inputs"]
    assert wf[lat["control_video"][0]]["class_type"] == "Canny" and lat["strength"] == 0.8 and lat["length"] == 81
    assert wf[lat["reference_image"][0]]["inputs"]["image"] == "tine00.png"
    assert wf[wb.find(wf, "RMB:control_video_in")]["inputs"]["file"] == "_v2v/clip_16fps.mp4"
    assert wf[wb.find(wf, "RMB:trim")]["inputs"]["trim_amount"] == [wb.find(wf, "RMB:latent"), 3]
    assert wf[wb.find(wf, "RMB:prompt")]["inputs"]["text"] == "tine00 as a silver knight."
    assert wf[wb.find(wf, "RMB:ksampler")]["inputs"]["steps"] == 20 and wf[wb.find(wf, "RMB:video")]["inputs"]["fps"] == 16
    validate("wan vace v2v · Canny + ภาพอ้างอิง", wf)
    wf = v2v({"video": "_v2v/clip_16fps.mp4", "type": "raw"})
    lat = wf[wb.find(wf, "RMB:latent")]["inputs"]
    assert wf[lat["control_video"][0]]["class_type"] == "GetVideoComponents" and "reference_image" not in lat
    assert not any(n["class_type"] == "Canny" for n in wf.values()), "โหมดภาพจริงต้องไม่มีโหนด Canny ค้าง"
    validate("wan vace v2v · ภาพจริง", wf)
    wf = v2v(None)
    assert "control_video" not in wf[wb.find(wf, "RMB:latent")]["inputs"] and not any(n["class_type"] == "LoadVideo" for n in wf.values())
    wf = video("h3_fl2va_turbo")
    assert not any(n["class_type"] == "WanVaceToVideo" for n in wf.values())

    # Gemini: แตก Storyboard แบบล็อกตัวละคร + สไตล์จากภาพหลัก (ตรวจคำสั่งที่ส่ง ไม่เรียก API จริง)
    from gemini import Gemini
    g, sent = Gemini.__new__(Gemini), []
    g._generate = lambda instr, **kw: (sent.append(instr), json.dumps({"shots": [
        {"seconds": 5, "th": "a", "prompt": "<Picture 1> walks", "chain": True},
        {"seconds": 7, "th": "b", "prompt": "<Picture 1> sits", "chain": True}]}))[1]
    shots = g.split_script("เดินเข้าร้าน", style="H3", mode="ref2va", characters=[], shots=2, durations=[4, 5, 8],
                           lock={"character": "young woman, red hoodie", "style": "neon noir"})
    assert "LOCKED LOOK" in sent[0] and "red hoodie" in sent[0] and "neon noir" in sent[0] and "exactly 2 shots" in sent[0]
    assert [x["seconds"] for x in shots] == [5, 8] and shots[0]["chain"] is False
    g.split_script("x", style="H3", mode="ref2va", characters=[], shots=None, durations=[5])
    assert "LOCKED LOOK" not in sent[1]

    # Gemini: รุ่นที่ตั้งไว้ใช้ไม่ได้ (404) → ลองรุ่นสำรองอัตโนมัติ แล้วจำรุ่นที่ใช้ได้ (ไม่เรียก API จริง)
    import os as _os
    import types as _types
    import gemini as gm
    _os.environ["GEMINI_API_KEY"] = "test-key"
    calls = []

    class _Models:
        def get(self, model):
            calls.append(("get", model))
            if model != "gemini-3.6-flash":
                raise RuntimeError("404 NOT_FOUND. models/" + model + " is not found for API version v1beta")

        def generate_content(self, model, contents, config):
            calls.append(("gen", model))
            if model == "gemini-old-1":
                raise RuntimeError("404 NOT_FOUND. models/gemini-old-1 is not found")
            if model == "gemini-3.8-flash":
                raise RuntimeError("404 NOT_FOUND model not supported for generateContent")
            return _types.SimpleNamespace(text=" fixed prompt ")
    g2 = gm.Gemini({"model": "gemini-old-1"})
    g2._client = _types.SimpleNamespace(models=_Models())
    assert g2._generate("x") == "fixed prompt" and g2.model == "gemini-3.6-flash" and g2.configured_model == "gemini-old-1"
    assert [c for c in calls if c[0] == "gen"] == [("gen", "gemini-old-1"), ("gen", "gemini-3.8-flash"), ("gen", "gemini-3.6-flash")]
    # ไฟ Gemini เปลี่ยนตามผลเรียกจริงทันที (ไม่ต้องรอ health loop 10 นาที)
    assert g2._health[1]["state"] == "ok" and "gemini-3.6-flash" in g2._health[1]["text"], g2._health
    h = g2.health(0)
    assert h["state"] == "ok" and "gemini-3.6-flash" in h["text"] and "gemini-old-1" in h["text"], h

    class _Quota:
        def get(self, model):
            raise RuntimeError("429 RESOURCE_EXHAUSTED quota")

        def generate_content(self, model, contents, config):
            raise RuntimeError("429 RESOURCE_EXHAUSTED quota")
    gq = gm.Gemini({"model": "gemini-2.5-flash"})
    gq._client = _types.SimpleNamespace(models=_Quota())
    try:
        gq._generate("x")
        raise AssertionError("ต้อง raise")
    except RuntimeError:
        pass
    assert gq._health[1]["state"] == "warn" and "โควตา" in gq._health[1]["text"], gq._health   # โควตาเต็ม = ส้ม ไม่ใช่แดง
    assert gq.health(0)["state"] == "warn"
    _os.environ["GEMINI_MODEL"] = "gemini-2.5-flash"
    assert gm.Gemini({}).model == "gemini-2.5-flash"   # อ่าน GEMINI_MODEL จาก env ได้
    _os.environ.pop("GEMINI_MODEL")

    class _Bad:
        def get(self, model):
            raise RuntimeError("400 INVALID_ARGUMENT API key not valid. Please pass a valid API key. API_KEY_INVALID")
    g3 = gm.Gemini({"model": "gemini-3.8-flash"})
    g3._client = _types.SimpleNamespace(models=_Bad())
    h = g3.health(0)
    assert h["state"] == "bad" and "GEMINI_API_KEY ไม่ถูกต้อง" in h["text"], h
    assert gm.Gemini({}).fix_prompt.__doc__ and not gm.model_missing(RuntimeError("429 RESOURCE_EXHAUSTED"))
    g4, sent4 = gm.Gemini.__new__(gm.Gemini), []
    g4._generate = lambda instr, **kw: (sent4.append(instr), '"a cat in heavy rain"')[1]
    assert g4.fix_prompt("a cat", "ให้ฝนตก", style="H3", mode="ref2va", seconds=5) == "a cat in heavy rain"
    assert "ให้ฝนตก" in sent4[0] and "a cat" in sent4[0]
    _os.environ.pop("GEMINI_API_KEY")

    assert [wb.frames_for_seconds(s) for s in (3, 4, 5, 8, 10)] == [73, 107, 124, 192, 243]
    assert [wb.frames_for(s, {"fps": 16, "rule": "wan"}) for s in (3, 5, 10)] == [49, 81, 161]
    assert [wb.frames_for(s, {"fps": 24, "rule": "4k1"}) for s in (3, 5, 10)] == [73, 121, 241]
    print("ALL OK")


if __name__ == "__main__":
    main()
