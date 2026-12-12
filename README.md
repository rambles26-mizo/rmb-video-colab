# 🎬 RMB Video Studio (Google Colab)

[![Open In Colab](https://colab.research.google.com/assets/colab-badge.svg)](https://colab.research.google.com/github/rambles26-mizo/rmb-video-colab/blob/main/rmb_video_studio.ipynb)

สตูดิโอสร้างวิดีโอบน Google Colab ที่ใช้ **ComfyUI API เป็นเอ็นจินหลัก** มีหน้าเว็บ **RMB Studio** (Dark Mode แบบ Glassmorphism ใช้ได้ทั้งคอมและมือถือ) สำหรับกำกับงานหลายช็อต และแท็บ **Dashboard** ดูสถานะเครื่องแบบสด โดยเก็บโมเดล ภาพตัวละคร และผลลัพธ์ทั้งหมดไว้บน Google Drive

> แนะนำ **Colab Pro + GPU L4 + High-RAM** (หรือ A100) Colab ฟรีมี RAM ไม่พอสำหรับ MiniMax H3

## เริ่มใช้งาน

1. สร้างโฟลเดอร์บน Drive ไว้ที่ `MyDrive/ComfyUI/RMB_Video_Source` (ถ้ายังไม่มี notebook สร้างให้เอง)
2. ใส่ **Colab Secrets** (ไอคอนกุญแจ 🔑 แถบซ้ายของ Colab, เปิดสวิตช์ Notebook access)

   | Secret | ใช้ทำอะไร | ถ้าไม่ใส่ |
   |---|---|---|
   | `GITHUB_TOKEN` | ดึงโค้ดจาก repo นี้ (เป็น private) | ขั้นที่ 2 ดึงโค้ดไม่ได้ |
   | `GEMINI_API_KEY` | ปุ่ม ✨ ของ Gemini ทั้งหมด | ปุ่ม AI เป็นสีเทา แปลไทยใช้ Google Translate แทน ระบบอื่นทำงานปกติ |
   | `RMB_WEBHOOK_URL` | แจ้งเตือนงานเสร็จ / error / ลิงก์เปลี่ยน | ไม่มีการแจ้งเตือน |

3. กด **Open in Colab** → **Runtime → Change runtime type → L4 + High-RAM**
4. รันตามลำดับ
   - ครั้งแรก: ขั้นที่ 0 → 1 → 2 → 3 (ติ๊กเลือกชุดโมเดลที่จะโหลด)
   - ทุกครั้ง: ขั้นที่ 0 → 1 → 2 → 4 → 5 แล้วคลิกลิงก์ **🎬 RMB Studio**
   - ก่อนปิด: ขั้นที่ 7

| ขั้น | ทำอะไร |
|---|---|
| 0 | ตรวจ GPU (เตือนถ้าไม่ใช่ L4 / A100), RAM, ดิสก์ |
| 1 | Mount Drive, ตั้ง `WORK_DIR` และสร้าง `models/ refmods/ workflows/ outputs/` ถ้ายังไม่มี |
| 2 | `git pull` โค้ดล่าสุด + ติดตั้ง ComfyUI และไลบรารีของ Studio (workflow ทั้งหมดใช้โหนดในตัว ComfyUI ไม่ต้องลง custom node) |
| 3 | Selective Model Downloader: ติ๊กเลือกชุด MiniMax H3, Wan 2.1/2.2, HunyuanVideo, Flux, Upscaler ข้ามไฟล์ที่มีบน Drive แล้ว |
| 4 | ให้ ComfyUI เห็นโมเดลบน Drive และคัดลอกไฟล์ของ Preset ที่จะใช้ลงดิสก์ Colab |
| 5 | เปิด ComfyUI API (`127.0.0.1:8188`) + RMB Studio (`:7860`) + ลิงก์ cloudflared (มีตัวเฝ้าเปิดใหม่อัตโนมัติ) |
| 6 | คู่มือหน้าเว็บ |
| 7 | ปิดทุกอย่างและซิงก์ Drive |

## หน้าเว็บ

**แท็บ Studio**
- โหมด `✨ Ref2VA`, `🎞️ FL2VA / T2V`, `🖼️ Image` และ Preset ตาม registry (Preset ที่ขาดไฟล์ขึ้น ⚠)
- **Character & RefMod**: เลือกภาพจาก `refmods/` (ว่างได้ ไม่ error) อัปโหลดภาพได้ เรียกใน prompt ด้วย `@ชื่อ` และปุ่ม **✨ Auto-Prompt จากภาพ** (Gemini Vision)
- **LoRA Stacker**: Turbo LoRA ของ Preset + LoRA เพิ่มได้หลายตัว
- **Multi-Shot Storyboard**: ช็อตละ 3/4/5/8/10 วิ, ติ๊ก `เชื่อมภาพต่อเนื่อง`, ปุ่ม **แปลไทย → Video Prompt** (Gemini เรียบเรียงตาม `prompt_style` ของ Preset) และ **✨ แตกสคริปต์เป็นหลายช็อต**
- Aspect Ratio 16:9 / 9:16 / 21:9, Post-Upscale SeedVR2 / 4x-UltraSharp
- บันทึก `.mp4` ลง `WORK_DIR/outputs/` อัตโนมัติ, ต่อเป็น `_FULL.mp4`, **ประวัติงาน** (ส่งซ้ำ seed เดิม/ใหม่, ต่อจากช็อตที่เลือก)

**แท็บ Dashboard** (ข้อมูลจริงทั้งหมดจาก `/api/system-status` และ `/ws/live`)
1. แถบบน: ไฟสถานะ GPU / ComfyUI API / Google Drive, Session Uptime, git commit + ปุ่ม **⟳ Sync** (git pull แล้วโหลด registry/workflow ใหม่ ถ้าโค้ด server เปลี่ยนขึ้นปุ่ม ⚠ รีสตาร์ท)
2. การ์ด: GPU & VRAM (โหลด %, อุณหภูมิ, กราฟ 60 วินาที), RAM & ดิสก์ Colab, Google Drive (พื้นที่ว่าง, ขนาด `models/` `outputs/`), Session & Compute Units โดยประมาณ (ตั้งอัตรา CU/ชม. เองได้)
3. Active Render & Queue: โหมด, ช็อต, สเต็ป, s/it, ETA, ปุ่ม Interrupt
4. แผงล่างพับได้: **Live Log** (All/Warn/Error, Copy, **🩺 AI Diagnose**) และ **Models & RefMods** (Ready/Missing ต่อชุด, 📋 คัดลอกชื่อชุดไปใส่ขั้นที่ 3, การ์ดภาพตัวละคร)

หน้า ComfyUI เต็มเปิดได้ที่ `<ลิงก์ Studio>/comfy/` (ลิงก์ tunnel เดียว)

## โครงสร้าง

```
rmb-video-colab/
├── rmb_video_studio.ipynb        ← Notebook หลัก (ขั้นที่ 0–7)
├── config/models_registry.yaml   ← Multi-Model Registry: ไฟล์, ชุดดาวน์โหลด, Preset, Upscaler, ขนาดภาพ, Gemini, อัตรา CU
├── workflows/                    ← ComfyUI API workflow (ลากไปวางในหน้า ComfyUI ได้)
│   ├── ref2va_multishot.json     ← MiniMax H3 Reference to Video
│   ├── fl2va_t2v.json            ← MiniMax H3 Image to Video (T2V / เฟรมแรก-เฟรมสุดท้าย)
│   ├── image_turnaround.json     ← MiniMax H3 Image
│   ├── wan22_t2v.json / wan22_i2v.json  ← Wan 2.2 14B high+low (I2V ใช้ตอนเชื่อมช็อต)
│   ├── wan21_t2v.json            ← Wan 2.1 1.3B
│   ├── hunyuan15_t2v.json        ← HunyuanVideo 1.5 720p
│   ├── flux_image.json           ← Flux.1 schnell / dev
│   └── upscale_video.json        ← Post-Upscale: SeedVR2 หรือ 4x-UltraSharp
├── studio/
│   ├── server.py                 ← aiohttp (port 7860): API, /ws/live, proxy /comfy/
│   ├── comfy_client.py           ← ต่อ ComfyUI API + WebSocket ตัวเดียว คำนวณ s/it และ ETA
│   ├── monitor.py                ← GPU (NVML), RAM/ดิสก์ (psutil), Drive (heartbeat + statvfs + ขนาดโฟลเดอร์)
│   ├── jobs.py                   ← คิว Multi-Shot, เชื่อมเฟรม, Upscale, _FULL.mp4, ประวัติงาน
│   ├── workflow_builder.py       ← แปลงค่าจากหน้าเว็บเป็น ComfyUI prompt
│   ├── gemini.py                 ← Gemini (แปล/แตกช็อต/Vision/Diagnose)
│   ├── notify.py                 ← Webhook
│   └── static/                   ← index.html, style.css, app.js, dashboard.js (ไม่มี dependency)
├── tests/                        ← test_workflows.py, test_server.py, make_dummy_models.py
└── requirements.txt
```

บน Google Drive (`WORK_DIR` ค่าเริ่มต้น `/content/drive/MyDrive/ComfyUI/RMB_Video_Source`):

```
RMB_Video_Source/
├── models/      ← โมเดลทั้งหมด (diffusion_models, text_encoders, vae, loras, upscale_models, ...)
├── refmods/     ← ภาพ Character Sheet เช่น tine00.png, cat00.png
├── workflows/   ← สำเนา workflow ที่แก้เองได้ (Studio ใช้ไฟล์ที่นี่ก่อนไฟล์ใน repo)
├── outputs/     ← วิดีโอ .mp4 / ภาพ + _jobs.json (ประวัติงาน)
└── comfy_user/  ← การตั้งค่าหน้า ComfyUI
```

## สถาปัตยกรรม

```
มือถือ / คอม ──► https://xxxx.trycloudflare.com (cloudflared, เปิดใหม่อัตโนมัติถ้าหลุด)
                    │
                    ▼
            RMB Studio (studio/server.py :7860, aiohttp)
            ├─ /            หน้าเว็บ Studio + Dashboard
            ├─ /ws/live     ส่งสถานะ + log ใหม่ทุก 1 วินาที (สำรองด้วย polling 2 วินาที)
            ├─ /api/...     งาน, refmods, models-check, git-pull, Gemini
            └─ /comfy/...   proxy HTTP + WebSocket ไปหน้า ComfyUI เต็ม
                    │
                    ▼
            ComfyUI API (127.0.0.1:8188) ── POST /prompt, /ws, /history, /queue
                    │
                    ▼
            WORK_DIR/outputs/*.mp4 บน Google Drive (บันทึกทันทีที่แต่ละช็อตเสร็จ)
```

**การเชื่อมช็อต (`chain` ของ Preset)**

| ค่า | Preset | วิธี |
|---|---|---|
| `guide` | H3 Ref2VA | เฟรมสุดท้ายของช็อตก่อนเข้า `MiniMaxH3AddGuide` (frame_idx 0) |
| `input` | H3 FL2VA | เข้าช่อง `first_frame` ของ `MiniMaxH3ImageToVideo` (กำหนดเฟรมสุดท้ายได้ด้วย) |
| `variant` | Wan 2.2 | ช็อตที่มีเฟรมแรกสลับไป `wan22_i2v.json` (`WanImageToVideo`) อัตโนมัติ |
| `none` | Wan 2.1, HunyuanVideo 1.5, Flux | สร้างจากข้อความอย่างเดียว |

## เพิ่มโมเดลใหม่ (ไม่ต้องแก้หน้าเว็บ)

1. เพิ่มไฟล์ใน `files:` ของ `config/models_registry.yaml` (`folder`, `file`, `url`, `size_gb`)
2. จัดเป็นชุดใน `bundles:` ชุดนั้นจะโหลดได้จากขั้นที่ 3 โดยพิมพ์ชื่อในช่อง `EXTRA_BUNDLES`
3. ถ้าจะใช้ในหน้า Studio: export workflow จาก ComfyUI เป็น **API format** ไว้ใน `workflows/` แล้วตั้ง **title** ของโหนดตามนี้

   | title | โหนด | Studio แก้ค่า |
   |---|---|---|
   | `RMB:unet`, `RMB:unet_low` | UNETLoader / CheckpointLoaderSimple | ชื่อไฟล์ และเป็นต้นสาย LoRA |
   | `RMB:clip` / `RMB:vae` / `RMB:audio_vae` | CLIPLoader, DualCLIPLoader / VAELoader | ชื่อไฟล์ |
   | `RMB:turbo_lora`, `RMB:turbo_lora_low` | LoraLoaderModelOnly | แทนด้วย LoRA Turbo ของ Preset + LoRA จาก Stacker |
   | `RMB:cond` | โหนด conditioning ของ H3 | `prompt`, `width`, `height`, `length`, ภาพอ้างอิง |
   | `RMB:prompt` / `RMB:negative` | CLIPTextEncode | ข้อความ |
   | `RMB:latent` | EmptyHunyuanLatentVideo, EmptyHunyuanVideo15Latent, WanImageToVideo, EmptySD3LatentImage | `width`, `height`, `length` |
   | `RMB:seed` / `RMB:sampler` / `RMB:scheduler` | RandomNoise / KSamplerSelect / BasicScheduler | seed, sampler, steps |
   | `RMB:ksampler`, `RMB:ksampler_high`, `RMB:ksampler_low` | KSampler / KSamplerAdvanced | seed, steps, cfg, จุดแบ่งสเต็ป high/low |
   | `RMB:guider`, `RMB:cfg_guider`, `RMB:guidance` | BasicGuider / CFGGuider / FluxGuidance | guide เฟรมแรก, cfg, guidance |
   | `RMB:first_frame`, `RMB:chain_guide` | LoadImage / MiniMaxH3AddGuide | เฟรมแรกจากช็อตก่อน |
   | `RMB:video` | CreateVideo | fps |
   | `RMB:save` | SaveVideo / SaveImage | `filename_prefix` |
   | `RMB:last_frame` | PreviewImage | เฟรมสุดท้ายสำหรับเชื่อมช็อต |

4. เพิ่ม `presets:` ที่ชี้ไปยัง workflow นั้น (`mode`, `bundles`, `models`, `sampling`, `frames.rule` = `h3` / `wan` / `4k1`, `refs`, `chain`, `prompt_style`)

ไม่อยากแก้ไฟล์ใน repo ก็สร้าง `WORK_DIR/models_registry.local.yaml` บน Drive ด้วยโครงสร้างเดียวกัน ระบบจะรวมทับให้เอง

## Gemini

- รุ่นเริ่มต้น `gemini-3.8-flash` (เปลี่ยนได้ที่ `GEMINI_MODEL` ในขั้นที่ 5)
- คีย์อ่านจาก Colab Secrets แล้วส่งเป็น environment variable ให้ Studio เท่านั้น ไม่ถูกเขียนลง repo, Drive หรือ log
- ข้อมูลที่ส่งไป Google เฉพาะตอนกดปุ่ม: ข้อความ prompt, ภาพที่ย่อเหลือด้านยาว ~1024px, log ~50 บรรทัดที่ตัด path / token / คีย์ออกแล้ว

## Webhook (`RMB_WEBHOOK_URL`)

| บริการ | รูปแบบ URL |
|---|---|
| Discord | `https://discord.com/api/webhooks/<id>/<token>` |
| ntfy | `https://ntfy.sh/<หัวข้อ>` (เซิร์ฟเวอร์ของตัวเองใช้ `ntfy+https://...`) |
| Telegram | `https://api.telegram.org/bot<TOKEN>/sendMessage?chat_id=<CHAT_ID>` |
| อื่น ๆ | URL ใดก็ได้ที่รับ POST JSON `{event, title, text, ...}` |

(LINE Notify ปิดบริการแล้ว จึงไม่รองรับ)

## ข้อจำกัดที่ควรรู้

- **ลิงก์ trycloudflare ไม่มีรหัสผ่าน** ใครได้ลิงก์ก็ใช้ GPU, ดูไฟล์ใน refmods/outputs และกด Sync/รีสตาร์ทได้ ห้ามแชร์ ถ้าต้องการลิงก์เฉพาะบัญชี Google ให้เลือก `TUNNEL = colab` ในขั้นที่ 5
- **Compute Units เป็นค่าประมาณ** Colab ไม่มี API บอกยอดจริง ดูยอดจริงที่ Colab → Resources
- **HunyuanVideo 1.5, Wan 2.1 และ Flux ไม่รับภาพตัวละคร** และวิดีโอสองตัวแรกไม่เชื่อมช็อต (ใช้ชื่อใน prompt และ LoRA ตัวละครแทน)
- **Singularity V2** และ **Text Encoder INT4** เป็นไฟล์จากชุมชนบน Hugging Face ถ้าเจ้าของย้ายหรือลบไฟล์ ขั้นที่ 3 จะขึ้น ❌ พร้อมลิงก์ให้โหลดเอง
- **Strength ของตัวละคร:** โหนด MiniMax H3 ไม่มีค่าน้ำหนักต่อภาพอ้างอิง ค่า Strength จึงมีผลกับ LoRA ตัวละคร (ถ้าเลือกไว้) และ `0` = ไม่ใช้ตัวละครนั้น
- **RefMod `.safetensors` ของ Tela** ใช้กับ ComfyUI ไม่ได้ ให้ใช้ภาพ Character Sheet แทน
- ความยาว 3–4 วินาทีสั้นกว่าช่วงที่ MiniMax H3 เทรน (~5–15 วินาที) คุณภาพอาจลดลง

## ทดสอบ

```bash
pip install -r requirements.txt
python tests/test_workflows.py                                   # ตรวจโครงสร้างทุก Preset
COMFY_URL=http://127.0.0.1:8188 python tests/test_workflows.py   # ให้ ComfyUI จริง validate ด้วย
python tests/test_server.py                                      # Studio server ครบวงจรกับ ComfyUI จำลอง
```
