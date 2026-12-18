"""ข้อมูลของผู้ใช้ที่ต้องจำข้ามเซสชัน/อุปกรณ์ (เก็บเป็น JSON ใน WORK_DIR บน Drive)

- HiddenHistory  → WORK_DIR/hidden_history.json  การ์ดประวัติที่ "ลบเฉพาะจากหน้าเว็บ" (ไฟล์จริงยังอยู่)
- ChipStore      → WORK_DIR/prompt_chips.json    สถิติการกดคีย์ลัด Prompt + พรีเซตที่เพิ่มเอง + ปุ่มเริ่มต้นที่ซ่อน
- StudioLog      → log ของ Studio/Backend API ในหน่วยความจำ (ให้หน้า 📜 Live Log อ่าน)
- companions / delete_outputs → ลบไฟล์ผลงานถาวร (เฉพาะใต้ outputs/ เท่านั้น)
"""
from __future__ import annotations

import collections
import json
import os
import re
import threading
import time
import uuid
from datetime import datetime


def _read(path: str, default):
    try:
        with open(path, encoding="utf-8") as fh:
            data = json.load(fh)
        return data if isinstance(data, type(default)) else default
    except (OSError, ValueError):
        return default


def _write(path: str, data) -> None:
    tmp = f"{path}.{uuid.uuid4().hex[:6]}.tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, indent=1)
    os.replace(tmp, path)


def rel_of(item: dict | None) -> str:
    if not item:
        return ""
    return "/".join(x for x in (item.get("subfolder"), item.get("filename")) if x)


def job_files(job: dict) -> list[str]:
    """ไฟล์ผลงานทุกไฟล์ของงาน (ช็อต, ไฟล์อัพสเกลทุกขั้น, ไฟล์รวม) เป็น path ใต้ outputs/"""
    out = []
    for r in job.get("results") or []:
        for k in ("file", "upscaled"):
            out.append(rel_of(r.get(k)))
        for f in r.get("stage_files") or []:
            out.append(rel_of(f))
    out.append(rel_of(job.get("full")))
    seen, res = set(), []
    for f in out:
        if f and f not in seen:
            seen.add(f)
            res.append(f)
    return res


def job_cover(job: dict) -> str:
    """ไฟล์ที่การ์ดใช้แสดง (เหมือนหน้าเว็บ: ไฟล์รวม > ไฟล์อัพสเกลล่าสุด > ไฟล์ล่าสุด)"""
    last = (job.get("results") or [{}])[-1]
    return rel_of(job.get("full") or last.get("upscaled") or last.get("file"))


# ======================================================================= hidden history
class HiddenHistory:
    def __init__(self, work_dir: str):
        self.path = os.path.join(work_dir, "hidden_history.json")
        self.lock = threading.Lock()
        d = _read(self.path, {})
        self.jobs = set(d.get("jobs") or [])
        self.files = set(d.get("files") or [])

    def _save(self):
        try:
            _write(self.path, {"jobs": sorted(self.jobs), "files": sorted(self.files), "updated_at": time.time()})
        except OSError:
            pass

    def hide(self, jobs=(), files=()):
        with self.lock:
            self.jobs.update(j for j in jobs if j)
            self.files.update(f for f in files if f)
            self._save()

    def forget(self, jobs=(), files=()):
        with self.lock:
            self.jobs.difference_update(jobs)
            self.files.difference_update(files)
            self._save()

    def clear(self) -> int:
        with self.lock:
            n = len(self.jobs) + len(self.files)
            self.jobs.clear()
            self.files.clear()
            self._save()
        return n

    def count(self) -> int:
        return len(self.jobs) + len(self.files)

    def job_hidden(self, job: dict) -> bool:
        return job.get("id") in self.jobs or (job_cover(job) or "\0") in self.files

    def file_hidden(self, rel: str) -> bool:
        return rel in self.files


# ======================================================================= ลบไฟล์ถาวร
COMPANION_EXT = (".png", ".jpg", ".jpeg", ".webp", ".json", ".zip")


def companions(output_dir: str, rel: str) -> list[str]:
    """ไฟล์หลัก + ภาพปก/ไฟล์เมตาชื่อเดียวกัน (เช่น clip.mp4 → clip.png, clip.jpg, clip.json)"""
    stem = os.path.splitext(rel)[0]
    out = [rel]
    for ext in COMPANION_EXT:
        c = stem + ext
        if c != rel and os.path.isfile(os.path.join(output_dir, c)):
            out.append(c)
    return out


def safe_output(output_dir: str, rel: str) -> str | None:
    """path จริงของไฟล์ ถ้าอยู่ใต้ outputs/ เท่านั้น (กัน ../ และ symlink ออกนอกโฟลเดอร์)"""
    if not rel or not isinstance(rel, str) or "\0" in rel or os.path.isabs(rel):
        return None
    root = os.path.realpath(output_dir)
    p = os.path.realpath(os.path.join(root, rel))
    if not p.startswith(root + os.sep) or os.path.basename(p).startswith(("_", ".")):
        return None   # กันไฟล์ระบบ เช่น _jobs.json
    return p


