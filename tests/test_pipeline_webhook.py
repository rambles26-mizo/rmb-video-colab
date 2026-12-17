"""ทดสอบ studio/pipeline_webhook.py: แจ้งสถานะ Automate Flow ไป n8n / LINE OA (PR D)

    python tests/test_pipeline_webhook.py

- local_auto ไม่ยิง · cross_colab ยิงตามชนิดเหตุการณ์ไป on_step_done / on_pipeline_done / on_error
- non-blocking (on_event คืนทันทีแม้ n8n ช้า), timeout, retry 2 ครั้งเมื่อ 5xx/429/ล่ม, 4xx อื่นไม่ลองซ้ำ
- ล้มครบ = log เตือน ไม่ raise · ลำดับเหตุการณ์คงเดิม · idempotency key เดิมทุกครั้งที่ลองซ้ำ · HMAC แบบ verifyNuc
- รวมกับ PipelineRunner: n8n ล่มทั้งรอบ pipeline ยังจบ done · server.py ผูก webhook ให้เอง
"""
from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import logging
import os
import shutil
import subprocess
import sys
import tempfile
import time
import types

from aiohttp import web

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "studio"))
sys.path.insert(0, os.path.join(ROOT, "tests"))

import test_server as ts  # noqa: E402
import test_pipeline_runner as tpr  # noqa: E402
import pipeline_manifest as pm  # noqa: E402
import pipeline_runner as pr  # noqa: E402
import pipeline_webhook as pw  # noqa: E402
import server  # noqa: E402

logging.getLogger("rmb.pipeline.webhook").setLevel(logging.ERROR)
logging.getLogger("rmb.pipeline").setLevel(logging.ERROR)
CHECKS = 0


def ok(cond, msg):
    global CHECKS
    if not cond:
        raise AssertionError(msg)
    CHECKS += 1
    print("✓", msg)


class FakeN8n:
    """n8n จำลอง: บันทึกทุกคำขอ · plan[path] = รายการ status ที่จะตอบทีละครั้ง (หมดแล้วตอบ 200) · delay = หน่วงก่อนตอบ"""

    def __init__(self):
        self.hits: list[dict] = []
        self.plan: dict[str, list[int]] = {}
        self.delay = 0.0

    def app(self):
        a = web.Application()
        a.router.add_post("/webhook/{name}", self.hook)
        return a

    async def hook(self, r):
        raw = await r.read()
        name = r.match_info["name"]
        self.hits.append({"name": name, "headers": dict(r.headers), "raw": raw, "json": json.loads(raw)})
        if self.delay:
            await asyncio.sleep(self.delay)
        st = self.plan.get(name, [])
        return web.json_response({"ok": True}, status=st.pop(0) if st else 200)

    def by(self, name):
        return [h for h in self.hits if h["name"] == name]


def manifest(base, mode="cross_colab", enabled=True, on_error=True):
    m = pm.normalize({"pipeline_id": "wh_test", "title": "Webhook Test", "mode": mode,
                      "shots": [{"shot_id": "S01", "prompt": "x"}, {"shot_id": "S02", "prompt": "y"}],
                      "webhooks": {"enabled": enabled, "on_step_done": f"{base}/webhook/step",
                                   "on_pipeline_done": f"{base}/webhook/done",
                                   "on_error": f"{base}/webhook/error" if on_error else None,
                                   "headers": {"X-N8N-Key": "k123", "Host": "evil.example"}}})
    assert pm.validate(m) == [], pm.validate(m)
    return m


def data(m, **kw):
    return {"pipeline_id": m["pipeline_id"], "status": m["status"], "mode": m["mode"], "progress": pm.progress(m), **kw}


