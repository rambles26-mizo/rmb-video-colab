"""Studio Registry: เมนูซ้าย + การ์ดหน้า Home ของ RMB Studio (Unified Shell เฟส 1)

อ่าน `config/studios.yaml` (+ `WORK_DIR/studios.local.yaml` ถ้ามี) ตรวจความถูกต้อง แล้วคืนรายการที่หน้าเว็บวาดได้ทันที
รายการที่ผิดถูกตัดทิ้งพร้อมข้อความใน `errors` (หน้าเว็บไม่ล้มเพราะไฟล์ config พิมพ์ผิด)
ไม่แตะหลังบ้านเดิม: ทุกรายการชี้ไปที่หน้า (view) ที่มีอยู่แล้ว หรือเป็นลิงก์ภายนอก
"""
from __future__ import annotations

import os
import re

import yaml

VIEWS = ("home", "studio", "story", "tools", "gallery", "dashboard")
TOOL_SUBS = ("up", "c3")
IN_MODES = ("p2i", "t2v", "i2v", "i2s", "v2x", "fl2v")
STATUSES = ("ready", "soon")
_ID = re.compile(r"^[a-z0-9_]{1,32}$")
_ENV = re.compile(r"^[A-Z][A-Z0-9_]{1,63}$")


def _read(path: str) -> dict:
    with open(path, encoding="utf-8") as fh:
        data = yaml.safe_load(fh) or {}
    if not isinstance(data, dict):
        raise ValueError(f"{os.path.basename(path)} ต้องเป็น mapping")
    return data


def merge(base: dict, local: dict) -> dict:
    """รวมไฟล์ local ทับไฟล์หลัก: groups/items ที่ id ตรงกันทับทีละฟิลด์ id ใหม่ต่อท้าย"""
    out = {"version": local.get("version", base.get("version", 1))}
    for key in ("groups", "items"):
        rows = [dict(x) for x in (base.get(key) or []) if isinstance(x, dict)]
        idx = {r.get("id"): r for r in rows}
        for x in local.get(key) or []:
            if not isinstance(x, dict):
                continue
            if x.get("id") in idx:
                idx[x["id"]].update(x)
            else:
                rows.append(dict(x))
                idx[x.get("id")] = rows[-1]
        out[key] = rows
    return out


def _url(v) -> str | None:
    v = str(v or "").strip()
    return v if re.match(r"^https?://[^\s\"'<>]+$", v) else None


def validate(raw: dict, env=None) -> dict:
    env = os.environ if env is None else env
    errors: list[str] = []
    groups, gorder = [], {}
    for g in raw.get("groups") or []:
        gid = str((g or {}).get("id") or "")
        if not _ID.match(gid) or gid in gorder:
            errors.append(f"group {gid or '?'}: id ไม่ถูกต้องหรือซ้ำ")
            continue
        gorder[gid] = len(groups)
        groups.append({"id": gid, "label": str(g.get("label") or gid)})

    items, seen = [], set()
    for n, it in enumerate(raw.get("items") or []):
        it = it if isinstance(it, dict) else {}
        iid = str(it.get("id") or "")
        where = f"item {iid or n + 1}"
        if not _ID.match(iid) or iid in seen:
            errors.append(f"{where}: id ต้องเป็น a-z0-9_ และไม่ซ้ำ")
            continue
        if it.get("hidden"):
            seen.add(iid)
            continue
        view = it.get("view")
        if view is not None and view not in VIEWS:
            errors.append(f"{where}: view '{view}' ไม่มีใน Studio ({', '.join(VIEWS)})")
            continue
        status = it.get("status") or "ready"
        if status not in STATUSES:
            errors.append(f"{where}: status '{status}' ใช้ได้แค่ {', '.join(STATUSES)}")
            continue
        sub = it.get("sub")
        if sub is not None and (view != "tools" or sub not in TOOL_SUBS):
            errors.append(f"{where}: sub ใช้ได้กับ view: tools เท่านั้น ({', '.join(TOOL_SUBS)})")
            continue
        modes = it.get("in_modes") or []
        if modes and (view != "studio" or not isinstance(modes, list) or any(m not in IN_MODES for m in modes)):
            errors.append(f"{where}: in_modes ใช้ได้กับ view: studio เท่านั้น ({', '.join(IN_MODES)})")
            continue
        url_env = it.get("url_env")
        if url_env is not None and not _ENV.match(str(url_env)):
            errors.append(f"{where}: url_env ต้องเป็นชื่อ env ตัวพิมพ์ใหญ่")
            continue
        url = _url(env.get(url_env)) if url_env else None
        url = url or _url(it.get("url"))
        if it.get("url") and not _url(it.get("url")):
            errors.append(f"{where}: url ต้องขึ้นต้น http:// หรือ https:// (ไม่ใช้ลิงก์นี้)")
        if view is None and not url_env and not it.get("url") and status == "ready":
            errors.append(f"{where}: ต้องมี view หรือ url / url_env")
            continue
        group = it.get("group") if it.get("group") in gorder else (groups[0]["id"] if groups else "main")
        if it.get("group") and it.get("group") not in gorder:
            errors.append(f"{where}: ไม่มี group '{it.get('group')}' ย้ายไป '{group}'")
        kind = "view" if view else "external"
        hint = ""
        if kind == "external" and not url and status == "ready":
            hint = f"ยังไม่ได้ตั้งลิงก์: ใส่ {url_env} ใน Colab Secrets แล้วรีสตาร์ท Studio" if url_env else "ยังไม่ได้ตั้งลิงก์"
        seen.add(iid)
        items.append({"id": iid, "label": str(it.get("label") or iid), "icon": str(it.get("icon") or "•")[:4],
                      "group": group, "kind": kind, "view": view, "sub": sub, "in_modes": list(modes),
                      "url": url, "url_env": url_env, "status": status, "badge": str(it.get("badge") or "")[:16],
                      "desc": str(it.get("desc") or ""), "hint": hint,
                      "order": it.get("order") if isinstance(it.get("order"), (int, float)) else n})
    items.sort(key=lambda x: (gorder.get(x["group"], 99), x["order"]))
    return {"version": raw.get("version", 1), "groups": groups, "items": items, "errors": errors}


def load(repo_dir: str, work_dir: str | None = None, env=None) -> dict:
    """อ่าน registry หลัก + local แล้วตรวจ · ไฟล์หลักเสีย → คืนเมนูว่างพร้อม error (หน้าเว็บกลับไปใช้แท็บบนแบบเดิม)"""
    errors: list[str] = []
    try:
        raw = _read(os.path.join(repo_dir, "config", "studios.yaml"))
    except (OSError, ValueError, yaml.YAMLError) as e:
        return {"version": 1, "groups": [], "items": [], "errors": [f"อ่าน config/studios.yaml ไม่ได้: {e}"]}
    local = os.path.join(work_dir, "studios.local.yaml") if work_dir else None
    if local and os.path.exists(local):
        try:
            raw = merge(raw, _read(local))
        except (OSError, ValueError, yaml.YAMLError) as e:
            errors.append(f"ข้าม studios.local.yaml: {e}")
    out = validate(raw, env)
    out["errors"] = errors + out["errors"]
    return out
