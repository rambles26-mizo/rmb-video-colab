"""ทดสอบ nuc/nuc_worker.py (RMB AutoFlow เฟส 2) ด้วยไฟล์สังเคราะห์ ไม่ต้องใช้ Drive / Broker / n8n จริง

    python tests/test_nuc_worker.py

ต้องมี ffmpeg + ffprobe ใน PATH และไลบรารีตาม nuc/requirements.txt
ตรวจ:
  - กริดเฟรม 17k+5: ทุกท่อน 120-175 เฟรม (ท่อนสุดท้าย 24-175), ต่อกันพอดี, render_frames ถูกต้อง
  - จุดตัดตกช่วงหายใจ/ขอบท่อน, ไฟล์เสียงแต่ละท่อนยาว trim_frames x 2000 ตัวอย่างเป๊ะ และต่อกลับได้เท่าต้นฉบับทุกตัวอย่าง
  - audio_map.json ผ่าน schema + validator, Broker ได้รับ patch files.audio_map / inputs.master_audio
  - ภาพตาราง 3x3 ติดเลขช็อตเลขรวม ขนาด < 500KB, preview, บันทึก grids ใน manifest ผ่าน validator
  - Image Proxy: ลายเซ็นถูก 200, ผิด/หมดอายุ 403, path นอกโฟลเดอร์ที่อนุญาต 404
  - HTTP: ไม่มีลายเซ็น 401, ส่งงาน 202, key ซ้ำได้งานเดิม
  - ต่อคลิปตัวเต็ม: จำนวนเฟรม = ผลรวม trim_frames, ความยาวตรงเพลง, มีเสียง, ขนาดตาม settings
  - ละคร: วางเสียงพากย์ตามช่องช็อต, บทยาวเกินถูกปฏิเสธ, หั่นตามกริด storyboard
  - Broker ล่ม: เขียน outbox ใน _System/events/
"""
import copy
import hashlib
import hmac
import json
import math
import os
import shutil
import subprocess
import sys
import tempfile
import time

import numpy as np
import soundfile as sf
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "nuc"))
sys.path.insert(0, os.path.join(ROOT, "docs", "autoflow", "tools"))
import nuc_worker as nw  # noqa: E402
import validate_autoflow as va  # noqa: E402

EX = os.path.join(ROOT, "docs", "autoflow", "examples")
MV_ID, DR_ID = "20261215_RainyBangkok", "20261216_LastTrainHome"
N = 0


def ok(cond, msg):
    global N
    assert cond, msg
    N += 1
    print("✓", msg)


def load(p):
    with open(p, encoding="utf-8") as fh:
        return json.load(fh)


def set_path(doc, dotted, value):
    parts = dotted.split(".")
    cur = doc
    for p in parts[:-1]:
        cur = cur[p]
    cur[parts[-1]] = value


class FakeBroker:
    """แทน State Broker: เก็บ manifest ในไฟล์ของโปรเจกต์ทดสอบ แก้ตาม ops แล้ว rev+1 (เหมือน state_broker.gs)"""

    def __init__(self, drive):
        self.drive = drive
        self.calls = []
        self.enabled = True

    def _path(self, pid):
        return self.drive.project_dir(pid) / "manifest.json"

    def get_manifest(self, pid):
        return load(self._path(pid))

    def call(self, action, args=None, key=None, retries=3):
        args = args or {}
        self.calls.append((action, args, key))
        if action != "patch":
            return {"ok": True, "data": {}}
        m = self.get_manifest(args["project_id"])
        if key in m["applied_keys"]:
            return {"ok": True, "data": {"duplicate": True}}
        if args.get("expected_rev") and args["expected_rev"] != m["rev"]:
            raise nw.JobError("CONFLICT", "rev")
        allowed = ["grids", "final.status", "final.path", "final.probe", "final.sha256", "final.assembled_at", "final_qc", "final.subtitles_path",
                   "cleanup.chunks_deleted_at", "cleanup.deleted_bytes", "files.audio_map", "inputs.master_audio"]
        for op in args["ops"]:
            assert any(op["path"] == p or op["path"].startswith(p + ".") for p in allowed), op["path"]
            set_path(m, op["path"], op["value"])
        m["rev"] += 1
        m["applied_keys"] = (m["applied_keys"] + [key])[-500:]
        m["updated_by"] = "nuc_worker"
        with open(self._path(args["project_id"]), "w", encoding="utf-8") as fh:
            json.dump(m, fh, ensure_ascii=False, indent=2)
        return {"ok": True, "data": {"applied": len(args["ops"])}}

    call_or_outbox = call

    def patch(self, pid, ops, key):
        return self.call("patch", {"project_id": pid, "ops": ops}, key)


def make_cfg(root, work):
    cfg = nw.Config(rmb_root=root, work_dir=work, public_base_url="https://nuc.test",
                    shared_secret="s" * 40, image_secret="i" * 40, final_preset="ultrafast",
                    drive_sync_timeout_s=5)
    cfg.validate()
    return cfg


def synth_song(path, duration, segments, sections_s):
    """เพลงสังเคราะห์: pad เบา ๆ + kick ทุกบีต (120 BPM) + 'เสียงร้อง' (โทนเสียง 300-900Hz ดัง) ตาม vocal_segments"""
    sr = nw.SAMPLE_RATE
    n = int(round(duration * sr))
    t = np.arange(n) / sr
    rng = np.random.default_rng(7)
    sig = 0.03 * np.sin(2 * math.pi * 110 * t)
    beat = 0.5
    for b in np.arange(0, duration, beat):
        i = int(b * sr)
        L = min(2400, n - i)
        env = np.exp(-np.arange(L) / 300.0)
        sig[i:i + L] += 0.35 * env * np.sin(2 * math.pi * 60 * np.arange(L) / sr)
    for seg in segments:
        i0, i1 = int(seg["start_s"] * sr), int(seg["end_s"] * sr)
        tt = t[i0:i1]
        voice = 0.4 * np.sin(2 * math.pi * (300 + 200 * np.sin(2 * math.pi * 0.5 * tt)) * tt)
        voice += 0.05 * rng.standard_normal(len(tt))
        sig[i0:i1] += voice
    st = np.stack([sig, sig], axis=1)
    sf.write(str(path), np.clip(st * 32767 * 0.8, -32768, 32767).astype(np.int16), sr, subtype="PCM_16")


def shot_color(i):
    """สีทึบไม่ซ้ำกันของแต่ละช็อต (ใช้ตรวจว่าเฟรมไหนมาจากช็อตไหน)"""
    return ((i * 67) % 200 + 40, (i * 131) % 200 + 40, (i * 29) % 200 + 40)


def make_video(path, frames, w=864, h=480, color="testsrc2", with_audio=True):
    path.parent.mkdir(parents=True, exist_ok=True)
    src = color if "=" in color else f"{color}=size={w}x{h}:rate=24"
    args = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", src]
    if with_audio:
        args += ["-f", "lavfi", "-t", f"{frames / 24:.3f}", "-i", "sine=frequency=440:sample_rate=48000", "-c:a", "aac"]
    args += ["-frames:v", str(frames), "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", str(path)]
    subprocess.run(args, check=True)


def signed_headers(secret, body: bytes, key=None, ts=None):
    ts = str(int(time.time()) if ts is None else ts)
    sig = hmac.new(secret.encode(), ts.encode() + b"." + body, hashlib.sha256).hexdigest()
    h = {"Content-Type": "application/json", "X-RMB-Timestamp": ts, "X-RMB-Signature": sig}
    if key:
        h["X-RMB-Idempotency-Key"] = key
    return h


