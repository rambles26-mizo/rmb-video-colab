"""⇆ Before / After Pro · v3 P6.7: สูตร (recipe) ของไฟล์ผลงาน + เทียบค่า + Export วิดีโอเทียบด้วย FFmpeg บน CPU

recipe_for(job, rel, reg) อ่านจากประวัติงาน (request ของคิวงาน) · ไม่มีประวัติ = ใช้ stats (preset) + ขนาดไฟล์จริง
badge(recipe) = "steps 4 | res_multistep | MiniMax H3 Ref2VA | 864x480 | seed 5"
ฟังก์ชันด้านบนเป็นฟังก์ชันล้วน ทดสอบได้โดยไม่ต้องมี ComfyUI
"""
from __future__ import annotations

import os
import re
import subprocess
import tempfile
import uuid

DIFF_KEYS = ("model", "preset", "steps", "sampler", "scheduler", "resolution", "seed", "fps", "seconds", "upscale",
             "turbo", "prompt")
FONTS = ("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
         "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf", "/usr/share/fonts/truetype/freefont/FreeSans.ttf")


def _rel(item) -> str:
    if not item:
        return ""
    if isinstance(item, str):
        return item
    return "/".join(x for x in (item.get("subfolder"), item.get("filename")) if x)


def short_model(label: str) -> str:
    """ป้ายสั้นของ preset: "MiniMax H3 Ref2VA · Singularity V2 + LoRA 4-step ★" → "MiniMax H3 Ref2VA" """
    s = re.split(r"\s+·\s+", str(label or ""))[0].strip(" ★")
    return s[:40]


def find_job(jobs: dict, rel: str):
    """งานที่สร้างไฟล์นี้ → (job, ลำดับผล, ชนิด "file" | "upscaled" | "full") หรือ None"""
    for j in jobs.values():
        for k, r in enumerate(j.get("results") or []):
            for key in ("upscaled", "file"):
                if r.get(key) and _rel(r[key]) == rel:
                    if j.get("mode") == "upscale" and key == "file":
                        continue        # ไฟล์ต้นฉบับที่ถูกส่งมาอัพสเกล ไม่ใช่ผลของงานนี้
                    return j, k, key
        if j.get("full") and _rel(j["full"]) == rel:
            return j, 0, "full"
    return None


def recipe_for(jobs: dict, rel: str, reg: dict, depth: int = 0) -> dict:
    """สูตรของไฟล์: preset / model / steps / sampler / scheduler / seed / prompt / turbo / upscale (+ job id ไว้ดึงค่ากลับ)"""
    out = {"file": rel, "job": None, "preset": None, "model": None, "steps": None, "sampler": None, "scheduler": None,
           "seed": None, "prompt": None, "turbo": None, "upscale": None, "source": None, "rerunnable": False}
    hit = find_job(jobs, rel)
    if not hit:
        return out
    j, k, key = hit
    req = j.get("request") or {}
    if j.get("mode") == "upscale":
        src = _rel((j.get("results") or [{}])[k].get("file"))
        base = recipe_for(jobs, src, reg, depth + 1) if src and depth < 3 else dict(out)
        up = (reg.get("upscalers") or {}).get(req.get("upscale")) or {}
        base.update({"file": rel, "upscale": up.get("label") or req.get("upscale"), "source": src})
        return base
    preset = (reg.get("presets") or {}).get(req.get("preset")) or {}
    turbo = req.get("turbo", True) is not False
    samp = ((preset.get("sampling") or {}).get("turbo" if turbo and preset.get("turbo_lora") else "base")
            or (preset.get("sampling") or {}).get("base") or {})
    ro = req.get("render") or {}
    shots = req.get("shots") or []
    r = (j.get("results") or [{}])[k] if key != "full" else {}
    shot = shots[(r.get("shot") or 1) - 1] if shots and key != "full" and 0 < (r.get("shot") or 1) <= len(shots) else (shots[0] if shots else {})
    up_key = req.get("upscale") if key == "upscaled" else None
    up = (reg.get("upscalers") or {}).get(up_key) or {}
    out.update({
        "job": j.get("id"), "name": j.get("name"), "preset": req.get("preset"), "mode": j.get("mode"),
        "model": short_model(preset.get("label") or j.get("preset_label")),
        "steps": int(ro.get("steps") or samp.get("steps") or 0) or None,
        "sampler": ro.get("sampler") or samp.get("sampler"), "scheduler": ro.get("scheduler") or samp.get("scheduler"),
        "seed": r.get("seed") if r.get("seed") is not None else req.get("seed"),
        "prompt": (shot or {}).get("prompt") if key != "full" else " / ".join(s.get("prompt", "") for s in shots)[:600],
        "turbo": turbo if preset.get("turbo_lora") else None,
        "upscale": (up.get("label") or up_key) if up_key else None,
        "source": _rel(r.get("file")) if key == "upscaled" else None,
        "rerunnable": j.get("mode") not in ("upscale", "cpp3d"),
    })
    return out


