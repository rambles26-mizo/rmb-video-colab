"""ทดสอบ AutoFlow Background Worker (studio/autoflow_worker.py) แบบครบวงจร ไม่ต้องมี GPU / Broker จริง

    python tests/test_autoflow_worker.py

- BrokerClient: ลงชื่อ HMAC (BROKER_SECRET), 302 → GET echo, retry BUSY, Broker ล่ม → ไฟล์เหตุการณ์ชื่อไม่ซ้ำใน _System/events/
- render_drafts: H3 Ref2VA ยาว render_frames, prompt = look_bible + ฉาก/prompt_override + camera_movement,
  VOCAL (<Audio 1> + เนื้อร้องในเครื่องหมายคำพูด, fully_copy / reference) / B-ROLL (ไม่มีเสียงอ้างอิง),
  ล้าง VRAM ทุกช็อต, เขียน Drive แบบ .part, ข้ามช็อตที่ content_hash ตรง, Frame Bridging (Laplacian, continuous ≤ 4)
- upscale: Smart (VOCAL → SeedVR2, B-ROLL → FlashVSR 1.1), SeedVR2 → FlashVSR, CRF 12, ตั้งชื่อ _864x480_UP-1080p_<tool>.mp4
- heartbeat ต่อ lease / lease หลุด, งาน Manual ได้ก่อน, Auto-Unassign, /api/autoflow
"""
from __future__ import annotations

import asyncio
import copy
import glob
import hashlib
import hmac
import http.server
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import types

import numpy as np
from aiohttp import ClientSession, web

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "studio"))
sys.path.insert(0, os.path.join(ROOT, "tests"))
os.environ.pop("GEMINI_API_KEY", None)
os.environ.pop("RMB_WEBHOOK_URL", None)
for k in ("RMB_BROKER_URL", "RMB_BROKER_TOKEN", "RMB_BROKER_SECRET", "RMB_AUTOFLOW"):
    os.environ.pop(k, None)

import autoflow_prompt as ap  # noqa: E402
import server  # noqa: E402
from autoflow_broker import BrokerClient, BrokerError, copy_atomic, ikey  # noqa: E402
from autoflow_worker import AutoflowWorker, order_note  # noqa: E402
from test_server import PNG, FakeComfy, free_port  # noqa: E402

CHECKS = 0


def ok(cond, msg):
    global CHECKS
    if not cond:
        raise AssertionError(msg)
    CHECKS += 1
    print("✓", msg)


def ffmpeg(*a):
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", *a], check=True)


# ====================================================================== BrokerClient กับ Web App จำลอง
class EchoBroker(http.server.BaseHTTPRequestHandler):
    """จำลอง Apps Script Web App: POST ตอบ 302 ไป GET echo (แบบ script.googleusercontent.com)"""
    store: dict = {}
    seen: list = []
    busy_left = 0
    secret = "s3cret-for-test"

    def log_message(self, *a):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        EchoBroker.seen.append(body)
        exp = hmac.new(self.secret.encode(), f"{body.get('ts')}.{body['action']}.{body.get('key') or ''}".encode(),
                       hashlib.sha256).hexdigest()
        if body.get("sig") != exp or abs(time.time() - body.get("ts", 0)) > 300:
            out = {"ok": False, "code": "UNAUTHORIZED", "error": "bad signature"}
        elif EchoBroker.busy_left > 0:
            EchoBroker.busy_left -= 1
            out = {"ok": False, "code": "BUSY", "error": "lock"}
        else:
            out = {"ok": True, "data": {"echo": body["action"], "args": body["args"]}}
        eid = str(len(EchoBroker.store))
        EchoBroker.store[eid] = out
        self.send_response(302)
        self.send_header("Location", f"/echo?id={eid}")
        self.end_headers()

    def do_GET(self):
        eid = self.path.split("id=")[-1]
        data = json.dumps(EchoBroker.store[eid]).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(data)


def test_broker_client(tmp):
    print("— BrokerClient")
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), EchoBroker)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{httpd.server_address[1]}/exec"
    events = os.path.join(tmp, "RMB_AutoFlow", "_System", "events")
    try:
        bc = BrokerClient(url, "TOKEN_COLAB_VIDEO", secret=EchoBroker.secret, events_dir=events, backoff=0.01)
        r = bc.call("claim", {"worker_id": "w1"})
        ok(r["ok"] and r["data"]["echo"] == "claim", "POST → 302 → GET echo ได้ผลจาก Broker")
        b = EchoBroker.seen[-1]
        ok(b["token"] == "TOKEN_COLAB_VIDEO" and isinstance(b["ts"], int) and len(b["sig"]) == 64,
           "ทุกคำขอแนบ token + ts + sig (HMAC-SHA256 ของ BROKER_SECRET)")
        bc.call("transition", {"shot_id": "S01"})
        ok(re.match(r"^[A-Za-z0-9][A-Za-z0-9:._-]{7,127}$", EchoBroker.seen[-1]["key"] or ""),
           "คำขอที่เปลี่ยนข้อมูลมี idempotency_key เสมอ (สร้างให้ถ้าไม่ส่งมา)")
        bad = BrokerClient(url, "TOKEN_COLAB_VIDEO", secret="wrong", events_dir=events, backoff=0.01)
        try:
            bad.call("claim", {})
            ok(False, "secret ผิดต้องถูกปฏิเสธ")
        except BrokerError as e:
            ok(e.code == "UNAUTHORIZED", "BROKER_SECRET ผิด → UNAUTHORIZED ไม่ retry")
        EchoBroker.busy_left = 2
        n0 = len(EchoBroker.seen)
        r = bc.call("heartbeat", {"worker_id": "w1"})
        ok(r["ok"] and len(EchoBroker.seen) - n0 == 3, "Broker BUSY → retry แบบ backoff แล้วสำเร็จ")
        long_key = ikey("J20261215-0007", "S04", "claim", 3, "x" * 200)
        ok(8 <= len(long_key) <= 128 and re.match(r"^[A-Za-z0-9][A-Za-z0-9:._-]+$", long_key), "ikey ยาวเกินถูกย่อให้ถูกกติกา")
    finally:
        httpd.shutdown()
    # ---- Broker ล่ม: เขียนไฟล์เหตุการณ์ (ชื่อไม่ซ้ำ, ไม่มี .part ค้าง)
    dead = BrokerClient(f"http://127.0.0.1:{free_port()}/exec", "T", secret="x", events_dir=events, retries=2, backoff=0.01)
    a = dead.call_or_event("transition", {"project_id": "P", "shot_id": "S01"}, "J1:S01:done:1")
    b = dead.call_or_event("transition", {"project_id": "P", "shot_id": "S01"}, "J1:S01:done:1")
    files = sorted(os.listdir(events))
    ok(a["outbox"] != b["outbox"] and len(files) == 2 and not any(f.endswith(".part") for f in files),
       "Broker ล่ม → เขียน _System/events/*.json ชื่อไม่ซ้ำ (เขียน .part แล้วเปลี่ยนชื่อ)")
    ev = json.load(open(a["outbox"]))
    ok(ev == {"actor": "colab_video", "action": "transition", "key": "J1:S01:done:1",
              "args": {"project_id": "P", "shot_id": "S01"}}, "ไฟล์เหตุการณ์ = {actor, action, key, args} ตามที่ Broker นำเข้า")
    try:
        dead.call_or_event("claim", {}, "k-claim-0001")
        ok(False, "claim ต้องไม่ลง outbox")
    except BrokerError as e:
        ok(e.code == "NETWORK", "claim/heartbeat ไม่ลง outbox (ล้มให้ worker ลองรอบหน้า)")
    src = os.path.join(tmp, "big.bin")
    open(src, "wb").write(os.urandom(3 * 1024 * 1024))
    dst = os.path.join(tmp, "drive", "06_Final", "big.bin")
    copy_atomic(src, dst)
    ok(open(dst, "rb").read() == open(src, "rb").read() and not os.path.exists(dst + ".part"),
       "copy_atomic: ไฟล์สื่อใหญ่เขียน .part ก่อนแล้วเปลี่ยนชื่อ")


