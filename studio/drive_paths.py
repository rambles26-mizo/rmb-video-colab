"""DrivePaths (RMB Studio v3 · P6): หา path บน Google Drive ตาม "บทบาท" แทนการต่อสตริงเองในแต่ละไฟล์

root (โฟลเดอร์ศูนย์กลาง) เลือกตามลำดับ:
    1. env RMB_STUDIO_ROOT ที่มีอยู่จริง
    2. env RMB_AUTOFLOW_ROOT ที่มีอยู่จริง
    3. โฟลเดอร์ข้างกันชื่อ RMB_Studio (หลังเปลี่ยนชื่อ RMB_AutoFlow → RMB_Studio ใน P7) หรือ RMB_AutoFlow
    4. ไม่มีเลย = ค่าจาก env หรือ /content/drive/MyDrive/RMB_AutoFlow (ยังไม่สร้างโฟลเดอร์ให้)
→ เปลี่ยนชื่อโฟลเดอร์ใน P7 แล้ว Studio หาเจอเองโดยไม่ต้องแก้ notebook ทันที

บทบาทระดับ root   : root, system, pipelines, studios, events, trash, inbox, assets, gallery, projects
บทบาทในโปรเจกต์   : project, manifest, input, storyboard, references, chunks, previews, final (01_Input … 06_Final ชื่อเดิม)
บทบาทของโหมด Manual: work (WORK_DIR), refmods, outputs (ไม่ย้าย ไม่เปลี่ยน)
"""
from __future__ import annotations

import os
import re

DEFAULT_PARENT = "/content/drive/MyDrive"
NAMES = ("RMB_Studio", "RMB_AutoFlow")          # ชื่อใหม่ก่อน ชื่อเดิมตามหลัง

ROOT_ROLES = {
    "root": "",
    "system": "_System",
    "pipelines": "_System/pipelines",
    "studios": "_System/studios",
    "events": "_System/events",
    "trash": "_System/trash",
    "inbox": "00_Inbox",
    "assets": "00_Assets_Clone",
    "gallery": "02_Gallery_Global",
    "projects": "Projects",
}
PROJECT_ROLES = {
    "project": "",
    "manifest": "manifest.json",
    "input": "01_Input",
    "storyboard": "02_Storyboard",
    "references": "03_References",
    "chunks": "04_Chunks",
    "previews": "05_LINE_Previews",
    "final": "06_Final",
}
WORK_ROLES = ("work", "refmods", "outputs")
PROJECT_ID = re.compile(r"^[\w\-ก-๙]{1,80}$")


def resolve_root(env: dict | None = None, parent: str = DEFAULT_PARENT) -> tuple[str, str]:
    """คืน (root, ที่มา) ที่มา = env:RMB_STUDIO_ROOT | env:RMB_AUTOFLOW_ROOT | renamed | found | default"""
    env = os.environ if env is None else env
    given = [(k, env.get(k)) for k in ("RMB_STUDIO_ROOT", "RMB_AUTOFLOW_ROOT") if env.get(k)]
    for k, v in given:
        if os.path.isdir(v):
            return os.path.normpath(v), "env:" + k
    for _, v in given:                                   # env ชี้ชื่อเดิมที่ถูกเปลี่ยนชื่อไปแล้ว → หาโฟลเดอร์ข้างกัน
        base = os.path.dirname(os.path.normpath(v))
        for n in NAMES:
            if os.path.isdir(os.path.join(base, n)):
                return os.path.join(base, n), "renamed"
    for n in NAMES:
        if os.path.isdir(os.path.join(parent, n)):
            return os.path.join(parent, n), "found"
    return os.path.normpath(given[0][1]) if given else os.path.join(parent, NAMES[1]), "default"


def autoflow_root(explicit: str | None = None, env: dict | None = None, parent: str = DEFAULT_PARENT) -> str:
    """P7: root ของ AutoFlow / Studio สำหรับโมดูลที่เคยอ่าน env RMB_AUTOFLOW_ROOT ตรง ๆ
    ส่ง explicit = ใช้ค่านั้นเลย · ไม่ส่ง = resolve_root() (เปลี่ยนชื่อ RMB_AutoFlow → RMB_Studio แล้วยังหาเจอ)"""
    return explicit or resolve_root(env, parent)[0]


