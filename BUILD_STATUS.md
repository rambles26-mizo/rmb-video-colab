# BUILD_STATUS

**สถานะ: 🟢 COMPLETED**

งาน: 📜 Live Log บนแถบด้านบน + 🗑 ลบการ์ดประวัติ 2 แบบ + ⌨ คีย์ลัด Prompt 2 บรรทัด เรียงตามความถี่ เพิ่ม/ลบพรีเซตได้ · Studio v2.5.0

ก่อนหน้า: `16ec4d0` (v2.4.0 · Smart Output Naming + Upscale Video Only)

| # | ส่วน | ไฟล์หลัก | สถานะ |
|---|---|---|---|
| 1 | ปุ่ม 📜 Live Log ข้าง Dashboard → หน้าต่าง log สด ComfyUI / Backend API / งานปัจจุบัน, เลื่อนตามอัตโนมัติ, Copy Log, Clear | `studio/static/livelog.js`, `studio/server.py` (StudioLog + middleware) | ✅ เสร็จ |
| 2 | ✕ บนการ์ดประวัติ → ลบเฉพาะจากหน้าเว็บ (`hidden_history.json`) / ลบถาวรจาก Drive (.mp4 + ปก + .json) · `POST /api/history/delete` จำกัดใต้ outputs/ | `studio/userdata.py`, `studio/jobs.py`, `studio/server.py`, `studio/static/manage.js` | ✅ เสร็จ |
| 3 | คีย์ลัด Prompt 31 ปุ่ม, แสดง 2 บรรทัด + `▾ ทั้งหมด`, เรียงตาม usageCount/lastUsed (`prompt_chips.json` + localStorage), `＋ พรีเซต`, ลบ/ซ่อน | `config/models_registry.yaml`, `studio/userdata.py`, `studio/static/manage.js` | ✅ เสร็จ |
| – | ทดสอบ + README | `tests/test_server.py`, `README.md` | ✅ เสร็จ |

## ผลทดสอบ
- `tests/test_server.py` ALL OK (138) · `tests/test_naming.py` ALL OK (16) · `tests/test_cu_ledger.py` ALL OK (14) · `tests/test_workflows.py` ALL OK
- Playwright (เดสก์ท็อป 1440 + มือถือ 390): ไม่มี JS error, คีย์ลัดอยู่ใน 2 บรรทัด, เรียงตามที่กดบ่อยหลังรีโหลด, ซ่อน/ลบการ์ดแล้วไม่กลับมา

## วิธีอัปเดตใน Colab
หลัง merge: รันขั้นที่ 2 (git pull) หรือกด ⟳ Sync ใน Studio แล้วกด ⚠ รีสตาร์ท