# ====================================================================== Laplacian / bridge plan
def test_bridge_helpers(tmp):
    print("— Frame Bridging")
    w, h = 64, 48
    rng = np.random.default_rng(1)
    raw = bytearray()
    for i in range(20):
        f = np.full((h, w), 128, np.uint8)
        if i == 17:
            f = rng.integers(0, 255, (h, w), dtype=np.uint8)        # เฟรมเดียวที่มีรายละเอียด (คมสุด)
        elif i in (15, 16, 18, 19):
            f[::8, :] = 140                                           # รายละเอียดน้อย
        raw += f.tobytes()
    src = os.path.join(tmp, "frames.gray")
    open(src, "wb").write(raw)
    vid = os.path.join(tmp, "tail.mkv")
    ffmpeg("-f", "rawvideo", "-pix_fmt", "gray", "-s", f"{w}x{h}", "-r", "24", "-i", src, "-c:v", "ffv1", vid)
    info = ap.sharpest_tail_frame(vid, 20, os.path.join(tmp, "best.png"))
    ok(info["frame"] == 17 and len(info["scores"]) == 5 and os.path.exists(info["path"]),
       "เลือกเฟรมที่คมที่สุด (Laplacian variance) จาก 5 เฟรมท้าย")
    info = ap.sharpest_tail_frame(vid, 17, os.path.join(tmp, "best2.png"))
    ok(12 <= info["frame"] <= 16, "นับ 5 เฟรมท้ายจาก trim_frames (ไม่ใช่ท้ายไฟล์ที่ถูกตัดทิ้ง)")
    shots = [{"shot_id": f"S{i:02d}", "transition_in": t} for i, t in
             enumerate(["cut", "continuous", "continuous", "continuous", "continuous", "match_cut", "continuous"], 1)]
    plan = ap.bridge_plan(shots)
    ok(plan == {"S02": "S01", "S03": "S02", "S04": "S03", "S07": "S06"},
       "เชื่อมเฉพาะ continuous, ติดกันไม่เกิน 4 ช็อต, cut/match_cut ไม่เชื่อม")
    p, ids = ap.renumber_refs("<Picture 3> walks. Same frame as the previous shot <Picture 4>.",
                              {"picture_1": None, "picture_3": "loc_x"}, bridge=True)
    ok(p.startswith("<Picture 1> walks") and "<Picture 2>" in p and ids == ["loc_x", "__bridge__"],
       "เฟรมเชื่อมต่อเข้า ref_images เมื่อ prompt อ้างถึง (เรียงช่อง <Picture n> ใหม่ให้ต่อกัน)")


def test_order_note():
    """Broker v1.4.0 ตอบ claim พร้อม order (เหตุผลลำดับคิว) worker ใส่ใน log · Broker เก่าไม่ส่ง → ไม่มีข้อความเพิ่ม"""
    ok(order_note(None) == "" and order_note({"boost": 0, "upscale_first": False}) == "",
       "order_note: Broker เก่า/ลำดับปกติ ไม่เพิ่มข้อความใน log")
    t = order_note({"upscale_first": True, "boost": 0, "effective_priority": 4})
    ok("upscale มาก่อน" in t and "ดีขึ้น" not in t, "order_note: บอกว่าได้งานเพราะ upscale มาก่อนเมื่อ priority เท่ากัน")
    t = order_note({"upscale_first": False, "boost": 2, "waited_min": 65, "effective_priority": 3})
    ok("65 นาที" in t and "2 ขั้น" in t and "→ 3" in t, "order_note: บอก aging (รอกี่นาที ดีขึ้นกี่ขั้น)")


def test_builder_helpers():
    print("— workflow_builder (Smart / SeedVR2)")
    import workflow_builder as wb
    import yaml
    reg = yaml.safe_load(open(os.path.join(ROOT, "config", "models_registry.yaml"), encoding="utf-8"))
    ups = reg["upscalers"]
    ok(wb.resolve_smart(ups, "smart", "VOCAL") == "seedvr2" and wb.resolve_smart(ups, "smart", "B-ROLL") == "flashvsr"
       and wb.resolve_smart(ups, "smart") == "flashvsr" and wb.resolve_smart(ups, "seedvr2", "B-ROLL") == "seedvr2",
       "Smart เลือกสูตรตามชนิดช็อต (VOCAL/DIALOGUE → SeedVR2, B-ROLL → FlashVSR) สูตรอื่นไม่เปลี่ยน")
    ok([wb.chunk_4n1(x) for x in ("auto", None, 20, 21, 45)] == [None, None, 21, 21, 45], "ขนาดก้อน SeedVR2 ปัดเป็น 4n+1")
    sv = ups["seedvr2"]
    ok(2 <= int(sv["temporal_overlap"]) <= 4 and sv["color_correction_method"] == "lab",
       "models_registry.yaml: temporal_overlap 2–4 + color_correction_method lab (ใช้ได้ทั้ง Manual/AutoFlow)")


# ====================================================================== Broker จำลองในหน่วยความจำ
class FakeBroker:
    enabled = True

    def __init__(self, manifest: dict, drive_manifest: str):
        self.m = manifest
        self.drive_manifest = drive_manifest
        self.jobs: list[dict] = []
        self.calls: list[tuple] = []
        self.keys: dict = {}
        self.hb_reply: dict = {}
        self.outbox_count = 0
        self.queue_jobs: list[dict] = []
        self.cu = 0.0

    def shot(self, sid):
        return next(s for s in self.m["shots"] if s["shot_id"] == sid)

    def save(self):
        with open(self.drive_manifest, "w") as fh:
            json.dump(self.m, fh)

    def call_or_event(self, action, args, key=None):
        return self.call(action, args, key)

    def call(self, action, args=None, key=None):
        args = copy.deepcopy(args or {})
        self.calls.append((action, args, key))
        if key and key in self.keys:
            return self.keys[key]
        out = {"ok": True, "data": self._do(action, args)}
        if key:
            self.keys[key] = out
        return out

    def _do(self, a, x):
        if a == "claim":
            return {"job": self.jobs.pop(0) if self.jobs else None, "resumed": False}
        if a == "heartbeat":
            return dict(self.hb_reply) if x.get("status") == "busy" else {}
        if a == "get_manifest":
            return copy.deepcopy(self.m)
        if a == "get_queue":
            return {"jobs": self.queue_jobs}
        if a == "transition":
            s = self.shot(x["shot_id"])
            if s["status"] != x["from"]:
                raise BrokerError("CONFLICT", f"{x['shot_id']} อยู่ที่ {s['status']} ไม่ใช่ {x['from']}")
            to, patch = x["to"], x.get("patch") or {}
            if to == "rendering_draft":
                s["draft"]["attempt"] += 1
                s["lease"] = {"owner": x["worker_id"]}
            if to == "upscaling":
                s["upscale"]["attempt"] += 1
                s["lease"] = {"owner": x["worker_id"]}
            if to == "review":
                d = patch["draft"]
                assert d["vram_freed"] is True and d["path"] and d["content_hash"], "Broker ไม่รับผลที่ขาด vram_freed/path/hash"
                assert d["seed"] not in s["draft"]["seed_history"], "seed ซ้ำกับ seed_history"
                self.cu += (d["render_s"] + d["load_s"]) / 3600 * x["cu_rate"]
                # takes[] เหมือน Broker: ชื่อไฟล์ต้องเป็น attempt ปัจจุบัน แล้วเพิ่มเป็นเทคใหม่
                n = s["draft"]["attempt"]
                assert f"/{x['shot_id']}_a{n}_" in d["path"], "ชื่อไฟล์ตัวร่างต้องตรง attempt (กันทับเทคเก่า)"
                tid = f"{x['shot_id']}_a{n}"
                s.setdefault("takes", [])
                s["takes"] = [tk for tk in s["takes"] if tk["take_id"] != tid] + [
                    {"take_id": tid, "attempt": n, "file_path": d["path"], "seed": d["seed"], "qc_status": "pending"}]
                s["selected_take_id"] = tid
            if to == "done":
                assert patch["upscale"]["vram_freed"] is True
            if to == "pending_draft":
                self.retry(x["shot_id"], keep_status=True)
            for k, v in patch.items():
                if isinstance(v, dict) and isinstance(s.get(k), dict):
                    s[k].update(v)
                else:
                    s[k] = v
            if to in ("review", "done", "pending_draft", "pending_upscale"):
                s["lease"] = None
            s["status"] = to
            self.save()
            return {"attempt": s["draft"]["attempt"] if "draft" in to or to in ("review", "pending_draft") else s["upscale"]["attempt"]}
        return {}

    def retry(self, sid, keep_status=False):
        """เหมือน Broker: กลับ pending_draft = เก็บ seed เดิมลง seed_history แล้วล้างผลรอบก่อน"""
        d = self.shot(sid)["draft"]
        if d.get("seed") is not None and d["seed"] not in d["seed_history"]:
            d["seed_history"].append(d["seed"])
        d.update(seed=None, content_hash=None, path=None)
        if not keep_status:
            self.shot(sid)["status"] = "pending_draft"

    def actions(self, name):
        return [c for c in self.calls if c[0] == name]