def with_media(recipe: dict, info: dict | None) -> dict:
    """เติมข้อมูลจากไฟล์จริง: resolution / fps / seconds"""
    r = dict(recipe)
    info = info or {}
    if info.get("size"):
        r["width"], r["height"] = info["size"]
        r["resolution"] = f"{info['size'][0]}x{info['size'][1]}"
    else:
        r["resolution"] = None
    r["fps"] = info.get("fps")
    r["seconds"] = info.get("seconds")
    return r


def badge(r: dict) -> str:
    """steps | sampler | model | resolution | seed (ช่องที่ไม่รู้ = —)"""
    def v(x, fmt="{}"):
        return fmt.format(x) if x not in (None, "") else "—"
    return " | ".join([v(r.get("steps"), "steps {}"), v(r.get("sampler")), v(r.get("model")), v(r.get("resolution")),
                       v(r.get("seed"), "seed {}")])


def diff_rows(a: dict, b: dict) -> list[dict]:
    rows = []
    for k in DIFF_KEYS:
        va, vb = a.get(k), b.get(k)
        if va in (None, "") and vb in (None, ""):
            continue
        rows.append({"key": k, "a": va, "b": vb, "same": va == vb})
    return rows


# ---------------------------------------------------------------- ffmpeg
def probe(path: str) -> dict:
    """{size: [w, h], fps, seconds, audio}"""
    out = {"size": None, "fps": None, "seconds": None, "audio": False}
    try:
        r = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
                            "stream=width,height,r_frame_rate:format=duration", "-of", "default=nw=1", path],
                           capture_output=True, text=True, timeout=30)
        kv = dict(x.split("=", 1) for x in r.stdout.splitlines() if "=" in x)
        if kv.get("width") and kv.get("height"):
            out["size"] = [int(kv["width"]), int(kv["height"])]
        if kv.get("r_frame_rate") and "/" in kv["r_frame_rate"]:
            n, d = kv["r_frame_rate"].split("/")
            out["fps"] = round(float(n) / float(d), 3) if float(d) else None
        if kv.get("duration") not in (None, "N/A"):
            out["seconds"] = round(float(kv["duration"]), 3)
        a = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", path],
                           capture_output=True, text=True, timeout=30)
        out["audio"] = bool(a.stdout.strip())
    except (OSError, ValueError, subprocess.SubprocessError):
        pass
    return out


def font_file() -> str | None:
    return next((f for f in FONTS if os.path.isfile(f)), None)


def _even(n: float) -> int:
    return max(2, int(round(n / 2)) * 2)


