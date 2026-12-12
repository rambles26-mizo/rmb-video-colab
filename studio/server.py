"""RMB Video Studio — เว็บเซิร์ฟเวอร์เล็ก ๆ ที่คุม ComfyUI ผ่าน API (127.0.0.1:8188)

รันใน Colab (ขั้นที่ 5 ของ notebook):
    python studio/server.py --work-dir /content/drive/MyDrive/RMB_Video_Source --port 7860

ใช้แค่ไลบรารีมาตรฐาน + PyYAML (+ websocket-client และ deep-translator ถ้ามี)
"""
from __future__ import annotations

import argparse
import base64
import json
import mimetypes
import os
import random
import re
import shutil
import subprocess
import sys
import threading
import time
import traceback
import urllib.error
import urllib.parse
import urllib.request
import uuid
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import yaml

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import workflow_builder as wb  # noqa: E402

try:
    import websocket  # websocket-client
except Exception:  # pragma: no cover
    websocket = None

HERE = os.path.dirname(os.path.abspath(__file__))
STATIC = os.path.join(HERE, "static")
IMAGE_EXT = (".png", ".jpg", ".jpeg", ".webp")

ARGS: argparse.Namespace


# ======================================================================= registry
def _merge(a: dict, b: dict) -> dict:
    out = dict(a)
    for k, v in (b or {}).items():
        out[k] = _merge(out[k], v) if isinstance(v, dict) and isinstance(out.get(k), dict) else v
    return out


def load_registry() -> dict:
    with open(os.path.join(ARGS.repo_dir, "config", "models_registry.yaml"), encoding="utf-8") as fh:
        reg = yaml.safe_load(fh)
    local = os.path.join(ARGS.work_dir, "models_registry.local.yaml")
    if os.path.exists(local):
        with open(local, encoding="utf-8") as fh:
            reg = _merge(reg, yaml.safe_load(fh) or {})
    return reg


def workflow_path(name: str) -> str:
    """workflows/ บน Drive มาก่อน (แก้เองได้) ถ้าไม่มีใช้ของใน repo"""
    for base in (os.path.join(ARGS.work_dir, "workflows"), os.path.join(ARGS.repo_dir, "workflows")):
        p = os.path.join(base, name)
        if os.path.exists(p):
            return p
    raise FileNotFoundError(f"ไม่พบ workflow {name}")


# ======================================================================= ComfyUI API
def comfy(path: str, data: dict | None = None, timeout: float = 30):
    url = ARGS.comfy_url.rstrip("/") + path
    body = json.dumps(data).encode() if data is not None else None
    req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"} if body else {})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        raw = r.read()
    return json.loads(raw) if raw else None


def comfy_online() -> bool:
    try:
        comfy("/system_stats", timeout=3)
        return True
    except Exception:
        return False


def comfy_models(folder: str) -> list[str]:
    try:
        return comfy(f"/models/{folder}", timeout=5) or []
    except Exception:
        return []


# ======================================================================= translate
def translate_th_to_prompt(text: str) -> str:
    """แปลไทย → อังกฤษ โดยคง @ชื่อตัวละคร และ <Picture n> ไว้ตามเดิม"""
    keep = {}

    def protect(m):
        key = f"ZXQ{len(keep)}QXZ"
        keep[key] = m.group(0)
        return key

    masked = re.sub(r"@[\w\-ก-๙]+|<Picture \d+>|\[\d+s-\d+s\]", protect, text)
    try:
        from deep_translator import GoogleTranslator
        out = GoogleTranslator(source="auto", target="en").translate(masked)
    except Exception as e:
        raise RuntimeError(f"แปลไม่สำเร็จ ({type(e).__name__}: {e}) ตรวจว่าติดตั้ง deep-translator และ Colab ออกเน็ตได้")
    for k, v in keep.items():
        out = re.sub(r"\s*".join(re.escape(ch) for ch in k), v, out, flags=re.I)
    out = re.sub(r"\s+", " ", out).strip()
    if out and out[-1] not in ".!?":
        out += "."
    return out


# ======================================================================= jobs
JOBS: dict[str, dict] = {}
JOB_ORDER: list[str] = []
RUN_LOCK = threading.Lock()


def _log(job: dict, msg: str) -> None:
    line = f"[{datetime.now().strftime('%H:%M:%S')}] {msg}"
    job["log"].append(line)
    job["log"] = job["log"][-500:]
    print(f"[studio {job['id']}] {msg}", flush=True)


def _set_progress(job: dict, step_index: int, step_count: int, frac: float) -> None:
    frac = max(0.0, min(1.0, frac))
    job["progress"] = round(100 * (step_index + frac) / max(step_count, 1), 1)


