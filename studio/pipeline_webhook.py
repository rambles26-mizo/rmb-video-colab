"""Automate Flow (One-Click Pipeline) · แจ้งสถานะไป n8n / LINE OA (PR D)

ต่อกับ PipelineRunner.on_event (PR B) ยิง JSON ไป URL ใน manifest `webhooks`:
  step_done / awaiting_approval → on_step_done · pipeline_done → on_pipeline_done · error → on_error
ยิงเฉพาะ mode = cross_colab และ webhooks.enabled = true (`pipeline_manifest.webhooks_active`) · local_auto ไม่ยิงเลย

กติกา (ห้ามทำให้ pipeline หยุดหรือช้าลง)
- non-blocking: on_event สร้าง task แล้วคืนทันที · ยิงเรียงตามลำดับเหตุการณ์ผ่านคิวเดียว
- timeout ต่อครั้ง (ค่าเริ่มต้น 10 วิ) + retry 2 ครั้ง (รวม 3 ครั้ง, หน่วง 1 → 2 วิ) เมื่อเครือข่ายล่ม / 408 / 429 / 5xx
- ล้มครบทุกครั้ง = log เตือน (+ Live Log ถ้าส่ง log_fn) แล้วทิ้ง · 4xx อื่นไม่ลองซ้ำ
- ส่วนหัว: `headers` ใน manifest + `X-RMB-Event`, `X-RMB-Idempotency-Key` (= event_id, ให้ n8n กันซ้ำตอน retry)
  + `X-RMB-Token` จาก env RMB_PIPELINE_WEBHOOK_TOKEN (Colab Secret · ชนะค่าใน manifest จึงไม่ต้องเก็บ token ไว้บน Drive)
  และถ้าตั้ง env RMB_PIPELINE_WEBHOOK_SECRET: `X-RMB-Timestamp` + `X-RMB-Signature` = hex HMAC-SHA256(secret, ts + "." + body)
  แบบเดียวกับ verifyNuc() ใน docs/autoflow/n8n/src/02_clients.js
"""
from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import logging
import os
import time
import uuid

from aiohttp import ClientError, ClientSession, ClientTimeout

import pipeline_manifest as pm

log = logging.getLogger("rmb.pipeline.webhook")

ROUTE = {"step_done": "on_step_done", "awaiting_approval": "on_step_done",
         "pipeline_done": "on_pipeline_done", "error": "on_error"}
RETRY_STATUS = {408, 425, 429}
SKIP_HEADERS = {"host", "content-length", "content-type", "x-rmb-timestamp", "x-rmb-signature",
                "x-rmb-idempotency-key", "x-rmb-event"}


def build_payload(kind: str, data: dict, m: dict) -> dict:
    """JSON ที่ส่ง: ข้อมูลจาก on_event + ชื่อเรื่อง/เวลา/event_id (ไม่ส่ง prompt หรือ headers ออกไป)"""
    body = {"event": kind, "event_id": uuid.uuid4().hex, "sent_at": pm.now_iso(),
            "pipeline_id": m.get("pipeline_id"), "title": m.get("title"), "mode": m.get("mode"),
            "status": m.get("status"), "auto_approve": (m.get("options") or {}).get("auto_approve")}
    for k, v in data.items():
        if k not in body or k in ("status", "mode"):
            body[k] = v
    return body


def sign(secret: str, ts: str, raw: bytes) -> str:
    return hmac.new(secret.encode(), ts.encode() + b"." + raw, hashlib.sha256).hexdigest()


