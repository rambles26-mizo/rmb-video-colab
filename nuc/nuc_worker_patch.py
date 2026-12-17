"""
RMB AutoFlow · NUC worker patch: ซับไตเติล .ass อัตโนมัติ + Final QC ก่อน Gate 4

nuc_worker.py โหลดไฟล์นี้เองตอนเริ่ม (ถ้ามีไฟล์อยู่ข้างกัน) แล้วเรียก install() เพื่อเสียบ 2 จุดในงาน assemble:
  1) subtitle_filter : ถ้า manifest.settings.subtitle_enabled (หรือ storyboard.subtitle_enabled) เป็น true
     สร้าง 06_Final/subtitles.ass จากเนื้อร้อง (VOCAL) / บทพูด (DIALOGUE) ตามช่วง audio_in_s–audio_out_s
     แล้วฝังลงภาพด้วยฟิลเตอร์ ass ของ FFmpeg ในการเข้ารหัสรอบเดียวกัน (ไม่เข้ารหัสซ้ำ)
  2) final_qc        : ตรวจไฟล์ตัวเต็มด้วย ffprobe (ความยาวภาพ/เสียง, จำนวนเฟรม), blackdetect (ภาพดำ) และ volumedetect
     (เสียงแตก/เบาเกิน) ผลเก็บใน manifest.final_qc ให้ n8n แสดงบนการ์ด Gate 4

ใช้แยกได้:  python nuc_worker_patch.py qc FINAL.mp4 [--frames 2919] [--no-audio]
           python nuc_worker_patch.py ass manifest.json storyboard.json out.ass [--audio-map audio_map.json]
"""
from __future__ import annotations

import json
import re
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

PATCH_VERSION = "1.1.0"
FPS = 24
TZ_BKK = timezone(timedelta(hours=7))

# เกณฑ์ Final QC
DURATION_TOL_S = 0.05        # ภาพกับเสียงต่างกันได้ไม่เกิน ~1 เฟรม
DURATION_FAIL_S = 0.5
BLACK_MIN_S = 0.5            # blackdetect d=
BLACK_PIX_TH = 0.10
BLACK_FAIL_TOTAL_S = 2.0
CLIP_DB = -0.1               # max_volume สูงกว่านี้ = เสียงแตก
QUIET_DB = -35.0             # mean_volume ต่ำกว่านี้ = เบาเกิน
FADE_IN_IGNORE_S = 0.6       # ภาพดำช่วง fade_in ต้นเรื่องไม่นับ


def now_iso() -> str:
    return datetime.now(TZ_BKK).replace(microsecond=0).isoformat()


# ============================================================================= ซับไตเติล .ass
def _ass_time(t: float) -> str:
    t = max(0.0, t)
    cs = int(round(t * 100))
    h, cs = divmod(cs, 360000)
    m, cs = divmod(cs, 6000)
    s, cs = divmod(cs, 100)
    return f"{h}:{m:02d}:{s:02d}.{cs:02d}"


def _ass_text(text: str, max_chars: int) -> str:
    """ล้างอักขระพิเศษของ ASS แล้วตัดบรรทัดยาว (ภาษาไทยไม่มีช่องว่างระหว่างคำ: ตัดที่ช่องว่างถ้ามี ไม่งั้นให้ libass ตัดเอง)"""
    t = re.sub(r"\s+", " ", str(text)).strip().replace("{", "(").replace("}", ")").replace("\\", "/")
    if len(t) <= max_chars or " " not in t:
        return t
    words, lines, cur = t.split(" "), [], ""
    for w in words:
        if cur and len(cur) + 1 + len(w) > max_chars:
            lines.append(cur)
            cur = w
        else:
            cur = f"{cur} {w}".strip()
    lines.append(cur)
    return "\\N".join(lines[:2]) if len(lines) <= 2 else "\\N".join([lines[0], " ".join(lines[1:])])


