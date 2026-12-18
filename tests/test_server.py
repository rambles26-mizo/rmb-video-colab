"""ทดสอบ Studio server แบบครบวงจร โดยใช้ ComfyUI จำลอง (ไม่ต้องมี GPU หรือโมเดล)

    python tests/test_server.py

ComfyUI จำลองรับ /prompt, ส่ง event ทาง /ws แบบเดียวกับของจริง และสร้างไฟล์ .mp4 จริงด้วย ffmpeg
จึงทดสอบได้ทั้งคิวงาน, การเชื่อมเฟรมสุดท้าย, Wan สลับไป I2V, Post-Upscale, ต่อไฟล์ _FULL.mp4,
ประวัติงาน + rerun, /ws/live, /comfy proxy และกรณีไม่มี GEMINI_API_KEY
"""
from __future__ import annotations

import asyncio
import base64
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import types
import re
import uuid

from aiohttp import ClientSession, WSMsgType, web

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "studio"))
os.environ.pop("GEMINI_API_KEY", None)
os.environ.pop("RMB_WEBHOOK_URL", None)
for _k in ("RMB_BROKER_URL", "RMB_BROKER_TOKEN", "RMB_BROKER_SECRET", "RMB_AUTOFLOW"):
    os.environ.pop(_k, None)
import server  # noqa: E402
import naming  # noqa: E402


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class FakeComfy:
    """ComfyUI จำลอง: ทำงานทีละ prompt, ส่ง progress 4 สเต็ป แล้วเขียนไฟล์ผลลัพธ์"""

    def __init__(self, out_dir: str, sample_mp4: str):
        self.out, self.sample = out_dir, sample_mp4
        self.prompts: dict[str, dict] = {}
        self.history: dict[str, dict] = {}
        self.sockets: list[web.WebSocketResponse] = []
        self.counter = 0

    def app(self) -> web.Application:
        app = web.Application()
        app.router.add_post("/prompt", self.prompt)
        app.router.add_get("/history/{pid}", lambda r: web.json_response(
            {r.match_info["pid"]: self.history[r.match_info["pid"]]} if r.match_info["pid"] in self.history else {}))
        app.router.add_get("/queue", lambda r: web.json_response({"queue_running": [], "queue_pending": []}))
        app.router.add_post("/interrupt", lambda r: web.json_response({}))
        app.router.add_get("/ws", self.ws)
        app.router.add_get("/models/{folder}", lambda r: web.json_response([]))
        app.router.add_post("/free", self.free)
        app.router.add_get("/object_info/{node}", lambda r: web.json_response(
            {} if r.match_info["node"] in self.missing_nodes else {r.match_info["node"]: {"input": {}}}))
        self.freed = 0
        self.missing_nodes: set[str] = set()
        return app

    async def free(self, request):
        self.freed += 1
        return web.json_response({})

    async def ws(self, request):
        ws = web.WebSocketResponse()
        await ws.prepare(request)
        self.sockets.append(ws)
        async for _ in ws:
            pass
        return ws

    async def emit(self, t, data):
        for ws in list(self.sockets):
            if not ws.closed:
                await ws.send_str(json.dumps({"type": t, "data": data}))

    async def prompt(self, request):
        body = await request.json()
        pid = uuid.uuid4().hex
        self.prompts[pid] = body["prompt"]
        asyncio.create_task(self.run(pid, body["prompt"]))
        return web.json_response({"prompt_id": pid, "number": len(self.prompts), "node_errors": {}})

    async def run(self, pid, prompt):
        await asyncio.sleep(0.05)
        await self.emit("execution_start", {"prompt_id": pid})
        sampler = next((k for k, v in prompt.items() if "Sampler" in v["class_type"]), next(iter(prompt)))
        await self.emit("executing", {"node": sampler, "prompt_id": pid})
        for i in range(1, 5):
            await asyncio.sleep(0.02)
            await self.emit("progress", {"value": i, "max": 4, "prompt_id": pid, "node": sampler})
            for ws in list(self.sockets):   # ภาพพรีวิว (binary event 1 = JPEG) แบบเดียวกับ ComfyUI
                if not ws.closed:
                    await ws.send_bytes(b"\x00\x00\x00\x01\x00\x00\x00\x01" + b"\xff\xd8fakejpeg" + bytes([i]))
        outputs = {}
        for nid, node in prompt.items():
            ct = node["class_type"]
            self.counter += 1
            if ct == "SaveVideo":
                name = f"{node['inputs']['filename_prefix']}_{self.counter:05d}_.mp4"
                shutil.copy(self.sample, os.path.join(self.out, name))
                outputs[nid] = {"images": [{"filename": name, "subfolder": "", "type": "output"}], "animated": [True]}
            elif ct == "SaveImage":
                name = f"{node['inputs']['filename_prefix']}_{self.counter:05d}_.png"
                open(os.path.join(self.out, name), "wb").write(PNG)
                outputs[nid] = {"images": [{"filename": name, "subfolder": "", "type": "output"}]}
            elif ct == "PreviewImage":
                outputs[nid] = {"images": [{"filename": f"lf_{self.counter}.png", "subfolder": "", "type": "temp"}]}
        self.history[pid] = {"outputs": outputs, "status": {"status_str": "success", "completed": True, "messages": []}}
        await self.emit("executing", {"node": None, "prompt_id": pid})


class FakeEleven:
    """ElevenLabs API จำลอง: subscription, voices (v2), text-to-speech (คืน mp3 จริง)"""

    KEY = "sk_test_0123456789abcdef0123"

    def __init__(self, mp3: str):
        self.mp3 = open(mp3, "rb").read()
        self.calls: list[dict] = []
        self.used = 1000

    def app(self) -> web.Application:
        app = web.Application()
        app.router.add_get("/v1/user/subscription", self.sub)
        app.router.add_get("/v2/voices", self.voices)
        app.router.add_post("/v1/text-to-speech/{vid}", self.tts)
        return app

    def _auth(self, r):
        return r.headers.get("xi-api-key") == self.KEY

    async def sub(self, r):
        if not self._auth(r):
            return web.json_response({"detail": {"status": "invalid_api_key", "message": "Invalid API key"}}, status=401)
        return web.json_response({"character_count": self.used, "character_limit": 30000, "tier": "creator"})

    async def voices(self, r):
        if not self._auth(r):
            return web.json_response({"detail": {"message": "Invalid API key"}}, status=401)
        return web.json_response({"voices": [
            {"voice_id": "VOICEabc12345", "name": "Somchai", "category": "premade", "preview_url": "https://x/p.mp3",
             "labels": {"gender": "male", "accent": "thai"}},
            {"voice_id": "VOICExyz67890", "name": "Aria", "category": "cloned", "preview_url": None, "labels": {}}],
            "has_more": False, "next_page_token": None})

    async def tts(self, r):
        if not self._auth(r):
            return web.json_response({"detail": {"message": "Invalid API key"}}, status=401)
        body = await r.json()
        self.calls.append({"voice": r.match_info["vid"], "query": dict(r.query), "body": body})
        self.used += len(body["text"])
        return web.Response(body=self.mp3, content_type="audio/mpeg")


PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==")
CHECKS = 0


def ok(cond, msg):
    global CHECKS
    if not cond:
        raise AssertionError(msg)
    CHECKS += 1
    print("✓", msg)


async def wait_job(s, base, jid, secs=60):
    for _ in range(secs * 5):
        async with s.get(f"{base}/api/jobs/{jid}") as r:
            j = await r.json()
        if j["status"] in ("done", "error", "cancelled"):
            return j
        await asyncio.sleep(0.2)
    raise AssertionError(f"job {jid} ไม่เสร็จใน {secs} วินาที: {j['status']} {j.get('detail')}")


