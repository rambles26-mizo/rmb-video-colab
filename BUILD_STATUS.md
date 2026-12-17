# BUILD_STATUS

**สถานะ: 🟢 COMPLETED**

งาน: Studio v2.8.0 · Gemini สำรองรุ่น + แปลสำรอง, จุดสีหัวการ์ด, ลบไฟล์ outputs/refmods 2 สเตป, Upscale Image, Pro Storyboard (Take / Approve / Timeline / รวม MP4 / AI Fix), RAM/VRAM HUD

ต่อจาก: PR #4 (`claude/ui-tabs-restructure`, v2.7.0)

| # | ส่วน | ไฟล์หลัก | สถานะ |
|---|---|---|---|
| 1 | Gemini fallback รุ่น + timeout + แปลสำรอง + ไฟสถานะ (เทาเมื่อไม่มีคีย์) | `gemini.py`, `server.py`, `dashboard.js`, `app.js` | ✅ |
| 2 | คีย์ลัด Prompt (มีใน v2.5) + Camera Shake / Handheld Shake | `models_registry.yaml` | ✅ |
| 3 | จุดสีหัวการ์ดตามสถานะจริง | `cardots.js`, `style.css` | ✅ |
| 4 | ลบไฟล์ใน outputs/ และ refmods/ 2 สเตป (`/api/delete_refmod`) | `manage.js`, `app.js`, `dashboard.js`, `server.py` | ✅ |
| 5 | Upscale Image (.png/.jpg/.webp) | `workflows/upscale_image.json`, `jobs.py`, `workflow_builder.py`, `upscale.js` | ✅ |
| 6 | Pro Storyboard + Timeline + Play All + รวม 1 MP4 + AI Fix Shot + RAM/VRAM/🧹 | `storypro.js`, `cardots.js`, `server.py`, `gemini.py` | ✅ |

## ผลทดสอบ
- `test_server` ALL OK (174) · `test_workflows` ALL OK (รวม Gemini สำรองรุ่น / คีย์ผิด / AI Fix) · `test_autoflow` 24
- Playwright 1600×960: ไม่มี JS error, จุดสีการ์ด, แปลไทยไม่มีคีย์ → Google Translate, Timeline/Take/Approve, รวม 3 ช็อตเป็น MP4 จริง, Play All, กล่องลบ 2 สเตป, Upscale Image
- ยังไม่ได้ทดสอบ: Gemini API จริง, 4x-UltraSharp / SeedVR2 กับภาพนิ่งบน ComfyUI จริง (ทดสอบกับ ComfyUI จำลอง)

## วิธีอัปเดตใน Colab
หลัง merge: รันขั้นที่ 2 แล้วกด ⚠ รีสตาร์ท Studio
