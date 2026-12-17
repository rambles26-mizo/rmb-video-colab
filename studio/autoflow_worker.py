"""AutoFlow · Background Worker ของ rmb-video-colab (รันใน process ของ RMB Studio เปิด/ปิดด้วยสวิตช์ในหน้าเว็บ)

วนรับงานจาก State Broker:
  render_drafts  ตัวร่าง 6 วินาที 864x480 / 480x864 ด้วย MiniMax H3 Ref2VA ยาว render_frames (กริด 17k+5 ที่ 24fps)
  upscale        Upscale Only ของตัวร่างที่ผ่าน Gate 3 (SeedVR2 / FlashVSR 1.1 / SeedVR2 → FlashVSR / Smart)

ทุกช็อต:  transition (lease) → ประกอบ prompt (look_bible + ฉาก/prompt_override + camera_movement) → ComfyUI →
          ล้าง VRAM (/free) → เขียน Drive แบบ .part → transition พร้อม content_hash, probe, model_load_s, render_s, CU
ข้ามช็อตที่ content_hash ตรงกับผลเดิม, heartbeat ต่ออายุ lease ทุก 60 วินาที, งานโหมด Manual ได้คิวก่อนเสมอ
คิวว่างเกิน 10 นาทีและทุกโปรเจกต์รอคนอนุมัติ → flush Drive แจ้ง Broker แล้วขอให้ notebook เรียก runtime.unassign()
  (ไม่นับเป็นว่างถ้ามีงาน Manual: GPU, 🧊 C++ 3D ในคิว CPU หรือผู้ใช้เพิ่งพิมพ์/คลิกในหน้า Studio เช่นแก้ Storyboard)

ตั้งค่าผ่าน environment (ขั้นที่ 5 ของ notebook ส่งจาก Colab Secrets):
  RMB_BROKER_URL, RMB_BROKER_TOKEN (= TOKEN_COLAB_VIDEO), RMB_BROKER_SECRET
  RMB_AUTOFLOW_ROOT        โฟลเดอร์ RMB_AutoFlow บน Drive (ค่าเริ่มต้น /content/drive/MyDrive/RMB_AutoFlow)
  RMB_AUTOFLOW             1 = เปิด worker ตั้งแต่เริ่ม Studio (ค่าเริ่มต้นปิด เปิดจากสวิตช์ในหน้าเว็บได้)
  RMB_AUTOFLOW_AUDIO_MODE  fully_copy (ค่าเริ่มต้น: ยึดเสียงร้องลงแทร็กเสียงของช็อต) | reference (ใช้เป็นเสียงอ้างอิง)
  RMB_AUTOFLOW_IDLE_MIN    นาทีที่คิวว่างก่อน Auto-Unassign (ค่าเริ่มต้น 10, 0 = ปิด)
"""
from __future__ import annotations

import asyncio
import glob
import json
import os
import re
import socket
import subprocess
import time
import uuid

import autoflow_prompt as ap
import naming
import workflow_builder as wb
from autoflow_broker import BrokerClient, BrokerError, copy_atomic, ikey, now_iso, sha256_file, write_atomic

VERSION = "1.0.1"
HEARTBEAT_S = 60
POLL_S = 20
CRF_INTERMEDIATE = 12
WAITING_STAGES = {"gate1_storyboard", "gate2_references", "gate3_drafts", "gate4_final"}
TERMINAL_STAGES = {"done", "failed", "cancelled", "paused"}
UNASSIGN_FLAG = "/content/.rmb_autoflow_unassign"


class ShotError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


def probe_full(path: str) -> dict:
    """probe ตาม schema: width, height, fps, frames, duration_s, has_audio, bytes"""
    out = subprocess.run(["ffprobe", "-v", "error", "-count_packets", "-show_entries",
                          "stream=codec_type,width,height,r_frame_rate,nb_read_packets:format=duration", "-of", "json", path],
                         capture_output=True, text=True, timeout=120)
    d = json.loads(out.stdout or "{}")
    v = next((s for s in d.get("streams", []) if s.get("codec_type") == "video"), None)
    if not v:
        raise ShotError("BAD_INPUT", f"อ่านวิดีโอ {os.path.basename(path)} ไม่ได้")
    num, den = (v.get("r_frame_rate") or "24/1").split("/")
    fps = round(float(num) / float(den or 1), 3)
    frames = int(v.get("nb_read_packets") or 0)
    dur = float(d.get("format", {}).get("duration") or (frames / fps if fps else 0))
    return {"width": int(v["width"]), "height": int(v["height"]), "fps": fps, "frames": max(1, frames),
            "duration_s": round(frames / fps, 3) if frames and fps else round(dur, 3),
            "has_audio": any(s.get("codec_type") == "audio" for s in d.get("streams", [])),
            "bytes": os.path.getsize(path)}


def default_unassign() -> str:
    """Studio รันเป็น subprocess ของ notebook จึงเรียก runtime.unassign() ตรง ๆ ไม่ได้: เขียนไฟล์สัญญาณให้ตัวเฝ้า
    ในขั้นที่ 5 (kernel) flush Drive แล้ว unassign แทน ถ้ารันใน kernel เอง (import google.colab ได้) เรียกตรง"""
    try:
        os.sync()
    except AttributeError:
        pass
    try:
        from google.colab import drive, runtime  # type: ignore
        drive.flush_and_unmount()
        runtime.unassign()
        return "unassigned"
    except Exception:
        write_atomic(UNASSIGN_FLAG, json.dumps({"at": now_iso(), "by": "autoflow_worker"}).encode())
        return "flag"


