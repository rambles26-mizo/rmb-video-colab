"""Studio Registry: เมนูซ้าย + การ์ดหน้า Home ของ RMB Studio (Unified Shell เฟส 1)

อ่าน `config/studios.yaml` (+ `WORK_DIR/studios.local.yaml` ถ้ามี) ตรวจความถูกต้อง แล้วคืนรายการที่หน้าเว็บวาดได้ทันที
รายการที่ผิดถูกตัดทิ้งพร้อมข้อความใน `errors` (หน้าเว็บไม่ล้มเพราะไฟล์ config พิมพ์ผิด)
ไม่แตะหลังบ้านเดิม: ทุกรายการชี้ไปที่หน้า (view) ที่มีอยู่แล้ว หรือเป็นลิงก์ภายนอก

เฟส 3b (v2.16): Colab อื่น (เช่น rmb-music-colab) แจ้งลิงก์ของตัวเองผ่านไฟล์บน Drive
    /RMB_AutoFlow/_System/studios/<id>.json = {"id", "url", "state": "running"|"stopped", "updated_at", "ttl_s", ...}
รายการ external ที่ id (หรือฟิลด์ beacon) ตรงกับไฟล์ ได้ลิงก์ + ไฟสถานะ (live: on / stale / off) โดยไม่ต้องกรอก Secret
ลำดับลิงก์: env (url_env, ตั้งเองชนะเสมอ) > ไฟล์แจ้งลิงก์ที่ยังสด > url ใน yaml
"""
from __future__ import annotations

import json
import os
import re
import time

import yaml

VIEWS = ("home", "studio", "story", "tools", "gallery", "dashboard")
TOOL_SUBS = ("up", "c3")
IN_MODES = ("p2i", "t2v", "i2v", "i2s", "v2x", "fl2v")
STATUSES = ("ready", "soon")
CATS = ("home", "create", "enhance", "production", "automate", "system")   # v3: 6 หมวดของเมนูซ้าย (ไม่บังคับ · Classic ไม่ใช้)
_HEX = re.compile(r"^#[0-9a-fA-F]{6}$")
_ID = re.compile(r"^[a-z0-9_]{1,32}$")
_ENV = re.compile(r"^[A-Z][A-Z0-9_]{1,63}$")
BEACON_SUB = os.path.join("_System", "studios")
BEACON_TTL = 180                 # วินาที: Colab เขียนไฟล์ทุก ~60 วิ เกินนี้ = เงียบ (อาจปิดไปแล้ว)
BEACON_MAX_BYTES = 64 * 1024
DEFAULT_AUTOFLOW_ROOT = "/content/drive/MyDrive/RMB_AutoFlow"


def _read(path: str) -> dict:
    with open(path, encoding="utf-8") as fh:
        data = yaml.safe_load(fh) or {}
    if not isinstance(data, dict):
        raise ValueError(f"{os.path.basename(path)} ต้องเป็น mapping")
    return data


def merge(base: dict, local: dict) -> dict:
    """รวมไฟล์ local ทับไฟล์หลัก: groups/items ที่ id ตรงกันทับทีละฟิลด์ id ใหม่ต่อท้าย"""
    out = {"version": local.get("version", base.get("version", 1))}
    for key in ("groups", "items", "categories"):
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


def read_beacons(root: str | None, now: float | None = None) -> dict[str, dict]:
    """อ่าน <root>/_System/studios/*.json → {id: {url, state, age_s, ttl_s, live}} · ไฟล์เสีย/ใหญ่เกิน/ลิงก์ไม่ใช่ http(s) ข้าม"""
    out: dict[str, dict] = {}
    d = os.path.join(root, BEACON_SUB) if root else ""
    if not d or not os.path.isdir(d):
        return out
    now = time.time() if now is None else now
    for name in sorted(os.listdir(d)):
        bid, ext = os.path.splitext(name)
        if ext != ".json" or not _ID.match(bid):
            continue
        path = os.path.join(d, name)
        try:
            if os.path.getsize(path) > BEACON_MAX_BYTES:
                continue
            with open(path, encoding="utf-8") as fh:
                b = json.load(fh)
        except (OSError, ValueError):
            continue
        if not isinstance(b, dict) or (b.get("id") not in (None, bid)):
            continue
        try:
            updated = float(b.get("updated_at") or 0)
            ttl = max(30.0, min(float(b.get("ttl_s") or BEACON_TTL), 3600.0))
        except (TypeError, ValueError):
            continue
        state = "stopped" if b.get("state") == "stopped" else "running"
        age = max(0.0, now - updated) if updated else None
        live = "off" if state == "stopped" else "on" if age is not None and age <= ttl else "stale"
        out[bid] = {"url": _url(b.get("url")), "state": state, "age_s": None if age is None else round(age),
                    "ttl_s": round(ttl), "live": live, "label": str(b.get("label") or "")[:40]}
    return out


def _ago(sec) -> str:
    if sec is None:
        return "ไม่ทราบเวลา"
    return f"{int(sec)} วินาที" if sec < 90 else f"{int(sec // 60)} นาที" if sec < 5400 else f"{int(sec // 3600)} ชั่วโมง"


