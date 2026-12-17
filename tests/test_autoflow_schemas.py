"""ทดสอบ Schema ของ RMB AutoFlow เฟส 1 (docs/autoflow/)

    python tests/test_autoflow_schemas.py

ตรวจว่า: schema ทุกไฟล์ถูกต้องตาม Draft 2020-12, ไฟล์ตัวอย่างผ่านทั้งหมด,
และไฟล์ที่ผิดกติกาสำคัญถูกจับได้ (ทั้งระดับ schema และกติกาข้ามไฟล์)
"""
import copy
import glob
import json
import os
import shutil
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
AF = os.path.join(ROOT, "docs", "autoflow")
sys.path.insert(0, os.path.join(AF, "tools"))
import validate_autoflow as va  # noqa: E402
from jsonschema import Draft202012Validator  # noqa: E402

N = 0
EX = os.path.join(AF, "examples")
MV = os.path.join(EX, "Projects", "20261215_RainyBangkok")
DR = os.path.join(EX, "Projects", "20261216_LastTrainHome")


def ok(cond, msg):
    global N
    assert cond, msg
    N += 1
    print("✓", msg)


def load(p):
    with open(p, encoding="utf-8") as fh:
        return json.load(fh)


def errors_of(doc, where="test"):
    return va.validate_document(doc, where).errors


def expect_error(doc, needle, msg):
    errs = errors_of(doc)
    ok(any(needle in e for e in errs), f"{msg} (คาดว่าเจอ '{needle}')" + ("" if errs else " -> ไม่มี error"))