async def unit(base, n8n):
    logs = []
    wh = pw.PipelineWebhook(timeout_s=0.3, retries=2, backoff_s=0.01, secret="", token="", log_fn=logs.append)
    m = manifest(base)

    # ---------------------------------------------------------------- local_auto / ปิด
    for mm, why in [(manifest(base, mode="local_auto"), "local_auto"), (manifest(base, enabled=False), "enabled false")]:
        wh.on_event("pipeline_done", data(mm, step="concat"), mm)
    await wh.drain()
    ok(n8n.hits == [] and wh.stats["skipped"] == 2, "local_auto / webhooks.enabled false → ไม่ยิงเลย")

    # ---------------------------------------------------------------- เส้นทางตามชนิดเหตุการณ์
    wh.on_event("step_done", data(m, step="draft", shot_id="S01", ok=True, draft_path="a.mp4"), m)
    wh.on_event("awaiting_approval", data(m, step="draft", shots=["S01", "S02"]), m)
    wh.on_event("error", data(m, step="upscale", error="SeedVR2 OOM"), m)
    wh.on_event("pipeline_done", data(m, step="concat", final_path="pipelines/wh_test/wh_test_final.mp4"), m)
    await wh.drain()
    ok([h["name"] for h in n8n.hits] == ["step", "step", "error", "done"],
       "step_done + awaiting_approval → on_step_done, error → on_error, pipeline_done → on_pipeline_done (เรียงตามลำดับ)")
    j = n8n.hits[0]["json"]
    ok(j["event"] == "step_done" and j["pipeline_id"] == "wh_test" and j["title"] == "Webhook Test" and j["mode"] == "cross_colab"
       and j["step"] == "draft" and j["shot_id"] == "S01" and j["progress"]["total"] == 2 and len(j["event_id"]) == 32
       and j["sent_at"].endswith("Z") and j["auto_approve"] is False, "JSON: event, event_id, pipeline_id, title, step, shot_id, progress")
    ok(n8n.hits[3]["json"]["final_path"].endswith("_final.mp4") and n8n.hits[2]["json"]["error"] == "SeedVR2 OOM",
       "pipeline_done มี final_path · error มีข้อความ")
    h = n8n.hits[0]["headers"]
    ok(h.get("X-N8N-Key") == "k123" and h.get("X-RMB-Event") == "step_done" and h.get("X-RMB-Idempotency-Key") == j["event_id"]
       and "evil" not in h.get("Host", "") and "X-RMB-Signature" not in h,
       "headers จาก manifest + X-RMB-Event + Idempotency-Key (Host ที่ใส่มาไม่ถูกใช้, ไม่มี secret = ไม่เซ็น)")
    ok(all("prompt" not in json.dumps(x["json"]) for x in n8n.hits), "ไม่ส่ง prompt ออกไป")
    m2 = manifest(base, on_error=False)
    n = len(n8n.hits)
    wh.on_event("error", data(m2, step="draft", error="x"), m2)
    await wh.drain()
    ok(len(n8n.hits) == n, "on_error = null → ไม่ยิง")

    # ---------------------------------------------------------------- non-blocking
    n8n.delay = 0.25
    t0 = time.perf_counter()
    r = wh.on_event("step_done", data(m, step="draft", shot_id="S02"), m)
    dt = time.perf_counter() - t0
    ok(r is None and dt < 0.02, f"on_event คืนทันที ({dt * 1000:.1f} ms) แม้ n8n ตอบช้า")
    await wh.drain()
    n8n.delay = 0

    # ---------------------------------------------------------------- retry
    n8n.hits.clear()
    n8n.plan["step"] = [500, 503]
    sent = wh.stats["sent"]
    wh.on_event("step_done", data(m, step="upscale"), m)
    await wh.drain()
    keys = {x["headers"]["X-RMB-Idempotency-Key"] for x in n8n.hits}
    ok(len(n8n.hits) == 3 and wh.stats["sent"] == sent + 1 and len(keys) == 1,
       "500 → 503 → 200: ลองซ้ำ 2 ครั้งแล้วสำเร็จ ใช้ idempotency key เดิม")
    n8n.hits.clear()
    n8n.plan["step"] = [429]
    wh.on_event("step_done", data(m), m)
    await wh.drain()
    ok(len(n8n.hits) == 2, "429 → ลองซ้ำ")
    n8n.hits.clear()
    n8n.plan["step"] = [400]
    failed = wh.stats["failed"]
    wh.on_event("step_done", data(m), m)
    await wh.drain()
    ok(len(n8n.hits) == 1 and wh.stats["failed"] == failed + 1 and "HTTP 400" in logs[-1], "400 → ไม่ลองซ้ำ + log เตือน")
    n8n.hits.clear()
    n8n.plan["done"] = [502, 502, 502]
    wh.on_event("pipeline_done", data(m), m)
    await wh.drain()
    ok(len(n8n.hits) == 3 and "ลอง 3 ครั้ง" in logs[-1] and "pipeline ทำงานต่อ" in logs[-1],
       "5xx ครบ 3 ครั้ง → เลิก + log เตือน (ไม่ raise)")

    # ---------------------------------------------------------------- timeout
    n8n.hits.clear()
    n8n.delay = 1.0
    t0 = time.perf_counter()
    ok(await wh.send(f"{base}/webhook/step", {}, {"event": "step_done", "event_id": "t1", "pipeline_id": "wh_test"}) is False,
       "timeout → send คืน False")
    dt = time.perf_counter() - t0
    ok(len(n8n.hits) == 3 and dt < 1.6 and "timeout" in logs[-1], f"timeout 0.3 วิ × 3 ครั้ง ({dt:.2f} วิ) แล้วเลิก")
    n8n.delay = 0

    # ---------------------------------------------------------------- เครือข่ายล่ม
    dead = f"http://127.0.0.1:{ts.free_port()}"
    md = manifest(dead)
    wh.on_event("error", data(md, error="x"), md)
    await wh.drain()
    ok("ClientConnectorError" in logs[-1] or "Connect" in logs[-1], "n8n ต่อไม่ได้ → log เตือน ไม่ raise")

    # ---------------------------------------------------------------- ลายเซ็น HMAC (แบบ verifyNuc ใน n8n)
    n8n.hits.clear()
    sw = pw.PipelineWebhook(secret="s3cr3t", backoff_s=0.01)
    sw.on_event("pipeline_done", data(m, final_path="f.mp4"), m)
    await sw.drain()
    hh = n8n.hits[0]["headers"]
    exp = hmac.new(b"s3cr3t", hh["X-RMB-Timestamp"].encode() + b"." + n8n.hits[0]["raw"], hashlib.sha256).hexdigest()
    ok(hh["X-RMB-Signature"] == exp and abs(int(hh["X-RMB-Timestamp"]) - time.time()) < 5,
       "RMB_PIPELINE_WEBHOOK_SECRET → X-RMB-Timestamp + X-RMB-Signature = HMAC(ts + '.' + body)")
    os.environ["RMB_PIPELINE_WEBHOOK_SECRET"] = "envsecret"
    ok(pw.PipelineWebhook().secret == "envsecret", "อ่าน secret จาก env")
    os.environ.pop("RMB_PIPELINE_WEBHOOK_SECRET")
    await sw.close()

    # ---------------------------------------------------------------- X-RMB-Token จาก Colab Secret (ชนะค่าใน manifest)
    n8n.hits.clear()
    mt = manifest(base)
    mt["webhooks"]["headers"]["x-rmb-token"] = "from-drive"
    tw = pw.PipelineWebhook(token="from-secret", secret="", backoff_s=0.01)
    tw.on_event("pipeline_done", data(mt), mt)
    await tw.drain()
    ok(n8n.hits[0]["headers"].get("X-RMB-Token") == "from-secret", "RMB_PIPELINE_WEBHOOK_TOKEN → X-RMB-Token (ชนะค่าใน manifest)")
    os.environ["RMB_PIPELINE_WEBHOOK_TOKEN"] = " envtok "
    ok(pw.PipelineWebhook().token == "envtok", "อ่าน token จาก env")
    os.environ.pop("RMB_PIPELINE_WEBHOOK_TOKEN")
    await tw.close()

    # ---------------------------------------------------------------- manifest เสีย ไม่ทำให้พัง
    wh.on_event("step_done", {}, {"mode": "cross_colab", "webhooks": {"enabled": True, "on_step_done": 5}})
    await wh.drain()
    ok(True, "manifest แปลก → ไม่ raise")
    await wh.close()