def export_graph(mode: str, size_a, size_b, pos: float = 50.0, texts: tuple[str, str] | None = None,
                 font: str | None = None, max_h: int = 1080) -> tuple[str, list[int]]:
    """filter_complex ของวิดีโอเทียบ → (graph, [W, H] ผลลัพธ์) · ป้าย = textfile (ไม่ต้อง escape ข้อความ)
    sbs: ปรับสูงเท่ากัน (≤ max_h) แล้ววางซ้าย-ขวา · slider: B เต็มจอ A ทับซ้ายถึง pos% + เส้นแบ่ง"""
    wa, ha = size_a
    wb, hb = size_b
    ff = f"fontfile='{font}':" if font else ""

    def label(tag, tf, x):
        if not tf:
            return ""
        return (f",drawtext={ff}textfile='{tf}':fontsize=h/30:fontcolor=white:box=1:boxcolor=black@0.62:boxborderw=8:"
                f"x={x}:y=h/60")
    ta, tb = texts or (None, None)
    if mode == "slider":
        H = _even(min(ha, max_h))
        W = _even(wa * H / ha)
        x = _even(W * max(0.0, min(100.0, float(pos))) / 100)
        g = (f"[1:v]scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},setsar=1,fps=24,format=yuv420p{label('B', tb, 'w-tw-w/60')}[b];"
             f"[0:v]scale={W}:{H},setsar=1,fps=24,format=yuv420p{label('A', ta, 'w/60')},crop={max(2, x)}:{H}:0:0[a];"
             f"[b][a]overlay=0:0:shortest=1,drawbox=x={max(0, x - 1)}:y=0:w=2:h={H}:color=white@0.9:t=fill[v]")
        return g, [W, H]
    H = _even(min(ha, hb, max_h))
    W1, W2 = _even(wa * H / ha), _even(wb * H / hb)
    g = (f"[0:v]scale={W1}:{H},setsar=1,fps=24,format=yuv420p{label('A', ta, 'w/60')}[a];"
         f"[1:v]scale={W2}:{H},setsar=1,fps=24,format=yuv420p{label('B', tb, 'w/60')}[b];"
         f"[a][b]hstack=inputs=2:shortest=1[v]")
    return g, [W1 + W2, H]


def export_compare(a: str, b: str, dst: str, mode: str = "sbs", pos: float = 50.0, badges: tuple[str, str] | None = None,
                   audio: str = "a") -> dict:
    """เขียนวิดีโอเทียบลงดิสก์เครื่องก่อน แล้วย้ายไป dst (atomic) · ไม่มีเสียงในคลิปที่เลือก = ไม่มีเสียง"""
    ia, ib = probe(a), probe(b)
    if not ia["size"] or not ib["size"]:
        raise ValueError("อ่านขนาดวิดีโอไม่ได้")
    tmpdir = tempfile.mkdtemp(prefix="rmb_cmp_")
    try:
        texts = None
        if badges:
            texts = []
            for i, t in enumerate(badges):
                p = os.path.join(tmpdir, f"t{i}.txt")
                with open(p, "w", encoding="utf-8") as fh:
                    fh.write(str(t or "")[:160])
                texts.append(p)
            texts = tuple(texts)
        graph, size = export_graph(mode, ia["size"], ib["size"], pos, texts, font_file())
        part = os.path.join(tmpdir, f"cmp_{uuid.uuid4().hex[:6]}.mp4")
        src_audio = (0 if audio != "b" else 1)
        has = (ia if src_audio == 0 else ib)["audio"]
        args = ["ffmpeg", "-y", "-loglevel", "error", "-i", a, "-i", b, "-filter_complex", graph, "-map", "[v]"]
        if has:
            args += ["-map", f"{src_audio}:a:0", "-c:a", "aac", "-b:a", "192k", "-shortest"]
        args += ["-c:v", "libx264", "-crf", "18", "-preset", "medium", "-pix_fmt", "yuv420p", "-movflags", "+faststart", part]
        r = subprocess.run(args, capture_output=True, text=True, timeout=1800)
        if r.returncode != 0 or not os.path.exists(part):
            raise RuntimeError("สร้างวิดีโอเทียบไม่สำเร็จ: " + (r.stderr or "")[-300:])
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        tmp_dst = dst + ".part"
        import shutil
        shutil.move(part, tmp_dst)
        os.replace(tmp_dst, dst)
        return {"size": size, "audio": ("b" if src_audio else "a") if has else None}
    finally:
        import shutil
        shutil.rmtree(tmpdir, ignore_errors=True)