def run_prompt(job: dict, prompt: dict, step_index: int, step_count: int, label: str) -> dict:
    """ส่ง prompt เข้า ComfyUI แล้วรอจนเสร็จ คืน outputs ของ history"""
    client_id = job["client_id"]
    ws = None
    if websocket is not None:
        try:
            ws = websocket.create_connection(
                ARGS.comfy_url.replace("http", "ws", 1).rstrip("/") + f"/ws?clientId={client_id}", timeout=5)
        except Exception:
            ws = None
    try:
        res = comfy("/prompt", {"prompt": prompt, "client_id": client_id})
    except urllib.error.HTTPError as e:
        detail = e.read().decode(errors="replace")
        raise RuntimeError(f"ComfyUI ไม่รับ workflow: {detail[:1500]}")
    pid = res["prompt_id"]
    job["current_prompt"] = pid
    _log(job, f"{label}: ส่งเข้าคิว ComfyUI แล้ว (prompt {pid[:8]})")
    titles = {k: v.get("_meta", {}).get("title", v["class_type"]) for k, v in prompt.items()}
    last_node = None
    while True:
        if job.get("cancel"):
            try:
                comfy("/interrupt", {})
            except Exception:
                pass
            raise RuntimeError("ยกเลิกโดยผู้ใช้")
        if ws is not None:
            try:
                ws.settimeout(2)
                raw = ws.recv()
                if isinstance(raw, str):
                    msg = json.loads(raw)
                    d = msg.get("data", {})
                    if d.get("prompt_id") not in (None, pid):
                        continue
                    t = msg.get("type")
                    if t == "progress" and d.get("max"):
                        _set_progress(job, step_index, step_count, d["value"] / d["max"])
                        job["detail"] = f"{label} · {titles.get(str(d.get('node')), '')} {d['value']}/{d['max']}"
                    elif t == "executing" and d.get("node") and d["node"] != last_node:
                        last_node = d["node"]
                        _log(job, f"{label}: กำลังรัน {titles.get(str(last_node), last_node)}")
                    elif t == "execution_error":
                        raise RuntimeError(f"{d.get('node_type')}: {d.get('exception_message', '')[:800]}")
                    elif t == "execution_interrupted":
                        raise RuntimeError("ComfyUI ถูกหยุด (interrupt)")
                    elif t == "executing" and d.get("node") is None and d.get("prompt_id") == pid:
                        break
                    elif t == "execution_success" and d.get("prompt_id") == pid:
                        break
                continue
            except websocket.WebSocketTimeoutException:
                pass
            except RuntimeError:
                raise
            except Exception:
                ws = None
        # fallback / ตรวจซ้ำผ่าน history
        h = comfy(f"/history/{pid}")
        if h and pid in h:
            st = h[pid].get("status", {})
            if st.get("status_str") == "error":
                err = next((m[1] for m in st.get("messages", []) if m[0] == "execution_error"), {})
                raise RuntimeError(f"{err.get('node_type')}: {str(err.get('exception_message', ''))[:800]}")
            if st.get("completed") or h[pid].get("outputs"):
                break
        if ws is None:
            time.sleep(1.5)
    if ws is not None:
        try:
            ws.close()
        except Exception:
            pass
    for _ in range(20):
        h = comfy(f"/history/{pid}")
        if h and pid in h:
            st = h[pid].get("status", {})
            if st.get("status_str") == "error":
                err = next((m[1] for m in st.get("messages", []) if m[0] == "execution_error"), {})
                raise RuntimeError(f"{err.get('node_type')}: {str(err.get('exception_message', ''))[:800]}")
            return h[pid].get("outputs", {})
        time.sleep(0.5)
    raise RuntimeError("ไม่พบผลลัพธ์ใน history ของ ComfyUI")


def _first_file(outputs: dict, node_id: str) -> dict | None:
    items = (outputs.get(node_id) or {}).get("images") or []
    return items[0] if items else None


def _annotated(item: dict) -> str:
    sub = item.get("subfolder") or ""
    name = f"{sub}/{item['filename']}" if sub else item["filename"]
    return f"{name} [{item.get('type', 'output')}]"


def _output_path(item: dict) -> str:
    return os.path.join(ARGS.output_dir, item.get("subfolder") or "", item["filename"])


def run_job(job: dict) -> None:
    with RUN_LOCK:
        job["status"] = "running"
        try:
            _run_job(job)
            job["status"] = "done"
            job["progress"] = 100
            _log(job, "✅ เสร็จทั้งหมด")
        except Exception as e:
            job["status"] = "cancelled" if job.get("cancel") else "error"
            job["error"] = str(e)
            _log(job, f"❌ {e}")
            if not isinstance(e, RuntimeError):
                _log(job, traceback.format_exc()[-1500:])
        finally:
            job["finished_at"] = time.time()


