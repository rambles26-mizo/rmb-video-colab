"""🧊 C++ 3D Scene: เรนเดอร์ฉาก 3 มิติด้วยโค้ด C++20 จากคลังสไตล์ cpp-3d-styles (MIT)

ที่มา: https://github.com/petergpt/cpp-3d-styles (Copyright (c) 2026 petergpt and contributors, MIT)
notebook ขั้นที่ 2 sparse clone เฉพาะ skills/code-to-video-cpp (สูตร + ซอร์ส + ภาพตัวอย่าง ~50 MB) ลง /content
ไม่โหลดไฟล์ Release 1.1 GB และไม่เก็บอะไรบน Drive นอกจากไฟล์ผลลัพธ์

ขั้นตอน: เลือกสไตล์ → แยกซอร์สของสไตล์ไป temp → (Gemini ดัดแปลงตามคำบรรยาย) → ตรวจโค้ด → คอมไพล์ C++20
→ รันแบบแบ่งช่วงเฟรมให้หลายคอร์ (แต่ละโปรเซสพ่น RGB24 ออก stdout) → ffmpeg เข้ารหัสทีละช่วง → ต่อเป็น .mp4

ความปลอดภัย (โค้ดจาก AI ถือว่าไม่น่าไว้ใจ):
- check_source: include ได้เฉพาะ header มาตรฐานในรายการ หรือไฟล์ในโฟลเดอร์เดียวกัน, ห้ามคำสั่งระบบ/ไฟล์/เครือข่าย/asm
- คอมไพล์และรันใน temp dir, env ว่าง (ไม่มีคีย์ API), จำกัดเวลา CPU, หน่วยความจำ, ขนาดไฟล์, nice 10
- check_binary: ไบนารีต้องไม่ import ฟังก์ชันระบบต้องห้าม (system/fork/exec/fopen/open/socket/dlopen/thread ฯลฯ)
- รันด้วย `unshare -n --setuid nobody` (Colab เป็น root): ไม่มีเครือข่าย และไม่มีสิทธิ์เขียน Drive
- รับเฉพาะเฟรมเท่าจำนวนที่สั่งจาก stdout
"""
from __future__ import annotations

import json
import os
import re
import resource
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

LICENSE_NOTE = ("C++ 3D Styles · Copyright (c) 2026 petergpt and contributors · MIT License "
                "(https://github.com/petergpt/cpp-3d-styles) · ตรวจสอบสิทธิ์รายไฟล์ก่อนใช้เชิงพาณิชย์")
SKILL_SUB = os.path.join("skills", "code-to-video-cpp")

DEFAULTS = {
    "fps": 24,
    "sizes": {"16:9": [1024, 576], "9:16": [576, 1024]},
    "seconds": [3, 6],
    "max_frames": 144,
    "workers": 0,                 # 0 = จำนวนคอร์ - 1
    "compile_timeout": 240,
    "render_timeout": 1800,
    "mem_gb": 6,
    "max_source_kb": 160,
    "gemini_fix_rounds": 2,
    "allowed_headers": ["algorithm", "array", "bit", "cassert", "cfloat", "climits", "cmath", "complex", "cstddef",
                        "cstdint", "cstdio", "cstdlib", "cstring", "deque", "functional", "initializer_list",
                        "iostream", "limits", "map", "memory", "numbers", "numeric", "optional", "queue", "random",
                        "set", "span", "string", "string_view", "tuple", "type_traits", "unordered_map",
                        "unordered_set", "utility", "variant", "vector", "iterator", "ranges", "concepts",
                        "compare", "stdint.h", "math.h", "stdio.h", "stdlib.h", "string.h", "float.h", "limits.h"],
}

