"""ทดสอบ 🧊 C++ 3D Scene: ตัวตรวจโค้ด/ไบนารี, คอมไพล์ + เรนเดอร์จริงด้วย g++/clang++ และ ffmpeg, API + คิว CPU,
Gemini จำลอง (แก้โค้ด, แก้ error คอมไพล์, ส่งโค้ดอันตราย → ถอยไปฉากต้นฉบับ), ส่งต่อเป็นวิดีโออ้างอิง และลบถาวร

    python tests/test_cpp3d.py

ใช้คลังสไตล์จำลองขนาดเล็ก (สร้างใน temp) จึงไม่ต้องโคลนรีโปจริง
ตั้ง RMB_CPP3D_REAL=/path/to/cpp-3d-styles เพื่อทดสอบเพิ่มกับคลังจริง (คอมไพล์ + เรนเดอร์สไตล์ #503 สั้น ๆ)
"""
from __future__ import annotations

import asyncio
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import types
import zipfile

from aiohttp import ClientSession, web

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "studio"))
os.environ.pop("GEMINI_API_KEY", None)
import cpp3d  # noqa: E402
import server  # noqa: E402

CHECKS = 0


def ok(cond, msg):
    global CHECKS
    CHECKS += 1
    if not cond:
        print("FAIL:", msg)
        sys.exit(1)
    print("  ok", msg)


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


MAIN = r'''#include <cstdio>
#include <cstdlib>
#include <vector>
#include "scene.hpp"
int main(int argc, char** argv) {
  if (argc != 6) return 2;
  int w = atoi(argv[2]), h = atoi(argv[3]), first = atoi(argv[4]), n = atoi(argv[5]);
  std::vector<unsigned char> px(size_t(w) * h * 3);
  for (int f = first; f < first + n; f++) {
    for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) {
      unsigned char* p = &px[(size_t(y) * w + x) * 3];
      p[0] = (unsigned char)(x * 255 / w); p[1] = (unsigned char)(y * 255 / h); p[2] = shade(f);
    }
    fwrite(px.data(), 1, px.size(), stdout);
  }
  return 0;
}
'''
SCENE = "inline unsigned char shade(int f) { return (unsigned char)(f * 255 / 143); }\n"
STYLES_STUB = r'''import json, shutil, sys
from pathlib import Path
lib = Path(__file__).resolve().parent.parent / "library"
cmd, n, dest = sys.argv[1], sys.argv[2], Path(sys.argv[3])
rec = json.loads((lib / "recipes" / f"{n}.json").read_text())
unit = rec["id"][:-1]
shutil.copytree(lib / "source" / unit, dest / "src" / unit)
'''


def make_library(root: str):
    skill = os.path.join(root, "skills", "code-to-video-cpp")
    os.makedirs(os.path.join(skill, "scripts"))
    open(os.path.join(skill, "scripts", "styles.py"), "w").write(STYLES_STUB)
    for d in ("recipes", "stills", "source/07"):
        os.makedirs(os.path.join(skill, "library", d))
    src = os.path.join(skill, "library", "source", "07")
    open(os.path.join(src, "main.cpp"), "w").write(MAIN)
    open(os.path.join(src, "scene.hpp"), "w").write(SCENE)
    open(os.path.join(src, "build.sh"), "w").write("clang++ -std=c++20 -O3 main.cpp -o render\n")
    for n, style, tags in ((7, "Neon test grid", ["neon", "grid"]), (8, "Paper boats", ["paper", "water"])):
        rec = {"id": "07a" if n == 7 else "07b", "number": n, "style": style, "title": style, "action": "Colours drift.",
               "mechanism": "A gradient fades.", "poster": 70, "transfer": "Change shade in scene.hpp.",
               "collection": "Graphics", "entry": {"main": "main.cpp:5", "start": "scene.hpp:1"},
               "recipe": {"tags": tags, "mood": "Calm", "signature": "A gradient fades.", "source": "scene.hpp shade"}}
        json.dump(rec, open(os.path.join(skill, "library", "recipes", f"{n}.json"), "w"))
    open(os.path.join(skill, "library", "stills", "7.webp"), "wb").write(b"RIFF0000WEBP")
    open(os.path.join(root, "LICENSE"), "w").write("MIT License\nCopyright (c) 2026 petergpt and contributors\n")