async def main():
    tmp = tempfile.mkdtemp(prefix="rmb_srv_")
    work = os.path.join(tmp, "RMB_Video_Source")
    out = os.path.join(work, "outputs")
    os.makedirs(out)
    sample = os.path.join(tmp, "sample.mp4")
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=160x96:rate=16",
                    "-f", "lavfi", "-i", "sine=frequency=440", "-t", "1", "-c:v", "libx264", "-pix_fmt", "yuv420p",
                    "-c:a", "aac", "-shortest", sample], check=True)

    mp3 = os.path.join(tmp, "voice.mp3")
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=300:duration=2.4",
                    "-c:a", "libmp3lame", "-b:a", "64k", mp3], check=True)
    fel = FakeEleven(mp3)
    erun = web.AppRunner(fel.app())
    await erun.setup()
    eport = free_port()
    await web.TCPSite(erun, "127.0.0.1", eport).start()
    os.environ["RMB_ELEVENLABS_BASE"] = f"http://127.0.0.1:{eport}"
    os.environ.pop("ELEVENLABS_API_KEY", None)

    fake = FakeComfy(out, sample)
    cport, sport = free_port(), free_port()
    crun = web.AppRunner(fake.app())
    await crun.setup()
    await web.TCPSite(crun, "127.0.0.1", cport).start()

    args = types.SimpleNamespace(work_dir=work, repo_dir=ROOT, comfy_url=f"http://127.0.0.1:{cport}",
                                 input_dir=os.path.join(work, "refmods"), output_dir=out,
                                 local_models_dir=os.path.join(tmp, "nomodels"), comfy_log=os.path.join(tmp, "comfy.log"),
                                 host="127.0.0.1", port=sport)
    for d in ("models", "refmods", "workflows"):
        os.makedirs(os.path.join(work, d), exist_ok=True)
    # เพลงเดิมที่ rmb-music-colab รุ่นก่อนส่งไว้ใน WORK_DIR/audio/ (Studio ต้องคัดลอกเข้า refmods/from_music/ ตอนเริ่ม)
    os.makedirs(os.path.join(work, "audio"), exist_ok=True)
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=220:duration=1",
                    os.path.join(work, "audio", "20261215-100000_rain_1234.wav")], check=True)
    with open(os.path.join(work, "audio", "20261215-100000_rain_1234.json"), "w", encoding="utf-8") as fh:
        json.dump({"title": "Rainy Bangkok", "bpm": 92}, fh)
    open(args.comfy_log, "w").write("[INFO] boot\nWarning: something odd\nTraceback (most recent call last):\nRuntimeError: boom\n")
    srun = web.AppRunner(server.make_app(args))
    await srun.setup()
    await web.TCPSite(srun, "127.0.0.1", sport).start()
    base = f"http://127.0.0.1:{sport}"

    try:
        async with ClientSession() as s:
            await asyncio.sleep(1.5)   # ให้ WS listener ต่อ ComfyUI จำลองก่อน

            # ---------------- state / status
            async with s.get(f"{base}/api/state") as r:
                st = await r.json()
            ok(len(st["presets"]) >= 9 and st["refmods"] == [], "api/state: preset ครบ และ refmods ว่างไม่ error")
            ok(st["ai"]["enabled"] is False and st["ai"]["hint"], "ไม่มี GEMINI_API_KEY: ai ปิดพร้อมคำแนะนำ")
            async with s.get(f"{base}/api/system-status") as r:
                ss = await r.json()
            ok(ss["comfy"]["online"] and ss["comfy"]["ws"], "system-status: ComfyUI online + WebSocket ต่อแล้ว")
            ok({"gpu", "system", "drive", "render", "git", "uptime_s"} <= set(ss), "system-status มีครบทุกโซน")

            # ---------------- 🧭 Unified Shell: Studio Registry + หน้าเว็บเดิม
            async with s.get(f"{base}/api/studios") as r:
                sd = await r.json()
            sid = {x["id"]: x for x in sd["items"]}
            ok(r.status == 200 and sd["errors"] == [] and sd["ui_version"] == server.UI_VERSION
               and {"home", "image", "video", "enhance", "drama", "music", "gallery", "flow", "cpp3d"} <= set(sid),
               "/api/studios: เมนูซ้ายครบ (Home, Image, Video, Enhance, Drama, Music, Gallery, Flow, 3D)")
            ok(sid["enhance"]["sub"] == "up" and sid["drama"]["view"] == "story" and sid["music"]["kind"] == "external",
               "/api/studios: ชี้ไปหน้าเดิม (Upscale / Storyboard) และ Music เป็นลิงก์ Colab แยก")
            # เฟส 3b: Colab แยกแจ้งลิงก์ผ่าน /RMB_AutoFlow/_System/studios/<id>.json
            af_root = os.path.join(tmp, "RMB_AutoFlow")
            os.makedirs(os.path.join(af_root, "_System", "studios"))
            with open(os.path.join(af_root, "_System", "studios", "music.json"), "w", encoding="utf-8") as fh:
                json.dump({"id": "music", "url": "https://music-x.trycloudflare.com", "state": "running",
                           "updated_at": time.time(), "ttl_s": 180}, fh)
            old_af = os.environ.get("RMB_AUTOFLOW_ROOT")
            os.environ["RMB_AUTOFLOW_ROOT"] = af_root
            try:
                async with s.get(f"{base}/api/studios?force=1") as r:
                    mu = {x["id"]: x for x in (await r.json())["items"]}["music"]
            finally:
                if old_af is None:
                    os.environ.pop("RMB_AUTOFLOW_ROOT", None)
                else:
                    os.environ["RMB_AUTOFLOW_ROOT"] = old_af
            ok(mu["url"] == "https://music-x.trycloudflare.com" and mu["live"] == "on" and mu["source"] == "beacon",
               "/api/studios: Music ได้ลิงก์ + ไฟสถานะจาก _System/studios/music.json (ไม่ต้องกรอก Secret)")
            async with s.get(f"{base}/") as r:
                html = await r.text()
            ok(all(k in html for k in ('id="sideNav"', 'id="homeView"', 'data-view="studio"', 'id="viewTabs"', "static/shell.js",
                                       'id="upGo"', 'id="spUpAppr"', 'id="afPill"', 'id="pillAuto"', 'id="cmpModal"', "static/compare.js", "static/icons.js", "static/theme-neon.css")),
               "index.html: มีเมนูซ้าย + Home และยังมีแท็บเดิม / Upscale / Upscale Approved / ปุ่ม AutoFlow ครบ")
            ok(all(k in html for k in ('id="storySeg"', "static/storytabs.js", 'id="stChars"', 'id="stScenes"', 'id="stTlPrev"',
                                       'id="splitBox" data-st="script"', 'id="spModeBox" data-st="shots"', 'id="shots" data-st="shots"',
                                       'id="spTl" data-st="timeline"', 'id="script"', 'id="splitBtn"', 'id="lockImg"', 'id="addShot"',
                                       'id="queueBtn"', 'id="spMissing"', 'id="spMerge"', 'id="sbRenderHome"', 'id="sbChipsHome"'))
               and html.count('data-k="') >= 6,
               "index.html: แท็บย่อย Drama (บท / ตัวละคร / ฉาก / Storyboard & VDO / Timeline / ทั้งหมด) และ id การ์ดเดิมครบ")
            ok(all(k in html for k in ("static/minitimeline.js", 'id="mtl"', 'id="mtlLanes"', 'id="mtlTrim"', 'id="mtlIn"', 'id="mtlOut"',
                                       'id="spMerge"', 'id="spTimeline"')),
               "index.html: Mini-Timeline (4 แทร็ก + Trim In/Out) และปุ่มรวม MP4 เดิมครบ")
            ok(all(k in html for k in ("static/charsheet.js", 'id="chsModal"', 'id="chsViews"', 'id="chsGen"', 'id="chsDesc"')),
               "index.html: Character Sheet (โปรไฟล์ + 4 มุม)")
            ok(all(k in html for k in ("static/shoteditor.js", 'id="seViewSeg"', 'id="camModal"', 'id="camQ"', 'id="camList"',
                                       'id="tplShot"', 'class="x one"', 'class="prompt"', 'class="ff"')),
               "index.html: Shot Editor (มุมมอง + 🎥 Camera Templates) และแม่แบบการ์ดช็อตเดิมครบ")

            # ---------------- logs
            await asyncio.sleep(1.2)
            async with s.get(f"{base}/api/logs?level=error") as r:
                lg = await r.json()
            ok(any("boom" in l[2] for l in lg["lines"]), "Live Log กรองระดับ error ได้")

            # ---------------- AI without key
            async with s.post(f"{base}/api/ai/split", json={"script": "ทดสอบ"}) as r:
                ok(r.status == 400 and "GEMINI_API_KEY" in (await r.json())["error"], "ไม่มีคีย์: ปุ่ม AI ตอบ 400 พร้อมวิธีแก้")

            # ---------------- refmods upload + path safety
            async with s.post(f"{base}/api/refmods/upload", json={"name": "hero.png", "data": "data:image/png;base64," + base64.b64encode(PNG).decode()}) as r:
                ok(r.status == 200, "อัปโหลดภาพเข้า refmods/")
            async with s.get(f"{base}/api/refmods") as r:
                ok((await r.json())["files"] == ["hero.png"], "รายการ refmods อัปเดต")
            async with s.get(f"{base}/api/outputs/..%2F..%2Fetc%2Fpasswd") as r:
                ok(r.status == 404, "กัน path traversal ใน /api/outputs")

            # ---------------- Wan 2.2 two shots, chain + upscale + concat
            req = {"preset": "wan22_14b_turbo", "name": "test wan", "width": 832, "height": 480, "upscale": "ultrasharp",
                   "concat": True, "turbo": True, "shots": [
                       {"prompt": "a cat runs", "seconds": 3},
                       {"prompt": "the cat jumps", "seconds": 5, "chain": True}]}
            async with s.post(f"{base}/api/jobs", json=req) as r:
                job = await r.json()
            async with s.ws_connect(f"{base}/ws/live") as ws:
                await ws.send_str(json.dumps({"job": job["id"]}))
                msg = await ws.receive(timeout=5)
                ok(msg.type == WSMsgType.TEXT and "status" in json.loads(msg.data), "/ws/live ส่ง tick พร้อมสถานะ")
            j = await wait_job(s, base, job["id"])
            ok(j["status"] == "done", f"งาน Wan 2 ช็อต เสร็จ ({j.get('error')})")
            ok(len(j["results"]) == 2 and all(r["upscaled"] for r in j["results"]), "ทุกช็อตมีไฟล์อัพสเกล")
            ok(j["full"] and os.path.getsize(os.path.join(out, j["full"]["filename"])) > 0, "ต่อไฟล์ _FULL.mp4 สำเร็จ")
            prompts = list(fake.prompts.values())
            kinds = ["up" if any("Upscale" in n["class_type"] or "SeedVR" in n["class_type"] for n in p.values()) else "gen" for p in prompts]
            ok(kinds == ["gen", "gen", "up", "up"] and fake.freed >= 1, "สร้างทุกช็อตก่อน แล้วล้าง VRAM ครั้งเดียวก่อนอัพสเกล")
            ok(j["shot_states"] == ["done", "done"], "สถานะรายช็อต (shot_states)")
            fake.freed = 0
            shot2 = [p for p in prompts if any(n["class_type"] == "WanImageToVideo" for n in p.values())]
            ok(len(shot2) == 1, "ช็อต 2 เชื่อมภาพ: สลับไป workflow Wan I2V")
            lf = j["results"][0]["last_frame"]
            ok(any(n["class_type"] == "LoadImage" and n["inputs"]["image"] == lf for n in shot2[0].values()),
               "ช็อต 2 ใช้เฟรมสุดท้ายของช็อต 1")
            ok(os.path.exists(os.path.join(out, "_jobs.json")), "บันทึกประวัติงานลง outputs/_jobs.json")

            # ---------------- rerun from shot 2
            async with s.post(f"{base}/api/jobs/{job['id']}/rerun", json={"from_shot": 2, "same_seed": True}) as r:
                rj = await r.json()
            ok(rj["request"]["shots"][0]["first_frame"] == lf and rj["request"]["seed"] == j["request"]["seed"] + 1,
               "ต่อจากช็อต 2: ใช้เฟรมเดิมและ seed เดิม")
            rj = await wait_job(s, base, rj["id"])
            ok(rj["status"] == "done", "งานต่อจากช็อต 2 เสร็จ")

            # ---------------- image mode
            async with s.post(f"{base}/api/jobs", json={"preset": "flux_schnell", "width": 1344, "height": 768,
                                                         "shots": [{"prompt": "a red fox"}]}) as r:
                ij = await wait_job(s, base, (await r.json())["id"])
            ok(ij["status"] == "done" and ij["results"][0]["file"]["filename"].endswith(".png"), "โหมดภาพ Flux บันทึก .png")

            # ---------------- Workstation: preview / refs / favorites / long take / render options
            async with s.get(f"{base}/api/preview") as r:
                ok(r.status == 200 and r.content_type == "image/jpeg" and (await r.read()).startswith(b"\xff\xd8"),
                   "/api/preview คืนภาพพรีวิวล่าสุดจาก WebSocket binary")
            async with s.get(f"{base}/api/system-status") as r:
                ok((await r.json())["preview"]["seq"] >= 4, "system-status บอกเลขลำดับพรีวิว")
            clip = os.path.join(tmp, "clip.mov")
            subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=320x200:rate=30",
                            "-t", "2", "-pix_fmt", "yuv420p", clip], check=True)
            wav = os.path.join(tmp, "voice line.wav")
            subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=300:duration=1", wav], check=True)
            names = {}
            for path, kind in ((clip, "video"), (wav, "audio")):
                fd = __import__("aiohttp").FormData()
                fd.add_field("file", open(path, "rb"), filename=os.path.basename(path))
                async with s.post(f"{base}/api/refs/upload", data=fd) as r:
                    res = await r.json()
                ok(r.status == 200 and res["kind"] == kind, f"อัปโหลด{'วิดีโอ' if kind == 'video' else 'เสียง'}อ้างอิง (multipart)")
                names[kind] = res["name"]
            ok(names["video"].endswith(".mp4") and names["audio"] == "voice_line.wav", "วิดีโอแปลงเป็น .mp4 และชื่อไฟล์ปลอดภัย")
            probe = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=r_frame_rate",
                                    "-of", "csv=p=0", os.path.join(work, "refmods", names["video"])], capture_output=True, text=True)
            ok(probe.stdout.strip() == "24/1", "วิดีโออ้างอิงถูกแปลงเป็น 24 fps")
            async with s.get(f"{base}/api/refs") as r:
                media = await r.json()
            ok(media["videos"] == [names["video"]] and [a for a in media["audios"] if not a.startswith("from_music/")] == [names["audio"]]
               and media["images"] == ["hero.png"], "/api/refs แยกภาพ / วิดีโอ / เสียง")
            song = "from_music/20261215-100000_rain_1234.wav"
            ok(song in media["audios"] and media["music"] == [{"file": song, "title": "Rainy Bangkok", "bpm": 92}],
               "🎵 เริ่ม Studio แล้วคัดลอกเพลงเดิมจาก audio/ เข้า refmods/from_music/ (มี title/bpm จาก .json)")
            ok(os.path.isfile(os.path.join(work, "audio", "20261215-100000_rain_1234.wav"))
               and os.path.isfile(os.path.join(work, "refmods", "from_music", "20261215-100000_rain_1234.json")),
               "🎵 ไฟล์ต้นฉบับใน audio/ ยังอยู่ (คัดลอก ไม่ย้าย) และ .json คู่กันตามมาด้วย")
            async with s.post(f"{base}/api/music/migrate") as r:
                mg = await r.json()
            ok(r.status == 200 and mg["copied"] == [] and mg["skipped"] == 1 and song in mg["media"]["audios"],
               "🎵 POST /api/music/migrate รอบสอง: ไม่คัดลอกซ้ำ")
            async with s.post(f"{base}/api/favorites", json={"name": "งานลูกค้า A", "settings": {"mode": "ref2va", "seed": 5}}) as r:
                ok((await r.json())["names"] == ["งานลูกค้า A"], "เซฟ Favorite preset")
            async with s.get(f"{base}/api/favorites") as r:
                ok((await r.json())["งานลูกค้า A"]["settings"]["seed"] == 5, "โหลด Favorite preset")
            ok(os.path.exists(os.path.join(work, "studio_favorites.json")), "Favorite เก็บใน WORK_DIR บน Drive")
            async with s.delete(f"{base}/api/favorites/" + __import__("urllib.parse").parse.quote("งานลูกค้า A")) as r:
                ok((await r.json())["names"] == [], "ลบ Favorite preset")
            async with s.get(f"{base}/api/state") as r:
                st = await r.json()
            h3 = next(p for p in st["presets"] if p["key"] == "h3_ref2va_official_turbo")
            ok(h3["caps"]["ref_media"] and h3["caps"]["shift"] == "h3" and h3["caps"]["audio"] and h3["frames"],
               "api/state: caps ของ preset (ref media / shift / audio)")
            ok(st["video"]["max_segment"] == 15 and st["ui_version"], "api/state: ค่าความยาววิดีโอ + เวอร์ชัน UI")
            n0 = len(fake.prompts)
            req = {"preset": "h3_ref2va_official_turbo", "name": "long take", "width": 864, "height": 480, "seed": -1,
                   "upscale": "off", "concat": True, "characters": [{"name": "hero", "image": "hero.png"}],
                   "ref_videos": [names["video"]], "ref_audios": [names["audio"]],
                   "shots": [{"prompt": "<Picture 1> walks in <Video 1> || she sings <Audio 1>", "seconds": 40}],
                   "render": {"shift": "10/2", "attention": "on", "steps": "6", "crf": "18", "audio_mode": "generate",
                              "precision": "auto", "ref_size": "max"}}
            async with s.post(f"{base}/api/jobs", json=req) as r:
                lj = await r.json()
            ok(lj["shots"] == 4 and lj["request"]["seed"] > 0, "Long take 40 วิ + || : แตกเป็น 4 ช่วง และสุ่ม seed (-1)")
            lj = await wait_job(s, base, lj["id"])
            ok(lj["status"] == "done", f"งาน Long take เสร็จ ({lj.get('error')})")
            ps = list(fake.prompts.values())[n0:]
            cls = [set(n["class_type"] for n in p.values()) for p in ps]
            ok(len(ps) == 4 and all({"MiniMaxH3SigmaShift", "ModelAttentionBackend", "LoadVideo", "LoadAudio"} <= c for c in cls),
               "ทุกช่วงใช้ Shift / Attention / วิดีโอ + เสียงอ้างอิง")
            conds = [next(n for n in p.values() if n["class_type"] == "MiniMaxH3ReferenceToVideo")["inputs"] for p in ps]
            ok("||" not in conds[0]["prompt"] and conds[0]["ref_image_size"] == "max" and conds[0]["length"] == 243 and "sings" in conds[2]["prompt"],
               "พรอมต์ไม่มี || และความยาวช่วงละ 10 วิ (243 เฟรม) และช่วง 3 ใช้ beat ที่ 2")
            ok(sum(any(n["class_type"] == "MiniMaxH3AddGuide" for n in p.values()) for p in ps) == 3,
               "ช่วงที่ 2-4 ต่อจากเฟรมสุดท้ายของช่วงก่อนหน้า")
            async with s.get(f"{base}/api/outputs?limit=5") as r:
                oo = await r.json()
            ok(len(oo["items"]) == 5 and oo["items"][0]["path"].endswith(".mp4"), "/api/outputs เรียงไฟล์ใหม่สุดก่อน")
            async with s.post(f"{base}/api/free", json={}) as r:
                ok(r.status == 200 and fake.freed >= 1, "/api/free สั่ง ComfyUI ล้าง VRAM")

            # ---------------- Studio UX v2.1
            async with s.post(f"{base}/api/last-frame", json={"path": j["full"]["filename"]}) as r:
                lfr = await r.json()
            ok(r.status == 200 and lfr["name"].startswith("lastframes/") and lfr["name"] in lfr["media"]["images"],
               "📸 ดึงเฟรมสุดท้ายของวิดีโอเป็นภาพใน refmods/lastframes/")
            async with s.post(f"{base}/api/last-frame", json={"path": "../../etc/passwd"}) as r:
                ok(r.status == 404, "last-frame กัน path traversal")
            async with s.post(f"{base}/api/characters", json={"name": "Tine", "image": "hero.png", "desc": "young woman, red hoodie"}) as r:
                ch = await r.json()
            ok(ch[0]["name"] == "Tine" and os.path.exists(os.path.join(work, "studio_characters.json")), "บันทึกโปรไฟล์ตัวละครบน Drive")
            async with s.post(f"{base}/api/characters", json={"name": "X", "image": "nope.png"}) as r:
                ok(r.status == 400, "ตัวละครต้องใช้ภาพที่มีอยู่ใน refmods/")
            # ---------------- v2.14 Character Sheet (views ไม่บังคับ + หาภาพมุมจากชื่อไฟล์)
            os.makedirs(os.path.join(work, "refmods", "from_image"), exist_ok=True)
            for v in ("front", "back"):
                shutil.copy(os.path.join(work, "refmods", "hero.png"), os.path.join(work, "refmods", "from_image", f"tine_{v}.png"))
            shutil.copy(os.path.join(work, "refmods", "hero.png"), os.path.join(work, "refmods", "Tine-side.png"))
            async with s.get(f"{base}/api/characters") as r:
                ch = await r.json()
            t = ch[0]
            ok(t["sheet"]["front"] == "from_image/tine_front.png" and t["sheet"]["back"] == "from_image/tine_back.png"
               and t["sheet"]["side"] == "Tine-side.png" and t["sheet"]["face"] == "" and "views" not in t,
               "Character Sheet: หาภาพ front/back จาก refmods/from_image/ และ side จากชื่อไฟล์ (ไฟล์โปรไฟล์เดิมไม่มี views)")
            async with s.post(f"{base}/api/characters/Tine/views", json={"view": "face", "image": "hero.png"}) as r:
                ch = await r.json()
            ok(ch[0]["views"] == {"face": "hero.png"} and ch[0]["sheet"]["face"] == "hero.png", "Character Sheet: ตั้งภาพมุม face เอง")
            async with s.post(f"{base}/api/characters/Tine/views", json={"view": "front", "image": "Tine-side.png"}) as r:
                ch = await r.json()
            ok(ch[0]["sheet"]["front"] == "Tine-side.png", "Character Sheet: ค่าที่เลือกเองชนะค่าจากชื่อไฟล์")
            async with s.post(f"{base}/api/characters", json={"name": "Tine", "image": "hero.png", "desc": "updated"}) as r:
                ch = await r.json()
            ok(ch[0]["desc"] == "updated" and ch[0]["views"].get("face") == "hero.png", "บันทึกจากฟอร์มเดิม (ไม่ส่ง views) ไม่ลบภาพมุมที่ตั้งไว้")
            async with s.post(f"{base}/api/characters/Tine/views", json={"view": "front", "image": ""}) as r:
                ch = await r.json()
            ok(ch[0]["sheet"]["front"] == "from_image/tine_front.png", "ล้างมุม front → กลับไปใช้ภาพจากชื่อไฟล์")
            async with s.post(f"{base}/api/characters/Tine/views", json={"view": "top", "image": "hero.png"}) as r:
                ok(r.status == 400, "Character Sheet: มุมที่ไม่รู้จัก → 400")
            async with s.post(f"{base}/api/characters/Tine/views", json={"view": "back", "image": "../../etc/passwd"}) as r:
                ok(r.status == 400, "Character Sheet: กัน path นอก refmods/")
            async with s.post(f"{base}/api/characters/Nobody/views", json={"view": "back", "image": "hero.png"}) as r:
                ok(r.status == 404, "Character Sheet: ไม่พบตัวละคร → 404")
            with open(os.path.join(work, "studio_characters.json"), encoding="utf-8") as fh:
                disk = json.load(fh)
            ok("sheet" not in disk[0] and "views_auto" not in disk[0], "ไฟล์บน Drive เก็บเฉพาะ views ที่เลือกเอง (ไม่เก็บค่าที่คำนวณ)")
            async with s.delete(f"{base}/api/characters/Tine") as r:
                ok(await r.json() == [], "ลบโปรไฟล์ตัวละคร")
            async with s.post(f"{base}/api/ai/describe-character", json={"image": "hero.png"}) as r:
                ok(r.status == 400, "บรรยายตัวละครไม่มีคีย์: ตอบ 400 พร้อมวิธีแก้")
            async with s.get(f"{base}/api/state") as r:
                st3 = await r.json()
            ok(st3["guard"]["families"]["h3"]["green"] and len(st3["chips"]) >= 6, "api/state: ค่า Guard + Quick Chips")
            ok(st3["timing"].get("wan22_14b_turbo", {}).get("n", 0) >= 1, "api/state: เวลาเรนเดอร์จริงต่อ preset (ใช้ประเมินเวลา)")
            async with s.get(f"{base}/api/jobs/{lj['id']}") as r:
                ok(len((await r.json())["request"]["shots_input"]) == 1, "เก็บช็อตต้นฉบับไว้สำหรับ ♻ ดึงค่าเดิม")

            # ---------------- Dashboard v2
            async with s.get(f"{base}/api/dashboard") as r:
                db = await r.json()
            grp = {g["group"]: g for g in db["stats"]["groups"]}
            ok(db["stats"]["total_jobs"] == 4 and grp["H3 Ref2VA"]["jobs"] == 1 and grp["Wan 2.2"]["jobs"] == 2
               and grp["Flux.1 schnell"]["jobs"] == 1 and grp["Wan 2.1"]["jobs"] == 0, "สถิติงานแยกกลุ่มโมเดล (กลุ่มหลักแสดงแม้ยังไม่มีงาน)")
            ok(all(g["avg_render_s"] > 0 for g in db["stats"]["groups"] if g["jobs"]), "เวลาเรนเดอร์เฉลี่ยต่อกลุ่ม")
            ok(os.path.exists(os.path.join(work, "studio_stats.json")), "สถิติเก็บใน WORK_DIR/studio_stats.json (ข้ามเซสชัน)")
            ok(len(db["recent"]) == 6 and db["recent"][0]["kind"] == "video" and db["recent"][0]["render_s"]
               and db["recent"][0]["duration_s"], "ผลงานล่าสุด 6 ชิ้น พร้อมความยาวคลิปและเวลาเรนเดอร์")
            ok([x["key"] for x in db["services"]] == ["drive", "comfy", "gemini", "gpu", "eleven", "autoflow", "registry"]
               and db["services"][2]["state"] == "warn", "Service Health: Drive / ComfyUI / Gemini / GPU / ElevenLabs / AutoFlow / Registry (Gemini ไม่มีคีย์ = เหลือง)")

            # ---------------- บัญชี CU กลาง
            ledger = os.path.join(tmp, "colab_cu_ledger.json")
            async with s.get(f"{base}/api/cu") as r:
                cu = await r.json()
            ok(os.path.exists(ledger) and cu["path"] == ledger and cu["projects"]["ComfyUI"]["total_cu"] >= 0,
               "สร้างบัญชี CU กลางข้าง WORK_DIR อัตโนมัติ (โปรเจกต์ ComfyUI)")
            async with s.post(f"{base}/api/cu", json={"action": "set", "balance": 387.08}) as r:
                ok(abs((await r.json())["balance_saved"] - 387.08) < 1e-6, "ตั้งยอด CU ผ่าน API")
            async with s.post(f"{base}/api/cu", json={"action": "add", "amount": 200}) as r:
                ok(abs((await r.json())["balance_saved"] - 587.08) < 1e-6, "เติม +200 CU ผ่าน API")
            async with s.post(f"{base}/api/cu", json={"action": "set", "balance": "abc"}) as r:
                ok(r.status == 400, "ยอด CU ผิดรูปแบบ ตอบ 400")
            async with s.get(f"{base}/api/system-status") as r:
                ss2 = await r.json()
            ok(abs(ss2["cu"]["balance"] - 587.08) < 0.1 and "io" in ss2 and ss2["gemini"]["state"] == "off" and "busy" in ss2,
               "system-status: ยอด CU, อัตรารับส่งข้อมูล, Gemini, สถานะงาน สำหรับ HUD")
            ok(ss2["autoflow"]["state"] == "unset" and not ss2["autoflow"]["configured"],
               "system-status: AutoFlow ยังไม่ได้ตั้งค่า → unset (ไฟเทา ไม่ใช่ error)")
            async with s.post(f"{base}/api/autoflow/check", json={}) as r:
                ok(r.status == 200 and (await r.json())["state"] == "unset", "กดตรวจ AutoFlow ตอนยังไม่ตั้งค่า → unset ไม่ยิงอะไร")
            async with s.get(f"{base}/api/dashboard") as r:
                svc = {x["key"]: x for x in (await r.json())["services"]}
            ok(svc["autoflow"]["state"] == "off", "Dashboard มีบริการ AutoFlow (สถานะปิด)")
            st2 = server.Stats(work)
            ok(st2.summary()["total_jobs"] == 4, "โหลดสถิติเดิมกลับมาได้หลังรีสตาร์ท")

            # ---------------- history / models / proxy / tunnel
            async with s.get(f"{base}/api/jobs") as r:
                ok(len(await r.json()) == 4, "รายการประวัติงานครบ")
            async with s.get(f"{base}/api/models-check") as r:
                mc = await r.json()
            ok(mc["bundles"] and all("ready" in b for b in mc["bundles"]), "models-check คืน Ready/Missing ต่อชุด")
            async with s.get(f"{base}/comfy/queue") as r:
                ok(r.status == 200 and "queue_running" in await r.json(), "/comfy/ proxy ไป ComfyUI")
            async with s.post(f"{base}/api/tunnel", json={"url": "https://x.trycloudflare.com"}) as r:
                ok(r.status == 200, "/api/tunnel รับจาก localhost")
            async with s.get(f"{base}/api/system-status") as r:
                ok((await r.json())["tunnel_url"] == "https://x.trycloudflare.com", "system-status แสดงลิงก์ tunnel")
            async with s.post(f"{base}/api/tunnel", json={"url": "https://evil"}, headers={"CF-Connecting-IP": "1.2.3.4"}) as r:
                ok(r.status == 403, "/api/tunnel ปฏิเสธคำขอที่มาทาง tunnel")
            # ---------------- อัพสเกล 2 ต่อ SeedVR2 → FlashVSR (ล้าง VRAM ก่อนทุกรอบ)
            fake.freed = 0
            n0 = len(fake.prompts)
            req = {"preset": "wan22_14b_turbo", "name": "chain up", "width": 832, "height": 480,
                   "upscale": "seedvr2_flashvsr", "concat": True, "turbo": True,
                   "shots": [{"prompt": "a cat runs", "seconds": 3}, {"prompt": "a cat sits", "seconds": 3}]}
            async with s.post(f"{base}/api/jobs", json=req) as r:
                job = await r.json()
            j = await wait_job(s, base, job["id"])
            ok(j["status"] == "done", f"งานอัพสเกล 2 ต่อ เสร็จ ({j.get('error')})")
            new = list(fake.prompts.values())[n0:]
            kind = lambda p: ("seedvr2" if any("SeedVR2" in n["class_type"] for n in p.values()) else  # noqa: E731
                              "flashvsr" if any(n["class_type"].startswith("AILab_FlashVSR") for n in p.values()) else "gen")
            ok([kind(p) for p in new] == ["gen", "gen", "seedvr2", "seedvr2", "flashvsr", "flashvsr"] and fake.freed >= 2,
               "ลำดับ: H3/Wan ทุกช็อต → ล้าง VRAM → SeedVR2 ทุกช็อต → ล้าง VRAM → FlashVSR ทุกช็อต")
            crfs = {kind(p): [n["inputs"].get("format.codec.encoding.crf") for n in p.values() if n["class_type"] == "SaveVideo"]
                    for p in new if kind(p) != "gen"}
            ok(crfs["seedvr2"] == [12.0] and crfs["flashvsr"] == [None],
               f"Manual 2 ต่อ: รอบกลาง (SeedVR2) บันทึกไฟล์กลาง CRF 12 รอบสุดท้ายใช้ค่าบันทึกเดิม ({crfs})")
            sv = next(p for p in new if kind(p) == "seedvr2")
            ch = next((n for n in sv.values() if n["class_type"] == "SeedVR2TemporalChunk"), None)
            ok(ch is None or 2 <= ch["inputs"].get("temporal_overlap", 0) <= 4,
               "Manual: SeedVR2 temporal_overlap 2–4 จาก models_registry.yaml")
            fv = next(p for p in new if kind(p) == "flashvsr")
            fvn = next(n for n in fv.values() if n["class_type"].startswith("AILab_FlashVSR"))
            ok(fvn["class_type"] == "AILab_FlashVSR_Advanced" and fvn["inputs"].get("sageattention") == "enable"
               and fvn["inputs"].get("enable_tiling") is True,
               "Manual: FlashVSR 1.1 ใช้โหนด Advanced เปิด sageattention + tiling")
            # ไม่มีโหนด Advanced → ถอยกลับโหนดเดิม (Manual ยังใช้ได้)
            fake.missing_nodes.add("AILab_FlashVSR_Advanced")
            n0 = len(fake.prompts)
            req2 = dict(req, name="fallback up", upscale="flashvsr", shots=[{"prompt": "a dog", "seconds": 3}])
            async with s.post(f"{base}/api/jobs", json=req2) as r:
                job2 = await r.json()
            j2 = await wait_job(s, base, job2["id"])
            new2 = list(fake.prompts.values())[n0:]
            ok(j2["status"] == "done" and any(n["class_type"] == "AILab_FlashVSR" for p in new2 for n in p.values()),
               "ไม่มี AILab_FlashVSR_Advanced → ถอยไปใช้ AILab_FlashVSR ได้")
            fake.missing_nodes.discard("AILab_FlashVSR_Advanced")
            async with s.get(f"{base}/api/autoflow") as r:
                af = await r.json()
            ok(r.status == 200 and af.get("enabled") is False, "/api/autoflow: ค่าเริ่มต้นปิด (Manual ไม่ถูกแตะ)")
            async with s.post(f"{base}/api/autoflow", json={"enabled": True}) as r:
                ok(r.status == 400, "/api/autoflow: เปิดไม่ได้ถ้ายังไม่ตั้ง RMB_BROKER_*")
            fv = next(n for n in new[-1].values() if n["class_type"].startswith("AILab_FlashVSR"))
            src = next(n for n in new[-1].values() if n["class_type"] == "LoadVideo")["inputs"]["file"]
            rs = next(n for n in new[-1].values() if n["class_type"] == "ResizeImageMaskNode")
            ok("_UP-" in src and "SeedVR2" in src and abs(rs["inputs"]["resize_type.multiplier"] * 2 - 1.5) < 1e-6 and fv["inputs"]["unload_model"] is True,
               "FlashVSR รับไฟล์จาก SeedVR2 และขยายรวม ×1.5 (1728×960 → 2592×1440 = 2K)")
            ok(all(r["stages"] == ["seedvr2", "flashvsr"] and r["upscaled"]["filename"].endswith("_SeedVR2-FlashVSR1.1.mp4")
                   and r["upscaled"]["filename"].startswith(r["file"]["filename"][:-4] + "_UP-") for r in j["results"])
               and j["full"] and "_FULL_UP-" in j["full"]["filename"] and j["full"]["filename"].endswith("_SeedVR2-FlashVSR1.1.mp4"),
               "ผลลัพธ์สุดท้าย: {ชื่อเดิม}_UP-{ระดับ}_SeedVR2-FlashVSR1.1.mp4 และไฟล์รวม _FULL_UP-...")
            ok(all(os.path.exists(os.path.join(out, x["filename"])) for r in j["results"] for x in [r["file"], *r["stage_files"]])
               and all(re.search(r"_s0\d_160x96\.mp4$", r["file"]["filename"]) for r in j["results"])
               and all(r["stage_files"][0]["filename"].endswith("_SeedVR2.mp4") for r in j["results"]),
               "ไฟล์เรนเดอร์ครั้งแรกมีขนาดจริงต่อท้าย (_s01_160x96.mp4) และเก็บไฟล์ SeedVR2 รอบแรกไว้ครบ")

            # ---------------- ✨ Upscale Video Only
            src_rel = j["results"][0]["file"]["filename"]
            async with s.get(f"{base}/api/upscale/sources") as r:
                ok(any(x["file"] == src_rel for x in (await r.json())["files"]), "รายการวิดีโอใน outputs/ ให้เลือกอัพสเกล")
            async with s.get(f"{base}/api/upscale/probe", params={"file": src_rel}) as r:
                pr = await r.json()
            ok(pr["size"] == [160, 96] and pr["targets"]["seedvr2_flashvsr"]["size"] == [480, 288]
               and pr["targets"]["ultrasharp"]["name"].endswith("_UP-4x_UltraSharp.mp4")
               and pr["targets"]["flashvsr"]["name"].endswith("_FlashVSR1.1.mp4"),
               "probe: ขนาดจริง → ขนาดปลายทางโดยประมาณ + ชื่อไฟล์ที่จะได้ ทุกสูตร")
            async with s.post(f"{base}/api/upscale", json={"files": ["../../etc/passwd"], "upscale": "seedvr2"}) as r:
                ok(r.status == 400, "Upscale Only กัน path traversal")
            async with s.post(f"{base}/api/upscale", json={"files": [src_rel], "upscale": "off"}) as r:
                ok(r.status == 400, "Upscale Only ต้องเลือกสูตรอัพสเกล")
            fd = __import__("aiohttp").FormData()
            fd.add_field("file", open(sample, "rb"), filename="my clip.mp4", content_type="video/mp4")
            async with s.post(f"{base}/api/upscale/upload", data=fd) as r:
                upl = await r.json()
            ok(r.status == 200 and upl["file"] == "uploads/my_clip.mp4" and upl["size"] == [160, 96],
               "อัปโหลด .mp4 จากเครื่องลง outputs/uploads/ (ไม่แปลงไฟล์)")
            fake.freed, n0 = 0, len(fake.prompts)
            async with s.post(f"{base}/api/upscale", json={"files": [src_rel, upl["file"]], "upscale": "seedvr2_flashvsr"}) as r:
                uj = await r.json()
            ok(uj["mode"] == "upscale" and uj["shots"] == 2, "ส่งงาน Upscale Only 2 ไฟล์")
            uj = await wait_job(s, base, uj["id"])
            new = list(fake.prompts.values())[n0:]
            ok(uj["status"] == "done" and [kind(p) for p in new] == ["seedvr2", "seedvr2", "flashvsr", "flashvsr"],
               f"Upscale Only ไม่เจนวิดีโอใหม่ อัพสเกลทีละขั้นทุกไฟล์ ({uj.get('error')})")
            ok(fake.freed >= 4, f"ล้าง VRAM ก่อนและหลังทุกขั้น ({fake.freed} ครั้ง)")
            names = [r["upscaled"]["filename"] for r in uj["results"]]
            # ไฟล์นี้เคยอัพสเกลสูตรเดียวกันตอนเรนเดอร์แล้ว จึงได้ _v2 (ไม่ทับของเดิม)
            ok(names[0] == src_rel[:-4] + "_UP-480p_SeedVR2-FlashVSR1.1_v2.mp4" and uj["results"][1]["upscaled"]["subfolder"] == ""
               and names[1] == "my_clip_UP-480p_SeedVR2-FlashVSR1.1.mp4",
               "ชื่อไฟล์ Upscale Only: {ชื่อเดิม}_UP-{ระดับ}_SeedVR2-FlashVSR1.1.mp4")
            ok(os.path.exists(os.path.join(out, src_rel)) and os.path.exists(os.path.join(out, "uploads", "my_clip.mp4")),
               "ไม่เขียนทับไฟล์ต้นฉบับ")
            async with s.post(f"{base}/api/upscale", json={"files": [src_rel], "upscale": "seedvr2_flashvsr"}) as r:
                uj2 = await wait_job(s, base, (await r.json())["id"])
            ok(uj2["results"][0]["upscaled"]["filename"] == src_rel[:-4] + "_UP-480p_SeedVR2-FlashVSR1.1_v3.mp4",
               "อัพสเกลซ้ำสูตรเดิม: ไม่ทับไฟล์เดิม (ต่อท้าย _v3)")
            async with s.post(f"{base}/api/upscale", json={"files": [names[1]], "upscale": "ultrasharp"}) as r:
                uj3 = await wait_job(s, base, (await r.json())["id"])
            ok(uj3["results"][0]["upscaled"]["filename"] == "my_clip_UP-480p_SeedVR2-FlashVSR1.1_UP-4x_UltraSharp.mp4",
               "อัพสเกลต่อจากไฟล์ที่มี tag แล้ว: ต่อ tag ใหม่ท้ายชื่อ")
            # ---------------- ⇆ Before / After (v2.10.1)
            async def cmp(f):
                async with s.get(f"{base}/api/compare", params={"file": f}) as r:
                    return r.status, await r.json()
            cs, c = await cmp(names[0])
            ok(cs == 200 and c["before"] == src_rel and c["after"] == names[0] and c["kind"] == "video" and c["how"] == "history"
               and c["before_size"] and c["after_size"], "⇆ /api/compare: ไฟล์อัพสเกล → ต้นฉบับจากประวัติงาน + ขนาดทั้งสองไฟล์")
            cs, c = await cmp(names[1])
            ok(cs == 200 and c["before"] == "uploads/my_clip.mp4", "⇆ ไฟล์อัปโหลดที่ผลอัพสเกลไปอยู่ราก outputs/ ยังหาต้นฉบับเจอ")
            cs, c = await cmp(uj3["results"][0]["upscaled"]["filename"])
            ok(cs == 200 and c["before"] == names[1], "⇆ อัพสเกลต่อ 2 รอบ: Before = ไฟล์ก่อนหน้า (ไม่ใช่ต้นฉบับแรก)")
            os.makedirs(os.path.join(out, "manual"), exist_ok=True)
            shutil.copy(os.path.join(out, src_rel), os.path.join(out, "manual", "cmp_only.mp4"))
            shutil.copy(os.path.join(out, src_rel), os.path.join(out, "manual", "cmp_only_UP-1080p_SeedVR2.mp4"))
            cs, c = await cmp("manual/cmp_only_UP-1080p_SeedVR2.mp4")
            ok(cs == 200 and c["before"] == "manual/cmp_only.mp4" and c["how"] == "name", "⇆ ไม่มีในประวัติ → หาจากชื่อไฟล์ (ตัด _UP-...)")
            cs1, _ = await cmp(src_rel)
            cs2, _ = await cmp("../../etc/passwd_UP-1080p_X.mp4")
            cs3, _ = await cmp("manual/missing_UP-1080p_X.mp4")
            ok(cs1 == 404 and cs2 == 404 and cs3 == 404, "⇆ ไฟล์ที่ไม่ใช่ผลอัพสเกล / path นอก outputs / ไม่มีไฟล์ → 404")
            ok(os.path.exists(os.path.join(out, src_rel)) and os.path.exists(os.path.join(out, names[0])), "⇆ เทียบแล้วไฟล์ทั้งสองยังอยู่ (อ่านอย่างเดียว)")
            async with s.get(f"{base}/api/state") as r:
                us = {u["key"]: u for u in (await r.json())["upscalers"]}
            ok(us["seedvr2_flashvsr"]["factor"] == 3.0 and us["seedvr2_flashvsr"]["tools"] == ["SeedVR2", "FlashVSR1.1"],
               "api/state: ตัวคูณรวมและชื่อเครื่องมือของแต่ละสูตร")

            # ---------------- ComfyUI ยังไม่มีโหนด FlashVSR: ข้ามอย่างนุ่มนวล ใช้ไฟล์เดิม
            fake.missing_nodes = {"AILab_FlashVSR"}
            n0 = len(fake.prompts)
            req.update(name="no node", upscale="flashvsr", shots=[{"prompt": "a dog", "seconds": 3}])
            async with s.post(f"{base}/api/jobs", json=req) as r:
                job = await r.json()
            j = await wait_job(s, base, job["id"])
            ok(j["status"] == "done" and j["results"][0]["upscaled"] is None and len(fake.prompts) - n0 == 1
               and any("ไม่มีโหนด AILab_FlashVSR" in l for l in j["log"]),
               "ไม่มี custom node FlashVSR: ข้ามอัพสเกล แจ้งวิธีแก้ และงานยังเสร็จ")
            fake.missing_nodes = set()

            # ---------------- อัพสเกลช็อตหนึ่งล้ม (OOM) → ใช้ไฟล์เดิม + ล้าง VRAM ก่อนช็อตถัดไป (ไม่ลามทั้งรอบ)
            orig_run = fake.run
            failed_once = []

            async def oom_first(pid_, prompt):
                if not failed_once and any("SeedVR2" in n["class_type"] for n in prompt.values()):
                    failed_once.append(pid_)
                    await asyncio.sleep(0.05)
                    await fake.emit("execution_error", {"prompt_id": pid_, "node_type": "KSampler",
                                                        "exception_message": "CUDA out of memory"})
                    return
                await orig_run(pid_, prompt)
            fake.run = oom_first
            fake.freed = 0
            req.update(name="oom up", upscale="seedvr2", shots=[{"prompt": "a dog", "seconds": 3}, {"prompt": "a cat", "seconds": 3}])
            async with s.post(f"{base}/api/jobs", json=req) as r:
                job = await r.json()
            j = await wait_job(s, base, job["id"])
            fake.run = orig_run
            ok(j["status"] == "done" and j["results"][0]["upscaled"] is None and j["results"][1]["upscaled"]
               and any("อัพสเกลไม่ผ่าน ใช้ไฟล์ต้นฉบับแทน" in l for l in j["log"]) and fake.freed >= 3,
               f"Manual: อัพสเกลช็อตแรกล้ม → ใช้ไฟล์ต้นฉบับ ล้าง VRAM แล้วช็อตถัดไปอัพสเกลได้ ({fake.freed} ครั้ง)")

            # ---------------- workflow บน Drive รุ่นเก่า (ไม่มีทางเลือก flashvsr) → ใช้ไฟล์ใน repo
            old = json.load(open(os.path.join(ROOT, "workflows", "upscale_video.json")))
            old = {k: v for k, v in old.items() if not v["_meta"]["title"].startswith(("flashvsr/", "relayvsr/"))}
            json.dump(old, open(os.path.join(work, "workflows", "upscale_video.json"), "w"))
            req.update(name="old wf", upscale="flashvsr")
            async with s.post(f"{base}/api/jobs", json=req) as r:
                job = await r.json()
            j = await wait_job(s, base, job["id"])
            ok(j["status"] == "done" and j["results"][0]["upscaled"], "upscale_video.json บน Drive รุ่นเก่า: ใช้ไฟล์ใน repo แทนอัตโนมัติ")
            os.remove(os.path.join(work, "workflows", "upscale_video.json"))

            # ---------------- ElevenLabs
            async with s.get(f"{base}/api/elevenlabs/status") as r:
                es = await r.json()
            ok(es["state"] == "off" and not es["enabled"] and len(es["models"]) == 3, "ElevenLabs ไม่มีคีย์: สถานะ off ระบบอื่นทำงานปกติ")
            async with s.post(f"{base}/api/elevenlabs/tts", json={"text": "hi", "voice_id": "VOICEabc12345", "model_id": "eleven_v3"}) as r:
                ok(r.status == 400 and "ELEVENLABS_API_KEY" in (await r.json())["error"], "ไม่มีคีย์: สร้างเสียงตอบ 400 พร้อมวิธีแก้")
            async with s.post(f"{base}/api/elevenlabs/key", json={"api_key": "bad key!"}) as r:
                ok(r.status == 400, "คีย์รูปแบบผิด ตอบ 400")
            async with s.post(f"{base}/api/elevenlabs/key", json={"api_key": "sk_wrong_000000000000000000"}) as r:
                es = await r.json()
            ok(es["state"] == "bad" and "401" in es["text"] and "sk_wrong" not in json.dumps(es),
               "คีย์ผิด: แจ้ง 401 และไม่ส่งคีย์กลับ")
            async with s.post(f"{base}/api/elevenlabs/key", json={"api_key": FakeEleven.KEY}) as r:
                es = await r.json()
            kp = os.path.join(work, "studio_elevenlabs.json")
            ok(es["state"] == "ok" and es["remaining"] == 29000 and es["source"] == "web" and FakeEleven.KEY not in json.dumps(es)
               and oct(os.stat(kp).st_mode & 0o777) == "0o600", "บันทึกคีย์ลง WORK_DIR (สิทธิ์ 600) · ยอดคงเหลือ 29,000 · ไม่ส่งคีย์กลับ")
            async with s.get(f"{base}/api/elevenlabs/voices") as r:
                vs = (await r.json())["voices"]
            ok([v["name"] for v in vs] == ["Somchai", "Aria"] and vs[0]["preview_url"], "รายชื่อเสียง + URL ตัวอย่าง")
            async with s.post(f"{base}/api/elevenlabs/tts", json={
                    "text": "สวัสดีครับ ทดสอบเสียงพากย์", "voice_id": "VOICEabc12345", "voice_name": "Somchai",
                    "model_id": "eleven_v3", "stability": 0.3, "similarity_boost": 0.8, "speed": 2.0}) as r:
                tt = await r.json()
            call = fel.calls[-1]
            vs_ = call["body"]["voice_settings"]
            ok(r.status == 200 and tt["file"].startswith("tts/") and tt["file"].endswith(".mp3")
               and os.path.exists(os.path.join(work, "refmods", tt["file"])) and os.path.exists(os.path.join(out, tt["output"])),
               "สร้างเสียง: บันทึก outputs/tts/ และคัดลอกเข้า refmods/tts/ (input ของ ComfyUI) สำหรับ <Audio 1>")
            ok(tt["seconds"] and abs(tt["seconds"] - 2.4) < 0.2, f"วัดความยาวเสียงจริง ({tt['seconds']} วินาที)")
            ok(vs_["speed"] == 1.2 and vs_["stability"] == 0.5 and call["body"].get("language_code") == "th"
               and call["query"]["output_format"] == "mp3_44100_128",
               "ส่งค่า speed ในช่วง 0.7–1.2, stability ของ v3 ปัดเป็น 3 ระดับ, ภาษาไทยส่ง language_code=th")
            ok(tt["remaining"] == 30000 - 1000 - len("สวัสดีครับ ทดสอบเสียงพากย์"), "ยอดตัวอักษรคงเหลืออัปเดตหลังสร้างเสียง")
            async with s.post(f"{base}/api/elevenlabs/tts", json={"text": "x" * 5001, "voice_id": "VOICEabc12345",
                                                                  "model_id": "eleven_v3"}) as r:
                ok(r.status == 400 and "5,000" in (await r.json())["error"], "บทพูดยาวเกินที่โมเดลรับได้ ตอบ 400")
            async with s.get(f"{base}/api/system-status") as r:
                ok((await r.json())["eleven"]["state"] == "ok", "system-status มีสถานะ ElevenLabs")
            async with s.get(f"{base}/api/dashboard") as r:
                ok(any(x["key"] == "eleven" for x in (await r.json())["services"]), "Dashboard แสดงสุขภาพ ElevenLabs")
            os.environ["ELEVENLABS_API_KEY"] = "sk_from_secrets_00000000000"
            async with s.get(f"{base}/api/elevenlabs/status?fresh=1") as r:
                es = await r.json()
            ok(es["source"] == "secrets" and es["state"] == "bad", "คีย์จาก Colab Secrets มาก่อนคีย์ที่กรอกในหน้าเว็บ")
            os.environ.pop("ELEVENLABS_API_KEY")

            # ---------------- 📜 Live Log: log ของ Backend API
            async with s.post(f"{base}/api/history/delete", json={"mode": "nope", "file": "x.mp4"}) as r:
                ok(r.status == 400, "history/delete: mode ผิด → 400")
            async with s.get(f"{base}/api/logs?src=studio&since=0") as r:
                sl = await r.json()
            txt = "\n".join(l[2] for l in sl["lines"])
            ok(sl["seq"] > 0 and "เริ่มทำงาน" in txt and "/api/history/delete → 400" in txt,
               "api/logs?src=studio มี log เริ่มระบบ + คำขอ API ที่ผิดพลาด")
            ok("[งาน " in txt, "log ของงานเรนเดอร์ส่งเข้า Backend log ด้วย")
            async with s.ws_connect(f"{base}/ws/live") as ws:
                m = json.loads((await ws.receive()).data)
            ok(m.get("slog") and m["slog"][-1][0] == sl["seq"] or m.get("slog"), "/ws/live ส่ง slog (log ของ Backend)")

            # ---------------- 🗑 ลบการ์ดประวัติ
            async with s.get(f"{base}/api/jobs") as r:
                jl = await r.json()
            def cover(j):
                last = (j.get("results") or [{}])[-1]
                f = j.get("full") or last.get("upscaled") or last.get("file")
                return "/".join(x for x in (f.get("subfolder"), f.get("filename")) if x) if f else ""
            done = [j for j in jl if j["status"] == "done" and cover(j)]
            ok(len(done) >= 3, f"มีงานในประวัติให้ทดสอบลบ ({len(done)})")
            j_ui, j_both = done[0], done[1]
            # path traversal / ไฟล์ระบบ
            for bad in ("../hidden_history.json", "/etc/passwd", "_jobs.json", "../../x.mp4"):
                async with s.post(f"{base}/api/history/delete", json={"mode": "both", "file": bad}) as r:
                    ok(r.status in (400, 404), f"ลบนอก outputs/ ถูกปฏิเสธ: {bad} → {r.status}")
            ok(os.path.exists(os.path.join(out, "_jobs.json")), "_jobs.json ยังอยู่")
            async with s.post(f"{base}/api/history/delete", json={"mode": "both", "job_id": "nope"}) as r:
                ok(r.status == 404, "job ที่ไม่มีอยู่ → 404")
            # ui_only
            ui_cover = cover(j_ui)
            async with s.post(f"{base}/api/history/delete", json={"mode": "ui_only", "job_id": j_ui["id"]}) as r:
                rr = await r.json()
            ok(r.status == 200 and rr["hidden"] >= 1, "ui_only: ซ่อนการ์ด")
            ok(os.path.exists(os.path.join(out, ui_cover)), "ui_only: ไฟล์ใน outputs/ ยังอยู่")
            hh = json.load(open(os.path.join(work, "hidden_history.json")))
            ok(j_ui["id"] in hh["jobs"] and ui_cover in hh["files"], "ui_only: บันทึกลง hidden_history.json")
            async with s.get(f"{base}/api/jobs") as r:
                ok(j_ui["id"] not in [j["id"] for j in await r.json()], "ui_only: ไม่แสดงใน api/jobs")
            async with s.get(f"{base}/api/outputs?limit=500") as r:
                ok(ui_cover not in [i["path"] for i in (await r.json())["items"]], "ui_only: ไม่แสดงใน api/outputs")
            async with s.get(f"{base}/api/dashboard") as r:
                ok(ui_cover not in [i["path"] for i in (await r.json())["recent"]], "ui_only: ไม่แสดงในผลงานล่าสุดของ Dashboard")
            # รีสตาร์ท (โหลดไฟล์ใหม่) ยังซ่อนอยู่
            import userdata
            ok(userdata.HiddenHistory(work).job_hidden(j_ui), "ซ่อนต่อหลังรีสตาร์ท (อ่านจาก hidden_history.json)")
            # both (ทั้งงาน) + ไฟล์ปก/เมตา
            files_both = userdata.job_files(j_both)
            stem = os.path.splitext(files_both[0])[0]
            for ext in (".png", ".json"):
                open(os.path.join(out, stem + ext), "w").write("x")
            async with s.post(f"{base}/api/history/delete", json={"mode": "both", "job_id": j_both["id"]}) as r:
                rb = await r.json()
            ok(r.status == 200 and rb["ok"], f"both: ลบสำเร็จ {len(rb.get('deleted', []))} ไฟล์")
            ok(all(not os.path.exists(os.path.join(out, f)) for f in files_both), "both: ไฟล์วิดีโอทุกไฟล์ของงานถูกลบ")
            ok(not os.path.exists(os.path.join(out, stem + ".png")) and not os.path.exists(os.path.join(out, stem + ".json")),
               "both: ภาพปก .png และเมตา .json ชื่อเดียวกันถูกลบด้วย")
            async with s.get(f"{base}/api/jobs") as r:
                ok(j_both["id"] not in [j["id"] for j in await r.json()], "both: งานออกจากประวัติ")
            ok(j_both["id"] not in [j["id"] for j in json.load(open(os.path.join(out, "_jobs.json")))], "both: _jobs.json อัปเดตแล้ว")
            # both (ไฟล์เดี่ยวจาก Dashboard)
            async with s.get(f"{base}/api/dashboard") as r:
                rec = (await r.json())["recent"]
            one = rec[0]["path"]
            async with s.post(f"{base}/api/history/delete", json={"mode": "both", "file": one}) as r:
                ok(r.status == 200 and not os.path.exists(os.path.join(out, one)), f"both: ลบไฟล์เดี่ยว {one}")
            async with s.get(f"{base}/api/jobs") as r:
                ok(all(one not in json.dumps(j) for j in await r.json()), "ประวัติงานไม่อ้างถึงไฟล์ที่ถูกลบแล้ว")
            # แสดงที่ซ่อนกลับมา
            async with s.post(f"{base}/api/history/unhide", json={}) as r:
                ok((await r.json())["restored"] >= 1, "unhide: คืนการ์ดที่ซ่อน")
            async with s.get(f"{base}/api/jobs") as r:
                ok(j_ui["id"] in [j["id"] for j in await r.json()], "unhide: การ์ดกลับมาแสดง")

            # ---------------- ⌨ คีย์ลัด Prompt
            async with s.get(f"{base}/api/chips") as r:
                ch = await r.json()
            labels = [c["label"] for c in ch["chips"]]
            ok(len(labels) >= 31 and {"Slow Pan", "No Music", "Zoom Out", "Orbit / 360 Shot", "Shallow Depth of Field",
                                       "Neon Cyberpunk", "Dutch Angle"} <= set(labels), f"คีย์ลัดเริ่มต้นครบ ({len(labels)} ปุ่ม)")
            gid = next(c["id"] for c in ch["chips"] if c["label"] == "Golden Hour")
            for _ in range(3):
                await s.post(f"{base}/api/chips/use", json={"id": gid})
            async with s.post(f"{base}/api/chips/sync", json={"usage": {gid: {"usageCount": 1, "lastUsed": 1}, "d:zoom out": {"usageCount": 7, "lastUsed": 5}}}) as r:
                ch = await r.json()
            u = {c["label"]: c["usageCount"] for c in ch["chips"]}
            ok(u["Golden Hour"] == 3 and u["Zoom Out"] == 7, "สถิติ: นับจากการกด + รวมจาก localStorage แบบค่าสูงสุด (ไม่บวกซ้ำ)")
            pc = json.load(open(os.path.join(work, "prompt_chips.json")))
            ok(pc["usage"][gid]["usageCount"] == 3 and pc["usage"][gid]["lastUsed"] > 1000, "สถิติบันทึกลง prompt_chips.json (usageCount + lastUsed)")
            async with s.post(f"{base}/api/chips/custom", json={"label": "Rain Window", "text": "raindrops on the window"}) as r:
                ch = await r.json()
            mine = [c for c in ch["chips"] if c["custom"]]
            ok(r.status == 200 and mine and mine[0]["label"] == "Rain Window", "เพิ่มพรีเซตเองได้")
            async with s.post(f"{base}/api/chips/custom", json={"label": "", "text": "x"}) as r:
                ok(r.status == 400, "พรีเซตไม่มีชื่อ → 400")
            async with s.post(f"{base}/api/chips/remove", json={"id": mine[0]["id"]}) as r:
                ok(not [c for c in (await r.json())["chips"] if c["custom"]], "ลบพรีเซตของฉันได้")
            async with s.post(f"{base}/api/chips/remove", json={"id": gid}) as r:
                ch = await r.json()
            ok(next(c for c in ch["chips"] if c["id"] == gid)["hidden"] and ch["hidden"] == 1, "ซ่อนปุ่มเริ่มต้นได้")
            async with s.post(f"{base}/api/chips/restore", json={}) as r:
                ok((await r.json())["hidden"] == 0, "คืนปุ่มเริ่มต้นที่ซ่อนได้")

            # ---------------- v2.7 · Pipeline Stepper + 🎥 V2V (Wan VACE) + V2I คีย์เฟรม + ส่งผลงานไปเป็นไฟล์อ้างอิง
            ok(next(p for p in st["presets"] if p["key"] == "wan21_vace_1_3b_v2v")["caps"].get("v2v") is True,
               "api/state: preset V2V มี caps.v2v")
            refd = os.path.join(work, "refmods")
            shutil.copy(sample, os.path.join(refd, "dance.mp4"))
            v2v_req = {"preset": "wan21_vace_1_3b_v2v", "name": "clone", "width": 864, "height": 480, "seed": 11,
                       "shots": [{"prompt": "a silver knight dancing || extra beat", "seconds": 30}, {"prompt": "ignored"}],
                       "control": {"video": "dance.mp4", "type": "canny", "strength": 0.9}}
            async with s.post(f"{base}/api/jobs", json=dict(v2v_req, control={})) as r:
                ok(r.status == 400 and "วิดีโอต้นแบบ" in (await r.json())["error"], "V2V ไม่มีวิดีโอต้นแบบ → 400")
            n_before = len(fake.prompts)
            async with s.post(f"{base}/api/jobs", json=v2v_req) as r:
                jv = await r.json()
            ok(jv["phase"] == "prepare" and "upscale" in jv["phase_skip"] and jv["shots"] == 1, "V2V: รับงาน 1 ช็อต เริ่มที่ขั้นเตรียมระบบ")
            jv = await wait_job(s, base, jv["id"])
            ok(jv["status"] == "done", f"V2V: เรนเดอร์ผ่าน ({jv.get('error')})")
            ok(jv["phase"] == "save" and jv["phase_done"] == ["prepare", "shots", "render", "save"],
               f"Pipeline: ผ่านครบทุกขั้น ข้ามอัปสเกล ({jv['phase_done']})")
            pv = list(fake.prompts.values())[n_before]
            lat = next(n for n in pv.values() if n["class_type"] == "WanVaceToVideo")["inputs"]
            lv = next(n for n in pv.values() if n["class_type"] == "LoadVideo")["inputs"]["file"]
            ok(pv[lat["control_video"][0]]["class_type"] == "Canny" and lat["strength"] == 0.9 and lat["length"] == 161,
               "V2V: ต่อ Canny เข้า WanVaceToVideo · ความยาวถูกจำกัด 10 วิ (161 เฟรม)")
            ok(lv.startswith("_v2v/") and os.path.isfile(os.path.join(refd, lv)) and "||" not in json.dumps(pv),
               "V2V: แปลงวิดีโอต้นแบบเป็น 16 fps ลง refmods/_v2v/ และตัดตัวคั่น || ออก")
            ok("_v2v" not in json.dumps((await (await s.get(f"{base}/api/state")).json())["media"]),
               "ไฟล์ _v2v/ ไม่โผล่ในรายการไฟล์อ้างอิง")
            async with s.get(f"{base}/api/jobs/{jv['id']}") as r:
                ok("eta_s" in await r.json(), "api/jobs/{id} มี eta_s สำหรับ Pipeline Stepper")
            async with s.get(f"{base}/api/jobs") as r:
                lst = await r.json()
            ok(next(j for j in lst if j["id"] == jv["id"])["prompt"].startswith("a silver knight"), "api/jobs มี prompt ย่อสำหรับคลังผลงาน")
            async with s.post(f"{base}/api/v2i/keyframes", json={"video": "dance.mp4", "n": 3}) as r:
                kf = await r.json()
            ok(r.status == 200 and len(kf["frames"]) == 3 and all(os.path.isfile(os.path.join(refd, f["name"])) for f in kf["frames"])
               and all(f["name"] in kf["media"]["images"] for f in kf["frames"]), "V2I: ดึงคีย์เฟรม 3 ภาพลง refmods/keyframes/")
            async with s.post(f"{base}/api/v2i/keyframes", json={"video": "../outputs/_jobs.json"}) as r:
                ok(r.status == 404, "V2I: ไฟล์นอก refmods / ไม่ใช่วิดีโอ → 404")
            vid = next(i["path"] for i in (await (await s.get(f"{base}/api/outputs?limit=50")).json())["items"] if i["path"].endswith(".mp4"))
            async with s.post(f"{base}/api/outputs/to-ref", json={"file": vid}) as r:
                tr = await r.json()
            ok(r.status == 200 and tr["name"] == "outputs/" + os.path.basename(vid) and tr["name"] in tr["media"]["videos"],
               "ส่งผลงานใน outputs/ ไปเป็นวิดีโอต้นแบบ (refmods/outputs/)")
            for bad in ("../hidden_history.json", "/etc/passwd", "_jobs.json"):
                async with s.post(f"{base}/api/outputs/to-ref", json={"file": bad}) as r:
                    ok(r.status == 404, f"to-ref นอก outputs / ไม่ใช่สื่อ ถูกปฏิเสธ: {bad}")
            async with s.post(f"{base}/api/ai/split", json={"script": "x", "lock_image": tr["name"]}) as r:
                ok(r.status == 400, "แตก Storyboard แบบล็อกภาพ: ไม่มีคีย์ Gemini → 400 ไม่ล่ม")

            # ---------------- v2.8 · Upscale Image + ลบไฟล์ refmods + รวมสตอรี่บอร์ดเป็น 1 MP4 + AI Fix Shot
            img_rel = "still_test.png"
            subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=200x120", "-frames:v", "1",
                            os.path.join(out, img_rel)], check=True)
            async with s.get(f"{base}/api/upscale/sources", params={"kind": "image"}) as r:
                srcs = [x["file"] for x in (await r.json())["files"]]
            ok(img_rel in srcs and not any(x.endswith(".mp4") for x in srcs), "Upscale Image: รายการเฉพาะภาพนิ่งใน outputs/")
            async with s.get(f"{base}/api/upscale/probe", params={"file": img_rel}) as r:
                pr = await r.json()
            ok(pr["image"] and set(pr["targets"]) == {"seedvr2", "ultrasharp"} and pr["targets"]["ultrasharp"]["size"] == [800, 480]
               and pr["targets"]["ultrasharp"]["name"].endswith(".png"),
               "probe ภาพนิ่ง: เฉพาะสูตรที่รองรับภาพ, UltraSharp ×4, นามสกุล .png")
            async with s.post(f"{base}/api/upscale", json={"files": [img_rel], "upscale": "flashvsr"}) as r:
                ok(r.status == 400 and "ภาพนิ่ง" in (await r.json())["error"], "Upscale Image: สูตรที่ไม่รองรับภาพ → 400")
            n0 = len(fake.prompts)
            async with s.post(f"{base}/api/upscale", json={"files": [img_rel], "upscale": "ultrasharp", "name": "upscale_img"}) as r:
                ij = await wait_job(s, base, (await r.json())["id"])
            iwf = list(fake.prompts.values())[n0]
            cts = sorted(n["class_type"] for n in iwf.values())
            ok(ij["status"] == "done" and "LoadImage" in cts and "SaveImage" in cts and "LoadVideo" not in cts
               and any(n["class_type"] == "LoadImage" and n["inputs"]["image"] == img_rel + " [output]" for n in iwf.values()),
               f"Upscale Image ส่ง workflow ภาพนิ่ง LoadImage → UltraSharp → SaveImage ({ij.get('error')})")
            upn = ij["results"][0]["upscaled"]["filename"]
            ok(upn.startswith("still_test_UP-4x_UltraSharp") and upn.endswith(".png") and os.path.exists(os.path.join(out, upn)),
               f"Upscale Image บันทึกใน outputs/ ชื่อ {{ภาพเดิม}}_UP-4x_UltraSharp.png ({upn})")
            async with s.post(f"{base}/api/upscale", json={"files": [img_rel], "upscale": "seedvr2"}) as r:
                ij2 = await wait_job(s, base, (await r.json())["id"])
            ok(ij2["status"] == "done" and ij2["results"][0]["upscaled"]["filename"].endswith(".png"), "Upscale Image ด้วย SeedVR2 ได้")
            # 🗑 ลบไฟล์ใน refmods/
            open(os.path.join(refd, "to_delete.png"), "wb").write(PNG)
            async with s.post(f"{base}/api/delete_refmod", json={"file": "../outputs/" + img_rel}) as r:
                ok(r.status == 400 and os.path.exists(os.path.join(out, img_rel)), "delete_refmod กันลบนอก refmods/")
            async with s.post(f"{base}/api/delete_refmod", json={"file": "to_delete.png"}) as r:
                dj = await r.json()
            ok(r.status == 200 and not os.path.exists(os.path.join(refd, "to_delete.png")) and "to_delete.png" not in dj["media"]["images"],
               "delete_refmod ลบไฟล์ใน refmods/ แล้วคืนรายการใหม่")
            async with s.post(f"{base}/api/delete_refmod", json={"file": "to_delete.png"}) as r:
                ok(r.status == 404, "delete_refmod ไฟล์ที่ไม่มี → 404")
            # v2.23 คลัง Asset: ลบ = ถังขยะ (กู้คืนได้) + .meta.json
            ok(dj.get("trashed", "").endswith("__to_delete.png"), "delete_refmod ย้ายไปถังขยะ (_System/trash/refmods/)")
            async with s.get(f"{base}/api/assets/trash") as r:
                tj = await r.json()
            ok(r.status == 200 and [x["file"] for x in tj["items"]] == ["to_delete.png"], "GET /api/assets/trash")
            async with s.post(f"{base}/api/assets/restore", json={"name": dj["trashed"]}) as r:
                rj = await r.json()
            ok(r.status == 200 and rj["file"] == "to_delete.png" and os.path.isfile(os.path.join(refd, "to_delete.png"))
               and "to_delete.png" in rj["media"]["images"], "POST /api/assets/restore กลับที่เดิม")
            async with s.post(f"{base}/api/assets/restore", json={"name": dj["trashed"]}) as r:
                ok(r.status == 404, "restore ซ้ำ → 404")
            async with s.post(f"{base}/api/assets/restore", json={"name": "../x"}) as r:
                ok(r.status == 400, "restore ชื่อไม่ถูกต้อง → 400")
            async with s.post(f"{base}/api/assets/meta", json={"file": "to_delete.png", "kind": "prop", "tags": "#umbrella, red", "scope": "mv01"}) as r:
                mj = await r.json()
            ok(r.status == 200 and mj["meta"] == {"kind": "prop", "scope": "mv01", "tags": ["umbrella", "red"]}
               and os.path.isfile(os.path.join(refd, "to_delete.png.meta.json")), "POST /api/assets/meta เขียน .meta.json")
            async with s.post(f"{base}/api/assets/meta", json={"file": "to_delete.png", "kind": "monster"}) as r:
                ok(r.status == 400, "meta kind ไม่รู้จัก → 400")
            async with s.post(f"{base}/api/assets/meta", json={"file": "../outputs/" + img_rel, "tags": "x"}) as r:
                ok(r.status == 404, "meta นอก refmods/ → 404")
            async with s.get(f"{base}/api/assets") as r:
                aj = await r.json()
            it = next((x for x in aj["items"] if x["file"] == "to_delete.png"), {})
            ok(r.status == 200 and it.get("type") == "image" and it.get("meta", {}).get("kind") == "prop" and aj["trash"] == 0
               and "character" in aj["kinds"] and not any(x["file"].endswith(".json") for x in aj["items"]),
               "GET /api/assets: ไฟล์ + meta + จำนวนในถังขยะ (ไม่มี .meta.json ในรายการ)")
            async with s.get(f"{base}/api/refs") as r:
                ok(not any(f.endswith(".json") for f in (await r.json())["images"]), "/api/refs เดิมไม่เห็น .meta.json")
            # 🗑 ลบไฟล์ใน outputs/ (จากหน้าต่างโฟลเดอร์ → ลบถาวร)
            async with s.post(f"{base}/api/history/delete", json={"file": upn, "mode": "both"}) as r:
                ok(r.status == 200 and not os.path.exists(os.path.join(out, upn)), "ลบไฟล์ใน outputs/ ถาวร")
            # 🎬 รวมสตอรี่บอร์ดเป็น 1 MP4 (คลิปขนาดต่างกัน + บางคลิปไม่มีเสียง)
            subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=320x180:rate=24", "-t", "1",
                            "-pix_fmt", "yuv420p", os.path.join(out, "sb_b.mp4")], check=True)
            async with s.post(f"{base}/api/story/concat", json={"files": [src_rel, "sb_b.mp4"], "name": "my story"}) as r:
                cj = await r.json()
            ok(r.status == 200 and cj["file"].startswith("story/my_story_") and cj["file"].endswith("_FULL_160x96.mp4")
               and os.path.exists(os.path.join(out, cj["file"])) and cj["shots"] == 2,
               f"รวมสตอรี่บอร์ดเป็น 1 MP4 ใน outputs/story/ ({cj.get('error') or cj.get('file')})")
            ok(abs((cj.get("seconds") or 0) - (server._media_duration(os.path.join(out, src_rel)) + 1)) < 0.5,
               f"ความยาวไฟล์รวม = ผลรวมทุกช็อต ({cj.get('seconds')})")
            # ---------------- v2.24 (v3 P6) DrivePaths + Finalize → Projects/<id>/06_Final/
            st_root = os.path.join(tmp, "RMB_Studio")
            os.makedirs(os.path.join(st_root, "Projects", "20261215_Demo"))
            old_st = os.environ.get("RMB_STUDIO_ROOT")
            os.environ["RMB_STUDIO_ROOT"] = st_root
            try:
                async with s.get(f"{base}/api/paths?project=20261215_Demo") as r:
                    pj = await r.json()
                ok(r.status == 200 and pj["root"] == st_root and pj["source"] == "env:RMB_STUDIO_ROOT" and pj["renamed"]
                   and pj["roles"]["gallery"]["path"].endswith("02_Gallery_Global") and pj["project"]["roles"]["project"]["exists"]
                   and not pj["project"]["roles"]["final"]["exists"] and pj["work"]["outputs"]["path"] == out,
                   "GET /api/paths: บทบาท + มีอยู่จริงไหม (ไม่สร้างโฟลเดอร์)")
                async with s.get(f"{base}/api/paths?project=../x") as r:
                    ok(r.status == 400, "/api/paths project ไม่ถูกต้อง → 400")
                fin = {"project": "20261215_Demo", "files": [{"file": cj["file"]}, {"file": src_rel, "source": "i2v", "take": 1}]}
                async with s.post(f"{base}/api/finalize", json=fin) as r:
                    fj = await r.json()
                fd = os.path.join(st_root, "Projects", "20261215_Demo", "06_Final")
                names = [x["name"] for x in fj.get("files", [])]
                p0, p1 = (naming.parse_structured(n) for n in names) if len(names) == 2 else (None, None)
                ok(r.status == 200 and p0 and p1 and p0["source"] == "story" and p0["take"] == "full" and p0["project"] == "Demo"
                   and p1["source"] == "i2v" and p1["take"] == "B" and p1["res"] == "480p" and all(os.path.isfile(os.path.join(fd, n)) for n in names)
                   and os.path.isfile(os.path.join(out, cj["file"])) and not any(f.endswith(".part") for f in os.listdir(fd)),
                   f"Finalize → 06_Final/ ชื่อแบบมีโครงสร้าง ไฟล์เดิมยังอยู่ ({', '.join(names)})")
                async with s.post(f"{base}/api/finalize", json=fin) as r:
                    fj2 = await r.json()
                ok(r.status == 200 and all(x["skipped"] for x in fj2["files"]) and len(os.listdir(fd)) == 2, "Finalize ซ้ำ = ข้าม (ไม่มีไฟล์ซ้ำ)")
                async with s.post(f"{base}/api/finalize", json={"project": "manual_drama", "files": [cj["file"]]}) as r:
                    ok(r.status == 404 and (await r.json()).get("missing"), "โปรเจกต์ที่ไม่มีบน Drive → 404 (ไม่สร้างเอง)")
                async with s.post(f"{base}/api/finalize", json={"project": "manual_drama", "files": [cj["file"]], "create": True}) as r:
                    ok(r.status == 200 and os.path.isdir(os.path.join(st_root, "Projects", "manual_drama", "06_Final"))
                       and not os.path.exists(os.path.join(st_root, "Projects", "manual_drama", "manifest.json")),
                       "create: true → สร้าง Projects/manual_drama/06_Final/ (ไม่มี manifest = AutoFlow ไม่เห็น)")
                for bad, code in (({"project": "x", "files": ["../../etc/passwd"], "create": True}, 404), ({"project": "../x", "files": [cj["file"]]}, 400),
                                  ({"project": "20261215_Demo", "files": []}, 400)):
                    async with s.post(f"{base}/api/finalize", json=bad) as r:
                        ok(r.status == code, f"Finalize ปฏิเสธ {bad} → {code}")
            finally:
                if old_st is None:
                    os.environ.pop("RMB_STUDIO_ROOT", None)
                else:
                    os.environ["RMB_STUDIO_ROOT"] = old_st
            # ---------------- v2.25 (v3 P6.5) 🧬 Clone Mode (Auto-Slice V2V)
            rdir = os.path.join(work, "refmods")
            subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=320x180:rate=24",
                            "-f", "lavfi", "-i", "sine=frequency=330", "-t", "13", "-pix_fmt", "yuv420p", "-c:a", "aac",
                            "-shortest", os.path.join(rdir, "dance.mp4")], check=True)
            for nm in ("face_cl.png", "sword.png", "field.png"):
                with open(os.path.join(rdir, nm), "wb") as fh:
                    fh.write(PNG)
            async with s.post(f"{base}/api/clone/plan", json={"source": "dance.mp4", "face": ""}) as r:
                ok(r.status == 400, "Clone: โหมด H3 ไม่มีภาพหน้า → 400")
            async with s.post(f"{base}/api/clone/plan", json={"source": "../../etc/passwd", "face": "face_cl.png"}) as r:
                ok(r.status == 400, "Clone: วิดีโอนอก refmods/ → 400")
            async with s.post(f"{base}/api/clone/plan", json={"source": "dance.mp4", "face": "face_cl.png", "name": "dance"}) as r:
                cp = await r.json()
            cid = cp.get("id")
            spans = [round(c["end"] - c["start"], 1) for c in cp.get("chunks", [])]
            ok(r.status == 200 and spans == [6.0, 6.0, 1.0] and cp["size"] == [864, 480]
               and [c["file"].split("/")[-1] for c in cp["chunks"]] == ["chunk_01.mp4", "chunk_02.mp4", "chunk_03.mp4"]
               and all(os.path.isfile(os.path.join(rdir, c["file"])) for c in cp["chunks"]),
               f"Clone: 13 วิ → 6+6+1 (เก็บชิ้นท้าย) chunk_0N.mp4 864×480 ({spans})")
            cdur = server._media_duration(os.path.join(rdir, cp["chunks"][0]["file"]))
            ok(cdur and abs(cdur - 6) < 0.2 and naming.probe(os.path.join(rdir, cp["chunks"][0]["file"])) == (864, 480),
               f"Clone: ไฟล์ชิ้นยาว 6 วิ ครอป 864×480 ({cdur})")
            ok([c["chain_on"] for c in cp["chunks"]] == [False, True, True], "Clone: Chain Last Frame เปิดตั้งต้นตั้งแต่ชิ้นที่ 2")
            ok("<Video 1>" in cp["chunks"][0]["effective_prompt"] and "<Picture 2>" not in cp["chunks"][0]["effective_prompt"],
               "Clone: พรอมต์ตั้งต้น = โคลนการเคลื่อนไหว <Video 1> + หน้า <Picture 1> (ยังไม่มี Prop/ฉาก)")
            upd = {"id": cid, "global": {"prompt": "replace the knife with a samurai sword, warm film tone",
                                         "refs": {"prop": "sword.png", "background": "field.png"}},
                   "chunks": [{"i": 1, "prompt_override": "close-up, slow spin", "refs_override": {"background": ""}},
                              {"i": 2, "chain": False}]}
            async with s.post(f"{base}/api/clone/update", json=upd) as r:
                cu = await r.json()
            c0, c1 = cu["chunks"][0], cu["chunks"][1]
            ok(r.status == 200 and c0["effective_prompt"].endswith("warm film tone") and "<Picture 2> is the key prop" in c0["effective_prompt"]
               and "match <Picture 3>" in c0["effective_prompt"] and c0["effective_refs"] == {"prop": "sword.png", "background": "field.png"},
               "Clone Global: พรอมต์รวมต่อท้ายทุกชิ้น + Prop <Picture 2> + ฉาก <Picture 3>")
            ok(c1["effective_refs"] == {"prop": "sword.png"} and "close-up, slow spin" in c1["effective_prompt"]
               and "<Picture 3>" not in c1["effective_prompt"] and c1["effective_prompt"].endswith("warm film tone")
               and cu["chunks"][2]["chain_on"] is False and cu["global"]["refs"]["background"] == "field.png",
               "Clone ชิ้น 2: override พรอมต์/ปิดภาพฉากเฉพาะชิ้น · Global ไม่เปลี่ยน · ปิด Chain ชิ้น 3 ได้")
            async with s.post(f"{base}/api/clone/update", json={"id": cid, "global": {"refs": {"prop": "../x.png"}}}) as r:
                ok(r.status == 400, "Clone: ภาพนอก refmods/ → 400")
            async with s.post(f"{base}/api/clone/join", json={"id": cid}) as r:
                ok(r.status == 400, "Clone Join ก่อนเรนเดอร์ครบ → 400")
            async with s.post(f"{base}/api/clone/render", json={"id": cid, "chunks": "all"}) as r:
                cr = await r.json()
            ok(r.status == 200 and [j["chunk"] for j in cr["jobs"]] == [0, 1, 2] and cr["jobs"][1].get("waiting")
               and cr["jobs"][0]["job"] and cr["jobs"][2]["job"],
               "Clone Render all: ชิ้น 1 และ 3 (ปิด Chain) เข้าคิวทันที · ชิ้น 2 รอเฟรมสุดท้ายของชิ้น 1")
            j0 = await wait_job(s, base, cr["jobs"][0]["job"])
            async with s.get(f"{base}/api/jobs/{cr['jobs'][0]['job']}") as r:
                jd = await r.json()
            ok(j0["status"] == "done" and jd.get("shots") == 1 and any("ล้าง VRAM" in x for x in jd.get("log", [])),
               "Clone: 1 ชิ้น = 1 งาน 1 ช็อต + ล้าง VRAM หลังจบชิ้น (กติกา L4)")
            plan = None
            for _ in range(100):
                async with s.get(f"{base}/api/clone/plan?id={cid}") as r:
                    plan = await r.json()
                if all(c["take"] is not None for c in plan["chunks"]):
                    break
                await asyncio.sleep(0.3)
            t1 = plan["chunks"][1]["takes"][-1]
            ok(all(c["take"] is not None for c in plan["chunks"]) and t1["chained"] and t1["job"],
               "Clone: ตัวส่งงานเบื้องหลังส่งชิ้น 2 พร้อมเฟรมสุดท้ายของชิ้น 1 เมื่อชิ้น 1 เสร็จ")
            ok(any(f.startswith("last_") and f.endswith(".png") for f in os.listdir(os.path.join(rdir, "_clone", cid))),
               "Clone: เฟรมสุดท้าย → refmods/_clone/<id>/last_NN.png")
            async with s.post(f"{base}/api/clone/render", json={"id": cid, "chunks": [2], "seed": 77}) as r:
                rr = await r.json()
            ok(r.status == 200 and len(rr["jobs"]) == 1 and rr["jobs"][0]["chunk"] == 2 and not rr["jobs"][0].get("waiting"),
               "Clone Re-roll ชิ้นเดียว (ชิ้น 3)")
            await wait_job(s, base, rr["jobs"][0]["job"])
            async with s.get(f"{base}/api/clone/plan?id={cid}") as r:
                plan = await r.json()
            ok(len(plan["chunks"][2]["takes"]) == 2 and plan["chunks"][2]["take"] == 1 and len(plan["chunks"][0]["takes"]) == 1
               and plan["global"]["prompt"].startswith("replace the knife") and plan["chunks"][2]["takes"][1]["seed"] == 77,
               "Clone Re-roll: ชิ้น 3 ได้ Take B · ชิ้นอื่นและ Global ไม่เปลี่ยน")
            async with s.post(f"{base}/api/clone/update", json={"id": cid, "chunks": [{"i": 2, "selected": 0}]}) as r:
                ok((await r.json())["chunks"][2]["take"] == 0, "Clone: เลือก Take A ของชิ้น 3 กลับได้")
            async with s.post(f"{base}/api/clone/upscale", json={"id": cid, "chunks": [0], "upscale": "ultrasharp"}) as r:
                cuj = await r.json()
            ok(r.status == 200 and len(cuj["jobs"]) == 1, "Clone Upscale: เลือกเฉพาะชิ้น 1 (Manual Gate)")
            await wait_job(s, base, cuj["jobs"][0]["job"])
            async with s.get(f"{base}/api/clone/plan?id={cid}") as r:
                plan = await r.json()
            ok(plan["chunks"][0]["takes"][0].get("upscaled") and not plan["chunks"][1]["takes"][-1].get("upscaled"),
               "Clone Upscale: ไฟล์ Upscale ผูกกับ Take ของชิ้น 1 เท่านั้น")
            async with s.post(f"{base}/api/clone/zip", json={"id": cid}) as r:
                zj = await r.json()
            import zipfile
            with zipfile.ZipFile(os.path.join(out, zj["file"])) as z:
                zn = sorted(z.namelist())
            ok(r.status == 200 and zj["chunks"] == 3 and zn[0].startswith("chunk_01_A_up") and zn[2].startswith("chunk_03_A"),
               f"Clone Download Individual Chunks → ZIP ({zn})")
            async with s.post(f"{base}/api/clone/join", json={"id": cid}) as r:
                jj = await r.json()
            ok(r.status == 200 and jj["file"].startswith("clone/") and jj["audio"] == "source" and not jj.get("warning")
               and os.path.isfile(os.path.join(out, jj["file"])) and jj["plan"]["joined"]["file"] == jj["file"],
               f"Clone Export Joined MP4 → outputs/clone/ + เสียงต้นฉบับ ({jj.get('seconds')} วิ)")
            async with s.get(f"{base}/api/clone/plans") as r:
                pl = await r.json()
            ok(pl["plans"][0]["id"] == cid and pl["plans"][0]["done"] == 3 and pl["plans"][0]["joined"] == jj["file"],
               "GET /api/clone/plans: สรุปแผน")
            async with s.get(f"{base}/api/clone/plan?id=nope") as r:
                ok(r.status == 404, "Clone: ไม่พบแผน → 404")
            # ---------------- v2.27 (v3 P6.6) 🎤 MV / Concert Mode
            song = os.path.join(rdir, "song.wav")
            subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=90:duration=6",
                            "-f", "lavfi", "-i", "sine=frequency=1000:duration=8", "-filter_complex",
                            "[0:a]volume=0.05[q];[1:a]volume=0.9[l];[q][l]concat=n=2:v=0:a=1", "-ar", "48000", song], check=True)
            async with s.post(f"{base}/api/clone/plan", json={"kind": "mv", "song": "song.wav", "chars": []}) as r:
                ok(r.status == 400, "MV: ไม่มีตัวละคร → 400")
            async with s.post(f"{base}/api/clone/plan", json={"kind": "mv", "song": "dance.mp4", "chars": ["face_cl.png"]}) as r:
                ok(r.status == 400, "MV: ต้องเป็นไฟล์เสียง → 400")
            async with s.post(f"{base}/api/clone/plan", json={"kind": "mv", "song": "song.wav", "chars": ["face_cl.png"],
                                                             "theme": "night concert, neon"}) as r:
                mv = await r.json()
            mid = mv.get("id")
            ok(r.status == 200 and mv["kind"] == "mv" and [round(c["end"] - c["start"], 1) for c in mv["chunks"]] == [6.0, 6.0, 2.0]
               and mv["chunks"][0]["file"].endswith("audio_6s/chunk_01.wav") and all(os.path.isfile(os.path.join(rdir, c["file"])) for c in mv["chunks"])
               and server._media_duration(os.path.join(rdir, mv["chunks"][1]["file"])) == 6.0,
               "MV: เพลง 14 วิ → audio_6s/chunk_01..03.wav (6+6+2)")
            ok([c["shot"] for c in mv["chunks"]] == ["broll", "vocal", "vocal"] and mv["chunks"][0]["level"] < mv["chunks"][1]["level"],
               f"MV: เดาชนิดช็อตจากความดังช่วงเสียงร้อง {[(c['shot'], c['level']) for c in mv['chunks']]}")
            ok([c["chain_on"] for c in mv["chunks"]] == [False, False, False], "MV: Chain Last Frame ปิดตั้งต้น (ตัดภาพนักร้อง ↔ คนดู)")
            v1, b0 = mv["chunks"][1]["effective_prompt"], mv["chunks"][0]["effective_prompt"]
            ok("<Audio 1>" in v1 and "lip-sync" in v1 and v1.endswith("night concert, neon") and "<Audio 1>" not in b0 and "crowd" in b0,
               "MV: vocal = <Picture 1> ลิปซิงก์ <Audio 1> · broll = เวที / คนดู · ธีมต่อท้ายทุกชิ้น")
            async with s.post(f"{base}/api/clone/update", json={"id": mid, "chunks": [{"i": 2, "shot": "broll"}]}) as r:
                mu = await r.json()
            ok(mu["chunks"][2]["shot"] == "broll" and mu["chunks"][2]["shot_auto"] == "vocal", "MV: สลับชนิดช็อตเองได้ (จำค่าที่ระบบเดาไว้)")
            async with s.post(f"{base}/api/clone/update", json={"id": mid, "chunks": [{"i": 0, "shot": "solo"}]}) as r:
                ok(r.status == 400, "MV: ชนิดช็อตอื่น → 400")
            async with s.post(f"{base}/api/clone/render", json={"id": mid, "chunks": "all"}) as r:
                mr = await r.json()
            ok(r.status == 200 and all(j["job"] and not j.get("waiting") for j in mr["jobs"]), "MV: เรนเดอร์ทุกชิ้นเข้าคิวทันที (ไม่ต่อเฟรม)")
            for j in mr["jobs"]:
                await wait_job(s, base, j["job"])
            async with s.get(f"{base}/api/jobs/{mr['jobs'][1]['job']}") as r:
                jv = await r.json()
            ok(jv["status"] == "done" and any("ล้าง VRAM" in x for x in jv.get("log", [])), "MV: ชิ้น vocal เรนเดอร์ + ล้าง VRAM หลังจบ")
            async with s.post(f"{base}/api/clone/upscale", json={"id": mid, "chunks": [0, 1], "upscale": "smart"}) as r:
                mup = await r.json()
            ok(r.status == 200 and [j["upscale"] for j in mup["jobs"]] == ["flashvsr", "seedvr2"],
               "MV Smart Upscale: broll → FlashVSR · vocal → SeedVR2")
            for j in mup["jobs"]:
                await wait_job(s, base, j["job"])
            async with s.post(f"{base}/api/clone/join", json={"id": mid}) as r:
                mj = await r.json()
            ok(r.status == 200 and mj["audio"] == "source" and not mj.get("warning") and os.path.isfile(os.path.join(out, mj["file"])),
               f"MV Export MP4 + เสียง master ทั้งเพลง ({mj.get('file')})")
            async with s.get(f"{base}/api/clone/plans") as r:
                pls = {p["id"]: p for p in (await r.json())["plans"]}
            ok(pls[mid]["kind"] == "mv" and pls[mid]["vocal"] == 1 and pls[cid]["kind"] == "clone", "plans: แยกชนิด clone / mv")
            # ---------------- v2.26 (v3 P6.7) Before / After Pro: สูตร + เทียบค่า + Export
            fa, fb = plan["chunks"][2]["takes"][0]["file"], plan["chunks"][2]["takes"][1]["file"]
            async with s.get(f"{base}/api/recipe", params={"file": fa, "b": fb}) as r:
                rc = await r.json()
            ra, rb = rc.get("a", {}), rc.get("b", {})
            dk = {d["key"]: d for d in rc.get("diff", [])}
            ok(r.status == 200 and ra["job"] and ra["preset"] == "h3_ref2va_singularity_turbo" and ra["model"] == "MiniMax H3 Ref2VA"
               and ra["steps"] == 4 and ra["sampler"] == "res_multistep" and rb["seed"] == 77 and ra["resolution"]
               and ra["badge"].startswith("steps 4 | res_multistep | MiniMax H3 Ref2VA |") and ra["rerunnable"],
               f"GET /api/recipe: สูตรจากประวัติงาน ({ra.get('badge')})")
            ok(not dk["seed"]["same"] and dk["steps"]["same"] and dk["model"]["same"], "Recipe diff: seed ต่าง · steps / model เหมือน")
            async with s.get(f"{base}/api/recipe", params={"file": "sb_c_missing.mp4"}) as r:
                ok(r.status == 404, "Recipe: ไม่พบไฟล์ → 404")
            async with s.get(f"{base}/api/recipe", params={"file": plan["chunks"][0]["takes"][0]["upscaled"]}) as r:
                ru = await r.json()
            ok(ru["upscale"] and ru["source"] == plan["chunks"][0]["takes"][0]["file"] and ru["job"],
               f"Recipe ของไฟล์ Upscale: สูตรต้นฉบับ + สูตร Upscale ({ru.get('upscale')})")
            for mode in ("sbs", "slider"):
                async with s.post(f"{base}/api/compare/export", json={"a": fa, "b": fb, "mode": mode, "pos": 40, "badges": True}) as r:
                    ce = await r.json()
                ok(r.status == 200 and ce["file"].startswith("compare/") and ce["badges"] and os.path.isfile(os.path.join(out, ce["file"]))
                   and naming.probe(os.path.join(out, ce["file"])) == tuple(ce["size"]),
                   f"Export วิดีโอเทียบ {mode} + ฝังป้าย → outputs/{ce.get('file')} {ce.get('size')}")
            sa = naming.probe(os.path.join(out, fa))
            ok(ce["size"][1] == sa[1] if sa[1] <= 1080 else True, "Slider: ขนาดเท่าคลิป A")
            async with s.post(f"{base}/api/compare/export", json={"a": fa, "b": "../../etc/passwd"}) as r:
                ok(r.status == 400, "Export: ไฟล์นอก outputs/ → 400")
            # ---------------- v2.15 Mini-Timeline: Trim In/Out (ไม่บังคับ)
            subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=320x180:rate=24",
                            "-f", "lavfi", "-i", "sine=frequency=500", "-t", "3", "-pix_fmt", "yuv420p", "-c:a", "aac",
                            "-shortest", os.path.join(out, "sb_c.mp4")], check=True)
            dc, db = server._media_duration(os.path.join(out, "sb_c.mp4")), server._media_duration(os.path.join(out, "sb_b.mp4"))
            async with s.post(f"{base}/api/story/concat", json={"files": ["sb_c.mp4", "sb_b.mp4"], "name": "trim0"}) as r:
                c0 = await r.json()
            async with s.post(f"{base}/api/story/concat", json={"files": ["sb_c.mp4", "sb_b.mp4"], "name": "trim0n",
                                                                "trims": [None, [0, None]]}) as r:
                c0n = await r.json()
            ok(c0n.get("trims") == [None, None] and abs(c0n["seconds"] - c0["seconds"]) < 0.05
               and abs(c0["seconds"] - (dc + db)) < 0.5,
               f"concat ไม่มี trim / trim เต็มคลิป = ผลเดิม ({c0.get('seconds')} = {c0n.get('seconds')})")
            async with s.post(f"{base}/api/story/concat", json={"files": ["sb_c.mp4", "sb_b.mp4"], "name": "trim1",
                                                                "trims": [[0.5, 2.5], {"in": 0.2}]}) as r:
                c1 = await r.json()
            ok(r.status == 200 and c1["trims"] == [[0.5, 2.5], [0.2, round(db, 3)]],
               f"concat รับ trim In/Out ต่อคลิป ({c1.get('trims')})")
            ok(abs(c1["seconds"] - (2.0 + db - 0.2)) < 0.25, f"ความยาวไฟล์รวมหลัง Trim = ผลรวมช่วงที่เลือก ({c1.get('seconds')} ≈ {2.0 + db - 0.2:.2f})")
            pr = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=codec_type", "-of", "csv=p=0",
                                 os.path.join(out, c1["file"])], capture_output=True, text=True)
            ok(sorted(pr.stdout.split()) == ["audio", "video"], "ไฟล์หลัง Trim ยังมีทั้งภาพและเสียง (คลิปเงียบเติมเสียงเงียบตามช่วงที่ตัด)")
            async with s.post(f"{base}/api/story/concat", json={"files": ["sb_c.mp4", "sb_b.mp4"], "trims": [[1.0, 1.1], None]}) as r:
                ok(r.status == 400, "Trim สั้นกว่า 0.2 วิ → 400")
            async with s.post(f"{base}/api/story/concat", json={"files": ["sb_c.mp4", "sb_b.mp4"], "trims": [["a", 2], None]}) as r:
                ok(r.status == 400, "Trim ไม่ใช่ตัวเลข → 400")
            ok(server.concat_trims([[0, 5], None, [1, 9]], [5.0, 3.0, 4.0]) == [None, None, (1.0, 4.0)]
               and server.concat_trims(None, [2.0]) == [None], "concat_trims: เต็มคลิป = None, Out เกินความยาว → ตัดที่ความยาวจริง")
            async with s.post(f"{base}/api/story/concat", json={"files": [src_rel]}) as r:
                ok(r.status == 400, "รวม MP4 ต้องมีอย่างน้อย 2 ช็อต")
            # v3 P4: Frame rate ตอน Export (ไม่บังคับ · ค่าอื่น = 24 เหมือนเดิม)
            def fps_of(rel):
                r = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v", "-show_entries", "stream=r_frame_rate",
                                    "-of", "csv=p=0", os.path.join(out, rel)], capture_output=True, text=True)
                return r.stdout.strip()
            async with s.post(f"{base}/api/story/concat", json={"files": ["sb_c.mp4", "sb_b.mp4"], "name": "fps30", "fps": 30}) as r:
                c30 = await r.json()
            async with s.post(f"{base}/api/story/concat", json={"files": ["sb_c.mp4", "sb_b.mp4"], "name": "fpsbad", "fps": 99}) as r:
                c99 = await r.json()
            ok(fps_of(c30["file"]) == "30/1" and fps_of(c99["file"]) == "24/1" and fps_of(c0["file"]) == "24/1",
               "concat fps: 30 ได้ 30 · ค่าอื่น / ไม่ส่ง = 24 เหมือนเดิม")
            async with s.post(f"{base}/api/story/concat", json={"files": [src_rel, "../x.mp4"]}) as r:
                ok(r.status == 404, "รวม MP4 กัน path traversal")
            async with s.post(f"{base}/api/ai/fix-shot", json={"prompt": "a cat", "instruction": "ให้ฝนตก"}) as r:
                ok(r.status == 400, "AI Fix Shot ไม่มีคีย์ → 400 พร้อมคำแนะนำ")
            async with s.post(f"{base}/api/translate", json={"text": ""}) as r:
                ok(r.status == 400, "แปลข้อความว่าง → 400 (ไม่เงียบ)")

            # ---------------- ล้างไฟล์ชั่วคราว
            tdir = os.path.join(tmp, "temp")
            os.makedirs(tdir, exist_ok=True)
            oldf, newf = os.path.join(tdir, "old_preview.png"), os.path.join(tdir, "new_preview.png")
            for f in (oldf, newf):
                open(f, "wb").write(b"x" * 2048)
            os.utime(oldf, (0, 0))
            part = os.path.join(out, "tts", ".stale.mp3.part")
            open(part, "wb").write(b"x")
            os.utime(part, (0, 0))
            res = server.janitor_once(srun.app["ctx"])
            ok(not os.path.exists(oldf) and os.path.exists(newf) and not os.path.exists(part) and res["removed"] >= 2,
               "ล้างไฟล์ชั่วคราวเก่า (ComfyUI/temp, .part) ไม่แตะไฟล์ใหม่")
            ok(not os.path.isdir(os.path.join(tempfile.gettempdir(), "rmb_concat"))
               or not os.listdir(os.path.join(tempfile.gettempdir(), "rmb_concat")), "ไม่มีไฟล์ต่อคลิปค้างใน /tmp หลังต่อ _FULL")
            # ---------------- v2.9 · ⚡ Draft Mode: ล้าง VRAM หลังทุกช็อต (โหมดปกติไม่ล้างระหว่างช็อต)
            f0 = fake.freed
            dreq = {"preset": "h3_ref2va_official_turbo", "name": "draft", "width": 864, "height": 480, "seed": 5,
                    "upscale": "off", "concat": False, "turbo": True, "free_vram_each_shot": True,
                    "shots": [{"prompt": "a", "seconds": 3}, {"prompt": "b", "seconds": 3}]}
            async with s.post(f"{base}/api/jobs", json=dreq) as r:
                dj = await wait_job(s, base, (await r.json())["id"])
            ok(dj["status"] == "done" and fake.freed - f0 == 2 and sum("ล้าง VRAM หลังจบช็อต" in x for x in dj["log"]) == 2,
               f"Draft Mode ล้าง VRAM หลังจบทุกช็อต ({fake.freed - f0} ครั้ง)")
            f0 = fake.freed
            dreq.pop("free_vram_each_shot")
            async with s.post(f"{base}/api/jobs", json=dreq) as r:
                dj = await wait_job(s, base, (await r.json())["id"])
            ok(dj["status"] == "done" and fake.freed == f0, "โหมดปกติไม่ล้าง VRAM ระหว่างช็อต (Manual เหมือนเดิม)")

            # ---------------- v2.9 · Take ของ Storyboard บน Drive (รูปแบบ takes[] ของ AutoFlow)
            async with s.get(f"{base}/api/story/takes?project=my story") as r:
                ok((await r.json())["shots"] == [], "story takes: ยังไม่มีไฟล์ → รายการว่าง")
            body = {"project": "my story", "shots": [
                {"sid": "abc123", "prompt": "a cat", "approved": True, "selected_take_id": "abc123_a2", "takes": [
                    {"take_id": "abc123_a1", "attempt": 1, "file_path": "x_s01.mp4", "seed": 1, "qc_status": "pending",
                     "created_at": "2026-12-17T00:00:00Z"},
                    {"take_id": "abc123_a2", "attempt": 2, "file_path": "x_s01b.mp4", "upscaled_path": "x_s01b_UP.mp4",
                     "seed": 2, "qc_status": "pass", "created_at": "2026-12-17T00:01:00Z"},
                    {"take_id": "bad", "attempt": 3, "file_path": "../../etc/passwd", "qc_status": "pass"}]},
                {"sid": "", "takes": []}]}
            async with s.post(f"{base}/api/story/takes", json=body) as r:
                sr = await r.json()
            ok(r.status == 200 and sr["shots"] == 1 and sr["takes"] == 2, f"story takes: บันทึก + ตัด path นอก outputs/ ทิ้ง ({sr})")
            tf = os.path.join(work, "story_takes", "my_story.json")
            ok(os.path.isfile(tf), "story takes: เขียนลง WORK_DIR/story_takes/{project}.json")
            async with s.get(f"{base}/api/story/takes?project=my story") as r:
                doc = await r.json()
            sh = doc["shots"][0]
            ok(sh["shot_id"] == "S01" and sh["selected_take_id"] == "abc123_a2" and sh["approved"]
               and [t["take_id"] for t in sh["takes"]] == ["abc123_a1", "abc123_a2"]
               and set(sh["takes"][1]) >= {"take_id", "attempt", "file_path", "seed", "qc_status", "created_at"},
               "story takes: ฟิลด์ตรง takes[] ของ AutoFlow manifest + selected_take_id")
            ok(sh["in_episode"] is True and sh["ab"] is None, "story takes: ค่าเริ่มต้น in_episode true / ab ตามโปรเจกต์")
            body["shots"][0].update({"in_episode": False, "ab": True})
            async with s.post(f"{base}/api/story/takes", json=body) as r:
                pass
            async with s.get(f"{base}/api/story/takes?project=my story") as r:
                sh2 = (await r.json())["shots"][0]
            ok(sh2["in_episode"] is False and sh2["ab"] is True, "story takes: เก็บ In episode + 1/2 Takes (A/B) ของช็อต (v3 P4)")
            async with s.post(f"{base}/api/story/takes", json={"project": "x", "shots": "nope"}) as r:
                ok(r.status == 400, "story takes: shots ผิดรูปแบบ → 400")

    finally:
        await srun.cleanup()
        await crun.cleanup()
        await erun.cleanup()
        shutil.rmtree(tmp, ignore_errors=True)
    print(f"ALL OK ({CHECKS} checks)")


if __name__ == "__main__":
    asyncio.run(main())