def validate(raw: dict, env=None, beacons: dict | None = None) -> dict:
    env = os.environ if env is None else env
    beacons = beacons or {}
    errors: list[str] = []
    groups, gorder = [], {}
    for g in raw.get("groups") or []:
        gid = str((g or {}).get("id") or "")
        if not _ID.match(gid) or gid in gorder:
            errors.append(f"group {gid or '?'}: id ไม่ถูกต้องหรือซ้ำ")
            continue
        gorder[gid] = len(groups)
        groups.append({"id": gid, "label": str(g.get("label") or gid)})

    # v3: categories (id ใน CATS, label / label_en, color #RRGGBB) · ผิด = ข้ามพร้อม error (หน้าเว็บใช้สีจาก tokens.css)
    categories, cseen = [], set()
    for c in raw.get("categories") or []:
        c = c if isinstance(c, dict) else {}
        cid = str(c.get("id") or "")
        if cid not in CATS or cid in cseen:
            errors.append(f"category {cid or '?'}: id ต้องเป็นหนึ่งใน {', '.join(CATS)} และไม่ซ้ำ")
            continue
        color = c.get("color")
        if color is not None and not _HEX.match(str(color)):
            errors.append(f"category {cid}: color ต้องเป็น #RRGGBB (ใช้สีเริ่มต้นแทน)")
            color = None
        cseen.add(cid)
        categories.append({"id": cid, "label": str(c.get("label") or cid), "label_en": str(c.get("label_en") or c.get("label") or cid),
                           "color": color})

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
        env_url = _url(env.get(url_env)) if url_env else None
        bid = str(it.get("beacon") or iid)
        bc = beacons.get(bid) if view is None else None
        beacon_url = bc["url"] if bc and bc["state"] == "running" else None
        url = env_url or beacon_url or _url(it.get("url"))
        source = "env" if env_url else "beacon" if beacon_url else "config" if url else None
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
        live = bc["live"] if bc else None
        if kind == "external" and bc and status == "ready":
            if live == "off":
                hint = "Colab ปิดอยู่ · เปิด Colab ของสตูดิโอนี้แล้วลิงก์จะขึ้นเองภายใน 1 นาที"
            elif live == "stale":
                hint = f"ไม่มีสัญญาณจาก Colab มา {_ago(bc['age_s'])} · อาจปิดไปแล้ว (ลิงก์อาจใช้ไม่ได้)"
        if kind == "external" and not url and status == "ready" and not hint:
            hint = (f"ยังไม่มีลิงก์: เปิด Colab ของสตูดิโอนี้แล้วลิงก์จะขึ้นเองภายใน 1 นาที (หรือใส่ {url_env} ใน Colab Secrets)"
                    if url_env else "ยังไม่ได้ตั้งลิงก์")
        cat = it.get("cat")
        if cat is not None and cat not in CATS:
            errors.append(f"{where}: cat ต้องเป็นหนึ่งใน {', '.join(CATS)} (ไม่ใช้ค่านี้)")
            cat = None
        color = it.get("color")
        if color is not None and not _HEX.match(str(color)):
            errors.append(f"{where}: color ต้องเป็น #RRGGBB (ไม่ใช้ค่านี้)")
            color = None
        seen.add(iid)
        items.append({"id": iid, "cat": cat, "color": color, "label": str(it.get("label") or iid), "icon": str(it.get("icon") or "•")[:4],
                      "group": group, "kind": kind, "view": view, "sub": sub, "in_modes": list(modes),
                      "url": url, "url_env": url_env, "status": status, "badge": str(it.get("badge") or "")[:16],
                      "desc": str(it.get("desc") or ""), "hint": hint, "source": source,
                      "live": live, "live_age_s": bc["age_s"] if bc else None,
                      "order": it.get("order") if isinstance(it.get("order"), (int, float)) else n})
    items.sort(key=lambda x: (gorder.get(x["group"], 99), x["order"]))
    return {"version": raw.get("version", 1), "groups": groups, "items": items, "categories": categories, "errors": errors}


def load(repo_dir: str, work_dir: str | None = None, env=None, autoflow_root: str | None = None) -> dict:
    """อ่าน registry หลัก + local แล้วตรวจ · ไฟล์หลักเสีย → คืนเมนูว่างพร้อม error (หน้าเว็บกลับไปใช้แท็บบนแบบเดิม)
    autoflow_root: โฟลเดอร์ RMB_AutoFlow บน Drive ที่มี _System/studios/ (ค่าเริ่มต้นจาก env RMB_AUTOFLOW_ROOT)"""
    env = os.environ if env is None else env
    errors: list[str] = []
    try:
        raw = _read(os.path.join(repo_dir, "config", "studios.yaml"))
    except (OSError, ValueError, yaml.YAMLError) as e:
        return {"version": 1, "groups": [], "items": [], "categories": [], "errors": [f"อ่าน config/studios.yaml ไม่ได้: {e}"]}
    local = os.path.join(work_dir, "studios.local.yaml") if work_dir else None
    if local and os.path.exists(local):
        try:
            raw = merge(raw, _read(local))
        except (OSError, ValueError, yaml.YAMLError) as e:
            errors.append(f"ข้าม studios.local.yaml: {e}")
    try:   # P7: หา RMB_Studio ที่เปลี่ยนชื่อแล้วด้วย
        import drive_paths
        root = drive_paths.autoflow_root(autoflow_root, env)
    except ImportError:
        root = autoflow_root or env.get("RMB_AUTOFLOW_ROOT") or DEFAULT_AUTOFLOW_ROOT
    out = validate(raw, env, read_beacons(root))
    out["errors"] = errors + out["errors"]
    return out
