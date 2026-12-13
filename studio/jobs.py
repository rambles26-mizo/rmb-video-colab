"""คิวงาน Multi-Shot: สร้าง workflow ทีละช็อต, เชื่อมเฟรมสุดท้าย, Post-Upscale, ต่อไฟล์ _FULL.mp4

งานทั้งหมดบันทึกใน WORK_DIR/outputs/_jobs.json (รีเฟรชหน้า/รีสตาร์ท Studio แล้วประวัติไม่หาย)
"""
from __future__ import annotations

import asyncio
import copy
import json
import math
import os
import random
import re
import time
import uuid
from datetime import datetime

import notify
import workflow_builder as wb
from comfy_client import ComfyError


def expand_long_takes(shots: list[dict], max_segment: float = 15.0) -> list[dict]:
    """คลิปยาว: แยกบทด้วย || เป็นช่วง ๆ และช่วงที่ยาวเกิน max_segment วินาทีถูกแบ่งย่อยต่อภาพกันอัตโนมัติ
    (MiniMax H3 เทรนที่ ~5–15 วินาที การเรนเดอร์ยาวรวดเดียวกิน VRAM มากและคุณภาพตก)"""
    out = []
    for shot in shots:
        if not str(shot.get("prompt", "")).strip():
            continue
        seconds = float(shot.get("seconds", 5) or 5)
        beats = [b.strip() for b in re.split(r"\|\|", shot["prompt"]) if b.strip()] or [shot["prompt"]]
        per_beat = seconds / len(beats)
        k = max(1, math.ceil(per_beat / max_segment - 1e-9))
        first = True
        for beat in beats:
            for _ in range(k):
                part = dict(shot, prompt=beat, seconds=round(per_beat / k, 3))
                if not first:
                    part["chain"] = True
                    part.pop("first_frame", None)
                    part.pop("last_frame", None)
                elif len(beats) * k > 1:
                    part.pop("last_frame", None)
                first = False
                out.append(part)
    return out


