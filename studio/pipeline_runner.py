"""Automate Flow (One-Click Pipeline) · ตัวคุมลำดับงาน (PR B)

อ่าน/เขียน job_manifest.json ผ่าน pipeline_manifest (PR A) แล้วเรียก API เดิมของ Studio ทาง HTTP (loopback) เท่านั้น
ไม่ import / ไม่แก้ jobs.py, autoflow_worker.py, autoflow_broker.py งานจึงเข้าคิว GPU เดียวกับโหมด Manual ตามปกติ

ลำดับ (ทุกขั้นบันทึก checkpoint ลง Drive ก่อนไปต่อ → Colab ล่มแล้วเปิดใหม่ทำต่อจากจุดเดิมได้)
  1. Import Ref     ตรวจไฟล์ใน refmods/from_image/ + from_music/ (cross_colab รอไฟล์จาก Colab อื่นได้ถึง asset_wait_s)
  2. Render Draft   POST /api/jobs ทีละช็อต: ตัวร่าง 6s ที่ 864x480 (ตามสัดส่วน) + Turbo + ไม่อัปสเกล + ล้าง VRAM หลังจบช็อต
  3. อนุมัติ         auto_approve = true → อนุมัติเองแล้วไปต่อ · false → หยุดที่ status awaiting_approval
  4. Batch Upscale  POST /api/upscale ครั้งเดียวทุกช็อตที่อนุมัติ (โหลดโมเดลอัปสเกลรอบละครั้ง) · upscaler "off" = ข้าม
  5. Concat MP4     POST /api/story/concat แล้วย้ายเป็น outputs/<save_dir>/<final_filename> (+ ผสมเพลง ถ้ามี assets.music)

on_event(kind, data) ถูกเรียกทุกขั้น (step_done / awaiting_approval / pipeline_done / error) ให้ PR D ต่อ webhook
error จาก on_event ถูกกลืนเสมอ (ห้ามทำให้ pipeline หยุด)
"""
from __future__ import annotations

import asyncio
import inspect
import logging
import os
import random
import shutil
import subprocess
import tempfile
import time

from aiohttp import ClientSession, ClientTimeout

import pipeline_manifest as pm

log = logging.getLogger("rmb.pipeline")

TERMINAL_JOB = ("done", "error", "cancelled", "stopped")
DRAFT_STAGES = ("pending", "draft_running", "failed")


class PipelineError(RuntimeError):
    pass


class Cancelled(Exception):
    pass


class StudioAPI:
    """เรียก API เดิมของ Studio (ตัว "worker" ของ pipeline) · เทสต์แทนด้วยเซิร์ฟเวอร์จำลองได้"""

    def __init__(self, base_url: str, session: ClientSession | None = None, timeout_s: float = 600):
        self.base = base_url.rstrip("/")
        self._session = session
        self._own = session is None
        self.timeout = ClientTimeout(total=timeout_s, sock_connect=10)

    async def _s(self) -> ClientSession:
        if self._session is None or self._session.closed:
            self._session = ClientSession(timeout=self.timeout)
            self._own = True
        return self._session

    async def close(self):
        if self._own and self._session and not self._session.closed:
            await self._session.close()

    async def _req(self, method: str, path: str, body=None) -> dict:
        s = await self._s()
        async with s.request(method, self.base + path, json=body) as r:
            try:
                data = await r.json(content_type=None)
            except ValueError:
                data = {"error": (await r.text())[:300]}
            if r.status >= 400:
                raise PipelineError(f"{method} {path} → {r.status}: {(data or {}).get('error', '')}".strip())
            return data

    async def submit_job(self, request: dict) -> dict:
        return await self._req("POST", "/api/jobs", request)

    async def submit_upscale(self, request: dict) -> dict:
        return await self._req("POST", "/api/upscale", request)

    async def job(self, jid: str) -> dict:
        return await self._req("GET", f"/api/jobs/{jid}")

    async def cancel_job(self, jid: str) -> None:
        try:
            await self._req("POST", f"/api/jobs/{jid}/cancel", {})
        except Exception:  # noqa: BLE001 ยกเลิกไม่ได้ก็ไม่เป็นไร
            pass

    async def concat(self, endpoint: str, request: dict) -> dict:
        return await self._req("POST", endpoint, request)


