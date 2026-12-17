"""ทดสอบ Smart Output Naming (studio/naming.py)

    python tests/test_naming.py
"""
import os
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "studio"))
import naming  # noqa: E402

N = 0


def ok(cond, msg):
    global N
    assert cond, msg
    N += 1
    print("✓", msg)


def main():
    tmp = tempfile.mkdtemp(prefix="rmb_name_")
    files = {}
    for w, h in ((864, 480), (1728, 960), (2592, 1440), (480, 864)):
        p = os.path.join(tmp, f"v{w}x{h}.mp4")
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", f"color=c=gray:s={w}x{h}:r=24",
                        "-t", "0.2", "-c:v", "libx264", "-pix_fmt", "yuv420p", p], check=True)
        files[(w, h)] = p
    ok(naming.probe(files[(864, 480)]) == (864, 480), "ffprobe อ่านขนาดจริง 864×480")
    ok(naming.probe(files[(480, 864)]) == (480, 864), "แนวตั้ง 480×864")
    ok(naming.probe(os.path.join(tmp, "none.mp4")) is None, "ไฟล์ไม่มี = None ไม่ error")

    ok(naming.level(864, 480) == "480p" and naming.level(1728, 960) == "1080p" and naming.level(2592, 1440) == "2K"
       and naming.level(3456, 1920) == "4K" and naming.level(960, 1728) == "1080p",
       "ระดับความละเอียด: 864×480=480p, 1728×960=1080p, 2592×1440=2K, 3456×1920=4K (แนวตั้งก็ได้)")

    ok(naming.render_name("H3_Ref2VA_20261214_150002", 1, 1, (864, 480), ".mp4") == "H3_Ref2VA_20261214_150002_864x480.mp4",
       "เรนเดอร์ครั้งแรก: {ชื่อ}_{เวลา}_{W}x{H}.mp4")
    ok(naming.render_name("job_20261214_150002", 2, 3, (864, 480), ".mp4") == "job_20261214_150002_s02_864x480.mp4",
       "หลายช็อต: ต่อ _s02 ก่อนขนาด")

    src = "H3_Ref2VA_20261214_150002_864x480.mp4"
    ok(naming.upscaled_name(src, (1728, 960), ["SeedVR2"]) == "H3_Ref2VA_20261214_150002_864x480_UP-1080p_SeedVR2.mp4", "SeedVR2 → _UP-1080p_SeedVR2")
    ok(naming.upscaled_name(src, (1728, 960), ["FlashVSR1.1"]).endswith("_UP-1080p_FlashVSR1.1.mp4"), "FlashVSR → _UP-1080p_FlashVSR1.1")
    ok(naming.upscaled_name(src, (2592, 1440), ["SeedVR2", "FlashVSR1.1"]).endswith("_864x480_UP-2K_SeedVR2-FlashVSR1.1.mp4"),
       "2 ต่อ → _UP-2K_SeedVR2-FlashVSR1.1")
    ok(naming.upscaled_name(src, (1728, 960), ["UltraSharp"], fixed_level="4x").endswith("_UP-4x_UltraSharp.mp4"), "UltraSharp → _UP-4x_UltraSharp")
    ok(naming.upscaled_name("RMB_up_ab12_seedvr2_00007_.mp4", (1728, 960), ["SeedVR2"]) == "RMB_up_ab12_seedvr2_UP-1080p_SeedVR2.mp4",
       "ตัด counter ของ ComfyUI (_00007_) ออก")
    once = naming.upscaled_name(src, (2592, 1440), ["SeedVR2", "FlashVSR1.1"])
    ok(naming.upscaled_name(once, (2592, 1440), ["SeedVR2", "FlashVSR1.1"]) == once, "สูตรเดิมซ้ำ: ไม่ต่อ tag ซ้ำ")
    ok(naming.upscaled_name(once, (5184, 2880), ["FlashVSR1.1"]) == once[:-4] + "_UP-4K_FlashVSR1.1.mp4", "อัพสเกลต่อ: ต่อ tag ใหม่")

    ok(naming.source_stems(src[:-4] + "_UP-1080p_SeedVR2_v2.mp4") == [src[:-4]], "⇆ source_stems: ตัด _UP-... (+ _v2) ได้ชื่อต้นฉบับ")
    ok(naming.source_stems("a_UP-480p_X_UP-4x_UltraSharp.mp4") == ["a_UP-480p_X", "a"], "⇆ source_stems: อัพสเกลต่อ → ไฟล์ก่อนหน้าก่อน แล้วต้นฉบับ")
    ok(naming.source_stems("b_UP_SeedVR2.png") == ["b"] and naming.source_stems(src) == [] and naming.source_stems("_UP-x.mp4") == [],
       "⇆ source_stems: _UP_ (ไม่มีขนาด) ได้ · ไฟล์ที่ไม่ใช่ผลอัพสเกล → []")

    a = os.path.join(tmp, "x.mp4")
    open(a, "w").close()
    ok(naming.unique(a).endswith("x_v2.mp4"), "ชื่อชน: ต่อท้าย _v2 ไม่เขียนทับ")
    open(os.path.join(tmp, "x_v2.mp4"), "w").close()
    ok(naming.unique(a).endswith("x_v3.mp4"), "ชื่อชนซ้ำ: _v3")

    item = {"filename": "v864x480.mp4", "subfolder": "", "type": "output"}
    new = naming.rename_output(tmp, item, "x.mp4")
    ok(new["filename"] == "x_v3.mp4" and os.path.exists(os.path.join(tmp, "x_v3.mp4")) and os.path.exists(a),
       "rename_output ไม่ทับไฟล์ที่มีอยู่")
    print(f"ALL OK ({N} checks)")


if __name__ == "__main__":
    main()
