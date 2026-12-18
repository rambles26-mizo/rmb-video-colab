"""v2.34 🎭 Face Swap (ComfyUI-ReActor): workflow, ติดตั้งเฉพาะที่ขาด, remux เสียง, งานในคิวกับ ComfyUI จำลอง

    python tests/test_faceswap.py
"""
from __future__ import annotations

import asyncio
import json
import os
import shutil
import subprocess
import sys
import tempfile
import types

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "studio"))
sys.path.insert(0, os.path.join(ROOT, "tests"))

import aiohttp  # noqa: E402
import yaml  # noqa: E402
from aiohttp import web  # noqa: E402

import faceswap as fs  # noqa: E402
import jobs  # noqa: E402

checks = 0


def ok(cond, msg):
    global checks
    if not cond:
        raise SystemExit("FAIL: " + msg)
    checks += 1
    print("✓ " + msg)


def ff(*args):
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", *args], check=True)


# ---------------------------------------------------------------- ฟังก์ชันล้วน
n = fs.normalize({"face": " a.png ", "video": "v.mp4", "restore": "GFPGAN", "visibility": 5, "codeformer_weight": -1,
                  "detector": "bogus", "gender": "male", "faces_index": "", "keep_audio": False})
ok(n["face"] == "a.png" and n["restore"] == "gfpgan" and n["visibility"] == 1.0 and n["codeformer_weight"] == 0.0,
   "normalize: ตัดช่องว่าง · restore ตัวพิมพ์ใหญ่ได้ · ค่าเกินช่วงถูกบีบ")
ok(n["detector"] == "retinaface_resnet50" and n["gender"] == "male" and n["faces_index"] == "0" and n["keep_audio"] is False,
   "normalize: ตัวหาหน้าผิด = retinaface_resnet50 · ลำดับหน้าว่าง = 0 · ปิดเสียงได้")
ok(fs.normalize({"restore": "xx"})["restore"] == "codeformer" and fs.normalize({})["keep_audio"] is True, "normalize: ค่าตั้งต้น CodeFormer + เก็บเสียง")

p = fs.build_prompt("face.png", "clip.mp4", fs.normalize({"restore": "codeformer"}))
cls = {k: v["class_type"] for k, v in p.items()}
ok(list(cls.values()) == ["LoadImage", "LoadVideo", "GetVideoComponents", "ReActorFaceSwap", "CreateVideo", "SaveVideo"],
   "workflow: LoadImage + LoadVideo → GetVideoComponents → ReActorFaceSwap → CreateVideo → SaveVideo")
r = p["4"]["inputs"]
ok(r["swap_model"] == "inswapper_128.onnx" and r["face_restore_model"] == "codeformer-v0.1.0.pth" and r["input_image"] == ["3", 0]
   and r["source_image"] == ["1", 0] and r["enabled"] is True, "ReActor: inswapper_128 + CodeFormer · ภาพหน้า = source · เฟรมวิดีโอ = input")
need = {"enabled", "input_image", "swap_model", "facedetection", "face_restore_model", "face_restore_visibility", "codeformer_weight",
        "detect_gender_input", "detect_gender_source", "input_faces_index", "source_faces_index", "console_log_level"}
ok(need <= set(r), "ReActor: ใส่ input ที่โหนดบังคับครบ 12 ช่อง")
ok(p["5"]["inputs"]["audio"] == ["3", 1] and p["5"]["inputs"]["fps"] == ["3", 2], "CreateVideo: เสียงเดิม + fps เดิมจากวิดีโอต้นแบบ")
p2 = fs.build_prompt("f.png", "c.mp4", fs.normalize({"restore": "none", "keep_audio": False}))
ok(p2["4"]["inputs"]["face_restore_model"] == "none" and "audio" not in p2["5"]["inputs"], "ไม่ซ่อมหน้า = none · ปิดเสียง = ไม่ต่อ audio")
ok(fs.build_prompt("f", "c", {"restore": "gfpgan"})["4"]["inputs"]["face_restore_model"] == "GFPGANv1.4.pth", "GFPGAN v1.4")
ok([m["file"] for m in fs.models_needed("none")] == ["inswapper_128.onnx"]
   and [m["file"] for m in fs.models_needed("gfpgan")] == ["inswapper_128.onnx", "GFPGANv1.4.pth"], "โมเดลที่ต้องใช้ตามตัวซ่อมหน้า")
ok("non-commercial" in fs.LICENSE_NOTE, "หมายเหตุลิขสิทธิ์ inswapper non-commercial")