def make_project(drive, look):
    pid = "20261215_TestSong"
    pdir = os.path.join(drive, "Projects", pid)
    for d in ("02_Storyboard", "03_References/Character", "04_Chunks/audio_6s"):
        os.makedirs(os.path.join(pdir, d), exist_ok=True)
    open(os.path.join(pdir, "03_References/Character/char_mali.png"), "wb").write(PNG)
    for sid in ("S02", "S06"):
        ffmpeg("-f", "lavfi", "-i", "sine=frequency=330:duration=1", "-ar", "48000",
               os.path.join(pdir, f"04_Chunks/audio_6s/{sid}_vocal.wav"))
    sb_shots = [
        {"shot_id": "S01", "label": "B-ROLL", "transition_in": "cut", "prompt_en": "Neon street at night, rain falls.",
         "camera_movement": "slow dolly in", "refs": {"picture_1": None, "picture_2": None, "picture_3": None}},
        {"shot_id": "S02", "label": "VOCAL", "transition_in": "continuous", "lyrics": "Rain on the city lights",
         "prompt_en": "<Picture 1> stands under the neon sign, same frame as the previous shot. Sound: <Audio 1>.",
         "camera_movement": "handheld push in", "refs": {"picture_1": "char_mali", "picture_2": None, "picture_3": None}},
        {"shot_id": "S03", "label": "B-ROLL", "transition_in": "continuous", "prompt_en": "Puddles reflect signs.",
         "camera_movement": "tilt down", "refs": {}},
        {"shot_id": "S04", "label": "DIALOGUE", "shot_type": "NATIVE_DIALOGUE", "transition_in": "continuous",
         "prompt_en": "A taxi driver leans out of the window, calling out in sync with <Audio 1>. Sound: rain.",
         "dialogue": {"line": "Wait for me!"}, "camera_movement": "pan left", "refs": {}},
        {"shot_id": "S05", "label": "B-ROLL", "transition_in": "continuous", "prompt_en": "Umbrellas cross.",
         "camera_movement": "static", "refs": {}},
        {"shot_id": "S06", "label": "VOCAL", "transition_in": "cut", "lyrics": "Hold me tonight",
         "prompt_en": "<Picture 1> sings on a rooftop. Sound: <Audio 1>.", "camera_movement": "orbit",
         "refs": {"picture_1": "char_mali"}},
    ]
    sb = {"rev": 2, "look_bible": {"style_lock_en": look}, "shots": sb_shots}
    sb_file = os.path.join(pdir, "02_Storyboard", "storyboard.json")
    json.dump(sb, open(sb_file, "w"))
    sb_sha = hashlib.sha256(open(sb_file, "rb").read()).hexdigest()

    def ms(i, s):
        return {"shot_id": s["shot_id"], "index": i, "label": s["label"], "status": "pending_draft", "lease": None,
                "prompt_override": "Close-up of raindrops on a neon sign." if s["shot_id"] == "S01" else None,
                "timing": {"render_frames": 22, "trim_frames": 20, "audio_path": f"04_Chunks/audio_6s/{s['shot_id']}.wav",
                           "vocal_path": f"04_Chunks/audio_6s/{s['shot_id']}_vocal.wav" if s["label"] == "VOCAL" else None,
                           "audio_sha256": "0" * 64},
                "draft": {"attempt": 0, "seed_history": [], "path": None, "content_hash": None, "seed": None},
                "upscale": {"attempt": 0, "path": None}}
    m = {"project_id": pid, "stage": "drafting", "gates": {"gate3_drafts": {"status": "waiting"}},
         "settings": {"draft": {"preset": "h3_ref2va_singularity_turbo", "width": 864, "height": 480, "seed_base": 7},
                      "upscale": {"recipe": "smart"}},
         "files": {"storyboard": {"approved_rev": 2, "approved_sha256": sb_sha}},
         "references": [{"ref_id": "char_mali", "path": "03_References/Character/char_mali.png", "status": "ready"}],
         "shots": [ms(i, s) for i, s in enumerate(sb_shots)]}
    return pid, m


def job(jid, kind, pid, shots, **params):
    return {"job_id": jid, "kind": kind, "project_id": pid, "targets": {"shot_ids": shots, "ref_ids": []},
            "params": {"storyboard_rev": 2, "preset": "h3_ref2va_singularity_turbo", "new_seed": False, **params}}


class SizedFakeComfy(FakeComfy):
    """ตัวร่าง = 864x480 24fps 24 เฟรม, ผลอัพสเกล = 1920x1080 (ให้ ffprobe ตั้งชื่อไฟล์ได้จริง)"""

    def __init__(self, out_dir, draft_mp4, up_mp4):
        super().__init__(out_dir, draft_mp4)
        self.draft, self.up = draft_mp4, up_mp4
        self.vram_free_gb: float | None = 22.0          # /system_stats แบบ L4 หลังล้างโมเดล (None = ComfyUI ไม่มี endpoint)

    def app(self):
        app = super().app()
        app.router.add_get("/system_stats", self.system_stats)
        return app

    async def system_stats(self, request):
        if self.vram_free_gb is None:
            return web.json_response({"error": "not found"}, status=404)
        gb = 1024 ** 3
        return web.json_response({"devices": [{"name": "cuda:0 NVIDIA L4", "type": "cuda", "vram_total": int(23.6 * gb),
                                               "vram_free": int(self.vram_free_gb * gb)}]})

    async def run(self, pid, prompt):
        up = any("FlashVSR" in n["class_type"] or "SeedVR2" in n["class_type"] for n in prompt.values())
        self.sample = self.up if up else self.draft
        self.order.append(("run", pid))
        for n in prompt.values():                       # ComfyUI จริงสร้างโฟลเดอร์ย่อยของ filename_prefix ให้
            if n["class_type"] == "SaveVideo":
                os.makedirs(os.path.join(self.out, os.path.dirname(n["inputs"]["filename_prefix"])), exist_ok=True)
        await super().run(pid, prompt)

    async def free(self, request):
        self.order.append(("free", None))
        return await super().free(request)


def kinds(p):
    return {n["class_type"] for n in p.values()}


