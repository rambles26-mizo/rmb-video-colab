"""สร้าง ComfyUI API prompt จากไฟล์ใน workflows/ + ค่าที่ผู้ใช้ตั้งในหน้า Studio

workflow แต่ละไฟล์เป็น ComfyUI "API format" ธรรมดา (ลากไปวางในหน้า ComfyUI ได้)
โหนดที่ Studio ต้องแก้ค่าจะมี `_meta.title` ขึ้นต้นด้วย `RMB:` เช่น `RMB:unet`, `RMB:cond`
ใน upscale_video.json โหนดของแต่ละทางเลือกมี prefix `seedvr2/` หรือ `ultrasharp/`

ถ้าจะเพิ่ม workflow ของโมเดลใหม่: ตั้งชื่อ title ของโหนดให้ตรงตามนี้ แล้วเพิ่ม preset ใน
config/models_registry.yaml (ไม่ต้องแก้หน้าเว็บ)
"""
from __future__ import annotations

import copy
import json
import math
import os
import re

FPS = 24


# ---------------------------------------------------------------- helpers
def load_workflow(path: str) -> dict:
    with open(path, encoding="utf-8") as fh:
        wf = json.load(fh)
    return {k: v for k, v in wf.items() if isinstance(v, dict) and "class_type" in v}


def find(wf: dict, tag: str, required: bool = True) -> str | None:
    for nid, node in wf.items():
        title = node.get("_meta", {}).get("title", "")
        if title == tag or title.endswith("/" + tag):
            return nid
    if required:
        raise KeyError(f"workflow ไม่มีโหนดที่ title = {tag}")
    return None


def _next_id(wf: dict) -> str:
    return str(max(int(k) for k in wf if k.isdigit()) + 1)


def _add(wf: dict, class_type: str, inputs: dict, title: str) -> str:
    nid = _next_id(wf)
    wf[nid] = {"class_type": class_type, "inputs": inputs, "_meta": {"title": title}}
    return nid


def _rewire(wf: dict, old: list, new: list, skip: set[str] = frozenset()) -> None:
    for nid, node in wf.items():
        if nid in skip:
            continue
        for k, v in node["inputs"].items():
            if isinstance(v, list) and len(v) == 2 and v[0] == old[0] and v[1] == old[1]:
                node["inputs"][k] = list(new)


def _remove(wf: dict, nid: str) -> None:
    wf.pop(nid, None)


def prune_unused(wf: dict) -> dict:
    """ลบโหนดที่ไม่ได้ต่อไปยังโหนด output (Save*/Preview*) ออก"""
    outputs = [n for n, v in wf.items() if v["class_type"].startswith(("Save", "Preview"))]
    keep, stack = set(), list(outputs)
    while stack:
        n = stack.pop()
        if n in keep or n not in wf:
            continue
        keep.add(n)
        for v in wf[n]["inputs"].values():
            if isinstance(v, list) and len(v) == 2 and isinstance(v[0], str):
                stack.append(v[0])
    return {k: v for k, v in wf.items() if k in keep}


def frames_for_seconds(seconds: float) -> int:
    """MiniMax H3 ใช้จำนวนเฟรมแบบ 17k+5 ที่ 24 fps (สูตรเดียวกับ template ทางการ)"""
    n = max(5, round(seconds * FPS))
    return n + (5 - n % 17) % 17


# ---------------------------------------------------------------- prompt text
MENTION = re.compile(r"@([\w\-ก-๙]+)")


def resolve_mentions(prompt: str, characters: list[dict]) -> str:
    """แทน @ชื่อตัวละคร ใน prompt ด้วย <Picture n> ตามลำดับภาพอ้างอิงที่ส่งเข้า H3"""
    index = {c["name"].lower(): i + 1 for i, c in enumerate(characters)}

    def sub(m):
        i = index.get(m.group(1).lower())
        return f"<Picture {i}>" if i else m.group(0)

    return MENTION.sub(sub, prompt)


# ---------------------------------------------------------------- common patches
def _apply_models(wf: dict, models: dict) -> None:
    if "unet" in models:
        wf[find(wf, "RMB:unet")]["inputs"]["unet_name"] = models["unet"]
    if "clip" in models and find(wf, "RMB:clip", False):
        wf[find(wf, "RMB:clip")]["inputs"]["clip_name"] = models["clip"]
    if "vae" in models:
        wf[find(wf, "RMB:vae")]["inputs"]["vae_name"] = models["vae"]
    if "audio_vae" in models and find(wf, "RMB:audio_vae", False):
        wf[find(wf, "RMB:audio_vae")]["inputs"]["vae_name"] = models["audio_vae"]
    if "upscale_model" in models:
        wf[find(wf, "RMB:upscale_model")]["inputs"]["model_name"] = models["upscale_model"]