def _rel(item) -> str | None:
    if not isinstance(item, dict) or not item.get("filename"):
        return None
    return "/".join(x for x in (item.get("subfolder"), item["filename"]) if x)


class PipelineRunner:
    """รัน pipeline หนึ่งตัวจนจบหรือหยุดรออนุมัติ · หนึ่ง pipeline_id รันได้ทีละงาน (ดู PipelineManager)"""

    def __init__(self, store: pm.ManifestStore, api: StudioAPI, *, input_dir: str, output_dir: str,
                 on_event=None, poll_s: float = 3.0, asset_wait_s: float = 600.0, asset_poll_s: float = 15.0):
        self.store, self.api = store, api
        self.input_dir, self.output_dir = input_dir, output_dir
        self.on_event = on_event
        self.poll_s, self.asset_wait_s, self.asset_poll_s = poll_s, asset_wait_s, asset_poll_s
        self._cancel: set[str] = set()
        self.current_job: dict[str, str] = {}      # pipeline_id → job id ของ Studio ที่กำลังรอ

    # ------------------------------------------------------------ helpers
    def cancel(self, pid: str) -> None:
        self._cancel.add(pid)

    def _check_cancel(self, pid: str):
        if pid in self._cancel:
            raise Cancelled()

    async def _emit(self, kind: str, m: dict, **data):
        if not self.on_event:
            return
        try:
            r = self.on_event(kind, {"pipeline_id": m["pipeline_id"], "status": m["status"], "mode": m["mode"],
                                     "progress": pm.progress(m), **data}, m)
            if inspect.isawaitable(r):
                await r
        except Exception as ex:  # noqa: BLE001 webhook ล้มห้ามทำให้ pipeline หยุด
            log.warning("pipeline %s: on_event %s ล้มเหลว: %s", m.get("pipeline_id"), kind, ex)

    def _update(self, pid: str, fn):
        return asyncio.to_thread(self.store.update, pid, fn)

    async def _status(self, pid: str, status: str) -> dict:
        m, _ = await self._update(pid, lambda m: m.__setitem__("status", status))
        return m

    async def _shot(self, pid: str, sid: str, state: str, **kw) -> dict:
        m, _ = await self._update(pid, lambda m: pm.set_shot_state(m, sid, state, **kw))
        return m

    def asset_path(self, source: str) -> str:
        """refmods/from_image/x.png → <input_dir>/from_image/x.png (input_dir = refmods ของ ComfyUI)"""
        return os.path.join(self.input_dir, *source.split("/")[1:])

    def missing(self, m: dict) -> list[str]:
        a = m["assets"]
        want = [x for x in a["images"] if x["required"]] + ([a["music"]] if a.get("music") and a["music"]["required"] else [])
        return [x["source"] for x in want if not os.path.isfile(self.asset_path(x["source"]))]

    async def _wait_job(self, pid: str, jid: str) -> dict:
        self.current_job[pid] = jid
        try:
            while True:
                if pid in self._cancel:
                    await self.api.cancel_job(jid)
                    raise Cancelled()
                j = await self.api.job(jid)
                if j.get("status") in TERMINAL_JOB:
                    return j
                await asyncio.sleep(self.poll_s)
        finally:
            self.current_job.pop(pid, None)

    # ------------------------------------------------------------ main
    async def run(self, pid: str, upscale_only: bool = False) -> dict:
        """คืน manifest สุดท้าย (status done / awaiting_approval / failed / cancelled)

        upscale_only=True = ด่านอัปสเกลแบบเลือกเอง (v2.20): อัปสเกลเฉพาะช็อตที่ approved อยู่ตอนนี้
        ถ้ายังมีช็อตอื่นที่ยังไม่อัปสเกล → กลับไปหยุดที่ awaiting_approval · ครบทุกช็อต → รวม MP4 → done"""
        self._cancel.discard(pid)
        try:
            m, fixed = await asyncio.to_thread(self.store.resume, pid)
            if upscale_only:
                return await self._upscale_selected(pid)

            def retry_failed(mm):
                out = []
                for sid, c in mm["checkpoints"]["shots"].items():
                    if c["state"] == "failed":
                        pm.set_shot_state(mm, sid, "approved" if c.get("draft_path") else "pending")
                        out.append(sid)
                return out
            m, retried = await self._update(pid, retry_failed)
            if fixed or retried:
                log.info("pipeline %s: ทำต่อจาก checkpoint (กู้ %s, ลองใหม่ %s)", pid, fixed, retried)
            await self._import_refs(pid)
            m = await self._drafts(pid)
            if m["status"] == "failed":
                await self._emit("error", m, step="draft", error="ตัวร่างไม่ผ่านบางช็อต", failed=pm.shots_in(m, "failed"))
                return m
            if pm.shots_in(m, "draft_done"):
                if m["options"]["auto_approve"]:
                    def approve_all(mm):
                        for sid in pm.shots_in(mm, "draft_done"):
                            pm.set_shot_state(mm, sid, "approved")
                    m, _ = await self._update(pid, approve_all)
                else:
                    m = await self._status(pid, "awaiting_approval")
                    await self._emit("awaiting_approval", m, step="draft", shots=pm.shots_in(m, "draft_done"))
                    return m
            if pm.shots_in(m, "pending", "draft_running", "draft_done", "failed"):
                return await self._status(pid, "awaiting_approval")   # ยังมีช็อตที่ต้องทำ/อนุมัติ (ไม่ควรเกิด)
            m = await self._upscale(pid)
            if m["status"] == "failed":
                await self._emit("error", m, step="upscale", error="อัปสเกลไม่ผ่านบางช็อต", failed=pm.shots_in(m, "failed"))
                return m
            m = await self._concat(pid)
            m = await self._status(pid, "done")
            await self._emit("pipeline_done", m, step="concat", final_path=m["checkpoints"]["final_path"])
            return m
        except Cancelled:
            m, _ = await self._update(pid, lambda mm: (pm.recover_interrupted(mm), mm.__setitem__("status", "cancelled")))
            await self._emit("error", m, step="cancel", error="ยกเลิกโดยผู้ใช้")
            return m
        except Exception as ex:  # noqa: BLE001
            if isinstance(ex, PipelineError):   # ข้อผิดพลาดที่คาดไว้ (ไฟล์ขาด, Studio ตอบ error) ไม่ต้องมี traceback
                log.warning("pipeline %s ล้มเหลว: %s", pid, ex)
            else:
                log.exception("pipeline %s ล้มเหลว", pid)
            try:
                m, _ = await self._update(pid, lambda mm: (pm.recover_interrupted(mm), mm.__setitem__("status", "failed")))
            except Exception:  # noqa: BLE001 manifest เองเสีย / Drive หลุด
                return {"pipeline_id": pid, "status": "failed", "error": str(ex)}
            await self._emit("error", m, step="pipeline", error=str(ex)[:500])
            return m
        finally:
            self._cancel.discard(pid)

    async def _upscale_selected(self, pid: str) -> dict:
        m = await self._upscale(pid)
        if m["status"] == "failed":
            await self._emit("error", m, step="upscale", error="อัปสเกลไม่ผ่านบางช็อต", failed=pm.shots_in(m, "failed"))
            return m
        rest = pm.shots_in(m, "pending", "draft_running", "draft_done", "approved", "upscaling", "failed")
        if rest:
            m = await self._status(pid, "awaiting_approval")
            await self._emit("awaiting_approval", m, step="upscale", shots=rest)
            return m
        m = await self._concat(pid)
        m = await self._status(pid, "done")
        await self._emit("pipeline_done", m, step="concat", final_path=m["checkpoints"]["final_path"])
        return m

    # ------------------------------------------------------------ 1. Import Ref
    async def _import_refs(self, pid: str) -> dict:
        m = await self._status(pid, "importing")
        if m["checkpoints"]["assets_ready"] and not self.missing(m):
            return m
        wait = self.asset_wait_s if m["mode"] == "cross_colab" else 0
        t0 = time.monotonic()
        while True:
            miss = self.missing(m)
            if not miss:
                break
            if time.monotonic() - t0 >= wait:
                raise PipelineError("ไม่พบไฟล์อ้างอิงที่จำเป็น: " + ", ".join(miss))
            self._check_cancel(pid)
            await asyncio.sleep(self.asset_poll_s)
        m, _ = await self._update(pid, pm.set_assets_ready)
        await self._emit("step_done", m, step="import_refs")
        return m

    # ------------------------------------------------------------ 2. Render Draft
    def draft_request(self, m: dict, shot: dict) -> dict:
        """คำขอเดียวกับปุ่ม ⚡ Draft Mode ของ Storyboard (1 ช็อต / งาน → checkpoint รายช็อต + ล้าง VRAM ทุกช็อต)"""
        tags = {x["tag"]: x for x in m["assets"]["images"]}
        chars = []
        for t in shot["refs"]:
            img = tags.get(t)
            if img and os.path.isfile(self.asset_path(img["source"])):
                chars.append({"name": t[1:], "image": "/".join(img["source"].split("/")[1:]), "strength": 1.0})
        w, h = pm.draft_size(m)
        return {"preset": m["options"]["preset"], "name": f"{m['pipeline_id']}_{shot['shot_id']}",
                "width": w, "height": h, "turbo": True, "upscale": "off", "draft": True,
                "free_vram_each_shot": True, "concat": False, "seed": random.randint(1, 2**31),
                "characters": chars, "loras": [],
                "shots": [{"prompt": shot["prompt"], "seconds": float(shot["duration_sec"]), "chain": False}],
                "pipeline_id": m["pipeline_id"], "pipeline_shot": shot["shot_id"]}

    async def _drafts(self, pid: str) -> dict:
        m = await self._status(pid, "drafting")
        for shot in pm.ordered_shots(m):
            sid = shot["shot_id"]
            if m["checkpoints"]["shots"][sid]["state"] != "pending":
                continue
            self._check_cancel(pid)
            m = await self._shot(pid, sid, "draft_running")
            try:
                job = await self.api.submit_job(self.draft_request(m, shot))
                j = await self._wait_job(pid, job["id"])
                res = (j.get("results") or [{}])[0]
                path = _rel(res.get("file"))
                if j.get("status") != "done" or not path:
                    raise PipelineError(j.get("error") or f"งานเรนเดอร์จบด้วยสถานะ {j.get('status')}")
            except Cancelled:
                raise
            except Exception as ex:  # noqa: BLE001 ช็อตเดียวล้ม ทำช็อตอื่นต่อ
                m = await self._shot(pid, sid, "failed", error=str(ex))
                await self._emit("step_done", m, step="draft", shot_id=sid, ok=False, error=str(ex)[:500])
                continue
            m = await self._shot(pid, sid, "draft_done", draft_path=path)
            await self._emit("step_done", m, step="draft", shot_id=sid, ok=True, draft_path=path)
        if pm.shots_in(m, "failed"):
            m = await self._status(pid, "failed")
        return m

    # ------------------------------------------------------------ 4. Batch Upscale
    async def _upscale(self, pid: str) -> dict:
        m = await self._status(pid, "upscaling")
        todo = pm.shots_in(m, "approved")
        if not todo:
            return m
        cs = m["checkpoints"]["shots"]
        if m["options"]["upscaler"] == "off":
            def skip(mm):
                for sid in todo:
                    pm.set_shot_state(mm, sid, "upscaled")
            m, _ = await self._update(pid, skip)
            await self._emit("step_done", m, step="upscale", shots=todo, skipped=True)
            return m
        for i in range(0, len(todo), 50):       # /api/upscale รับครั้งละไม่เกิน 50 ไฟล์
            batch = todo[i:i + 50]
            files = [cs[sid]["draft_path"] for sid in batch]

            def start(mm):
                for sid in batch:
                    pm.set_shot_state(mm, sid, "upscaling")
            m, _ = await self._update(pid, start)
            try:
                job = await self.api.submit_upscale({"files": files, "upscale": m["options"]["upscaler"],
                                                     "name": f"{pid}_up"})
                j = await self._wait_job(pid, job["id"])
            except Cancelled:
                raise
            except Exception as ex:  # noqa: BLE001
                j = {"status": "error", "error": str(ex), "results": []}
            by_file = {_rel(r.get("file")): r for r in j.get("results") or []}

            def finish(mm):
                for sid in batch:
                    r = by_file.get(mm["checkpoints"]["shots"][sid]["draft_path"]) or {}
                    up = _rel(r.get("upscaled"))
                    if up:
                        pm.set_shot_state(mm, sid, "upscaled", upscaled_path=up)
                    else:
                        pm.set_shot_state(mm, sid, "failed", error=j.get("error") or "อัปสเกลไม่สำเร็จ (ดู log ของงานอัปสเกล)")
            m, _ = await self._update(pid, finish)
            await self._emit("step_done", m, step="upscale", shots=batch, job_status=j.get("status"))
        if pm.shots_in(m, "failed"):
            m = await self._status(pid, "failed")
        return m

    # ------------------------------------------------------------ 5. Concat MP4 (+ เพลง)
    async def _concat(self, pid: str) -> dict:
        m = await self._status(pid, "concatenating")
        if m["checkpoints"]["concat_done"] and os.path.isfile(os.path.join(self.output_dir, m["checkpoints"]["final_path"])):
            return m
        cs = m["checkpoints"]["shots"]
        files = [cs[s["shot_id"]]["upscaled_path"] for s in pm.ordered_shots(m)]
        if any(s["transition_next"] != "cut" for s in pm.ordered_shots(m)[:-1]):
            log.info("pipeline %s: /api/story/concat ต่อแบบตัดตรง (transition_next อื่นยังไม่รองรับ)", pid)
        out = m["output"]
        dst_rel = f"{out['save_dir']}/{out['final_filename']}"
        dst = os.path.join(self.output_dir, *dst_rel.split("/"))
        if len(files) == 1:
            src = os.path.join(self.output_dir, *files[0].split("/"))
        else:
            r = await self.api.concat(out["concat_endpoint"], {"files": files, "name": pid})
            if not r.get("file"):
                raise PipelineError(r.get("error") or "รวม MP4 ไม่สำเร็จ")
            src = os.path.join(self.output_dir, *r["file"].split("/"))
        music = m["assets"].get("music")
        await asyncio.to_thread(self._finalize, src, dst, music, len(files) > 1)
        m, _ = await self._update(pid, lambda mm: pm.set_concat_done(mm, dst_rel))
        await self._emit("step_done", m, step="concat", final_path=dst_rel)
        return m

    def _finalize(self, src: str, dst: str, music: dict | None, move: bool):
        """ผลรวม → outputs/<save_dir>/<final_filename> (ผสมเพลงบนดิสก์ Colab ก่อนแล้วค่อยย้ายเข้า Drive)"""
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        if not music or not os.path.isfile(self.asset_path(music["source"])):
            if music:
                log.warning("ไม่พบเพลง %s จึงไม่ผสมเพลง", music["source"])
            (shutil.move if move else shutil.copy2)(src, dst + ".part")
            os.replace(dst + ".part", dst)
            return
        tmp = os.path.join(tempfile.gettempdir(), "rmb_concat", f"pipe_{os.getpid()}_{os.path.basename(dst)}")
        os.makedirs(os.path.dirname(tmp), exist_ok=True)
        try:
            mix_music(src, self.asset_path(music["source"]), tmp, float(music["volume"]), float(music["fade_out_sec"]))
            shutil.move(tmp, dst + ".part")
            os.replace(dst + ".part", dst)
            if move:
                os.remove(src)
        finally:
            for p in (tmp, dst + ".part"):
                if os.path.exists(p):
                    os.remove(p)