def manual_dirs(work_dir: str, root: str | None = None, env: dict | None = None) -> dict:
    """P7: โฟลเดอร์ input / output ของโหมด Manual (ComfyUI --input-directory / --output-directory)

    ของเดิมก่อนเสมอ: WORK_DIR/refmods และ WORK_DIR/outputs ที่ยังมีอยู่ = ใช้ต่อ (ไม่ย้ายอะไรเอง)
    ถูกย้ายไป <RMB_Studio>/00_Assets_Clone และ 02_Gallery_Global แล้ว (ของเดิมหายไป) = ใช้ที่ใหม่
    ไม่มีทั้งคู่ = ที่ใหม่ถ้า root ชื่อ RMB_Studio แล้ว ไม่งั้นของเดิม"""
    root = root or resolve_root(env)[0]
    renamed = os.path.basename(os.path.normpath(root)) == NAMES[0]
    out = {"root": root, "layout": {}}
    for key, legacy_name, role in (("refmods", "refmods", "assets"), ("outputs", "outputs", "gallery")):
        legacy = os.path.join(work_dir, legacy_name)
        new = os.path.join(root, ROOT_ROLES[role])
        if os.path.isdir(legacy):
            out[key], out["layout"][key] = legacy, "legacy"
        elif os.path.isdir(new) or renamed:
            out[key], out["layout"][key] = new, "studio"
        else:
            out[key], out["layout"][key] = legacy, "legacy"
    return out


def check_project(pid: str) -> str:
    pid = str(pid or "").strip()
    if not PROJECT_ID.match(pid) or pid.startswith("."):
        raise ValueError("รหัสโปรเจกต์ใช้ได้เฉพาะตัวอักษร ตัวเลข _ - (ไม่เกิน 80 ตัว)")
    return pid


class DrivePaths:
    def __init__(self, root: str | None = None, work_dir: str | None = None, input_dir: str | None = None,
                 output_dir: str | None = None, env: dict | None = None):
        if root:
            self.root, self.source = os.path.normpath(root), "given"
        else:
            self.root, self.source = resolve_root(env)
        self.work_dir = work_dir
        self.input_dir = input_dir or (os.path.join(work_dir, "refmods") if work_dir else None)
        self.output_dir = output_dir or (os.path.join(work_dir, "outputs") if work_dir else None)

    def path(self, role: str, project: str | None = None, *parts: str) -> str:
        """path ของบทบาท (+ ส่วนต่อท้าย) · บทบาทในโปรเจกต์ต้องส่ง project"""
        if role in ROOT_ROLES:
            base = os.path.join(self.root, *ROOT_ROLES[role].split("/")) if ROOT_ROLES[role] else self.root
        elif role in PROJECT_ROLES:
            if not project:
                raise ValueError(f"บทบาท {role} ต้องระบุโปรเจกต์")
            pdir = os.path.join(self.root, "Projects", check_project(project))
            base = os.path.join(pdir, PROJECT_ROLES[role]) if PROJECT_ROLES[role] else pdir
        elif role in WORK_ROLES:
            base = {"work": self.work_dir, "refmods": self.input_dir, "outputs": self.output_dir}[role]
            if not base:
                raise ValueError(f"ยังไม่ได้ตั้ง {role}")
        else:
            raise KeyError(role)
        for p in parts:
            if not p or p.startswith(("/", "\\")) or ".." in p.replace("\\", "/").split("/"):
                raise ValueError("ส่วนต่อท้าย path ไม่ถูกต้อง")
        return os.path.join(base, *parts)

    def describe(self, project: str | None = None) -> dict:
        """สำหรับ GET /api/paths: path + มีอยู่จริงไหม ของทุกบทบาท (ไม่สร้างโฟลเดอร์)"""
        def row(role, pid=None):
            try:
                p = self.path(role, pid)
            except (ValueError, KeyError):
                return None
            return {"path": p, "exists": os.path.exists(p)}
        out = {"root": self.root, "source": self.source, "renamed": os.path.basename(self.root) == NAMES[0],
               "roles": {r: row(r) for r in ROOT_ROLES}, "work": {r: row(r) for r in WORK_ROLES},
               "project_roles": {k: v or "." for k, v in PROJECT_ROLES.items()}}
        if project:
            out["project"] = {"id": project, "roles": {r: row(r, project) for r in PROJECT_ROLES}}
        return out