async def integration(tmp, base, n8n):
    """PipelineRunner จริง + Studio จำลอง + n8n ที่ล่มตลอดสำหรับ on_step_done"""
    out = os.path.join(tmp, "outputs")
    refm = os.path.join(tmp, "refmods")
    os.makedirs(out)
    os.makedirs(os.path.join(refm, "from_image"))
    sample = os.path.join(tmp, "sample.mp4")
    tpr.make_mp4(sample)
    open(os.path.join(refm, "from_image", "hero.png"), "wb").write(ts.PNG)
    fake = tpr.FakeStudio(out, sample)
    run = web.AppRunner(fake.app())
    await run.setup()
    port = ts.free_port()
    await web.TCPSite(run, "127.0.0.1", port).start()
    logs = []
    wh = pw.PipelineWebhook(timeout_s=0.3, retries=2, backoff_s=0.01, log_fn=logs.append)
    store = pm.ManifestStore(os.path.join(tmp, "RMB_AutoFlow"))
    api = pr.StudioAPI(f"http://127.0.0.1:{port}")
    runner = pr.PipelineRunner(store, api, input_dir=refm, output_dir=out, on_event=wh.on_event, poll_s=0.01, asset_wait_s=0)
    try:
        n8n.hits.clear()
        n8n.plan["step"] = [500] * 100            # on_step_done ล่มทั้งรอบ
        mm = tpr.sample_manifest("wh_run", mode="cross_colab", n=2)
        mm["webhooks"] = {"enabled": True, "on_step_done": f"{base}/webhook/step", "on_pipeline_done": f"{base}/webhook/done",
                          "on_error": f"{base}/webhook/error"}
        store.create(mm)
        m = await runner.run("wh_run")
        await wh.drain()
        ok(m["status"] == "done", "n8n ล่มทุกครั้งที่แจ้งรายขั้น → pipeline ยังจบ done")
        ok(len(n8n.by("done")) == 1 and n8n.by("done")[0]["json"]["final_path"] == "pipelines/wh_run/wh_run_final.mp4",
           "on_pipeline_done ได้รับ final_path")
        steps = n8n.by("step")
        ok(len(steps) == 5 * 3 and wh.stats["failed"] >= 5 and len(logs) >= 5,
           "แจ้งรายขั้น 5 ครั้ง (import_refs, ตัวร่าง 2, upscale, concat) × ลอง 3 = 15 · ทุกครั้งที่ล้มมี log เตือน")
        n8n.plan["step"] = []
        n8n.hits.clear()
        fake.fail_draft = {"S01"}
        store.create(tpr.sample_manifest("wh_local", n=1))     # local_auto
        m = await runner.run("wh_local")
        await wh.drain()
        ok(m["status"] == "failed" and n8n.hits == [], "local_auto ล้ม → ไม่ยิง webhook")
        fake.fail_draft = set()
    finally:
        await wh.close()
        await api.close()
        await run.cleanup()

    # server.py ผูก webhook ให้เอง
    slog = types.SimpleNamespace(lines=[], add=lambda t, lvl="info": slog.lines.append((lvl, t)))
    ctx = types.SimpleNamespace(registry=lambda: {}, args=types.SimpleNamespace(port=1), input_dir=refm, output_dir=out, slog=slog)
    mgr = server._pipelines({"ctx": ctx})
    ok(isinstance(ctx.pipeline_webhook, pw.PipelineWebhook) and mgr.runner.on_event is not None,
       "server._pipelines สร้าง PipelineWebhook และผูกกับ runner")
    n8n.hits.clear()
    mc = manifest(base)
    mgr.runner.on_event("pipeline_done", data(mc, step="concat"), mc)
    await ctx.pipeline_webhook.drain()
    ok(len(n8n.by("done")) == 1 and any("pipeline_done" in t for _, t in slog.lines), "ผ่าน server: ลง Live Log + ยิง n8n")
    await ctx.pipeline_webhook.close()
    await mgr.runner.api.close()


async def main():
    n8n = FakeN8n()
    run = web.AppRunner(n8n.app())
    await run.setup()
    port = ts.free_port()
    await web.TCPSite(run, "127.0.0.1", port).start()
    base = f"http://127.0.0.1:{port}"
    tmp = tempfile.mkdtemp(prefix="rmb_pwh_")
    try:
        await unit(base, n8n)
        await integration(tmp, base, n8n)
    finally:
        await run.cleanup()
        shutil.rmtree(tmp, ignore_errors=True)
    src = open(os.path.join(ROOT, "studio", "pipeline_webhook.py"), encoding="utf-8").read()
    ok(not any(f"import {x}" in src for x in ("autoflow_broker", "autoflow_worker", "jobs", "server")),
       "pipeline_webhook ไม่ import Broker / worker / jobs / server")
    print(f"ALL OK ({CHECKS} checks)")


if __name__ == "__main__":
    asyncio.run(main())