def _probe(path: str) -> tuple[float, bool]:
    r = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration:stream=codec_type",
                        "-of", "default=nw=1", path], capture_output=True, text=True, timeout=60)
    dur = next((float(x.split("=", 1)[1]) for x in r.stdout.splitlines() if x.startswith("duration=")
                and x.split("=", 1)[1] not in ("N/A", "")), 0.0)
    return dur, "codec_type=audio" in r.stdout


def mix_music(video: str, music: str, out: str, volume: float = 1.0, fade_out: float = 0.0) -> None:
    """ผสมเพลงพื้นหลังกับเสียงเดิมของคลิป (ไม่ลดเสียงเดิม) ยาวเท่าวิดีโอ + fade out ท้ายเพลง · วิดีโอ copy ไม่เข้ารหัสใหม่"""
    dur, has_audio = _probe(video)
    if dur <= 0:
        raise PipelineError("อ่านความยาววิดีโอไม่ได้")
    fx = f"[1:a]aresample=48000,aformat=channel_layouts=stereo,volume={volume:g},atrim=0:{dur:.3f}"
    if fade_out > 0:
        fx += f",afade=t=out:st={max(0.0, dur - fade_out):.3f}:d={min(fade_out, dur):.3f}"
    fx += "[m]"
    if has_audio:
        fx += (";[0:a]aresample=48000,aformat=channel_layouts=stereo[o];"
               "[o][m]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[a]")
    else:
        fx += ";[m]apad=whole_dur=" + f"{dur:.3f}" + "[a]"
    r = subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", video, "-i", music, "-filter_complex", fx,
                        "-map", "0:v", "-map", "[a]", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k",
                        "-movflags", "+faststart", out], capture_output=True, text=True, timeout=1800)
    if r.returncode != 0 or not os.path.isfile(out):
        raise PipelineError("ผสมเพลงไม่สำเร็จ: " + r.stderr[-300:])