def subtitle_events(manifest: dict, storyboard: dict | None, audio_map: dict | None = None) -> list[dict]:
    """รายการ {start_s, end_s, text, shot_id} เรียงตามเวลา
    - VOCAL: ถ้า audio_map มีเนื้อร้องพร้อมเวลา (Gemini + NUC) ใช้เวลาเนื้อร้องจริงที่อยู่ในช่วงช็อต ไม่งั้นใช้ทั้งช่วงช็อต
    - DIALOGUE: เริ่ม audio_in_s + 0.12 (lead-in ของ build_voice_master) จบตาม est_seconds ไม่เกิน audio_out_s
    - subtitle_text ใน storyboard ใช้แทนข้อความเดิม (ใส่ "" เพื่อปิดซับของช็อตนั้น)"""
    sb_shots = {s["shot_id"]: s for s in (storyboard or {}).get("shots", [])}
    lines = ((audio_map or {}).get("analysis") or {}).get("lyrics_lines") or []
    out: list[dict] = []
    for s in manifest.get("shots", []):
        sb = sb_shots.get(s["shot_id"], {})
        t_in, t_out = float(s["timing"]["audio_in_s"]), float(s["timing"]["audio_out_s"])
        custom = sb.get("subtitle_text")
        if custom == "":
            continue
        label = s.get("label") or sb.get("label")
        if label == "VOCAL":
            if custom is None and lines:
                for ln in lines:
                    a, b = max(t_in, float(ln["start_s"])), min(t_out, float(ln["end_s"]))
                    if b - a >= 0.25:
                        out.append({"start_s": a, "end_s": b, "text": ln["text"], "shot_id": s["shot_id"]})
                continue
            text = custom or sb.get("lyrics")
            if text and text != "(ฮัมเพลง)":
                out.append({"start_s": t_in, "end_s": t_out, "text": text, "shot_id": s["shot_id"]})
        elif label == "DIALOGUE":
            d = sb.get("dialogue") or {}
            text = custom or d.get("line")
            if text:
                start = t_in + 0.12
                end = min(t_out, start + float(d.get("est_seconds") or (t_out - t_in)) + 0.4)
                out.append({"start_s": start, "end_s": max(end, start + 0.8), "text": text, "shot_id": s["shot_id"]})
        elif custom:
            out.append({"start_s": t_in, "end_s": t_out, "text": custom, "shot_id": s["shot_id"]})
    out.sort(key=lambda e: e["start_s"])
    merged: list[dict] = []
    for e in out:  # ข้อความเดียวกันต่อกัน (เนื้อร้องข้ามช็อต) รวมเป็นบรรทัดเดียว
        if merged and merged[-1]["text"] == e["text"] and e["start_s"] - merged[-1]["end_s"] < 0.15:
            merged[-1]["end_s"] = max(merged[-1]["end_s"], e["end_s"])
        else:
            merged.append(dict(e))
    for i in range(len(merged) - 1):  # ไม่ให้ซ้อนกัน
        merged[i]["end_s"] = min(merged[i]["end_s"], merged[i + 1]["start_s"] - 0.02)
    return [e for e in merged if e["end_s"] - e["start_s"] >= 0.2]


