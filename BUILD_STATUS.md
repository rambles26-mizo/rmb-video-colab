# BUILD_STATUS

**สถานะ: 🟢 COMPLETED**

งาน: อัปเกรดครบวงจร (Frontend, Backend API, Colab Notebook) · HUD + CU Ledger + Dashboard Infographic + Studio UX + อัพสเกล 2 ต่อ (SeedVR2 → FlashVSR 1.1) + ElevenLabs TTS + ตรวจโค้ด/อุดช่องโหว่

Commit หลักของงานนี้: `7122c59` (ไฟล์นี้อัปเดตใน commit ถัดไป) · UI v2.3.0
ก่อนหน้า: `2f00d6a` (CU Ledger + HUD + Dashboard Infographic), `f08c5eb` (Studio UX v2.1)

| # | ส่วน | ไฟล์หลัก | สถานะ |
|---|---|---|---|
| 0 | ไฟล์สถานะงาน | `BUILD_STATUS.md` | ✅ |
| 1 | Top Header HUD | `studio/static/*` | ✅ |
| 2 | Shared CU Ledger บน Drive | `studio/cu_ledger.py` | ✅ |
| 3 | Dashboard Infographic | `studio/static/*`, `studio/server.py` | ✅ |
| 4 | Studio UX (เฟรมสุดท้าย, ประวัติ, Guard, ตัวละคร, Chips, Storyboard + คิว) | `studio/*` | ✅ |
| 5 | FlashVSR 1.1 + อัพสเกล 2 ต่อ | `config/models_registry.yaml`, `workflows/upscale_video.json`, `studio/jobs.py`, `.ipynb` | ✅ |
| 6 | ElevenLabs TTS → Audio 1 | `studio/elevenlabs.py`, `studio/server.py`, `studio/static/eleven.js`, `.ipynb` | ✅ |
| 7 | ตรวจโค้ด/อุดช่องโหว่ | หลายไฟล์ | ✅ |
| – | ทดสอบ + README | `tests/*`, `README.md` | ✅ |

## สรุปสิ่งที่อัปเดต

**1. HUD บรรทัดเดียว**: แท็บ Studio / Dashboard (Alt+D) มีจุดฟ้ากะพริบเมื่อมีงานเรนเดอร์หรือรอคิว · จุดสถานะ Drive / ComfyUI / Gemini / GPU พร้อม tooltip · ตัวเลขวิ่ง monospace ทุก 150 ms (`⇅ MB/s` หรือ `⚡ it/s · mm:ss.s`, ว่าง = `0.0 KB/s` สีจาง) · ป้าย `⚡ CU ~เรต/hr` คลิกตั้งยอดหรือ +200 CU

**2. บัญชี CU กลาง** `/content/drive/MyDrive/ComfyUI/colab_cu_ledger.json`: สร้างอัตโนมัติ 387.08 CU, ตรวจ GPU จาก `nvidia-smi` (T4 1.2 / L4 1.8 / A100 6.0 CU/hr), หักทุกนาทีแบบ atomic + lock, แยกโปรเจกต์ `ComfyUI` / `Ace Music Flash`

**3. Dashboard Infographic**: CU คงเหลือ + runway L4/T4 + Flow Diagram · สุขภาพระบบ (เพิ่ม ElevenLabs) + Segmented Gauge VRAM/RAM/Disk + Sparkline GPU · Session Burn · โดนัท CU ต่อโปรเจกต์ · โดนัท Drive (โฟลเดอร์ RMB + ไฟล์อื่น + **พื้นที่ว่าง**, ตรงกลาง = ขนาด Drive) · แท่ง CU 7 วัน · แท่งเวลาเรนเดอร์เฉลี่ยต่อ preset

**4. Studio UX**: ปุ่มเฟรมสุดท้ายต่อช็อต, แถบประวัติ 5 งาน + ♻ ดึงค่าเดิม, Smart VRAM & Time Guard (เพิ่มเตือนตัวอัพสเกลขาดไฟล์), โปรไฟล์ตัวละคร, Quick Chips, Storyboard + ▶ เรนเดอร์ทั้งคิว

**5. อัพสเกล**: คงตัวเดิมครบ (SeedVR2, 4x-UltraSharp) และเปิดใช้ **RelayVSR ×2** ที่เคยมีแต่ไฟล์ · เพิ่ม **FlashVSR 1.1 (×2)** และ **SeedVR2 → FlashVSR 1.1** (864×480 → 1728×960 → 2592×1440 = 2K) · ล้าง VRAM ก่อนทุกรอบ (H3 → free → SeedVR2 → free → FlashVSR) · เตือนให้ตั้งต้น 864×480 · Notebook มีช่องติ๊ก `upscale_relayvsr_x2`, `upscale_flashvsr11`, ติดตั้ง custom node `1038lab/ComfyUI-FlashVSR` ให้เอง และลิงก์ `models/FlashVSR` เข้า ComfyUI