def delete_outputs(output_dir: str, rels: list[str]) -> dict:
    deleted, missing, refused = [], [], []
    for rel in rels:
        p = safe_output(output_dir, rel)
        if not p:
            refused.append(rel)
            continue
        try:
            os.remove(p)
            deleted.append(rel)
        except FileNotFoundError:
            missing.append(rel)
        except OSError:
            refused.append(rel)
    return {"deleted": deleted, "missing": missing, "refused": refused}


# ======================================================================= prompt chips
def chip_id(label: str) -> str:
    return "d:" + re.sub(r"\s+", " ", label.strip().lower())


class ChipStore:
    MAX_CUSTOM = 80

    def __init__(self, work_dir: str):
        self.path = os.path.join(work_dir, "prompt_chips.json")
        self.lock = threading.Lock()
        d = _read(self.path, {})
        self.usage = {k: v for k, v in (d.get("usage") or {}).items() if isinstance(v, dict)}
        self.custom = [c for c in (d.get("custom") or []) if isinstance(c, dict) and c.get("id")]
        self.hidden = set(d.get("hidden") or [])

    def _save(self):
        try:
            _write(self.path, {"usage": self.usage, "custom": self.custom, "hidden": sorted(self.hidden),
                               "updated_at": time.time()})
        except OSError:
            pass

    def state(self, defaults: list[dict]) -> dict:
        items = [{"id": chip_id(c["label"]), "label": c["label"], "text": c.get("text", c["label"]), "custom": False,
                  "order": i} for i, c in enumerate(defaults or []) if c.get("label")]
        items += [{**c, "custom": True, "order": 1000 + i} for i, c in enumerate(self.custom)]
        for c in items:
            u = self.usage.get(c["id"]) or {}
            c["usageCount"] = int(u.get("usageCount", 0))
            c["lastUsed"] = float(u.get("lastUsed", 0))
            c["hidden"] = c["id"] in self.hidden
        return {"chips": items, "hidden": len([c for c in items if c["hidden"]])}

    def use(self, cid: str, n: int = 1, at: float | None = None):
        with self.lock:
            u = self.usage.setdefault(cid, {"usageCount": 0, "lastUsed": 0})
            u["usageCount"] = int(u.get("usageCount", 0)) + max(1, int(n))
            u["lastUsed"] = max(float(u.get("lastUsed", 0)), at or time.time())
            self._save()

    def merge(self, usage: dict):
        """รวมสถิติจากเครื่องอื่น/localStorage: เอาค่ามากกว่าเสมอ (ไม่บวกซ้ำ)"""
        changed = False
        with self.lock:
            for cid, v in (usage or {}).items():
                if not isinstance(v, dict) or not isinstance(cid, str) or len(cid) > 120:
                    continue
                u = self.usage.setdefault(cid, {"usageCount": 0, "lastUsed": 0})
                n, t = int(v.get("usageCount", 0) or 0), float(v.get("lastUsed", 0) or 0)
                if n > u["usageCount"] or t > u["lastUsed"]:
                    u["usageCount"], u["lastUsed"] = max(n, u["usageCount"]), max(t, u["lastUsed"])
                    changed = True
            if changed:
                self._save()

    def add(self, label: str, text: str) -> dict:
        label, text = (label or "").strip()[:40], (text or "").strip()[:500]
        if not label or not text:
            raise ValueError("ใส่ชื่อปุ่มและข้อความ Prompt ก่อน")
        with self.lock:
            if len(self.custom) >= self.MAX_CUSTOM:
                raise ValueError(f"พรีเซตเพิ่มเองได้สูงสุด {self.MAX_CUSTOM} ปุ่ม")
            c = {"id": "c:" + uuid.uuid4().hex[:10], "label": label, "text": text, "created_at": time.time()}
            self.custom.append(c)
            self._save()
        return c

    def remove(self, cid: str) -> str:
        """พรีเซตที่เพิ่มเอง = ลบทิ้ง, ปุ่มเริ่มต้น = ซ่อน (คืนได้)"""
        with self.lock:
            if cid.startswith("c:"):
                before = len(self.custom)
                self.custom = [c for c in self.custom if c["id"] != cid]
                self.usage.pop(cid, None)
                self._save()
                return "deleted" if len(self.custom) < before else "missing"
            self.hidden.add(cid)
            self._save()
            return "hidden"

    def restore(self) -> int:
        with self.lock:
            n = len(self.hidden)
            self.hidden.clear()
            self._save()
        return n


