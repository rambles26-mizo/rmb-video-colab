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
import types
import uuid

from aiohttp import ClientSession, WSMsgType, web

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "studio"))
os.environ.pop("GEMINI_API_KEY", None)
os.environ.pop("RMB_WEBHOOK_URL", None)
import server  # noqa: E402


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
        return app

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

            # ---------------- history / models / proxy / tunnel
            async with s.get(f"{base}/api/jobs") as r:
                ok(len(await r.json()) == 3, "รายการประวัติงานครบ")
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
    finally:
        await srun.cleanup()
        await crun.cleanup()
        shutil.rmtree(tmp, ignore_errors=True)
    print(f"ALL OK ({CHECKS} checks)")


if __name__ == "__main__":
    asyncio.run(main())
