"""ทดสอบ studio/pipeline_runner.py + /api/pipeline/* (Automate Flow PR B)

    python tests/test_pipeline_runner.py

ส่วนที่ 1 · mock worker (Studio API จำลอง: /api/jobs, /api/upscale, /api/story/concat)
- auto_approve true รันยาวถึง Final MP4 · false หยุดที่ awaiting_approval แล้วอนุมัติ → ทำต่อ
- คำขอตัวร่าง = ⚡ Draft Mode (864x480, Turbo, ไม่อัปสเกล, ล้าง VRAM ทุกช็อต, 1 ช็อต/งาน) + ภาพอ้างอิงจาก @tag
- Batch Upscale ครั้งเดียว, upscaler off, ช็อตล้ม → failed แล้วรันใหม่ลองเฉพาะช็อตนั้น, Resume หลังล่ม
- cross_colab รอไฟล์จาก Colab อื่น · local_auto ขาดไฟล์ = failed ทันที · ยกเลิกกลางทาง · ผสมเพลง (ffmpeg จริง)
- on_event ล้มไม่ทำให้ pipeline หยุด
ส่วนที่ 2 · Studio จริง + ComfyUI จำลอง (FakeComfy จาก test_server): POST /api/pipeline?run=1 จนได้ MP4 จริง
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

from aiohttp import ClientSession, web

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "studio"))
sys.path.insert(0, os.path.join(ROOT, "tests"))

import test_server as ts  # noqa: E402  (ตั้ง env ให้ server ไม่ต่อ Broker/Gemini จริง)
import pipeline_manifest as pm  # noqa: E402
import pipeline_runner as pr  # noqa: E402
import server  # noqa: E402

CHECKS = 0


def ok(cond, msg):
    global CHECKS
    if not cond:
        raise AssertionError(msg)
    CHECKS += 1
    print("✓", msg)


def make_mp4(path, secs=1, audio=True, size="160x96"):
    args = ["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", f"testsrc=size={size}:rate=24"]
    if audio:
        args += ["-f", "lavfi", "-i", "sine=frequency=440", "-c:a", "aac", "-shortest"]
    args += ["-t", str(secs), "-c:v", "libx264", "-pix_fmt", "yuv420p", path]
    subprocess.run(args, check=True)


class FakeStudio:
    """Studio API จำลอง (ตัว worker ของ pipeline): งานจบหลัง poll 2 ครั้ง เขียนไฟล์จริงลง outputs/"""

    def __init__(self, out: str, sample: str):
        self.out, self.sample = out, sample
        self.jobs: dict[str, dict] = {}
        self.requests: list[dict] = []
        self.upscales: list[dict] = []
        self.concats: list[dict] = []
        self.cancels: list[str] = []
        self.fail_draft: set[str] = set()
        self.fail_upscale: set[str] = set()
        self.hold = False            # ค้างงานไว้ (ทดสอบยกเลิก)
        self.n = 0

    def app(self):
        a = web.Application()
        a.router.add_post("/api/jobs", self.submit)
        a.router.add_post("/api/upscale", self.upscale)
        a.router.add_get("/api/jobs/{jid}", self.get)
        a.router.add_post("/api/jobs/{jid}/cancel", self.cancel)
        a.router.add_post("/api/story/concat", self.concat)
        return a

    def _file(self, name):
        shutil.copy(self.sample, os.path.join(self.out, name))
        return {"filename": name, "subfolder": "", "type": "output"}

    async def submit(self, r):
        b = await r.json()
        self.requests.append(b)
        self.n += 1
        jid = f"j{self.n}"
        self.jobs[jid] = {"id": jid, "kind": "draft", "req": b, "status": "queued", "polls": 0}
        return web.json_response({"id": jid, "status": "queued"})

    async def upscale(self, r):
        b = await r.json()
        self.upscales.append(b)
        self.n += 1
        jid = f"u{self.n}"
        self.jobs[jid] = {"id": jid, "kind": "upscale", "req": b, "status": "queued", "polls": 0}
        return web.json_response({"id": jid, "status": "queued"})

    async def get(self, r):
        j = self.jobs.get(r.match_info["jid"])
        if not j:
            return web.json_response({"error": "not found"}, status=404)
        j["polls"] += 1
        if j["status"] in ("queued", "running") and j["polls"] >= 2 and not self.hold:
            if j["kind"] == "draft":
                sid = j["req"]["pipeline_shot"]
                if sid in self.fail_draft:
                    j.update(status="error", error="CUDA out of memory", results=[])
                else:
                    j.update(status="done", results=[{"shot": 1, "file": self._file(f"{j['req']['name']}_{self.n}_864x480.mp4"),
                                                       "upscaled": None}])
            else:
                res = []
                for f in j["req"]["files"]:
                    up = None
                    if not any(x in f for x in self.fail_upscale):
                        up = self._file(f.replace(".mp4", f"_UP-1080p_{j['req']['upscale']}.mp4"))
                    res.append({"file": {"filename": f, "subfolder": ""}, "upscaled": up})
                j.update(status="done", results=res)
        elif j["status"] == "queued":
            j["status"] = "running"
        return web.json_response({k: v for k, v in j.items() if k not in ("req", "polls", "kind")})

    async def cancel(self, r):
        jid = r.match_info["jid"]
        self.cancels.append(jid)
        if jid in self.jobs:
            self.jobs[jid]["status"] = "cancelled"
        return web.json_response({"ok": True})

    async def concat(self, r):
        b = await r.json()
        self.concats.append(b)
        os.makedirs(os.path.join(self.out, "story"), exist_ok=True)
        rel = f"story/{b['name']}_FULL_160x96.mp4"
        paths = [os.path.join(self.out, f) for f in b["files"]]
        lst = os.path.join(self.out, "list.txt")
        with open(lst, "w") as fh:
            fh.writelines(f"file '{p}'\n" for p in paths)
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", lst, "-c", "copy",
                        os.path.join(self.out, rel)], check=True)
        os.remove(lst)
        return web.json_response({"ok": True, "file": rel, "shots": len(paths)})


def sample_manifest(pid, mode="local_auto", auto=True, upscaler="seedvr2", music=False, n=3):
    m = {"pipeline_id": pid, "title": f"Test {pid}", "mode": mode,
         "options": {"auto_approve": auto, "upscaler": upscaler},
         "assets": {"images": [{"tag": "@hero", "source": "refmods/from_image/hero.png", "required": True},
                               {"tag": "@city", "source": "refmods/from_image/city.png", "required": False}],
                    "music": ({"source": "refmods/from_music/bgm.wav", "volume": 0.5, "fade_out_sec": 1.0}
                              if music else None)},
         "shots": [{"shot_id": f"S{i:02d}", "prompt": f"@hero shot {i}", "refs": ["@hero", "@city"],
                    "transition_next": "crossfade" if i == 1 else "cut"} for i in range(1, n + 1)]}
    if mode == "cross_colab":
        m["webhooks"] = {"enabled": True, "on_pipeline_done": "https://nas.example/webhook/done"}
    return m


async def part1(tmp):
    out = os.path.join(tmp, "outputs")
    refm = os.path.join(tmp, "refmods")
    os.makedirs(out)
    os.makedirs(os.path.join(refm, "from_image"))
    os.makedirs(os.path.join(refm, "from_music"))
    sample = os.path.join(tmp, "sample.mp4")
    make_mp4(sample)
    open(os.path.join(refm, "from_image", "hero.png"), "wb").write(ts.PNG)
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=220:duration=5",
                    os.path.join(refm, "from_music", "bgm.wav")], check=True)
    fake = FakeStudio(out, sample)
    run = web.AppRunner(fake.app())
    await run.setup()
    port = ts.free_port()
    await web.TCPSite(run, "127.0.0.1", port).start()
    af = os.path.join(tmp, "RMB_AutoFlow")
    store = pm.ManifestStore(af)
    events = []

    def on_event(kind, data, m):
        events.append((kind, data))
        if kind == "step_done" and data.get("step") == "import_refs":
            raise RuntimeError("webhook ล่ม")          # ต้องไม่ทำให้ pipeline หยุด
    api = pr.StudioAPI(f"http://127.0.0.1:{port}")
    runner = pr.PipelineRunner(store, api, input_dir=refm, output_dir=out, on_event=on_event,
                               poll_s=0.01, asset_wait_s=0, asset_poll_s=0.02)
    try:
        # ---------------------------------------------------------------- auto_approve → Final MP4
        store.create(sample_manifest("p_auto"))
        m = await runner.run("p_auto")
        cs = m["checkpoints"]["shots"]
        ok(m["status"] == "done" and all(c["state"] == "upscaled" for c in cs.values()), "auto_approve: รันยาวถึง done ทุกช็อต upscaled")
        ok(m["checkpoints"]["concat_done"] and m["checkpoints"]["final_path"] == "pipelines/p_auto/p_auto_final.mp4"
           and os.path.isfile(os.path.join(out, "pipelines", "p_auto", "p_auto_final.mp4")),
           "Final MP4 อยู่ที่ outputs/<save_dir>/<final_filename>")
        ok(not os.path.exists(os.path.join(out, "story", "p_auto_FULL_160x96.mp4")), "ไฟล์รวมชั่วคราวจาก concat ถูกย้าย ไม่ซ้ำ")
        r = fake.requests[0]
        ok(len(fake.requests) == 3 and [x["pipeline_shot"] for x in fake.requests] == ["S01", "S02", "S03"],
           "ตัวร่าง 1 งาน / ช็อต เรียงตาม order")
        ok(r["width"] == 864 and r["height"] == 480 and r["turbo"] is True and r["upscale"] == "off"
           and r["free_vram_each_shot"] is True and r["draft"] is True and r["concat"] is False,
           "คำขอตัวร่าง = Draft Mode: 864x480 + Turbo + ไม่อัปสเกล + ล้าง VRAM ทุกช็อต")
        ok(r["preset"] == "h3_ref2va_singularity_turbo" and r["shots"] == [{"prompt": "@hero shot 1", "seconds": 6.0, "chain": False}],
           "preset H3 Singularity Turbo + ช็อต 6 วินาที")
        ok(r["characters"] == [{"name": "hero", "image": "from_image/hero.png", "strength": 1.0}],
           "@tag → ภาพอ้างอิงใน refmods (ไฟล์ไม่บังคับที่ไม่มีถูกข้าม)")
        ok(len(fake.upscales) == 1 and len(fake.upscales[0]["files"]) == 3 and fake.upscales[0]["upscale"] == "seedvr2",
           "Batch Upscale: งานเดียวทุกช็อต (โหลดโมเดลอัปสเกลครั้งเดียว)")
        ok(fake.concats[0]["files"] == [cs[f"S0{i}"]["upscaled_path"] for i in (1, 2, 3)], "concat ใช้ไฟล์อัปสเกลเรียงตาม order")
        kinds = [k for k, _ in events]
        ok(kinds.count("step_done") == 6 and kinds[-1] == "pipeline_done",
           "on_event: import_refs + 3 ตัวร่าง + upscale + concat แล้ว pipeline_done (on_event ล้มก็รันต่อ)")
        ok(events[-1][1]["final_path"].endswith("p_auto_final.mp4") and events[-1][1]["progress"]["states"]["upscaled"] == 3,
           "pipeline_done ส่ง final_path + progress")

        # ---------------------------------------------------------------- auto_approve false → awaiting_approval
        events.clear()
        store.create(sample_manifest("p_review", auto=False))
        m = await runner.run("p_review")
        ok(m["status"] == "awaiting_approval" and pm.shots_in(m, "draft_done") == ["S01", "S02", "S03"]
           and len(fake.upscales) == 1, "auto_approve false: หยุดที่ awaiting_approval หลังตัวร่างครบ ไม่อัปสเกล")
        ok(events[-1][0] == "awaiting_approval" and events[-1][1]["shots"] == ["S01", "S02", "S03"], "แจ้ง awaiting_approval")
        n_req = len(fake.requests)
        m = await runner.run("p_review")
        ok(m["status"] == "awaiting_approval" and len(fake.requests) == n_req, "รันซ้ำก่อนอนุมัติ = ไม่เรนเดอร์ซ้ำ")

        def review(mm):
            pm.set_shot_state(mm, "S01", "approved")
            pm.set_shot_state(mm, "S02", "approved")
            pm.set_shot_state(mm, "S03", "pending")       # ไม่ผ่าน ให้วาดใหม่
        store.update("p_review", review)
        m = await runner.run("p_review")
        ok(len(fake.requests) == n_req + 1 and fake.requests[-1]["pipeline_shot"] == "S03" and m["status"] == "awaiting_approval"
           and pm.shots_in(m, "draft_done") == ["S03"], "ส่งกลับ 1 ช็อต: วาดใหม่เฉพาะ S03 แล้วรออนุมัติอีกรอบ")
        store.update("p_review", lambda mm: pm.set_shot_state(mm, "S03", "approved"))
        m = await runner.run("p_review")
        ok(m["status"] == "done" and len(fake.upscales) == 2 and len(fake.upscales[-1]["files"]) == 3, "อนุมัติครบ → อัปสเกลรวดเดียวจนจบ")

        # ---------------------------------------------------------------- ช็อตล้ม + ลองใหม่
        fake.fail_draft = {"S02"}
        store.create(sample_manifest("p_fail"))
        m = await runner.run("p_fail")
        c = m["checkpoints"]["shots"]
        ok(m["status"] == "failed" and c["S02"]["state"] == "failed" and "out of memory" in c["S02"]["error"]
           and c["S01"]["state"] == "draft_done" and c["S03"]["state"] == "draft_done",
           "ตัวร่างล้ม 1 ช็อต: ช็อตอื่นทำต่อ, pipeline = failed เก็บ error")
        ok(events[-1][0] == "error" and events[-1][1]["failed"] == ["S02"], "แจ้ง error พร้อมช็อตที่ล้ม")
        fake.fail_draft = set()
        n_req = len(fake.requests)
        m = await runner.run("p_fail")
        ok(m["status"] == "done" and len(fake.requests) == n_req + 1 and fake.requests[-1]["pipeline_shot"] == "S02",
           "รันใหม่: วาดเฉพาะช็อตที่ล้ม แล้วจบ")

        fake.fail_upscale = {"S03"}
        store.create(sample_manifest("p_upfail"))
        m = await runner.run("p_upfail")
        c = m["checkpoints"]["shots"]
        ok(m["status"] == "failed" and c["S03"]["state"] == "failed" and c["S03"]["draft_path"]
           and c["S01"]["state"] == "upscaled", "อัปสเกลล้ม 1 ช็อต: เก็บตัวร่างไว้, pipeline = failed")
        fake.fail_upscale = set()
        n_req, n_up = len(fake.requests), len(fake.upscales)
        m = await runner.run("p_upfail")
        ok(m["status"] == "done" and len(fake.requests) == n_req and fake.upscales[-1]["files"] == [c["S03"]["draft_path"]]
           and len(fake.upscales) == n_up + 1, "รันใหม่: อัปสเกลเฉพาะช็อตที่ล้ม ไม่วาดตัวร่างใหม่")

        # ---------------------------------------------------------------- Resume หลัง Colab ล่ม
        store.create(sample_manifest("p_resume"))

        def crashed(mm):
            pm.set_shot_state(mm, "S01", "draft_running")
            pm.set_shot_state(mm, "S01", "draft_done", draft_path=fake._file("p_resume_S01_old_864x480.mp4")["filename"])
            pm.set_shot_state(mm, "S02", "draft_running")      # ล่มระหว่างเรนเดอร์
            mm["status"] = "drafting"
        store.update("p_resume", crashed)
        n_req = len(fake.requests)
        m = await runner.run("p_resume")
        ok(m["status"] == "done" and [x["pipeline_shot"] for x in fake.requests[n_req:]] == ["S02", "S03"]
           and m["checkpoints"]["shots"]["S01"]["draft_path"] == "p_resume_S01_old_864x480.mp4",
           "Resume: ข้ามช็อตที่เสร็จแล้ว เรนเดอร์ต่อจากช็อตที่ค้าง")

        # ---------------------------------------------------------------- upscaler off + ช็อตเดียว + เพลง
        n_up = len(fake.upscales)
        store.create(sample_manifest("p_off", upscaler="off", music=True, n=1))
        m = await runner.run("p_off")
        c = m["checkpoints"]["shots"]["S01"]
        final = os.path.join(out, "pipelines", "p_off", "p_off_final.mp4")
        ok(m["status"] == "done" and len(fake.upscales) == n_up and c["upscaled_path"] == c["draft_path"],
           "upscaler off: ข้ามอัปสเกล ใช้ตัวร่างเป็นไฟล์สุดท้าย")
        ok(os.path.isfile(os.path.join(out, c["draft_path"])), "ช็อตเดียว: ไม่เรียก concat และไม่ลบไฟล์ตัวร่าง")
        dur, has_a = pr._probe(final)
        ok(has_a and 0.9 < dur < 1.3, f"ผสมเพลง: มีเสียง ยาวเท่าวิดีโอ ({dur:.2f} วิ ไม่ยาวตามเพลง 5 วิ)")

        # ---------------------------------------------------------------- local_auto ขาดไฟล์ / cross_colab รอไฟล์
        mm = sample_manifest("p_missing")
        mm["assets"]["images"][1]["required"] = True
        store.create(mm)
        m = await runner.run("p_missing")
        ok(m["status"] == "failed" and not m["checkpoints"]["assets_ready"] and "city.png" in events[-1][1]["error"],
           "local_auto: ไฟล์ required ขาด → failed ทันที บอกชื่อไฟล์")
        mm = sample_manifest("p_cross", mode="cross_colab")
        mm["assets"]["images"][1]["required"] = True
        store.create(mm)
        runner.asset_wait_s = 5

        async def deliver():
            await asyncio.sleep(0.15)
            open(os.path.join(refm, "from_image", "city.png"), "wb").write(ts.PNG)
        n_req = len(fake.requests)
        m, _ = await asyncio.gather(runner.run("p_cross"), deliver())
        ok(m["status"] == "done" and m["checkpoints"]["assets_ready"]
           and fake.requests[n_req]["characters"][1]["image"] == "from_image/city.png",
           "cross_colab: รอไฟล์จาก Colab อื่นมาถึงแล้วทำต่อ ใช้ภาพทั้ง 2 ตัว")
        runner.asset_wait_s = 0

        # ---------------------------------------------------------------- ยกเลิกกลางทาง (PipelineManager)
        mgr = pr.PipelineManager(runner)
        store.create(sample_manifest("p_cancel"))
        fake.hold = True
        ok(mgr.start("p_cancel") and not mgr.start("p_cancel"), "PipelineManager: รันซ้ำระหว่างรัน = ไม่เริ่มใหม่")
        for _ in range(200):
            if runner.current_job.get("p_cancel"):
                break
            await asyncio.sleep(0.01)
        jid = runner.current_job.get("p_cancel")
        ok(jid and mgr.cancel("p_cancel"), "ยกเลิกระหว่างเรนเดอร์ตัวร่าง")
        m = await mgr.tasks["p_cancel"]
        fake.hold = False
        ok(m["status"] == "cancelled" and m["checkpoints"]["shots"]["S01"]["state"] == "pending" and jid in fake.cancels,
           "ยกเลิก: สั่งยกเลิกงานใน Studio + ช็อตที่ค้างกลับเป็น pending")
        ok(not mgr.cancel("p_cancel"), "ยกเลิกซ้ำหลังหยุดแล้ว = False")
        m = await runner.run("p_cancel")
        ok(m["status"] == "done", "ยกเลิกแล้วรันใหม่จนจบได้")

        # ---------------------------------------------------------------- Studio ตอบ error
        store.create(sample_manifest("p_api_down"))
        bad = pr.PipelineRunner(store, pr.StudioAPI(f"http://127.0.0.1:{ts.free_port()}"), input_dir=refm,
                                output_dir=out, poll_s=0.01, asset_wait_s=0)
        m = await bad.run("p_api_down")
        ok(m["status"] == "failed" and all(c["state"] == "failed" for c in m["checkpoints"]["shots"].values()),
           "Studio ต่อไม่ได้ → ทุกช็อต failed (ไม่ค้าง draft_running)")
        await bad.api.close()
    finally:
        await api.close()
        await run.cleanup()


async def part2(tmp):
    """Studio จริง (server.make_app + JobManager) + ComfyUI จำลอง"""
    work = os.path.join(tmp, "RMB_Video_Source")
    out = os.path.join(work, "outputs")
    os.makedirs(out)
    for d in ("models", "refmods/from_image", "workflows"):
        os.makedirs(os.path.join(work, d), exist_ok=True)
    open(os.path.join(work, "refmods", "from_image", "hero.png"), "wb").write(ts.PNG)
    sample = os.path.join(tmp, "sample.mp4")
    make_mp4(sample)
    af = os.path.join(tmp, "RMB_AutoFlow")
    os.environ["RMB_AUTOFLOW_ROOT"] = af
    os.environ["RMB_MUSIC_MIGRATE"] = "0"
    shutil.copytree(os.path.join(ROOT, "docs", "autoflow", "examples", "Projects", "20261215_RainyBangkok"),
                    os.path.join(af, "Projects", "20261215_RainyBangkok"))
    fake = ts.FakeComfy(out, sample)
    cport, sport = ts.free_port(), ts.free_port()
    crun = web.AppRunner(fake.app())
    await crun.setup()
    await web.TCPSite(crun, "127.0.0.1", cport).start()
    args = types.SimpleNamespace(work_dir=work, repo_dir=ROOT, comfy_url=f"http://127.0.0.1:{cport}",
                                 input_dir=os.path.join(work, "refmods"), output_dir=out,
                                 local_models_dir=os.path.join(tmp, "nomodels"), comfy_log=os.path.join(tmp, "comfy.log"),
                                 host="127.0.0.1", port=sport)
    open(args.comfy_log, "w").write("")
    srun = web.AppRunner(server.make_app(args))
    await srun.setup()
    await web.TCPSite(srun, "127.0.0.1", sport).start()
    base = f"http://127.0.0.1:{sport}"
    try:
        async with ClientSession() as s:
            await asyncio.sleep(1.0)
            async with s.get(f"{base}/api/pipeline") as r:
                d = await r.json()
            ok(r.status == 200 and d["pipelines"] == [] and d["root"] == af, "GET /api/pipeline: ยังว่าง ใช้ RMB_AUTOFLOW_ROOT")
            bad = sample_manifest("e2e_bad")
            bad["options"]["preset"] = "no_such_preset"
            async with s.post(f"{base}/api/pipeline", json=bad) as r:
                d = await r.json()
            ok(r.status == 400 and any("options.preset" in e for e in d["errors"]), "สร้างด้วย preset ที่ไม่มีใน registry → 400")
            async with s.post(f"{base}/api/pipeline", data="{bad") as r:
                ok(r.status == 400, "body ไม่ใช่ JSON → 400")

            async with s.post(f"{base}/api/pipeline", json=sample_manifest("e2e_review", auto=False, upscaler="seedvr2", n=2)) as r:
                d = await r.json()
            ok(r.status == 200 and d["running"] is False and os.path.isfile(
                os.path.join(af, "_System", "pipelines", "e2e_review", "job_manifest.json")),
               "POST /api/pipeline เขียน job_manifest.json ลง _System/pipelines/<id>/")
            async with s.post(f"{base}/api/pipeline", json=sample_manifest("e2e_review")) as r:
                ok(r.status == 409, "สร้าง id ซ้ำ → 409")
            async with s.post(f"{base}/api/pipeline/e2e_review/approve", json={}) as r:
                ok(r.status == 400, "ยังไม่มีตัวร่าง อนุมัติไม่ได้ → 400")
            async with s.post(f"{base}/api/pipeline/e2e_review/run") as r:
                ok(r.status == 202, "POST /run → 202 เริ่มรันเบื้องหลัง")
            async with s.post(f"{base}/api/pipeline/e2e_review/run") as r:
                ok(r.status == 409, "รันซ้ำระหว่างรัน → 409")

            async def wait(pid, want, secs=60):
                for _ in range(secs * 10):
                    async with s.get(f"{base}/api/pipeline/{pid}") as r:
                        d = await r.json()
                    if not d["running"] and d["manifest"]["status"] in want:
                        return d
                    await asyncio.sleep(0.1)
                raise AssertionError(f"{pid} ไม่ถึง {want}: {d['manifest']['status']}")
            d = await wait("e2e_review", ("awaiting_approval", "failed", "done"))
            m = d["manifest"]
            ok(m["status"] == "awaiting_approval" and d["progress"]["states"]["draft_done"] == 2,
               "Studio จริง: ตัวร่าง 2 ช็อตผ่าน /api/jobs แล้วหยุดรออนุมัติ")
            drafts = [m["checkpoints"]["shots"][x]["draft_path"] for x in ("S01", "S02")]
            ok(all(os.path.isfile(os.path.join(out, p)) for p in drafts) and all("864x480" in p or "160x96" in p for p in drafts),
               f"ไฟล์ตัวร่างอยู่ใน outputs/ จริง: {drafts}")
            async with s.get(f"{base}/api/jobs") as r:
                jl = await r.json()
            ok(len([j for j in jl if j["name"].startswith("e2e_review_S0")]) == 2, "งานตัวร่างขึ้นในคิว/ประวัติ Studio เดิม")
            async with s.post(f"{base}/api/pipeline/e2e_review/reject", json={"shots": ["S02"], "continue": False}) as r:
                d = await r.json()
            ok(r.status == 200 and d["shots"] == ["S02"] and d["running"] is False, "reject S02 (ยังไม่รันต่อ)")
            async with s.post(f"{base}/api/pipeline/e2e_review/approve", json={"shots": ["S01"], "continue": True}) as r:
                d = await r.json()
            ok(r.status == 200 and d["running"] is True, "approve S01 + continue → รันต่อ (วาด S02 ใหม่)")
            d = await wait("e2e_review", ("awaiting_approval", "failed", "done"))
            ok(d["manifest"]["status"] == "awaiting_approval" and pm.shots_in(d["manifest"], "draft_done") == ["S02"],
               "วาด S02 ใหม่แล้วรออนุมัติ")
            async with s.post(f"{base}/api/pipeline/e2e_review/approve") as r:
                ok(r.status == 200, "approve ทั้งหมด (ไม่ส่ง body)")
            d = await wait("e2e_review", ("done", "failed"))
            m = d["manifest"]
            ok(m["status"] == "done" and m["checkpoints"]["concat_done"], f"จนจบ: status done ({m['status']})")
            final = os.path.join(out, m["checkpoints"]["final_path"])
            ok(os.path.isfile(final) and pr._probe(final)[0] > 1.5, "Final MP4 จริงจาก /api/story/concat ยาวรวม 2 ช็อต")
            ok(all("SeedVR2" in m["checkpoints"]["shots"][x]["upscaled_path"] for x in ("S01", "S02")),
               "อัปสเกลผ่าน /api/upscale เดิม (ชื่อไฟล์ _UP-…_SeedVR2)")

            async with s.post(f"{base}/api/pipeline?run=1", json=sample_manifest("e2e_auto", upscaler="off", n=2)) as r:
                d = await r.json()
            ok(d["running"] is True, "POST /api/pipeline?run=1 เริ่มรันทันที")
            d = await wait("e2e_auto", ("done", "failed"))
            ok(d["manifest"]["status"] == "done", "auto_approve + upscaler off จบในคลิกเดียว")
            # ---------------- v2.20 ด่านอัปสเกลแบบเลือกเอง: Render Drafts → Upscale เฉพาะช็อตที่ผ่าน
            async with s.post(f"{base}/api/pipeline", json=sample_manifest("e2e_gate", auto=True, upscaler="seedvr2", n=3)) as r:
                ok(r.status == 200, "สร้าง e2e_gate (manifest ตั้ง auto_approve true)")
            async with s.post(f"{base}/api/pipeline/e2e_gate/run", json={"end_to_end": "yes"}) as r:
                ok(r.status == 400, "end_to_end ไม่ใช่ bool → 400")
            async with s.post(f"{base}/api/pipeline/e2e_gate/upscale", json={}) as r:
                ok(r.status == 400, "ยังไม่มีช็อตอนุมัติ → /upscale 400")
            async with s.post(f"{base}/api/pipeline/e2e_gate/run", json={"end_to_end": False}) as r:
                ok(r.status == 202, "▶ Render Drafts (end_to_end false) → 202")
            d = await wait("e2e_gate", ("awaiting_approval", "failed", "done"))
            ok(d["manifest"]["status"] == "awaiting_approval" and d["manifest"]["options"]["auto_approve"] is False
               and d["progress"]["states"]["draft_done"] == 3, "Render Drafts: หยุดรอตรวจหลังตัวร่างครบ (ปิด auto_approve ให้)")
            async with s.post(f"{base}/api/pipeline/e2e_gate/upscale", json={"shots": ["S09"]}) as r:
                ok(r.status == 400, "shot_id ไม่มีจริง → 400")
            async with s.post(f"{base}/api/pipeline/e2e_gate/upscale", json={"shots": ["S02"]}) as r:
                d = await r.json()
            ok(r.status == 202 and d["shots"] == ["S02"] and d["running"] is True, "⬆ Upscale เฉพาะ S02 → อนุมัติ + อัปสเกลเบื้องหลัง")
            d = await wait("e2e_gate", ("awaiting_approval", "failed", "done"))
            cs = d["manifest"]["checkpoints"]["shots"]
            ok(d["manifest"]["status"] == "awaiting_approval" and cs["S02"]["state"] == "upscaled"
               and cs["S01"]["state"] == cs["S03"]["state"] == "draft_done" and not d["manifest"]["checkpoints"]["concat_done"],
               "อัปสเกลแค่ S02 แล้วกลับมารอตรวจ ช็อตอื่นยังเป็นตัวร่าง ยังไม่รวม MP4")
            async with s.post(f"{base}/api/pipeline/e2e_gate/upscale", json={"shots": ["S02"]}) as r:
                ok(r.status == 400, "ส่งช็อตที่อัปสเกลแล้วซ้ำ → 400")
            async with s.get(f"{base}/api/overview") as r:
                ov = await r.json()
            g = {p["pipeline_id"]: p for p in ov["pipelines"]}["e2e_gate"]
            ok(r.status == 200 and [x["shot_id"] for x in g["inbox"]] == ["S01", "S03"] and g["status"] == "awaiting_approval",
               "GET /api/overview: กล่องรออนุมัติของ Automate Flow (S01, S03)")
            afp = ov["autoflow"]["projects"]
            ok(len(afp) == 1 and afp[0]["stage"] == "gate3_drafts" and afp[0]["step"] == 3 and afp[0]["state"] == "wait",
               "GET /api/overview: โปรเจกต์ AutoFlow จาก Drive ใช้ stage จริง (Gate 3)")
            ok(set(ov["jobs"]) >= {"running", "queued", "failed", "recent"}, "GET /api/overview: สรุปคิวงาน")
            async with s.post(f"{base}/api/pipeline/e2e_gate/upscale", json={"shots": ["S01", "S03"]}) as r:
                ok(r.status == 202, "อัปสเกล S01 + S03 ที่เหลือ")
            d = await wait("e2e_gate", ("done", "failed"))
            ok(d["manifest"]["status"] == "done" and d["manifest"]["checkpoints"]["concat_done"],
               "ครบทุกช็อตแล้ว → รวม MP4 → done")
            async with s.post(f"{base}/api/pipeline", json=sample_manifest("e2e_e2e", auto=False, upscaler="off", n=2)) as r:
                ok(r.status == 200, "สร้าง e2e_e2e (auto_approve false)")
            async with s.post(f"{base}/api/pipeline/e2e_e2e/run", json={"end_to_end": True}) as r:
                ok(r.status == 202, "▶ Run End-to-End → 202")
            d = await wait("e2e_e2e", ("done", "failed", "awaiting_approval"))
            ok(d["manifest"]["status"] == "done" and d["manifest"]["options"]["auto_approve"] is True,
               "Run End-to-End: เปิด auto_approve แล้วรันยาวถึง done")
            async with s.get(f"{base}/api/pipeline") as r:
                lst = await r.json()
            ok({x["pipeline_id"]: x["status"] for x in lst["pipelines"]}
               == {"e2e_auto": "done", "e2e_review": "done", "e2e_gate": "done", "e2e_e2e": "done"},
               "GET /api/pipeline สรุปทุก pipeline")
            async with s.get(f"{base}/api/pipeline/nope_x") as r:
                ok(r.status == 404, "pipeline ไม่มีจริง → 404")
            async with s.get(f"{base}/api/pipeline/bad%20id") as r:
                ok(r.status == 400, "pipeline_id ผิดรูปแบบ → 400")
            async with s.post(f"{base}/api/pipeline/e2e_auto/cancel") as r:
                ok((await r.json())["cancelling"] is False, "cancel ตอนไม่ได้รัน = ไม่มีผล")
            # โหมด Manual เดิมยังใช้ได้
            async with s.post(f"{base}/api/jobs", json={"preset": "h3_ref2va_singularity_turbo", "width": 864, "height": 480,
                                                        "shots": [{"prompt": "manual shot", "seconds": 5}]}) as r:
                j = await r.json()
            jd = await ts.wait_job(s, base, j["id"])
            ok(jd["status"] == "done", "งาน Manual เดิมยังรันได้ตามปกติ")
    finally:
        await srun.cleanup()
        await crun.cleanup()
        os.environ.pop("RMB_AUTOFLOW_ROOT", None)


async def main():
    tmp = tempfile.mkdtemp(prefix="rmb_piperun_")
    try:
        await part1(os.path.join(tmp, "p1"))
        await part2(os.path.join(tmp, "p2"))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    src = open(os.path.join(ROOT, "studio", "pipeline_runner.py"), encoding="utf-8").read()
    ok(not any(f"import {n}" in src for n in ("autoflow_broker", "autoflow_worker", "jobs", "server")),
       "pipeline_runner ไม่ import Broker / worker / jobs / server (เรียกผ่าน HTTP เท่านั้น)")
    print(f"ALL OK ({CHECKS} checks)")


if __name__ == "__main__":
    asyncio.run(main())
