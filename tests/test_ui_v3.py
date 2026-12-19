"""ทดสอบ v3 P0 Foundations (studio/static/v3/: tokens.css, store.js, router.js, boot.js + ไอคอน 2 โทนใน icons.js)

    python tests/test_ui_v3.py                  # ตรรกะ (node) + หน้าเว็บจริง (Playwright) ไม่มี node / playwright = SKIP ส่วนนั้น
    V3_SHOTS=/tmp/v3 python tests/test_ui_v3.py   # เก็บภาพหน้าจอ

ส่วนที่ 1: node tests/ui_v3_unit.mjs (Store + Router ไม่ต้องมีเบราว์เซอร์)
ส่วนที่ 2: เปิด server.make_app จริง + ComfyUI จำลอง (เหมือน test_pipeline_ui) แล้วให้ tests/ui_v3.spec.js ตรวจ:
ค่าเริ่มต้น = v3 · สลับกลับ Classic ผ่าน ⚙ / ?ui=classic (Classic ไม่เปลี่ยน) · hash route ↔ หน้าเดิม · 2 แท็บผู้นำเดียว · จอ 390 px
"""
from __future__ import annotations

import asyncio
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
    return subprocess.run(["node", "-e", "require('playwright')"], capture_output=True).returncode == 0


def run_unit() -> None:
    r = subprocess.run(["node", os.path.join(ROOT, "tests", "ui_v3_unit.mjs")], capture_output=True, text=True)
    print("\n".join(x for x in r.stdout.splitlines() if x.startswith(("ALL OK", "FAIL"))) or r.stdout[-2000:])
    if r.returncode != 0:
        print(r.stdout[-3000:], r.stderr[-3000:])
        raise SystemExit(1)


async def run_browser() -> None:
    tmp = tempfile.mkdtemp(prefix="rmb_v3ui_")
    try:
        work = os.path.join(tmp, "RMB_Video_Source")
        out = os.path.join(work, "outputs")
        os.makedirs(out)
        for d in ("models", "refmods/from_image", "workflows"):
            os.makedirs(os.path.join(work, d), exist_ok=True)
        open(os.path.join(work, "refmods", "from_image", "hero.png"), "wb").write(ts.PNG)
        for sub, name in (("insightface", "inswapper_128.onnx"), ("facerestore_models", "codeformer-v0.1.0.pth")):   # v2.34 Face Swap (โมเดลจำลองบน Drive)
            os.makedirs(os.path.join(work, "models", sub), exist_ok=True)
            open(os.path.join(work, "models", sub, name), "wb").write(b"m" * 4096)
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=320x180:rate=24", "-f", "lavfi",
                        "-i", "sine=frequency=330", "-t", "7", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest",
                        os.path.join(work, "refmods", "dance.mp4")], check=True)      # P6.5 Clone Mode
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=90:duration=6", "-f", "lavfi",
                        "-i", "sine=frequency=1000:duration=5", "-filter_complex", "[0:a]volume=0.05[q];[1:a]volume=0.9[l];[q][l]concat=n=2:v=0:a=1",
                        os.path.join(work, "refmods", "song.wav")], check=True)       # P6.6 MV / Concert
        sample = os.path.join(tmp, "sample.mp4")
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=160x96:rate=24",
                        "-t", "1", "-c:v", "libx264", "-pix_fmt", "yuv420p", sample], check=True)
        os.environ["RMB_AUTOFLOW_ROOT"] = os.path.join(tmp, "RMB_AutoFlow")
        shutil.copytree(os.path.join(ROOT, "docs", "autoflow", "examples", "Projects", "20261215_RainyBangkok"),
                        os.path.join(tmp, "RMB_AutoFlow", "Projects", "20261215_RainyBangkok"))   # P3: โปรเจกต์ AutoFlow ใน Gate 3
        os.environ["RMB_MUSIC_MIGRATE"] = "0"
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
            cmd = ["node", os.path.join(ROOT, "tests", "ui_v3.spec.js"), f"http://127.0.0.1:{sport}"]
            if os.environ.get("V3_SHOTS"):
                os.makedirs(os.environ["V3_SHOTS"], exist_ok=True)
                cmd.append(os.environ["V3_SHOTS"])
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


def main() -> None:
    if not shutil.which("node"):
        print("SKIP: ไม่มี node")
        return
    run_unit()
    if not have_playwright():
        print("SKIP (หน้าเว็บ): ไม่มี playwright")
        return
    asyncio.run(run_browser())


if __name__ == "__main__":
    main()
