"""สถิติงานเรนเดอร์สะสมข้ามเซสชัน: WORK_DIR/studio_stats.json (ไฟล์เล็ก เก็บล่าสุด 2,000 งาน)

ใช้กับกราฟแท่งบน Dashboard (จำนวนงาน + เวลาเรนเดอร์เฉลี่ยต่อกลุ่มโมเดล) และป้ายบนแกลเลอรีผลงานล่าสุด
"""
from __future__ import annotations

import json
import os
import threading
import time

MAX_RECORDS = 2000
# กลุ่มที่แสดงในกราฟเสมอ (แม้ยังไม่มีงาน) ตามลำดับนี้
DEFAULT_GROUPS = ["H3 Ref2VA", "H3 FL2VA", "H3 Image", "Flux.1 dev", "Wan 2.1"]
_PREFIX = [("h3_ref2va", "H3 Ref2VA"), ("h3_fl2va", "H3 FL2VA"), ("h3_image", "H3 Image"),
           ("flux_dev", "Flux.1 dev"), ("flux_schnell", "Flux.1 schnell"), ("wan22", "Wan 2.2"),
           ("wan21", "Wan 2.1"), ("hunyuan", "Hunyuan 1.5")]


def group_of(preset_key: str, label: str = "") -> str:
    for p, g in _PREFIX:
        if (preset_key or "").startswith(p):
            return g
    return (label or preset_key or "อื่น ๆ").split("·")[0].strip()[:24]


class Stats:
    def __init__(self, work_dir: str):
        self.path = os.path.join(work_dir, "studio_stats.json")
        self._lock = threading.Lock()
        self.records: list[dict] = []
        try:
            with open(self.path, encoding="utf-8") as fh:
                self.records = json.load(fh).get("jobs", [])[-MAX_RECORDS:]
        except (OSError, ValueError):
            self.records = []

    def _save(self):
        try:
            tmp = self.path + ".tmp"
            with open(tmp, "w", encoding="utf-8") as fh:
                json.dump({"version": 1, "jobs": self.records}, fh, ensure_ascii=False)
            os.replace(tmp, self.path)
        except OSError:
            pass

    def record(self, job: dict) -> None:
        """บันทึกงานที่จบแล้ว (done / error) เรียกจาก JobManager"""
        if job.get("status") not in ("done", "error") or not job.get("started_at"):
            return
        req = job.get("request", {})
        files = []
        for r in job.get("results", []):
            for k in ("file", "upscaled"):
                if r.get(k):
                    files.append(_rel(r[k]))
        if job.get("full"):
            files.append(_rel(job["full"]))
        rec = {"id": job["id"], "preset": req.get("preset"), "label": job.get("preset_label"), "mode": job.get("mode"),
               "group": group_of(req.get("preset"), job.get("preset_label")), "status": job["status"],
               "render_s": round((job.get("finished_at") or time.time()) - job["started_at"], 1),
               "video_s": round(sum(float(s.get("seconds") or 0) for s in req.get("shots", [])), 2)
               if job.get("mode") != "image" else 0,
               "shots": job.get("shots"), "size": [req.get("width"), req.get("height")],
               "finished_at": round(job.get("finished_at") or time.time()), "files": files}
        with self._lock:
            self.records = [r for r in self.records if r["id"] != rec["id"]] + [rec]
            self.records = self.records[-MAX_RECORDS:]
            self._save()

    def summary(self) -> dict:
        groups: dict[str, dict] = {g: {"group": g, "jobs": 0, "errors": 0, "render_s": 0.0} for g in DEFAULT_GROUPS}
        for r in self.records:
            g = groups.setdefault(r["group"], {"group": r["group"], "jobs": 0, "errors": 0, "render_s": 0.0})
            if r["status"] == "done":
                g["jobs"] += 1
                g["render_s"] += r["render_s"]
            else:
                g["errors"] += 1
        out = []
        for g in groups.values():
            g["avg_render_s"] = round(g["render_s"] / g["jobs"], 1) if g["jobs"] else 0
            g["render_s"] = round(g["render_s"], 1)
            out.append(g)
        done = [r for r in self.records if r["status"] == "done"]
        return {"groups": out, "total_jobs": len(done), "total_errors": len(self.records) - len(done),
                "total_render_s": round(sum(r["render_s"] for r in done), 1),
                "since": self.records[0]["finished_at"] if self.records else None}

    def timing(self) -> dict[str, dict]:
        """เวลาเรนเดอร์จริงต่อ preset (วินาที ต่อ ล้านพิกเซล × วินาทีวิดีโอ) ใช้ประเมินเวลาก่อนกดเรนเดอร์
        ใช้ค่ามัธยฐานของ 20 งานล่าสุดที่สำเร็จ (ไม่ถูกงานผิดปกติดึง)"""
        acc: dict[str, list[float]] = {}
        for r in self.records:
            if r["status"] != "done" or not r.get("size") or not all(r["size"]):
                continue
            mpx = r["size"][0] * r["size"][1] / 1e6
            work = mpx * (r["video_s"] if r.get("video_s") else 1)
            if work > 0:
                acc.setdefault(r["preset"], []).append(r["render_s"] / work)
        out = {}
        for k, v in acc.items():
            v = sorted(v[-20:])
            out[k] = {"n": len(v), "s_per_unit": round(v[len(v) // 2], 2)}
        return out

    def by_file(self) -> dict[str, dict]:
        """ชื่อไฟล์ใน outputs/ → ข้อมูลงานที่สร้างไฟล์นั้น"""
        out = {}
        for r in self.records:
            for f in r.get("files", []):
                out[f] = r
        return out


def _rel(f: dict) -> str:
    return "/".join(x for x in (f.get("subfolder"), f.get("filename")) if x)