# ฟังก์ชันที่โปรแกรมเรนเดอร์ไม่มีเหตุให้ใช้: ตรวจจาก symbol ที่ไบนารี import (ชื่อฟังก์ชันในโค้ดซ้ำกับของระบบได้ จึงไม่ตรวจจากข้อความ)
DENY_IMPORTS = {"system", "popen", "pclose", "fork", "vfork", "clone", "clone3", "execl", "execlp", "execle", "execv", "execvp",
                "execve", "execvpe", "fexecve", "posix_spawn", "posix_spawnp", "fopen", "fopen64", "freopen", "freopen64",
                "fdopen", "tmpfile", "tmpfile64", "open", "open64", "openat", "openat64", "creat", "creat64", "remove",
                "rename", "renameat", "unlink", "unlinkat", "rmdir", "mkdir", "mkdirat", "chmod", "chown", "chdir",
                "truncate", "ftruncate", "socket", "socketpair", "connect", "bind", "listen", "accept", "accept4",
                "sendto", "recvfrom", "getaddrinfo", "gethostbyname", "dlopen", "dlsym", "dlmopen", "syscall", "ptrace",
                "kill", "setuid", "setgid", "seteuid", "mount", "umount", "symlink", "link", "setenv", "putenv",
                "mkstemp", "mkstemp64", "mkostemp", "opendir", "fdopendir", "readdir", "nftw", "ftw", "glob",
                "pthread_create", "prctl", "ioctl", "mprotect", "process_vm_writev", "_ZNSt6thread15_M_start_threadESt10unique_ptrINS_6_StateESt14default_deleteIS1_EEPFvvE"}
_DENY_PREFIX = ("exec", "posix_spawn", "_ZNSt10filesystem", "_ZNSt3__14__fs", "_ZNSt14basic_ofstream", "_ZNSt14basic_ifstream",
                "_ZNSt13basic_fstream", "_ZNSt13basic_filebuf", "_ZNSt12__basic_file")


def check_binary(exe: str) -> list[str]:
    """symbol ที่ไบนารีเรียกจาก libc/libstdc++ ต้องไม่อยู่ในรายการต้องห้าม"""
    try:
        out = subprocess.run(["nm", "-D", "--undefined-only", exe], capture_output=True, text=True, timeout=60).stdout
    except (OSError, subprocess.SubprocessError):
        return ["ตรวจไบนารีไม่ได้ (ไม่มีคำสั่ง nm)"]
    bad = []
    for line in out.splitlines():
        sym = line.split()[-1].split("@")[0] if line.split() else ""
        if sym in DENY_IMPORTS or sym.startswith(_DENY_PREFIX):
            bad.append(sym)
    return [f"โปรแกรมเรียกใช้ฟังก์ชันระบบที่ไม่อนุญาต: {', '.join(sorted(set(bad))[:8])}"] if bad else []


_BANNED_TOKEN = re.compile(
    r"\b(asm|__asm|__asm__|__builtin_trap|std::(?:ofstream|ifstream|fstream|filebuf|filesystem|thread|jthread|async|"
    r"system)|fdopen|fstream|filesystem)\b|#\s*(?:embed|include_next)|#\s*pragma\s+(?:GCC|clang)\s+"
    r"(?:system_header|poison)|__attribute__\s*\(\(\s*(?:constructor|destructor|section)")
_INCLUDE = re.compile(r'^\s*#\s*include\s*([<"])([^>"]+)[>"]', re.M)


class Cpp3DError(RuntimeError):
    pass


def _strip_comments(src: str) -> str:
    src = re.sub(r"/\*.*?\*/", " ", src, flags=re.S)
    return re.sub(r"//[^\n]*", " ", src)


def check_source(files: dict[str, str], allowed: list[str], max_kb: int = 160) -> list[str]:
    """ตรวจโค้ดก่อนคอมไพล์ คืนรายการปัญหา (ว่าง = ผ่าน)"""
    errs = []
    total = 0
    names = set(files)
    for name, src in files.items():
        if not re.fullmatch(r"[A-Za-z0-9_\-]+\.(cpp|cc|hpp|h|hh|inl)", name):
            errs.append(f"{name}: ชื่อไฟล์ไม่อนุญาต")
            continue
        total += len(src.encode("utf-8"))
        for kind, inc in _INCLUDE.findall(src):
            inc = inc.strip()
            if kind == "<" and inc not in allowed:
                errs.append(f"{name}: #include <{inc}> ไม่อยู่ในรายการ header ที่อนุญาต")
            elif kind == '"' and (inc not in names or "/" in inc or "\\" in inc):
                errs.append(f'{name}: #include "{inc}" ต้องเป็นไฟล์ในโฟลเดอร์เดียวกันเท่านั้น')
        code = _strip_comments(src)
        for m in _BANNED_TOKEN.finditer(code):
            errs.append(f"{name}: ห้ามใช้ {m.group(0).strip()}")
    if total > max_kb * 1024:
        errs.append(f"โค้ดรวม {total // 1024} KB เกินเพดาน {max_kb} KB")
    return list(dict.fromkeys(errs))


