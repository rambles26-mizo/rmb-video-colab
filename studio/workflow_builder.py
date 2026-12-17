"""สร้าง ComfyUI API prompt จากไฟล์ใน workflows/ + ค่าที่ผู้ใช้ตั้งในหน้า Studio

workflow แต่ละไฟล์เป็น ComfyUI "API format" ธรรมดา (ลากไปวางในหน้า ComfyUI ได้)
โหนดที่ Studio ต้องแก้ค่ามี `_meta.title` ขึ้นต้นด้วย `RMB:` (ดูตารางใน README)
ใน upscale_video.json โหนดของแต่ละทางเลือกมี prefix `seedvr2/`, `ultrasharp/`, `relayvsr/` หรือ `flashvsr/`
"""
from __future__ import annotations

import copy
import json
import re

FILE_INPUTS = ("unet_name", "ckpt_name", "clip_name", "vae_name", "model_name", "lora_name")


# ---------------------------------------------------------------- helpers
def load_workflow(path: str) -> dict:
    with open(path, encoding="utf-8") as fh:
        wf = json.load(fh)
    return {k: v for k, v in wf.items() if isinstance(v, dict) and "class_type" in v}


def title(node: dict) -> str:
    return node.get("_meta", {}).get("title", "")


def find(wf: dict, tag: str, required: bool = True) -> str | None:
    for nid, node in wf.items():
        t = title(node)
        if t == tag or t.endswith("/" + tag):
            return nid
    if required:
        raise KeyError(f"workflow ไม่มีโหนดที่ title = {tag}")
    return None


def _next_id(wf: dict) -> str:
    return str(max([int(k) for k in wf if k.isdigit()] + [0]) + 1)


def _add(wf: dict, class_type: str, inputs: dict, ttl: str) -> str:
    nid = _next_id(wf)
    wf[nid] = {"class_type": class_type, "inputs": inputs, "_meta": {"title": ttl}}
    return nid


def _rewire(wf: dict, old: list, new: list, skip=frozenset()) -> None:
    for nid, node in wf.items():
        if nid in skip:
            continue
        for k, v in node["inputs"].items():
            if isinstance(v, list) and len(v) == 2 and v[0] == old[0] and v[1] == old[1]:
                node["inputs"][k] = list(new)


def prune_unused(wf: dict) -> dict:
    """ลบโหนดที่ไม่ได้ต่อไปยังโหนด output (Save*/Preview*) ออก"""
    keep, stack = set(), [n for n, v in wf.items() if v["class_type"].startswith(("Save", "Preview"))]
    while stack:
        n = stack.pop()
        if n in keep or n not in wf:
            continue
        keep.add(n)
        for v in wf[n]["inputs"].values():
            if isinstance(v, list) and len(v) == 2 and isinstance(v[0], str):
                stack.append(v[0])
    return {k: v for k, v in wf.items() if k in keep}


# ---------------------------------------------------------------- frames
def frames_for(seconds: float, frames: dict | None) -> int:
    """จำนวนเฟรมตามกติกาของแต่ละโมเดล (ตรงกับ template ทางการของ Comfy-Org)"""
    frames = frames or {"fps": 24, "rule": "h3"}
    fps, rule = float(frames.get("fps", 24)), frames.get("rule", "h3")
    if rule == "wan":                     # floor(s·16) + 1  → 4k+1
        return int(seconds * fps) + 1
    n = max(5, round(seconds * fps))
    if rule == "4k1":                     # HunyuanVideo 1.5
        return n + (4 - (n - 1) % 4) % 4
    return n + (5 - n % 17) % 17          # MiniMax H3: 17k+5


def frames_for_seconds(seconds: float) -> int:  # ใช้กับ H3 (คงไว้เพื่อความเข้ากันได้)
    return frames_for(seconds, {"fps": 24, "rule": "h3"})


# ---------------------------------------------------------------- prompt text
MENTION = re.compile(r"@([\w\-ก-๙]+)")


def resolve_mentions(prompt: str, characters: list[dict]) -> str:
    """แทน @ชื่อตัวละคร ด้วย <Picture n> ตามลำดับภาพอ้างอิงที่ส่งเข้าโมเดล"""
    index = {c["name"].lower(): i + 1 for i, c in enumerate(characters)}

    def sub(m):
        i = index.get(m.group(1).lower())
        return f"<Picture {i}>" if i else m.group(0)

    return MENTION.sub(sub, prompt)