def build_ass(events: list[dict], width: int, height: int, font: str = "Noto Sans Thai") -> str:
    portrait = height > width
    size = round(height * (0.034 if portrait else 0.05))
    margin_v = round(height * (0.12 if portrait else 0.07))
    max_chars = 22 if portrait else 42
    head = [
        "[Script Info]", "; RMB AutoFlow subtitles (nuc_worker_patch.py)", "ScriptType: v4.00+", "WrapStyle: 0",
        "ScaledBorderAndShadow: yes", f"PlayResX: {width}", f"PlayResY: {height}", "YCbCr Matrix: TV.709", "",
        "[V4+ Styles]",
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, "
        "StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
        f"Style: RMB,{font},{size},&H00FFFFFF,&H00FFFFFF,&H00101010,&H80000000,0,0,0,0,100,100,0,0,1,"
        f"{max(2, size // 14)},{max(1, size // 28)},2,{round(width * 0.06)},{round(width * 0.06)},{margin_v},1",
        "", "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ]
    body = [f"Dialogue: 0,{_ass_time(e['start_s'])},{_ass_time(e['end_s'])},RMB,,0,0,0,,{{\\fad(120,120)}}{_ass_text(e['text'], max_chars)}"
            for e in events]
    return "\n".join(head + body) + "\n"


def _ffmpeg_filter_path(p: Path) -> str:
    return str(p).replace("\\", "/").replace(":", "\\:").replace("'", "\\'")


# ============================================================================= Final QC
def _run(cmd: list[str], timeout: int = 3600) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)


def final_qc(path: Path, *, expected_frames: int | None = None, audio_expected: bool = True, subtitles: bool = False,
             shots: list[dict] | None = None, ffmpeg: str = "ffmpeg", ffprobe: str = "ffprobe") -> dict:
    """ตรวจไฟล์ตัวเต็ม คืน dict ตาม manifest.final_qc"""
    issues: list[dict] = []
    p = _run([ffprobe, "-v", "error", "-print_format", "json", "-show_streams", "-show_format", str(path)], 300)
    if p.returncode != 0:
        raise RuntimeError("ffprobe: " + p.stderr[-500:])
    info = json.loads(p.stdout)
    v = next((s for s in info["streams"] if s.get("codec_type") == "video"), None)
    a = next((s for s in info["streams"] if s.get("codec_type") == "audio"), None)
    num, den = ((v or {}).get("avg_frame_rate") or "24/1").split("/")
    fps = float(num) / float(den) if float(den) else FPS
    frames = int((v or {}).get("nb_frames") or 0) or int(round(float((v or {}).get("duration") or 0) * fps))
    video_s = round(frames / fps if frames else float((v or {}).get("duration") or 0), 3)
    audio_s = round(float(a.get("duration") or info["format"].get("duration") or 0), 3) if a else None
    delta = round(audio_s - video_s, 3) if audio_s is not None else None
    if expected_frames is not None and abs(frames - expected_frames) > 1:
        issues.append({"code": "FRAME_COUNT", "severity": "fail", "message_th": f"มี {frames} เฟรม แต่ควรเป็น {expected_frames}"})
    if audio_expected and a is None:
        issues.append({"code": "NO_AUDIO", "severity": "fail", "message_th": "ไฟล์ตัวเต็มไม่มีเสียง"})
    if delta is not None and abs(delta) > DURATION_TOL_S:
        issues.append({"code": "DURATION_MISMATCH", "severity": "fail" if abs(delta) > DURATION_FAIL_S else "warn",
                       "message_th": f"ความยาวเสียง {audio_s}s ต่างจากภาพ {video_s}s ({delta:+.3f}s)"})
    # ภาพดำ
    p = _run([ffmpeg, "-hide_banner", "-nostats", "-i", str(path), "-vf", f"blackdetect=d={BLACK_MIN_S}:pix_th={BLACK_PIX_TH}",
              "-an", "-f", "null", "-"])
    blacks = []
    starts = [(s["shot_id"], float(s["timing"]["audio_in_s"])) for s in (shots or [])]
    for m in re.finditer(r"black_start:([\d.]+)\s+black_end:([\d.]+)", p.stderr):
        b0, b1 = float(m.group(1)), float(m.group(2))
        if b0 < 0.05 and b1 <= FADE_IN_IGNORE_S:
            continue
        sid = None
        for s_id, t in starts:
            if t <= b0 + 1e-3:
                sid = s_id
        blacks.append({"start_s": round(b0, 3), "end_s": round(b1, 3), "shot_id": sid})
    if blacks:
        total = sum(b["end_s"] - b["start_s"] for b in blacks)
        where = ", ".join(f"{b['shot_id'] or '-'} {b['start_s']:.1f}s" for b in blacks[:5])
        issues.append({"code": "BLACK_FRAMES", "severity": "fail" if total > BLACK_FAIL_TOTAL_S else "warn",
                       "message_th": f"พบภาพดำ {len(blacks)} ช่วง รวม {total:.1f}s ({where})"})
    # ระดับเสียง
    mean_db = max_db = None
    if a is not None:
        p = _run([ffmpeg, "-hide_banner", "-nostats", "-i", str(path), "-vn", "-af", "volumedetect", "-f", "null", "-"])
        mm = re.search(r"mean_volume:\s*(-?[\d.]+|-inf) dB", p.stderr)
        mx = re.search(r"max_volume:\s*(-?[\d.]+|-inf) dB", p.stderr)
        mean_db = None if not mm or mm.group(1) == "-inf" else float(mm.group(1))
        max_db = None if not mx or mx.group(1) == "-inf" else float(mx.group(1))
        if max_db is not None and max_db >= CLIP_DB:
            issues.append({"code": "CLIPPING", "severity": "warn", "message_th": f"เสียงพีค {max_db} dB อาจแตก (ควรต่ำกว่า {CLIP_DB} dB)"})
        if mean_db is None or mean_db < QUIET_DB:
            issues.append({"code": "TOO_QUIET", "severity": "warn" if mean_db is not None else "fail",
                           "message_th": f"เสียงเฉลี่ย {mean_db if mean_db is not None else '-inf'} dB เบาเกิน"})
    status = "failed" if any(i["severity"] == "fail" for i in issues) else ("warn" if issues else "passed")
    return {"status": status, "checked_at": now_iso(), "video_s": video_s, "audio_s": audio_s, "delta_s": delta, "frames": frames,
            "black_segments": blacks[:50], "mean_volume_db": mean_db, "max_volume_db": max_db, "subtitles": bool(subtitles),
            "issues": issues[:30]}


