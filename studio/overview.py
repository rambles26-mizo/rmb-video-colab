"""RMB Studio v3 · P3 Command Center: สรุปภาพรวมสำหรับหน้า Home (อ่านอย่างเดียว ไม่เขียนไฟล์ใด ๆ)

- โปรเจกต์ AutoFlow จาก Drive: <RMB_AutoFlow>/Projects/<id>/manifest.json → stage จริง → ขั้น 1–5 + สถานะ Gate + จำนวนช็อตตามสถานะ
- Automate Flow (job_manifest.json) → ขั้น 1–5 + กล่องรออนุมัติ (ช็อตที่ draft_done)
ไฟล์นี้ไม่ import server / jobs / Broker / worker (ทดสอบแยกได้)
"""
from __future__ import annotations

import glob
import json
import os

# stage ของ AutoFlow (docs/autoflow/schemas/manifest.schema.json) → (ขั้น 1–5, สถานะ)
# ขั้น: 1 วางแผน · 2 ภาพ/เสียงอ้างอิง · 3 ตัวร่าง · 4 อัพสเกล · 5 ไฟล์จบ
# สถานะ: active กำลังทำ · wait รอคุณตรวจ (Gate) · done · fail · idle
STAGE_STEP = {
    "intake": (1, "active"), "audio_analysis": (1, "active"), "storyboard_writing": (1, "active"),
    "gate1_storyboard": (1, "wait"),
    "voice_tts": (2, "active"), "audio_slicing": (2, "active"), "references": (2, "active"),
    "gate2_references": (2, "wait"),
    "drafting": (3, "active"), "gate3_drafts": (3, "wait"),
    "upscaling": (4, "active"),
    "assembling": (5, "active"), "gate4_final": (5, "wait"), "cleanup": (5, "active"),
    "done": (5, "done"),
}
TERMINAL = {"paused": "idle", "failed": "fail", "cancelled": "fail"}
SHOT_STATUSES = ("pending_draft", "rendering_draft", "review", "pending_upscale", "upscaling", "done", "failed")


def step_of_stage(stage: str | None, history: list | None = None) -> tuple[int, str]:
    """stage → (ขั้น, สถานะ) · paused / failed / cancelled ใช้ขั้นล่าสุดก่อนหน้าจาก stage_history"""
    if stage in STAGE_STEP:
        return STAGE_STEP[stage]
    if stage in TERMINAL:
        for h in reversed(history or []):
            prev = (h or {}).get("stage")
            if prev in STAGE_STEP and prev != "done":
                return STAGE_STEP[prev][0], TERMINAL[stage]
        return 1, TERMINAL[stage]
    return 1, "idle"


def _read(path: str) -> dict | None:
    try:
        with open(path, encoding="utf-8") as fh:
            d = json.load(fh)
        return d if isinstance(d, dict) else None
    except (OSError, ValueError):
        return None


def autoflow_project(m: dict) -> dict:
    """manifest.json ของ AutoFlow → สรุปสั้นสำหรับการ์ดโปรเจกต์"""
    stage = m.get("stage")
    step, state = step_of_stage(stage, m.get("stage_history"))
    counts = {k: 0 for k in SHOT_STATUSES}
    shots = [s for s in (m.get("shots") or []) if isinstance(s, dict)]
    for s in shots:
        if s.get("status") in counts:
            counts[s["status"]] += 1
    gate = (m.get("gates") or {}).get(stage) if stage and stage.startswith("gate") else None
    err = m.get("error") if isinstance(m.get("error"), dict) else None
    return {
        "project_id": m.get("project_id"), "title": m.get("title") or m.get("project_id"), "mode": m.get("mode"),
        "stage": stage, "step": step, "state": state, "updated_at": m.get("updated_at"),
        "gate": {"name": stage, "status": gate.get("status"), "round": gate.get("round"), "sent_at": gate.get("sent_at")}
        if isinstance(gate, dict) else None,
        "shots": {"total": len(shots), "states": counts},
        "review": [s.get("shot_id") for s in shots if s.get("status") == "review"][:60],
        "error": (err or {}).get("message", "")[:300] if err else None,
    }


def autoflow_projects(root: str | None, limit: int = 30) -> list[dict]:
    """อ่าน Projects/*/manifest.json (ใหม่สุดก่อน ตามเวลาแก้ไขไฟล์) · ไฟล์เสีย = ข้าม"""
    if not root or not os.path.isdir(os.path.join(root, "Projects")):
        return []
    files = glob.glob(os.path.join(root, "Projects", "*", "manifest.json"))
    files.sort(key=lambda f: os.path.getmtime(f) if os.path.exists(f) else 0, reverse=True)
    out = []
    for f in files[:limit]:
        m = _read(f)
        if m and m.get("project_id"):
            out.append(autoflow_project(m))
    return out


def pipeline_inbox(m: dict, limit: int = 60) -> list[dict]:
    """ช็อตของ Automate Flow ที่ตัวร่างเสร็จแล้วรอตรวจ (draft_done) + ช็อตที่อนุมัติแล้วแต่ยังไม่อัพสเกล"""
    cs = (m.get("checkpoints") or {}).get("shots") or {}
    out = []
    for s in sorted(m.get("shots") or [], key=lambda x: x.get("order", 0)):
        c = cs.get(s.get("shot_id")) or {}
        if c.get("state") in ("draft_done", "approved") and c.get("draft_path"):
            out.append({"shot_id": s["shot_id"], "state": c["state"], "draft_path": c["draft_path"],
                        "prompt": str(s.get("prompt", ""))[:240], "duration_sec": s.get("duration_sec")})
        if len(out) >= limit:
            break
    return out
