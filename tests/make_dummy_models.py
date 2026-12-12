"""สร้างไฟล์โมเดล "ว่าง" ตามชื่อใน registry + ภาพ/วิดีโอทดสอบ เพื่อให้ ComfyUI validate workflow ได้โดยไม่ต้องโหลดโมเดลจริง

    python tests/make_dummy_models.py /tmp/ctest
    python ComfyUI/main.py --cpu --extra-model-paths-config /tmp/ctest/extra.yaml \
        --input-directory /tmp/ctest/input --output-directory /tmp/ctest/output
"""
import os
import subprocess
import sys

import yaml

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
base = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else "/tmp/ctest")
reg = yaml.safe_load(open(os.path.join(ROOT, "config", "models_registry.yaml"), encoding="utf-8"))
folders = set()
for f in reg["files"].values():
    os.makedirs(os.path.join(base, "models", f["folder"]), exist_ok=True)
    open(os.path.join(base, "models", f["folder"], f["file"]), "a").close()
    folders.add(f["folder"])
with open(os.path.join(base, "extra.yaml"), "w") as fh:
    fh.write(f"dummy:\n    base_path: {base}/models\n" + "".join(f"    {d}: {d}\n" for d in sorted(folders)))
for d in ("input", "output"):
    os.makedirs(os.path.join(base, d), exist_ok=True)
for name, color in (("tine00.png", "orange"), ("cat00.png", "royalblue")):
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", f"color=c={color}:s=512x512",
                    "-frames:v", "1", os.path.join(base, "input", name)], check=True)
subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=320x192:rate=24",
                "-f", "lavfi", "-i", "sine=frequency=440", "-t", "1", "-c:v", "libx264", "-pix_fmt", "yuv420p",
                "-c:a", "aac", os.path.join(base, "output", "test.mp4")], check=True)
print("ok", base)