def text_of(p):
    c = next(n for n in p.values() if n.get("_meta", {}).get("title") == "RMB:cond")
    return c["inputs"].get("prompt") or next(n["inputs"]["text"] for n in p.values()
                                             if n.get("_meta", {}).get("title") == "RMB:prompt")


async def test_worker(tmp):
    print("— Worker (Studio + ComfyUI จำลอง)")
    work = os.path.join(tmp, "RMB_Video_Source")
    out = os.path.join(work, "outputs")
    os.makedirs(out)
    for d in ("models", "refmods", "workflows"):
        os.makedirs(os.path.join(work, d), exist_ok=True)
    draft = os.path.join(tmp, "draft.mp4")
    up = os.path.join(tmp, "up.mp4")
    ffmpeg("-f", "lavfi", "-i", "testsrc=size=864x480:rate=24", "-f", "lavfi", "-i", "sine=frequency=440",
           "-frames:v", "24", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", draft)
    ffmpeg("-f", "lavfi", "-i", "testsrc=size=1920x1080:rate=24", "-frames:v", "24", "-c:v", "libx264",
           "-preset", "ultrafast", "-pix_fmt", "yuv420p", up)
    fake = SizedFakeComfy(out, draft, up)
    fake.order = []
    cport, sport = free_port(), free_port()
    crun = web.AppRunner(fake.app())
    await crun.setup()
    await web.TCPSite(crun, "127.0.0.1", cport).start()
    args = types.SimpleNamespace(work_dir=work, repo_dir=ROOT, comfy_url=f"http://127.0.0.1:{cport}",
                                 input_dir=os.path.join(work, "refmods"), output_dir=out,
                                 local_models_dir=os.path.join(tmp, "nomodels"), comfy_log=os.path.join(tmp, "comfy.log"),
                                 host="127.0.0.1", port=sport)
    open(args.comfy_log, "w").write("[INFO] boot\n")
    app = server.make_app(args)
    srun = web.AppRunner(app)
    await srun.setup()
    await web.TCPSite(srun, "127.0.0.1", sport).start()
    base = f"http://127.0.0.1:{sport}"
    ctx = app["ctx"]

    drive = os.path.join(tmp, "RMB_AutoFlow")
    look = "Cinematic neon noir, teal and magenta, 35mm film grain"
    pid, m = make_project(drive, look)
    pdir = os.path.join(drive, "Projects", pid)
    fb = FakeBroker(m, os.path.join(pdir, "manifest.json"))
    fb.save()

    async def fast_sleep(s):
        await asyncio.sleep(min(s, 0.05))

    unassigned = []
    try:
        async with ClientSession() as s:
            await asyncio.sleep(1.2)
            async with s.get(f"{base}/api/autoflow") as r:
                st = await r.json()
            ok(r.status == 200 and st["enabled"] is False and st["configured"] is False,
               "Studio เริ่มโดย AutoFlow ปิดอยู่ (ไม่มี RMB_BROKER_*) โหมด Manual ทำงานตามเดิม")
            await ctx.af_worker.stop()
            w = AutoflowWorker(ctx, broker=fb, root=drive, sleep=fast_sleep, unassign=lambda: unassigned.append(1) or "test",
                               env={"RMB_AUTOFLOW_WORKER_ID": "colab-video-test", "RMB_AUTOFLOW_HEARTBEAT_S": "0.05",
                                    "RMB_AUTOFLOW_POLL_S": "0.01", "RMB_AUTOFLOW_IDLE_MIN": "10"})
            ctx.af_worker = w
            w.enabled = True
            async with s.post(f"{base}/api/autoflow", json={"audio_mode": "fully_copy", "auto_unassign": True}) as r:
                st = await r.json()
            ok(st["configured"] and st["audio_mode"] == "fully_copy" and st["auto_unassign"] is True,
               "POST /api/autoflow ตั้งค่าโหมดเสียง / Auto-Unassign จากหน้าเว็บได้")

            # ---------------- render_drafts 6 ช็อต
            fb.jobs.append(job("J1", "render_drafts", pid, ["S01", "S02", "S03", "S04", "S05", "S06"]))
            n0 = len(fake.prompts)
            res = await w.tick()
            prompts = list(fake.prompts.values())[n0:]
            ok(res == "job" and len(prompts) == 6, "claim งาน render_drafts แล้วเรนเดอร์ครบ 6 ช็อต")
            ok(all(fb.shot(f"S0{i}")["status"] == "review" for i in range(1, 7)), "ทุกช็อต transition ไป review (Gate 3)")
            ok(all(p[next(k for k, n in p.items() if n.get("_meta", {}).get("title") == "RMB:cond")]["inputs"]["length"] == 22
                   for p in prompts), "H3 length = render_frames (22 = กริด 17k+5 ที่ 24fps)")
            runs = [i for i, e in enumerate(fake.order) if e[0] == "run"]
            ok(all(i + 1 < len(fake.order) and fake.order[i + 1][0] == "free" for i in runs),
               "บังคับล้าง VRAM (/free) ทันทีหลังจบทุก 1 ช็อต")
            d1 = fb.shot("S01")["draft"]
            ok(re.fullmatch(r"04_Chunks/drafts_480p/S01_a1_864x480\.mp4", d1["path"] or "")
               and os.path.exists(os.path.join(pdir, d1["path"])), "ตัวร่างเขียนลง Drive 04_Chunks/drafts_480p/S01_a1_864x480.mp4")
            ok(d1["probe"]["width"] == 864 and d1["probe"]["height"] == 480 and d1["vram_freed"] is True
               and len(d1["content_hash"]) == 64 and isinstance(d1["render_s"], float) and isinstance(d1["load_s"], float),
               "patch มี probe, content_hash, render_s, model_load_s (load_s), vram_freed")
            ok(fb.cu > 0 and all("cu_rate" in c[1] for c in fb.actions("transition") if c[1]["to"] == "review"),
               "ส่ง cu_rate ให้ Broker คิดยอด CU ลง manifest.json")
            ok(not glob.glob(os.path.join(drive, "**", "*.part"), recursive=True), "ไม่มีไฟล์ .part ค้างบน Drive")

            p1, p2, p3, p4, p5, p6 = prompts[0], prompts[1], prompts[2], prompts[3], prompts[4], prompts[5]
            t4 = text_of(p4)
            ok('"Wait for me!"' in t4 and "<Audio" not in t4 and "in sync with" not in t4 and "LoadAudio" not in kinds(p4),
               "NATIVE_DIALOGUE: บทพูดในเครื่องหมายคำพูดให้ H3 พูดเอง ไม่มี <Audio 1> และไม่ส่งเสียงอ้างอิง")
            t1 = text_of(p1)
            ok(t1.startswith(look) and "raindrops on a neon sign" in t1 and "Neon street" not in t1
               and "Camera: slow dolly in." in t1, "prompt = look_bible + prompt_override (แทนคำบรรยายฉาก) + camera_movement")
            ok("<Audio" not in t1 and "LoadAudio" not in kinds(p1), "B-ROLL: ไม่มี <Audio 1> และไม่ส่งเสียงอ้างอิง")
            t6 = text_of(p6)
            ok('"Hold me tonight"' in t6 and "<Audio 1>" in t6 and "Camera: orbit." in t6,
               "VOCAL: เนื้อร้องในเครื่องหมายคำพูด + <Audio 1>")
            ref = p6[next(k for k, n in p6.items() if n.get("_meta", {}).get("title") == "RMB:cond")]["inputs"]
            ok(any(k.startswith("ref_audios.") for k in ref) and
               any(n["class_type"] == "LoadAudio" and n["inputs"]["audio"].endswith("S06_vocal.wav") for n in p6.values()),
               "VOCAL: ต่อ Vocal Stem เข้า ref_audios (<Audio 1>)")
            ok(any(n["class_type"] == "MiniMaxH3AddGuide" and "audio" in n["inputs"] for n in p6.values()),
               "fully_copy: ยึดเสียงร้องด้วย MiniMaxH3AddGuide (audio) ที่เฟรม 0")
            g2 = [n for n in p2.values() if n["class_type"] == "MiniMaxH3AddGuide" and "image" in n["inputs"]]
            bridge_imgs = [n["inputs"]["image"] for n in p2.values() if n["class_type"] == "LoadImage"]
            ok(g2 and any("S02_bridge_from_S01" in i for i in bridge_imgs), "continuous: เฟรมเชื่อมจาก S01 เข้า MiniMaxH3AddGuide")
            c2 = p2[next(k for k, n in p2.items() if n.get("_meta", {}).get("title") == "RMB:cond")]["inputs"]
            ok(sum(1 for k in c2 if k.startswith("ref_images.")) == 2 and "<Picture 2>" in text_of(p2),
               "prompt อ้างถึงช็อตก่อน → เฟรมเชื่อมต่อเข้า ref_images ด้วย (<Picture 2>)")
            ok(any("S03_bridge_from_S02" in n["inputs"].get("image", "") for n in p3.values() if n["class_type"] == "LoadImage")
               and not any("bridge" in str(n["inputs"].get("image", "")) for n in p5.values() if n["class_type"] == "LoadImage")
               and not any("bridge" in str(n["inputs"].get("image", "")) for n in p1.values() if n["class_type"] == "LoadImage"),
               "เชื่อมสูงสุด 4 ช็อตติดกัน (S05 เริ่มใหม่) และช็อต cut ไม่เชื่อม")
            ok(all(n["inputs"].get("format.codec.encoding.crf") == 12.0 for p in prompts for n in p.values()
                   if n["class_type"] == "SaveVideo"), "ตัวร่างบันทึกเป็นไฟล์กลางคุณภาพสูง (CRF 12)")
            jd = fb.actions("job_done")
            ok(len(jd) == 1 and jd[0][1]["result"]["done_shot_ids"] == ["S01", "S02", "S03", "S04", "S05", "S06"]
               and jd[0][1]["result"]["est_cu"] >= 0, "job_done รายงานช็อตที่เสร็จ + est_cu")
            ok(any(c[1].get("status") == "busy" for c in fb.actions("heartbeat")), "ส่ง heartbeat ต่ออายุ lease ระหว่างทำงาน")

            # ---------------- storyboard บน Drive ไม่ตรงฉบับที่อนุมัติ → ไม่เรนเดอร์
            sbf = os.path.join(pdir, "02_Storyboard", "storyboard.json")
            good = open(sbf, "rb").read()
            open(sbf, "wb").write(good + b"\n")
            n0 = len(fake.prompts)
            fb.retry("S03")
            fb.jobs.append(job("J0", "render_drafts", pid, ["S03"]))
            await w.tick()
            open(sbf, "wb").write(good)
            ok(len(fake.prompts) == n0 and fb.actions("job_done")[-1][1]["error"]["code"] == "DRIVE_SYNC"
               and fb.shot("S03")["status"] == "pending_draft",
               "storyboard.json บน Drive sha256 ไม่ตรงฉบับที่อนุมัติ → ไม่เรนเดอร์ รายงาน DRIVE_SYNC")

            # ---------------- resume: ผลเรนเดอร์เดิม content_hash ตรง → ไม่เรนเดอร์ซ้ำ
            s1 = fb.shot("S01")
            s1.update(status="rendering_draft", lease={"owner": w.worker_id})
            n0 = len(fake.prompts)
            fb.jobs.append(job("J2", "render_drafts", pid, ["S01"]))
            await w.tick()
            ok(len(fake.prompts) == n0 and fb.shot("S01")["status"] == "review" and w.stats["shots_skipped"] == 1,
               "content_hash ตรงกับผลเดิม → ข้ามการเรนเดอร์ (resume หลัง Colab หลุด)")

            # ---------------- reference mode
            w.configure(audio_mode="reference")
            old6 = fb.shot("S06")["draft"]["seed"]
            fb.retry("S06")
            n0 = len(fake.prompts)
            fb.jobs.append(job("J3", "render_drafts", pid, ["S06"]))
            await w.tick()
            p6r = list(fake.prompts.values())[n0]
            ok(any(n["class_type"] == "LoadAudio" for n in p6r.values())
               and not any(n["class_type"] == "MiniMaxH3AddGuide" and "audio" in n["inputs"] for n in p6r.values())
               and fb.shot("S06")["draft"]["attempt"] == 2 and fb.shot("S06")["draft"]["seed"] not in (None, old6),
               "reference: ใช้เสียงเป็นอ้างอิงอย่างเดียว (ไม่ยึดด้วย AddGuide) และรอบใหม่ได้ seed ใหม่")
            tk6 = fb.shot("S06")["takes"]
            ok([x["take_id"] for x in tk6] == ["S06_a1", "S06_a2"] and fb.shot("S06")["selected_take_id"] == "S06_a2"
               and all(os.path.exists(os.path.join(pdir, x["file_path"])) for x in tk6),
               "takes[]: retry ได้เทคใหม่ S06_a2 ไฟล์เทคเก่า S06_a1 ยังอยู่ (ไม่เขียนทับ)")
            w.configure(audio_mode="fully_copy")

            # ---------------- ช็อตล้ม: ล้าง VRAM แล้วคืน pending_draft พร้อม error
            os.remove(os.path.join(pdir, "04_Chunks/audio_6s/S02_vocal.wav"))
            fb.retry("S02")
            fr0 = fake.freed
            fb.jobs.append(job("J4", "render_drafts", pid, ["S02"]))
            await w.tick()
            s2 = fb.shot("S02")
            ok(s2["status"] == "pending_draft" and s2["error"]["code"] == "MISSING_FILE" and fake.freed > fr0
               and fb.actions("job_done")[-1][1]["result"]["failed_shot_ids"] == ["S02"],
               "ช็อตล้ม → ล้าง VRAM, คืน pending_draft พร้อม error ให้ Broker นับ attempt")

            # ---------------- lease หลุด
            for sid in ("S03", "S04"):
                fb.retry(sid)
            fb.hb_reply = {"lease_lost": True}
            orig_run = fake.run

            async def slow_run(pid_, prompt):
                await asyncio.sleep(0.25)
                await orig_run(pid_, prompt)
            fake.run = slow_run
            n_done = len(fb.actions("job_done"))
            fb.jobs.append(job("J5", "render_drafts", pid, ["S03", "S04"]))
            await w.tick()
            fake.run = orig_run
            fb.hb_reply = {}
            ok(fb.shot("S04")["status"] == "pending_draft" and len(fb.actions("job_done")) == n_done,
               "heartbeat ตอบ lease_lost → หยุดหลังช็อตปัจจุบันและไม่ส่ง job_done ซ้ำ")

            # ---------------- Upscale Only (Smart)
            for sid in ("S01", "S06"):
                fb.shot(sid)["status"] = "pending_upscale"
            fr = []
            n0 = len(fake.prompts)
            fb.jobs.append(job("J6", "upscale", pid, ["S01", "S06"], upscale_recipe="smart"))
            await w.tick()
            ups = list(fake.prompts.values())[n0:]
            u1, u6 = fb.shot("S01")["upscale"], fb.shot("S06")["upscale"]
            ok(fb.shot("S01")["status"] == "done" and u1["path"] == "06_Final/upscaled_6s/S01_a1_864x480_UP-1080p_FlashVSR1.1.mp4",
               "Smart: B-ROLL → FlashVSR 1.1 ชื่อ _864x480_UP-1080p_FlashVSR1.1.mp4 (ffprobe)")
            ok(u6["path"] == "06_Final/upscaled_6s/S06_a2_864x480_UP-1080p_SeedVR2.mp4" and os.path.exists(os.path.join(pdir, u6["path"])),
               "Smart: VOCAL → SeedVR2 ชื่อ _864x480_UP-1080p_SeedVR2.mp4")
            fv = next(n for p in ups for n in p.values() if n["class_type"].startswith("AILab_FlashVSR"))
            ok(fv["class_type"] == "AILab_FlashVSR_Advanced" and fv["inputs"]["sageattention"] == "enable"
               and fv["inputs"]["enable_tiling"] is True and fv["inputs"]["tile_overlap"] < fv["inputs"]["tile_size"] / 2,
               "FlashVSR 1.1 บน L4: sageattention + tiling")
            sv = [p for p in ups if any("SeedVR2" in n["class_type"] for n in p.values())][0]
            ch = [n for n in sv.values() if n["class_type"] == "SeedVR2TemporalChunk"]
            ok(ch and 2 <= ch[0]["inputs"]["temporal_overlap"] <= 4, "SeedVR2 temporal_overlap 2–4")
            post = [n for n in sv.values() if "color_correction_method" in n["inputs"]]
            ok(post and all(n["inputs"]["color_correction_method"] == "lab" for n in post), "SeedVR2 color_correction_method = lab")
            ok(all(n["inputs"].get("format.codec.encoding.crf") == 12.0 for p in ups for n in p.values()
                   if n["class_type"] == "SaveVideo"), "ไฟล์กลางคุณภาพสูง CRF 12")
            ok(u1["vram_freed"] is True and len(u1["content_hash"]) == 64 and u1["probe"]["width"] == 1920,
               "upscale patch มี content_hash, probe, vram_freed")
            runs = [i for i, e in enumerate(fake.order) if e[0] == "run"][-2:]
            ok(all(fake.order[i - 1][0] == "free" and fake.order[i + 1][0] == "free" for i in runs),
               "ล้าง VRAM ก่อนและหลังทุกรอบโมเดล (S01 FlashVSR / S06 SeedVR2 คนละรอบ)")

            # ---------------- SeedVR2 → FlashVSR + ไม่มีโหนด Advanced (ถอยกลับ)
            fb.shot("S05")["status"] = "pending_upscale"
            fake.missing_nodes.add("AILab_FlashVSR_Advanced")
            n0 = len(fake.prompts)
            fb.jobs.append(job("J7", "upscale", pid, ["S05"], upscale_recipe="seedvr2_flashvsr"))
            await w.tick()
            fake.missing_nodes.discard("AILab_FlashVSR_Advanced")
            ups = list(fake.prompts.values())[n0:]
            ok(len(ups) == 2 and fb.shot("S05")["upscale"]["path"].endswith("_864x480_UP-1080p_SeedVR2-FlashVSR1.1.mp4")
               and any(n["class_type"] == "AILab_FlashVSR" for n in ups[1].values()),
               "SeedVR2 → FlashVSR ตั้งชื่อ _SeedVR2-FlashVSR1.1 และถอยไปโหนด FlashVSR เดิมเมื่อไม่มี Advanced")
            n0 = len(fake.prompts)
            fb.shot("S05").update(status="upscaling", lease={"owner": w.worker_id})
            fb.jobs.append(job("J8", "upscale", pid, ["S05"], upscale_recipe="seedvr2_flashvsr"))
            await w.tick()
            ok(len(fake.prompts) == n0 and fb.shot("S05")["status"] == "done", "อัพสเกลซ้ำด้วย content_hash เดิม → ข้าม")
            # อัพสเกลล้มรอบที่ 2 (ไม่มีโหนด FlashVSR) → fallback ใช้ผล SeedVR2 รอบก่อนหน้า ไม่ทิ้งไฟล์ชั่วคราวใน outputs/autoflow/
            fb.shot("S03")["status"] = "pending_upscale"
            fake.missing_nodes.update({"AILab_FlashVSR_Advanced", "AILab_FlashVSR"})
            fb.jobs.append(job("J8b", "upscale", pid, ["S03"], upscale_recipe="seedvr2_flashvsr"))
            await w.tick()
            left = [f for f in glob.glob(os.path.join(out, "autoflow", pid, "**", "*"), recursive=True) if os.path.isfile(f)]
            u3 = fb.shot("S03")["upscale"]
            tr = [c for c in fb.actions("transition") if c[1]["shot_id"] == "S03" and c[1]["to"] == "done"][-1][1]
            ok(fb.shot("S03")["status"] == "done" and u3["path"].endswith("_864x480_UP-1080p_SeedVR2.mp4")
               and os.path.exists(os.path.join(pdir, u3["path"])) and "fallback" in (tr.get("reason") or "")
               and u3["vram_freed"] is True and not left,
               f"รอบ 2 (FlashVSR) ล้ม → fallback ใช้ไฟล์ SeedVR2 รอบก่อนหน้า (done + เหตุผลใน history) ลบไฟล์ชั่วคราว ({len(left)} ค้าง)")
            ok(fb.actions("job_done")[-1][1]["result"]["done_shot_ids"] == ["S03"] and w.stats["upscale_fallbacks"] >= 1,
               "fallback ไม่ทำให้งานทั้งคิวล้ม (job_done นับเป็นช็อตสำเร็จ)")
            # ล้มตั้งแต่รอบแรก → ไม่มีไฟล์รอบก่อนให้ใช้ → คืน pending_upscale (retry ตามเพดาน) และลบไฟล์ชั่วคราว
            fb.shot("S03")["status"] = "pending_upscale"
            fb.jobs.append(job("J8c", "upscale", pid, ["S03"], upscale_recipe="flashvsr"))
            await w.tick()
            fake.missing_nodes.difference_update({"AILab_FlashVSR_Advanced", "AILab_FlashVSR"})
            left = [f for f in glob.glob(os.path.join(out, "autoflow", pid, "**", "*"), recursive=True) if os.path.isfile(f)]
            ok(fb.shot("S03")["status"] == "pending_upscale" and fb.shot("S03")["error"]["code"] == "COMFY_ERROR" and not left,
               f"อัพสเกลล้มรอบแรก → คืน pending_upscale และลบไฟล์ชั่วคราวใน outputs/autoflow/ ({len(left)} ไฟล์ค้าง)")

            # ---------------- Batch Upscale: Smart + ช็อตเด่น หลายช็อต โหลดโมเดลรอบละครั้ง
            shutil.rmtree(os.path.join(pdir, "06_Final", "upscaled_6s", ".cache"), ignore_errors=True)
            for sid in ("S01", "S03", "S05", "S06"):
                fb.shot(sid).update(status="pending_upscale", lease=None, error=None)
            orig_hero = w._hero_shots
            w._hero_shots = lambda _pid: {"S05"}
            orig_comfy_run = w._comfy_run

            async def oom_once(prompt, yield_to_manual=False):
                pre = next(n["inputs"]["filename_prefix"] for n in prompt.values() if n["class_type"] == "SaveVideo")
                if "/S01_up1_flashvsr" in pre:
                    await asyncio.sleep(0.05)
                    raise RuntimeError("CUDA out of memory. Tried to allocate 2.00 GiB")
                return await orig_comfy_run(prompt, yield_to_manual=yield_to_manual)
            w._comfy_run = oom_once
            fake.order.clear()
            n0, p0 = len(fake.prompts), w.stats["upscale_passes"]
            hb0 = len(fb.actions("heartbeat"))
            fb.jobs.append(job("J10", "upscale", pid, ["S01", "S03", "S05", "S06"], upscale_recipe="smart"))
            await w.tick()
            w._comfy_run, w._hero_shots = orig_comfy_run, orig_hero
            ups = list(fake.prompts.values())[n0:]
            seq = ["seedvr2" if any("SeedVR2" in n["class_type"] for n in p.values()) else "flashvsr" for p in ups]
            ok(seq == ["seedvr2", "seedvr2", "flashvsr", "flashvsr"] and w.stats["upscale_passes"] - p0 == 2,
               f"Batch: SeedVR2 ทุกช็อตก่อน แล้ว FlashVSR ทุกช็อต = 2 รอบโมเดลต่อชุด ({seq})")
            runs = [i for i, e in enumerate(fake.order) if e[0] == "run"]
            ok(fake.order[runs[0] + 1][0] == "run" and fake.order[runs[0] - 1][0] == "free"
               and fake.order[runs[1] + 1][0] == "free" and fake.order[-1][0] == "free",
               f"ไม่ล้าง VRAM ระหว่างช็อตในรอบเดียวกัน ล้างก่อนรอบแรกและหลังจบแต่ละรอบ ({[e[0] for e in fake.order]})")
            ok(fb.shot("S05")["status"] == "done" and fb.shot("S05")["upscale"]["path"].endswith("_SeedVR2-FlashVSR1.1.mp4")
               and fb.shot("S06")["upscale"]["path"].endswith("_UP-1080p_SeedVR2.mp4")
               and fb.shot("S03")["upscale"]["path"].endswith("_UP-1080p_FlashVSR1.1.mp4"),
               "Smart: ช็อตเด่น (upscale_hero) → SeedVR2 → FlashVSR, VOCAL → SeedVR2, B-ROLL → FlashVSR 1.1")
            ok(fb.shot("S01")["status"] == "pending_upscale" and fb.shot("S01")["error"]["code"] == "OOM"
               and fb.shot("S03")["status"] == "done",
               "ช็อตเดียว OOM กลางรอบ → คืน pending_upscale (OOM) ช็อตอื่นในรอบเดียวกันทำต่อจนเสร็จ")
            jd = fb.actions("job_done")[-1][1]["result"]
            ok(sorted(jd["done_shot_ids"]) == ["S03", "S05", "S06"] and jd["failed_shot_ids"] == ["S01"] and "error" not in fb.actions("job_done")[-1][1],
               "job_done: งานทั้งคิวไม่ล้มเพราะช็อตเดียว")
            hbs = [c[1] for c in fb.actions("heartbeat")[hb0:] if c[1].get("shot_ids")]
            ok(hbs and max(len(h["shot_ids"]) for h in hbs) >= 2 and len({h["shot_id"] for h in hbs}) >= 2,
               "heartbeat ส่ง shot_ids ของทุกช็อตที่ถืออยู่ และหมุน shot_id ให้ Broker เก่าต่ออายุครบทุกช็อต")
            left = [f for f in glob.glob(os.path.join(out, "autoflow", pid, "**", "*"), recursive=True) if os.path.isfile(f)]
            ok(not left and not w.held, f"จบชุดแล้วไม่มีไฟล์ชั่วคราวค้าง และไม่ถือ lease ช็อตใดค้าง ({len(left)})")
            # ชุดละ N ช็อต (RMB_AUTOFLOW_UPSCALE_BATCH) + lease ของช็อตหนึ่งหลุด (Broker v1.3.1 lost_shot_ids) → ข้ามเฉพาะช็อตนั้น
            shutil.rmtree(os.path.join(pdir, "06_Final", "upscaled_6s", ".cache"), ignore_errors=True)
            for sid in ("S01", "S03", "S06"):
                fb.shot(sid).update(status="pending_upscale", lease=None, error=None)
            w.upscale_batch = 2
            fb.hb_reply = {"lost_shot_ids": ["S03"]}
            orig_run = fake.run

            async def slow_up(pid_, prompt):
                await asyncio.sleep(0.15)
                await orig_run(pid_, prompt)
            fake.run = slow_up
            n0, p0 = len(fake.prompts), w.stats["upscale_passes"]
            fb.jobs.append(job("J11", "upscale", pid, ["S06", "S03", "S01"], upscale_recipe="smart"))
            await w.tick()
            fake.run, fb.hb_reply, w.upscale_batch = orig_run, {}, 8
            ok(w.stats["upscale_passes"] - p0 == 2 and fb.shot("S06")["status"] == "done" and fb.shot("S01")["status"] == "done"
               and len(fake.prompts) - n0 == 2,
               f"แบ่งชุดละ 2 ช็อต: ชุดแรก SeedVR2 (S06) ชุดสอง FlashVSR (S01) ({w.stats['upscale_passes'] - p0} รอบโมเดล)")
            ok(fb.shot("S03")["status"] == "upscaling" and not any(c[1]["shot_id"] == "S03" and c[1]["to"] in ("done", "pending_upscale")
                                                                   for c in fb.actions("transition")[-6:]),
               "Broker ตอบ lost_shot_ids → ข้ามเฉพาะช็อตนั้น (ไม่ส่งผลทับ reconcile) ช็อตอื่นทำต่อ")
            fb.shot("S03").update(status="done", lease=None)
            # งาน Manual เข้าคิวระหว่างรอบอัพสเกล (ไม่ล้าง VRAM ระหว่างช็อต) → ล้าง VRAM ก่อนปล่อย GPU ให้ Manual
            shutil.rmtree(os.path.join(pdir, "06_Final", "upscaled_6s", ".cache"), ignore_errors=True)
            for sid in ("S01", "S03"):
                fb.shot(sid).update(status="pending_upscale", lease=None, error=None)
            fake.order.clear()
            orig_run = fake.run

            async def manual_arrives(pid_, prompt):
                if not fake.order.count(("manual", None)):
                    fake.order.append(("manual", None))
                    ctx.jobs.current = {"id": "manual-job"}

                    async def done_later():
                        await asyncio.sleep(0.3)
                        ctx.jobs.current = None
                    asyncio.create_task(done_later())
                await orig_run(pid_, prompt)
            fake.run = manual_arrives
            fb.jobs.append(job("J12", "upscale", pid, ["S01", "S03"], upscale_recipe="flashvsr"))
            await w.tick()
            fake.run = orig_run
            ev = [e[0] for e in fake.order]
            r1 = ev.index("run")
            ok(ev[r1 + 1] == "free" and ev.count("run") == 2 and fb.shot("S01")["status"] == "done" and fb.shot("S03")["status"] == "done"
               and any("งาน Manual รอ GPU" in x for x in w.log[-20:]),
               f"งาน Manual รอ GPU กลางรอบ → ล้าง VRAM ก่อนปล่อย gpu_lock แล้วทำช็อตที่เหลือต่อหลัง Manual ({ev})")
            # หน่วยย่อย: ลำดับรอบโมเดล + ช็อตเด่นจาก storyboard
            st = lambda *ks: [{"key": k} for k in ks]  # noqa: E731
            ok(AutoflowWorker._pick_pass([{"stages": st("flashvsr"), "next": 0}, {"stages": st("seedvr2", "flashvsr"), "next": 0},
                                          {"stages": st("seedvr2"), "next": 0}]) == "seedvr2",
               "เลือก SeedVR2 ก่อนเมื่อมีช็อต 2 ต่อ (FlashVSR โหลดครั้งเดียวรวมกับรอบที่ 2)")
            hero_dir = os.path.join(tmp, "hero", "Projects", "P1", "02_Storyboard")
            os.makedirs(hero_dir)
            json.dump({"shots": [{"shot_id": "S01", "upscale_hero": True}, {"shot_id": "S02"}, {"shot_id": "S03", "upscale_hero": "yes"}]},
                      open(os.path.join(hero_dir, "storyboard.json"), "w"))
            w_root = w.root
            w.root = os.path.join(tmp, "hero")
            ok(w._hero_shots("P1") == {"S01"} and w._hero_shots("missing") == set(),
               "ช็อตเด่นอ่านจาก storyboard upscale_hero: true (ไม่มีไฟล์ = ไม่มีช็อตเด่น ไม่ล้ม)")
            w.root = w_root
            import workflow_builder as wbm  # noqa: E402
            regu = ctx.registry()["upscalers"]
            ok(wbm.resolve_smart(regu, "smart", "B-ROLL", hero=True) == "seedvr2_flashvsr"
               and wbm.resolve_smart(regu, "smart", None) == "flashvsr"
               and wbm.resolve_smart(regu, "seedvr2", "VOCAL", hero=True) == "seedvr2",
               "resolve_smart: hero ใช้ได้เฉพาะสูตร smart · Manual (ไม่รู้ชนิดช็อต) ยังใช้ default เดิม")

            # ---------------- vram_freed จริง: ComfyUI ล้างไม่ได้ / VRAM ไม่คืน → ไม่รายงาน vram_freed=true ให้ Broker
            import comfy_client  # noqa: E402
            comfy_client.FREE_VERIFY_S, comfy_client.FREE_POLL_S = 0.3, 0.05
            ok(await w._free_vram() is True and w.last_free["verified"] and w.last_free["free_gb"] == 22.0,
               "ล้าง VRAM แล้วยืนยันจาก /system_stats (ว่าง 22/23.6 GB) → vram_freed = True")
            fake.vram_free_gb = None
            ok(await w._free_vram() is True and w.last_free["verified"] is False,
               "ComfyUI ไม่มี /system_stats → เชื่อผลคำสั่ง /free (verified = False) งานไม่ล้มทุกช็อต")
            fake.vram_free_gb = 2.0
            ok(await w._free_vram() is False and "2.0/23.6" in (w.last_free["error"] or ""),
               f"VRAM ไม่คืนหลังล้าง → vram_freed = False ({w.last_free['error']})")
            s1b = fb.shot("S01")
            s1b.update(status="pending_draft", lease=None)
            nrev = len([c for c in fb.actions("transition") if c[1]["to"] == "review"])
            fb.jobs.append(job("J_oom", "render_drafts", pid, ["S01"], new_seed=True))
            await w.tick()
            ok(fb.shot("S01")["status"] == "pending_draft" and fb.shot("S01")["error"]["code"] == "OOM"
               and len([c for c in fb.actions("transition") if c[1]["to"] == "review"]) == nrev,
               "ล้าง VRAM หลังช็อตไม่ผ่าน → คืนช็อตเป็น pending_draft (OOM) ไม่ส่งผลที่ vram_freed ไม่จริงให้ Broker")
            fake.vram_free_gb = 22.0
            orig_post = ctx.comfy.post

            async def dead_post(path, data, timeout=30):
                raise OSError("ComfyUI down")
            ctx.comfy.post = dead_post
            ok(await w._free_vram() is False and "ComfyUI down" in w.last_free["error"],
               "ComfyUI ไม่รับคำสั่ง /free → ไม่กลืน error (vram_freed = False พร้อมสาเหตุ)")
            r0 = await ctx.comfy.free()
            ok(r0["ok"] is False and r0["error"], "comfy.free() คืนผลจริงแทนการ pass เงียบ (Manual เรียกได้ไม่โยน error)")
            ctx.comfy.post = orig_post
            async with s.get(f"{base}/api/autoflow") as r:
                st = await r.json()
            ok(st["last_free"] and "ok" in st["last_free"], "สถานะ AutoFlow แสดงผลล้าง VRAM ล่าสุด")
            await ctx.gpu_lock.acquire()
            try:
                async with s.post(f"{base}/api/free", json={}) as r:
                    ok(r.status == 409, "ปุ่ม 🧹 /api/free ไม่ล้างระหว่าง AutoFlow ถือ GPU อยู่")
            finally:
                ctx.gpu_lock.release()

            # ---------------- Manual ได้ก่อน
            ctx.jobs.current = {"id": "manual"}
            nc = len(fb.actions("claim"))
            res = await w.tick()
            ctx.jobs.current = None
            ok(res == "manual" and len(fb.actions("claim")) == nc and fb.actions("heartbeat")[-1][1]["status"] == "manual",
               "งานโหมด Manual อยู่ในคิว → ไม่ claim งาน AutoFlow (แจ้ง Broker ว่า manual)")

            # ---------------- Auto-Unassign
            w.idle_min = 0.001
            m2 = copy.deepcopy(fb.m)
            fb.m["stage"] = "drafting"
            fb.save()
            w.idle_since = None
            await w.tick()
            await asyncio.sleep(0.12)
            res = await w.tick()
            ok(res == "idle" and not unassigned, "คิวว่างแต่โปรเจกต์ยังทำงานอยู่ (drafting) → ไม่ปิดเครื่อง")
            fb.m = m2
            fb.m["stage"] = "gate3_drafts"
            fb.save()
            fb.queue_jobs = [{"job_id": "J9", "kind": "render_drafts", "status": "queued"}]
            res = await w.tick()
            ok(res == "idle" and not unassigned, "ยังมีงานในคิว → ไม่ปิดเครื่อง")
            fb.queue_jobs = [{"job_id": "J1", "kind": "render_drafts", "status": "done"}]
            # Auto-Unassign ต้องนับงาน Manual ที่ไม่ใช้ GPU เป็น active (C++ 3D / แก้ Storyboard)
            async with s.post(f"{base}/api/activity", json={"source": "storyboard"}) as r:
                ok(r.status == 200 and ctx.activity["source"] == "storyboard", "POST /api/activity บันทึกกิจกรรมผู้ใช้")
            await asyncio.sleep(0.02)
            res = await w.tick()
            ok(res == "idle" and not unassigned and w.status()["user_activity"]["source"] == "storyboard",
               "ผู้ใช้เพิ่งแก้ Storyboard → นับเป็น active ไม่ปิดเครื่อง")
            await asyncio.sleep(0.12)
            ctx.jobs.cpu_current = "c3d-test"
            res = await w.tick()
            ctx.jobs.cpu_current = None
            ok(res == "idle" and not unassigned, "งาน 🧊 C++ 3D กำลังเรนเดอร์ในคิว CPU → ไม่ปิดเครื่อง")
            real_q, ctx.jobs.cpu_queue = ctx.jobs.cpu_queue, asyncio.Queue()   # คิวแยก ไม่ให้ cpu_worker จริงดึงไป
            ctx.jobs.cpu_queue.put_nowait("c3d-wait")
            await asyncio.sleep(0.12)
            res = await w.tick()
            ctx.jobs.cpu_queue = real_q
            ok(res == "idle" and not unassigned, "งาน C++ 3D รอคิว CPU → ไม่ปิดเครื่อง")
            await asyncio.sleep(0.12)
            res = await w.tick()
            ok(res == "unassigned" and unassigned == [1] and fb.actions("unregister_worker")
               and fb.actions("heartbeat")[-1][1]["status"] == "stopping" and w.state == "unassigned" and not w.enabled,
               "คิวว่างเกินเวลา + ทุกโปรเจกต์รอคนอนุมัติ → แจ้ง Broker แล้ว unassign()")
            w2 = AutoflowWorker(ctx, broker=fb, root=drive, env={"RMB_AUTOFLOW_IDLE_MIN": "0"})
            ok(w2.auto_unassign is False, "RMB_AUTOFLOW_IDLE_MIN=0 ปิด Auto-Unassign")
    finally:
        await ctx.af_worker.stop()
        await srun.cleanup()
        await crun.cleanup()


async def main():
    tmp = tempfile.mkdtemp(prefix="rmb_af_")
    try:
        test_broker_client(tmp)
        test_bridge_helpers(tmp)
        test_order_note()
        test_builder_helpers()
        await test_worker(tmp)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    print(f"ALL OK ({CHECKS} checks)")


if __name__ == "__main__":
    asyncio.run(main())
