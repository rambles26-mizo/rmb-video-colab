# BUILD_STATUS

**สถานะ: 🟢 COMPLETED**

งาน: จัด UI/UX ใหม่เป็นแท็บงาน + 6 โหมดเริ่มต้น + V2V (Wan 2.1 VACE) + แถบ Pipeline + ไฟ AutoFlow · Studio v2.7.0

ต่อจาก: PR #3 (`claude/cpp3d-scene`, v2.6.0)

| # | ส่วน | ไฟล์หลัก | สถานะ |
|---|---|---|---|
| 1 | แท็บ 🎬 สร้างงาน / 🎞 สตอรี่บอร์ด / ✨ เครื่องมือเสริม (อัพสเกล + C++ 3D) / 📁 คลังผลงาน + Dashboard + 📜 Live Log | `index.html`, `tabs.js`, `gallery.js`, `style.css` | ✅ เสร็จ |
| 2 | 6 โหมดเริ่มต้น P2I / T2V / I2V / I2S / V2I·V2V / FL2V | `flow.js`, `app.js` | ✅ เสร็จ |
| 3 | V2V: workflow `wan_vace_v2v.json` (Canny / raw + ภาพอ้างอิง), เตรียมคลิป 16 fps อัตโนมัติ, Preset `wan21_vace_1_3b_v2v` / `14b` | `workflows/`, `workflow_builder.py`, `jobs.py`, registry, notebook ขั้นที่ 3 | ✅ เสร็จ |
| 4 | V2I: ดึงคีย์เฟรม + Gemini อ่านสไตล์วิดีโอ · I2S: ภาพล็อกลุคให้ Gemini แตกช็อต | `server.py`, `gemini.py` | ✅ เสร็จ |
| 5 | แถบ Pipeline 5 ขั้น (phase / skip / ETA) ทุกแท็บ | `jobs.py`, `cpp3d_job.py`, `tabs.js` | ✅ เสร็จ |
| 6 | ไฟ AutoFlow: `RMB_BROKER_URL/TOKEN/SECRET`, `RMB_WEBHOOK_URL` เทา / เขียว / ส้ม / แดง + คลิกตรวจใหม่ | `autoflow.py`, `notify.py`, `server.py`, notebook ขั้นที่ 5 | ✅ เสร็จ |

## ผลทดสอบ
- `test_server` ALL OK (158) · `test_autoflow` ALL OK (24) · `test_workflows` ALL OK (รวม V2V) · `test_cpp3d` 45 · `test_naming` 16 · `test_cu_ledger` 14
- Playwright 1600×960 + มือถือ 390: ไม่มี JS error, 6 โหมดเลือก Preset ถูก, คำขอ V2V มี `control`, ดึงคีย์เฟรม 6 ภาพ, แถบ Pipeline ตามงาน C++ 3D จริงจนจบ, ไฟ AutoFlow เทา/เขียว/แดง กับ Broker จำลอง
- ยังไม่ได้ทดสอบ: Wan VACE บน GPU จริง และ Apps Script Broker จริง

## วิธีอัปเดตใน Colab
หลัง merge: รันขั้นที่ 2 → ขั้นที่ 3 (ติ๊ก `wan21_vace_1_3b` ถ้าจะใช้ V2V) → ขั้นที่ 5 (ใส่ Secrets `RMB_BROKER_*` ถ้าจะใช้ AutoFlow) แล้วกด ⚠ รีสตาร์ท Studio