def strip_mentions(prompt: str) -> str:
    return MENTION.sub(lambda m: m.group(1), prompt)


# ---------------------------------------------------------------- patches
def apply_models(wf: dict, models: dict) -> None:
    for key, val in (models or {}).items():
        nid = find(wf, f"RMB:{key}", False)
        if not nid:
            continue
        inputs = wf[nid]["inputs"]
        if isinstance(val, dict):
            inputs.update(val)
        else:
            name = next((k for k in FILE_INPUTS if k in inputs), None)
            if name:
                inputs[name] = val


def apply_loras(wf: dict, turbo: list[dict], loras: list[dict]) -> None:
    """LoRA Stacker: turbo LoRA (ตาม target) + LoRA ของผู้ใช้ (ใส่ทุกสายโมเดล) ต่อกันเป็นสาย"""
    # 1) ถอด LoRA ตัวอย่างในไฟล์ออก (ต่อสายกลับไปที่ input ของมัน)
    for nid in [n for n, v in wf.items() if title(v).startswith("RMB:turbo_lora")]:
        _rewire(wf, [nid, 0], wf[nid]["inputs"]["model"])
        del wf[nid]
    # 2) สายโมเดลทุกสาย (RMB:unet, RMB:unet_low, ...)
    sources = {title(v)[4:]: n for n, v in wf.items() if re.fullmatch(r"RMB:unet(_\w+)?", title(v))}
    for target, src_id in sources.items():
        chain = [l for l in turbo if l.get("target", "unet") == target]
        chain += [l for l in loras if l.get("file") and float(l.get("strength", 1.0)) != 0]
        src, added = [src_id, 0], set()
        for lo in chain:
            nid = _add(wf, "LoraLoaderModelOnly", {"model": list(src), "lora_name": lo["file"],
                                                   "strength_model": float(lo.get("strength", 1.0))},
                       lo.get("title", "RMB:lora"))
            added.add(nid)
            src = [nid, 0]
        _rewire(wf, [src_id, 0], src, skip=added)


