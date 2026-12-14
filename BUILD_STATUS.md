# BUILD_STATUS

**สถานะ: 🟢 COMPLETED**

งาน: ระบบตั้งชื่อไฟล์ผลลัพธ์อัตโนมัติตามความละเอียดจริง (Smart Output Naming) + โหมด ✨ อัพสเกลไฟล์วิดีโอที่มีอยู่ (Upscale Video Only) · Studio v2.4.0

Commit ล่าสุดของฟีเจอร์: `b59fcba` (ก่อนหน้า: `b63fccc` v2.3.0)

| # | ส่วน | ไฟล์หลัก | สถานะ |
|---|---|---|---|
| 0 | ไฟล์สถานะงาน | `BUILD_STATUS.md` | ✅ เสร็จ |
| 1 | Smart Output Naming (ffprobe → `_864x480`, `_UP-1080p_SeedVR2`, `_UP-1080p_FlashVSR1.1`, `_UP-2K_SeedVR2-FlashVSR1.1`, `_UP-4x_UltraSharp`) | `studio/naming.py`, `studio/jobs.py`, `config/models_registry.yaml` | ✅ เสร็จ |
| 2 | Backend งาน Upscale Only (ไฟล์จาก outputs/ หรืออัปโหลด) + ล้าง VRAM ก่อน/หลังทุกขั้น | `studio/jobs.py`, `studio/server.py` | ✅ เสร็จ |
| 3 | Frontend: ปุ่ม ✨ บน Recent Takes + หน้าต่าง Upscale Video Only (ลากไฟล์/เลือกจาก outputs, ความละเอียดต้นทาง → ปลายทาง, ชื่อไฟล์ที่จะได้) | `studio/static/index.html`, `upscale.js`, `app.js`, `style.css` | ✅ เสร็จ |
| – | ทดสอบ + README | `tests/*`, `README.md` | ✅ เสร็จ |

## สรุป
- ชื่อไฟล์เรนเดอร์: `{ชื่องาน}_{เวลา}[_sNN]_{W}x{H}.mp4` จากขนาดจริงด้วย ffprobe
- ชื่อไฟล์อัพสเกล: `{ชื่อเดิม}_UP-{ระดับ}_{เครื่องมือ}.mp4` อัพสเกลซ้ำต่อ tag ใหม่ ไม่ต่อ tag ซ้ำ ไม่เขียนทับ (ชนชื่อได้ `_v2`, `_v3`) ไฟล์ต้นฉบับยังอยู่
- ไฟล์รวม: `{ชื่องาน}_FULL_{W}x{H}.mp4` / `_FULL_UP-...`
- Upscale Only: เข้าจากปุ่ม ✨ บนการ์ด Recent Takes หรือปุ่ม ✨ Upscale Video Only (อัปโหลดลง `outputs/uploads/`) · API `/api/upscale`, `/api/upscale/{sources,probe,upload}`
- ไฟล์เดิมที่สร้างก่อน v2.4.0 คงชื่อเดิม เฉพาะไฟล์ใหม่ที่ใช้ระบบชื่อใหม่

## ผลทดสอบ (CPU, ComfyUI จริง + โมเดลจำลอง)
- `tests/test_server.py` ALL OK (103) · `tests/test_naming.py` ALL OK (16) · `tests/test_cu_ledger.py` ALL OK (14) · `tests/test_workflows.py` ALL OK
- Playwright: หน้า Studio ไม่มี JS error, ทดสอบหน้าต่าง Upscale บนจอเดสก์ท็อปและมือถือ
- ยังไม่ได้ทดสอบ: GPU L4 จริง และ node FlashVSR (1038lab) จริง

## วิธีอัปเดตใน Colab
รันขั้นที่ 2 (git pull) หรือกด ⟳ Sync ใน Studio แล้วกด ⚠ รีสตาร์ท
