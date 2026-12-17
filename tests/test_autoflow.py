"""ทดสอบไฟสถานะ AutoFlow (studio/autoflow.py + notify.last)   python tests/test_autoflow.py"""
import hashlib
import hmac
import json
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "studio"))
for k in ("RMB_BROKER_URL", "RMB_BROKER_TOKEN", "RMB_BROKER_SECRET", "RMB_WEBHOOK_URL", "RMB_AUTOFLOW"):
    os.environ.pop(k, None)
import autoflow  # noqa: E402
import notify  # noqa: E402

N = 0


def ok(c, m):
    global N
    assert c, m
    N += 1
    print("✓", m)


SEEN = []


class Broker(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        SEEN.append({"path": self.path, "body": body, "headers": {k.lower(): v for k, v in self.headers.items()}})
        if self.path.startswith("/slow"):
            time.sleep(2)
        if self.path.startswith("/redirect"):          # แบบ Apps Script: 302 แล้วตามไปด้วย GET
            self.send_response(302)
            self.send_header("Location", "/echo")
            self.end_headers()
            return
        code = 500 if self.path.startswith("/fail") else 200
        out = {"ok": False, "error": "bad token"} if self.path.startswith("/denied") else {"ok": True, "pong": 1}
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps(out).encode())

    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(b'{"ok":true,"via":"get"}')


srv = ThreadingHTTPServer(("127.0.0.1", 0), Broker)
threading.Thread(target=srv.serve_forever, daemon=True).start()
base = f"http://127.0.0.1:{srv.server_address[1]}"

af = autoflow.AutoFlow()

# 1) ไม่ได้ตั้งค่าอะไร → เทา ไม่ยิงอะไร
b = af.brief()
ok(b["state"] == "unset" and not b["configured"], "ไม่ได้ตั้งค่า → state unset (ไฟเทา)")
ok(not af.due(), "ไม่ได้ตั้งค่า → ไม่ต้องยิงเช็ก")

# 2) Broker ตอบปกติ + token/secret ไม่อยู่ใน URL
os.environ.update(RMB_BROKER_URL=base + "/exec", RMB_BROKER_TOKEN="tok-123", RMB_BROKER_SECRET="sec-xyz")
ok(af.due() and af.brief()["state"] == "warn", "ตั้ง Broker แล้วยังไม่ได้ตรวจ → warn (กำลังตรวจ)")
b = af.check()
ok(b["state"] == "ok" and b["configured"], f"Broker ตอบ 200 ok → เขียว ({b['text']})")
req = SEEN[-1]
payload = json.loads(req["body"])
ok(req["path"] == "/exec" and "tok-123" not in req["path"], "token ไม่อยู่ใน URL")
ok(payload["action"] == "ping" and payload["token"] == "tok-123", "ส่ง action=ping + token ใน body")
ok(req["headers"].get("authorization") == "Bearer tok-123", "ส่ง token ใน header Authorization ด้วย")
sig = hmac.new(b"sec-xyz", req["body"], hashlib.sha256).hexdigest()
ok(req["headers"].get("x-rmb-signature") == sig, "เซ็น body ด้วย HMAC-SHA256 ของ RMB_BROKER_SECRET")
ok("tok-123" not in b["text"] and "/exec" not in b["text"], "ข้อความสถานะไม่มี token หรือ path ของ URL")
ok(not af.due(), "ตรวจแล้ว → ไม่ยิงซ้ำจนครบรอบ")

# 3) 302 แบบ Apps Script
os.environ["RMB_BROKER_URL"] = base + "/redirect"
ok(af.due(), "เปลี่ยน URL → ตรวจใหม่ทันที")
ok(af.check()["state"] == "ok", "Broker ตอบ 302 แล้วตามไป GET ได้ → เขียว")

# 4) error / ok:false / timeout / ต่อไม่ได้
os.environ["RMB_BROKER_URL"] = base + "/fail"
b = af.check()
ok(b["state"] == "bad" and "500" in b["text"], f"Broker ตอบ HTTP 500 → แดง ({b['text']})")
os.environ["RMB_BROKER_URL"] = base + "/denied"
b = af.check()
ok(b["state"] == "bad" and "bad token" in b["text"], "Broker ตอบ {ok:false} → แดง")
os.environ["RMB_BROKER_URL"] = base + "/slow"
autoflow.TIMEOUT_S = 0.5
r = autoflow.ping_broker(autoflow.config(), timeout=0.5)
ok(r["state"] == "bad" and "timeout" in r["text"], f"Broker ช้าเกิน → แดง timeout ({r['text']})")
os.environ["RMB_BROKER_URL"] = "http://127.0.0.1:1/exec"
b = af.check()
ok(b["state"] == "bad", f"ต่อ Broker ไม่ได้ → แดง ({b['text']})")

# 5) Webhook อย่างเดียว: ไม่ยิงเช็ก (กัน n8n ทำงานเอง) ใช้ผลการส่งล่าสุด
for k in ("RMB_BROKER_URL", "RMB_BROKER_TOKEN", "RMB_BROKER_SECRET"):
    os.environ.pop(k)
os.environ["RMB_WEBHOOK_URL"] = base + "/hook/abc-secret-id"
notify.last = None
n = len(SEEN)
b = af.brief()
ok(b["state"] == "ok" and not af.due() and len(SEEN) == n, "Webhook อย่างเดียว ยังไม่เคยส่ง → เขียว และไม่ยิงอะไร")
ok("abc-secret-id" not in b["text"], "ข้อความไม่มี path ของ webhook")
ok(notify.send_sync("ping", "t", "x") and notify.last["ok"], "ส่ง webhook สำเร็จ → บันทึก last.ok")
ok(af.brief()["state"] == "ok", "ส่งล่าสุดสำเร็จ → เขียว")
os.environ["RMB_WEBHOOK_URL"] = base + "/fail"
ok(not notify.send_sync("ping", "t", "x") and notify.last["error"] == "HTTP 500", "ส่ง webhook ล้มเหลว → บันทึก HTTP 500")
b = af.brief()
ok(b["state"] == "bad" and "HTTP 500" in b["text"], "ส่งล่าสุดล้มเหลว → แดง")

# 6) ไม่มี URL แต่เปิดโหมด
os.environ.pop("RMB_WEBHOOK_URL")
os.environ["RMB_AUTOFLOW"] = "1"
ok(af.brief()["state"] == "ok", "RMB_AUTOFLOW=1 → เขียว (เปิดโหมดแล้ว)")
os.environ.pop("RMB_AUTOFLOW")
ok(af.brief()["state"] == "unset", "ลบค่าตั้งทั้งหมด → กลับเป็นเทา ไม่มี error ค้าง")

srv.shutdown()
print(f"\nALL OK ({N} checks)")