def apply_sampling(wf: dict, s: dict, seed: int) -> None:
    def upd(tag, **kw):
        nid = find(wf, tag, False)
        if nid:
            for k, v in kw.items():
                if v is not None and k in wf[nid]["inputs"]:
                    wf[nid]["inputs"][k] = v

    steps, cfg = s.get("steps"), s.get("cfg")
    upd("RMB:seed", noise_seed=int(seed))
    upd("RMB:sampler", sampler_name=s.get("sampler"))
    upd("RMB:scheduler", steps=steps, scheduler=s.get("scheduler"))
    upd("RMB:cfg_guider", cfg=cfg)
    upd("RMB:guidance", guidance=s.get("guidance"))
    upd("RMB:ksampler", seed=int(seed), steps=steps, cfg=cfg, sampler_name=s.get("sampler"), scheduler=s.get("scheduler"))
    split = s.get("split", (steps or 4) // 2)
    upd("RMB:ksampler_high", noise_seed=int(seed), steps=steps, cfg=cfg, sampler_name=s.get("sampler"),
        scheduler=s.get("scheduler"), start_at_step=0, end_at_step=split)
    upd("RMB:ksampler_low", steps=steps, cfg=cfg, sampler_name=s.get("sampler"), scheduler=s.get("scheduler"),
        start_at_step=split, end_at_step=10000)


def sampling_for(preset: dict, use_turbo: bool) -> dict:
    sm = preset.get("sampling", {})
    if use_turbo and preset.get("turbo_lora") and "turbo" in sm:
        return sm["turbo"]
    return sm.get("base") or sm.get("turbo") or {}


def _set_size(wf: dict, width: int, height: int, length: int | None) -> None:
    for tag in ("RMB:cond", "RMB:latent"):
        nid = find(wf, tag, False)
        if not nid:
            continue
        i = wf[nid]["inputs"]
        if "width" in i:
            i["width"], i["height"] = int(width), int(height)
        if length is not None and "length" in i:
            i["length"] = int(length)


def _set_prompt(wf: dict, text: str) -> None:
    c = find(wf, "RMB:cond", False)
    if c and "prompt" in wf[c]["inputs"]:
        wf[c]["inputs"]["prompt"] = text
    p = find(wf, "RMB:prompt", False)
    if p:
        wf[p]["inputs"]["text"] = text


def _set_refs(wf: dict, characters: list[dict]) -> None:
    cond = find(wf, "RMB:cond", False)
    if not cond:
        return
    ci = wf[cond]["inputs"]
    prefix = next((p for p in ("ref_images.ref_image_", "images.image_") if any(k.startswith(p) for k in ci)), None)
    if prefix is None:
        prefix = "ref_images.ref_image_" if wf[cond]["class_type"] == "MiniMaxH3ReferenceToVideo" else (
            "images.image_" if wf[cond]["class_type"] == "MiniMaxH3ImageConditioning" else None)
    if prefix is None:
        return
    for k in [k for k in ci if k.startswith(prefix.split(".")[0] + ".")]:
        wf.pop(ci.pop(k)[0], None)
    for i, c in enumerate(characters[:9]):
        ci[f"{prefix}{i}"] = [_add(wf, "LoadImage", {"image": c["image"]}, f"RMB:ref_{c['name']}"), 0]


def _set_ref_media(wf: dict, videos: list[str], audios: list[str]) -> None:
    """วิดีโอ / เสียงอ้างอิงของ MiniMax H3 Ref2VA (<Video k> / <Audio j> ในพรอมต์)"""
    cond = find(wf, "RMB:cond", False)
    if not cond or wf[cond]["class_type"] != "MiniMaxH3ReferenceToVideo":
        return
    ci = wf[cond]["inputs"]
    for i, v in enumerate((videos or [])[:4]):
        lv = _add(wf, "LoadVideo", {"file": v}, f"RMB:ref_video_{i + 1}")
        comp = _add(wf, "GetVideoComponents", {"video": [lv, 0]}, f"RMB:ref_video_frames_{i + 1}")
        ci[f"ref_videos.ref_video_{i}"] = [comp, 0]
    for i, a in enumerate((audios or [])[:4]):
        ci[f"ref_audios.ref_audio_{i}"] = [_add(wf, "LoadAudio", {"audio": a}, f"RMB:ref_audio_{i + 1}"), 0]


MODEL_CONSUMERS = ("BasicGuider", "CFGGuider", "BasicScheduler", "KSampler", "KSamplerAdvanced")


def _patch_model(wf: dict, class_type: str, inputs: dict, ttl: str) -> None:
    """แทรกโหนด patch (รับ model คืน model) ก่อนโหนด sampler/guider ทุกสาย"""
    sources = []
    for n, v in wf.items():
        m = v["inputs"].get("model")
        if v["class_type"] in MODEL_CONSUMERS and isinstance(m, list) and m not in sources:
            sources.append(list(m))
    for src in sources:
        nid = _add(wf, class_type, {"model": list(src), **inputs}, ttl)
        for n, v in wf.items():
            if v["class_type"] in MODEL_CONSUMERS and v["inputs"].get("model") == src:
                v["inputs"]["model"] = [nid, 0]


def _parse_shift(val) -> tuple[float, float | None] | None:
    if val in (None, "", "auto"):
        return None
    parts = [p for p in re.split(r"[/,\s]+", str(val).strip()) if p]
    try:
        nums = [float(p) for p in parts[:2]]
    except ValueError:
        return None
    if not nums or nums[0] <= 0:
        return None
    return nums[0], (nums[1] if len(nums) > 1 and nums[1] > 0 else None)


def apply_render_options(wf: dict, preset: dict, opts: dict | None) -> None:
    """ค่าจากกล่อง "เสียง & พารามิเตอร์เรนเดอร์" และ "ตั้งค่าขั้นสูง" (ช่องที่เว้นว่าง = ใช้ค่าของ preset)"""
    o = opts or {}
    # ความแม่นยำของโมเดลหลัก
    prec = o.get("precision")
    if prec and prec != "auto":
        for n, v in wf.items():
            if re.fullmatch(r"RMB:unet(_\w+)?", title(v)) and "weight_dtype" in v["inputs"]:
                v["inputs"]["weight_dtype"] = prec
    # Shift
    sh = _parse_shift(o.get("shift"))
    if sh:
        shifts = [n for n, v in wf.items() if title(v).startswith("RMB:shift")]
        if shifts:
            for n in shifts:
                wf[n]["inputs"]["shift"] = sh[0]
        elif find(wf, "RMB:audio_vae", False):          # MiniMax H3 (video + audio)
            _patch_model(wf, "MiniMaxH3SigmaShift", {"shift_video": sh[0], "shift_audio": sh[1] or 3.0},
                         "RMB:sigma_shift")
    # ตัวเร่ง Attention (INT8 attention ของ ComfyUI ถ้า GPU รองรับ ไม่งั้นใช้ PyTorch ตามปกติ)
    if o.get("attention") == "on":
        _patch_model(wf, "ModelAttentionBackend", {"attention": "comfy kitchen attention"}, "RMB:attention")
    # ขนาดภาพเรฟ
    cond = find(wf, "RMB:cond", False)
    if cond and "ref_image_size" in wf[cond]["inputs"] and o.get("ref_size") in ("match", "max"):
        wf[cond]["inputs"]["ref_image_size"] = o["ref_size"]
    # Sampler / Scheduler / Steps
    def upd(tag, **kw):
        nid = find(wf, tag, False)
        if nid:
            for k, v in kw.items():
                if v not in (None, "", "auto") and k in wf[nid]["inputs"]:
                    wf[nid]["inputs"][k] = v
    steps = int(o["steps"]) if str(o.get("steps") or "").isdigit() and int(o["steps"]) > 0 else None
    upd("RMB:sampler", sampler_name=o.get("sampler"))
    upd("RMB:scheduler", steps=steps, scheduler=o.get("scheduler"))
    upd("RMB:ksampler", steps=steps, sampler_name=o.get("sampler"), scheduler=o.get("scheduler"))
    hi, lo = find(wf, "RMB:ksampler_high", False), find(wf, "RMB:ksampler_low", False)
    for nid in (hi, lo):
        if nid:
            upd(title(wf[nid]), sampler_name=o.get("sampler"), scheduler=o.get("scheduler"))
    if steps and hi and lo:
        split = max(1, steps // 2)
        wf[hi]["inputs"].update(steps=steps, end_at_step=split)
        wf[lo]["inputs"].update(steps=steps, start_at_step=split)
    # เสียง
    video = find(wf, "RMB:video", False)
    mode = o.get("audio_mode", "generate")
    if video and "audio" in wf[video]["inputs"]:
        if mode == "off":
            del wf[video]["inputs"]["audio"]
        elif mode == "ref" and o.get("soundtrack"):
            wf[video]["inputs"]["audio"] = [_add(wf, "LoadAudio", {"audio": o["soundtrack"]}, "RMB:soundtrack"), 0]
    # CRF ของไฟล์ mp4 (H.264 re-encode)
    save = find(wf, "RMB:save", False)
    crf = o.get("crf")
    if save and wf[save]["class_type"] == "SaveVideo" and crf not in (None, "", "auto"):
        i = wf[save]["inputs"]
        for k in [k for k in i if k.startswith("format.")]:
            del i[k]
        i.update({"format": "mp4", "format.codec": "h264", "format.codec.encoding": "re-encode",
                  "format.codec.encoding.crf": float(crf)})


def _set_fps(wf: dict, frames: dict | None) -> None:
    v = find(wf, "RMB:video", False)
    if v and frames and not isinstance(wf[v]["inputs"].get("fps"), list):
        wf[v]["inputs"]["fps"] = float(frames.get("fps", 24))


def _set_control(wf: dict, control: dict | None) -> None:
    """🎥 V2V (Wan VACE): วิดีโอควบคุมการเคลื่อนไหว + ภาพอ้างอิงหน้าตา/สไตล์ (ไม่บังคับ)

    control = {"video": "v2v/x_16fps.mp4", "type": "canny" | "raw", "strength": 1.0, "reference": "a.png"}
    canny = ใช้เส้นขอบของวิดีโอ (คงท่าทาง/องค์ประกอบ เปลี่ยนหน้าตาได้มาก) · raw = ใช้ภาพจริงทั้งเฟรม (ผลใกล้ต้นฉบับ)
    """
    lat = find(wf, "RMB:latent", False)
    if not lat or wf[lat]["class_type"] != "WanVaceToVideo":
        return
    c = control or {}
    li = wf[lat]["inputs"]
    vin = find(wf, "RMB:control_video_in", False)
    if c.get("video") and vin:
        wf[vin]["inputs"]["file"] = c["video"]
        if c.get("type") == "raw":
            li["control_video"] = [find(wf, "RMB:control_frames"), 0]
        else:
            cn = find(wf, "RMB:control_canny", False)
            if cn:
                for k in ("low_threshold", "high_threshold"):
                    if c.get(k) is not None:
                        wf[cn]["inputs"][k] = float(c[k])
    else:
        li.pop("control_video", None)          # ไม่มีวิดีโอควบคุม = VACE สร้างจากข้อความ (+ ภาพอ้างอิง)
    if c.get("strength") is not None:
        li["strength"] = max(0.0, min(2.0, float(c["strength"])))
    if c.get("reference"):
        li["reference_image"] = [_add(wf, "LoadImage", {"image": c["reference"]}, "RMB:vace_reference"), 0]


# ---------------------------------------------------------------- builders
def resolve_variant(preset: dict, first_frame: str | None) -> tuple[dict, str | None]:
    """Wan: ช็อตที่มีเฟรมแรกให้สลับไป workflow I2V อัตโนมัติ คืน (preset ที่ใช้จริง, ชื่อ workflow)"""
    if first_frame and preset.get("chain") == "variant" and preset.get("variant_i2v"):
        merged = copy.deepcopy(preset)
        v = preset["variant_i2v"]
        merged["workflow"] = v["workflow"]
        merged["models"] = {**preset.get("models", {}), **v.get("models", {})}
        if "turbo_lora" in v:
            merged["turbo_lora"] = v["turbo_lora"]
        merged["chain"] = "slot"
        return merged, v["workflow"]
    return preset, preset.get("workflow")


def build_video_shot(wf: dict, preset: dict, *, mode: str, prompt: str, width: int, height: int,
                     seconds: float, seed: int, characters: list[dict], loras: list[dict],
                     use_turbo: bool, first_frame: str | None, last_frame: str | None,
                     filename_prefix: str, opts: dict | None = None, ref_videos: list[str] | None = None,
                     ref_audios: list[str] | None = None, guide_audio: str | None = None,
                     control: dict | None = None) -> dict:
    """1 ช็อตวิดีโอ (ใช้ได้กับทุก preset ที่ mode เป็น ref2va / fl2va / v2v)

    characters  = [{"name": "tine00", "image": "tine00.png", "lora": "", "strength": 1.0}, ...]
    first_frame = ชื่อไฟล์ภาพที่ LoadImage อ่านได้ (เช่น "abc.png [temp]") ใช้ทำ "เชื่อมภาพต่อเนื่อง"
    guide_audio = ไฟล์เสียง (เช่น vocal stem) ที่ "คัดลอกทั้งเส้น" ลงแทร็กเสียงของช็อตตั้งแต่เฟรม 0 ด้วย MiniMaxH3AddGuide
                  (AutoFlow โหมด fully_copy ของช็อต VOCAL/DIALOGUE ให้ปากขยับตรงเสียงจริง) ใช้ได้เฉพาะ preset chain = guide
    """
    wf = copy.deepcopy(wf)
    refs = bool(preset.get("refs"))
    apply_models(wf, preset.get("models", {}))
    char_loras = [{"file": c["lora"], "strength": c.get("strength", 1.0), "title": "RMB:char_lora"}
                  for c in characters if c.get("lora")]
    apply_loras(wf, preset.get("turbo_lora", []) if use_turbo else [], char_loras + loras)
    apply_sampling(wf, sampling_for(preset, use_turbo), seed)
    _set_prompt(wf, resolve_mentions(prompt, characters) if refs else strip_mentions(prompt))
    _set_size(wf, width, height, frames_for(seconds, preset.get("frames")))
    _set_fps(wf, preset.get("frames"))
    if refs:
        _set_refs(wf, characters)
        _set_ref_media(wf, ref_videos or [], ref_audios or [])
    _set_control(wf, control)
    apply_render_options(wf, preset, opts)

    chain = preset.get("chain", "none")
    cond = find(wf, "RMB:cond", False)
    if first_frame:
        if chain == "guide" and cond:
            img = _add(wf, "LoadImage", {"image": first_frame}, "RMB:first_frame")
            g = _add(wf, "MiniMaxH3AddGuide", {"positive": [cond, 0], "vae": [find(wf, "RMB:vae"), 0],
                                               "latent": [cond, 1], "image": [img, 0], "frame_idx": 0},
                     "RMB:chain_guide")
            wf[find(wf, "RMB:guider")]["inputs"]["conditioning"] = [g, 0]
        elif chain == "input" and cond:
            wf[cond]["inputs"][preset.get("first_frame_input", "first_frame")] = [
                _add(wf, "LoadImage", {"image": first_frame}, "RMB:first_frame"), 0]
        elif chain == "slot":
            wf[find(wf, "RMB:first_frame")]["inputs"]["image"] = first_frame
    if guide_audio and chain == "guide" and cond and find(wf, "RMB:audio_vae", False):
        add_audio_guide(wf, guide_audio)
    if last_frame and chain == "input" and cond and preset.get("last_frame_input"):
        wf[cond]["inputs"][preset["last_frame_input"]] = [
            _add(wf, "LoadImage", {"image": last_frame}, "RMB:last_frame_in"), 0]

    wf[find(wf, "RMB:save")]["inputs"]["filename_prefix"] = filename_prefix
    return prune_unused(wf)


def add_audio_guide(wf: dict, audio_file: str, frame_idx: int = 0) -> str:
    """ต่อ MiniMaxH3AddGuide (audio) ท้ายสาย conditioning ของ guider: แทร็กเสียงของช็อตถูกยึดด้วยไฟล์นี้ตั้งแต่ frame_idx"""
    cond, guider = find(wf, "RMB:cond"), find(wf, "RMB:guider")
    positive = wf[guider]["inputs"]["conditioning"]
    aud = _add(wf, "LoadAudio", {"audio": audio_file}, "RMB:guide_audio_file")
    g = _add(wf, "MiniMaxH3AddGuide", {"positive": list(positive), "audio_vae": [find(wf, "RMB:audio_vae"), 0],
                                       "latent": [cond, 1], "audio": [aud, 0], "frame_idx": int(frame_idx)},
             "RMB:guide_audio")
    wf[guider]["inputs"]["conditioning"] = [g, 0]
    return g


def resolve_smart(upscalers: dict, key: str, label: str | None = None, hero: bool = False) -> str:
    """สูตร Smart: เลือกตัวอัพสเกลตามชนิดช็อต (by_label) ถ้าไม่รู้ชนิด (โหมด Manual) ใช้ default
    hero=True (ช็อตเด่นที่ storyboard ติด upscale_hero) ใช้สูตร smart.hero เช่น SeedVR2 → FlashVSR 2K"""
    up = (upscalers or {}).get(key) or {}
    sm = up.get("smart")
    if not sm:
        return key
    if hero and sm.get("hero") in (upscalers or {}) and sm.get("hero") != key:
        return sm["hero"]
    pick = (sm.get("by_label") or {}).get(label or "", sm.get("default"))
    return pick if pick in upscalers and pick != key else sm.get("default", "flashvsr")


def chunk_4n1(n) -> int | None:
    """ขนาดก้อนเวลาของ SeedVR2 ต้องเป็น 4n+1 (1, 5, 9, ...) ปัดขึ้นให้ถูกกติกา"""
    if n in (None, "", "auto"):
        return None
    n = max(1, int(n))
    return n + (1 - n % 4) % 4


def build_image(wf: dict, preset: dict, *, prompt: str, width: int, height: int, seed: int,
                characters: list[dict], loras: list[dict], filename_prefix: str, opts: dict | None = None) -> dict:
    wf = copy.deepcopy(wf)
    refs = bool(preset.get("refs"))
    apply_models(wf, preset.get("models", {}))
    char_loras = [{"file": c["lora"], "strength": c.get("strength", 1.0), "title": "RMB:char_lora"}
                  for c in characters if c.get("lora")]
    apply_loras(wf, [], char_loras + loras)
    apply_sampling(wf, sampling_for(preset, False), seed)
    _set_prompt(wf, resolve_mentions(prompt, characters) if refs else strip_mentions(prompt))
    _set_size(wf, width, height, None)
    if refs:
        _set_refs(wf, characters)
    apply_render_options(wf, preset, opts)
    wf[find(wf, "RMB:save")]["inputs"]["filename_prefix"] = filename_prefix
    return prune_unused(wf)


def build_upscale(wf: dict, upscaler: dict, *, video_file: str, seed: int, filename_prefix: str) -> dict:
    """video_file เช่น "RMB_x_s01_00001_.mp4 [output]" (ไฟล์ที่เพิ่งเรนเดอร์เสร็จในโฟลเดอร์ outputs)

    scale = ขนาดผลลัพธ์เทียบกับวิดีโอที่ส่งเข้า (ultrasharp ขยาย ×4 ในตัวโมเดล, flashvsr ×2 จึงย่อ/ขยายก่อนให้ได้ scale ตามที่ตั้ง,
    relayvsr ได้ ×2 ตายตัวตามไฟล์โมเดล)
    """
    wf = copy.deepcopy(wf)
    branch = upscaler["branch"]
    for nid in list(wf):
        t = title(wf[nid])
        if "/" in t and not t.startswith(branch + "/"):
            del wf[nid]
    if not find(wf, "RMB:save", False):
        raise KeyError(f"workflow อัพสเกลไม่มีทางเลือก {branch} (อัปเดตไฟล์ workflow บน Drive ด้วยปุ่ม Sync หรือลบไฟล์เดิมทิ้ง)")
    img_in = find(wf, "RMB:image_in", False)
    if img_in:                                   # upscale_image.json: ภาพนิ่ง (.png/.jpg/.webp)
        wf[img_in]["inputs"]["image"] = video_file
    else:
        wf[find(wf, "RMB:video_in")]["inputs"]["file"] = video_file
    apply_models(wf, upscaler.get("models", {}))
    scale = float(upscaler.get("scale", 2.0))
    native = {"ultrasharp": 4.0, "flashvsr": 2.0}.get(branch, 1.0)
    sc = find(wf, "RMB:scale", False)
    if sc:
        wf[sc]["inputs"]["resize_type.multiplier"] = round(scale / native, 4)
    fv = find(wf, "RMB:flashvsr", False)
    if fv:
        wf[fv]["inputs"]["seed"] = max(1, int(seed))
        for k in ("preset", "unload_model"):
            if k in upscaler:
                wf[fv]["inputs"][k] = upscaler[k]
    adv = upscaler.get("advanced")
    if fv and adv:
        # FlashVSR 1.1 แบบ Advanced: เปิด sageattention + tiling (โมเดล/VAE) ให้พอดี L4 24GB
        i = wf[fv]["inputs"]
        wf[fv]["class_type"] = upscaler.get("advanced_node", "AILab_FlashVSR_Advanced")
        wf[fv]["inputs"] = {"frames": i["frames"], "scale": int(i.get("scale", 2)), "seed": i.get("seed", 1),
                            "unload_model": bool(upscaler.get("unload_model", True)), **adv}
        if "audio" in i:
            wf[fv]["inputs"]["audio"] = i["audio"]
    ch = find(wf, "chunk", False)
    if ch and wf[ch]["class_type"] == "SeedVR2TemporalChunk":
        ov = upscaler.get("temporal_overlap")
        if ov is not None:
            wf[ch]["inputs"]["temporal_overlap"] = max(0, int(ov))
        fpc = chunk_4n1(upscaler.get("frames_per_chunk"))
        for k in [k for k in wf[ch]["inputs"] if k.startswith("chunking_mode")]:
            del wf[ch]["inputs"][k]
        wf[ch]["inputs"].update({"chunking_mode": "manual", "chunking_mode.frames_per_chunk": fpc} if fpc
                                else {"chunking_mode": "auto"})
    post = find(wf, "post", False)
    if post and "color_correction_method" in wf[post]["inputs"]:
        wf[post]["inputs"]["color_correction_method"] = upscaler.get("color_correction_method", "lab")
    sd = find(wf, "RMB:seed", False)
    if sd:
        wf[sd]["inputs"]["seed"] = int(seed)
    save = find(wf, "RMB:save")
    wf[save]["inputs"]["filename_prefix"] = filename_prefix
    crf = upscaler.get("crf")
    if crf not in (None, "", "auto") and wf[save]["class_type"] == "SaveVideo":
        i = wf[save]["inputs"]
        for k in [k for k in i if k.startswith("format.")]:
            del i[k]
        i.update({"format": "mp4", "format.codec": "h264", "format.codec.encoding": "re-encode",
                  "format.codec.encoding.crf": float(crf)})
    return prune_unused(wf)