def main():
    tmp = tempfile.mkdtemp(prefix="nuc_test_")
    try:
        run(tmp)
        run_p7(tmp)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    print(f"ALL OK ({N})")


def run_p7(tmp):
    """v3 P7: RMB_ROOT ที่ชี้ RMB_AutoFlow ซึ่งถูกเปลี่ยนชื่อเป็น RMB_Studio แล้ว → ใช้โฟลเดอร์ใหม่"""
    base = Path(tmp) / "p7"
    old, new = base / "RMB_AutoFlow", base / "RMB_Studio"
    new.mkdir(parents=True)
    ok(nw.renamed_root(old) == new, "P7: RMB_ROOT ชื่อเดิม (ถูกเปลี่ยนชื่อแล้ว) → RMB_Studio")
    ok(nw.renamed_root(new) == new and nw.renamed_root(base / "Other") == base / "Other", "P7: ชี้ที่มีอยู่ / ชื่ออื่น = ไม่เปลี่ยน")


def run(tmp):
    from pathlib import Path

    root = Path(tmp) / "RMB_AutoFlow"
    shutil.copytree(EX, root)
    work = Path(tmp) / "work"
    cfg = make_cfg(root, work)
    w = nw.Worker(cfg)
    w.broker = FakeBroker(w.drive)

    # ---------------------------------------------------------------- 1. ฟังก์ชันกริดเฟรม
    ok([nw.render_frames_for(t) for t in (24, 120, 124, 125, 141, 142, 158, 159, 175)] ==
       [124, 124, 124, 141, 141, 158, 158, 175, 175], "render_frames_for เลือก 17k+5 ที่เล็กที่สุดที่ครอบ trim (ไม่ต่ำกว่า 124)")
    try:
        nw.render_frames_for(176)
        ok(False, "176 ต้องล้ม")
    except ValueError:
        ok(True, "trim_frames เกิน 175 ถูกปฏิเสธ")

    for total in (130, 175, 176, 300, 2919, 7200):
        energy = np.full(total, 0.6)
        cuts = nw.plan_cuts(total, energy, [], [], [])
        lens = [c[1] for c in cuts]
        good = all(nw.MIN_FRAMES <= L <= nw.MAX_FRAMES for L in lens[:-1]) and nw.LAST_MIN_FRAMES <= lens[-1] <= nw.MAX_FRAMES
        contiguous = all(cuts[i][0] + cuts[i][1] == cuts[i + 1][0] for i in range(len(cuts) - 1))
        ok(good and contiguous and sum(lens) == total, f"plan_cuts {total} เฟรม: {len(cuts)} ท่อน ยาวในช่วงและต่อกันพอดี")

    # พลังงานต่ำ (หายใจ) ทุก ๆ 150 เฟรม: จุดตัดต้องตกในช่วงนั้น
    total = 1500
    energy = np.full(total, 0.8)
    gaps = list(range(150, total, 150))
    for g in gaps:
        energy[g - 3:g + 3] = 0.0
    cuts = nw.plan_cuts(total, energy, [], [], [])
    inner = [c[0] + c[1] for c in cuts[:-1]]
    ok(all(min(abs(x - g) for g in gaps) <= 3 for x in inner), "จุดตัดตกช่วงหายใจ (พลังงานเสียงร้องต่ำ)")
    ok(all(c[2] == "breath" for c in cuts[:-1]), "cut_reason = breath")

    # ขอบท่อนเพลงกลางช่วง: ไม่คร่อม
    energy = np.full(total, 0.6)
    cuts = nw.plan_cuts(total, energy, [], [], [700])
    ok(700 in [c[0] for c in cuts], "จุดตัดตรงขอบท่อนเพลง (ไม่คร่อม section)")

    # ---------------------------------------------------------------- 2. slice_audio (MV)
    mv = root / "Projects" / MV_ID
    old_am = load(mv / "02_Storyboard" / "audio_map.json")
    analysis = old_am["analysis"]
    dur = old_am["source"]["duration_s"]
    (mv / "01_Input").mkdir(exist_ok=True)
    song = mv / "01_Input" / "RainyBangkok_master.wav"
    synth_song(song, dur, analysis["vocal_segments"], [s["start_s"] for s in analysis["sections"]])
    t0 = time.time()
    res = w.job_slice_audio({"project_id": MV_ID, "source_path": "01_Input/RainyBangkok_master.wav",
                             "analysis": analysis, "kind": "master_song"}, "test-slice-0001")
    took = time.time() - t0
    am = load(mv / "02_Storyboard" / "audio_map.json")
    rep = va.validate_document(am, "audio_map")
    ok(not rep.errors, f"audio_map.json ใหม่ผ่าน schema + validator ({res['chunks']} ท่อน, {took:.1f}s) {rep.errors[:3]}")
    ok(am["rev"] == old_am["rev"] + 1 and am["updated_by"] == "nuc_worker", "audio_map rev +1 โดย nuc_worker")
    total_frames = int(math.floor(dur * 24 + 1e-6))
    ok(sum(c["trim_frames"] for c in am["chunks"]) == total_frames == 2919, "ผลรวม trim_frames = ความยาวเพลง 2919 เฟรม")
    ok(all(c["render_frames"] in (124, 141, 158, 175) and c["render_frames"] == 17 * c["k"] + 5 for c in am["chunks"]),
       "render_frames ทุกท่อนเป็น 17k+5")
    whole = sf.read(str(song), dtype="int16", always_2d=True)[0]
    pieces = []
    for c in am["chunks"]:
        d, sr = sf.read(str(mv / c["path"]), dtype="int16", always_2d=True)
        assert sr == 48000 and d.shape[0] == c["trim_frames"] * 2000, c["shot_id"]
        assert nw.sha256_file(mv / c["path"]) == c["sha256"]
        pieces.append(d)
    ok(True, "ไฟล์ทุกท่อนยาว trim_frames x 2000 ตัวอย่างเป๊ะ และ sha256 ตรง")
    joined = np.concatenate(pieces)
    ok(joined.shape[0] == total_frames * 2000 and np.array_equal(joined, whole[:joined.shape[0]]),
       "ต่อท่อนเสียงกลับได้ตรงต้นฉบับทุกตัวอย่าง (ไม่มีเสียงเลื่อน)")
    gaps_s = [(a["end_s"], b["start_s"]) for a, b in zip(analysis["vocal_segments"], analysis["vocal_segments"][1:])]
    bounds_s = [s["start_s"] for s in analysis["sections"]]
    inner = [c["end_s"] for c in am["chunks"][:-1]]
    clean = sum(1 for x in inner if any(g0 - 0.05 <= x <= g1 + 0.05 for g0, g1 in gaps_s)
                or min(abs(x - b) for b in bounds_s) <= 0.6 or not any(v["start_s"] < x < v["end_s"] for v in analysis["vocal_segments"]))
    ok(clean / len(inner) >= 0.9, f"จุดตัด {clean}/{len(inner)} ไม่ตัดกลางประโยคร้อง")
    vocal_shots = [c for c in am["chunks"] if c["suggested_label"] == "VOCAL"]
    ok(len(vocal_shots) >= 10 and am["chunks"][0]["suggested_label"] == "B-ROLL",
       f"แนะนำป้าย VOCAL {len(vocal_shots)} ช็อต, intro เป็น B-ROLL")
    ok(any(c["lyrics_line_nos"] for c in am["chunks"]), "จับคู่บรรทัดเนื้อเพลงกับท่อน")
    m = load(mv / "manifest.json")
    ok(m["files"]["audio_map"]["rev"] == am["rev"] and m["inputs"]["master_audio"]["sha256"] == am["source"]["sha256"],
       "Broker ได้ patch files.audio_map และ inputs.master_audio")
    ok(m["files"]["audio_map"]["sha256"] == nw.sha256_file(mv / "02_Storyboard" / "audio_map.json"),
       "sha256 ของ audio_map ใน manifest ตรงไฟล์จริง")
    ok(not list((mv / "04_Chunks" / "audio_6s").glob("*.part")), "ไม่มีไฟล์ .part ค้าง")

    # ---------------------------------------------------------------- 3. contact sheet 3x3
    m = load(mv / "manifest.json")
    for s in m["shots"]:
        if s["draft"]["path"]:
            make_video(mv / s["draft"]["path"], s["timing"]["render_frames"], with_audio=False)
    flags = [{"shot_id": "S04", "severity": "bad", "issue_th": "หน้าเบี้ยว"}, {"shot_id": "S11", "severity": "warn", "issue_th": "มือเกิน"}]
    res = w.job_contact_sheet({"project_id": MV_ID, "round": 2, "flags": flags, "qc_model": "gemini-3.8-flash"}, "test-grid-0001")
    grids = res["grids"]
    ok(len(grids) == 3 and [g["page"] for g in grids] == [1, 2, 3], "20 ช็อต = 3 หน้า (9/9/2)")
    ok(all(g["bytes"] <= 500_000 and (mv / g["path"]).stat().st_size == g["bytes"] for g in grids),
       f"ภาพตารางทุกหน้า < 500KB ({', '.join(str(g['bytes']) for g in grids)} ไบต์)")
    im = Image.open(mv / grids[0]["path"])
    ok(im.size[0] == 1040 and im.format == "JPEG", f"หน้า 1 กว้าง 1040px JPEG ({im.size})")
    ok(grids[1]["shot_ids"][0] == "S10" and grids[1]["shot_ids"][-1] == "S18", "หน้า 2 คือ #10-#18 (เลขช็อตเลขรวม)")
    ok(all((mv / g["preview_path"]).is_file() and Image.open(mv / g["preview_path"]).size[0] <= 240 for g in grids),
       "มีภาพ preview กว้างไม่เกิน 240px")
    px = im.convert("RGB").getpixel((8 + 336 * 0 + 8 * 0 + 2, 44 + 8 + 2))
    ok(px[0] < 90, "เลขช็อตอยู่บนพื้นดำมุมซ้ายบน")
    # S04 อยู่ช่องที่ 4 (แถว 2 คอลัมน์ 1) ต้องมีกรอบแดง
    cell_h = int(round(336 * 480 / 864))
    red = im.convert("RGB").getpixel((8 + 1, 44 + 8 + cell_h + 8 + cell_h // 2))
    ok(red[0] > 180 and red[1] < 90, f"ช็อตที่ Gemini ติดธง bad มีกรอบแดง {red}")
    m = load(mv / "manifest.json")
    r2 = [g for g in m["grids"] if g["round"] == 2]
    ok(len(r2) == 3 and r2[0]["vision_qc"]["flags"][0]["shot_id"] == "S04", "บันทึก grids รอบ 2 ใน manifest พร้อมผล Vision QC")
    rep = va.validate_document(m, "manifest")
    ok(not rep.errors, f"manifest หลัง patch grids ผ่าน validator {rep.errors[:3]}")
    ok(grids[0]["url"].startswith("https://nuc.test/img/20261215_RainyBangkok/05_LINE_Previews/grid_r2_p1.jpg?exp="),
       "คืน Image Proxy URL ที่มีลายเซ็น")
    ok((work / "cache" / MV_ID / "05_LINE_Previews" / "grid_r2_p1.jpg").is_file(), "เก็บ cache รูปบน NUC")

    # ---------------------------------------------------------------- 4. Image proxy + HTTP
    app = nw.create_app(w)
    c = app.test_client()
    from urllib.parse import urlparse

    u = urlparse(grids[0]["url"])
    r = c.get(u.path + "?" + u.query)
    ok(r.status_code == 200 and r.mimetype == "image/jpeg" and len(r.data) == grids[0]["bytes"], "proxy: ลายเซ็นถูก ได้รูป 200")
    ok("max-age" in r.headers.get("Cache-Control", "") and r.headers.get("X-Content-Type-Options") == "nosniff", "proxy: มี Cache-Control + nosniff")
    r.close()
    bad = u.query.replace("sig=", "sig=0")
    ok(c.get(u.path + "?" + bad).status_code == 403, "proxy: ลายเซ็นผิด 403")
    exp = int(time.time()) - 10
    sig = nw.sign_path(cfg.image_secret, MV_ID, "05_LINE_Previews/grid_r2_p1.jpg", exp)
    ok(c.get(f"{u.path}?exp={exp}&sig={sig}").status_code == 403, "proxy: ลิงก์หมดอายุ 403")
    exp = int(time.time()) + 100
    sig = nw.sign_path(cfg.image_secret, MV_ID, "manifest.json", exp)
    ok(c.get(f"/img/{MV_ID}/manifest.json?exp={exp}&sig={sig}").status_code == 404, "proxy: ไฟล์นอก 05_LINE_Previews/03_References ไม่เสิร์ฟ")
    ok(c.get(f"/img/{MV_ID}/05_LINE_Previews/../manifest.json?exp={exp}&sig={sig}").status_code in (403, 404), "proxy: กัน path traversal")
    ok(c.get("/health").get_json()["ok"], "GET /health")
    body = json.dumps({"args": {"project_id": MV_ID}}).encode()
    ok(c.post("/jobs/cleanup", data=body, headers={"Content-Type": "application/json"}).status_code == 401, "POST /jobs ไม่มีลายเซ็น 401")
    ok(c.post("/jobs/cleanup", data=body, headers=signed_headers(cfg.shared_secret, body, "k-test-0001", ts=int(time.time()) - 999)).status_code == 401,
       "POST /jobs timestamp เก่าเกิน 5 นาที 401")
    r1 = c.post("/jobs/cleanup", data=body, headers=signed_headers(cfg.shared_secret, body, "k-test-0001"))
    r2_ = c.post("/jobs/cleanup", data=body, headers=signed_headers(cfg.shared_secret, body, "k-test-0001"))
    ok(r1.status_code == 202 and r2_.status_code == 200 and r2_.get_json()["duplicate"]
       and r1.get_json()["job"]["job_id"] == r2_.get_json()["job"]["job_id"], "idempotency key ซ้ำได้งานเดิม (ไม่ทำซ้ำ)")
    jid = r1.get_json()["job"]["job_id"]
    w.q.get_nowait()
    job = w.run_job(w.store.get(jid))
    ok(job.status == "failed" and job.error["code"] == "BAD_STATE", "cleanup ก่อนมีไฟล์ตัวเต็มถูกปฏิเสธ")
    r3 = c.post("/jobs/cleanup", data=body, headers=signed_headers(cfg.shared_secret, body, "k-test-0001"))
    ok(r3.status_code == 202 and r3.get_json()["job"]["job_id"] != jid, "key เดิมของงานที่ล้ม = ส่งงานใหม่ได้ (retry)")
    w.q.get_nowait()
    w.run_job(w.store.get(r3.get_json()["job"]["job_id"]))
    sb = json.dumps({"project_id": MV_ID, "paths": ["05_LINE_Previews/grid_r2_p2.jpg"]}).encode()
    rs = c.post("/sign", data=sb, headers=signed_headers(cfg.shared_secret, sb))
    ok(rs.status_code == 200 and "grid_r2_p2.jpg?exp=" in rs.get_json()["urls"]["05_LINE_Previews/grid_r2_p2.jpg"], "POST /sign ออก URL ให้ n8n")
    # n8n ดึงเพลงไปส่ง Gemini: GET ต้องเซ็น timestamp + "." + path
    fp = f"/files/{MV_ID}/01_Input/RainyBangkok_master.wav"
    ts = str(int(time.time()))
    gsig = hmac.new(cfg.shared_secret.encode(), (ts + "." + fp).encode(), hashlib.sha256).hexdigest()
    rf = c.get(fp, headers={"X-RMB-Timestamp": ts, "X-RMB-Signature": gsig})
    ok(rf.status_code == 200 and rf.data == song.read_bytes() and rf.headers["X-RMB-Sha256"] == nw.sha256_file(song),
       "GET /files ส่งไฟล์เพลงให้ n8n (ลายเซ็นครอบ path)")
    ok(abs(float(rf.headers["X-RMB-Duration-S"]) - 121.625) < 0.01, "GET /files บอกความยาวเพลง (X-RMB-Duration-S)")
    rf.close()
    other = f"/files/{MV_ID}/01_Input/lyrics.txt"
    ok(c.get(other, headers={"X-RMB-Timestamp": ts, "X-RMB-Signature": gsig}).status_code == 401, "GET /files ใช้ลายเซ็นของไฟล์อื่นไม่ได้")
    bad_p = f"/files/{MV_ID}/02_Storyboard/storyboard.json"
    bsig = hmac.new(cfg.shared_secret.encode(), (ts + "." + bad_p).encode(), hashlib.sha256).hexdigest()
    ok(c.get(bad_p, headers={"X-RMB-Timestamp": ts, "X-RMB-Signature": bsig}).status_code == 403, "GET /files ดึงได้เฉพาะ 01_Input")
    sbdoc = load(mv / "02_Storyboard" / "storyboard.json")
    vb = json.dumps({"doc": sbdoc, "name": "storyboard"}).encode()
    rv = c.post("/validate", data=vb, headers=signed_headers(cfg.shared_secret, vb)).get_json()
    ok(rv["valid"] is True, "POST /validate: storyboard ตัวอย่างผ่าน")
    sbdoc["shots"][3]["render_frames"] = 150
    vb = json.dumps({"doc": sbdoc, "name": "storyboard"}).encode()
    rv = c.post("/validate", data=vb, headers=signed_headers(cfg.shared_secret, vb)).get_json()
    ok(rv["valid"] is False and any("shots/3/render_frames" in e for e in rv["errors"]), f"POST /validate จับ render_frames ผิด {rv['errors'][:1]}")
    w.store = nw.JobStore(work / "jobs.json")
    ok(w.store.get(jid).status == "failed", "jobs.json เก็บสถานะข้ามการรีสตาร์ท")

    # ---------------------------------------------------------------- 5. assemble 2 นาที
    m = load(mv / "manifest.json")
    am = load(mv / "02_Storyboard" / "audio_map.json")
    # ทำให้ manifest เป็นสถานะ "ทุกช็อตผ่าน" ใช้ช่วงเฟรมจาก audio_map ใหม่ และอัปสเกลแล้วที่ 1728x960
    for s, ch in zip(m["shots"], am["chunks"]):
        s["timing"].update({k: ch[k] for k in ("start_frame", "trim_frames", "render_frames", "k")})
        s["status"], s["lease"] = "done", None
        up = f"06_Final/upscaled_6s/{s['shot_id']}_a1_864x480_UP-1080p_FlashVSR1.1.mp4"
        s["upscale"]["path"] = up
        r, g, b = shot_color(s["index"])
        make_video(mv / up, s["timing"]["render_frames"], with_audio=True,
                   color=f"color=c=0x{r:02x}{g:02x}{b:02x}:size=1728x960:rate=24")
    with open(mv / "manifest.json", "w", encoding="utf-8") as fh:
        json.dump(m, fh, ensure_ascii=False, indent=2)
    t0 = time.time()
    res = w.job_assemble({"project_id": MV_ID}, "test-assemble-0001")
    took = time.time() - t0
    final = mv / "06_Final" / "FINAL_RainyBangkok.mp4"
    probe = w.ff.video_probe(final)
    ok(final.is_file() and res["path"] == "06_Final/FINAL_RainyBangkok.mp4", f"ได้ไฟล์ 06_Final/FINAL_RainyBangkok.mp4 ({took:.1f}s)")
    ok(abs(probe["frames"] - 2919) <= 1 and abs(probe["duration_s"] - 121.625) < 0.1, f"ตัวเต็ม {probe['frames']} เฟรม {probe['duration_s']}s ตรงความยาวเพลง")
    ok((probe["width"], probe["height"]) == (1920, 1080), "อัปสเกล FlashVSR 1080p ออก 1920x1080")
    # ตรวจว่าภาพของทุกช็อตอยู่ตรงเฟรมบนกริด (รวมช็อตที่ต่อด้วย dissolve) โดยดูสีกลางช็อต
    sbm = {x["shot_id"]: x["transition_in"] for x in load(mv / "02_Storyboard" / "storyboard.json")["shots"]}
    picks = []
    for s in m["shots"]:
        t = s["timing"]
        picks.append((s["index"], t["start_frame"] + 13 if sbm[s["shot_id"]] in ("dissolve", "fade_in") else t["start_frame"] + 1))
        picks.append((s["index"], t["start_frame"] + t["trim_frames"] - 2))
    sel = "+".join(f"eq(n\\,{f})" for _, f in picks)
    fdir = Path(tmp) / "frames"
    fdir.mkdir()
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", str(final), "-vf", f"select='{sel}',scale=32:18",
                    "-fps_mode", "passthrough", str(fdir / "f%03d.png")], check=True)
    got = sorted(fdir.iterdir())
    bad = []
    for (idx, f), png in zip(sorted(picks, key=lambda x: x[1]), got):
        px = Image.open(png).convert("RGB").getpixel((16, 9))
        exp = shot_color(idx)
        if max(abs(px[k] - exp[k]) for k in range(3)) > 12:
            bad.append((idx, f, px, exp))
    ok(len(got) == len(picks) and not bad, f"ทุกช็อตอยู่ตรงเฟรมบนกริด รวม dissolve 2 จุด ({len(picks)} เฟรมที่ตรวจ) {bad[:3]}")
    d13 = next(s for s in m["shots"] if s["shot_id"] == "S13")["timing"]["start_frame"]
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", str(final), "-vf", f"select='eq(n\\,{d13 - 6})',scale=32:18",
                    "-fps_mode", "passthrough", str(fdir / "mid.png")], check=True)
    px = Image.open(fdir / "mid.png").convert("RGB").getpixel((16, 9))
    a12, a13 = shot_color(12), shot_color(13)
    ok(all(min(a12[k], a13[k]) - 6 <= px[k] <= max(a12[k], a13[k]) + 6 for k in range(3)) and px != a12,
       "ช่วง dissolve เป็นภาพผสมของสองช็อต")
    info = w.ff.probe(final)
    a = next(s for s in info["streams"] if s["codec_type"] == "audio")
    ok(a["codec_name"] == "aac" and int(a["sample_rate"]) == 48000 and abs(float(a["duration"]) - 121.625) < 0.1,
       "เสียง AAC 48kHz จากเพลงมาสเตอร์ ยาวเท่าวิดีโอ")
    with open(final, "rb") as fh:
        head = fh.read(4096)
    ok(head.find(b"moov") != -1 and (head.find(b"mdat") == -1 or head.find(b"moov") < head.find(b"mdat")), "+faststart (moov อยู่ต้นไฟล์)")
    # ตรวจว่าเสียงเป็นเพลงมาสเตอร์ (pad 110Hz) ไม่ใช่เสียง 440Hz ที่ฝังในคลิปจาก H3: ถอดช่วง intro 5-6 วินาทีแล้วเทียบสเปกตรัม
    tmpwav = Path(tmp) / "chk.wav"
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-ss", "5", "-t", "1", "-i", str(final), "-ac", "1", "-ar", "48000", str(tmpwav)], check=True)
    d, _ = sf.read(str(tmpwav))
    spec = np.abs(np.fft.rfft(d))
    freqs = np.fft.rfftfreq(len(d), 1 / 48000)
    p440 = spec[(freqs > 435) & (freqs < 445)].max()
    p110 = spec[(freqs > 105) & (freqs < 115)].max()
    ok(p110 > 20 * p440, f"ทิ้งเสียงจาก H3 ใช้เสียงมาสเตอร์ (110Hz/440Hz = {p110 / max(p440, 1e-9):.0f})")
    m = load(mv / "manifest.json")
    ok(m["final"]["status"] == "ready" and m["final"]["sha256"] == nw.sha256_file(final) and m["final"]["probe"]["frames"] == probe["frames"],
       "Broker ได้ patch final (ready, sha256, probe)")
    rep = va.validate_document(m, "manifest")
    ok(not [e for e in rep.errors if "final" in e], f"ส่วน final ของ manifest ผ่าน validator {rep.errors[:3]}")
    # ---------------------------------------------------------------- 5b. Final QC + ซับ .ass (nuc_worker_patch.py)
    import nuc_worker_patch as npatch
    qc = m["final_qc"]
    ok(qc and qc["status"] in ("passed", "warn") and abs(qc["delta_s"]) <= 0.05 and qc["frames"] == probe["frames"] and qc["mean_volume_db"] is not None,
       f"Final QC หลังต่อไฟล์: {qc and qc['status']} ภาพ {qc and qc['video_s']}s เสียง {qc and qc['audio_s']}s")
    ok(not [e for e in rep.errors if "final_qc" in e], "final_qc ผ่าน schema")
    bad = Path(tmp) / "bad.mp4"
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=c=black:size=320x180:rate=24:d=3",
                    "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=24:d=2", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo",
                    "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0[v]", "-map", "[v]", "-map", "2:a", "-t", "5",
                    "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", str(bad)], check=True)
    q2 = npatch.final_qc(bad, expected_frames=120)
    codes = {i["code"]: i["severity"] for i in q2["issues"]}
    ok(q2["status"] == "failed" and codes.get("BLACK_FRAMES") == "fail" and "TOO_QUIET" in codes, f"Final QC จับภาพดำ 3 วินาทีและเสียงเงียบ {codes}")
    sbd = load(mv / "02_Storyboard" / "storyboard.json")
    ev = npatch.subtitle_events(m, sbd, am)
    ok(ev and all(e["end_s"] > e["start_s"] for e in ev) and all(ev[i]["end_s"] <= ev[i + 1]["start_s"] for i in range(len(ev) - 1)),
       f"ซับจากเนื้อร้องพร้อมเวลา {len(ev)} บรรทัด ไม่ซ้อนกัน")
    ass = npatch.build_ass(ev, 1920, 1080)
    ok(ass.count("Dialogue:") == len(ev) and "Noto Sans Thai" in ass and "PlayResY: 1080" in ass, "ไฟล์ .ass ใช้ฟอนต์ Noto Sans Thai และขนาดตามวิดีโอ")
    m_sub = copy.deepcopy(m)
    m_sub["settings"]["subtitle_enabled"] = True
    with open(mv / "manifest.json", "w", encoding="utf-8") as fh:
        json.dump(m_sub, fh, ensure_ascii=False, indent=2)
    res_s = w.job_assemble({"project_id": MV_ID}, "test-assemble-sub1")
    m_after = load(mv / "manifest.json")
    ok(res_s["subtitles"] == len(ev) and (mv / "06_Final" / "subtitles.ass").is_file() and m_after["final"]["subtitles_path"] == "06_Final/subtitles.ass"
       and m_after["final_qc"]["subtitles"] is True, f"subtitle_enabled: ฝังซับ {res_s['subtitles']} บรรทัดในการเข้ารหัสรอบเดียว")
    ok(abs(w.ff.video_probe(final)["frames"] - 2919) <= 1, "ไฟล์ที่มีซับยังมีจำนวนเฟรมเท่าเดิม")
    m = m_after
    # ช็อตไม่พร้อม
    m2 = copy.deepcopy(m)
    m2["shots"][5]["status"] = "review"
    with open(mv / "manifest.json", "w", encoding="utf-8") as fh:
        json.dump(m2, fh, ensure_ascii=False, indent=2)
    try:
        w.job_assemble({"project_id": MV_ID}, "test-assemble-0002")
        ok(False, "ต้องล้ม")
    except nw.JobError as e:
        ok(e.code == "BAD_STATE" and "S06" in e.message, "ต่อคลิปไม่ได้ถ้ามีช็อตยังไม่ done")
    with open(mv / "manifest.json", "w", encoding="utf-8") as fh:
        json.dump(m, fh, ensure_ascii=False, indent=2)
    # cleanup
    res = w.job_cleanup({"project_id": MV_ID}, "test-cleanup-0001")
    ok(res["deleted_files"] == 38 and not list((mv / "04_Chunks" / "audio_6s").iterdir())
       and len(list((mv / "06_Final" / "upscaled_6s").iterdir())) == 20, f"cleanup ลบ 04_Chunks ({res['deleted_files']} ไฟล์) แต่เก็บ 06_Final/upscaled_6s")
    m = load(mv / "manifest.json")
    ok(m["cleanup"]["deleted_bytes"] == res["deleted_bytes"] > 0, "บันทึก cleanup ใน manifest")

    # ---------------------------------------------------------------- 6. ละคร: voice master + หั่นตาม storyboard
    dr = root / "Projects" / DR_ID
    sbd = load(dr / "02_Storyboard" / "storyboard.json")
    (dr / "01_Input" / "voice").mkdir(parents=True)
    lines = []
    for s in sbd["shots"]:
        if s.get("dialogue"):
            secs = s["dialogue"]["est_seconds"]
            p = dr / "01_Input" / "voice" / f"{s['shot_id']}.wav"
            tt = np.arange(int(secs * 48000)) / 48000
            sf.write(str(p), (0.3 * np.sin(2 * math.pi * 220 * tt) * 32767).astype(np.int16), 48000)
            lines.append({"shot_id": s["shot_id"], "path": f"01_Input/voice/{s['shot_id']}.wav"})
    ok(len(lines) >= 3, f"ละครมีบทพูด {len(lines)} บรรทัด")
    long_p = dr / "01_Input" / "voice" / "LONG.wav"
    sf.write(str(long_p), np.zeros(int(6.5 * 48000), dtype=np.int16), 48000)
    try:
        w.job_build_voice_master({"project_id": DR_ID, "lines": lines + [{"shot_id": "S01", "path": "01_Input/voice/LONG.wav"}]}, "vm-0001")
        ok(False, "ต้องล้ม")
    except nw.JobError as e:
        ok(e.code == "VALIDATION" and "S01" in e.message, "บทพูดยาวเกินช่องช็อตถูกปฏิเสธพร้อมบอกช็อต")
    res = w.job_build_voice_master({"project_id": DR_ID, "lines": lines}, "vm-0002")
    vm, _ = sf.read(str(dr / "01_Input" / "voice_master.wav"), dtype="int16", always_2d=True)
    total_dr = sbd["shots"][-1]["start_frame"] + sbd["shots"][-1]["trim_frames"]
    ok(vm.shape[0] == total_dr * 2000, f"voice_master ยาวเท่า storyboard ({total_dr} เฟรม)")
    first = next(s for s in sbd["shots"] if s.get("dialogue"))
    a0 = first["start_frame"] * 2000
    ok(np.abs(vm[a0 + 7000:a0 + 9000]).max() > 1000 and np.abs(vm[a0 - 3000:a0]).max() == 0, "เสียงพากย์เริ่มในช่องของช็อตตัวเอง")
    res = w.job_slice_audio({"project_id": DR_ID, "source_path": "01_Input/voice_master.wav", "analysis": None,
                             "kind": "voiceover_tts", "grid": "storyboard"}, "dr-slice-0001")
    am = load(dr / "02_Storyboard" / "audio_map.json")
    rep = va.validate_document(am, "audio_map")
    ok(not rep.errors, f"audio_map ละครผ่าน validator {rep.errors[:3]}")
    ok([c["trim_frames"] for c in am["chunks"]] == [s["trim_frames"] for s in sbd["shots"]], "ละครหั่นตามกริดเฟรมของ storyboard")
    lab = {c["shot_id"]: c["suggested_label"] for c in am["chunks"]}
    ok(all(lab[s["shot_id"]] == ("DIALOGUE" if s.get("dialogue") else "B-ROLL") for s in sbd["shots"]), "ป้าย DIALOGUE ตรงช็อตที่มีบทพูด")

    # ---------------------------------------------------------------- 7. Broker ล่ม → outbox
    cfg2 = make_cfg(root, work)
    cfg2.broker_url, cfg2.broker_token = "http://127.0.0.1:9/exec", "x" * 30
    b = nw.Broker(cfg2, nw.DriveIO(cfg2))
    real_sleep = nw.time.sleep
    nw.time.sleep = lambda s: None
    try:
        out = b.patch(MV_ID, [{"path": "final.status", "value": "delivered"}], "nuc:test:outbox")
    finally:
        nw.time.sleep = real_sleep
    ev = list((root / "_System" / "events").glob("*_nuc_nuc_test_outbox.json"))
    ok(out.get("outbox") and len(ev) == 1 and load(ev[0])["actor"] == "nuc_worker", "Broker ล่ม: เขียนเหตุการณ์ลง _System/events/")
    m = b.get_manifest(MV_ID)
    ok(m["project_id"] == MV_ID, "Broker ล่ม: อ่าน manifest จาก Drive แทนได้")

    # ---------------------------------------------------------------- 8. ความปลอดภัยของ path / config
    for bad in ("../x", "/etc/passwd", "C:/x", "a/../../b"):
        try:
            w.drive.abs(MV_ID, bad)
            ok(False, bad)
        except nw.JobError:
            pass
    ok(True, "DriveIO ปฏิเสธ path ออกนอกโปรเจกต์")
    try:
        nw.Config(rmb_root=root, work_dir=work, shared_secret="short", image_secret="i" * 40).validate()
        ok(False, "secret สั้นต้องล้ม")
    except SystemExit:
        ok(True, "secret สั้นกว่า 32 ตัวถูกปฏิเสธ")

    # ---------------------------------------------------------------- 9. config.yaml + Feature Flags
    import nuc_worker_patch as npatch2  # noqa: F401
    import hooks as hk
    keep_env = {k: os.environ.get(k) for k in ("NUC_CONFIG", "RMB_ROOT", "NUC_SHARED_SECRET", "IMAGE_PROXY_SECRET", "NUC_WORK_DIR",
                                               "FINAL_CRF", "ENABLE_ASR_QC", "NUC_PORT")}
    real_dotenv = nw.load_dotenv
    nw.load_dotenv = None
    try:
        os.environ.update({"NUC_CONFIG": str(nw.HERE / "config.yaml"), "RMB_ROOT": str(root), "NUC_WORK_DIR": str(work),
                           "NUC_SHARED_SECRET": "s" * 40, "IMAGE_PROXY_SECRET": "i" * 40})
        for k in ("FINAL_CRF", "ENABLE_ASR_QC", "NUC_PORT"):
            os.environ.pop(k, None)
        c1 = nw.Config.from_env()
        ok(c1.features == {"enable_auto_silence_trim": False, "enable_asr_qc": False, "enable_audio_spike_check": False}
           and c1.post_render_hooks == ["audio_spike_check", "asr_qc"] and c1.final_crf == 17 and c1.port == 8790
           and c1.hooks["asr_qc"]["model"] == "small" and c1.config_path.endswith("config.yaml"),
           "nuc/config.yaml: ค่าตั้งค่าจุดเดียว Feature Flag ทั้ง 3 ตัวปิดเป็นค่าเริ่มต้น")
        ycfg = Path(tmp) / "custom.yaml"
        ycfg.write_text("final:\n  crf: 19\nserver:\n  port: 8800\n  shared_secret: \"leaked-secret-should-be-ignored-000000\"\n"
                        "features:\n  enable_audio_spike_check: true\npost_render_hooks: [audio_spike_check]\n", encoding="utf-8")
        os.environ.update({"NUC_CONFIG": str(ycfg), "FINAL_CRF": "21", "ENABLE_ASR_QC": "true"})
        c2 = nw.Config.from_env()
        ok(c2.final_crf == 21 and c2.port == 8800 and c2.shared_secret == "s" * 40 and c2.feature("enable_audio_spike_check")
           and c2.feature("enable_asr_qc") and not c2.feature("enable_auto_silence_trim"),
           "ลำดับ: env > config.yaml > ค่าเริ่มต้น · ความลับใน yaml ไม่ถูกอ่าน · เปิด flag ได้ทั้ง yaml และ env")
    finally:
        nw.load_dotenv = real_dotenv
        for k, v in keep_env.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v

    # ---------------------------------------------------------------- 10. speech_driven: ตัดหัว/ท้ายเสียงพากย์
    sr = nw.SAMPLE_RATE
    tone = (0.3 * np.sin(2 * math.pi * 220 * np.arange(sr) / sr) * 32767)
    padded = np.concatenate([np.zeros(int(0.5 * sr)), tone, np.zeros(int(0.8 * sr))])
    st2 = np.stack([padded, padded], axis=1).astype(np.float32)
    d1, i1 = nw.trim_voice(st2, 0.2, 0.3, False)
    ok(d1.shape[0] == st2.shape[0] - int(0.5 * sr) and i1 == {"head_s": 0.2, "tail_s": 0.3, "auto": False}, "trim_head_s / trim_tail_s ตัดตามวินาทีที่ระบุ")
    d2, i2 = nw.trim_voice(st2, None, None, True, -45, 40)
    ok(abs(i2["head_s"] - 0.46) < 0.02 and abs(i2["tail_s"] - 0.76) < 0.02, f"auto_trim_silence ตัดความเงียบหัว/ท้าย (เหลือเผื่อ 40ms) {i2}")
    d3, i3 = nw.trim_voice(st2, 5, 5, False)
    ok(d3.shape[0] == st2.shape[0] and i3["head_s"] == 0, "ค่า trim ที่ตัดจนไม่เหลือเสียง = ไม่ตัด (กันข้อมูลผิด)")
    first = next(s for s in sbd["shots"] if s.get("dialogue"))
    vp = dr / "01_Input" / "voice" / f"{first['shot_id']}.wav"
    sf.write(str(vp), (np.concatenate([np.zeros(int(0.6 * sr)), tone[: int(1.2 * sr)], np.zeros(int(0.5 * sr))])).astype(np.int16), sr)
    lines2 = [dict(x) for x in lines]
    w.cfg.features["enable_auto_silence_trim"] = False
    r_off = w.job_build_voice_master({"project_id": DR_ID, "lines": lines2, "auto_trim_silence": True}, "vm-trim-off1")
    vm_off, _ = sf.read(str(dr / "01_Input" / "voice_master.wav"), dtype="int16", always_2d=True)
    w.cfg.features["enable_auto_silence_trim"] = True
    r_on = w.job_build_voice_master({"project_id": DR_ID, "lines": lines2, "auto_trim_silence": True}, "vm-trim-on01")
    vm_on, _ = sf.read(str(dr / "01_Input" / "voice_master.wav"), dtype="int16", always_2d=True)
    w.cfg.features["enable_auto_silence_trim"] = False
    a0 = first["start_frame"] * 2000
    onset = lambda v: int(np.argmax(np.abs(v[a0:a0 + sr * 2, 0]) > 1000)) / sr  # noqa: E731
    ok(r_off["auto_trim_silence"] is False and abs(onset(vm_off) - 0.57) < 0.03,
       f"flag enable_auto_silence_trim ปิด: ไม่ตัดอัตโนมัติ ตัดเฉพาะ trim_head_s 0.15 ใน storyboard (เริ่มพูด {onset(vm_off):.2f}s)")
    ok(r_on["auto_trim_silence"] is True and first["shot_id"] in r_on["trimmed"] and abs(onset(vm_on) - 0.16) < 0.03,
       f"flag เปิด + auto_trim_silence: เสียงพูดเริ่มหลัง lead-in 0.12s (เริ่มพูด {onset(vm_on):.2f}s)")
    lines3 = [dict(x, trim_head_s=0.5) if x["shot_id"] == first["shot_id"] else dict(x) for x in lines]
    w.job_build_voice_master({"project_id": DR_ID, "lines": lines3}, "vm-trim-head1")
    vm_h, _ = sf.read(str(dr / "01_Input" / "voice_master.wav"), dtype="int16", always_2d=True)
    ok(abs(onset(vm_h) - 0.22) < 0.03, f"trim_head_s 0.5 ของช็อตตัดหัวตามที่ระบุ (เริ่มพูด {onset(vm_h):.2f}s)")

    # ---------------------------------------------------------------- 11. post_render_hooks
    spike_wav = Path(tmp) / "spike.wav"
    base = 0.05 * np.sin(2 * math.pi * 300 * np.arange(4 * sr) / sr)
    base[2 * sr:2 * sr + 1440] = 0.95 * np.sign(np.sin(2 * math.pi * 50 * np.arange(1440) / sr))
    sf.write(str(spike_wav), (base * 32767).astype(np.int16), sr)
    spike_mp4 = Path(tmp) / "spike.mp4"
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=c=gray:size=320x180:rate=24",
                    "-i", str(spike_wav), "-t", "4", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac",
                    "-b:a", "192k", str(spike_mp4)], check=True)
    mm = load(mv / "manifest.json")
    hctx = hk.HookContext(scope="final", project_id=MV_ID, video_path=spike_mp4, manifest=mm, settings={"jump_db": 18, "min_level_db": -12},
                          shot_starts=[("S01", 0.0), ("S02", 1.5), ("S03", 3.0)])
    off = hk.run_post_render_hooks(hctx, ["audio_spike_check", "asr_qc"], {})
    ok([r.status for r in off] == ["skipped", "skipped"], "Feature Flag ปิด (ค่าเริ่มต้น): hook ถูกข้าม ไม่รันงานหนัก")
    on = hk.run_post_render_hooks(hctx, ["audio_spike_check"], {"enable_audio_spike_check": True})[0]
    ok(on.status == "warn" and on.issues and on.issues[0]["code"] == "AUDIO_SPIKE" and on.issues[0]["shot_id"] == "S02"
       and "2.0" in on.issues[0]["message_th"], f"RMS Audio Spike Check เจอเสียงกระชากที่ 2.0s ช็อต S02 {on.issues[:1]}")
    clean = hk.run_post_render_hooks(hk.HookContext(scope="take", project_id=MV_ID, video_path=mv / "06_Final" / "FINAL_RainyBangkok.mp4"
                                                    if (mv / "06_Final" / "FINAL_RainyBangkok.mp4").is_file() else spike_mp4,
                                                    manifest=mm, shot_id="S01"),
                                     ["audio_spike_check"], {"enable_audio_spike_check": True})[0]
    ok(clean.status in ("passed", "warn") and clean.duration_s is not None, "hook รันกับไฟล์ตัวเต็มจริงได้และบันทึกเวลา")
    asr_ctx = hk.HookContext(scope="final", project_id=MV_ID, video_path=spike_mp4, manifest=mm,
                             settings={"min_similarity": 0.6, "_segments": [{"start": 0.1, "end": 1.4, "text": "ฝนตกที่บางกอก"},
                                                                             {"start": 1.6, "end": 2.9, "text": "something else"}]},
                             expected_lines=[{"shot_id": "S01", "start_s": 0.0, "end_s": 1.5, "text": "ฝนตกที่บางกอก"},
                                             {"shot_id": "S02", "start_s": 1.5, "end_s": 3.0, "text": "คิดถึงเธอทุกคืน"}])
    ar = hk.run_post_render_hooks(asr_ctx, ["asr_qc"], {"enable_asr_qc": True})[0]
    ok(ar.status == "warn" and [i["shot_id"] for i in ar.issues] == ["S02"] and ar.metrics["scores"]["S01"] == 1.0,
       "ASR QC (ช่องเสียบ faster-whisper) เทียบคำที่ได้ยินกับบทรายช็อต แจ้ง ASR_MISMATCH เฉพาะช็อตที่ไม่ตรง")
    no_lib = hk.run_post_render_hooks(hk.HookContext(scope="final", project_id=MV_ID, video_path=spike_mp4, manifest=mm,
                                                     expected_lines=asr_ctx.expected_lines), ["asr_qc"], {"enable_asr_qc": True})[0]
    ok(no_lib.status in ("skipped", "passed", "warn"), f"ไม่มี faster-whisper = skipped ไม่ล้ม ({no_lib.status}: {no_lib.message_th})")
    (nw.HERE / "hooks" / "_test_plugin.py").write_text("FLAG = None\n\ndef boom(ctx):\n    raise RuntimeError('x')\n\n"
                                                       "def fine(ctx):\n    return {'status': 'passed', 'metrics': {'ok': 1}}\n", encoding="utf-8")
    try:
        pr = hk.run_post_render_hooks(hctx, ["_test_plugin:fine", "_test_plugin:boom", "nope"], {})
    finally:
        (nw.HERE / "hooks" / "_test_plugin.py").unlink()
    ok([r.status for r in pr] == ["passed", "error", "error"] and pr[1].issues[0]["code"] == "HOOK_ERROR",
       "ปลั๊กอินเพิ่มเอง (โมดูล:ฟังก์ชัน) ใช้ได้ · hook ล้ม/ไม่รู้จัก = error ระดับ warn ไม่ทำให้งานหลักล้ม")
    qc0 = {"status": "passed", "checked_at": nw.now_iso(), "video_s": 4.0, "audio_s": 4.0, "delta_s": 0.0, "black_segments": [],
           "mean_volume_db": -20.0, "max_volume_db": -3.0, "issues": []}
    merged = hk.merge_into_qc(qc0, [on, ar] + pr)
    mm["final_qc"] = merged
    qc_errs = [e for e in va.validate_document(mm, "manifest").errors if "final_qc" in e]
    ok(merged["status"] == "warn" and len(merged["hooks"]) == 5 and not qc_errs,
       f"รวมผล hook เข้า final_qc (status warn) ผ่าน schema {qc_errs[:2]}")
    ok(hk.take_verdict(off)[0] == "pending" and hk.take_verdict([on])[0] == "pass"
       and hk.take_verdict([hk.HookResult("x", "failed", [{"code": "X", "severity": "fail", "message_th": "bad"}])])[0] == "fail",
       "สรุปผลเทค: ทุก hook ข้าม = pending, มีแต่ warn = pass, มี fail = fail")

    # ---------------------------------------------------------------- 12. takes[] + NATIVE_DIALOGUE ตอนต่อไฟล์ตัวเต็ม
    m = load(mv / "manifest.json")
    m["final_qc"] = None
    m["settings"]["upscale"]["recipe"] = "none"
    for s in m["shots"]:
        s["status"] = "done"
        n = s["index"]
        s["takes"] = [{"take_id": f"{s['shot_id']}_a{k}", "attempt": k, "file_path": f"04_Chunks/drafts_480p/{s['shot_id']}_a{k}_864x480.mp4",
                       "seed": 100 + k, "qc_status": "pending", "created_at": nw.now_iso()} for k in (1, 2)]
        s["selected_take_id"] = f"{s['shot_id']}_a1"
        s["draft"]["attempt"] = 2
        s["draft"]["path"] = f"04_Chunks/drafts_480p/{s['shot_id']}_a1_864x480.mp4"
        s["draft"]["probe"] = None
        r, g, b = shot_color(n)
        for k in (1, 2):
            p = mv / f"04_Chunks/drafts_480p/{s['shot_id']}_a{k}_864x480.mp4"
            if s["shot_id"] == "S05" and k == 1:
                make_video(p, s["timing"]["render_frames"], with_audio=False, color=f"color=c=0x{r:02x}{g:02x}{b:02x}:size=864x480:rate=24")
            elif s["shot_id"] == "S03" and k == 1:
                p.parent.mkdir(parents=True, exist_ok=True)
                subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i",
                                f"color=c=0x{r:02x}{g:02x}{b:02x}:size=864x480:rate=24", "-f", "lavfi", "-t",
                                f"{s['timing']['render_frames'] / 24:.3f}", "-i", "sine=frequency=3000:sample_rate=48000",
                                "-frames:v", str(s["timing"]["render_frames"]), "-c:v", "libx264", "-preset", "ultrafast",
                                "-pix_fmt", "yuv420p", "-c:a", "aac", str(p)], check=True)
            else:
                make_video(p, s["timing"]["render_frames"], with_audio=True,
                           color="color=c=black:size=864x480:rate=24" if k == 2 else f"color=c=0x{r:02x}{g:02x}{b:02x}:size=864x480:rate=24")
    m["shots"][2]["shot_type"] = "NATIVE_DIALOGUE"
    m["shots"][2]["label"] = "DIALOGUE"
    with open(mv / "manifest.json", "w", encoding="utf-8") as fh:
        json.dump(m, fh, ensure_ascii=False, indent=2)
    w.cfg.post_render_hooks = ["audio_spike_check"]
    w.cfg.features["enable_audio_spike_check"] = True
    res = w.job_assemble({"project_id": MV_ID}, "test-assemble-takes1")
    w.cfg.features["enable_audio_spike_check"] = False
    fq = load(mv / "manifest.json")["final_qc"]
    ok(res["path"] and fq["hooks"][0]["name"] == "audio_spike_check" and fq["hooks"][0]["status"] in ("passed", "warn"),
       "ต่อไฟล์ได้แม้ช็อต S05 ไม่มีเสียง (ใส่ความเงียบแทน) และ final_qc มีผล post_render_hooks")
    s3 = m["shots"][2]
    snap = Path(tmp) / "mid.png"
    mid3 = (s3["timing"]["start_frame"] + s3["timing"]["trim_frames"] // 2) / 24
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-ss", f"{mid3:.3f}", "-i", str(final), "-frames:v", "1", str(snap)], check=True)
    px = Image.open(snap).convert("RGB").getpixel((100, 100))
    ok(all(abs(px[i] - shot_color(3)[i]) < 30 for i in range(3)), f"ใช้ไฟล์ของเทคที่เลือก (S03_a1 สี {px}) ไม่ใช่เทคล่าสุด (a2 สีดำ)")
    raw = subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-i", str(final), "-vn", "-ac", "1", "-ar", "48000", "-f", "s16le", "-"],
                         capture_output=True, check=True).stdout
    au = np.frombuffer(raw, dtype=np.int16).astype(np.float32)

    def band(t0, t1, f=3000):
        x = au[int(t0 * sr):int(t1 * sr)]
        spec = np.abs(np.fft.rfft(x * np.hanning(len(x))))
        fr = np.fft.rfftfreq(len(x), 1 / sr)
        near_ = spec[((fr > f - 600) & (fr < f - 200)) | ((fr > f + 200) & (fr < f + 600))].mean()
        return spec[(fr > f - 30) & (fr < f + 30)].max() / (near_ + 1e-9)
    s4 = m["shots"][3]
    b3 = band(s3["timing"]["start_frame"] / 24 + 0.5, s3["timing"]["start_frame"] / 24 + 2.5)
    b4 = band(s4["timing"]["start_frame"] / 24 + 0.5, s4["timing"]["start_frame"] / 24 + 2.5)
    ok(b3 > 10 and b3 > 5 * b4, f"NATIVE_DIALOGUE: เสียงที่ H3 เจนของช็อตนั้นถูกผสมทับเพลงมาสเตอร์ตรงช่วงช็อต ({b3:.1f} vs {b4:.2f})")

    # take_qc: post_render_hooks กับเทคที่เลือก ส่งผลเข้า takes[] ผ่าน Broker
    m = load(mv / "manifest.json")
    for s in m["shots"]:
        s["status"] = "review"
    with open(mv / "manifest.json", "w", encoding="utf-8") as fh:
        json.dump(m, fh, ensure_ascii=False, indent=2)
    w.cfg.features["enable_audio_spike_check"] = True
    n_calls = len(w.broker.calls)
    tq = w.job_take_qc({"project_id": MV_ID, "shot_ids": ["S01", "S02"]}, "test-takeqc-0001")
    w.cfg.features["enable_audio_spike_check"] = False
    sent = [c for c in w.broker.calls[n_calls:] if c[0] == "take_qc"]
    ok(tq["checked"] == 2 and len(sent) == 2 and sent[0][1]["take_id"] == "S01_a1" and sent[0][1]["qc_status"] in ("pass", "fail"),
       "งาน take_qc รัน hook กับเทคที่เลือกแล้วส่ง take_qc ให้ Broker")
    tq2 = w.job_take_qc({"project_id": MV_ID, "shot_ids": ["S01"]}, "test-takeqc-0002")
    ok(tq2["takes"][0]["qc_status"] == "pending" and not [c for c in w.broker.calls[n_calls + len(sent):] if c[0] == "take_qc"],
       "hook ปิดหมด: take_qc ไม่เปลี่ยนสถานะเทค (pending)")


if __name__ == "__main__":
    main()
