"""ทดสอบ 🧬 Clone Mode (Auto-Slice V2V) ส่วนที่เป็นฟังก์ชันล้วน + ที่เก็บแผน (ไม่ต้องมี ComfyUI)

    python tests/test_clone_mode.py
"""
from __future__ import annotations

import os
import shutil
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "studio"))
import clone_mode as cm  # noqa: E402

CHECKS = 0


def ok(cond, msg):
    global CHECKS
    if not cond:
        raise AssertionError(msg)
    CHECKS += 1
    print("✓", msg)


def raises(fn, exc=ValueError):
    try:
        fn()
    except exc:
        return True
    return False


def spans(d):
    return [round(b - a, 3) for a, b in cm.plan_chunks(d)]


def main():
    # ---------------- ตัดชิ้น
    ok(spans(30) == [6.0] * 5, "30 วิ → 5 ชิ้น × 6 วิ")
    ok(spans(33) == [6.0] * 5 + [3.0], "33 วิ → 6+6+6+6+6+3 (เก็บชิ้นท้าย)")
    ok(spans(30.2) == [6.0] * 5, "เศษท้าย < 0.5 วิ (ปัดเฟรม) ไม่ทำเป็นชิ้น")
    ok(spans(4.5) == [4.5], "สั้นกว่า 6 วิ = 1 ชิ้น")
    ok(all(b - a <= cm.CHUNK_SECONDS for a, b in cm.plan_chunks(179)), "ทุกชิ้นยาวไม่เกิน 6 วิ (กติกาตัวร่าง)")
    ok(len(cm.plan_chunks(180)) == 30, "3 นาที = 30 ชิ้น")
    ok(raises(lambda: cm.plan_chunks(0.5)) and raises(lambda: cm.plan_chunks(200)), "สั้นกว่า 1 วิ / ยาวเกิน 180 วิ → ValueError")
    ok(cm.chunk_name(0) == "chunk_01.mp4" and cm.chunk_name(11) == "chunk_12.mp4", "ชื่อไฟล์ chunk_01.mp4 …")
    ok(cm.draft_size((1920, 1080)) == (864, 480) and cm.draft_size((1080, 1920)) == (480, 864) and cm.draft_size(None) == (864, 480),
       "ขนาดตัวร่าง 864×480 ตามทิศต้นฉบับ")
    ok(cm.take_letter(0) == "A" and cm.take_letter(1) == "B", "Take A / B")

    # ---------------- ภาพอ้างอิง + พรอมต์
    g = {"prop": "sword.png", "background": "field.png"}
    ok(cm.chunk_refs(g, None) == g, "ไม่มี override = ใช้ภาพ Global")
    ok(cm.chunk_refs(g, {"background": ""}) == {"prop": "sword.png"}, "override \"\" = ปิดภาพนั้นเฉพาะชิ้น")
    ok(cm.chunk_refs(g, {"prop": "axe.png"}) == {"prop": "axe.png", "background": "field.png"}, "override ทับทีละช่อง")
    ok(cm.chunk_refs({}, {"background": None}) == {}, "None = ใช้ของ Global (ว่าง)")
    ch = cm.characters_for("face.png", {"background": "field.png"})
    ok([c["name"] for c in ch] == ["face", "scene"], "ลำดับภาพ face → (prop) → scene ไม่เว้นช่อง")
    p = cm.compose_prompt({"prompt": "she dances"}, "warm tone", g)
    ok(p.index("<Video 1>") < p.index("<Picture 1>") < p.index("<Picture 2>") < p.index("<Picture 3>") < p.index("she dances") < p.index("warm tone"),
       "พรอมต์ = คำสั่งโคลน + ภาพ 1/2/3 + พรอมต์ชิ้น + Global")
    p2 = cm.compose_prompt({"prompt": "she dances", "prompt_override": "close-up"}, "", {"background": "f.png"})
    ok("close-up" in p2 and "she dances" not in p2 and "match <Picture 2>" in p2, "override แทนพรอมต์ชิ้น · ไม่มี prop = ฉากเป็น <Picture 2>")
    ok("<Picture" not in cm.compose_prompt({}, "x", g, engine="vace"), "VACE: ไม่มีแท็กภาพ (ใช้หน้า 1 ภาพทาง control)")

    plan = {"id": "p1", "name": "clone_x", "engine": "h3", "face": "face.png", "size": [864, 480], "chain_default": True,
            "global": {"prompt": "rice field", "refs": {"prop": "sword.png"}},
            "chunks": [{"start": 0, "end": 6, "file": "_clone/p1/chunk_01.mp4", "prompt": "a", "takes": []},
                       {"start": 6, "end": 9, "file": "_clone/p1/chunk_02.mp4", "prompt": "b", "takes": [], "chain": False},
                       {"start": 9, "end": 15, "file": "_clone/p1/chunk_03.mp4", "prompt": "c", "takes": []}]}
    r = cm.build_request(plan, 1, seed=9)
    ok(r["width"] == 864 and r["height"] == 480 and r["upscale"] == "off" and r["free_vram_each_shot"] is True
       and r["shots"][0]["seconds"] == 3 and r["ref_videos"] == ["_clone/p1/chunk_02.mp4"] and r["seed"] == 9
       and [c["image"] for c in r["characters"]] == ["face.png", "sword.png"] and r["name"] == "clone_x_c02",
       "คำขอของชิ้น: 864×480 · ไม่ Upscale · ล้าง VRAM · <Video 1> = ชิ้นนั้น · หน้า + prop")
    r3 = cm.build_request(plan, 2, first_frame="_clone/p1/last.png")
    ok(r3["shots"][0]["first_frame"] == "_clone/p1/last.png", "Chain Last Frame → first_frame ของช็อต")
    ok([cm.chain_on(plan, i) for i in range(3)] == [False, False, True], "Chain: ชิ้นแรกปิดเสมอ · ปิดรายชิ้นได้ · ที่เหลือตามค่าตั้งต้น")
    plan["chain_default"] = False
    ok(cm.chain_on(plan, 2) is False, "ปิด Chain ตั้งต้นทั้งแผนได้")
    vp = dict(plan, engine="vace")
    rv = cm.build_request(vp, 0)
    ok(rv["control"] == {"video": "_clone/p1/chunk_01.mp4", "type": "canny", "reference": "face.png"} and "characters" not in rv,
       "VACE: ชิ้นเป็นวิดีโอควบคุม + ภาพหน้าเป็น reference")

    # ---------------- Take + ต่อไฟล์
    c = {"takes": [{"file": "a.mp4", "status": "done"}, {"file": "b.mp4", "status": "done", "upscaled": "b_UP.mp4"}], "selected": None}
    ok(cm.selected_take(c)["file"] == "b.mp4" and cm.take_index(c) == 1, "ไม่เลือก = Take ล่าสุดที่เสร็จ")
    c["selected"] = 0
    ok(cm.selected_take(c)["file"] == "a.mp4", "เลือก Take A ได้")
    c["selected"] = None
    pl = {"chunks": [c, {"takes": [{"file": "x.mp4"}]}]}
    ok(cm.join_list(pl) == ["b_UP.mp4", "x.mp4"] and cm.join_list(pl, upscaled=False) == ["b.mp4", "x.mp4"],
       "Join ใช้ไฟล์ Upscale ถ้ามี (ปิดได้)")
    ok(raises(lambda: cm.join_list({"chunks": [c, {"takes": [{"file": None, "status": "running"}]}]})), "ขาดชิ้น → ValueError")

    # ---------------- ที่เก็บแผน (ใช้ ffmpeg จริง)
    tmp = tempfile.mkdtemp(prefix="rmb_clone_")
    try:
        work, refs = os.path.join(tmp, "work"), os.path.join(tmp, "refmods")
        os.makedirs(refs)
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=180x320:rate=24",
                        "-t", "7", "-pix_fmt", "yuv420p", os.path.join(refs, "v.mp4")], check=True)
        open(os.path.join(refs, "f.png"), "wb").write(b"\x89PNG")
        st = cm.ClonePlans(work, refs)
        p = st.create("v.mp4", "f.png", "My Clip!")
        ok(len(p["chunks"]) == 2 and p["size"] == [480, 864] and p["name"] == "clone_My_Clip"
           and os.path.isfile(os.path.join(refs, "_clone", p["id"], "chunk_02.mp4")), "สร้างแผน: แนวตั้ง 480×864 · 2 ชิ้น")
        ok(raises(lambda: st.update(p["id"], {"chunks": [{"i": 5}]})) and raises(lambda: st.update(p["id"], {"chunks": [{"i": -1}]})),
           "เลขชิ้นผิด → ValueError")
        ok(raises(lambda: st.update("nope", {}), KeyError), "ไม่พบแผน → KeyError")
        st.add_take(p["id"], 0, {"id": "j1", "status": "queued", "request": {"seed": 3, "shots": [{"prompt": "x"}]}})
        st.add_take(p["id"], 1, None, {"seed": None})
        ok(st.waiting() == [p["id"]], "Take ที่รอชิ้นก่อนหน้า → waiting()")
        sent = []

        def submit(req):
            sent.append(req)
            return {"id": f"j{len(sent) + 1}", "status": "queued", "request": {**req, "seed": 5}}
        jobs = {"j1": {"status": "running", "results": []}}
        ok(st.dispatch(p["id"], jobs, submit, tmp) == [] and not sent, "ชิ้นก่อนหน้ายังเรนเดอร์ = ยังไม่ส่ง")
        jobs["j1"] = {"status": "error", "error": "boom", "results": []}
        out = st.dispatch(p["id"], jobs, submit, tmp)
        ok(len(out) == 1 and out[0]["chained"] is False and "first_frame" not in sent[0]["shots"][0],
           "ชิ้นก่อนหน้าล้มเหลว = ส่งโดยไม่เชื่อมภาพ")
        q = st.get(p["id"])
        ok(q["chunks"][0]["takes"][0]["status"] == "error" and q["chunks"][1]["takes"][0]["job"] == "j2", "สถานะ Take อัปเดตจากคิว")
        ok(st.list()[0]["chunks"] == 2, "list(): สรุปแผน")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    # ---- v2.31 คู่ช็อต source_shot_NN / output_shot_NN → Projects/<โปรเจกต์>/04_Chunks
    tmp = tempfile.mkdtemp()
    try:
        ind, outd, dest = (os.path.join(tmp, x) for x in ("refmods", "outputs", "Projects/p/04_Chunks"))
        for rel, data in (("refmods/_clone/x/c01.mp4", b"src1"), ("refmods/_clone/x/c02.mp4", b"src2"),
                          ("outputs/clone/a.mp4", b"out-a"), ("outputs/clone/a_up.mp4", b"out-a-up")):
            os.makedirs(os.path.dirname(os.path.join(tmp, rel)), exist_ok=True)
            with open(os.path.join(tmp, rel), "wb") as fh:
                fh.write(data)
        plan = {"id": "251218_ab12cd", "name": "clone_dance", "chunks": [
            {"file": "_clone/x/c01.mp4", "takes": [{"file": "clone/a.mp4", "upscaled": "clone/a_up.mp4"}], "selected": 0},
            {"file": "_clone/x/c02.mp4", "takes": []}]}
        ok(cm.project_id(plan) == "clone_dance_251218_ab12cd", "project_id = <ชื่อ>_<id>")
        ok(cm.pair_names(0) == ("source_shot_01.mp4", "output_shot_01.mp4"), "ชื่อคู่ source_shot_01 / output_shot_01")
        r = cm.export_pairs(plan, ind, outd, dest)
        ok(r["files"] == ["source_shot_01.mp4", "output_shot_01.mp4"] and r["skipped"] == [2] and r["copied"] == 2, "คัดลอกคู่ของช็อตที่มีผล · ช็อตที่ยังไม่มีผล = ข้าม")
        with open(os.path.join(dest, "output_shot_01.mp4"), "rb") as fh:
            ok(fh.read() == b"out-a-up", "OUTPUT ใช้ไฟล์ Upscale ถ้ามี")
        ok(cm.export_pairs(plan, ind, outd, dest)["copied"] == 0, "กดซ้ำ = ไม่คัดลอกซ้ำ")
        ok(cm.export_pairs(plan, ind, outd, dest, [1])["files"] == [], "เลือกเฉพาะช็อต 2 (ยังไม่มีผล) = ว่าง")
        ok(not [f for f in os.listdir(dest) if f.endswith(".part")], "ไม่มีไฟล์ .part ค้าง")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    print(f"ALL OK ({CHECKS} checks)")


if __name__ == "__main__":
    main()