def main():
    # ---------- schema ถูกต้อง
    for p in sorted(glob.glob(os.path.join(AF, "schemas", "*.schema.json"))):
        Draft202012Validator.check_schema(load(p))
        ok(True, f"schema ถูกต้อง: {os.path.basename(p)}")

    # ---------- ตัวอย่างผ่านทั้งหมด
    rep = va.validate_path(EX)
    for e in rep.errors:
        print("  ", e)
    ok(not rep.errors, "ไฟล์ตัวอย่างทั้งหมดผ่าน (ERROR 0)")
    ok(not rep.warnings, "ไฟล์ตัวอย่างไม่มี WARN")
    ok(len(load(os.path.join(MV, "02_Storyboard", "storyboard.json"))["shots"]) == 20, "MV ตัวอย่างมี 20 ช็อต (2 นาที)")
    ok(len(load(os.path.join(DR, "02_Storyboard", "storyboard.json"))["shots"]) == 20, "ละครตัวอย่างมี 20 ช็อต")

    sb = load(os.path.join(MV, "02_Storyboard", "storyboard.json"))
    m = load(os.path.join(MV, "manifest.json"))
    am = load(os.path.join(MV, "02_Storyboard", "audio_map.json"))
    q = load(os.path.join(EX, "_System", "active_queue.json"))
    tk = load(glob.glob(os.path.join(EX, "00_Inbox", "*rmb_music_button*.ticket.json"))[0])

    # ---------- entry_type / timing_mode / shot_type (v1.3)
    dsb = load(os.path.join(DR, "02_Storyboard", "storyboard.json"))
    nat = next(s for s in dsb["shots"] if s.get("shot_type") == "NATIVE_DIALOGUE")
    ok(nat["audio_ref"] is None and "<Audio 1>" not in nat["prompt_en"] and '"' in nat["prompt_en"],
       "ตัวอย่างละครมีช็อต NATIVE_DIALOGUE (ไม่มี <Audio 1> มีบทในเครื่องหมายคำพูด) ผสมกับ VOCAL_SYNC")
    i_nat = dsb["shots"].index(nat)
    x = copy.deepcopy(dsb)
    x["shots"][i_nat]["prompt_en"] += " Sound: <Audio 1>."
    expect_error(x, f"[schema] shots/{i_nat}", "NATIVE_DIALOGUE ห้ามมี <Audio 1>")
    x = copy.deepcopy(dsb)
    x["shots"][i_nat]["prompt_en"] = x["shots"][i_nat]["prompt_en"].replace('"', "'")
    expect_error(x, f"[schema] shots/{i_nat}", "NATIVE_DIALOGUE ต้องมีบทในเครื่องหมายคำพูดให้ H3 พูด")
    x = copy.deepcopy(dsb)
    x["shots"][0]["shot_type"] = "NATIVE_DIALOGUE"
    expect_error(x, "[schema] shots/0", "NATIVE_DIALOGUE ใช้กับ label DIALOGUE เท่านั้น")
    x = copy.deepcopy(dsb)
    x["shots"][i_nat]["shot_type"] = "B_ROLL"
    expect_error(x, f"[schema] shots/{i_nat}", "shot_type B_ROLL ต้องเป็น label B-ROLL")
    x = copy.deepcopy(dsb)
    x["timing_mode"] = "beat_grid"
    expect_error(x, "beat_grid ต้องมีเพลงมาสเตอร์", "timing_mode beat_grid โดยไม่มีเพลงมาสเตอร์ถูกปฏิเสธ")
    x = copy.deepcopy(dsb)
    x["timing_mode"] = "warp"
    expect_error(x, "[schema] timing_mode", "timing_mode นอก enum ถูกปฏิเสธ")
    x = copy.deepcopy(sb)
    for k in ("entry_type", "timing_mode"):
        x.pop(k, None)
    for s in x["shots"]:
        s.pop("shot_type", None)
    ok(not errors_of(x), "storyboard เก่า (ไม่มี entry_type / timing_mode / shot_type) ยังผ่าน")
    x = copy.deepcopy(m)
    s0 = next(s for s in x["shots"] if s["takes"])
    s0["selected_take_id"] = s0["shot_id"] + "_a9"
    expect_error(x, "ไม่มีใน takes", "selected_take_id ต้องชี้เทคที่มีอยู่")
    x = copy.deepcopy(m)
    s0 = next(s for s in x["shots"] if s["takes"])
    s0["takes"].append(dict(s0["takes"][0], take_id=s0["shot_id"] + "_a2", attempt=2))
    expect_error(x, "ต้องชื่อ", "เทคต้องชี้ไฟล์ของ attempt ตัวเอง (ไม่ใช้ไฟล์ร่วมกัน)")
    x = copy.deepcopy(m)
    s0 = next(s for s in x["shots"] if s["takes"])
    s0["takes"][0]["qc_status"] = "maybe"
    expect_error(x, "qc_status", "qc_status ของเทคต้องอยู่ใน enum")

    # ---------- storyboard: กติกา VOCAL / B-ROLL / แท็ก
    x = copy.deepcopy(sb)
    x["shots"][0]["prompt_en"] += " Sound: <Audio 1>."
    expect_error(x, "[schema] shots/0", "B-ROLL ห้ามมี <Audio 1> ใน prompt")
    x = copy.deepcopy(sb)
    x["shots"][2]["audio_ref"] = None
    expect_error(x, "[schema] shots/2", "VOCAL ต้องมี audio_ref = <Audio 1>")
    x = copy.deepcopy(sb)
    x["shots"][2]["refs"]["picture_2"] = "obj_red_umbrella"
    expect_error(x, "prompt_en ไม่มี <Picture 2>", "ใส่ ref แต่ไม่ใส่แท็กใน prompt")
    x = copy.deepcopy(sb)
    x["shots"][0]["refs"]["picture_1"] = "obj_red_umbrella"
    expect_error(x, "[schema] shots/0/refs/picture_1", "ช่อง Picture 1 ต้องเป็นตัวละคร (char_)")
    x = copy.deepcopy(sb)
    x["shots"][5]["start_frame"] += 3
    expect_error(x, "start_frame ต้องเป็น", "ช็อตต้องต่อกันพอดีบนกริดเฟรม")
    x = copy.deepcopy(sb)
    x["shots"][3]["render_frames"] = 144
    expect_error(x, "[schema] shots/3/render_frames", "render_frames ต้องเป็น 17k+5 (124/141/158/175)")
    x = copy.deepcopy(sb)
    x["shots"][3]["render_frames"] = 175
    expect_error(x, "render_frames ต้องเป็น", "render_frames ต้องเป็น 17k+5 ที่เล็กที่สุดที่ครอบท่อนเสียง")
    x = copy.deepcopy(sb)
    x["shots"][3]["trim_frames"] = 180
    expect_error(x, "[schema] shots/3/trim_frames", "ช็อตยาวเกิน 175 เฟรม (7.29 วินาที) ไม่ได้")
    x = copy.deepcopy(sb)
    x["shots"][4]["start_s"] = round(x["shots"][4]["start_s"] + 0.01, 3)
    expect_error(x, "เลขเฟรม / 24", "เวลาวินาทีต้องตรงกับเลขเฟรม")
    x = copy.deepcopy(sb)
    for k in range(4, 9):
        x["shots"][k]["transition_in"] = "continuous"
        x["shots"][k]["continuity"]["carry_over_from"] = x["shots"][k - 1]["shot_id"]
    expect_error(x, "สายเชื่อมเฟรมยาว", "เชื่อมเฟรมต่อกันเกิน 4 ช็อตไม่ได้")
    x = copy.deepcopy(sb)
    x["shots"][6]["transition_in"] = "continuous"
    x["shots"][6]["continuity"]["carry_over_from"] = None
    expect_error(x, "continuous ต้องมี", "continuous ต้องระบุช็อตก่อนหน้า")
    x = copy.deepcopy(sb)
    x["references"][0]["tag"] = "<Picture 3>"
    expect_error(x, "[schema] references/0", "Character ต้องเป็น <Picture 1>")
    x = copy.deepcopy(sb)
    x["continuity_report"] = None
    expect_error(x, "continuity_report", "ส่ง Gate 1 ต้องมีรายงานความต่อเนื่อง")
    x = copy.deepcopy(sb)
    x["mode"] = "drama"
    expect_error(x, "[schema] audio/source", "drama ต้องใช้ voiceover_tts")

    # ---------- audio_map
    x = copy.deepcopy(am)
    x["chunks"][3]["start_frame"] += 2
    expect_error(x, "start_frame ต้องเป็น", "chunk ห้ามมีช่องว่าง/ซ้อนบนกริดเฟรม")
    x = copy.deepcopy(am)
    x["chunks"][-1]["trim_frames"] -= 1
    x["chunks"][-1]["end_s"] = round((x["chunks"][-1]["start_frame"] + x["chunks"][-1]["trim_frames"]) / 24, 3)
    x["chunks"][-1]["duration_s"] = round(x["chunks"][-1]["trim_frames"] / 24, 3)
    expect_error(x, "chunk สุดท้ายต้องจบที่เฟรม", "chunk รวมต้องยาวเท่าเพลง")
    x = copy.deepcopy(am)
    x["chunks"][2]["vocal_path"] = None
    expect_error(x, "ต้องมี vocal_path", "แยกเสียงร้องแล้ว ช็อต VOCAL ต้องมีไฟล์เสียงร้องล้วน")
    x = copy.deepcopy(am)
    x["chunks"][1]["path"] = "04_Chunks/audio_6s/S09.wav"
    expect_error(x, "path ต้องเป็น", "ชื่อไฟล์ chunk ต้องตรง shot_id")

    # ---------- manifest
    x = copy.deepcopy(m)
    x["settings"]["draft"]["width"], x["settings"]["draft"]["height"] = 1280, 720
    expect_error(x, "[schema] settings/draft", "ตัวร่างต้อง 864x480 หรือ 480x864")
    x = copy.deepcopy(m)
    x["settings"]["draft"]["free_vram_after_each_shot"] = False
    expect_error(x, "free_vram_after_each_shot", "ต้องบังคับล้าง VRAM ทุกช็อต")
    x = copy.deepcopy(m)
    x["settings"]["upscale"]["tool_tag"] = "SeedVR2"
    expect_error(x, "[schema] settings/upscale", "recipe flashvsr ต้องใช้ tag FlashVSR1.1")
    x = copy.deepcopy(m)
    x["shots"][0]["draft"]["vram_freed"] = False
    expect_error(x, "[schema] shots/0", "ช็อตที่ review แล้วต้อง vram_freed = true")
    x = copy.deepcopy(m)
    x["shots"][5]["status"] = "done"
    expect_error(x, "done ต้องมีไฟล์อัพสเกล", "done ต้องมีไฟล์อัพสเกล")
    x = copy.deepcopy(m)
    s = x["shots"][6]
    s["status"] = "done"
    s["upscale"].update({"path": "06_Final/upscaled_6s/S07_a1_864x480_UP-1080p_SeedVR2.mp4", "source_draft_attempt": 1,
                         "probe": dict(s["draft"]["probe"], width=1728, height=960), "vram_freed": True})
    x["stats"]["by_status"]["review"] -= 1
    x["stats"]["by_status"]["done"] += 1
    expect_error(x, "Smart Output Naming", "ชื่อไฟล์อัพสเกลต้องตรงเครื่องมือจริง")
    x = copy.deepcopy(m)
    x["stats"]["by_status"]["review"] += 1
    expect_error(x, "stats.by_status", "ตัวเลขสรุปต้องตรงกับ shots")
    x = copy.deepcopy(m)
    x["shots"][3]["draft"]["seed"] = x["shots"][3]["draft"]["seed_history"][0]
    expect_error(x, "seed_history", "retry ห้ามใช้ seed เดิม")
    x = copy.deepcopy(m)
    x["shots"][10]["review"]["grid_cell"] = 5
    expect_error(x, "ตาราง 3x3", "ตำแหน่งในตาราง 3x3 ต้องตรงเลขช็อต")
    x = copy.deepcopy(m)
    x["grids"][0]["bytes"] = 600000
    expect_error(x, "[schema] grids/0/bytes", "ภาพตาราง LINE ต้องไม่เกิน 500KB")
    x = copy.deepcopy(m)
    x["stage"] = "upscaling"
    expect_error(x, "stage_history", "stage ต้องตรงกับประวัติล่าสุด")
    x = copy.deepcopy(m)
    x["shots"][3]["lease"] = None
    expect_error(x, "[schema] shots/3", "ช็อต rendering_draft ต้องมี lease")
    x = copy.deepcopy(m)
    x["shots"][0]["lease"] = copy.deepcopy(m["shots"][3]["lease"])
    expect_error(x, "[schema] shots/0", "ช็อตที่ไม่ได้เรนเดอร์อยู่ห้ามมี lease")
    x = copy.deepcopy(m)
    x["shots"][1]["history"].append({"from": "review", "to": "upscaling", "by": "colab_video",
                                     "at": x["shots"][1]["updated_at"], "key": "test:skip:upscale", "reason": None})
    x["shots"][1]["status"] = "upscaling"
    x["shots"][1]["lease"] = copy.deepcopy(m["shots"][3]["lease"])
    x["stats"]["by_status"]["review"] -= 1
    x["stats"]["by_status"]["upscaling"] += 1
    expect_error(x, "ไม่อนุญาต review -> upscaling", "ห้ามข้ามสถานะ (ตารางสถานะ)")
    x = copy.deepcopy(m)
    x["line"]["processed_event_ids"].remove("01JFQHM4B6D8F0H2K4M6P8R0T2")
    expect_error(x, "processed_event_ids", "คำสั่ง LINE ที่รับแล้วต้องบันทึก webhookEventId กันซ้ำ")
    x = copy.deepcopy(m)
    x["stats"]["est_cu_used"] += 1
    expect_error(x, "est_cu_used", "CU รวมต้องเท่าผลรวมรายช็อต")
    x = copy.deepcopy(m)
    x["shots"][0]["draft"]["probe"]["frames"] = 144
    expect_error(x, "ไม่ตรง render_frames", "ตัวร่างต้องมีจำนวนเฟรมตาม render_frames")
    x = copy.deepcopy(m)
    x["shots"][0]["draft"]["content_hash"] = None
    expect_error(x, "[schema] shots/0", "ตัวร่างที่เสร็จแล้วต้องมี content_hash")
    x = copy.deepcopy(m)
    x["gates"]["gate3_drafts"]["commands"][0]["result"] = "maybe"
    expect_error(x, "[schema] gates/gate3_drafts", "ผลคำสั่งต้องเป็นค่าที่กำหนด")

    # ---------- กติกาข้ามไฟล์: แก้ storyboard หลังอนุมัติ
    tmp = tempfile.mkdtemp(prefix="rmb_af_")
    try:
        dst = os.path.join(tmp, os.path.basename(MV))
        shutil.copytree(MV, dst)
        p = os.path.join(dst, "02_Storyboard", "storyboard.json")
        d = load(p)
        d["shots"][0]["summary_th"] = "แก้หลังอนุมัติ"
        with open(p, "w", encoding="utf-8") as fh:
            json.dump(d, fh, ensure_ascii=False, indent=2)
        errs = va.validate_path(dst).errors
        ok(any("ถูกแก้หลังผ่าน Gate" in e for e in errs), "จับได้เมื่อ storyboard ถูกแก้หลังผ่าน Gate 1")
        os.rename(dst, os.path.join(tmp, "20261215_Wrong"))
        errs = va.validate_path(os.path.join(tmp, "20261215_Wrong")).errors
        ok(any("ชื่อโฟลเดอร์" in e for e in errs), "project_id ต้องตรงชื่อโฟลเดอร์")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    # ---------- queue
    x = copy.deepcopy(q)
    x["jobs"][0]["lease"] = None
    expect_error(x, "[schema] jobs/0", "งาน running ต้องมี lease")
    x = copy.deepcopy(q)
    x["workers"][0]["current_job_id"] = "J20261215-0008"
    expect_error(x, "ที่ตัวเองไม่ได้จอง", "worker ทำงานที่ไม่ได้จองไม่ได้")
    x = copy.deepcopy(q)
    x["jobs"][1]["kind"] = "upscale"
    expect_error(x, "[schema] jobs/1", "งาน upscale ต้องระบุ upscale_recipe")
    x = copy.deepcopy(q)
    x["history"].append(copy.deepcopy(x["jobs"][1]))
    expect_error(x, "job_id ซ้ำ", "job_id ห้ามซ้ำ")

    # ---------- ticket
    x = copy.deepcopy(tk)
    x["request"]["mode"] = "short"
    expect_error(x, "[schema] request/mode", "ปุ่ม RMB Music ต้องเป็นโหมด mv")
    x = copy.deepcopy(tk)
    x["action"] = "storyboard_ready"
    expect_error(x, "[schema]", "storyboard_ready ต้องมี project_id และมาจาก claude_desktop")

    # ---------- config ของ Claude Desktop เป็น JSON ถูกต้อง
    for p in glob.glob(os.path.join(AF, "claude_desktop", "*.json")):
        cfg = load(p)
        srv = cfg["mcpServers"]["rmb-autoflow-drive"]
        ok("@modelcontextprotocol/server-filesystem@2.4.3" in srv["args"], f"{os.path.basename(p)} ใช้ filesystem MCP ที่ปักเวอร์ชัน")
        ok(any(a.endswith("RMB_AutoFlow") for a in srv["args"]), f"{os.path.basename(p)} ชี้โฟลเดอร์ RMB_AutoFlow")
        ok(any("_System" in a for a in srv["args"]), f"{os.path.basename(p)} กัน _System เป็น read-only")

    print(f"ALL OK ({N})")


if __name__ == "__main__":
    main()