class AutoflowWorker:
    def __init__(self, ctx, *, broker: BrokerClient | None = None, root: str | None = None, env: dict | None = None,
                 unassign=None, sleep=asyncio.sleep):
        e = dict(os.environ) if env is None else env
        self.ctx = ctx
        self.root = root or e.get("RMB_AUTOFLOW_ROOT") or "/content/drive/MyDrive/RMB_AutoFlow"
        self.broker = broker or BrokerClient(e.get("RMB_BROKER_URL", ""), e.get("RMB_BROKER_TOKEN", ""),
                                             secret=e.get("RMB_BROKER_SECRET", ""), actor="colab_video",
                                             events_dir=os.path.join(self.root, "_System", "events"))
        self.audio_mode = e.get("RMB_AUTOFLOW_AUDIO_MODE", "fully_copy")
        self.idle_min = float(e.get("RMB_AUTOFLOW_IDLE_MIN", "10") or 0)
        self.heartbeat_s = float(e.get("RMB_AUTOFLOW_HEARTBEAT_S", HEARTBEAT_S))
        self.poll_s = float(e.get("RMB_AUTOFLOW_POLL_S", POLL_S))
        self.worker_id = e.get("RMB_AUTOFLOW_WORKER_ID") or f"colab-video-{socket.gethostname()[:12]}-{uuid.uuid4().hex[:4]}"
        self.enabled = e.get("RMB_AUTOFLOW", "0") == "1"
        self.auto_unassign = self.idle_min > 0
        self.unassign_fn = unassign or default_unassign
        self._sleep = sleep
        self.task: asyncio.Task | None = None
        self.hb_task: asyncio.Task | None = None
        self.state = "off"
        self.current = {"job_id": None, "project_id": None, "shot_id": None}
        self.idle_since: float | None = None
        self.lease_lost = False
        self.registered = False
        self.log: list[str] = []
        self.stats = {"shots_rendered": 0, "shots_skipped": 0, "shots_upscaled": 0, "shots_failed": 0, "jobs": 0,
                      "unassigned": None}
        self._sha_cache: dict[str, tuple[float, str]] = {}
        self.last_free: dict | None = None

    # ------------------------------------------------------------------ ควบคุมจาก Studio
    def status(self) -> dict:
        return {"version": VERSION, "enabled": self.enabled, "state": self.state, "worker_id": self.worker_id,
                "configured": self.broker.enabled, "root": self.root, "root_exists": os.path.isdir(self.root),
                "audio_mode": self.audio_mode, "auto_unassign": self.auto_unassign, "idle_min": self.idle_min,
                "idle_s": round(time.time() - self.idle_start()) if self.idle_since else None,
                "user_activity": self._activity_brief(), "last_free": self.last_free,
                "current": dict(self.current), "stats": dict(self.stats), "outbox": self.broker.outbox_count,
                "log": self.log[-40:]}

    def _activity_brief(self) -> dict | None:
        at, src = self.user_activity()
        return {"source": src, "ago_s": max(0, round(time.time() - at))} if at else None

    def configure(self, *, enabled: bool | None = None, auto_unassign: bool | None = None, audio_mode: str | None = None):
        if audio_mode in ("fully_copy", "reference"):
            self.audio_mode = audio_mode
        if auto_unassign is not None:
            self.auto_unassign = bool(auto_unassign) and self.idle_min > 0
        if enabled is not None:
            self.enabled = bool(enabled)
            if self.enabled:
                self.start()

    def start(self):
        if self.task and not self.task.done():
            return
        self.enabled = True
        self.task = asyncio.create_task(self.run())

    async def stop(self):
        self.enabled = False
        if self.task:
            self.task.cancel()
            try:
                await self.task
            except (asyncio.CancelledError, Exception):
                pass
        self.state = "off"

    def _log(self, msg: str):
        line = f"[{time.strftime('%H:%M:%S')}] {msg}"
        self.log = (self.log + [line])[-300:]
        print(f"[autoflow] {msg}", flush=True)

    async def _b(self, action: str, args: dict, key: str | None = None, outbox: bool = False) -> dict:
        fn = self.broker.call_or_event if outbox else self.broker.call
        return await asyncio.to_thread(fn, action, args, key)

    def _manual_busy(self) -> bool:
        """งาน Manual ที่ใช้ GPU (คิว ComfyUI) ทำอยู่/รอคิว → AutoFlow หลีกทางให้"""
        jobs = getattr(self.ctx, "jobs", None)
        return bool(jobs and (jobs.current or not jobs.queue.empty()))

    def user_activity(self) -> tuple[float | None, str | None]:
        """กิจกรรม Manual ล่าสุดที่ไม่ใช้ GPU แต่ต้องไม่ปิดเครื่องระหว่างทำ: (เวลา, ที่มา)
        - งาน 🧊 C++ 3D ในคิว CPU ทำอยู่/รอคิว → นับเป็น "ตอนนี้"
        - ผู้ใช้พิมพ์/คลิกในหน้า Studio (แก้ Storyboard, C++ 3D, Gemini, ElevenLabs ฯลฯ) ผ่าน POST /api/activity"""
        jobs = getattr(self.ctx, "jobs", None)
        cpu_q = getattr(jobs, "cpu_queue", None)
        if jobs and (getattr(jobs, "cpu_current", None) or (cpu_q is not None and not cpu_q.empty())):
            return time.time(), "cpp3d"
        act = getattr(self.ctx, "activity", None) or {}
        return (act.get("at") or None), act.get("source")

    def idle_start(self) -> float | None:
        """เริ่มนับเวลาว่างของ Auto-Unassign = หลังสุดของ (คิว AutoFlow ว่าง, กิจกรรม Manual ล่าสุด)"""
        if self.idle_since is None:
            return None
        at, _ = self.user_activity()
        return max(self.idle_since, at or 0.0)

    def _cu_rate(self) -> float:
        try:
            return float(self.ctx.cu.rate())
        except Exception:
            return 1.8

    # ------------------------------------------------------------------ main loop
    async def run(self):
        if not self.broker.enabled:
            self.state = "not_configured"
            self._log("ยังไม่ได้ตั้ง RMB_BROKER_URL / RMB_BROKER_TOKEN ใน Colab Secrets")
            return
        self.state = "starting"
        try:
            while self.enabled:
                try:
                    if not self.registered:
                        await self._register()
                    await self.tick()
                except asyncio.CancelledError:
                    raise
                except BrokerError as e:
                    self._log(f"⚠️ Broker: {e}")
                    if e.code == "NOT_REGISTERED":
                        self.registered = False
                except Exception as e:  # noqa: BLE001 worker ต้องไม่ตาย
                    self._log(f"⚠️ {type(e).__name__}: {e}")
                if self.state == "unassigned":
                    break
                await self._sleep(self.poll_s)
        finally:
            if self.hb_task:
                self.hb_task.cancel()
            if self.state != "unassigned":
                self.state = "off"

    async def _register(self):
        gpu = getattr(getattr(self.ctx, "cu", None), "gpu_name", None) or "NVIDIA L4"
        boot = getattr(getattr(self.ctx, "cu", None), "boot_id", None) or uuid.uuid4().hex
        await self._b("register_worker", {"worker": {
            "worker_id": self.worker_id, "kind": "colab_video", "gpu": gpu, "boot_id": boot,
            "cu_rate_per_hr": self._cu_rate(), "accepts": ["render_drafts", "upscale"],
            "status": "manual" if self._manual_busy() else "idle"}}, ikey("reg", self.worker_id, uuid.uuid4().hex[:8]))
        self.registered = True
        self.idle_since = time.time()
        self._log(f"ลงทะเบียน {self.worker_id} กับ Broker แล้ว")

    async def tick(self) -> str:
        """1 รอบ: Manual ก่อน → claim งาน → ทำงาน หรือว่าง (เช็ก Auto-Unassign)"""
        if self._manual_busy():
            self.state = "manual"
            self.idle_since = None
            await self._b("heartbeat", {"worker_id": self.worker_id, "status": "manual"})
            return "manual"
        r = await self._b("claim", {"worker_id": self.worker_id, "accepts": ["render_drafts", "upscale"]})
        job = (r.get("data") or {}).get("job")
        if not job:
            self.state = "idle"
            if self.idle_since is None:
                self.idle_since = time.time()
            await self._b("heartbeat", {"worker_id": self.worker_id, "status": "idle"})
            if await self._should_unassign():
                await self._unassign()
                return "unassigned"
            return "idle"
        self.idle_since = None
        self.state = "busy"
        self.stats["jobs"] += 1
        self._log(f"รับงาน {job['job_id']} ({job['kind']}) {job['project_id']} ช็อต {', '.join(job['targets']['shot_ids'])}"
                  + (" (ทำต่อจากเดิม)" if (r.get("data") or {}).get("resumed") else ""))
        await self.process_job(job)
        self.idle_since = time.time()
        return "job"

    # ------------------------------------------------------------------ heartbeat
    async def _heartbeat_loop(self):
        while True:
            await self._sleep(self.heartbeat_s)
            await self._heartbeat()

    async def _heartbeat(self):
        c = self.current
        try:
            r = await self._b("heartbeat", {"worker_id": self.worker_id, "status": "busy", "job_id": c["job_id"],
                                            "project_id": c["project_id"], "shot_id": c["shot_id"]})
            d = r.get("data") or {}
            if d.get("lease_lost") or d.get("shot_lease_lost"):
                self.lease_lost = True
                self._log(f"⚠️ lease ของ {c['job_id']} {c['shot_id'] or ''} หลุด (reconcile คืนงานแล้ว) จะหยุดหลังช็อตนี้")
        except Exception as e:  # noqa: BLE001
            self._log(f"⚠️ heartbeat ไม่ผ่าน: {e}")

    # ------------------------------------------------------------------ งาน
    def pdir(self, pid: str) -> str:
        return os.path.join(self.root, "Projects", pid)

    def _read_json(self, path: str, wait_s: float = 0) -> dict | None:
        end = time.time() + wait_s
        while True:
            try:
                with open(path, encoding="utf-8") as fh:
                    return json.load(fh)
            except (OSError, ValueError):
                if time.time() >= end:
                    return None
                time.sleep(2)

    def _sha(self, path: str) -> str:
        st = os.stat(path)
        hit = self._sha_cache.get(path)
        if hit and hit[0] == st.st_mtime:
            return hit[1]
        h = sha256_file(path)
        self._sha_cache[path] = (st.st_mtime, h)
        return h

    async def process_job(self, job: dict):
        pid = job["project_id"]
        self.current = {"job_id": job["job_id"], "project_id": pid, "shot_id": None}
        self.lease_lost = False
        self.hb_task = asyncio.create_task(self._heartbeat_loop())
        t0 = time.time()
        done, failed, cu = [], [], 0.0
        err = None
        try:
            m = (await self._b("get_manifest", {"project_id": pid}))["data"]
            if job["kind"] == "render_drafts":
                done, failed, cu = await self.render_drafts(job, m)
            elif job["kind"] == "upscale":
                done, failed, cu = await self.upscale(job, m)
            else:
                err = {"code": "BAD_INPUT", "message": f"worker นี้ไม่รับงาน {job['kind']}"}
        except BrokerError as e:
            err = {"code": "API_ERROR" if e.code != "LEASE_LOST" else "LEASE_LOST", "message": str(e)[:1000]}
        except Exception as e:  # noqa: BLE001
            err = {"code": e.code if isinstance(e, ShotError) else "UNKNOWN", "message": f"{type(e).__name__}: {e}"[:1000]}
        finally:
            self.hb_task.cancel()
            self.hb_task = None
        if self.lease_lost and not err:
            self._log(f"งาน {job['job_id']} ถูกคืนเข้าคิวแล้ว ไม่ส่ง job_done")
        else:
            result = {"finished_at": now_iso(), "done_shot_ids": done, "failed_shot_ids": failed, "done_ref_ids": [],
                      "seconds": round(time.time() - t0, 1), "est_cu": round(cu, 4)}
            args = {"worker_id": self.worker_id, "job_id": job["job_id"], "result": result}
            if err:
                args["error"] = err
                self._log(f"❌ งาน {job['job_id']}: {err['message']}")
            try:
                await self._b("job_done", args, ikey(job["job_id"], "done"), outbox=True)
            except BrokerError as e:
                self._log(f"⚠️ job_done ไม่ผ่าน: {e}")
            self._log(f"จบงาน {job['job_id']}: สำเร็จ {len(done)} ล้ม {len(failed)} · {result['seconds']} วินาที · ~{cu:.3f} CU")
        self.current = {"job_id": None, "project_id": None, "shot_id": None}

    async def _wait_manual(self, job: dict):
        """งาน Manual ได้ GPU ก่อน: รอระหว่างช็อต (ยังส่ง heartbeat ให้ lease ไม่หลุด)"""
        waited = False
        while self._manual_busy():
            if not waited:
                self._log("⏸ มีงานโหมด Manual รอคิว พักงาน AutoFlow ไว้ก่อน")
                waited = True
            self.state = "manual"
            await self._sleep(5)
        self.state = "busy"

    async def _comfy_run(self, prompt: dict) -> tuple[dict, float, float]:
        """ส่ง prompt เข้า ComfyUI คืน (outputs, model_load_s, render_s) load = ตั้งแต่ส่งจนสเต็ปแรกของ sampler"""
        t0 = time.time()
        first = {"t": None}

        def on_event(ev):
            if ev.get("type") == "progress" and first["t"] is None:
                first["t"] = time.time()

        lock = getattr(self.ctx, "gpu_lock", None)
        if lock:
            async with lock:
                pid = await self.ctx.comfy.submit(prompt)
                outputs = await self.ctx.comfy.wait(pid, on_event)
        else:
            pid = await self.ctx.comfy.submit(prompt)
            outputs = await self.ctx.comfy.wait(pid, on_event)
        t1 = time.time()
        load = (first["t"] or t0) - t0
        return outputs, round(load, 2), round(t1 - t0 - load, 2)

    async def _free_vram(self) -> bool:
        """บังคับล้าง VRAM (กฎ L4 24GB: ตัวร่างล้างหลังจบทุก 1 ช็อต) คืน True เมื่อ ComfyUI รับคำสั่ง /free
        และ /system_stats ยืนยันว่า VRAM ว่างกลับมาแล้ว ค่านี้คือ vram_freed ที่ส่งให้ Broker (ไม่ได้ตั้ง True เอง)"""
        try:
            r = await self.ctx.comfy.free(verify=True)
        except Exception as e:  # noqa: BLE001 ไคลเอนต์ ComfyUI แบบเก่า/จำลองอาจโยน error
            r = {"ok": False, "error": f"{type(e).__name__}: {e}", "verified": False}
        if not isinstance(r, dict):              # ไคลเอนต์ที่ไม่คืนผล: ถือว่าสำเร็จเมื่อไม่โยน error
            r = {"ok": True, "error": None, "verified": False}
        self.last_free = {**r, "at": now_iso()}
        if not r.get("ok"):
            self._log(f"⚠️ ล้าง VRAM ไม่ผ่าน: {r.get('error') or 'ไม่ทราบสาเหตุ'}")
        return bool(r.get("ok"))

    def _output_path(self, item: dict) -> str:
        return os.path.join(self.ctx.output_dir, item.get("subfolder") or "", item["filename"])

    def _stage_input(self, pid: str, src: str) -> str:
        """คัดลอกไฟล์จาก Drive เข้าโฟลเดอร์ input ของ ComfyUI (autoflow/<project>/) คืนชื่อที่ LoadImage/LoadAudio อ่าน"""
        rel = f"autoflow/{pid}/{os.path.basename(src)}"
        dst = os.path.join(self.ctx.input_dir, rel)
        if not (os.path.exists(dst) and os.path.getsize(dst) == os.path.getsize(src)):
            copy_atomic(src, dst)
        return rel

    @staticmethod
    def _shot_error(stage: str, code: str, message: str) -> dict:
        return {"stage": stage, "code": code, "message": message[:2000], "at": now_iso(), "by": "colab_video", "count": 1}

    @staticmethod
    def _err_code(e: Exception) -> str:
        if isinstance(e, ShotError):
            return e.code
        s = str(e)
        if re.search(r"out of memory|OutOfMemory|CUDA error: out|allocat", s, re.I):
            return "OOM"
        if re.search(r"timed? ?out", s, re.I):
            return "TIMEOUT"
        return "COMFY_ERROR"

    # ------------------------------------------------------------------ render_drafts
    async def render_drafts(self, job: dict, m: dict) -> tuple[list, list, float]:
        pid = job["project_id"]
        params = job.get("params") or {}
        sb_path = os.path.join(self.pdir(pid), "02_Storyboard", "storyboard.json")
        fsb = m.get("files", {}).get("storyboard") or {}
        want = params.get("storyboard_rev") or fsb.get("approved_rev")
        want_sha = fsb.get("approved_sha256") if (not params.get("storyboard_rev") or
                                                  params.get("storyboard_rev") == fsb.get("approved_rev")) else None

        def fresh(sb_):
            if not sb_ or (want and sb_.get("rev") != want):
                return False
            return not want_sha or sha256_file(sb_path) == want_sha

        sb = None
        for _ in range(30):                                   # รอ Drive ซิงก์ storyboard ฉบับที่อนุมัติ (rev + sha256)
            sb = await asyncio.to_thread(self._read_json, sb_path)
            if await asyncio.to_thread(fresh, sb):
                break
            await self._sleep(2)
        else:
            raise ShotError("DRIVE_SYNC", f"storyboard.json บน Drive ยังไม่ตรงฉบับที่อนุมัติ (rev {want})")
        reg = self.ctx.registry()
        preset_key = params.get("preset") or m["settings"]["draft"].get("preset") or "h3_ref2va_singularity_turbo"
        preset = reg["presets"][preset_key]
        d = m["settings"]["draft"]
        width, height = int(d["width"]), int(d["height"])
        steps = (wb.sampling_for(preset, True) or {}).get("steps")
        sb_shots = {s["shot_id"]: s for s in sb["shots"]}
        plan = ap.bridge_plan(sb["shots"])
        refs = {r["ref_id"]: r for r in m.get("references", [])}
        overrides = params.get("prompt_overrides") or {}
        done, failed, cu = [], [], 0.0
        for sid in job["targets"]["shot_ids"]:
            if self.lease_lost or not self.enabled:
                break
            await self._wait_manual(job)
            self.current["shot_id"] = sid
            try:
                res = await self.render_shot(job, pid, sid, sb, sb_shots, plan, refs, overrides, preset_key, preset,
                                             width, height, steps, params)
            except BrokerError as e:
                if e.code in ("CONFLICT", "MAX_ATTEMPTS"):
                    self._log(f"{sid}: ข้าม ({e.message})")
                    continue
                raise
            if res is None:
                continue
            (done if res["ok"] else failed).append(sid)
            cu += res.get("cu", 0.0)
        self.current["shot_id"] = None
        return done, failed, cu

    async def render_shot(self, job, pid, sid, sb, sb_shots, plan, refs, overrides, preset_key, preset,
                          width, height, steps, params) -> dict | None:
        m = (await self._b("get_manifest", {"project_id": pid}))["data"]
        ms = next(s for s in m["shots"] if s["shot_id"] == sid)
        if ms["status"] in ("review", "pending_upscale", "upscaling", "done"):
            self._log(f"{sid}: มีตัวร่างแล้ว ({ms['status']}) ข้าม")
            return None
        if ms["status"] == "rendering_draft" and (ms.get("lease") or {}).get("owner") == self.worker_id:
            attempt = ms["draft"]["attempt"]                          # resume หลัง Studio รีสตาร์ท
        else:
            t = await self._b("transition", {"project_id": pid, "shot_id": sid, "from": "pending_draft",
                                             "to": "rendering_draft", "worker_id": self.worker_id, "job_id": job["job_id"]},
                              ikey(job["job_id"], sid, "claim", ms["draft"]["attempt"] + 1))
            attempt = t["data"]["attempt"]
        shot = dict(sb_shots[sid])
        shot["prompt_override"] = overrides.get(sid) or ms.get("prompt_override") or shot.get("prompt_override")
        shot["camera_movement"] = shot.get("camera_movement") or ms.get("camera_movement")
        shot["shot_type"] = shot.get("shot_type") or ms.get("shot_type")
        shot_type = ap.shot_type_of(shot)
        t_start = time.time()
        try:
            seed = ap.pick_seed(m["settings"]["draft"].get("seed_base", 1), ms["index"], attempt,
                                ms["draft"].get("seed_history") or [], bool(params.get("new_seed")))
            prompt_text = ap.build_prompt(shot, sb)
            # ---- Frame Bridging (เฉพาะ continuous)
            bridge_png = None
            prev_id = plan.get(sid)
            if prev_id:
                prev = next((s for s in m["shots"] if s["shot_id"] == prev_id), None)
                pdraft = prev and prev["draft"].get("path")
                if pdraft and os.path.exists(os.path.join(self.pdir(pid), pdraft)):
                    out_png = os.path.join(self.ctx.input_dir, "autoflow", pid, f"{sid}_bridge_from_{prev_id}.png")
                    os.makedirs(os.path.dirname(out_png), exist_ok=True)
                    info = await asyncio.to_thread(ap.sharpest_tail_frame, os.path.join(self.pdir(pid), pdraft),
                                                   int(prev["timing"]["trim_frames"]), out_png)
                    bridge_png = os.path.relpath(out_png, self.ctx.input_dir).replace(os.sep, "/")
                    self._log(f"{sid}: เชื่อมเฟรม {info['frame']} (คมสุดจาก 5 เฟรมท้าย) ของ {prev_id}")
                else:
                    self._log(f"{sid}: ⚠️ {prev_id} ยังไม่มีตัวร่าง เรนเดอร์แบบตัดภาพ (cut) แทน")
            use_bridge_ref = bool(bridge_png) and ap.prompt_mentions_bridge(prompt_text)
            prompt_text, ref_ids = ap.renumber_refs(prompt_text, shot.get("refs") or {}, bridge=use_bridge_ref)
            chars, ref_sha = [], []
            for rid in ref_ids:
                if rid == "__bridge__":
                    chars.append({"name": "bridge", "image": bridge_png, "lora": "", "strength": 1.0})
                    ref_sha.append(self._sha(os.path.join(self.ctx.input_dir, bridge_png)))
                    continue
                r = refs.get(rid)
                src = r and os.path.join(self.pdir(pid), r["path"])
                if not src or not os.path.exists(src):
                    raise ShotError("MISSING_FILE", f"ไม่พบภาพอ้างอิง {rid} ({r and r.get('path')})")
                chars.append({"name": rid, "image": self._stage_input(pid, src), "lora": "", "strength": 1.0})
                ref_sha.append(self._sha(src))
            # ---- เสียงตาม shot_type: VOCAL_SYNC ใช้ vocal stem / เสียงพากย์เป็น <Audio 1>;
            #      NATIVE_DIALOGUE ให้ H3 เจนเสียงพูดเองจากบทในเครื่องหมายคำพูด; B_ROLL ไม่ส่งเสียงอ้างอิง
            audio_rel, audio_sha, ref_audios, guide_audio = None, None, [], None
            if shot_type == "VOCAL_SYNC":
                tm = ms["timing"]
                a = tm.get("vocal_path") or tm.get("audio_path")
                if not a or not os.path.exists(os.path.join(self.pdir(pid), a)):
                    raise ShotError("MISSING_FILE", f"ไม่พบเสียงของช็อต ({a}) ต้องหั่นเสียงก่อน")
                audio_rel = self._stage_input(pid, os.path.join(self.pdir(pid), a))
                audio_sha = tm.get("audio_sha256") if a == tm.get("audio_path") else self._sha(os.path.join(self.pdir(pid), a))
                ref_audios = [audio_rel]
                guide_audio = audio_rel if self.audio_mode == "fully_copy" else None
            render_frames = int(ms["timing"]["render_frames"])
            chash = ap.content_hash(prompt_en=prompt_text, ref_sha256=ref_sha, audio_sha256=audio_sha, seed=seed,
                                    render_frames=render_frames, preset=preset_key, width=width, height=height, steps=steps,
                                    extra={"audio_mode": self.audio_mode if audio_rel else None,
                                           "bridge": ref_sha[-1] if use_bridge_ref else (self._sha(os.path.join(self.ctx.input_dir, bridge_png)) if bridge_png else None)})
            name = f"{sid}_a{attempt}_{width}x{height}.mp4"
            rel = f"04_Chunks/drafts_480p/{name}"
            # takes[]: Broker ไม่รีเซ็ต attempt ชื่อไฟล์ {sid}_a{attempt} จึงไม่ทับไฟล์ของเทคก่อนหน้า
            #          (Broker ปฏิเสธผลที่ชื่อไฟล์ไม่ตรง attempt ปัจจุบัน)
            dst = os.path.join(self.pdir(pid), rel)
            cache = os.path.join(self.pdir(pid), "04_Chunks", "drafts_480p", ".cache", f"{chash}.json")
            hit = await asyncio.to_thread(self._read_json, cache)
            load_s = render_s = 0.0
            vram_freed = True
            if hit and os.path.exists(os.path.join(self.pdir(pid), hit["path"])):
                if hit["path"] != rel:
                    await asyncio.to_thread(copy_atomic, os.path.join(self.pdir(pid), hit["path"]), dst)
                self.stats["shots_skipped"] += 1
                self._log(f"{sid}: content_hash ตรงกับผลเดิม ({hit['path']}) ข้ามการเรนเดอร์")
            else:
                wf = wb.load_workflow(self.ctx.workflow_path(preset["workflow"]))
                prompt = wb.build_video_shot(
                    wf, preset, mode=preset["mode"], prompt=prompt_text, width=width, height=height,
                    seconds=render_frames / 24.0, seed=seed, characters=chars, loras=[], use_turbo=True,
                    first_frame=bridge_png, last_frame=None, filename_prefix=f"autoflow/{pid}/{sid}_a{attempt}",
                    opts={"audio_mode": "generate", "crf": CRF_INTERMEDIATE}, ref_videos=[], ref_audios=ref_audios,
                    guide_audio=guide_audio)
                cond = wb.find(prompt, "RMB:cond")
                if int(prompt[cond]["inputs"]["length"]) != render_frames:
                    raise ShotError("VALIDATION", f"จำนวนเฟรม {prompt[cond]['inputs']['length']} ไม่ตรง render_frames {render_frames}")
                self._log(f"{sid}: เรนเดอร์ {shot['label']}/{shot_type} {width}x{height} {render_frames} เฟรม seed {seed}"
                          + (f" · เสียง {self.audio_mode}" if audio_rel else "") + (" · เชื่อมเฟรม" if bridge_png else ""))
                try:
                    outputs, load_s, render_s = await self._comfy_run(prompt)
                finally:
                    vram_freed = await self._free_vram()             # ล้าง VRAM ทุกครั้งหลังจบ 1 ช็อต (สำเร็จหรือไม่)
                item = ((outputs.get(wb.find(prompt, "RMB:save")) or {}).get("images") or [None])[0]
                if not item:
                    raise ShotError("COMFY_ERROR", "ComfyUI ไม่ได้ส่งไฟล์ผลลัพธ์กลับมา")
                local = self._output_path(item)
                try:
                    await asyncio.to_thread(copy_atomic, local, dst)
                finally:                                    # ไม่ทิ้งไฟล์ใน outputs/autoflow/ แม้คัดลอกลงโปรเจกต์ไม่สำเร็จ
                    try:
                        os.remove(local)
                    except OSError:
                        pass
                write_atomic(cache, json.dumps({"path": rel, "seed": seed, "at": now_iso()}).encode())
                self.stats["shots_rendered"] += 1
            if not vram_freed:
                raise ShotError("OOM", "ล้าง VRAM หลังช็อตไม่สำเร็จ (Broker ไม่รับผลที่ไม่ได้ล้าง VRAM)")
            probe = await asyncio.to_thread(probe_full, dst)
            if probe["frames"] < int(ms["timing"]["trim_frames"]):
                raise ShotError("VALIDATION", f"ตัวร่างมี {probe['frames']} เฟรม น้อยกว่า trim_frames {ms['timing']['trim_frames']}")
            patch = {"draft": {"seed": seed, "content_hash": chash, "path": rel, "probe": probe, "finished_at": now_iso(),
                               "render_s": render_s, "load_s": load_s, "vram_freed": vram_freed}}
            await self._b("transition", {"project_id": pid, "shot_id": sid, "from": "rendering_draft", "to": "review",
                                         "worker_id": self.worker_id, "patch": patch, "cu_rate": self._cu_rate()},
                          ikey(job["job_id"], sid, "done", attempt), outbox=True)
            cu = (render_s + load_s) / 3600 * self._cu_rate()
            self._log(f"{sid}: ✅ ตัวร่าง {rel} (load {load_s}s, render {render_s}s, ~{cu:.4f} CU)")
            return {"ok": True, "cu": cu}
        except BrokerError:
            raise
        except Exception as e:  # noqa: BLE001
            code = self._err_code(e)
            self.stats["shots_failed"] += 1
            self._log(f"{sid}: ❌ {code} {e}")
            await self._free_vram()
            try:
                await self._b("transition", {"project_id": pid, "shot_id": sid, "from": "rendering_draft", "to": "pending_draft",
                                             "worker_id": self.worker_id, "reason": f"{code}: {str(e)[:300]}",
                                             "patch": {"error": self._shot_error("draft", code, str(e))}},
                              ikey(job["job_id"], sid, "fail", attempt), outbox=True)
            except BrokerError as be:
                self._log(f"{sid}: ⚠️ แจ้งผลล้มไม่ผ่าน {be}")
            return {"ok": False, "cu": (time.time() - t_start) / 3600 * self._cu_rate()}

    # ------------------------------------------------------------------ upscale
    async def upscale(self, job: dict, m: dict) -> tuple[list, list, float]:
        pid = job["project_id"]
        recipe = (job.get("params") or {}).get("upscale_recipe") or m["settings"]["upscale"]["recipe"]
        done, failed, cu = [], [], 0.0
        for sid in job["targets"]["shot_ids"]:
            if self.lease_lost or not self.enabled:
                break
            await self._wait_manual(job)
            self.current["shot_id"] = sid
            try:
                res = await self.upscale_shot(job, pid, sid, recipe)
            except BrokerError as e:
                if e.code in ("CONFLICT", "MAX_ATTEMPTS"):
                    self._log(f"{sid}: ข้าม ({e.message})")
                    continue
                raise
            if res is None:
                continue
            (done if res["ok"] else failed).append(sid)
            cu += res.get("cu", 0.0)
        self.current["shot_id"] = None
        return done, failed, cu

    async def upscale_shot(self, job, pid, sid, recipe) -> dict | None:
        m = (await self._b("get_manifest", {"project_id": pid}))["data"]
        ms = next(s for s in m["shots"] if s["shot_id"] == sid)
        if ms["status"] == "done":
            return None
        if not (ms["status"] == "upscaling" and (ms.get("lease") or {}).get("owner") == self.worker_id):
            await self._b("transition", {"project_id": pid, "shot_id": sid, "from": "pending_upscale", "to": "upscaling",
                                         "worker_id": self.worker_id, "job_id": job["job_id"]},
                          ikey(job["job_id"], sid, "claim", ms["upscale"]["attempt"] + 1))
        t_start = time.time()
        reg = self.ctx.registry()
        key = wb.resolve_smart(reg.get("upscalers", {}), recipe, ms.get("label"))
        try:
            src_rel = ms["draft"]["path"]
            src = os.path.join(self.pdir(pid), src_rel or "")
            if not src_rel or not os.path.exists(src):
                raise ShotError("MISSING_FILE", f"ไม่พบตัวร่าง {src_rel}")
            stages = self.ctx.jobs._upscale_stages(reg, key)
            tools = [str(st["cfg"].get("tag") or st["key"]) for st in stages]
            uhash = ap.upscale_hash(ms["draft"]["content_hash"] or self._sha(src), key)
            cache = os.path.join(self.pdir(pid), "06_Final", "upscaled_6s", ".cache", f"{uhash}.json")
            hit = await asyncio.to_thread(self._read_json, cache)
            up_s = 0.0
            freed = True
            if hit and os.path.exists(os.path.join(self.pdir(pid), hit["path"])):
                rel = hit["path"]
                self.stats["shots_skipped"] += 1
                self._log(f"{sid}: อัพสเกลเดิมตรง content_hash ({rel}) ข้าม")
            else:
                # วางตัวร่างในโฟลเดอร์ output ของ ComfyUI ให้ LoadVideo อ่าน ("autoflow/<pid>/x.mp4 [output]")
                cur = os.path.join(self.ctx.output_dir, "autoflow", pid, os.path.basename(src))
                temps = [cur]
                try:
                    rel, up_s = await self._upscale_stages(pid, sid, ms, src, cur, stages, tools, temps)
                finally:
                    for f in temps:                                  # ล้างไฟล์ชั่วคราวใน outputs/autoflow/ ทั้งสำเร็จและล้ม
                        try:                                         # (ไม่ให้ค้างบน Drive และโผล่ในแกลเลอรี Manual)
                            os.remove(f)
                        except OSError:
                            pass
                write_atomic(cache, json.dumps({"path": rel, "recipe": key, "at": now_iso()}).encode())
                self.stats["shots_upscaled"] += 1
            dst = os.path.join(self.pdir(pid), rel)
            probe = await asyncio.to_thread(probe_full, dst)
            patch = {"upscale": {"path": rel, "content_hash": uhash, "probe": probe, "finished_at": now_iso(),
                                 "upscale_s": round(up_s, 2), "vram_freed": freed}}
            await self._b("transition", {"project_id": pid, "shot_id": sid, "from": "upscaling", "to": "done",
                                         "worker_id": self.worker_id, "patch": patch, "cu_rate": self._cu_rate()},
                          ikey(job["job_id"], sid, "updone"), outbox=True)
            cu = up_s / 3600 * self._cu_rate()
            self._log(f"{sid}: ✅ อัพสเกล {rel} ({key}, {up_s:.0f}s)")
            return {"ok": True, "cu": cu}
        except BrokerError:
            raise
        except Exception as e:  # noqa: BLE001
            code = self._err_code(e)
            self.stats["shots_failed"] += 1
            self._log(f"{sid}: ❌ อัพสเกล {code} {e}")
            await self._free_vram()
            try:
                await self._b("transition", {"project_id": pid, "shot_id": sid, "from": "upscaling", "to": "pending_upscale",
                                             "worker_id": self.worker_id, "reason": f"{code}: {str(e)[:300]}",
                                             "patch": {"error": self._shot_error("upscale", code, str(e))}},
                              ikey(job["job_id"], sid, "upfail"), outbox=True)
            except BrokerError as be:
                self._log(f"{sid}: ⚠️ แจ้งผลล้มไม่ผ่าน {be}")
            return {"ok": False, "cu": (time.time() - t_start) / 3600 * self._cu_rate()}

    async def _upscale_stages(self, pid, sid, ms, src, cur, stages, tools, temps) -> tuple[str, float]:
        """อัพสเกล 1 ช็อตทีละรอบ (stage) คืน (path สัมพัทธ์ในโปรเจกต์, วินาทีที่ใช้กับ GPU) ไฟล์ชั่วคราวทุกไฟล์ถูกเพิ่มใน temps ให้ผู้เรียกลบ
        ตอนนี้ยังล้าง VRAM ทุกรอบของทุกช็อต รอบถัดไปจะเปลี่ยนเป็น Batch Upscale (โหลดโมเดลครั้งเดียวต่อรอบหลายช็อต)
        แบบ JobManager._upscale ของโหมด Manual โดยใช้ฟังก์ชันนี้เป็นหน่วยย่อย"""
        up_s = 0.0
        await asyncio.to_thread(copy_atomic, src, cur)
        for si, st in enumerate(stages):
            cfg = dict(st["cfg"], crf=CRF_INTERMEDIATE)
            if cfg.get("advanced") and await self.ctx.comfy.has_node(cfg.get("advanced_node", "")) is False:
                cfg.pop("advanced", None)
            if cfg.get("node") and await self.ctx.comfy.has_node(cfg["node"]) is False:
                raise ShotError("COMFY_ERROR", f"ComfyUI ยังไม่มีโหนด {cfg['node']} ({st['key']})")
            # ล้าง VRAM ก่อนรอบแรก (โมเดลตัวร่าง/งานก่อนหน้าอาจค้าง) รอบถัดไปไม่ต้องล้างซ้ำ เพราะหลังจบทุกรอบ
            # ล้างและยืนยันด้วย /system_stats แล้ว (ประหยัดเวลา/CU รอบละหลายวินาที)
            if si == 0 and not await self._free_vram():
                raise ShotError("OOM", "ล้าง VRAM ก่อนอัพสเกลไม่สำเร็จ")
            relin = os.path.relpath(cur, self.ctx.output_dir).replace(os.sep, "/")
            up = wb.build_upscale(st["wf"], cfg, video_file=f"{relin} [output]", seed=int(ms["draft"].get("seed") or 1),
                                  filename_prefix=f"autoflow/{pid}/{sid}_up{si + 1}_{st['key']}")
            self._log(f"{sid}: อัพสเกลรอบ {si + 1}/{len(stages)} {st['key']}")
            try:
                outputs, load_s, run_s = await self._comfy_run(up)
            finally:
                freed = await self._free_vram()
            up_s += load_s + run_s
            item = ((outputs.get(wb.find(up, "RMB:save")) or {}).get("images") or [None])[0]
            if not item:
                raise ShotError("COMFY_ERROR", f"อัพสเกล {st['key']} ไม่ได้ไฟล์ผลลัพธ์")
            cur = self._output_path(item)
            temps.append(cur)
            if not freed:
                raise ShotError("OOM", "ล้าง VRAM หลังอัพสเกลไม่สำเร็จ")
        size = await asyncio.to_thread(naming.probe, cur)
        name = naming.upscaled_name(os.path.basename(src), size, tools, ".mp4")
        rel = f"06_Final/upscaled_6s/{name}"
        await asyncio.to_thread(copy_atomic, cur, os.path.join(self.pdir(pid), rel))
        return rel, up_s

    # ------------------------------------------------------------------ Auto-Unassign
    def projects_waiting_for_human(self) -> tuple[bool, list[str]]:
        """True เมื่อทุกโปรเจกต์ที่ยังไม่จบอยู่ใน Gate ที่รอคนอนุมัติ (ไม่มีงานที่จะต้องใช้ GPU ในเร็ว ๆ นี้)"""
        busy = []
        for f in glob.glob(os.path.join(self.root, "Projects", "*", "manifest.json")):
            m = self._read_json(f) or {}
            st = m.get("stage")
            if not st or st in TERMINAL_STAGES:
                continue
            if st not in WAITING_STAGES or (m.get("gates", {}).get(st, {}).get("status") not in ("waiting", "changes_requested")):
                busy.append(f"{m.get('project_id')}:{st}")
        return (not busy), busy

    async def _should_unassign(self) -> bool:
        if not self.auto_unassign or self.idle_min <= 0 or self.idle_since is None:
            return False
        if time.time() - self.idle_start() < self.idle_min * 60:     # ผู้ใช้ทำงาน Manual อยู่ (C++ 3D / Storyboard ฯลฯ)
            return False
        q = (await self._b("get_queue", {}))["data"]
        pending = [j for j in q.get("jobs", []) if j.get("kind") in ("render_drafts", "upscale")
                   and j.get("status") in ("queued", "running", None)]
        if pending:
            return False
        ok, busy = await asyncio.to_thread(self.projects_waiting_for_human)
        if not ok:
            if int(time.time()) % 600 < self.poll_s:
                self._log(f"คิวว่างแต่ยังมีโปรเจกต์ที่กำลังทำงาน ({', '.join(busy[:3])}) ไม่ปิดเครื่อง")
            return False
        return True

    async def _unassign(self):
        self._log(f"💤 คิวว่างเกิน {self.idle_min:g} นาที และทุกโปรเจกต์รอคนอนุมัติ: flush Drive → แจ้ง Broker → ปิด Colab")
        self.state = "unassigning"
        try:
            await self._b("heartbeat", {"worker_id": self.worker_id, "status": "stopping"})
            await self._b("unregister_worker", {"worker_id": self.worker_id}, ikey("unreg", self.worker_id))
        except BrokerError as e:
            self._log(f"⚠️ แจ้ง Broker ไม่ผ่าน ({e}) ปิดต่อ (reconcile จะลบ worker เอง)")
        how = await asyncio.to_thread(self.unassign_fn)
        self.stats["unassigned"] = {"at": now_iso(), "how": how}
        self.state = "unassigned"
        self.enabled = False
