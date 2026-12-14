# BUILD_STATUS

**สถานะ: 🟡 IN_PROGRESS**

งาน: ระบบตั้งชื่อไฟล์ผลลัพธ์อัตโนมัติตามความละเอียดจริง (Smart Output Naming) + โหมด ✨ อัพสเกลไฟล์วิดีโอที่มีอยู่ (Upscale Video Only)

ก่อนหน้า: `b63fccc` (v2.3.0 · FlashVSR 1.1, ElevenLabs, HUD/Dashboard)

| # | ส่วน | ไฟล์หลัก | สถานะ |
|---|---|---|---|
| 0 | ไฟล์สถานะงาน | `BUILD_STATUS.md` | ✅ เสร็จ |
| 1 | Smart Output Naming (ffprobe → `_864x480`, `_UP-1080p_SeedVR2`, `_UP-2K_SeedVR2-FlashVSR1.1`, `_UP-4x_UltraSharp`) | `studio/naming.py`, `studio/jobs.py`, `config/models_registry.yaml` | 🔧 กำลังทำ |
| 2 | Backend งาน Upscale Only (ไฟล์จาก outputs/ หรืออัปโหลด) + ล้าง VRAM ทุกขั้น | `studio/jobs.py`, `studio/server.py` | ⏳ รอ |
| 3 | Frontend: ปุ่ม ✨ บน Recent Takes + การ์ด Upscale Video Only + ความละเอียดต้นทาง → ปลายทาง | `studio/static/*` | ⏳ รอ |
| – | ทดสอบ + README | `tests/*`, `README.md` | ⏳ รอ |
