"""post_render_hook: RMS Audio Spike Check (Feature Flag: enable_audio_spike_check)

ถอดเสียงด้วย ffmpeg เป็น PCM mono 48 kHz แล้วคำนวณ RMS เป็นช่วง ๆ (window_ms)
ช่วงที่ RMS กระโดดเกินค่ามัธยฐานรอบข้าง jump_db และดังกว่า min_level_db = เสียงกระชาก/ป๊อป
ใช้แค่ numpy + ffmpeg (ไม่มีไลบรารีเพิ่ม)
"""
from __future__ import annotations

import subprocess

import numpy as np

from . import HookContext, HookResult, register

SR = 48000


def rms_db(samples: np.ndarray, window: int) -> np.ndarray:
    n = len(samples) // window
    if n == 0:
        return np.zeros(0, dtype=np.float32)
    x = samples[: n * window].reshape(n, window).astype(np.float64)
    rms = np.sqrt(np.mean(x * x, axis=1))
    return (20 * np.log10(np.maximum(rms, 1e-9))).astype(np.float32)


def find_spikes(db: np.ndarray, jump_db: float, min_level_db: float, ctx_windows: int = 10) -> list[int]:
    """index ของช่วงที่ดังกว่ามัธยฐานรอบข้าง (ไม่นับตัวเอง) เกิน jump_db"""
    out = []
    for i in range(len(db)):
        if db[i] < min_level_db:
            continue
        lo, hi = max(0, i - ctx_windows), min(len(db), i + ctx_windows + 1)
        around = np.concatenate([db[lo:i], db[i + 1:hi]])
        if len(around) == 0:
            continue
        if db[i] - float(np.median(around)) >= jump_db:
            out.append(i)
    return out


def decode_mono(path, ffmpeg: str) -> np.ndarray | None:
    p = subprocess.run([ffmpeg, "-hide_banner", "-nostats", "-loglevel", "error", "-i", str(path), "-vn", "-ac", "1",
                        "-ar", str(SR), "-f", "s16le", "-"], capture_output=True, timeout=1800)
    if p.returncode != 0 or not p.stdout:
        return None
    return np.frombuffer(p.stdout, dtype=np.int16).astype(np.float32) / 32768.0


@register("audio_spike_check", flag="enable_audio_spike_check")
def audio_spike_check(ctx: HookContext) -> HookResult:
    st = ctx.settings or {}
    window = max(1, int(SR * float(st.get("window_ms", 50)) / 1000))
    jump = float(st.get("jump_db", 18))
    floor = float(st.get("min_level_db", -12))
    max_issues = int(st.get("max_issues", 5))
    x = decode_mono(ctx.video_path, ctx.ffmpeg)
    if x is None or len(x) == 0:
        return HookResult("audio_spike_check", "skipped", message_th="ไฟล์ไม่มีเสียง")
    db = rms_db(x, window)
    idx = find_spikes(db, jump, floor)
    # รวมช่วงติดกันเป็นเหตุการณ์เดียว
    events: list[list[int]] = []
    for i in idx:
        if events and i - events[-1][-1] <= 2:
            events[-1].append(i)
        else:
            events.append([i])
    win_s = window / SR
    issues = []
    for ev in events[:max_issues]:
        t = ev[0] * win_s
        peak = float(db[ev].max())
        issues.append({"code": "AUDIO_SPIKE", "severity": "warn", "shot_id": ctx.shot_at(t),
                       "message_th": f"เสียงกระชากที่ {t:.2f}s ({peak:.1f} dBFS) ช็อต {ctx.shot_at(t) or '-'}"})
    return HookResult("audio_spike_check", "warn" if issues else "passed", issues,
                      metrics={"spikes": len(events), "max_rms_db": round(float(db.max()), 2) if len(db) else None,
                               "windows": int(len(db))})
