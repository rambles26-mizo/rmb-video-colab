"""ทดสอบหน้าเว็บ ▶ Automate Flow (studio/static/pipeline.js) ด้วย Playwright กับ Studio จริง + ComfyUI จำลอง

    python tests/test_pipeline_ui.py                 # ต้องมี node + playwright (npm i playwright) ไม่มี = SKIP
    PF_SHOTS=/tmp/pf python tests/test_pipeline_ui.py  # เก็บภาพหน้าจอ

เปิด server.make_app จริง (เหมือน test_server) แล้วให้ tests/pipeline_ui.spec.js คลิกตามขั้นจริง:
เลือกไฟล์ manifest → สลับโหมด → ▶ Run → รออนุมัติ → 🔄 / ✅ รายช็อต → อนุมัติทั้งหมด → Final MP4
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

from aiohttp import web

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "studio"))
sys.path.insert(0, os.path.join(ROOT, "tests"))

import test_server as ts  # noqa: E402
import server  # noqa: E402


def have_playwright() -> bool:
    r = subprocess.run(["node", "-e", "require('playwright')"], capture_output=True)
    return r.returncode == 0


async def main():
    if not shutil.which("node") or not have_playwright():
        print("SKIP: ไม่มี node / playwright")
        return
    tmp = tempfile.mkdtemp(prefix="rmb_pfui_")
    try:
        work = os.path.join(tmp, "RMB_Video_Source")
        out = os.path.join(work, "outputs")
        os.makedirs(out)
        for d in ("models", "refmods/from_image", "workflows"):
            os.makedirs(os.path.join(work, d), exist_ok=True)
        open(os.path.join(work, "refmods", "from_image", "hero.png"), "wb").write(ts.PNG)
        sample = os.path.join(tmp, "sample.mp4")
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=160x96:rate=24",
                        "-f", "lavfi", "-i", "sine=frequency=440", "-t", "1", "-c:v", "libx264", "-pix_fmt", "yuv420p",
                        "-c:a", "aac", "-shortest", sample], check=True)
        os.environ["RMB_AUTOFLOW_ROOT"] = os.path.join(tmp, "RMB_AutoFlow")
        os.environ["RMB_MUSIC_MIGRATE"] = "0"
        with open(os.path.join(tmp, "ui_review.json"), "w", encoding="utf-8") as fh:
            json.dump({"schema_version": "1.0", "pipeline_id": "ui_review", "title": "UI Review MV", "mode": "local_auto",
                       "options": {"auto_approve": False, "upscaler": "seedvr2"},
                       "assets": {"images": [{"tag": "@hero", "source": "refmods/from_image/hero.png"}]},
                       "shots": [{"shot_id": "S01", "prompt": "@hero walks in neon rain, slow dolly in", "refs": ["@hero"]},
                                 {"shot_id": "S02", "prompt": "@hero looks up at the sky, close up", "refs": ["@hero"]}]},
                      fh, ensure_ascii=False)
        open(os.path.join(tmp, "broken.json"), "w").write("{not json")

        fake = ts.FakeComfy(out, sample)
        cport, sport = ts.free_port(), ts.free_port()
        crun = web.AppRunner(fake.app())
        await crun.setup()
        await web.TCPSite(crun, "127.0.0.1", cport).start()
        args = types.SimpleNamespace(work_dir=work, repo_dir=ROOT, comfy_url=f"http://127.0.0.1:{cport}",
                                     input_dir=os.path.join(work, "refmods"), output_dir=out,
                                     local_models_dir=os.path.join(tmp, "nomodels"),
                                     comfy_log=os.path.join(tmp, "comfy.log"), host="127.0.0.1", port=sport)
        open(args.comfy_log, "w").write("")
        srun = web.AppRunner(server.make_app(args))
        await srun.setup()
        await web.TCPSite(srun, "127.0.0.1", sport).start()
        try:
            await asyncio.sleep(1.0)
            cmd = ["node", os.path.join(ROOT, "tests", "pipeline_ui.spec.js"), f"http://127.0.0.1:{sport}", tmp]
            if os.environ.get("PF_SHOTS"):
                os.makedirs(os.environ["PF_SHOTS"], exist_ok=True)
                cmd.append(os.environ["PF_SHOTS"])
            proc = await asyncio.create_subprocess_exec(*cmd, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT)
            outb, _ = await asyncio.wait_for(proc.communicate(), 300)
            text = outb.decode()
            print("\n".join(x for x in text.splitlines() if x.startswith(("✓", "ALL OK", "FAIL")) or "Error" in x))
            if proc.returncode != 0:
                print(text[-3000:])
                raise SystemExit(1)
        finally:
            await srun.cleanup()
            await crun.cleanup()
    finally:
        os.environ.pop("RMB_AUTOFLOW_ROOT", None)
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    asyncio.run(main())
