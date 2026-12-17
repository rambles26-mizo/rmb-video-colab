"""งาน 🧊 C++ 3D Scene ในคิว CPU (แยกจากคิว GPU ของ ComfyUI งาน Wan/H3 จึงไม่ต้องรอกัน)

ผลลัพธ์: outputs/cpp3d/{ชื่อ}_{เวลา}_cpp{เลขสไตล์}_{W}x{H}.mp4
       + .json ชื่อเดียวกัน (สไตล์, คำบรรยาย, Gemini, log คอมไพล์, license)
       + .zip ชื่อเดียวกัน (ซอร์ส C++ ที่ใช้เรนเดอร์ ไว้แก้ต่อ)
"""
from __future__ import annotations

import asyncio
import json
import os
import shutil
import tempfile
import time
import zipfile
from datetime import datetime

import cpp3d
import naming
from jobs import set_phase

SUBDIR = "cpp3d"


def frames_for(seconds: float, cfg: dict) -> int:
    lo, hi = cfg.get("seconds", [3, 6])
    s = min(max(float(seconds or hi), float(lo)), float(hi))
    return max(2, min(int(cfg.get("max_frames", 144)), round(s * int(cfg.get("fps", 24)))))


def window(poster: int, frames: int, total: int = 144) -> int:
    """ไม่ใช้ AI: เลือกช่วงเฟรมของฉากต้นฉบับ (0..143) ที่ครอบเฟรมเด่น (poster) ไว้กลางช่วง"""
    return max(0, min(total - frames, int(poster) - frames // 2))


async def run(jm, job: dict):
    ctx, req = jm.ctx, job["request"]
    eng: cpp3d.Cpp3D = ctx.cpp3d
    cfg = eng.cfg
    n = int(req["style"])
    rec = eng.recipe(n)
    w, h = cfg["sizes"][req["aspect"]]
    frames = frames_for(req.get("seconds"), cfg)
    brief = (req.get("brief") or "").strip()
    use_ai = bool(req.get("use_ai")) and bool(brief) and ctx.gemini.enabled
    log = lambda m: jm._log(job, m)  # noqa: E731
    cancelled = lambda: bool(job.get("_cancel"))  # noqa: E731

    tmp = tempfile.mkdtemp(prefix=cpp3d.TMP_PREFIX)
    meta = {"style": n, "style_id": rec["id"], "style_name": rec.get("style"), "brief": brief, "aspect": req["aspect"],
            "size": [w, h], "fps": cfg["fps"], "frames": frames, "ai": None, "license": cpp3d.LICENSE_NOTE,
            "source": "https://github.com/petergpt/cpp-3d-styles", "compiler": eng.compiler().get("version")}
    try:
        set_phase(job, "shots")   # ขั้น "สร้างภาพ/ช็อต" ของ C++ 3D = แยกซอร์ส + Gemini ดัดแปลงโค้ด + คอมไพล์
        job["detail"] = "แยกซอร์สของสไตล์"
        log(f"🧊 สไตล์ #{n} · {rec.get('style')} · {w}×{h} · {frames} เฟรม ({frames / cfg['fps']:.1f} วิ)")
        unit, take = await asyncio.to_thread(eng.extract, n, os.path.join(tmp, "study"))
        files = eng.read_sources(unit)
        main, _ = eng.build_info(unit)
        original = dict(files)
        start = 0
        changed: list[str] = []

        if use_ai:
            focus = list(dict.fromkeys([main] + eng.focus_files(rec, files)))
            job["detail"] = "Gemini กำลังดัดแปลงโค้ด"
            log(f"✨ ให้ Gemini ({ctx.gemini.model}) ดัดแปลง {', '.join(focus)} ตามคำบรรยาย")
            kw = dict(main=main, frames=frames, fps=cfg["fps"], aspect=req["aspect"], headers=cfg["allowed_headers"])
            try:
                res = await asyncio.to_thread(ctx.gemini.adapt_cpp, recipe=rec, files=files, focus=focus, brief=brief, **kw)
                meta["ai"] = {"model": ctx.gemini.model, "notes": res["notes"], "rounds": 1}
                if res["notes"]:
                    log(f"✨ {res['notes'][:400]}")
                for _ in range(int(cfg.get("gemini_fix_rounds", 2)) + 1):
                    files.update(res["files"])
                    changed = sorted(set(changed) | set(res["files"]))
                    for name, src in res["files"].items():
                        (unit / name).write_text(src, encoding="utf-8")
                    errs = eng.check(files)
                    ok, clog = (False, "\n".join(errs)) if errs else await asyncio.to_thread(eng.compile, unit)
                    if ok:
                        break
                    if cancelled():
                        raise cpp3d.Cpp3DError("ยกเลิกแล้ว")
                    log(f"⚠️ {'ตรวจโค้ดไม่ผ่าน' if errs else 'คอมไพล์ไม่ผ่าน'}: {clog.strip().splitlines()[-1][:200] if clog.strip() else ''}")
                    if meta["ai"]["rounds"] > int(cfg.get("gemini_fix_rounds", 2)):
                        raise cpp3d.Cpp3DError("Gemini แก้โค้ดไม่ผ่านหลายรอบ")
                    job["detail"] = f"Gemini แก้โค้ด (รอบ {meta['ai']['rounds']})"
                    meta["ai"]["rounds"] += 1
                    res = await asyncio.to_thread(ctx.gemini.fix_cpp, files=files, changed=changed, errors=clog, **kw)
                meta["compile_log"] = clog[-3000:]
            except cpp3d.Cpp3DError as e:
                if cancelled():
                    raise
                use_ai = False
                meta["ai"] = {**(meta["ai"] or {}), "failed": str(e)}
                log(f"⚠️ ใช้โค้ดจาก Gemini ไม่ได้ ({e}) → เรนเดอร์สไตล์ต้นฉบับแทน")
            except Exception as e:  # noqa: BLE001  (เครือข่าย/โควตา/JSON)
                use_ai = False
                meta["ai"] = {**(meta["ai"] or {}), "failed": f"{type(e).__name__}: {str(e)[:300]}"}
                log(f"⚠️ Gemini ใช้ไม่ได้ ({type(e).__name__}) → เรนเดอร์สไตล์ต้นฉบับแทน")

        if not use_ai:
            if changed:   # คืนไฟล์ต้นฉบับ
                for name in changed:
                    p = unit / name
                    if name in original:
                        p.write_text(original[name], encoding="utf-8")
                    elif p.exists():
                        p.unlink()
                files, changed = dict(original), []
            frames = min(frames, 144)
            start = window(int(rec.get("poster") or 72), frames)
            if not brief:
                log("ℹ️ ไม่มีคำบรรยาย: เรนเดอร์ฉากต้นฉบับของสไตล์")
            elif not ctx.gemini.enabled:
                log("ℹ️ ไม่มี GEMINI_API_KEY: เรนเดอร์ฉากต้นฉบับของสไตล์ (คำบรรยายถูกบันทึกไว้ในไฟล์เมตา)")
            log(f"🎞 ใช้ช่วงเฟรม {start}–{start + frames - 1} ของฉากต้นฉบับ (ครอบเฟรมเด่น #{rec.get('poster')})")
            errs = eng.check(files)
            if errs:
                raise cpp3d.Cpp3DError("; ".join(errs[:3]))
            job["detail"] = "คอมไพล์ C++20"
            ok, clog = await asyncio.to_thread(eng.compile, unit)
            meta["compile_log"] = clog[-3000:]
            if not ok:
                raise cpp3d.Cpp3DError("คอมไพล์ไม่ผ่าน: " + (clog.strip().splitlines() or ["?"])[-1][:300])
        log("🔧 คอมไพล์ผ่าน")
        meta.update({"start": start, "frames": frames, "changed": changed, "ai_used": use_ai})

        # ---------------- เรนเดอร์
        out_dir = os.path.join(ctx.output_dir, SUBDIR)
        os.makedirs(out_dir, exist_ok=True)
        name = os.path.basename(naming.unique(os.path.join(out_dir, f"{job['name']}_cpp{n}_{w}x{h}.mp4")))
        job["detail"] = f"เรนเดอร์ {frames} เฟรม"
        set_phase(job, "render")
        t0 = time.time()

        def prog(done, total):
            job["progress"] = round(5 + 90 * done / max(1, total), 1)
            el = time.time() - t0
            job["detail"] = f"เรนเดอร์ {done}/{total} เฟรม" + (f" · เหลือ ~{el / done * (total - done):.0f} วิ" if done else "")

        stat = await asyncio.to_thread(eng.render, unit, take, (w, h), start, frames, os.path.join(out_dir, name),
                                       prog, cancelled, f"#{n} {rec.get('style')} · {brief[:80]}")
        log(f"🎬 เรนเดอร์เสร็จ {stat['frames']} เฟรม ใน {stat['seconds']} วิ ({stat['workers']} คอร์, ~{stat['spf']} วิ/เฟรม/คอร์)")
        meta["render"] = stat

        set_phase(job, "save")
        # ---------------- ไฟล์ประกอบ: เมตา .json + ซอร์ส .zip (ชื่อเดียวกัน จึงถูกลบไปพร้อมกันตอน "ลบถาวร")
        stem = os.path.splitext(name)[0]
        meta.update({"file": f"{SUBDIR}/{name}", "created_at": datetime.now().isoformat(timespec="seconds"),
                     "job_id": job["id"]})

        def write_extras():
            with zipfile.ZipFile(os.path.join(out_dir, stem + ".zip.part"), "w", zipfile.ZIP_DEFLATED) as z:
                for p in sorted(unit.iterdir()):
                    if p.is_file() and p.suffix in (".cpp", ".hpp", ".h", ".hh", ".inl", ".cc", ".sh", ".json"):
                        z.write(p, f"{stem}/{p.name}")
                z.writestr(f"{stem}/LICENSE-cpp-3d-styles.txt", _license_text(eng))
                z.writestr(f"{stem}/README.txt", f"{cpp3d.LICENSE_NOTE}\n\nBuild: c++ -std=c++20 -O3 {main} -o render\n"
                                                 f"Run:   ./render {take} {w} {h} {start} {frames} | ffmpeg -f rawvideo "
                                                 f"-pix_fmt rgb24 -s {w}x{h} -framerate {cfg['fps']} -i - out.mp4\n"
                                                 f"Changed by Gemini: {', '.join(changed) or '-'}\n")
            os.replace(os.path.join(out_dir, stem + ".zip.part"), os.path.join(out_dir, stem + ".zip"))
            tmpj = os.path.join(out_dir, stem + ".json.part")
            with open(tmpj, "w", encoding="utf-8") as fh:
                json.dump(meta, fh, ensure_ascii=False, indent=1)
            os.replace(tmpj, os.path.join(out_dir, stem + ".json"))
        await asyncio.to_thread(write_extras)
        item = {"filename": name, "subfolder": SUBDIR, "type": "output"}
        job["results"].append({"shot": 1, "file": item, "upscaled": None, "last_frame": None, "seed": None,
                               "cpp3d": {"style": n, "zip": f"{SUBDIR}/{stem}.zip", "meta": f"{SUBDIR}/{stem}.json"}})
        job["cpp3d"] = {k: meta.get(k) for k in ("style", "style_name", "size", "frames", "ai_used", "changed")}
        log(f"💾 บันทึกแล้ว outputs/{SUBDIR}/{name} (+ ซอร์ส .zip และเมตา .json)")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def _license_text(eng) -> str:
    for p in (eng.repo / "LICENSE",):
        try:
            return p.read_text(encoding="utf-8")
        except OSError:
            pass
    return cpp3d.LICENSE_NOTE
