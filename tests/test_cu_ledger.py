"""ทดสอบบัญชี CU กลาง (studio/cu_ledger.py)   python tests/test_cu_ledger.py"""
import json
import os
import sys
import tempfile
import threading
import time
from datetime import datetime
from zoneinfo import ZoneInfo

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "studio"))
from cu_ledger import CULedger, gpu_key  # noqa: E402

N = 0


def ok(c, m):
    global N
    assert c, m
    N += 1
    print("✓", m)


tmp = tempfile.mkdtemp()
path = os.path.join(tmp, "colab_cu_ledger.json")

v = CULedger("ComfyUI", path=path, gpu_name="NVIDIA L4")
v.booted_at = time.time() - 3600           # VM เปิดมา 1 ชม.
v.tick()
d = json.load(open(path))
ok(abs(d["balance"] - (387.08 - 1.8)) < 0.01, "สร้างไฟล์อัตโนมัติ ยอดเริ่ม 387.08 และหักตามเวลาเปิดเครื่อง (L4 1.8/ชม.)")
ok(d["projects"]["ComfyUI"]["total_cu"] > 1.79, "บันทึกยอดแยกโปรเจกต์ ComfyUI")
v.tick(time.time() + 60)
ok(abs(json.load(open(path))["balance"] - (387.08 - 1.8 - 0.03)) < 0.01, "หักต่อทุกนาที (0.03 CU/นาที บน L4)")

# รีสตาร์ท Studio บนเครื่องเดิม: ไม่นับซ้ำ
v2 = CULedger("ComfyUI", path=path, gpu_name="NVIDIA L4")
v2.booted_at = v.booted_at
before = json.load(open(path))["balance"]
v2.tick(time.time() + 61)
ok(abs(json.load(open(path))["balance"] - before) < 0.005, "รีสตาร์ท Studio บน VM เดิม ไม่หักซ้ำย้อนหลัง")

# โปรเจกต์ดนตรีบนอีก VM (T4)
m = CULedger("Ace Music Flash", path=path, gpu_name="Tesla T4")
m.boot_id = "music-vm"
m.booted_at = time.time() - 1800
m.tick()
s = m.summary()
ok(abs(s["projects"]["Ace Music Flash"]["total_cu"] - 0.6) < 0.01, "Ace Music Flash หักแยก (T4 1.2/ชม. × 0.5 ชม.)")
ok(s["rate"] == 1.2 and s["runway_h"]["L4"] > 0 and s["runway_h"]["T4"] > s["runway_h"]["L4"], "runway แยก L4 / T4")
ok(len(s["daily"]) == 7 and s["daily"][-1].get("ComfyUI", 0) > 0 or s["daily"][-2].get("ComfyUI", 0) > 0, "สถิติรายวัน 7 วัน")

# ปรับยอด / เติมรอบบิล
s = v.set_balance(400)
ok(abs(s["balance_saved"] - 400) < 1e-6, "ตั้งยอดให้ตรงกับหน้า Colab Resources")
s = v.add(200)
ok(abs(s["balance_saved"] - 600) < 1e-6 and s["events"][-1]["type"] == "topup", "เติม +200 CU รอบบิลใหม่ (มีประวัติ)")

# แบ่งยอดข้ามเที่ยงคืน
tz = ZoneInfo("Asia/Bangkok")
mid = datetime(2026, 12, 14, tzinfo=tz).timestamp()
x = CULedger("ComfyUI", path=os.path.join(tmp, "l2.json"), gpu_name="L4")
x.booted_at = mid - 1800
x.tick(mid + 1800)
dd = json.load(open(os.path.join(tmp, "l2.json")))["daily"]
ok(abs(dd["2026-12-13"]["ComfyUI"] - 0.9) < 0.01 and abs(dd["2026-12-14"]["ComfyUI"] - 0.9) < 0.01, "ยอดที่ข้ามเที่ยงคืนแบ่งลงสองวัน (เวลาไทย)")

# เขียนพร้อมกันสองโปรเจกต์ ไม่มีการเขียนทับกันหาย
base = json.load(open(path))["balance"]
a = CULedger("ComfyUI", path=path, gpu_name="L4"); a.boot_id = "A"; a.booted_at = time.time()
b = CULedger("Ace Music Flash", path=path, gpu_name="T4"); b.boot_id = "B"; b.booted_at = time.time()
t0 = time.time()
th = [threading.Thread(target=lambda L=L, k=k: [L.tick(t0 + 3600 * (j + 1) / 20) for j in range(20)]) for k, L in enumerate((a, b))]
[t.start() for t in th]; [t.join() for t in th]
end = json.load(open(path))["balance"]
ok(abs((base - end) - 3.0) < 0.02, f"สองโปรเจกต์เขียนพร้อมกัน ยอดรวมถูกต้อง (หัก {base - end:.3f} ≈ 3.0)")
ok(not os.path.exists(path + ".lock"), "ไม่มีไฟล์ล็อกค้าง")

# Drive ไม่ mount
n = CULedger("ComfyUI", path="/nonexistent/x/ledger.json", gpu_name="L4")
ok(n.tick() == 0 and "mount" in (n.last_error or ""), "Drive ยังไม่ mount: ไม่สร้างโฟลเดอร์มั่ว และแจ้งเหตุผล")
ok(gpu_key("NVIDIA A100-SXM4-40GB") == "A100" and gpu_key(None) == "CPU", "ตรวจรุ่น GPU")
print(f"ALL OK ({N} checks)")
