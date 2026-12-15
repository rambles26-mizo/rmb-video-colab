"""RMB AutoFlow · NUC · post_render_hooks (ช่องเสียบด่านตรวจคุณภาพเสริม)

ทุก hook เป็นฟังก์ชัน ``hook(ctx: HookContext) -> HookResult`` ลงทะเบียนด้วย ``@register("ชื่อ", flag="enable_...")``
- เรียงลำดับและเลือกใช้จาก ``post_render_hooks`` ใน nuc/config.yaml
- hook ที่ Feature Flag ปิดอยู่ = skipped (ค่าเริ่มต้นปิดทั้งหมด)
- hook ล้ม (exception) = status "error" + issue HOOK_ERROR ระดับ warn ไม่ทำให้งานหลัก (assemble / take_qc) ล้ม
- ปลั๊กอินเพิ่มเอง: วางไฟล์ใน nuc/hooks/ แล้วใส่ "ชื่อโมดูล:ฟังก์ชัน" ใน post_render_hooks
  ฟังก์ชันรับ HookContext และคืน HookResult (หรือ dict ที่มีคีย์เดียวกัน)

ไม่ import ไลบรารีหนักตอนโหลด: faster-whisper โหลดเฉพาะตอนเปิด enable_asr_qc
"""
from __future__ import annotations

import importlib
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

HOOK_STATUSES = ("passed", "warn", "failed", "skipped", "error")
SEVERITY_FOR = {"warn": "warn", "failed": "fail"}


@dataclass
class HookContext:
    """ข้อมูลที่ hook ได้รับ (scope = "final" ไฟล์ตัวเต็ม / "take" ตัวร่าง 1 เทค)"""
    scope: str
    project_id: str
    video_path: Path
    manifest: dict
    ffmpeg: str = "ffmpeg"
    ffprobe: str = "ffprobe"
    settings: dict = field(default_factory=dict)     # hooks.<ชื่อ> ใน config.yaml
    expected_lines: list = field(default_factory=list)  # [{shot_id, start_s, end_s, text}] เนื้อร้อง/บทพูดที่ควรได้ยิน
    shot_starts: list = field(default_factory=list)     # [(shot_id, start_s)] ใช้บอกว่าปัญหาอยู่ช็อตไหน
    shot_id: str | None = None                           # scope = take

    def shot_at(self, t: float) -> str | None:
        if self.shot_id:
            return self.shot_id
        sid = None
        for s_id, st in self.shot_starts:
            if st <= t + 1e-3:
                sid = s_id
        return sid


@dataclass
class HookResult:
    name: str
    status: str = "passed"
    issues: list = field(default_factory=list)       # [{code, severity: warn|fail, message_th, shot_id?}]
    metrics: dict = field(default_factory=dict)
    message_th: str | None = None
    duration_s: float | None = None

    def summary(self) -> dict:
        return {"name": self.name, "status": self.status, "duration_s": self.duration_s,
                "message_th": (self.message_th or None) and self.message_th[:300], "metrics": self.metrics}


@dataclass
class _Hook:
    name: str
    fn: Callable[[HookContext], Any]
    flag: str | None


REGISTRY: dict[str, _Hook] = {}


def register(name: str, flag: str | None = None):
    def deco(fn):
        REGISTRY[name] = _Hook(name, fn, flag)
        return fn
    return deco


def _resolve(spec: str) -> _Hook | None:
    if spec in REGISTRY:
        return REGISTRY[spec]
    if ":" in spec:
        mod, fn = spec.split(":", 1)
        m = importlib.import_module(mod if "." in mod else f"{__name__}.{mod}")
        return _Hook(spec, getattr(m, fn), getattr(m, "FLAG", None))
    return None


def _as_result(name: str, out: Any) -> HookResult:
    if isinstance(out, HookResult):
        return out
    if isinstance(out, dict):
        return HookResult(name=name, status=out.get("status", "passed"), issues=list(out.get("issues") or []),
                          metrics=dict(out.get("metrics") or {}), message_th=out.get("message_th"))
    return HookResult(name=name, status="passed")


def run_post_render_hooks(ctx: HookContext, names: list[str], features: dict) -> list[HookResult]:
    """รัน hook ตามลำดับ คืนผลทุกตัว (รวม skipped) ไม่โยน exception ออกไป"""
    results: list[HookResult] = []
    for spec in names or []:
        t0 = time.time()
        try:
            h = _resolve(spec)
        except Exception as e:  # noqa: BLE001  ปลั๊กอิน import ไม่ได้
            results.append(HookResult(spec, "error", [{"code": "HOOK_ERROR", "severity": "warn",
                                                       "message_th": f"โหลด hook {spec} ไม่ได้: {e}"[:300]}]))
            continue
        if h is None:
            results.append(HookResult(spec, "error", [{"code": "HOOK_ERROR", "severity": "warn",
                                                       "message_th": f"ไม่รู้จัก hook {spec}"}]))
            continue
        if h.flag and not features.get(h.flag, False):
            results.append(HookResult(h.name, "skipped", message_th=f"ปิดอยู่ ({h.flag}: false)"))
            continue
        try:
            r = _as_result(h.name, h.fn(ctx))
        except Exception as e:  # noqa: BLE001
            r = HookResult(h.name, "error", [{"code": "HOOK_ERROR", "severity": "warn",
                                               "message_th": f"hook {h.name} ล้ม: {type(e).__name__}: {e}"[:300]}])
        if r.status not in HOOK_STATUSES:
            r.status = "error"
        r.duration_s = round(time.time() - t0, 3)
        for i in r.issues:
            i.setdefault("hook", h.name)
        results.append(r)
    return results


def merge_into_qc(qc: dict, results: list[HookResult], max_issues: int = 30) -> dict:
    """รวมผล hook เข้ากับ final_qc: issues ต่อท้าย, hooks = สรุปรายตัว, status คำนวณใหม่"""
    qc = dict(qc)
    issues = list(qc.get("issues") or [])
    for r in results:
        for i in r.issues:
            issues.append({k: i[k] for k in ("code", "severity", "message_th", "hook", "shot_id") if k in i})
    qc["issues"] = issues[:max_issues]
    qc["hooks"] = [r.summary() for r in results][:20]
    if any(i["severity"] == "fail" for i in qc["issues"]):
        qc["status"] = "failed"
    elif qc["issues"]:
        qc["status"] = "warn"
    return qc


def take_verdict(results: list[HookResult]) -> tuple[str, list[str]]:
    """สรุปผลของเทค: fail ถ้ามี issue ระดับ fail, pass ถ้ามี hook รันจริงอย่างน้อย 1 ตัว, pending ถ้าทุกตัวถูกข้าม"""
    notes = [f"{r.name}: {i['message_th']}"[:300] for r in results for i in r.issues]
    ran = [r for r in results if r.status not in ("skipped",)]
    if any(i.get("severity") == "fail" for r in results for i in r.issues):
        return "fail", notes
    return ("pass" if ran else "pending"), notes


# hook ในตัว (ลงทะเบียนตอน import)
from . import audio_spike, asr_qc  # noqa: E402,F401
