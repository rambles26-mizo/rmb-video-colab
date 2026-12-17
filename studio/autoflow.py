"""สถานะ AutoFlow: การเชื่อม Studio ↔ Google Apps Script (State Broker) ↔ n8n ↔ LINE OA (MIZO Flow)

ค่าทั้งหมดอ่านจาก environment variable ที่ notebook ส่งมาจาก Colab Secrets เท่านั้น (ไม่เขียนลง repo / log):
- RMB_BROKER_URL     URL ของ Apps Script Web App (…/exec) หรือ endpoint ของ Broker
- RMB_BROKER_TOKEN   (ไม่บังคับ) ส่งใน body และ header Authorization ไม่ใส่ใน URL
- RMB_BROKER_SECRET  (ไม่บังคับ) ใช้เซ็น body ด้วย HMAC-SHA256 → header X-RMB-Signature และฟิลด์ sig
- RMB_WEBHOOK_URL    Webhook แจ้งเตือน (n8n / Discord / ntfy / Telegram) ดู notify.py
- RMB_AUTOFLOW       (ไม่บังคับ) 1 = เปิดโหมด AutoFlow แม้ยังไม่มี URL (ไฟเขียวแบบ "เปิดโหมดแล้ว")

สถานะที่ส่งให้หน้าเว็บ: unset (เทา) / ok (เขียว) / warn (ส้ม: กำลังตรวจ หรือ Broker ต้องตั้งสิทธิ์) / bad (แดง: error / timeout)
ถ้ายังไม่ได้ตั้งค่าอะไรเลย ไม่มีการยิงเช็กและไม่มี error ค้าง
"""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request

import notify

ENV_KEYS = ("RMB_BROKER_URL", "RMB_BROKER_TOKEN", "RMB_BROKER_SECRET", "RMB_WEBHOOK_URL")
CHECK_EVERY_S = 300
TIMEOUT_S = 8


def _env(k: str) -> str:
    return os.environ.get(k, "").strip()


def config() -> dict:
    return {"broker": _env("RMB_BROKER_URL"), "token": _env("RMB_BROKER_TOKEN"), "secret": _env("RMB_BROKER_SECRET"),
            "webhook": notify.webhook_url(), "mode": _env("RMB_AUTOFLOW").lower() in ("1", "true", "yes", "on")}


def mask(url: str) -> str:
    """เหลือแค่โดเมน ไม่ให้ path/query (ที่อาจมี token หรือ id ของ Apps Script) หลุดไปหน้าเว็บ"""
    try:
        u = urllib.parse.urlparse(url.removeprefix("ntfy+"))
        return u.netloc or "?"
    except ValueError:
        return "?"


def _sign(secret: str, body: bytes) -> str:
    return hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()


def ping_broker(cfg: dict, timeout: float = TIMEOUT_S) -> dict:
    """POST {action:"ping"} ไปที่ Broker (Apps Script อ่าน token จาก body ได้ เพราะ doPost อ่าน header ไม่ได้)
    Apps Script ตอบ 302 ไป script.googleusercontent.com แล้ว urllib ตามไปด้วย GET เอง"""
    url = cfg["broker"]
    payload = {"action": "ping", "source": "rmb-studio", "ts": int(time.time())}
    if cfg.get("token"):
        payload["token"] = cfg["token"]
    body = json.dumps(payload, separators=(",", ":")).encode()
    headers = {"Content-Type": "application/json", "User-Agent": "RMB-Video-Studio"}
    if cfg.get("token"):
        headers["Authorization"] = f"Bearer {cfg['token']}"
    if cfg.get("secret"):
        headers["X-RMB-Signature"] = _sign(cfg["secret"], body)
    t0 = time.time()
    host = mask(url)
    try:
        with urllib.request.urlopen(urllib.request.Request(url, data=body, headers=headers, method="POST"),
                                    timeout=timeout) as r:
            final, raw = r.geturl(), r.read(65536)
        ms = round((time.time() - t0) * 1000)
    except urllib.error.HTTPError as e:
        return {"state": "bad", "text": f"Broker {host} ตอบ HTTP {e.code}", "code": e.code}
    except TimeoutError:
        return {"state": "bad", "text": f"Broker {host} ไม่ตอบภายใน {timeout:g} วินาที (timeout)"}
    except (urllib.error.URLError, OSError, ValueError) as e:
        reason = getattr(e, "reason", e)
        if isinstance(reason, TimeoutError) or "timed out" in str(reason):
            return {"state": "bad", "text": f"Broker {host} ไม่ตอบภายใน {timeout:g} วินาที (timeout)"}
        return {"state": "bad", "text": f"ต่อ Broker {host} ไม่ได้: {type(reason).__name__}"}
    if "accounts.google.com" in final or "ServiceLogin" in final:
        return {"state": "warn", "text": f"Broker {host} ต้องล็อกอิน: ตั้ง Deploy → Who has access = Anyone", "ms": ms}
    try:
        data = json.loads(raw.decode("utf-8", "replace"))
    except ValueError:
        data = None
    if isinstance(data, dict) and (data.get("ok") is False or data.get("error")):
        err = str(data.get("error") or data.get("message") or "ok=false")[:120]
        return {"state": "bad", "text": f"Broker {host} ตอบ error: {err}", "ms": ms}
    return {"state": "ok", "text": f"Broker {host} ตอบใน {ms} ms", "ms": ms}