reg = yaml.safe_load(open(os.path.join(ROOT, "config", "models_registry.yaml"), encoding="utf-8"))
b = reg["bundles"]["faceswap_reactor"]
files = [reg["files"][k] for k in b["files"]]
ok(b["custom_node"] == fs.NODE_REPO and b["category"] in reg["categories"]
   and {f["file"] for f in files} == {"inswapper_128.onnx", "codeformer-v0.1.0.pth", "GFPGANv1.4.pth"}
   and all(f["url"] == m["url"] for f in files for m in [fs.SWAP_MODEL, *[x for x in fs.RESTORERS.values() if x]] if m["file"] == f["file"]),
   "registry: ชุด faceswap_reactor (3 ไฟล์ + custom node) ลิงก์ตรงกับ faceswap.py")
nb = "".join("".join(c["source"]) for c in json.load(open(os.path.join(ROOT, "rmb_video_studio.ipynb")))["cells"])
ok("faceswap_reactor=faceswap_reactor" in nb and 'for sub in ("insightface", "facerestore_models")' in nb,
   "notebook: ติ๊กโหลดชุด Face Swap ในขั้นที่ 3 + ลิงก์ models/insightface จาก Drive ในขั้นที่ 4")

# ---------------------------------------------------------------- ติดตั้งเฉพาะที่ขาด
tmp = tempfile.mkdtemp(prefix="rmb_fs_")
try:
    ctx = types.SimpleNamespace(models_dir=os.path.join(tmp, "drive", "models"), local_models_dir=os.path.join(tmp, "ComfyUI", "models"))
    ok(fs.model_state(ctx, fs.SWAP_MODEL) == "missing", "สถานะ: ยังไม่มีไฟล์ = missing")
    fetched = []

    def fake_fetch(url, dest, log):
        fetched.append(url)
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        open(dest, "wb").write(b"x" * 2048)
    got = fs.ensure_models(ctx, "codeformer", log=lambda m: None, fetch=fake_fetch)
    ok(got == ["inswapper_128.onnx", "codeformer-v0.1.0.pth"] and len(fetched) == 2
       and os.path.isfile(os.path.join(ctx.models_dir, "insightface", "inswapper_128.onnx")), "ไม่มีทั้งคู่ → โหลดลง Drive 2 ไฟล์")
    ok(fs.model_state(ctx, fs.SWAP_MODEL) == "local" and os.path.islink(os.path.join(ctx.local_models_dir, "insightface", "inswapper_128.onnx")),
       "โหลดแล้วลิงก์เข้า ComfyUI/models/insightface")
    ok(fs.ensure_models(ctx, "codeformer", log=lambda m: None, fetch=fake_fetch) == [] and len(fetched) == 2, "รอบสอง: มีครบ → ไม่โหลดซ้ำ")
    os.makedirs(os.path.join(ctx.models_dir, "facerestore_models"), exist_ok=True)
    open(os.path.join(ctx.models_dir, "facerestore_models", "GFPGANv1.4.pth"), "wb").write(b"y" * 2048)
    ok(fs.model_state(ctx, fs.RESTORERS["gfpgan"]) == "drive", "มีบน Drive แต่ยังไม่ลิงก์ = drive")
    ok(fs.ensure_models(ctx, "gfpgan", log=lambda m: None, fetch=fake_fetch) == [] and len(fetched) == 2
       and fs.model_state(ctx, fs.RESTORERS["gfpgan"]) == "local", "มีบน Drive → ลิงก์อย่างเดียว ไม่โหลด")
    st = fs.status(ctx, True)
    ok(st["models"] == {"inswapper": "local", "codeformer": "local", "gfpgan": "local"} and st["node"] is True and st["node_dir"] is False,
       "status: โมเดล 3 ตัว + โหนด")

    calls = []

    def fake_run(cmd, **kw):
        calls.append(cmd)
        if cmd[:2] == ["git", "clone"]:
            os.makedirs(cmd[-1], exist_ok=True)
            open(os.path.join(cmd[-1], "install.py"), "w").write("")
        return types.SimpleNamespace(returncode=0)
    ok(fs.ensure_node(ctx, log=lambda m: None, run=fake_run) is True and calls[0][:2] == ["git", "clone"] and calls[0][-1].endswith("custom_nodes/ComfyUI-ReActor")
       and calls[1][-1] == "install.py", "ไม่มีโหนด → git clone + install.py")
    ok(fs.ensure_node(ctx, log=lambda m: None, run=fake_run) is False and len(calls) == 2, "มีโฟลเดอร์โหนดแล้ว → ไม่ติดตั้งซ้ำ")

    # ---------------------------------------------------------------- remux เสียง
    src, vid = os.path.join(tmp, "src.mp4"), os.path.join(tmp, "out.mp4")
    ff("-f", "lavfi", "-i", "testsrc=size=160x96:rate=24", "-f", "lavfi", "-i", "sine=frequency=440", "-t", "1.5", "-pix_fmt", "yuv420p",
       "-c:a", "aac", "-shortest", src)
    ff("-f", "lavfi", "-i", "testsrc=size=160x96:rate=24", "-t", "1.5", "-pix_fmt", "yuv420p", vid)
    ok(fs.media_info(src)["audio"] and not fs.media_info(vid)["audio"] and abs(fs.media_info(src)["seconds"] - 1.5) < 0.2, "media_info: ความยาว + มีเสียงไหม")
    ok(fs.remux_audio(vid, src) and fs.media_info(vid)["audio"], "remux: ใส่เสียงต้นฉบับเข้าไฟล์ผลได้")
    ok(fs.media_info(os.path.join(tmp, "nope.mp4")) == {"seconds": None, "audio": False}, "media_info: ไม่มีไฟล์ = ไม่รู้")