def _run_job(job: dict) -> None:
    req = job["request"]
    reg = load_registry()
    preset = reg["presets"][req["preset"]]
    if not preset.get("workflow"):
        raise RuntimeError(f"preset '{preset['label']}' ยังไม่มี workflow ใน Studio ใช้ผ่านหน้า ComfyUI แทน")
    mode = preset["mode"]
    base_wf = wb.load_workflow(workflow_path(preset["workflow"]))
    upscaler_key = req.get("upscale", "off")
    upscaler = reg.get("upscalers", {}).get(upscaler_key, {})
    up_wf = wb.load_workflow(workflow_path(upscaler["workflow"])) if upscaler.get("workflow") else None

    shots = [s for s in req["shots"] if s.get("prompt", "").strip()]
    if not shots:
        raise RuntimeError("ยังไม่มีช็อตที่ใส่ prompt")
    chars = [c for c in req.get("characters", []) if c.get("image") and float(c.get("strength", 1)) > 0]
    loras = req.get("loras", [])
    width, height = int(req["width"]), int(req["height"])
    style = req.get("style", "").strip()
    base_seed = int(req.get("seed") or random.randint(1, 2**31))
    job_name = job["name"]
    steps_per_shot = 2 if up_wf else 1
    total = len(shots) * steps_per_shot
    prev_last_frame = None
    finals = []

    _log(job, f"เริ่มงาน {job_name}: {len(shots)} ช็อต · {preset['label']} · {width}×{height} · upscale={upscaler_key}")
    for i, shot in enumerate(shots):
        n = i + 1
        label = f"ช็อต {n}/{len(shots)}"
        prompt_text = f"{style} {shot['prompt'].strip()}".strip() if style else shot["prompt"].strip()
        seed = base_seed + i
        chain_from = prev_last_frame if (shot.get("chain") and i > 0) else None
        if shot.get("chain") and i > 0 and not chain_from:
            _log(job, f"{label}: ⚠️ ไม่มีเฟรมสุดท้ายของช็อตก่อน จึงเริ่มใหม่โดยไม่เชื่อมภาพ")
        prefix = f"{job_name}_s{n:02d}"
        if mode == "image":
            prompt = wb.build_image(base_wf, preset, prompt=prompt_text, width=width, height=height, seed=seed,
                                    characters=chars, loras=loras, filename_prefix=prefix)
        else:
            prompt = wb.build_video_shot(
                base_wf, preset, mode=mode, prompt=prompt_text, width=width, height=height,
                seconds=float(shot.get("seconds", 5)), seed=seed, characters=chars, loras=loras,
                use_turbo=bool(req.get("turbo", True)),
                first_frame=chain_from or shot.get("first_frame") or None,
                last_frame=shot.get("last_frame") or None, filename_prefix=prefix)
        if chain_from:
            _log(job, f"{label}: เชื่อมภาพต่อเนื่องจากเฟรมสุดท้ายของช็อต {n-1}")
        outputs = run_prompt(job, prompt, i * steps_per_shot, total, label)
        saved = _first_file(outputs, wb.find(prompt, "RMB:save"))
        if not saved:
            raise RuntimeError(f"{label}: ComfyUI ไม่ได้ส่งไฟล์ผลลัพธ์กลับมา")
        _log(job, f"{label}: 💾 บันทึกแล้ว outputs/{(saved.get('subfolder') + '/') if saved.get('subfolder') else ''}{saved['filename']}")
        result = {"shot": n, "file": saved, "upscaled": None}
        lf_node = wb.find(prompt, "RMB:last_frame", False)
        lf = _first_file(outputs, lf_node) if lf_node else None
        prev_last_frame = _annotated(lf) if lf else None

        if up_wf and mode != "image":
            ulabel = f"{label} · อัพสเกล {upscaler_key}"
            up_prompt = wb.build_upscale(up_wf, upscaler, video_file=_annotated(saved), seed=seed,
                                         filename_prefix=f"{prefix}_{upscaler_key}")
            up_out = run_prompt(job, up_prompt, i * steps_per_shot + 1, total, ulabel)
            up_saved = _first_file(up_out, wb.find(up_prompt, "RMB:save"))
            if up_saved:
                result["upscaled"] = up_saved
                _log(job, f"{ulabel}: 💾 บันทึกแล้ว outputs/{up_saved['filename']}")
        job["results"].append(result)
        finals.append(result["upscaled"] or result["file"])
        _set_progress(job, (i + 1) * steps_per_shot, total, 0)

    if mode != "image" and len(finals) > 1 and req.get("concat", True):
        _concat(job, finals, f"{job_name}_FULL.mp4")