def _limits(cpu_s: int, mem_gb: float, fsize_mb: int = 512):
    def fn():
        try:
            os.setsid()
        except OSError:
            pass
        try:
            os.nice(10)
        except OSError:
            pass
        for lim, val in ((resource.RLIMIT_CPU, cpu_s), (resource.RLIMIT_AS, int(mem_gb * 1024**3)),
                         (resource.RLIMIT_FSIZE, fsize_mb * 1024**2), (resource.RLIMIT_CORE, 0)):
            try:
                resource.setrlimit(lim, (val, val))
            except (ValueError, OSError):
                pass
    return fn


_SANDBOX: list[str] | None = None
NOBODY = 65534
TMP_PREFIX = "rmb_cpp3d_"


def sandbox_prefix() -> list[str]:
    """คำสั่งนำหน้าสำหรับรันโปรแกรมที่คอมไพล์แล้ว: ปิดเครือข่าย + ลดสิทธิ์เป็น nobody (แตะไฟล์ใน Drive ไม่ได้)
    ใช้ได้เมื่อรันเป็น root (Colab) ถ้าไม่ใช่ root คืน [] (เครื่องนักพัฒนา: ใช้ rlimit + env ว่างอย่างเดียว)"""
    global _SANDBOX
    if _SANDBOX is None:
        _SANDBOX = []
        if hasattr(os, "geteuid") and os.geteuid() == 0 and shutil.which("unshare"):
            for cand in (["unshare", "-n", "--setgid", str(NOBODY), "--setuid", str(NOBODY)], ["unshare", "-n"]):
                try:
                    if subprocess.run(cand + ["true"], capture_output=True, timeout=10).returncode == 0:
                        _SANDBOX = cand
                        break
                except (OSError, subprocess.SubprocessError):
                    pass
    return list(_SANDBOX)


def _clean_env(tmp: str) -> dict:
    return {"PATH": "/usr/local/bin:/usr/bin:/bin", "HOME": tmp, "TMPDIR": tmp, "LANG": "C.UTF-8"}


def find_compiler() -> dict:
    """g++ หรือ clang++ ที่คอมไพล์ C++20 ได้จริง (ทดสอบด้วยโปรแกรมสั้น ๆ ครั้งเดียว)"""
    cand = [os.environ.get("RMB_CXX")] if os.environ.get("RMB_CXX") else []
    cand += ["g++", "clang++", "g++-13", "g++-12", "clang++-15", "clang++-14"]
    test = "#include <bit>\n#include <numbers>\n#include <span>\nint main(){std::span<int> s;return std::bit_width(8u)==4&&s.empty()?0:1;}\n"
    for cxx in cand:
        path = shutil.which(cxx or "")
        if not path:
            continue
        with tempfile.TemporaryDirectory(prefix="rmb_cxx_") as tmp:
            src = os.path.join(tmp, "t.cpp")
            open(src, "w").write(test)
            try:
                r = subprocess.run([path, "-std=c++20", src, "-o", os.path.join(tmp, "t")], capture_output=True,
                                   text=True, timeout=60)
                ok = r.returncode == 0 and subprocess.run([os.path.join(tmp, "t")], timeout=10).returncode == 0
            except (OSError, subprocess.SubprocessError):
                ok = False
        if ok:
            ver = subprocess.run([path, "--version"], capture_output=True, text=True).stdout.splitlines()[:1]
            return {"ok": True, "cxx": path, "version": (ver[0] if ver else cxx)}
    return {"ok": False, "cxx": None, "version": None}