def _apply_loras(wf: dict, preset: dict, use_turbo: bool, loras: list[dict]) -> None:
    """LoRA Stacker: turbo LoRA ของ preset (ถ้าเปิด) + LoRA ที่ผู้ใช้เพิ่ม ต่อกันเป็นสาย"""
    unet = find(wf, "RMB:unet")
    turbo = find(wf, "RMB:turbo_lora", False)
    if turbo:
        _rewire(wf, [turbo, 0], [unet, 0])
        _remove(wf, turbo)
    chain = []
    if use_turbo and preset.get("turbo_lora"):
        chain.append({"file": preset["turbo_lora"]["file"], "strength": preset["turbo_lora"].get("strength", 1.0),
                      "title": "RMB:turbo_lora"})
    for lo in loras:
        if lo.get("file") and float(lo.get("strength", 1.0)) != 0:
            chain.append({"file": lo["file"], "strength": float(lo.get("strength", 1.0)),
                          "title": lo.get("title", "RMB:lora")})
    src, added = [unet, 0], set()
    for lo in chain:
        nid = _add(wf, "LoraLoaderModelOnly",
                   {"model": list(src), "lora_name": lo["file"], "strength_model": lo["strength"]}, lo["title"])
        added.add(nid)
        src = [nid, 0]
    # ทุกโหนดที่เคยรับโมเดลจาก UNET (scheduler / guider / ksampler) ให้รับจากปลายสาย LoRA แทน
    _rewire(wf, [unet, 0], src, skip=added)


def _apply_sampling(wf: dict, preset: dict, use_turbo: bool, seed: int) -> None:
    steps = preset.get("steps", 20) if (use_turbo or not preset.get("turbo_lora")) else preset.get("steps_no_turbo", 20)
    sch = find(wf, "RMB:scheduler", False)
    if sch:
        wf[sch]["inputs"]["steps"] = int(steps)
        wf[sch]["inputs"]["scheduler"] = preset.get("scheduler", "simple")
    smp = find(wf, "RMB:sampler", False)
    if smp:
        wf[smp]["inputs"]["sampler_name"] = preset.get("sampler", "res_multistep")
    sd = find(wf, "RMB:seed", False)
    if sd:
        wf[sd]["inputs"]["noise_seed"] = int(seed)
    ks = find(wf, "RMB:ksampler", False)
    if ks:
        wf[ks]["inputs"].update(seed=int(seed), steps=int(steps), cfg=float(preset.get("cfg", 1.0)),
                                sampler_name=preset.get("sampler", "euler"), scheduler=preset.get("scheduler", "simple"))


def _load_image(wf: dict, image: str, title: str) -> str:
    return _add(wf, "LoadImage", {"image": image}, title)