class PipelineWebhook:
    """ใช้เป็น on_event ของ PipelineRunner:  runner = PipelineRunner(..., on_event=PipelineWebhook().on_event)"""

    def __init__(self, timeout_s: float = 10.0, retries: int = 2, backoff_s: float = 1.0,
                 secret: str | None = None, token: str | None = None, log_fn=None,
                 session: ClientSession | None = None):
        self.timeout_s, self.retries, self.backoff_s = timeout_s, retries, backoff_s
        self.secret = os.environ.get("RMB_PIPELINE_WEBHOOK_SECRET", "") if secret is None else secret
        self.token = os.environ.get("RMB_PIPELINE_WEBHOOK_TOKEN", "").strip() if token is None else token
        self.log_fn = log_fn
        self._session, self._own = session, session is None
        self._queue: asyncio.Queue | None = None
        self._worker: asyncio.Task | None = None
        self.stats = {"sent": 0, "failed": 0, "skipped": 0, "retries": 0}
        self.last_error: str | None = None

    # ---------------------------------------------------------------- on_event (sync, ไม่บล็อก)
    def on_event(self, kind: str, data: dict, m: dict) -> None:
        try:
            if not pm.webhooks_active(m):
                self.stats["skipped"] += 1
                return
            wh = m["webhooks"]
            url = wh.get(ROUTE.get(kind, ""))
            if not url:
                self.stats["skipped"] += 1
                return
            headers = {str(k): str(v) for k, v in (wh.get("headers") or {}).items() if str(k).lower() not in SKIP_HEADERS}
            self._enqueue((url, headers, build_payload(kind, data, m)))
        except Exception as ex:  # noqa: BLE001 ห้ามทำให้ pipeline หยุด
            self._warn(f"เตรียม webhook ไม่สำเร็จ: {ex}")

    def _enqueue(self, item):
        if self._queue is None:
            self._queue = asyncio.Queue(maxsize=500)
        if self._worker is None or self._worker.done():
            self._worker = asyncio.get_running_loop().create_task(self._run())
        try:
            self._queue.put_nowait(item)
        except asyncio.QueueFull:
            self.stats["failed"] += 1
            self._warn("คิว webhook เต็ม ทิ้งเหตุการณ์ " + item[2].get("event", ""))

    async def _run(self):
        while True:
            url, headers, body = await self._queue.get()
            try:
                await self.send(url, headers, body)
            except Exception as ex:  # noqa: BLE001
                self._warn(f"webhook ผิดพลาด: {ex}")
            finally:
                self._queue.task_done()

    # ---------------------------------------------------------------- ส่ง + retry
    async def _s(self) -> ClientSession:
        if self._session is None or self._session.closed:
            self._session = ClientSession()
            self._own = True
        return self._session

    async def send(self, url: str, headers: dict, body: dict) -> bool:
        """ยิง 1 เหตุการณ์ (retry ตามกติกา) คืน True เมื่อได้ 2xx · ไม่ raise"""
        raw = json.dumps(body, ensure_ascii=False, separators=(",", ":")).encode()
        err = ""
        for attempt in range(self.retries + 1):
            if attempt:
                self.stats["retries"] += 1
                await asyncio.sleep(self.backoff_s * (2 ** (attempt - 1)))
            h = {**headers, "Content-Type": "application/json", "X-RMB-Event": str(body.get("event")),
                 "X-RMB-Idempotency-Key": str(body.get("event_id"))}
            if self.token:
                h = {k: v for k, v in h.items() if k.lower() != "x-rmb-token"}
                h["X-RMB-Token"] = self.token
            if self.secret:
                ts = str(int(time.time()))
                h["X-RMB-Timestamp"] = ts
                h["X-RMB-Signature"] = sign(self.secret, ts, raw)
            try:
                s = await self._s()
                async with s.post(url, data=raw, headers=h, timeout=ClientTimeout(total=self.timeout_s)) as r:
                    await r.read()
                    if 200 <= r.status < 300:
                        self.stats["sent"] += 1
                        return True
                    err = f"HTTP {r.status}"
                    if r.status < 500 and r.status not in RETRY_STATUS:
                        break                   # 4xx อื่น = ส่งซ้ำก็ไม่ผ่าน
            except asyncio.TimeoutError:
                err = f"timeout {self.timeout_s:g} วิ"
            except (ClientError, OSError, ValueError) as ex:
                err = f"{type(ex).__name__}: {ex}"
        self.stats["failed"] += 1
        self._warn(f"⚠️ webhook {body.get('event')} ของ {body.get('pipeline_id')} ส่งไม่สำเร็จ ({err}) "
                   f"หลังลอง {attempt + 1} ครั้ง · pipeline ทำงานต่อ")
        return False

    def _warn(self, text: str):
        self.last_error = text
        log.warning(text)
        if self.log_fn:
            try:
                self.log_fn(text)
            except Exception:  # noqa: BLE001
                pass

    # ---------------------------------------------------------------- ปิด
    async def drain(self, timeout_s: float = 30.0) -> None:
        """รอส่งที่ค้างในคิวให้หมด (ใช้ตอนปิด / ในเทสต์)"""
        if self._queue is not None:
            try:
                await asyncio.wait_for(self._queue.join(), timeout_s)
            except asyncio.TimeoutError:
                pass

    async def close(self) -> None:
        await self.drain(5)
        if self._worker:
            self._worker.cancel()
        if self._own and self._session and not self._session.closed:
            await self._session.close()