class Cpp3D:
    def __init__(self, repo_dir: str | None, cfg: dict | None = None):
        self.repo = Path(repo_dir or os.environ.get("RMB_CPP3D_DIR") or "/content/cpp-3d-styles")
        self.cfg = {**DEFAULTS, **(cfg or {})}
        self.skill = self.repo / SKILL_SUB
        self.lib = self.skill / "library"
        self._styles: list[dict] | None = None
        self._compiler: dict | None = None
        self._lock = threading.Lock()

    # ------------------------------------------------------------ สถานะ / คลังสไตล์
    @property
    def available(self) -> bool:
        return (self.skill / "scripts" / "styles.py").is_file() and (self.lib / "recipes").is_dir()

    def compiler(self, refresh=False) -> dict:
        with self._lock:
            if self._compiler is None or refresh:
                self._compiler = find_compiler()
            return self._compiler

    def status(self) -> dict:
        c = self.compiler() if self.available else {"ok": False, "version": None}
        return {"available": self.available, "repo": str(self.repo), "styles": len(self.styles()) if self.available else 0,
                "compiler": c.get("version"), "compiler_ok": bool(c.get("ok")), "ffmpeg": bool(shutil.which("ffmpeg")),
                "sizes": self.cfg["sizes"], "seconds": self.cfg["seconds"], "fps": self.cfg["fps"],
                "license": LICENSE_NOTE,
                "hint": None if self.available else "ติ๊ก CPP3D ในขั้นที่ 2 ของ notebook แล้วรันใหม่ (โคลนเฉพาะซอร์ส ~50 MB)"}

    def styles(self) -> list[dict]:
        if self._styles is None:
            out = []
            for f in (self.lib / "recipes").glob("*.json") if self.available else []:
                try:
                    d = json.loads(f.read_text(encoding="utf-8"))
                except (OSError, ValueError):
                    continue
                r = d.get("recipe") or {}
                out.append({"n": int(d["number"]), "id": d["id"], "style": d.get("style", ""), "title": d.get("title", ""),
                            "action": d.get("action", ""), "signature": r.get("signature") or d.get("mechanism", ""),
                            "collection": d.get("collection", ""), "mood": r.get("mood", ""), "camera": r.get("camera", ""),
                            "light": r.get("light", ""), "tags": r.get("tags") or [],
                            "still": (self.lib / "stills" / f"{d['number']}.webp").is_file()})
            self._styles = sorted(out, key=lambda x: x["n"])
        return self._styles

    def search(self, q: str = "", limit: int = 60, collection: str = "") -> list[dict]:
        items = [s for s in self.styles() if not collection or s["collection"] == collection]
        q = (q or "").strip().lower().lstrip("#")
        if not q:
            return items[:limit]
        if q.isdigit():
            exact = [s for s in items if s["n"] == int(q)]
            return exact + [s for s in items if str(s["n"]).startswith(q) and s not in exact][:limit - len(exact)]
        words = [w for w in re.split(r"[^\w]+", q) if len(w) > 1]
        scored = []
        for s in items:
            hay = {"style": s["style"].lower(), "title": s["title"].lower(), "tags": " ".join(s["tags"]).lower(),
                   "text": f"{s['signature']} {s['action']} {s['collection']} {s['mood']} {s['light']}".lower()}
            score = 0
            for w in words:
                score += 6 * (w in hay["style"]) + 4 * (w in hay["title"]) + 3 * (w in hay["tags"]) + 1 * (w in hay["text"])
            if q in hay["style"] or q in hay["title"]:
                score += 10
            if score:
                scored.append((score, s))
        scored.sort(key=lambda x: (-x[0], x[1]["n"]))
        return [s for _, s in scored[:limit]]

    def recipe(self, n: int) -> dict:
        p = self.lib / "recipes" / f"{int(n)}.json"
        if not p.is_file():
            raise Cpp3DError(f"ไม่พบสไตล์ #{n}")
        return json.loads(p.read_text(encoding="utf-8"))

    def still(self, n: int) -> Path | None:
        p = self.lib / "stills" / f"{int(n)}.webp"
        return p if p.is_file() else None

    # ------------------------------------------------------------ ซอร์ส
    def extract(self, n: int, dest: str) -> tuple[Path, str]:
        """แยกซอร์สของสไตล์ (ใช้สคริปต์ของรีโปเอง) คืน (โฟลเดอร์ที่มี main.cpp, ตัวอักษร take)"""
        rec = self.recipe(n)
        r = subprocess.run([sys.executable, "-I", str(self.skill / "scripts" / "styles.py"), "extract", str(int(n)), dest],
                           cwd=str(self.skill), capture_output=True, text=True, timeout=120, env=_clean_env(dest + "_h"))
        if r.returncode != 0:
            raise Cpp3DError(f"แยกซอร์สสไตล์ #{n} ไม่สำเร็จ: {(r.stderr or r.stdout).strip()[-300:]}")
        units = sorted(p.parent for p in Path(dest).glob("src/*/build.sh"))
        if not units:
            raise Cpp3DError(f"ไม่พบซอร์สของสไตล์ #{n}")
        return units[0], rec["id"][-1]

    @staticmethod
    def build_info(unit: Path) -> tuple[str, list[str]]:
        """ไฟล์ .cpp หลัก + แฟล็กคณิตศาสตร์จาก build.sh ของสไตล์ (ส่วนใหญ่ main.cpp)"""
        try:
            txt = (unit / "build.sh").read_text(encoding="utf-8")
        except OSError:
            txt = ""
        line = next((l for l in txt.splitlines() if "++" in l and ".cpp" in l), "")
        m = re.search(r"([A-Za-z0-9_\-]+\.cpp)", line)
        main = m.group(1) if m and (unit / m.group(1)).is_file() else "main.cpp"
        flags = [f for f in ("-ffast-math",) if f in line]
        return main, flags

    @staticmethod
    def read_sources(unit: Path) -> dict[str, str]:
        return {p.name: p.read_text(encoding="utf-8", errors="replace") for p in sorted(unit.iterdir())
                if p.is_file() and p.suffix in (".cpp", ".hpp", ".h", ".hh", ".inl", ".cc")}

    @staticmethod
    def focus_files(rec: dict, files: dict[str, str]) -> list[str]:
        """ไฟล์ที่สูตรบอกให้แก้ (จาก entry.start/main, transfer, source) + main.cpp"""
        text = " ".join(str(x) for x in ((rec.get("entry") or {}).values())) + " " + str(rec.get("transfer", "")) + " " + \
            str((rec.get("recipe") or {}).get("source", ""))
        names = [n for n in files if re.search(r"\b" + re.escape(n) + r"\b", text)]
        main = next((n for n in ("main.cpp", "studio.cpp", "film.cpp") if n in files), None)
        return list(dict.fromkeys(([main] if main else []) + names))

    def check(self, files: dict[str, str]) -> list[str]:
        return check_source(files, self.cfg["allowed_headers"], int(self.cfg["max_source_kb"]))

    # ------------------------------------------------------------ คอมไพล์ / เรนเดอร์
    def compile(self, unit: Path) -> tuple[bool, str]:
        c = self.compiler()
        if not c.get("ok"):
            return False, "ไม่พบคอมไพเลอร์ C++20 (g++ หรือ clang++) รันขั้นที่ 2 ของ notebook ใหม่"
        tmp = str(unit)
        main, flags = self.build_info(unit)
        cmd = [c["cxx"], "-std=c++20", "-O3", "-fno-math-errno", "-ffp-contract=fast", *flags, "-w"]
        if "g++" in os.path.basename(c["cxx"]):
            cmd.append("-Wno-narrowing")
        cmd += [main, "-o", "render"]
        try:
            r = subprocess.run(cmd, cwd=tmp, capture_output=True, text=True, env=_clean_env(tmp),
                               timeout=int(self.cfg["compile_timeout"]),
                               preexec_fn=_limits(int(self.cfg["compile_timeout"]), max(4, self.cfg["mem_gb"])))
        except subprocess.TimeoutExpired:
            return False, f"คอมไพล์นานเกิน {self.cfg['compile_timeout']} วินาที"
        log = ((r.stderr or "") + (r.stdout or ""))[-6000:]
        if r.returncode != 0 or not (unit / "render").is_file():
            return False, log
        bad = check_binary(str(unit / "render"))
        if bad:
            (unit / "render").unlink()
            return False, "\n".join(bad)
        # ให้ผู้ใช้ nobody (ตอนรันใน sandbox) อ่าน/รันได้ แต่เขียนอะไรไม่ได้
        chain = [unit, *unit.parents][:6]
        root = next((i for i, p in enumerate(chain) if p.name.startswith(TMP_PREFIX)), None)
        for p in chain[:(root + 1) if root is not None else 1]:
            os.chmod(p, 0o755)
        os.chmod(unit / "render", 0o755)
        return True, log

    def workers(self) -> int:
        w = int(self.cfg.get("workers") or 0)
        return max(1, w or (os.cpu_count() or 2) - 1)

    def render(self, unit: Path, take: str, size: tuple[int, int], start: int, frames: int, out_mp4: str,
               progress=None, cancelled=None, title: str = "") -> dict:
        """รันโปรแกรมแบบแบ่งช่วงเฟรม (หลายโปรเซสพร้อมกัน) → ffmpeg ทีละช่วง → ต่อเป็นไฟล์เดียว"""
        w, h = size
        fb = w * h * 3
        n = max(1, min(self.workers(), frames // 6 or 1))
        bounds = [(start + frames * i // n, frames * (i + 1) // n - frames * i // n) for i in range(n)]
        bounds = [b for b in bounds if b[1] > 0]
        done = [0] * len(bounds)
        procs: list[subprocess.Popen] = []
        lock = threading.Lock()
        tmp = str(unit)
        exe = sandbox_prefix() + [str(unit / "render"), take]
        t0 = time.time()
        deadline = t0 + int(self.cfg["render_timeout"])

        def part(i, first, count):
            part_mp4 = os.path.join(tmp, f"part{i:02d}.mp4")
            ff = ["ffmpeg", "-hide_banner", "-nostdin", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24",
                  "-s", f"{w}x{h}", "-framerate", str(self.cfg["fps"]), "-i", "pipe:0", "-an",
                  "-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p", "-c:v", "libx264", "-preset", "fast",
                  "-crf", "17", "-threads", "1", "-g", str(self.cfg["fps"]), "-colorspace", "bt709", "-color_trc", "bt709",
                  "-color_primaries", "bt709", part_mp4]
            rp = subprocess.Popen(exe + [str(w), str(h), str(first), str(count)], cwd=tmp, stdout=subprocess.PIPE,
                                  stderr=subprocess.PIPE, env=_clean_env(tmp),
                                  preexec_fn=_limits(int(self.cfg["render_timeout"]), self.cfg["mem_gb"], 64))
            fp = subprocess.Popen(ff, stdin=subprocess.PIPE, stderr=subprocess.PIPE)
            with lock:
                procs.extend([rp, fp])
            err_buf = []
            threading.Thread(target=lambda: err_buf.append(rp.stderr.read()[-3000:]), daemon=True).start()
            got = 0
            try:
                while got < count:
                    if (cancelled and cancelled()) or time.time() > deadline:
                        raise Cpp3DError("ยกเลิกแล้ว" if cancelled and cancelled() else "เรนเดอร์นานเกินกำหนด")
                    buf = rp.stdout.read(fb)
                    if not buf or len(buf) < fb:
                        break
                    fp.stdin.write(buf)
                    got += 1
                    done[i] = got
                    if progress:
                        progress(sum(done), frames)
                extra = rp.stdout.read(1)
            finally:
                try:
                    fp.stdin.close()
                except OSError:
                    pass
            rc = rp.wait(timeout=30)
            frc = fp.wait(timeout=120)
            msg = (err_buf[0].decode("utf-8", "replace") if err_buf and isinstance(err_buf[0], bytes) else "").strip()
            if got != count or extra:
                raise Cpp3DError(f"โปรแกรมส่งเฟรมไม่ครบ/เกิน (ช่วง {first}+{count}: ได้ {got} เฟรม, exit {rc}) {msg[-400:]}")
            if rc != 0 or frc != 0:
                raise Cpp3DError(f"เรนเดอร์ช่วง {first}+{count} ไม่ผ่าน (C++ {rc}, ffmpeg {frc}) {msg[-400:]}")
            return part_mp4

        try:
            with ThreadPoolExecutor(max_workers=len(bounds)) as ex:
                parts = list(ex.map(lambda a: part(*a), [(i, f, c) for i, (f, c) in enumerate(bounds)]))
        except Exception:
            with lock:
                for p in procs:
                    if p.poll() is None:
                        p.kill()
            raise
        lst = os.path.join(tmp, "parts.txt")
        open(lst, "w").write("".join(f"file '{p}'\n" for p in parts))
        tmp_out = os.path.join(tmp, "final.mp4")
        r = subprocess.run(["ffmpeg", "-hide_banner", "-nostdin", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0",
                            "-i", lst, "-c", "copy", "-movflags", "+faststart", "-metadata", f"title={title}",
                            "-metadata", f"comment={LICENSE_NOTE}", tmp_out], capture_output=True, text=True)
        if r.returncode != 0:
            raise Cpp3DError(f"ต่อไฟล์ไม่สำเร็จ: {r.stderr[-300:]}")
        os.makedirs(os.path.dirname(out_mp4), exist_ok=True)
        part_out = out_mp4 + ".part"
        shutil.copyfile(tmp_out, part_out)
        os.replace(part_out, out_mp4)
        return {"frames": frames, "workers": len(bounds), "seconds": round(time.time() - t0, 1),
                "spf": round((time.time() - t0) * len(bounds) / max(1, frames), 2)}