finally:
    shutil.rmtree(tmp, ignore_errors=True)


# ---------------------------------------------------------------- งานจริงในคิว (server + ComfyUI จำลอง)
async def e2e():
    import test_server as ts
    import server
    tmp = tempfile.mkdtemp(prefix="rmb_fs_e2e_")
    try:
        work = os.path.join(tmp, "RMB_Video_Source")
        out, refs = os.path.join(work, "outputs"), os.path.join(work, "refmods")
        for d in (out, refs, os.path.join(work, "models", "insightface"), os.path.join(work, "models", "facerestore_models")):
            os.makedirs(d, exist_ok=True)
        open(os.path.join(refs, "face.png"), "wb").write(ts.PNG)
        ff("-f", "lavfi", "-i", "testsrc=size=320x180:rate=24", "-f", "lavfi", "-i", "sine=frequency=330", "-t", "2", "-pix_fmt", "yuv420p",
           "-c:a", "aac", "-shortest", os.path.join(refs, "dance.mp4"))
        ff("-f", "lavfi", "-i", "testsrc=size=64x64:rate=24", "-t", str(fs.MAX_SECONDS + 3), "-pix_fmt", "yuv420p", "-preset", "ultrafast",
           os.path.join(refs, "long.mp4"))
        for sub, name in (("insightface", "inswapper_128.onnx"), ("facerestore_models", "codeformer-v0.1.0.pth")):
            open(os.path.join(work, "models", sub, name), "wb").write(b"m" * 4096)
        sample = os.path.join(tmp, "sample.mp4")
        ff("-f", "lavfi", "-i", "testsrc=size=160x96:rate=24", "-t", "1", "-pix_fmt", "yuv420p", sample)
        os.environ["RMB_AUTOFLOW_ROOT"] = os.path.join(tmp, "RMB_AutoFlow")
        os.environ["RMB_MUSIC_MIGRATE"] = "0"
        fake = ts.FakeComfy(out, sample)
        cport, sport = ts.free_port(), ts.free_port()
        crun = web.AppRunner(fake.app())
        await crun.setup()
        await web.TCPSite(crun, "127.0.0.1", cport).start()
        args = types.SimpleNamespace(work_dir=work, repo_dir=ROOT, comfy_url=f"http://127.0.0.1:{cport}", input_dir=refs, output_dir=out,
                                     local_models_dir=os.path.join(tmp, "ComfyUI", "models"), comfy_log=os.path.join(tmp, "comfy.log"),
                                     host="127.0.0.1", port=sport)
        open(args.comfy_log, "w").write("")
        srun = web.AppRunner(server.make_app(args))
        await srun.setup()
        await web.TCPSite(srun, "127.0.0.1", sport).start()
        base = f"http://127.0.0.1:{sport}"
        try:
            async with aiohttp.ClientSession() as s:
                async def get(path):
                    async with s.get(base + path) as r:
                        return r.status, await r.json()

                async def post(path, body):
                    async with s.post(base + path, json=body) as r:
                        return r.status, await r.json()

                async def wait(jid):
                    for _ in range(300):
                        _, j = await get(f"/api/jobs/{jid}")
                        if j["status"] not in ("queued", "running"):
                            return j
                        await asyncio.sleep(0.1)
                    raise SystemExit("FAIL: งานค้าง")
                st, d = await get("/api/faceswap/status")
                ok(st == 200 and d["node"] is True and d["models"]["inswapper"] == "drive" and d["models"]["gfpgan"] == "missing"
                   and "non-commercial" in d["license"], "GET /api/faceswap/status: โหนด + โมเดล + ลิขสิทธิ์")
                st, d = await post("/api/faceswap", {"face": "", "video": "dance.mp4"})
                ok(st == 400 and "ภาพหน้า" in d["error"], "ไม่มีภาพหน้า → 400")
                st, d = await post("/api/faceswap", {"face": "face.png", "video": "../x.mp4"})
                ok(st == 400 and "วิดีโอ" in d["error"], "path นอก refmods → 400")
                st, d = await post("/api/faceswap", {"face": "face.png", "video": "long.mp4"})
                ok(st == 400 and "เกิน" in d["error"], f"วิดีโอยาวเกิน {fs.MAX_SECONDS} วิ → 400")
                freed0 = fake.freed
                st, d = await post("/api/faceswap", {"face": "face.png", "video": "dance.mp4", "restore": "codeformer", "name": "swap test"})
                ok(st == 200 and d["mode"] == "faceswap" and "shots" in d["phase_skip"], "POST /api/faceswap → งานในคิว GPU")
                j = await wait(d["id"])
                ok(j["status"] == "done", "งาน Face Swap เสร็จ" + ("" if j["status"] == "done" else f": {j.get('error')}"))
                rel = "/".join(x for x in (j["full"]["subfolder"], j["full"]["filename"]) if x)
                ok(rel.startswith("faceswap/swap_test_") and rel.endswith(".mp4"), f"ไฟล์ผล outputs/{rel}")
                path = os.path.join(out, rel)
                ok(fs.media_info(path)["audio"], "ไฟล์ผลมีเสียงต้นฉบับ (remux เมื่อ ComfyUI ไม่ส่งเสียงมา)")
                meta = json.load(open(os.path.splitext(path)[0] + ".json", encoding="utf-8"))
                ok(meta["swap_model"] == "inswapper_128.onnx" and meta["restore"] == "codeformer" and "non-commercial" in meta["license"],
                   ".json คู่ไฟล์: โมเดล + ตัวซ่อมหน้า + ลิขสิทธิ์")
                prompt = list(fake.prompts.values())[-1]
                ok(any(v["class_type"] == "ReActorFaceSwap" and v["inputs"]["face_restore_model"] == "codeformer-v0.1.0.pth" for v in prompt.values())
                   and any(v["class_type"] == "LoadVideo" and v["inputs"]["file"] == "dance.mp4" for v in prompt.values()),
                   "ComfyUI ได้ workflow ReActor + วิดีโอ dance.mp4")
                ok(fake.freed > freed0, "ล้าง VRAM หลังจบงาน (L4)")
                ok(os.path.islink(os.path.join(args.local_models_dir, "insightface", "inswapper_128.onnx")), "โมเดลจาก Drive ถูกลิงก์เข้า ComfyUI/models")
                ok(any("non-commercial" in str(line) for line in j.get("log", [])), "log มีหมายเหตุลิขสิทธิ์")
                # ไม่มีโหนด: ติดตั้งให้ (จำลอง) แล้วบอกให้รีสตาร์ท ComfyUI
                fake.missing_nodes.add("ReActorFaceSwap")
                nd = os.path.join(tmp, "ComfyUI", "custom_nodes", "ComfyUI-ReActor")
                os.makedirs(nd)   # จำลองว่าติดตั้งไว้แล้ว (ไม่ git clone จริงในเทสต์)
                st, d = await post("/api/faceswap", {"face": "face.png", "video": "dance.mp4"})
                j = await wait(d["id"])
                ok(j["status"] == "error" and "รีสตาร์ท ComfyUI" in (j.get("error") or ""), "ComfyUI ไม่รู้จักโหนด → แจ้งให้รีสตาร์ท ComfyUI")
                _, d = await get("/api/faceswap/status")
                ok(d["node"] is False and d["node_dir"] is True, "status: ติดตั้งแล้วแต่ ComfyUI ยังไม่โหลด")
        finally:
            await srun.cleanup()
            await crun.cleanup()
    finally:
        os.environ.pop("RMB_AUTOFLOW_ROOT", None)
        shutil.rmtree(tmp, ignore_errors=True)


asyncio.run(e2e())
print(f"ALL OK ({checks} checks)")