# ======================================================================= studio log
class StudioLog:
    """log ของ Studio server / Backend API (เก็บ 2000 บรรทัด) รูปแบบเดียวกับ LogTail: (seq, level, text)"""

    def __init__(self, maxlen: int = 2000):
        self.lines = collections.deque(maxlen=maxlen)
        self.seq = 0
        self.lock = threading.Lock()

    def add(self, text: str, level: str = "info"):
        with self.lock:
            for ln in str(text).splitlines() or [""]:
                self.seq += 1
                self.lines.append((self.seq, level, f"[{datetime.now().strftime('%H:%M:%S')}] {ln}"))

    def since(self, seq: int, level: str = "all", limit: int = 400) -> list:
        with self.lock:
            out = [l for l in self.lines if l[0] > seq and (level == "all" or l[1] == level or
                                                             (level == "warn" and l[1] == "error"))]
        return out[-limit:]


# ======================================================================= story takes
_TAKE_STATUS = ("pending", "pass", "fail", "reject")


def _clean_rel(rel) -> str:
    """path ใต้ outputs/ แบบสัมพัทธ์เท่านั้น (ห้าม ../ หรือ path เต็ม)"""
    rel = str(rel or "").replace("\\", "/").strip()
    if not rel or rel.startswith("/") or re.match(r"^[A-Za-z]:", rel) or ".." in rel.split("/"):
        return ""
    return rel[:400]


class StoryTakes:
    """Take ของ Pro Storyboard → WORK_DIR/story_takes/{project}.json บน Drive (ไม่หายเมื่อเปลี่ยนเครื่อง/ล้างเบราว์เซอร์)

    ใช้ชื่อฟิลด์ชุดเดียวกับ takes[] ของ AutoFlow manifest ($defs.take): take_id = {shot_id}_a{attempt},
    attempt, file_path (ใต้ outputs/), seed, qc_status (pending / pass = Approved / reject), created_at
    และ selected_take_id ต่อช็อต เพื่อให้ต่อเข้ากับ AutoFlow ได้โดยไม่ต้องแปลงชื่อ"""
    MAX_SHOTS = 200
    MAX_TAKES = 50

    def __init__(self, work_dir: str):
        self.dir = os.path.join(work_dir, "story_takes")
        self.lock = threading.Lock()

    @staticmethod
    def project_key(name) -> str:
        return re.sub(r"[^\w\-]+", "_", str(name or "")).strip("_")[:80] or "story"

    def path(self, project) -> str:
        return os.path.join(self.dir, self.project_key(project) + ".json")

    def get(self, project) -> dict:
        doc = _read(self.path(project), {})
        return doc if doc.get("shots") is not None else {"project": self.project_key(project), "shots": []}

    @classmethod
    def clean(cls, project, shots) -> dict:
        out = []
        for i, s in enumerate((shots or [])[:cls.MAX_SHOTS]):
            if not isinstance(s, dict):
                continue
            sid = re.sub(r"[^\w\-]+", "", str(s.get("sid") or ""))[:40]
            if not sid:
                continue
            takes = []
            for t in (s.get("takes") or [])[-cls.MAX_TAKES:]:
                if not isinstance(t, dict):
                    continue
                fp = _clean_rel(t.get("file_path"))
                if not fp:
                    continue
                try:
                    attempt = max(1, int(t.get("attempt") or len(takes) + 1))
                except (TypeError, ValueError):
                    attempt = len(takes) + 1
                takes.append({
                    "take_id": str(t.get("take_id") or f"{sid}_a{attempt}")[:60], "attempt": attempt, "file_path": fp,
                    "upscaled_path": _clean_rel(t.get("upscaled_path")) or None,
                    "seed": t.get("seed") if isinstance(t.get("seed"), int) else None,
                    "qc_status": t.get("qc_status") if t.get("qc_status") in _TAKE_STATUS else "pending",
                    "created_at": str(t.get("created_at") or datetime.now().isoformat(timespec="seconds"))[:40],
                    "job_id": str(t.get("job_id") or "")[:20] or None,
                    "prompt": str(t.get("prompt") or "")[:4000],
                })
            ids = {t["take_id"] for t in takes}
            sel = s.get("selected_take_id")
            out.append({"shot_id": f"S{i + 1:02d}", "sid": sid, "prompt": str(s.get("prompt") or "")[:4000],
                        "approved": bool(s.get("approved")), "takes": takes,
                        "in_episode": s.get("in_episode") is not False,               # v3 P4: ปิด = ไม่รวมใน Export MP4
                        "ab": s.get("ab") if isinstance(s.get("ab"), bool) else None,  # v3 P4: 1 Take | 2 Takes (A/B) ต่อช็อต
                        "selected_take_id": sel if sel in ids else (takes[-1]["take_id"] if takes else None)})
        return {"project": cls.project_key(project), "updated_at": datetime.now().isoformat(timespec="seconds"),
                "shots": out}

    def put(self, project, shots) -> dict:
        doc = self.clean(project, shots)
        with self.lock:
            os.makedirs(self.dir, exist_ok=True)
            _write(self.path(project), doc)
        return doc
