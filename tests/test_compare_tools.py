"""ทดสอบ ⇆ Before / After Pro (v3 P6.7) ส่วนฟังก์ชันล้วน + Export ด้วย ffmpeg จริง

    python tests/test_compare_tools.py
"""
from __future__ import annotations

import os
import shutil
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "studio"))
import compare_tools as ct  # noqa: E402

CHECKS = 0


def ok(cond, msg):
    global CHECKS
    if not cond:
        raise AssertionError(msg)
    CHECKS += 1
    print("✓", msg)


REG = {"presets": {"p1": {"label": "MiniMax H3 Ref2VA · Official + LoRA 4-step ★", "turbo_lora": [{}],
                          "sampling": {"turbo": {"steps": 4, "sampler": "res_multistep", "scheduler": "simple"},
                                       "base": {"steps": 20, "sampler": "res_multistep", "scheduler": "simple"}}},
                   "p2": {"label": "Wan 2.1 T2V 1.3B · เบา", "sampling": {"base": {"steps": 30, "sampler": "uni_pc", "scheduler": "simple"}}}},
       "upscalers": {"seedvr2": {"label": "SeedVR2 (×2)"}}}
F = lambda n: {"filename": n, "subfolder": "", "type": "output"}  # noqa: E731
JOBS = {
    "j1": {"id": "j1", "name": "a", "mode": "ref2va", "request": {"preset": "p1", "seed": 5, "upscale": "seedvr2",
           "shots": [{"prompt": "cat"}, {"prompt": "dog"}]},
           "results": [{"shot": 1, "file": F("a1.mp4"), "upscaled": F("a1_UP.mp4"), "seed": 5},
                       {"shot": 2, "file": F("a2.mp4"), "seed": 6}], "full": F("a_FULL.mp4")},
    "j2": {"id": "j2", "name": "b", "mode": "fl2va", "request": {"preset": "p2", "seed": 9, "turbo": False, "render": {"steps": 12},
           "shots": [{"prompt": "dog"}]}, "results": [{"shot": 1, "file": F("b1.mp4"), "seed": 9}]},
    "u1": {"id": "u1", "name": "up", "mode": "upscale", "request": {"upscale": "seedvr2", "files": ["b1.mp4"]},
           "results": [{"shot": 1, "file": F("b1.mp4"), "upscaled": F("b1_UP.mp4")}]},
}


def main():
    ok(ct.short_model("MiniMax H3 Ref2VA · Official + LoRA 4-step ★") == "MiniMax H3 Ref2VA", "ชื่อโมเดลสั้น")
    r = ct.recipe_for(JOBS, "a2.mp4", REG)
    ok(r["job"] == "j1" and r["steps"] == 4 and r["sampler"] == "res_multistep" and r["seed"] == 6 and r["prompt"] == "dog"
       and r["upscale"] is None and r["turbo"] is True, "สูตรของช็อต 2: Turbo 4 สเต็ป · seed ของช็อต · prompt ของช็อต")
    r = ct.recipe_for(JOBS, "a1_UP.mp4", REG)
    ok(r["upscale"] == "SeedVR2 (×2)" and r["source"] == "a1.mp4" and r["seed"] == 5, "ไฟล์ Upscale ในงานเดียวกัน → สูตร + Upscale")
    r = ct.recipe_for(JOBS, "b1.mp4", REG)
    ok(r["job"] == "j2" and r["steps"] == 12 and r["sampler"] == "uni_pc" and r["turbo"] is None, "render.steps ทับค่า preset · ไม่มี Turbo LoRA = None")
    r = ct.recipe_for(JOBS, "b1_UP.mp4", REG)
    ok(r["job"] == "j2" and r["upscale"] == "SeedVR2 (×2)" and r["source"] == "b1.mp4", "งาน Upscale อย่างเดียว → สูตรของต้นฉบับ + Upscale")
    ok(ct.recipe_for(JOBS, "a_FULL.mp4", REG)["prompt"] == "cat / dog", "ไฟล์รวม _FULL → prompt ทุกช็อต")
    ok(ct.recipe_for(JOBS, "none.mp4", REG)["job"] is None, "ไม่มีประวัติ → ว่าง")
    rr = ct.with_media(ct.recipe_for(JOBS, "a2.mp4", REG), {"size": [864, 480], "fps": 24.0, "seconds": 6.0})
    ok(ct.badge(rr) == "steps 4 | res_multistep | MiniMax H3 Ref2VA | 864x480 | seed 6", "ป้าย steps | sampler | model | resolution | seed")
    ok(ct.badge({}) == "— | — | — | — | —", "ป้ายว่าง = —")
    d = {x["key"]: x for x in ct.diff_rows(rr, ct.with_media(ct.recipe_for(JOBS, "b1.mp4", REG), {"size": [864, 480]}))}
    ok(not d["steps"]["same"] and d["resolution"]["same"] and "scheduler" in d, "diff: steps ต่าง · ความละเอียดเหมือน")
    g, size = ct.export_graph("sbs", (864, 480), (1728, 960))
    ok(size == [1728, 480] and "hstack" in g, "sbs: ปรับสูงเท่ากัน วางซ้าย-ขวา")
    g, size = ct.export_graph("slider", (1920, 1080), (864, 480), 25)
    ok(size == [1920, 1080] and "crop=480:1080" in g and "overlay" in g, "slider: A ทับซ้าย 25%")
    g, size = ct.export_graph("sbs", (3840, 2160), (3840, 2160))
    ok(size == [3840, 1080], "สูงสุด 1080p ต่อฝั่ง")
    tmp = tempfile.mkdtemp(prefix="rmb_cmp_t_")
    try:
        a, b = os.path.join(tmp, "a.mp4"), os.path.join(tmp, "b.mp4")
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=320x180:rate=24", "-f", "lavfi",
                        "-i", "sine=frequency=300", "-t", "1.5", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", a], check=True)
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "smptebars=size=640x360:rate=24", "-t", "2",
                        "-pix_fmt", "yuv420p", b], check=True)
        pa = ct.probe(a)
        ok(pa["size"] == [320, 180] and pa["fps"] == 24 and pa["audio"] and ct.probe(b)["audio"] is False, "probe: ขนาด / fps / มีเสียงไหม")
        info = ct.export_compare(a, b, os.path.join(tmp, "o", "s.mp4"), "sbs", badges=("A x", "B y"), audio="a")
        ok(info["size"] == [640, 180] and info["audio"] == "a" and ct.probe(os.path.join(tmp, "o", "s.mp4"))["audio"], "Export sbs + ป้าย + เสียง A")
        info = ct.export_compare(a, b, os.path.join(tmp, "o", "l.mp4"), "slider", 60, audio="b")
        ok(info["size"] == [320, 180] and info["audio"] is None, "Export slider · เลือกเสียง B ที่ไม่มีเสียง = ไม่มีเสียง")
        ok(not [f for f in os.listdir(os.path.join(tmp, "o")) if f.endswith(".part")], "ไม่มีไฟล์ .part ค้าง")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    print(f"ALL OK ({CHECKS} checks)")


if __name__ == "__main__":
    main()
