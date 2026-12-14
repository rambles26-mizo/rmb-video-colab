# BUILD_STATUS

**สถานะ: 🟡 IN_PROGRESS**

งาน: อัปเกรดครบวงจร (Frontend, Backend API, Colab Notebook) · HUD + CU Ledger + Dashboard Infographic + Studio UX + อัพสเกล 2 ต่อ (SeedVR2 → FlashVSR 1.1) + ElevenLabs TTS + ตรวจโค้ด/อุดช่องโหว่

| # | ส่วน | ไฟล์หลัก | สถานะ |
|---|---|---|---|
| 0 | ไฟล์สถานะงาน | `BUILD_STATUS.md` | ✅ เสร็จ |
| 1 | Top Header HUD (จุดคิวบนแท็บ, เรต ~CU/hr ข้างป้าย) | `studio/static/*` | 🔧 กำลังทำ (ส่วนใหญ่มีแล้วจาก `2f00d6a`) |
| 2 | Shared CU Ledger บน Drive | `studio/cu_ledger.py` | ✅ เสร็จ (`2f00d6a`) |
| 3 | Dashboard Infographic (โดนัท Drive รวมพื้นที่ว่าง) | `studio/static/*` | 🔧 กำลังทำ |
| 4 | Studio UX (เฟรมสุดท้าย, ประวัติ, Guard, ตัวละคร, Chips, Storyboard + คิว) | `studio/*` | ✅ มีแล้วจาก `f08c5eb` · ตรวจซ้ำ |
| 5 | FlashVSR 1.1 + อัพสเกล 2 ต่อ | `config/models_registry.yaml`, `workflows/`, `studio/jobs.py`, `.ipynb` | ⏳ รอ |
| 6 | ElevenLabs TTS → Audio 1 | `studio/elevenlabs.py`, `studio/server.py`, `studio/static/*`, `.ipynb` | ⏳ รอ |
| 7 | ตรวจโค้ด/อุดช่องโหว่ (VRAM, WebSocket, ไฟล์ชั่วคราว) | หลายไฟล์ | ⏳ รอ |
| – | ทดสอบ + README | `tests/*`, `README.md` | ⏳ รอ |