class AutoFlow:
    def __init__(self):
        self.result: dict | None = None
        self.checked_at = 0.0
        self.sig = None          # ค่าตั้งที่ใช้ตรวจครั้งล่าสุด ถ้าเปลี่ยนให้ตรวจใหม่

    def _signature(self, cfg: dict) -> tuple:
        return (cfg["broker"], bool(cfg["token"]), bool(cfg["secret"]), cfg["webhook"], cfg["mode"])

    def check(self) -> dict:
        """ยิงเช็กจริง (เรียกจาก thread) คืน brief ล่าสุด"""
        cfg = config()
        self.sig = self._signature(cfg)
        self.result = ping_broker(cfg) if cfg["broker"] else None
        self.checked_at = time.time()
        return self.brief()

    def brief(self) -> dict:
        cfg = config()
        parts = []
        if cfg["broker"]:
            parts.append("Broker")
        if cfg["webhook"]:
            parts.append(f"Webhook ({notify.kind(cfg['webhook'])})")
        if not parts and not cfg["mode"]:
            return {"state": "unset", "text": "ยังไม่ได้ตั้งค่า (ใส่ RMB_BROKER_URL หรือ RMB_WEBHOOK_URL ใน Colab Secrets)",
                    "configured": False}
        out = {"configured": True, "parts": parts, "checked_at": self.checked_at or None}
        last = notify.last
        if cfg["broker"]:
            if self.result is None or self.sig != self._signature(cfg):
                return {**out, "state": "warn", "text": f"Broker {mask(cfg['broker'])} กำลังตรวจการเชื่อมต่อ…"}
            r = dict(self.result)
            if r["state"] == "ok" and last and not last["ok"]:
                r = {"state": "warn", "text": f"{r['text']} · แต่ส่ง Webhook ล่าสุดไม่สำเร็จ ({last['error']})"}
            return {**out, **r}
        if cfg["webhook"]:
            host = mask(cfg["webhook"])
            if last and not last["ok"]:
                return {**out, "state": "bad", "text": f"ส่ง Webhook {host} ไม่สำเร็จ: {last['error']}"}
            if last and last["ok"]:
                return {**out, "state": "ok", "text": f"Webhook {host} ส่งล่าสุดสำเร็จ ({time.strftime('%H:%M', time.localtime(last['at']))})"}
            return {**out, "state": "ok", "text": f"Webhook {host} ตั้งค่าแล้ว (ยังไม่มีการส่ง)"}
        return {**out, "state": "ok", "text": "เปิดโหมด AutoFlow แล้ว (ยังไม่มี Broker/Webhook)"}

    def due(self) -> bool:
        cfg = config()
        return bool(cfg["broker"]) and (self.sig != self._signature(cfg) or time.time() - self.checked_at >= CHECK_EVERY_S)