**6. ElevenLabs**: `ELEVENLABS_API_KEY` จาก Colab Secrets หรือกรอกในหน้าเว็บ (เก็บ `WORK_DIR/studio_elevenlabs.json` สิทธิ์ 600, ไม่ส่งกลับ) · `GET /api/elevenlabs/status`, `GET /api/elevenlabs/voices`, `POST /api/elevenlabs/tts`, `POST /api/elevenlabs/key` · การ์ด 🎙️ เลือกเสียง + ฟังตัวอย่าง, โมเดล `eleven_v3` (ไทย) / `eleven_multilingual_v2` / `eleven_flash_v2_5`, นับตัวอักษร + โควตา, ปุ่มสร้างเสียง → `outputs/tts/` + `refmods/tts/` → Audio 1 → Lip-Sync → แทรกแท็ก → ขยายความยาวคลิปให้พอดีเสียง

**7. ส่วนที่วิเคราะห์และแก้เพิ่ม**
- `workflows/upscale_video.json` บน Drive ถูกคัดลอกครั้งเดียวและใช้ก่อนไฟล์ใน repo จึงไม่มีทางเลือกใหม่ → ตรวจแล้วใช้ไฟล์ใน repo แทนอัตโนมัติ
- ComfyUI ยังไม่มีโหนด FlashVSR → ข้ามรอบนั้นพร้อมวิธีแก้ แทนที่งานจะ error
- อัพสเกลผ่านไม่ครบทุกช็อต → `_FULL` ต่อจากต้นฉบับ (ขนาดภาพเท่ากัน ffmpeg ไม่พัง)
- ไฟล์ต่อคลิป `/tmp/*_concat.txt` ค้างทุกงาน → เขียนในโฟลเดอร์ชั่วคราวแล้วลบทุกครั้ง และเขียน `_FULL` ลงดิสก์ Colab ก่อนย้ายเข้า Drive (ไม่ทิ้งไฟล์ครึ่ง ๆ)
- ตัวล้างไฟล์ชั่วคราวทุก 30 นาที (`ComfyUI/temp` เก่ากว่า 6 ชม., `.part` ค้าง) กันดิสก์ Colab เต็ม
- WebSocket หลุด: มีกู้คืนจาก `/history` + `/queue` อยู่แล้ว (ตรวจซ้ำ ไม่ต้องแก้)

## ผลทดสอบ
- `tests/test_server.py`: ALL OK (89 checks) รวม อัพสเกล 2 ต่อ, ข้ามเมื่อไม่มีโหนด, workflow เก่าบน Drive, ElevenLabs (API จำลอง), ล้างไฟล์ชั่วคราว
- `tests/test_cu_ledger.py`: ALL OK (14 checks)
- `COMFY_URL=… tests/test_workflows.py` กับ ComfyUI จริง (CPU): ALL OK · RelayVSR ผ่าน validate · FlashVSR ตรวจโครงสร้าง (ไม่ได้ติดตั้ง custom node ในเครื่องทดสอบ อินพุตเทียบกับซอร์สของโหนดแล้ว)
- Playwright: การ์ด ElevenLabs สร้างเสียง → Audio 1 / Lip-Sync / คลิป 5 → 8 วินาที, Guard เตือนอัพสเกล 2 ต่อ, Dashboard ไม่มี JS error
- ยังไม่ได้ทดสอบบน Colab GPU จริง และยังไม่ได้เรียก ElevenLabs จริง (ไม่มีคีย์)

## วิธีอัปเดตใน Colab
1. รันขั้นที่ 2 (`git pull` + ติดตั้ง custom node) หรือกด ⟳ Sync ในหน้า Studio
2. ถ้าจะใช้ FlashVSR / RelayVSR: ขั้นที่ 3 ติ๊ก `upscale_flashvsr11` / `upscale_relayvsr_x2` (อัพสเกล 2 ต่อ ติ๊ก `upscale_seedvr2` ด้วย)
3. ใส่ `ELEVENLABS_API_KEY` ใน Colab Secrets (ไม่บังคับ)
4. ขั้นที่ 4 → 5 ใหม่ (หรือกด ⚠ รีสตาร์ท ในหน้า Studio) เพราะโค้ดฝั่ง server และ ComfyUI custom node เปลี่ยน