# ============================================================================= เสียบเข้ากับ Worker ของ nuc_worker.py
def install(worker_cls: Any, ns: dict) -> None:
    """ns = globals() ของ nuc_worker (ใช้ JobError, log) เพื่อไม่ต้อง import nuc_worker ซ้ำ"""
    JobError = ns["JobError"]
    log = ns["log"]

    def subtitle_filter(self, pid: str, m: dict, sb: dict, width: int, height: int, tmp: Path):
        enabled = bool(m.get("settings", {}).get("subtitle_enabled") or sb.get("subtitle_enabled"))
        if not enabled:
            return None
        am = None
        am_path = self.drive.abs(pid, "02_Storyboard/audio_map.json")
        if am_path.is_file():
            try:
                am = self.drive.read_json(am_path)
            except (OSError, ValueError):
                am = None
        events = subtitle_events(m, sb, am)
        if not events:
            log.warning("เปิดซับไว้แต่ไม่มีเนื้อร้อง/บทพูดให้ทำซับ (%s)", pid)
            return None
        local = tmp / "subtitles.ass"
        local.write_text(build_ass(events, width, height, ns.get("SUBTITLE_FONT", "Noto Sans Thai")), encoding="utf-8")
        self.drive.copy_atomic(local, self.drive.abs(pid, "06_Final/subtitles.ass"))
        flt = f"ass=filename='{_ffmpeg_filter_path(local)}'"
        fonts = getattr(self.cfg, "subtitle_fonts_dir", "") or ""
        if fonts and Path(fonts).is_dir():
            flt += f":fontsdir='{_ffmpeg_filter_path(Path(fonts))}'"
        return flt, "06_Final/subtitles.ass", len(events)

    def run_hooks(self, pid: str, m: dict, video: Path, scope: str = "final", shot: dict | None = None):
        """post_render_hooks ตาม nuc/config.yaml คืน (verdict ของเทค, notes, results)"""
        try:
            import hooks as _hooks  # nuc/hooks/
        except ImportError as e:  # pragma: no cover
            log.warning("โหลด nuc/hooks ไม่ได้: %s", e)
            return "pending", [], []
        sb = None
        sb_path = self.drive.abs(pid, "02_Storyboard/storyboard.json")
        if sb_path.is_file():
            try:
                sb = self.drive.read_json(sb_path)
            except (OSError, ValueError):
                sb = None
        expected = [e for e in subtitle_events(m, sb, None)]
        if scope == "take" and shot is not None:
            t0 = float(shot["timing"]["audio_in_s"])
            expected = [dict(e, start_s=e["start_s"] - t0, end_s=e["end_s"] - t0) for e in expected if e["shot_id"] == shot["shot_id"]]
        names = list(getattr(self.cfg, "post_render_hooks", []) or [])
        hook_cfg = getattr(self.cfg, "hooks", {}) or {}
        results = []
        for name in names:
            settings = dict(hook_cfg.get(name) or hook_cfg.get(name.split(":")[-1]) or {})
            ctx = _hooks.HookContext(scope=scope, project_id=pid, video_path=Path(video), manifest=m, ffmpeg=self.cfg.ffmpeg,
                                     ffprobe=self.cfg.ffprobe, settings=settings, expected_lines=expected,
                                     shot_starts=[(s["shot_id"], float(s["timing"]["audio_in_s"])) for s in m.get("shots", [])],
                                     shot_id=shot["shot_id"] if shot else None)
            results += _hooks.run_post_render_hooks(ctx, [name], getattr(self.cfg, "features", {}) or {})
        verdict, notes = _hooks.take_verdict(results)
        return verdict, notes, results

    def run_final_qc(self, pid: str, m: dict, out_local: Path, total_frames: int, subtitles: bool) -> dict:
        try:
            qc = final_qc(out_local, expected_frames=total_frames, audio_expected=m["settings"]["audio_source"] != "none",
                          subtitles=subtitles, shots=m.get("shots"), ffmpeg=self.cfg.ffmpeg, ffprobe=self.cfg.ffprobe)
        except (RuntimeError, OSError, subprocess.SubprocessError) as e:
            raise JobError("FFPROBE", f"Final QC ล้ม: {e}") from e
        names = list(getattr(self.cfg, "post_render_hooks", []) or [])
        if not names:
            return qc
        import hooks as _hooks
        _, _, results = self.run_hooks(pid, m, out_local, scope="final")
        return _hooks.merge_into_qc(qc, results)

    worker_cls.subtitle_filter = subtitle_filter
    worker_cls.run_final_qc = run_final_qc
    worker_cls.run_hooks = run_hooks
    worker_cls.patch_version = PATCH_VERSION


# ============================================================================= CLI
def _main(argv: list[str]) -> int:
    if len(argv) >= 2 and argv[0] == "qc":
        frames = int(argv[argv.index("--frames") + 1]) if "--frames" in argv else None
        print(json.dumps(final_qc(Path(argv[1]), expected_frames=frames, audio_expected="--no-audio" not in argv), ensure_ascii=False, indent=2))
        return 0
    if len(argv) >= 4 and argv[0] == "ass":
        m = json.loads(Path(argv[1]).read_text(encoding="utf-8"))
        sb = json.loads(Path(argv[2]).read_text(encoding="utf-8"))
        am = json.loads(Path(argv[argv.index("--audio-map") + 1]).read_text(encoding="utf-8")) if "--audio-map" in argv else None
        portrait = m["settings"]["aspect"] == "9:16"
        Path(argv[3]).write_text(build_ass(subtitle_events(m, sb, am), 1080 if portrait else 1920, 1920 if portrait else 1080), encoding="utf-8")
        print(argv[3])
        return 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(_main(sys.argv[1:]))