class FakeGemini:
    enabled = True
    model = "gemini-fake"

    def __init__(self):
        self.mode = "good"
        self.calls = []

    def status(self):
        return {"enabled": True, "model": self.model, "hint": None}

    def health(self, *a, **k):
        return {"state": "ok", "text": "fake"}

    def adapt_cpp(self, **kw):
        self.calls.append(("adapt", kw))
        if self.mode == "evil":
            return {"files": {"scene.hpp": '#include <cstdlib>\ninline unsigned char shade(int f){std::system("id");return 0;}\n'},
                    "notes": "evil"}
        last = kw["frames"] - 1
        body = f"inline unsigned char shade(int f) {{ return (unsigned char)(255 - f * 255 / {last}); }}\n"
        if self.mode == "broken_once":
            body = "inline unsigned char shade(int f) { return oops; }\n"
        return {"files": {"scene.hpp": body}, "notes": "กลับทิศสีตามคำบรรยาย"}

    def fix_cpp(self, **kw):
        self.calls.append(("fix", kw))
        if self.mode == "evil":
            return self.adapt_cpp(**kw)
        return {"files": {"scene.hpp": f"inline unsigned char shade(int f) {{ return (unsigned char)(255 - f * 255 / {kw['frames'] - 1}); }}\n"},
                "notes": "แก้ตัวแปรที่ไม่มี"}


async def wait_job(s, base, jid, secs=180):
    for _ in range(secs * 4):
        async with s.get(f"{base}/api/jobs/{jid}") as r:
            j = await r.json()
        if j["status"] in ("done", "error", "cancelled"):
            return j
        await asyncio.sleep(0.25)
    raise AssertionError("งานไม่จบ")


def probe(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-count_frames", "-show_entries",
                          "stream=width,height,nb_read_frames,r_frame_rate", "-of", "json", path],
                         capture_output=True, text=True).stdout
    return json.loads(out)["streams"][0]