class PipelineManager:
    """ถือ task ของแต่ละ pipeline ใน event loop ของ Studio (หนึ่ง pipeline_id = หนึ่ง task)"""

    def __init__(self, runner: PipelineRunner):
        self.runner = runner
        self.tasks: dict[str, asyncio.Task] = {}

    def running(self, pid: str) -> bool:
        t = self.tasks.get(pid)
        return bool(t and not t.done())

    def start(self, pid: str, upscale_only: bool = False) -> bool:
        """เริ่มรัน (ไม่รอให้จบ) · กำลังรันอยู่แล้ว → False · upscale_only = อัปสเกลเฉพาะช็อตที่อนุมัติแล้ว"""
        if self.running(pid):
            return False
        self.tasks[pid] = asyncio.create_task(self.runner.run(pid, upscale_only=upscale_only))
        return True

    def cancel(self, pid: str) -> bool:
        if not self.running(pid):
            return False
        self.runner.cancel(pid)
        return True

    async def close(self):
        for pid in list(self.tasks):
            if self.running(pid):
                self.runner.cancel(pid)
        for t in self.tasks.values():
            try:
                await asyncio.wait_for(asyncio.shield(t), 10)
            except Exception:  # noqa: BLE001
                t.cancel()
        await self.runner.api.close()