# ---------------------------------------------------------------- builders
def build_video_shot(wf: dict, preset: dict, *, mode: str, prompt: str, width: int, height: int,
                     seconds: float, seed: int, characters: list[dict], loras: list[dict],
                     use_turbo: bool, first_frame: str | None, last_frame: str | None,
                     filename_prefix: str) -> dict:
    """1 ช็อตของ Ref2VA หรือ FL2VA/T2V

    characters  = [{"name": "tine00", "image": "tine00.png", "lora": "", "strength": 1.0}, ...]
    first_frame = ชื่อไฟล์ภาพที่ LoadImage อ่านได้ (เช่น "abc.png [temp]") ใช้ทำ "เชื่อมภาพต่อเนื่อง"
    """
    wf = copy.deepcopy(wf)
    _apply_models(wf, preset.get("models", {}))
    char_loras = [{"file": c["lora"], "strength": c.get("strength", 1.0), "title": "RMB:char_lora"}
                  for c in characters if c.get("lora")]
    _apply_loras(wf, preset, use_turbo, char_loras + loras)
    _apply_sampling(wf, preset, use_turbo, seed)

    cond = find(wf, "RMB:cond")
    ci = wf[cond]["inputs"]
    ci.update(prompt=resolve_mentions(prompt, characters) if mode == "ref2va" else prompt,
              width=int(width), height=int(height), length=frames_for_seconds(seconds))

    if mode == "ref2va":
        # ลบภาพตัวอย่างในไฟล์ แล้วใส่ภาพ Character Sheet ตามลำดับ (<Picture 1>, <Picture 2>, ...)
        for k in [k for k in ci if k.startswith("ref_images.")]:
            ref = ci.pop(k)
            _remove(wf, ref[0])
        for i, c in enumerate(characters[:9]):
            ci[f"ref_images.ref_image_{i}"] = [_load_image(wf, c["image"], f"RMB:ref_{c['name']}"), 0]
        if first_frame:
            # ล็อกเฟรมแรกของช็อตนี้ให้เป็นเฟรมสุดท้ายของช็อตก่อน
            img = _load_image(wf, first_frame, "RMB:first_frame")
            g = _add(wf, "MiniMaxH3AddGuide", {"positive": [cond, 0], "vae": [find(wf, "RMB:vae"), 0],
                                               "latent": [cond, 1], "image": [img, 0], "frame_idx": 0},
                     "RMB:chain_guide")
            wf[find(wf, "RMB:guider")]["inputs"]["conditioning"] = [g, 0]
    else:  # fl2va / t2v
        if first_frame:
            ci["first_frame"] = [_load_image(wf, first_frame, "RMB:first_frame"), 0]
        if last_frame:
            ci["last_frame"] = [_load_image(wf, last_frame, "RMB:last_frame_in"), 0]

    wf[find(wf, "RMB:save")]["inputs"]["filename_prefix"] = filename_prefix
    return prune_unused(wf)


def build_image(wf: dict, preset: dict, *, prompt: str, width: int, height: int, seed: int,
                characters: list[dict], loras: list[dict], filename_prefix: str) -> dict:
    wf = copy.deepcopy(wf)
    _apply_models(wf, preset.get("models", {}))
    char_loras = [{"file": c["lora"], "strength": c.get("strength", 1.0), "title": "RMB:char_lora"}
                  for c in characters if c.get("lora")]
    _apply_loras(wf, preset, False, char_loras + loras)
    _apply_sampling(wf, preset, False, seed)
    cond = find(wf, "RMB:cond")
    ci = wf[cond]["inputs"]
    for k in [k for k in ci if k.startswith("images.")]:
        ref = ci.pop(k)
        _remove(wf, ref[0])
    for i, c in enumerate(characters[:9]):
        ci[f"images.image_{i}"] = [_load_image(wf, c["image"], f"RMB:ref_{c['name']}"), 0]
    ci.update(prompt=resolve_mentions(prompt, characters), width=int(width), height=int(height))
    wf[find(wf, "RMB:save")]["inputs"]["filename_prefix"] = filename_prefix
    return prune_unused(wf)


def build_upscale(wf: dict, upscaler: dict, *, video_file: str, seed: int, filename_prefix: str) -> dict:
    """video_file เช่น "RMB_x_s01_00001_.mp4 [output]" (ไฟล์ที่เพิ่งเรนเดอร์เสร็จในโฟลเดอร์ outputs)"""
    wf = copy.deepcopy(wf)
    branch = upscaler["branch"]
    for nid in list(wf):
        title = wf[nid]["_meta"]["title"]
        if "/" in title and not title.startswith(branch + "/"):
            _remove(wf, nid)
    wf[find(wf, "RMB:video_in")]["inputs"]["file"] = video_file
    _apply_models(wf, upscaler.get("models", {}))
    sc = find(wf, "RMB:scale")
    if branch == "ultrasharp":
        wf[sc]["inputs"]["resize_type.multiplier"] = float(upscaler.get("scale", 2.0)) / 4.0
    else:
        wf[sc]["inputs"]["resize_type.multiplier"] = float(upscaler.get("scale", 2.0))
    sd = find(wf, "RMB:seed", False)
    if sd:
        wf[sd]["inputs"]["seed"] = int(seed)
    wf[find(wf, "RMB:save")]["inputs"]["filename_prefix"] = filename_prefix
    return prune_unused(wf)


def strip_meta(wf: dict) -> dict:
    """ComfyUI รับ _meta ได้อยู่แล้ว แต่คืนสำเนาที่สะอาดไว้ debug"""
    return {k: {"class_type": v["class_type"], "inputs": v["inputs"]} for k, v in wf.items()}