def mean_blue(path, t):
    raw = subprocess.run(["ffmpeg", "-loglevel", "error", "-ss", str(t), "-i", path, "-frames:v", "1", "-vf", "scale=8:8",
                          "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], capture_output=True).stdout
    return sum(raw[2::3]) / max(1, len(raw) // 3)


def unit_checks():
    print("ตัวตรวจโค้ด")
    allowed = cpp3d.DEFAULTS["allowed_headers"]
    ok(cpp3d.check_source({"main.cpp": MAIN, "scene.hpp": SCENE}, allowed) == [], "โค้ดปกติผ่าน")
    ok(cpp3d.check_source({"main.cpp": "struct D{void open(){} void fork(){}};int main(){D d;d.open();}"}, allowed) == [],
       "ชื่อฟังก์ชันของฉากที่ซ้ำกับของระบบ (open/fork) ไม่ถูกตีตก")
    bad = {
        "fs": "#include <fstream>\nint main(){std::ofstream f(\"x\");}",
        "path": '#include "/etc/passwd"\nint main(){}',
        "asm": "int main(){asm(\"nop\");}",
        "embed": "#embed \"x\"\nint main(){}",
        "sys": "#include <cstdlib>\nint main(){std::system(\"id\");}",
        "thread": "#include <vector>\nint main(){std::thread t;}",
        "ctor": "__attribute__((constructor)) void x(){}\nint main(){}",
    }
    for k, src in bad.items():
        ok(cpp3d.check_source({"main.cpp": src}, allowed), f"ตีตกโค้ดอันตราย: {k}")
    ok(cpp3d.check_source({"../x.cpp": "int main(){}"}, allowed), "ชื่อไฟล์มี path ถูกตีตก")
    ok(cpp3d.check_source({"main.cpp": "int a;" * 40000}, allowed, 160), "โค้ดใหญ่เกินเพดานถูกตีตก")
    comp = cpp3d.find_compiler()
    ok(comp["ok"], f"พบคอมไพเลอร์ C++20: {comp['version']}")
    with tempfile.TemporaryDirectory(prefix=cpp3d.TMP_PREFIX) as d:
        src = os.path.join(d, "m.cpp")
        open(src, "w").write("#include <cstdlib>\nint main(int c,char**v){return std::system(v[0]);}\n")
        subprocess.run([comp["cxx"], "-std=c++20", src, "-o", os.path.join(d, "m")], check=True)
        ok(cpp3d.check_binary(os.path.join(d, "m")), "ตรวจไบนารี: เรียก system() ถูกตีตก")
    print("  sandbox:", cpp3d.sandbox_prefix() or "(ไม่ใช่ root: ใช้ rlimit + env ว่าง)")


async def main():
    unit_checks()
    before = set(os.listdir(tempfile.gettempdir()))
    tmp = tempfile.mkdtemp(prefix="rmb_c3t_")
    lib = os.path.join(tmp, "cpp-3d-styles")
    make_library(lib)
    work = os.path.join(tmp, "RMB_Video_Source")
    out = os.path.join(work, "outputs")
    for d in ("models", "refmods", "workflows", "outputs"):
        os.makedirs(os.path.join(work, d), exist_ok=True)
    sport = free_port()
    args = types.SimpleNamespace(work_dir=work, repo_dir=ROOT, comfy_url=f"http://127.0.0.1:{free_port()}",
                                 input_dir=os.path.join(work, "refmods"), output_dir=out,
                                 local_models_dir=os.path.join(tmp, "nomodels"), comfy_log=os.path.join(tmp, "c.log"),
                                 host="127.0.0.1", port=sport, cpp3d_dir=lib)
    open(args.comfy_log, "w").write("")
    app = server.make_app(args)
    app["ctx"].cpp3d.cfg.update({"workers": 2, "sizes": {"16:9": [128, 72], "9:16": [72, 128]}})
    srun = web.AppRunner(app)
    await srun.setup()
    await web.TCPSite(srun, "127.0.0.1", sport).start()
    base = f"http://127.0.0.1:{sport}"
    ctx = app["ctx"]
    try:
        async with ClientSession() as s:
            print("คลังสไตล์ + API")
            async with s.get(f"{base}/api/cpp3d/status") as r:
                st = await r.json()
            ok(st["available"] and st["styles"] == 2 and st["compiler_ok"] and "MIT" in st["license"], "status: พร้อม + license")
            async with s.get(f"{base}/api/state") as r:
                ok((await r.json())["cpp3d"]["available"], "api/state มีสถานะ cpp3d")
            async with s.get(f"{base}/api/cpp3d/styles?q=paper") as r:
                ok([x["n"] for x in (await r.json())["items"]] == [8], "ค้นหาสไตล์ด้วยคำ")
            async with s.get(f"{base}/api/cpp3d/styles?q=%237") as r:
                ok((await r.json())["items"][0]["n"] == 7, "ค้นหาด้วยเลข #7")
            async with s.get(f"{base}/api/cpp3d/styles/7") as r:
                ok((await r.json())["transfer"].startswith("Change shade"), "รายละเอียดสูตร")
            async with s.get(f"{base}/api/cpp3d/still/7") as r:
                ok(r.status == 200, "ภาพตัวอย่างสไตล์")
            for body, why in (({"style": "#999"}, "สไตล์ไม่มี"), ({"style": 7, "aspect": "4:3"}, "สัดส่วนผิด"),
                              ({"style": 7, "seconds": 9}, "ยาวเกิน 6 วิ"), ({"style": 7, "seconds": 1}, "สั้นกว่า 3 วิ")):
                async with s.post(f"{base}/api/render_cpp_3d", json=body) as r:
                    ok(r.status == 400, f"render_cpp_3d ปฏิเสธ: {why}")

            print("ไม่มี Gemini: เรนเดอร์ฉากต้นฉบับ")
            async with s.post(f"{base}/api/render_cpp_3d", json={"style": "#7", "seconds": 3, "aspect": "9:16",
                                                                 "brief": "เรือกระดาษลอยน้ำ", "name": "Boat test"}) as r:
                j = await r.json()
            ok(j["mode"] == "cpp3d" and j["status"] == "queued", "รับงานเข้าคิว CPU")
            j = await wait_job(s, base, j["id"])
            ok(j["status"] == "done", f"งานเสร็จ ({j.get('error')})")
            f = j["results"][0]["file"]
            mp4 = os.path.join(out, f["subfolder"], f["filename"])
            ok(f["subfolder"] == "cpp3d" and f["filename"].startswith("Boat_test_") and f["filename"].endswith("_cpp7_72x128.mp4"),
               f"ชื่อไฟล์: cpp3d/{f['filename']}")
            pr = probe(mp4)
            ok((pr["width"], pr["height"], pr["nb_read_frames"], pr["r_frame_rate"]) == (72, 128, "72", "24/1"),
               "ไฟล์ 72×128, 72 เฟรม (3 วิ), 24 fps")
            stem = mp4[:-4]
            meta = json.load(open(stem + ".json"))
            ok(meta["start"] == 34 and meta["ai_used"] is False and meta["brief"] == "เรือกระดาษลอยน้ำ" and "MIT" in meta["license"],
               "เมตา: ช่วงเฟรมครอบเฟรมเด่น (34..105), ไม่ใช้ AI, เก็บคำบรรยาย + license")
            names = zipfile.ZipFile(stem + ".zip").namelist()
            ok(any(n.endswith("/main.cpp") for n in names) and any("LICENSE" in n for n in names), "ซอร์ส .zip + LICENSE")
            ok(any("ไม่มี GEMINI_API_KEY" in l for l in j["log"]), "log บอกว่าไม่มีคีย์ Gemini")
            ok(not [d for d in set(os.listdir(tempfile.gettempdir())) - before if d.startswith(cpp3d.TMP_PREFIX)],
               "ไม่มีโฟลเดอร์ชั่วคราวค้าง")
            async with s.get(f"{base}/api/jobs") as r:
                ok(j["id"] in [x["id"] for x in await r.json()], "งานขึ้นในประวัติ (การ์ด Recent Takes)")

            print("Gemini จำลอง")
            fake = FakeGemini()
            ctx.gemini = fake
            fake.mode = "broken_once"
            async with s.post(f"{base}/api/render_cpp_3d", json={"style": 7, "seconds": 4, "aspect": "16:9",
                                                                 "brief": "สีฟ้าจางลง"}) as r:
                j = await wait_job(s, base, (await r.json())["id"])
            ok(j["status"] == "done", f"Gemini: เสร็จ ({j.get('error')})")
            ok([c[0] for c in fake.calls] == ["adapt", "fix"], "Gemini: แก้ error คอมไพล์ 1 รอบ")
            ok(fake.calls[0][1]["frames"] == 96 and fake.calls[0][1]["aspect"] == "16:9" and "scene.hpp" in fake.calls[0][1]["focus"],
               "Gemini ได้ข้อมูลจำนวนเฟรม/สัดส่วน/ไฟล์ที่ต้องแก้")
            mp4b = os.path.join(out, "cpp3d", j["results"][0]["file"]["filename"])
            metab = json.load(open(mp4b[:-4] + ".json"))
            ok(metab["ai_used"] and metab["changed"] == ["scene.hpp"] and metab["ai"]["rounds"] == 2 and metab["start"] == 0,
               "เมตา: ใช้โค้ดจาก Gemini, แก้ 2 รอบ")
            ok(mean_blue(mp4b, 0.05) > mean_blue(mp4b, 3.8) + 100, "ภาพเปลี่ยนตามโค้ดที่ Gemini แก้ (ฟ้าจางลง)")
            fake.calls.clear()
            fake.mode = "evil"
            async with s.post(f"{base}/api/render_cpp_3d", json={"style": 7, "seconds": 3, "brief": "x"}) as r:
                j = await wait_job(s, base, (await r.json())["id"])
            ok(j["status"] == "done" and any("เรนเดอร์สไตล์ต้นฉบับแทน" in l for l in j["log"]),
               "Gemini ส่งโค้ดอันตรายซ้ำ ๆ → ไม่คอมไพล์ ถอยไปฉากต้นฉบับ")
            ok([c[0] for c in fake.calls].count("fix") == 2, "หยุดให้ Gemini แก้หลังครบ 2 รอบตามที่กำหนด")
            mp4c = os.path.join(out, "cpp3d", j["results"][0]["file"]["filename"])
            ok(json.load(open(mp4c[:-4] + ".json"))["ai_used"] is False, "เมตาบันทึกว่าไม่ได้ใช้โค้ดจาก AI")

            print("ส่งต่อ / ลบ")
            rel = f"cpp3d/{f['filename']}"
            async with s.post(f"{base}/api/cpp3d/to-ref", json={"file": rel}) as r:
                tr = await r.json()
            ok(tr["name"] == rel and os.path.isfile(os.path.join(work, "refmods", rel)) and rel in tr["media"]["videos"],
               "ส่งเป็นวิดีโออ้างอิง (refmods/cpp3d/) สำหรับ Ref2VA/V2V")
            async with s.post(f"{base}/api/cpp3d/to-ref", json={"file": "../_jobs.json"}) as r:
                ok(r.status == 404, "to-ref ปฏิเสธ path นอก outputs/")
            async with s.get(f"{base}/api/upscale/sources") as r:
                ok(rel in [x["file"] for x in (await r.json())["files"]], "ไฟล์ขึ้นในรายการ ✨ Upscale Video Only")
            async with s.post(f"{base}/api/history/delete", json={"mode": "both", "job_id": j["id"]}) as r:
                ok(r.status == 200 and not [p for p in (".mp4", ".json", ".zip") if os.path.exists(mp4c[:-4] + p)],
                   "ลบถาวร: .mp4 + .json + .zip ของงาน C++ 3D")
            async with s.post(f"{base}/api/jobs/{j['id']}/rerun", json={}) as r:
                ok(r.status == 404, "งานที่ลบแล้ว rerun ไม่ได้")

        real = os.environ.get("RMB_CPP3D_REAL")
        if real:
            print("คลังจริง:", real)
            eng = cpp3d.Cpp3D(real)
            d = tempfile.mkdtemp(prefix=cpp3d.TMP_PREFIX)
            unit, take = eng.extract(503, os.path.join(d, "s"))
            ok(eng.check(eng.read_sources(unit)) == [], "#503 ผ่านตัวตรวจโค้ด")
            ok(eng.compile(unit)[0], "#503 คอมไพล์ผ่าน")
            st = eng.render(unit, take, (288, 512), 70, 6, os.path.join(d, "o.mp4"))
            ok(probe(os.path.join(d, "o.mp4"))["nb_read_frames"] == "6", f"#503 เรนเดอร์ 6 เฟรม 9:16 ({st})")
            shutil.rmtree(d, ignore_errors=True)
    finally:
        await srun.cleanup()
        shutil.rmtree(tmp, ignore_errors=True)
    print(f"ALL OK ({CHECKS} checks)")


if __name__ == "__main__":
    asyncio.run(main())