def _concat(job: dict, items: list[dict], name: str) -> None:
    paths = [_output_path(it) for it in items]
    lst = os.path.join("/tmp", f"{job['id']}_concat.txt")
    with open(lst, "w") as fh:
        for p in paths:
            fh.write("file '" + p.replace("'", "'\\''") + "'\n")
    dst = os.path.join(ARGS.output_dir, name)
    _log(job, f"ต่อ {len(paths)} ช็อตเป็นไฟล์เดียว → outputs/{name}")
    cmd = ["ffmpeg", "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", lst,
           "-c:v", "libx264", "-crf", "18", "-preset", "medium", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", dst]
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0:
        _log(job, f"⚠️ ต่อไฟล์ไม่สำเร็จ (แต่ละช็อตยังอยู่ครบ): {r.stderr[-400:]}")
    else:
        job["full"] = {"filename": name, "subfolder": "", "type": "output"}
        _log(job, f"💾 บันทึกแล้ว outputs/{name}")


def new_job(request: dict) -> dict:
    jid = uuid.uuid4().hex[:8]
    name = re.sub(r"[^\w\-]+", "_", request.get("name") or "").strip("_") or "rmb"
    job = {"id": jid, "name": f"{name}_{datetime.now().strftime('%Y%m%d_%H%M%S')}", "client_id": uuid.uuid4().hex,
           "request": request, "status": "queued", "progress": 0, "detail": "", "log": [], "results": [],
           "created_at": time.time()}
    JOBS[jid] = job
    JOB_ORDER.append(jid)
    _log(job, "รับงานแล้ว รอคิว")
    threading.Thread(target=run_job, args=(job,), daemon=True).start()
    return job


def public_job(job: dict) -> dict:
    return {k: v for k, v in job.items() if k not in ("client_id",)}


# ======================================================================= state for UI
def ui_state() -> dict:
    reg = load_registry()
    online = comfy_online()
    have = {}
    for folder in {f["folder"] for f in reg["files"].values()} | {"loras"}:
        have[folder] = set(comfy_models(folder)) if online else set()

    def missing(bundle_keys):
        out = []
        for b in bundle_keys or []:
            for fk in reg["bundles"].get(b, {}).get("files", []):
                f = reg["files"][fk]
                if f["file"] not in have.get(f["folder"], set()):
                    out.append(f"{f['folder']}/{f['file']}")
        return sorted(set(out))

    presets = []
    for key, p in reg["presets"].items():
        presets.append({"key": key, "label": p["label"], "mode": p["mode"], "has_workflow": bool(p.get("workflow")),
                        "has_turbo": bool(p.get("turbo_lora")), "missing": missing(p.get("bundles")) if online else []})
    upscalers = [{"key": k, "label": u["label"], "missing": missing(u.get("bundles")) if online else []}
                 for k, u in reg.get("upscalers", {}).items()]
    refdir = ARGS.input_dir
    refmods = []
    if os.path.isdir(refdir):
        for root, _, files in os.walk(refdir):
            for f in sorted(files):
                if f.lower().endswith(IMAGE_EXT):
                    rel = os.path.relpath(os.path.join(root, f), refdir).replace("\\", "/")
                    refmods.append(rel)
    return {"comfy_online": online, "presets": presets, "upscalers": upscalers,
            "aspect_ratios": reg.get("aspect_ratios", {}), "video": reg.get("video", {}),
            "loras": sorted(have.get("loras", [])), "refmods": sorted(refmods),
            "work_dir": ARGS.work_dir, "output_dir": ARGS.output_dir}


# ======================================================================= HTTP
class Handler(BaseHTTPRequestHandler):
    server_version = "RMBStudio/1.0"

    def log_message(self, fmt, *a):  # เงียบ ไม่ต้องพิมพ์ทุก request
        pass

    def _send(self, code: int, body: bytes, ctype: str = "application/json; charset=utf-8", extra=None):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def _json(self, obj, code=200):
        self._send(code, json.dumps(obj, ensure_ascii=False).encode())

    def _file(self, path: str, base: str):
        real = os.path.realpath(path)
        if not real.startswith(os.path.realpath(base) + os.sep) or not os.path.isfile(real):
            return self._json({"error": "not found"}, 404)
        ctype = mimetypes.guess_type(real)[0] or "application/octet-stream"
        size = os.path.getsize(real)
        rng = self.headers.get("Range")
        with open(real, "rb") as fh:
            if rng and rng.startswith("bytes="):
                a, _, b = rng[6:].partition("-")
                start = int(a or 0)
                end = min(int(b) if b else size - 1, size - 1)
                fh.seek(start)
                data = fh.read(end - start + 1)
                self.send_response(206)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
                self.send_header("Accept-Ranges", "bytes")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
                return
            data = fh.read()
        self._send(200, data, ctype, {"Accept-Ranges": "bytes"})

    def _body(self) -> dict:
        n = int(self.headers.get("Content-Length") or 0)
        return json.loads(self.rfile.read(n) or b"{}")

    def do_GET(self):
        u = urllib.parse.urlparse(self.path)
        p = urllib.parse.unquote(u.path)
        try:
            if p in ("/", "/index.html"):
                return self._file(os.path.join(STATIC, "index.html"), STATIC)
            if p.startswith("/static/"):
                return self._file(os.path.join(STATIC, p[len("/static/"):]), STATIC)
            if p == "/api/state":
                return self._json(ui_state())
            if p.startswith("/api/refmods/"):
                return self._file(os.path.join(ARGS.input_dir, p[len("/api/refmods/"):]), ARGS.input_dir)
            if p.startswith("/api/outputs/"):
                return self._file(os.path.join(ARGS.output_dir, p[len("/api/outputs/"):]), ARGS.output_dir)
            if p == "/api/jobs":
                return self._json([public_job(JOBS[j]) for j in reversed(JOB_ORDER)][:20])
            m = re.fullmatch(r"/api/jobs/(\w+)", p)
            if m and m.group(1) in JOBS:
                return self._json(public_job(JOBS[m.group(1)]))
            if p == "/api/comfy_log":
                try:
                    with open(ARGS.comfy_log, encoding="utf-8", errors="replace") as fh:
                        lines = fh.readlines()[-150:]
                except OSError:
                    lines = []
                return self._json({"lines": lines})
            return self._json({"error": "not found"}, 404)
        except Exception as e:
            return self._json({"error": str(e)}, 500)

    def do_POST(self):
        p = urllib.parse.urlparse(self.path).path
        try:
            if p == "/api/jobs":
                return self._json(public_job(new_job(self._body())))
            m = re.fullmatch(r"/api/jobs/(\w+)/cancel", p)
            if m and m.group(1) in JOBS:
                JOBS[m.group(1)]["cancel"] = True
                return self._json({"ok": True})
            if p == "/api/translate":
                return self._json({"prompt": translate_th_to_prompt(self._body().get("text", ""))})
            if p == "/api/refmods/upload":
                b = self._body()
                name = os.path.basename(b.get("name", "")).strip()
                if not name.lower().endswith(IMAGE_EXT):
                    return self._json({"error": "รองรับเฉพาะ .png .jpg .jpeg .webp"}, 400)
                raw = base64.b64decode(b["data"].split(",", 1)[-1])
                os.makedirs(ARGS.input_dir, exist_ok=True)
                with open(os.path.join(ARGS.input_dir, name), "wb") as fh:
                    fh.write(raw)
                return self._json({"ok": True, "name": name})
            return self._json({"error": "not found"}, 404)
        except Exception as e:
            return self._json({"error": str(e)}, 500)


def main(argv=None):
    global ARGS
    ap = argparse.ArgumentParser()
    ap.add_argument("--work-dir", default="/content/drive/MyDrive/RMB_Video_Source")
    ap.add_argument("--repo-dir", default=os.path.dirname(HERE))
    ap.add_argument("--comfy-url", default="http://127.0.0.1:8188")
    ap.add_argument("--input-dir", default=None, help="โฟลเดอร์ input ของ ComfyUI (ค่าเริ่มต้น WORK_DIR/refmods)")
    ap.add_argument("--output-dir", default=None, help="โฟลเดอร์ output ของ ComfyUI (ค่าเริ่มต้น WORK_DIR/outputs)")
    ap.add_argument("--comfy-log", default="/content/comfyui.log")
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=7860)
    ARGS = ap.parse_args(argv)
    ARGS.input_dir = ARGS.input_dir or os.path.join(ARGS.work_dir, "refmods")
    ARGS.output_dir = ARGS.output_dir or os.path.join(ARGS.work_dir, "outputs")
    srv = ThreadingHTTPServer((ARGS.host, ARGS.port), Handler)
    print(f"RMB Video Studio: http://{ARGS.host}:{ARGS.port}  (ComfyUI {ARGS.comfy_url})", flush=True)
    srv.serve_forever()


if __name__ == "__main__":
    main()
