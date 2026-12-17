"""ตรวจไฟล์ JSON ของ RMB AutoFlow ทั้งตาม JSON Schema และกติกาข้ามไฟล์ที่ Schema ตรวจเองไม่ได้

ใช้ได้ทั้งบน Intel NUC (Windows), Colab และเครื่องพัฒนา ต้องมี Python 3.9+ และ jsonschema 4.x

    python validate_autoflow.py <ไฟล์ .json | โฟลเดอร์โปรเจกต์ | โฟลเดอร์ RMB_AutoFlow> [...]

ตัวอย่าง
    python validate_autoflow.py "G:\\My Drive\\RMB_AutoFlow"
    python validate_autoflow.py "G:\\My Drive\\RMB_AutoFlow\\Projects\\20261215_RainyBangkok"
    python validate_autoflow.py storyboard.json

ผลลัพธ์: บรรทัด ERROR (ผิดกติกา ต้องแก้) และ WARN (ควรตรวจ) จบด้วยสรุป
exit code 0 = ไม่มี ERROR, 1 = มี ERROR, 2 = ใช้งานผิด

ฟังก์ชัน validate_path() / validate_document() import ไปใช้ในโค้ดอื่นได้ (เช่น nuc_worker.py ตรวจไฟล์ก่อนรับงาน)
"""
from __future__ import annotations

import glob
import hashlib
import json
import math
import os
import re
import sys

try:
    from jsonschema import Draft202012Validator, FormatChecker
except ImportError:  # pragma: no cover
    sys.stderr.write("ต้องติดตั้ง jsonschema ก่อน: pip install \"jsonschema>=4.18\"\n")
    sys.exit(2)

HERE = os.path.dirname(os.path.abspath(__file__))
SCHEMA_DIR = os.path.join(os.path.dirname(HERE), "schemas")
SCHEMA_FILES = {
    "rmb-autoflow/manifest@1": "manifest.schema.json",
    "rmb-autoflow/active_queue@1": "active_queue.schema.json",
    "rmb-autoflow/storyboard@1": "storyboard.schema.json",
    "rmb-autoflow/audio_map@1": "audio_map.schema.json",
    "rmb-autoflow/inbox_ticket@1": "inbox_ticket.schema.json",
}
TOL = 0.011          # วินาที: ความคลาดเคลื่อนที่ยอมรับของเวลาทั่วไป (เช่นเนื้อเพลง, ท่อนเพลง)
FPS = 24
RENDER_FRAMES = (124, 141, 158, 175)   # 17k+5, k = 7..10
TRIM_MIN, TRIM_MAX, TRIM_LAST_MIN = 120, 175, 24
CHAIN_MAX_DEFAULT = 4
SHOT_STATUSES = ["pending_draft", "rendering_draft", "review", "pending_upscale", "upscaling", "done", "failed"]
# ตารางสถานะที่อนุญาต (ต้องตรงกับ ALLOWED ใน broker/state_broker.gs)
ALLOWED_TRANSITIONS = {
    ("pending_draft", "rendering_draft"),   # claim
    ("rendering_draft", "review"),          # ตัวร่างเสร็จ
    ("rendering_draft", "pending_draft"),   # error / lease หมดอายุ (attempt < max)
    ("rendering_draft", "failed"),          # ครบ max_attempts
    ("review", "pending_draft"),            # retry จาก Gate 3
    ("review", "pending_upscale"),          # upscale (Gate 3)
    ("review", "done"),                     # recipe none
    ("pending_upscale", "upscaling"),       # claim
    ("upscaling", "done"),                  # อัพสเกลเสร็จ
    ("upscaling", "pending_upscale"),       # error / lease หมดอายุ
    ("upscaling", "failed"),
    ("failed", "pending_draft"),            # สั่ง retry เอง
    ("failed", "pending_upscale"),
    ("pending_draft", "review"),            # select_take: เลือกเทคเก่ากลับมาใช้
    ("failed", "review"),                   # select_take
}
TAG_RE = re.compile(r"<Picture ([1-9])>")
_validators: dict[str, Draft202012Validator] = {}


class Report:
    def __init__(self) -> None:
        self.errors: list[str] = []
        self.warnings: list[str] = []

    def err(self, where: str, msg: str) -> None:
        self.errors.append(f"{where}: {msg}")

    def warn(self, where: str, msg: str) -> None:
        self.warnings.append(f"{where}: {msg}")

    def extend(self, other: "Report") -> None:
        self.errors += other.errors
        self.warnings += other.warnings


# ----------------------------------------------------------------- helpers
def load_json(path: str):
    with open(path, "r", encoding="utf-8-sig") as fh:
        return json.load(fh)


def sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for block in iter(lambda: fh.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def validator_for(schema_id: str) -> Draft202012Validator:
    if schema_id not in _validators:
        schema = load_json(os.path.join(SCHEMA_DIR, SCHEMA_FILES[schema_id]))
        Draft202012Validator.check_schema(schema)
        _validators[schema_id] = Draft202012Validator(schema, format_checker=FormatChecker())
    return _validators[schema_id]


def shot_num(shot_id: str) -> int:
    return int(shot_id[1:])


def near(a: float, b: float, tol: float = TOL) -> bool:
    return abs(a - b) <= tol


def render_frames_for(trim: int) -> int:
    """ค่า 17k+5 ที่เล็กที่สุดที่ >= trim_frames (ไม่ต่ำกว่า 124)"""
    for r in RENDER_FRAMES:
        if r >= trim:
            return r
    raise ValueError(f"trim_frames {trim} เกิน {RENDER_FRAMES[-1]}")


def f2s(frames: int) -> float:
    return round(frames / FPS, 3)


def shot_type_of(s: dict) -> str:
    """shot_type ของช็อต (ไฟล์เก่าที่ไม่มีฟิลด์นี้ อนุมานจาก label)"""
    st = s.get("shot_type")
    if st:
        return st
    return "B_ROLL" if s.get("label") == "B-ROLL" else "VOCAL_SYNC"


def default_timing_mode(mode: str) -> str:
    return {"mv": "beat_grid", "drama": "speech_driven"}.get(mode, "free_pacing")


def check_frame_grid(items: list, where: str, rep: "Report", name: str) -> None:
    """ตรวจกริดเฟรมที่ใช้ร่วมกันใน storyboard.shots และ audio_map.chunks"""
    for n, it in enumerate(items, start=1):
        w = f"{where} {it['shot_id']}"
        tf = it["trim_frames"]
        last = n == len(items)
        if not (TRIM_LAST_MIN if last else TRIM_MIN) <= tf <= TRIM_MAX:
            rep.err(w, f"trim_frames {tf} ต้องอยู่ใน {TRIM_MIN}-{TRIM_MAX} (ท่อนสุดท้าย {TRIM_LAST_MIN}-{TRIM_MAX})")
            continue
        if it["render_frames"] != render_frames_for(tf):
            rep.err(w, f"render_frames ต้องเป็น {render_frames_for(tf)} (17k+5 ที่เล็กที่สุดที่ >= trim_frames {tf})")
        if "k" in it and it["render_frames"] != 17 * it["k"] + 5:
            rep.err(w, "render_frames ต้องเท่ากับ 17k + 5")
        exp_start = 0 if n == 1 else items[n - 2]["start_frame"] + items[n - 2]["trim_frames"]
        if it["start_frame"] != exp_start:
            rep.err(w, f"start_frame ต้องเป็น {exp_start} ({name}ต้องต่อกันพอดีบนกริดเฟรม)")
        sf = it["start_frame"]
        if not (near(it["start_s"], f2s(sf), 0.0011) and near(it["end_s"], f2s(sf + tf), 0.0011)
                and near(it["duration_s"], f2s(tf), 0.0011)):
            rep.err(w, "start_s / end_s / duration_s ต้องเท่ากับเลขเฟรม / 24 (ทศนิยม 3 ตำแหน่ง)")


# ----------------------------------------------------------------- schema check
def validate_document(doc, where: str) -> Report:
    """ตรวจตาม JSON Schema (เลือก schema จากช่อง "schema") แล้วตรวจกติกาภายในไฟล์"""
    rep = Report()
    if not isinstance(doc, dict) or doc.get("schema") not in SCHEMA_FILES:
        rep.err(where, f"ไม่รู้จักชนิดไฟล์ (ช่อง schema = {doc.get('schema') if isinstance(doc, dict) else None!r})")
        return rep
    sid = doc["schema"]
    for e in sorted(validator_for(sid).iter_errors(doc), key=lambda e: list(e.absolute_path)):
        loc = "/".join(str(p) for p in e.absolute_path) or "(root)"
        rep.err(where, f"[schema] {loc}: {e.message[:300]}")
    if rep.errors:
        return rep  # กติกาข้ามช่องต้องการโครงสร้างที่ถูกต้องก่อน
    {"rmb-autoflow/manifest@1": check_manifest,
     "rmb-autoflow/active_queue@1": check_queue,
     "rmb-autoflow/storyboard@1": check_storyboard,
     "rmb-autoflow/audio_map@1": check_audio_map,
     "rmb-autoflow/inbox_ticket@1": check_ticket}[sid](doc, where, rep)
    return rep


# ----------------------------------------------------------------- storyboard
def check_storyboard(sb: dict, where: str, rep: Report) -> None:
    shots = sb["shots"]
    ids = [s["shot_id"] for s in shots]
    if len(set(ids)) != len(ids):
        rep.err(where, "shot_id ซ้ำกัน")
    check_frame_grid(shots, where, rep, "ช็อต")
    for n, s in enumerate(shots, start=1):
        w = f"{where} {s['shot_id']}"
        if s["index"] != n or shot_num(s["shot_id"]) != n:
            rep.err(w, f"index/shot_id ต้องเรียงต่อกันเริ่มที่ 1 (คาดว่า S{n:02d})")
        if s["transition_in"] == "continuous":
            if n == 1 or s["continuity"]["carry_over_from"] != shots[n - 2]["shot_id"]:
                rep.err(w, "transition_in = continuous ต้องมี continuity.carry_over_from = ช็อตก่อนหน้า")
            chain, j = 1, n - 1
            while j >= 1 and shots[j - 1]["transition_in"] == "continuous":
                chain += 1
                j -= 1
            if chain + 1 > CHAIN_MAX_DEFAULT:
                rep.err(w, f"สายเชื่อมเฟรมยาว {chain + 1} ช็อต เกิน {CHAIN_MAX_DEFAULT} (ให้ตั้งต้นใหม่ด้วย cut)")
        # แท็กใน prompt ต้องตรงกับ refs
        used = set(TAG_RE.findall(s["prompt_en"]))
        for slot in ("1", "2", "3"):
            has_ref = s["refs"][f"picture_{slot}"] is not None
            if has_ref and slot not in used:
                rep.err(w, f"refs.picture_{slot} มีค่า แต่ prompt_en ไม่มี <Picture {slot}>")
            if not has_ref and slot in used:
                rep.err(w, f"prompt_en ใช้ <Picture {slot}> แต่ refs.picture_{slot} เป็น null")
        extra = used - {"1", "2", "3"}
        if extra:
            rep.err(w, f"AutoFlow ใช้ได้แค่ <Picture 1-3> (เจอ {sorted(extra)})")
        words = len(s["prompt_en"].split())
        if words > 120:
            rep.warn(w, f"prompt_en ยาว {words} คำ (แนะนำไม่เกิน 120)")
        if s["dialogue"]:
            d = s["dialogue"]
            if d["speaker_ref"] != s["refs"]["picture_1"]:
                rep.err(w, "dialogue.speaker_ref ต้องเป็นตัวละครเดียวกับ refs.picture_1 (ลิปซิงก์ทำได้ทีละคน)")
            if d["est_seconds"] > s["duration_s"] - 0.3:
                rep.warn(w, "บทพูดอาจยาวเกินช็อต (ควรเหลือเวลาอย่างน้อย 0.3 วินาที)")
        carry = s["continuity"]["carry_over_from"]
        if carry and (carry not in ids or shot_num(carry) >= n):
            rep.err(w, f"continuity.carry_over_from ({carry}) ต้องเป็นช็อตก่อนหน้า")
    # look_bible / camera_movement / เนื้อร้องในเครื่องหมายคำพูด (ฟิลด์ใหม่ v1.1 ไม่บังคับ)
    lb = sb.get("look_bible")
    for s in shots:
        w = f"{where} {s['shot_id']}"
        if lb and not s["prompt_en"].startswith(lb["style_lock_en"]):
            rep.err(w, "prompt_en ต้องขึ้นต้นด้วย look_bible.style_lock_en ตรงตัว (ล็อกสไตล์ทั้งเรื่อง)")
        cm = s.get("camera_movement")
        if cm and cm.lower() in s["prompt_en"].lower():
            rep.warn(w, "camera_movement ซ้ำอยู่ใน prompt_en (แยกฟิลด์แล้ว ระบบต่อท้ายให้เอง)")
        if shot_type_of(s) == "VOCAL_SYNC" and lb and '"' not in s["prompt_en"]:
            rep.warn(w, "ช็อตลิปซิงก์ควรใส่เนื้อร้อง/บทพูดในเครื่องหมายคำพูดใน prompt_en")
        po = s.get("prompt_override")
        if po:
            used_o = set(TAG_RE.findall(po))
            for slot in ("1", "2", "3"):
                if (s["refs"][f"picture_{slot}"] is not None) != (slot in used_o):
                    rep.err(w, f"prompt_override ใช้แท็ก <Picture {slot}> ไม่ตรงกับ refs")
    # entry_type / timing_mode / shot_type (v1.3 ไม่บังคับ)
    tm = sb.get("timing_mode") or default_timing_mode(sb["mode"])
    if tm == "beat_grid" and sb["audio"]["source"] != "master_song":
        rep.err(where, "timing_mode = beat_grid ต้องมีเพลงมาสเตอร์ (audio.source = master_song)")
    if sb.get("entry_type") == "song_first" and sb["audio"]["source"] != "master_song":
        rep.warn(where, "entry_type = song_first แต่ audio.source ไม่ใช่ master_song")
    for s in shots:
        w = f"{where} {s['shot_id']}"
        if (s.get("trim_head_s") or s.get("trim_tail_s")) and tm != "speech_driven":
            rep.warn(w, "trim_head_s / trim_tail_s ใช้ได้เฉพาะ timing_mode = speech_driven (จะถูกข้าม)")
        if shot_type_of(s) == "VOCAL_SYNC" and tm == "free_pacing" and sb["audio"]["source"] == "none":
            rep.err(w, "ช็อต VOCAL_SYNC ต้องมีเสียง (<Audio 1>) แต่โปรเจกต์ไม่มีแหล่งเสียง ให้ใช้ NATIVE_DIALOGUE หรือ B_ROLL")
    # references / characters
    refs = {r["ref_id"]: r for r in sb["references"]}
    if len(refs) != len(sb["references"]):
        rep.err(where, "references มี ref_id ซ้ำ")
    for c in sb["characters"]:
        if c["ref_id"] not in refs:
            rep.err(where, f"ตัวละคร {c['ref_id']} ไม่มีใน references")
        if sb["mode"] == "drama" and c["voice"] is None:
            rep.warn(where, f"โหมด drama แต่ตัวละคร {c['ref_id']} ไม่มี voice")
    char_ids = {c["ref_id"] for c in sb["characters"]}
    used_refs = set()
    for s in shots:
        for slot, rid in s["refs"].items():
            if rid is None:
                continue
            used_refs.add(rid)
            if rid not in refs:
                rep.err(f"{where} {s['shot_id']}", f"refs.{slot} = {rid} ไม่มีใน references")
        if s["dialogue"] and s["dialogue"]["speaker_ref"] not in char_ids:
            rep.err(f"{where} {s['shot_id']}", "dialogue.speaker_ref ไม่มีใน characters")
    for rid in refs:
        if rid not in used_refs:
            rep.warn(where, f"reference {rid} ไม่ได้ถูกใช้ในช็อตใดเลย")
    # sections
    sec_ids = [x["section_id"] for x in sb["sections"]]
    covered = []
    for sec in sb["sections"]:
        covered += sec["shot_ids"]
    if sorted(covered) != sorted(ids):
        rep.err(where, "sections[].shot_ids ต้องครอบคลุมทุกช็อตพอดี ไม่ขาดไม่ซ้ำ")
    for s in shots:
        if s["section_id"] not in sec_ids:
            rep.err(f"{where} {s['shot_id']}", f"section_id {s['section_id']} ไม่มีใน sections")
        else:
            sec = sb["sections"][sec_ids.index(s["section_id"])]
            if s["shot_id"] not in sec["shot_ids"]:
                rep.err(f"{where} {s['shot_id']}", f"ไม่อยู่ใน sections[{s['section_id']}].shot_ids")
    # ความยาวรวม
    total = shots[-1]["end_s"] if shots else 0
    if sb["audio"]["master_duration_s"] is not None and not near(total, sb["audio"]["master_duration_s"], 0.05):
        rep.err(where, f"ช็อตรวม {total:.2f} วินาที ไม่เท่าความยาวเสียงมาสเตอร์ {sb['audio']['master_duration_s']}")
    if not 120 - 6 <= total <= 300 + 6:
        rep.warn(where, f"ความยาวรวม {total:.1f} วินาที อยู่นอกเป้าหมาย 2-5 นาที")
    # รายงานและ change log
    cr = sb["continuity_report"]
    if cr:
        if cr["storyboard_rev"] != sb["rev"]:
            rep.warn(where, "continuity_report ตรวจ rev เก่า ควรตรวจใหม่")
        blockers = [i for i in cr["issues"] if i["severity"] == "blocker" and not i["resolved"]]
        if blockers and sb["status"] in ("ready_for_review", "approved"):
            rep.err(where, f"มีปัญหาระดับ blocker ที่ยังไม่แก้ {len(blockers)} ข้อ")
        for issue in cr["issues"]:
            for x in issue["shot_ids"]:
                if x not in ids:
                    rep.err(where, f"continuity_report อ้างถึงช็อต {x} ที่ไม่มี")
    revs = [c["rev"] for c in sb["change_log"]]
    if revs != sorted(revs) or revs[-1] != sb["rev"]:
        rep.err(where, "change_log ต้องเรียง rev และรายการสุดท้ายต้องเท่ากับ rev ปัจจุบัน")


# ----------------------------------------------------------------- audio map
def check_audio_map(am: dict, where: str, rep: Report) -> None:
    ch = am["chunks"]
    dur = am["source"]["duration_s"]
    check_frame_grid(ch, where + " chunk", rep, "chunk ")
    for n, c in enumerate(ch, start=1):
        w = f"{where} chunk {c['shot_id']}"
        if c["index"] != n or shot_num(c["shot_id"]) != n:
            rep.err(w, f"index/shot_id ต้องเรียงต่อกันเริ่มที่ 1 (คาดว่า S{n:02d})")
        if c["path"] != f"04_Chunks/audio_6s/{c['shot_id']}.wav":
            rep.err(w, "path ต้องเป็น 04_Chunks/audio_6s/{shot_id}.wav")
        if c["vocal_path"] not in (None, f"04_Chunks/audio_6s/{c['shot_id']}_vocal.wav"):
            rep.err(w, "vocal_path ต้องเป็น 04_Chunks/audio_6s/{shot_id}_vocal.wav")
        sep = am["timing"]["vocal_separation"] if am["timing"] else "none"
        if c["suggested_label"] == "VOCAL" and sep == "demucs" and not c["vocal_path"]:
            rep.err(w, "แยกเสียงร้องแล้ว ช็อต VOCAL ต้องมี vocal_path")
    if ch:
        end_f = ch[-1]["start_frame"] + ch[-1]["trim_frames"]
        if end_f != math.floor(dur * FPS + 1e-6):
            rep.err(where, f"chunk สุดท้ายต้องจบที่เฟรม {math.floor(dur * FPS + 1e-6)} (= floor(ความยาวเสียง x 24))")
        if ch[-1]["cut_reason"] != "end_of_audio":
            rep.warn(where, "chunk สุดท้ายควรมี cut_reason = end_of_audio")
    a = am["analysis"]
    if a:
        secs = a["sections"]
        for i, s in enumerate(secs):
            if i and not near(secs[i - 1]["end_s"], s["start_s"]):
                rep.err(where, f"analysis.sections {s['section_id']} ไม่ต่อจากท่อนก่อนหน้า")
        if secs and not near(secs[-1]["end_s"], dur, 0.05):
            rep.err(where, "analysis.sections ต้องจบที่ความยาวเสียง")
        sec_ids = {s["section_id"] for s in secs}
        line_nos = {l["line_no"] for l in a["lyrics_lines"]}
        for l in a["lyrics_lines"]:
            if l["section_id"] not in sec_ids:
                rep.err(where, f"lyrics_lines {l['line_no']} อ้าง section {l['section_id']} ที่ไม่มี")
            if l["end_s"] <= l["start_s"]:
                rep.err(where, f"lyrics_lines {l['line_no']} เวลาจบต้องมากกว่าเวลาเริ่ม")
        for c in ch:
            if c["section_id"] is not None and c["section_id"] not in sec_ids:
                rep.err(where, f"chunk {c['shot_id']} อ้าง section {c['section_id']} ที่ไม่มี")
            for no in c["lyrics_line_nos"]:
                if no not in line_nos:
                    rep.err(where, f"chunk {c['shot_id']} อ้างเนื้อเพลงบรรทัด {no} ที่ไม่มี")


# ----------------------------------------------------------------- manifest
def check_manifest(m: dict, where: str, rep: Report) -> None:
    if m["stage_history"][-1]["stage"] != m["stage"]:
        rep.err(where, "stage_history รายการสุดท้ายต้องตรงกับ stage")
    d = m["settings"]["draft"]
    if (m["settings"]["aspect"] == "16:9") != (d["width"] == 864):
        rep.err(where, "aspect 16:9 ต้องเป็น 864x480 และ 9:16 ต้องเป็น 480x864")
    size = f"{d['width']}x{d['height']}"
    up = m["settings"]["upscale"]
    shots = m["shots"]
    counts = {k: 0 for k in SHOT_STATUSES}
    attempts = 0
    grid_items = [dict(t["timing"], shot_id=t["shot_id"], start_s=t["timing"]["audio_in_s"],
                       end_s=t["timing"]["audio_out_s"], duration_s=f2s(t["timing"]["trim_frames"])) for t in shots]
    check_frame_grid(grid_items, where, rep, "ช็อต")
    cu_sum = 0.0
    for n, s in enumerate(shots, start=1):
        w = f"{where} {s['shot_id']}"
        counts[s["status"]] += 1
        attempts += s["draft"]["attempt"]
        cu_sum += s["cu"]
        if s["index"] != n or shot_num(s["shot_id"]) != n:
            rep.err(w, f"index/shot_id ต้องเรียงต่อกันเริ่มที่ 1 (คาดว่า S{n:02d})")
        if s["history"] and s["history"][-1]["to"] != s["status"]:
            rep.err(w, "history รายการสุดท้ายต้องจบที่ status ปัจจุบัน")
        for h1, h2 in zip(s["history"], s["history"][1:]):
            if h1["to"] != h2["from"]:
                rep.err(w, "history ต้องต่อเนื่อง (from ของรายการถัดไป = to ของรายการก่อน)")
                break
        for h in s["history"]:
            if (h["from"], h["to"]) not in ALLOWED_TRANSITIONS:
                rep.err(w, f"history มีการเปลี่ยนสถานะที่ไม่อนุญาต {h['from']} -> {h['to']}")
        if s["lease"] and s["lease"]["until"] < s["lease"]["heartbeat_at"]:
            rep.err(w, "lease.until ต้องหลัง heartbeat_at")
        dr = s["draft"]
        if dr["probe"] and dr["probe"]["frames"] != s["timing"]["render_frames"]:
            rep.err(w, f"ตัวร่างมี {dr['probe']['frames']} เฟรม ไม่ตรง render_frames {s['timing']['render_frames']}")
        if dr["attempt"] > dr["max_attempts"]:
            rep.err(w, "attempt เกิน max_attempts")
        takes = s.get("takes") or []
        sel_id = s.get("selected_take_id")
        sel = next((tk for tk in takes if tk["take_id"] == sel_id), None)
        if sel_id and not sel:
            rep.err(w, f"selected_take_id {sel_id} ไม่มีใน takes")
        take_ids = [tk["take_id"] for tk in takes]
        if len(set(take_ids)) != len(take_ids):
            rep.err(w, "takes มี take_id ซ้ำ")
        for tk in takes:
            exp_t = f"04_Chunks/drafts_480p/{s['shot_id']}_a{tk['attempt']}_{size}.mp4"
            if tk["take_id"] != f"{s['shot_id']}_a{tk['attempt']}" or tk["file_path"] != exp_t:
                rep.err(w, f"เทค {tk['take_id']} ต้องชื่อ {s['shot_id']}_a{tk['attempt']} และไฟล์ {exp_t}")
            if tk["attempt"] > dr["attempt"]:
                rep.err(w, f"เทค {tk['take_id']} มี attempt มากกว่า draft.attempt")
        if dr["path"]:
            if sel:
                if dr["path"] != sel["file_path"]:
                    rep.err(w, f"draft.path ต้องชี้ไฟล์ของเทคที่เลือก ({sel['file_path']})")
            else:
                exp = f"04_Chunks/drafts_480p/{s['shot_id']}_a{dr['attempt']}_{size}.mp4"
                if dr["path"] != exp:
                    rep.err(w, f"draft.path ควรเป็น {exp}")
        if s["status"] in ("review", "pending_upscale", "upscaling", "done") and takes and not sel:
            rep.err(w, "ช็อตที่ผ่านตัวร่างแล้วต้องมี selected_take_id")
        if dr["probe"] and (dr["probe"]["width"], dr["probe"]["height"]) != (d["width"], d["height"]):
            rep.err(w, f"ขนาดตัวร่างจริง {dr['probe']['width']}x{dr['probe']['height']} ไม่ตรง {size}")
        if dr["seed"] is not None and dr["seed"] in dr["seed_history"]:
            rep.err(w, "seed ปัจจุบันซ้ำกับ seed_history (retry ต้องใช้ seed ใหม่)")
        if s["status"] == "rendering_draft" and not dr["worker_id"]:
            rep.err(w, "rendering_draft ต้องมี draft.worker_id")
        if s["status"] == "review" and not dr["vram_freed"]:
            rep.err(w, "ตัวร่างเสร็จแล้วต้องล้าง VRAM (draft.vram_freed = true)")
        u = s["upscale"]
        if u["recipe"] != up["recipe"]:
            rep.warn(w, "upscale.recipe ไม่ตรงกับ settings.upscale.recipe")
        if s["status"] == "done" and up["recipe"] != "none":
            if not u["path"] or not u["probe"]:
                rep.err(w, "done ต้องมีไฟล์อัพสเกล (upscale.path + probe)")
            elif not u["vram_freed"]:
                rep.err(w, "อัพสเกลเสร็จแล้วต้องล้าง VRAM (upscale.vram_freed = true)")
            else:
                tags = [up["tool_tag"]] if up["recipe"] != "smart" else (
                    ["SeedVR2"] if s["label"] in ("VOCAL", "DIALOGUE") else ["FlashVSR1.1"])
                exp = (f"06_Final/upscaled_6s/{s['shot_id']}_a{u['source_draft_attempt']}_{size}"
                       f"_UP-{up['target_label']}_{tags[0]}.mp4")
                if u["path"] != exp:
                    rep.err(w, f"upscale.path ควรเป็น {exp} (Smart Output Naming)")
        if s["status"] in ("pending_upscale", "upscaling", "done") and up["recipe"] != "none":
            want = sel["attempt"] if sel else dr["attempt"]
            if s["status"] != "pending_upscale" and u["source_draft_attempt"] != want:
                rep.err(w, "upscale.source_draft_attempt ต้องเท่ากับ attempt ของเทคที่เลือกตอนผ่าน Gate 3")
        rv = s["review"]
        if rv["grid_page"] is not None and (rv["grid_page"], rv["grid_cell"]) != (math.ceil(n / 9), (n - 1) % 9 + 1):
            rep.err(w, f"ตำแหน่งในตาราง 3x3 ต้องเป็นหน้า {math.ceil(n / 9)} ช่อง {(n - 1) % 9 + 1}")
    st = m["stats"]
    if st["shot_count"] != len(shots):
        rep.err(where, "stats.shot_count ไม่ตรงกับจำนวน shots")
    if st["by_status"] != counts:
        rep.err(where, f"stats.by_status ไม่ตรงกับ shots (ที่ถูก: {counts})")
    if st["draft_attempts_total"] != attempts:
        rep.err(where, f"stats.draft_attempts_total ควรเป็น {attempts}")
    if not near(st["est_cu_used"], cu_sum, 0.01):
        rep.err(where, f"stats.est_cu_used ควรเท่ากับผลรวม shots[].cu ({cu_sum:.3f})")
    for gname, g in m["gates"].items():
        if g["card_rev"] is not None and g["card_rev"] > m["rev"]:
            rep.err(where, f"gates.{gname}.card_rev มากกว่า rev ปัจจุบัน")
        for c in g["commands"]:
            if c["card_rev"] is not None and c["card_rev"] != g["card_rev"] and c["result"] == "accepted" and c is g["commands"][-1]:
                rep.warn(where, f"gates.{gname} คำสั่งล่าสุดมาจากการ์ด rev {c['card_rev']} ไม่ใช่การ์ดล่าสุด")
            if c["webhook_event_id"] and c["result"] == "accepted" and c["webhook_event_id"] not in m["line"]["processed_event_ids"]:
                rep.err(where, f"webhookEventId {c['webhook_event_id']} ต้องอยู่ใน line.processed_event_ids (กันประมวลผลซ้ำ)")
    for g in m["grids"]:
        exp = [s["shot_id"] for s in shots if s["review"]["grid_page"] == g["page"]]
        if g["shot_ids"] != [x for x in exp if x in g["shot_ids"]] or any(shot_num(x) > len(shots) for x in g["shot_ids"]):
            rep.err(where, f"grids หน้า {g['page']} มีช็อตไม่ตรงกับตำแหน่งในตาราง")
    ref_ids = [r["ref_id"] for r in m["references"]]
    if len(set(ref_ids)) != len(ref_ids):
        rep.err(where, "references มี ref_id ซ้ำ")
    order = ["drafting", "gate3_drafts", "upscaling", "assembling", "gate4_final", "cleanup", "done"]
    if m["stage"] in order and not shots:
        rep.err(where, f"stage {m['stage']} ต้องมี shots แล้ว")
    if m["stage"] in order[1:] and any(r["status"] != "ready" for r in m["references"]):
        rep.warn(where, "ผ่าน Gate 2 แล้วแต่ยังมีภาพอ้างอิงที่ไม่ ready")
    tm_m = m["settings"].get("timing_mode") or default_timing_mode(m["mode"])
    if tm_m == "speech_driven" and m["settings"]["voice"] is None:
        rep.err(where, "timing_mode = speech_driven (ละครเสียงพากย์) ต้องตั้งค่า settings.voice")
    if m["final"]["status"] == "delivered" and not m["final"]["share_url"]:
        rep.err(where, "ส่งมอบแล้วต้องมี final.share_url")


def check_manifest_project(m: dict, proj_dir: str, rep: Report) -> None:
    """กติกาที่ต้องอ่านไฟล์อื่นในโฟลเดอร์โปรเจกต์"""
    where = os.path.join(proj_dir, "manifest.json")
    if os.path.basename(os.path.normpath(proj_dir)) != m["project_id"]:
        rep.err(where, "project_id ต้องเท่ากับชื่อโฟลเดอร์โปรเจกต์")
    sb = am = None
    for key in ("storyboard", "audio_map"):
        tf = m["files"][key]
        if not tf:
            continue
        p = os.path.join(proj_dir, *tf["path"].split("/"))
        if not os.path.isfile(p):
            rep.err(where, f"files.{key}.path ไม่พบไฟล์ {tf['path']}")
            continue
        doc = load_json(p)
        if key == "storyboard":
            sb = doc
        else:
            am = doc
        if doc.get("rev") != tf["rev"]:
            rep.warn(where, f"files.{key}.rev ({tf['rev']}) ไม่ตรงกับไฟล์ ({doc.get('rev')})")
        real = sha256_file(p)
        if real != tf["sha256"]:
            rep.warn(where, f"files.{key}.sha256 ไม่ตรงกับไฟล์จริง (ไฟล์ถูกแก้หลังบันทึก manifest)")
        if tf["approved_sha256"] and real != tf["approved_sha256"] and m["stage"] not in (
                "storyboard_writing", "gate1_storyboard"):
            rep.err(where, f"{key} ถูกแก้หลังผ่าน Gate แล้ว (sha256 ไม่ตรง approved_sha256)")
    if sb:
        if sb["project_id"] != m["project_id"]:
            rep.err(where, "storyboard.project_id ไม่ตรง")
        if sb["mode"] != m["mode"] or sb["aspect"] != m["settings"]["aspect"]:
            rep.err(where, "mode/aspect ของ storyboard ไม่ตรงกับ manifest")
        for fld in ("entry_type", "timing_mode"):
            if sb.get(fld) and m["settings"].get(fld) and sb[fld] != m["settings"][fld]:
                rep.err(where, f"{fld} ของ storyboard ({sb[fld]}) ไม่ตรงกับ manifest.settings ({m['settings'][fld]})")
        if m["shots"]:
            if [s["shot_id"] for s in m["shots"]] != [s["shot_id"] for s in sb["shots"]]:
                rep.err(where, "รายการช็อตใน manifest ไม่ตรงกับ storyboard")
            else:
                for ms, ss in zip(m["shots"], sb["shots"]):
                    if ms["label"] != ss["label"]:
                        rep.err(where, f"{ms['shot_id']} label ไม่ตรงกับ storyboard")
                    if shot_type_of(ms) != shot_type_of(ss):
                        rep.err(where, f"{ms['shot_id']} shot_type ไม่ตรงกับ storyboard")
                    t = ms["timing"]
                    if (t["start_frame"], t["trim_frames"], t["render_frames"]) != (
                            ss["start_frame"], ss["trim_frames"], ss["render_frames"]):
                        rep.err(where, f"{ms['shot_id']} เลขเฟรมไม่ตรงกับ storyboard")
        if m["references"]:
            if sorted(r["ref_id"] for r in m["references"]) != sorted(r["ref_id"] for r in sb["references"]):
                rep.err(where, "references ใน manifest ไม่ตรงกับ storyboard.references")
            files = {r["ref_id"]: r["file"] for r in sb["references"]}
            for r in m["references"]:
                if files.get(r["ref_id"]) not in (None, r["path"]):
                    rep.err(where, f"{r['ref_id']} path ไม่ตรงกับ storyboard")
    if sb and am:
        if sb["audio"]["audio_map_rev"] not in (None, am["rev"]):
            rep.warn(where, "storyboard เขียนจาก audio_map คนละ rev ควรตรวจเวลาช็อตใหม่")
        if [c["shot_id"] for c in am["chunks"]] != [s["shot_id"] for s in sb["shots"]]:
            rep.err(where, "จำนวน chunk ใน audio_map ไม่เท่ากับจำนวนช็อตใน storyboard")
        else:
            explained = set()
            for issue in (sb["continuity_report"] or {}).get("issues", []):
                if issue["category"] == "lip_sync":
                    explained.update(issue["shot_ids"])
            for c, s in zip(am["chunks"], sb["shots"]):
                if (c["start_frame"], c["trim_frames"], c["render_frames"]) != (
                        s["start_frame"], s["trim_frames"], s["render_frames"]):
                    rep.err(where, f"{s['shot_id']} เลขเฟรมใน storyboard ไม่ตรงกับ audio_map")
                if s["label"] != c["suggested_label"] and s["shot_id"] not in explained:
                    rep.warn(where, f"{s['shot_id']} ใช้ป้าย {s['label']} ต่างจากที่ audio_map แนะนำ ({c['suggested_label']})")
    if am and m["inputs"]["master_audio"] and am["source"]["sha256"] != m["inputs"]["master_audio"]["sha256"]:
        rep.err(where, "audio_map สร้างจากไฟล์เสียงคนละไฟล์กับ inputs.master_audio")
    if am and m["shots"] and [c["shot_id"] for c in am["chunks"]] == [s["shot_id"] for s in m["shots"]]:
        for c, s in zip(am["chunks"], m["shots"]):
            if c["sha256"] != s["timing"]["audio_sha256"]:
                rep.err(where, f"{s['shot_id']} timing.audio_sha256 ไม่ตรงกับ audio_map")


# ----------------------------------------------------------------- queue
def check_queue(q: dict, where: str, rep: Report) -> None:
    all_jobs = q["jobs"] + q["history"]
    ids = [j["job_id"] for j in all_jobs]
    if len(set(ids)) != len(ids):
        rep.err(where, "job_id ซ้ำกัน")
    for j in q["jobs"]:
        if j["status"] in ("done", "failed", "cancelled"):
            rep.err(where, f"{j['job_id']} จบแล้วต้องย้ายไป history")
    for j in q["history"]:
        if j["status"] not in ("done", "failed", "cancelled"):
            rep.err(where, f"{j['job_id']} ใน history ต้องจบแล้ว")
    if len(q["history"]) > q["settings"]["max_history"]:
        rep.warn(where, "history ยาวเกิน max_history")
    workers = {w["worker_id"]: w for w in q["workers"]}
    for j in q["jobs"]:
        if j["lease"] and j["lease"]["worker_id"] not in workers:
            rep.warn(where, f"{j['job_id']} ถูกจองโดย worker ที่ไม่ได้ลงทะเบียน (อาจปิดเครื่องไปแล้ว)")
        if j["lease"] and j["lease"]["expires_at"] < j["lease"]["heartbeat_at"]:
            rep.err(where, f"{j['job_id']} lease.expires_at ต้องหลัง heartbeat_at")
    for w in q["workers"]:
        if w["status"] == "busy":
            job = next((j for j in q["jobs"] if j["job_id"] == w["current_job_id"]), None)
            if not job:
                rep.err(where, f"{w['worker_id']} busy แต่ current_job_id ไม่อยู่ใน jobs")
            elif not job["lease"] or job["lease"]["worker_id"] != w["worker_id"]:
                rep.err(where, f"{w['worker_id']} ทำงาน {job['job_id']} ที่ตัวเองไม่ได้จอง")
            if w["idle_since"] is not None:
                rep.err(where, f"{w['worker_id']} busy ต้องมี idle_since = null")
        elif w["status"] == "idle" and w["idle_since"] is None:
            rep.err(where, f"{w['worker_id']} idle ต้องมี idle_since")
        for j in q["jobs"]:
            if j["lease"] and j["lease"]["worker_id"] == w["worker_id"] and j["kind"] not in w["accepts"]:
                rep.err(where, f"{w['worker_id']} จองงานชนิด {j['kind']} ที่ตัวเองไม่รับ")


# ----------------------------------------------------------------- ticket
def check_ticket(t: dict, where: str, rep: Report) -> None:
    if f"_{t['channel']}_" not in t["ticket_id"]:
        rep.err(where, "ticket_id ต้องมีชื่อ channel")
    base = os.path.basename(where)
    if base.endswith(".ticket.json") and base[: -len(".ticket.json")] != t["ticket_id"]:
        rep.err(where, "ชื่อไฟล์ต้องเป็น {ticket_id}.ticket.json")
    for f in t["files"]:
        if not f["name"].startswith(t["ticket_id"]):
            rep.warn(where, f"ไฟล์แนบ {f['name']} ควรขึ้นต้นด้วย ticket_id กันชื่อชน")


# ----------------------------------------------------------------- walk
def validate_file(path: str) -> Report:
    rep = Report()
    try:
        doc = load_json(path)
    except (OSError, ValueError) as e:
        rep.err(path, f"อ่าน JSON ไม่ได้: {e}")
        return rep
    rep.extend(validate_document(doc, path))
    return rep


def validate_project(proj_dir: str) -> Report:
    rep = Report()
    mpath = os.path.join(proj_dir, "manifest.json")
    files = [mpath] + sorted(glob.glob(os.path.join(proj_dir, "02_Storyboard", "*.json")))
    ok = {}
    for p in files:
        if os.path.isfile(p):
            r = validate_file(p)
            rep.extend(r)
            ok[p] = not r.errors
    if ok.get(mpath):
        check_manifest_project(load_json(mpath), proj_dir, rep)
    elif not os.path.isfile(mpath):
        rep.err(proj_dir, "ไม่มี manifest.json")
    return rep


def validate_path(path: str) -> Report:
    """รับไฟล์ .json, โฟลเดอร์โปรเจกต์ หรือโฟลเดอร์ RMB_AutoFlow"""
    rep = Report()
    if os.path.isfile(path):
        return validate_file(path)
    if os.path.isfile(os.path.join(path, "manifest.json")):
        return validate_project(path)
    if not os.path.isdir(path):
        rep.err(path, "ไม่พบไฟล์หรือโฟลเดอร์")
        return rep
    q = os.path.join(path, "_System", "active_queue.json")
    if os.path.isfile(q):
        rep.extend(validate_file(q))
    for t in sorted(glob.glob(os.path.join(path, "00_Inbox", "*.ticket.json"))):
        rep.extend(validate_file(t))
    for proj in sorted(glob.glob(os.path.join(path, "Projects", "*"))):
        if os.path.isdir(proj):
            rep.extend(validate_project(proj))
    return rep


def main(argv: list[str]) -> int:
    if not argv or argv[0] in ("-h", "--help"):
        print(__doc__)
        return 2
    total = Report()
    for p in argv:
        total.extend(validate_path(p))
    for e in total.errors:
        print("ERROR", e)
    for w in total.warnings:
        print("WARN ", w)
    print(f"สรุป: ERROR {len(total.errors)} · WARN {len(total.warnings)}")
    return 1 if total.errors else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
