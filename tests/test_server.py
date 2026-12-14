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
        app.router.add_post("/free", self.free)
        self.freed = 0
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
            ok(media["videos"] == [names["video"]] and media["audios"] == [names["audio"]] and media["images"] == ["hero.png"],
               "/api/refs แยกภาพ / วิดีโอ / เสียง")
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
            ok([x["key"] for x in db["services"]] == ["drive", "comfy", "gemini", "gpu", "registry"]
               and db["services"][2]["state"] == "warn", "Service Health: Drive / ComfyUI / Gemini / GPU / Registry (Gemini ไม่มีคีย์ = เหลือง)")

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
    finally:
        await srun.cleanup()
        await crun.cleanup()
        shutil.rmtree(tmp, ignore_errors=True)
    print(f"ALL OK ({CHECKS} checks)")


if __name__ == "__main__":
    asyncio.run(main())