class JobManager:
    def __init__(self, app_ctx):
        self.ctx = app_ctx                       # มี .comfy, .registry(), .workflow_path(), .output_dir
        self.jobs: dict[str, dict] = {}
        self.order: list[str] = []
        self.queue: asyncio.Queue = asyncio.Queue()
        self.current: str | None = None
        self.path = os.path.join(app_ctx.output_dir, "_jobs.json")
        self._load()

    # ------------------------------------------------------------ persistence
    def _load(self):
        try:
            data = json.load(open(self.path, encoding="utf-8"))
            for j in data[-50:]:
                if j.get("status") in ("running", "queued"):
                    j["status"] = "stopped"
                    j["error"] = "Studio ถูกรีสตาร์ทระหว่างทำงาน"
                self.jobs[j["id"]] = j
                self.order.append(j["id"])
        except Exception:
            pass

    def save(self):
        try:
            data = [self._public(self.jobs[i], full=True) for i in self.order[-50:]]
            tmp = self.path + ".tmp"
            with open(tmp, "w", encoding="utf-8") as fh:
                json.dump(data, fh, ensure_ascii=False)
            os.replace(tmp, self.path)
        except OSError:
            pass

    @staticmethod
    def _public(job: dict, full=False) -> dict:
        j = {k: v for k, v in job.items() if not k.startswith("_")}
        if not full:
            j["log"] = job["log"][-200:]
        return j

    def public(self, jid: str) -> dict:
        return self._public(self.jobs[jid])

    def list(self) -> list[dict]:
        return [{k: v for k, v in self.jobs[i].items() if k not in ("log", "request") and not k.startswith("_")}
                for i in reversed(self.order[-30:])]

    # ------------------------------------------------------------ API
    def submit(self, request: dict) -> dict:
        jid = uuid.uuid4().hex[:8]
        name = re.sub(r"[^\w\-]+", "_", request.get("name") or "").strip("_") or "rmb"
        reg = self.ctx.registry()
        preset = reg["presets"].get(request.get("preset"))
        if not preset:
            raise ValueError("ไม่พบ preset ที่เลือก")
        max_seg = float(reg.get("video", {}).get("max_segment", 15))
        if preset["mode"] != "image":
            request.setdefault("shots_input", [dict(x) for x in request.get("shots", [])])   # ไว้ "ดึงค่าเดิม" กลับไปแก้
            request["shots"] = expand_long_takes(request.get("shots", []), max_seg)
        if request.get("seed") in (None, "", 0, -1, "-1"):
            request["seed"] = random.randint(1, 2**31)
        job = {"id": jid, "name": f"{name}_{datetime.now().strftime('%Y%m%d_%H%M%S')}", "request": request,
               "mode": preset["mode"], "preset_label": preset["label"], "status": "queued", "progress": 0.0,
               "shot": 0, "shots": len([s for s in request.get("shots", []) if s.get("prompt", "").strip()]),
               "detail": "", "log": [], "results": [], "full": None, "error": None,
               "created_at": time.time(), "finished_at": None}
        self.jobs[jid] = job
        self.order.append(jid)
        self._log(job, f"รับงานแล้ว ({job['shots']} {'ภาพ' if job['mode'] == 'image' else 'ช็อต'}) รอคิว")
        self.queue.put_nowait(jid)
        self.save()
        return job

    def cancel(self, jid: str):
        job = self.jobs.get(jid)
        if not job:
            return
        job["_cancel"] = True
        if job["status"] == "queued":
            job["status"] = "cancelled"
            self._log(job, "ยกเลิกก่อนเริ่ม")
        self.save()

    def rerun(self, jid: str, from_shot: int = 1, same_seed: bool = True) -> dict:
        old = self.jobs[jid]
        req = copy.deepcopy(old["request"])
        req.pop("shots_input", None)
        shots = [s for s in req["shots"] if s.get("prompt", "").strip()]
        start = max(1, int(from_shot)) - 1
        req["shots"] = shots[start:]
        if start > 0:
            prev = next((r for r in old["results"] if r["shot"] == start), None)
            if prev and prev.get("last_frame") and req["shots"] and req["shots"][0].get("chain"):
                req["shots"][0]["first_frame"] = prev["last_frame"]
            req["seed"] = int(old["request"]["seed"]) + start if same_seed else None
        elif not same_seed:
            req["seed"] = None
        req["name"] = old["request"].get("name") or "rmb"
        return self.submit(req)

    # ------------------------------------------------------------ worker
    async def worker(self):
        while True:
            jid = await self.queue.get()
            job = self.jobs.get(jid)
            if not job or job["status"] != "queued":
                continue
            self.current = jid
            job["status"] = "running"
            job["started_at"] = time.time()
            try:
                await self._run(job)
                job["status"] = "done"
                job["progress"] = 100.0
                self._log(job, "✅ เสร็จทั้งหมด")
                notify.send("job_done", f"🎬 RMB Studio: งานเสร็จ {job['name']}",
                            f"{job['shots']} {'ภาพ' if job['mode'] == 'image' else 'ช็อต'} · {job['preset_label']}"
                            + (f"\nไฟล์รวม: {job['full']['filename']}" if job.get("full") else ""), job=job["id"])
            except Exception as e:
                job["status"] = "cancelled" if job.get("_cancel") else "error"
                job["error"] = str(e)
                self._log(job, f"❌ {e}")
                if re.search(r"out of memory|OutOfMemory|CUDA error: out|allocat", str(e), re.I):
                    self._log(job, "💡 VRAM/RAM ไม่พอ: ลดความละเอียด (เช่น 864×480) หรือความยาว, ปิดอัพสเกล, "
                                   "หรือใส่ --reserve-vram 1 ใน EXTRA_ARGS ขั้นที่ 5 · ล้างหน่วยความจำ ComfyUI ให้แล้ว")
                    await self.ctx.comfy.free()
                if job["status"] == "error":
                    notify.send("error", f"⚠️ RMB Studio: เรนเดอร์ไม่ผ่าน {job['name']}", str(e)[:800], job=job["id"])
            finally:
                job["finished_at"] = time.time()
                self.current = None
                self.save()
                stats = getattr(self.ctx, "stats", None)
                if stats:
                    await asyncio.to_thread(stats.record, job)

    def _log(self, job: dict, msg: str):
        job["log"].append(f"[{datetime.now().strftime('%H:%M:%S')}] {msg}")
        job["log"] = job["log"][-600:]
        print(f"[studio {job['id']}] {msg}", flush=True)

    async def _run_prompt(self, job: dict, prompt: dict, idx: int, total: int, label: str) -> dict:
        if job.get("_cancel"):
            raise ComfyError("ยกเลิกโดยผู้ใช้")
        pid = await self.ctx.comfy.submit(prompt)
        job["prompt_id"] = pid
        self._log(job, f"{label}: ส่งเข้า ComfyUI แล้ว")

        def on_event(ev):
            if ev["type"] == "node":
                job["detail"] = f"{label} · {ev['title']}"
            elif ev["type"] == "progress" and ev["max"]:
                job["progress"] = round(100 * (idx + ev["value"] / ev["max"]) / max(total, 1), 1)
                job["detail"] = f"{label} · สเต็ป {ev['value']}/{ev['max']}"

        waiter = asyncio.create_task(self.ctx.comfy.wait(pid, on_event))
        while not waiter.done():
            if job.get("_cancel"):
                try:
                    await self.ctx.comfy.interrupt()
                except Exception:
                    pass
            await asyncio.sleep(0.5)
        return waiter.result()

    @staticmethod
    def _first(outputs: dict, node_id: str | None):
        items = (outputs.get(node_id) or {}).get("images") or [] if node_id else []
        return items[0] if items else None

    @staticmethod
    def _annotated(item: dict) -> str:
        sub = item.get("subfolder") or ""
        return f"{sub + '/' if sub else ''}{item['filename']} [{item.get('type', 'output')}]"

    async def _run(self, job: dict):
        req = job["request"]
        reg = self.ctx.registry()
        preset = reg["presets"][req["preset"]]
        mode = preset["mode"]
        upscaler_key = req.get("upscale", "off") if mode != "image" else "off"
        upscaler = reg.get("upscalers", {}).get(upscaler_key, {})
        up_wf = wb.load_workflow(self.ctx.workflow_path(upscaler["workflow"])) if upscaler.get("workflow") else None
        shots = [s for s in req["shots"] if s.get("prompt", "").strip()]
        if not shots:
            raise ComfyError("ยังไม่มีช็อตที่ใส่ prompt")
        chars = [c for c in req.get("characters", []) if c.get("image") and float(c.get("strength", 1)) > 0]
        if chars and not preset.get("refs"):
            self._log(job, "ℹ️ preset นี้ไม่รับภาพตัวละคร จะใช้แค่ LoRA ตัวละคร (ถ้ามี) และชื่อใน prompt")
        loras = req.get("loras", [])
        opts = dict(req.get("render") or {})
        ref_videos = [v for v in req.get("ref_videos", []) if v] if preset.get("refs") else []
        ref_audios = [a for a in req.get("ref_audios", []) if a] if preset.get("refs") else []
        if opts.get("audio_mode") == "ref":
            opts["soundtrack"] = (req.get("ref_audios") or [None])[0]
            if not opts["soundtrack"]:
                self._log(job, "ℹ️ โหมดเสียง 'ใช้เสียงเรฟ' แต่ยังไม่มีไฟล์เสียงอ้างอิง จึงให้ AI สร้างเสียงแทน")
        width, height = int(req["width"]) // 32 * 32, int(req["height"]) // 32 * 32
        style = (req.get("style") or "").strip()
        base_seed = int(req["seed"])
        per_shot = 2 if up_wf else 1
        total = len(shots) * per_shot
        prev_last = None
        results = []
        job["shot_states"] = ["queued"] * len(shots)
        self._log(job, f"เริ่ม {job['name']}: {preset['label']} · {width}×{height} · upscale={upscaler_key} · seed {base_seed}")

        for i, shot in enumerate(shots):
            n = i + 1
            job["shot"] = n
            job["shot_states"][i] = "running"
            label = f"{'ภาพ' if mode == 'image' else 'ช็อต'} {n}/{len(shots)}"
            body = re.sub(r"\s*\|\|\s*", " ", shot["prompt"]).strip()
            text = f"{style} {body}".strip() if style else body
            seed = base_seed + i
            prefix = f"{job['name']}_s{n:02d}"
            if mode == "image":
                prompt = wb.build_image(wb.load_workflow(self.ctx.workflow_path(preset["workflow"])), preset,
                                        prompt=text, width=width, height=height, seed=seed, characters=chars,
                                        loras=loras, filename_prefix=prefix, opts=opts)
            else:
                first = None
                if shot.get("chain") and i > 0:
                    first = prev_last
                    if not first:
                        self._log(job, f"{label}: ⚠️ ไม่มีเฟรมสุดท้ายของช็อตก่อน จึงไม่ได้เชื่อมภาพ")
                elif shot.get("first_frame"):
                    first = shot["first_frame"]
                if first and preset.get("chain", "none") == "none":
                    self._log(job, f"{label}: ℹ️ preset นี้ไม่รองรับเฟรมแรก จึงสร้างจากข้อความอย่างเดียว")
                    first = None
                eff, wf_name = wb.resolve_variant(preset, first)
                prompt = wb.build_video_shot(
                    wb.load_workflow(self.ctx.workflow_path(wf_name)), eff, mode=mode, prompt=text,
                    width=width, height=height, seconds=float(shot.get("seconds", 5)), seed=seed,
                    characters=chars, loras=loras, use_turbo=bool(req.get("turbo", True)), first_frame=first,
                    last_frame=shot.get("last_frame") or None, filename_prefix=prefix, opts=opts,
                    ref_videos=ref_videos, ref_audios=ref_audios)
                if first:
                    self._log(job, f"{label}: เชื่อมภาพจาก {'เฟรมสุดท้ายของช็อตก่อน' if first == prev_last else first}"
                              + (" (สลับไป workflow I2V)" if wf_name != preset.get("workflow") else ""))
            try:
                outputs = await self._run_prompt(job, prompt, i, total, label)
            except Exception:
                job["shot_states"][i] = "error"
                raise
            saved = self._first(outputs, wb.find(prompt, "RMB:save"))
            if not saved:
                job["shot_states"][i] = "error"
                raise ComfyError(f"{label}: ComfyUI ไม่ได้ส่งไฟล์ผลลัพธ์กลับมา")
            self._log(job, f"{label}: 💾 บันทึกแล้ว outputs/{saved['filename']}")
            lf = self._first(outputs, wb.find(prompt, "RMB:last_frame", False))
            prev_last = self._annotated(lf) if lf else None
            result = {"shot": n, "file": saved, "upscaled": None, "last_frame": prev_last, "seed": seed}
            job["results"].append(result)
            results.append((result, label, prefix, seed))
            job["shot_states"][i] = "upscale" if up_wf else "done"
            job["progress"] = round(100 * (i + 1) / total, 1)
            if len(shots) > 1:
                notify.send("shot_done", f"RMB Studio: {label} เสร็จ", f"{job['name']} · {saved['filename']}",
                            job=job["id"])
            self.save()

        # อัพสเกลทีหลังทุกช็อต: โหลดโมเดลหลักครั้งเดียว แล้วล้าง VRAM ก่อนโหลดโมเดลอัพสเกล (ลดโอกาส OOM บน L4 24GB
        # และไม่ต้องสลับโมเดลไปมาทุกช็อต)
        if up_wf and results:
            self._log(job, f"ล้าง VRAM ก่อนอัพสเกล {upscaler_key} ({len(results)} ช็อต)")
            await self.ctx.comfy.free()
            for k, (result, label, prefix, seed) in enumerate(results):
                ulabel = f"{label} · อัพสเกล {upscaler_key}"
                up = wb.build_upscale(up_wf, upscaler, video_file=self._annotated(result["file"]), seed=seed,
                                      filename_prefix=f"{prefix}_{upscaler_key}")
                try:
                    up_out = await self._run_prompt(job, up, len(shots) + k, total, ulabel)
                except ComfyError as e:
                    if job.get("_cancel"):
                        raise
                    self._log(job, f"{ulabel}: ⚠️ อัพสเกลไม่ผ่าน ใช้ไฟล์ต้นฉบับแทน ({str(e)[:200]})")
                    job["shot_states"][result["shot"] - 1] = "done"
                    continue
                up_saved = self._first(up_out, wb.find(up, "RMB:save"))
                if up_saved:
                    result["upscaled"] = up_saved
                    self._log(job, f"{ulabel}: 💾 บันทึกแล้ว outputs/{up_saved['filename']}")
                job["shot_states"][result["shot"] - 1] = "done"
                job["progress"] = round(100 * (len(shots) + k + 1) / total, 1)
                self.save()
        finals = [r["upscaled"] or r["file"] for r, *_ in results]

        if mode != "image" and len(finals) > 1 and req.get("concat", True):
            await self._concat(job, finals, f"{job['name']}_FULL.mp4")

    async def _concat(self, job: dict, items: list[dict], name: str):
        paths = [os.path.join(self.ctx.output_dir, it.get("subfolder") or "", it["filename"]) for it in items]
        lst = f"/tmp/{job['id']}_concat.txt"
        with open(lst, "w") as fh:
            fh.writelines("file '" + p.replace("'", "'\\''") + "'\n" for p in paths)
        dst = os.path.join(self.ctx.output_dir, name)
        self._log(job, f"ต่อ {len(paths)} ช็อตเป็นไฟล์เดียว → outputs/{name}")
        proc = await asyncio.create_subprocess_exec(
            "ffmpeg", "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", lst, "-c:v", "libx264",
            "-crf", "18", "-preset", "medium", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", dst,
            stderr=asyncio.subprocess.PIPE)
        _, err = await proc.communicate()
        if proc.returncode != 0:
            self._log(job, f"⚠️ ต่อไฟล์ไม่สำเร็จ (แต่ละช็อตยังอยู่ครบ): {err.decode()[-300:]}")
        else:
            job["full"] = {"filename": name, "subfolder": "", "type": "output"}
            self._log(job, f"💾 บันทึกแล้ว outputs/{name}")
