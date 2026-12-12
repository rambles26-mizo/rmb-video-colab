# 🎬 RMB Video Studio (Google Colab)

[![Open In Colab](https://colab.research.google.com/assets/colab-badge.svg)](https://colab.research.google.com/github/rambles26-mizo/rmb-video-colab/blob/main/rmb_video_studio.ipynb)

สตูดิโอสร้างวิดีโอบน Google Colab ที่ใช้ **ComfyUI เป็นเอ็นจินหลัก** และมีหน้าเว็บ **RMB Studio** สำหรับกำกับงานหลายช็อต (Ref2VA, FL2VA / T2V, Image) โดยเก็บโมเดล ภาพตัวละคร และผลลัพธ์ทั้งหมดไว้บน Google Drive

> แนะนำ **Colab Pro + GPU L4 + High-RAM** (หรือ A100) Colab ฟรีมี RAM ไม่พอสำหรับ MiniMax H3

## เริ่มใช้งาน

1. กดปุ่ม **Open in Colab** ด้านบน
2. **Runtime → Change runtime type → L4 + High-RAM**
3. รันตามลำดับ
   - ครั้งแรก: ขั้นที่ 0 → 1 → 2 → 3 (ติ๊กเลือกชุดโมเดลที่จะโหลด)
   - ทุกครั้ง: ขั้นที่ 0 → 1 → 2 → 4 → 5 แล้วคลิกลิงก์ **🎬 RMB Studio**
   - ก่อนปิด: ขั้นที่ 7

> ถ้า repo นี้เป็น **private** ปุ่ม Open in Colab จะขอให้ Colab เชื่อมบัญชี GitHub ก่อน และในขั้นที่ 1 ต้องใส่ `GITHUB_TOKEN` (สิทธิ์อ่าน repo) เพื่อให้ Colab ดึงโค้ดได้

## โครงสร้าง

```
rmb-video-colab/
├── rmb_video_studio.ipynb        ← Notebook หลัก (ขั้นที่ 0–7)
├── config/
│   └── models_registry.yaml      ← Multi-Model Registry: ไฟล์, ชุดดาวน์โหลด, Preset, Upscaler, ขนาดภาพ
├── workflows/                    ← ComfyUI API workflow (ลากไปวางในหน้า ComfyUI ได้)
│   ├── ref2va_multishot.json     ← MiniMax H3 Reference to Video (+ ภาพตัวละคร, เชื่อมเฟรม)
│   ├── fl2va_t2v.json            ← MiniMax H3 Image to Video (T2V / เฟรมแรก-เฟรมสุดท้าย)
│   ├── image_turnaround.json     ← MiniMax H3 Image: Character Turnaround
│   └── upscale_video.json        ← Post-Upscale: SeedVR2 หรือ 4x-UltraSharp
├── studio/
│   ├── server.py                 ← เว็บเซิร์ฟเวอร์ (port 7860) คุม ComfyUI API 127.0.0.1:8188
│   ├── workflow_builder.py       ← แปลงค่าจากหน้าเว็บเป็น ComfyUI prompt
│   └── static/                   ← หน้าเว็บ (HTML/CSS/JS ไม่มี dependency)
├── tests/test_workflows.py       ← ตรวจ workflow (ส่งให้ ComfyUI จริง validate ได้)
└── requirements.txt              ← ไลบรารีของ Studio
```

บน Google Drive (สร้างให้อัตโนมัติในขั้นที่ 1):

```
MyDrive/RMB_Video_Source/
├── models/      ← โมเดลทั้งหมด (diffusion_models, text_encoders, vae, loras, upscale_models, ...)
├── refmods/     ← ภาพ Character Sheet เช่น tine00.png, cat00.png
├── workflows/   ← สำเนา workflow ที่แก้เองได้ (Studio ใช้ไฟล์ที่นี่ก่อนไฟล์ใน repo)
├── outputs/     ← วิดีโอ .mp4 / ภาพ ที่เรนเดอร์เสร็จ
└── comfy_user/  ← การตั้งค่าหน้า ComfyUI
```

## สถาปัตยกรรม

```
เบราว์เซอร์ ──► RMB Studio (studio/server.py :7860)
                    │  อ่าน config/models_registry.yaml
                    │  โหลด workflows/*.json แล้วแก้ค่า (prompt, ขนาด, ภาพ, LoRA, seed)
                    ▼
               ComfyUI API (127.0.0.1:8188)  ── POST /prompt, WebSocket progress, /history
                    │
                    ▼
        RMB_Video_Source/outputs/*.mp4 บน Google Drive (บันทึกทันทีที่แต่ละช็อตเสร็จ)
```

- **Multi-Shot:** Studio ส่งทีละช็อต ถ้าติ๊ก *เชื่อมภาพต่อเนื่อง* จะเอาเฟรมสุดท้ายของช็อตก่อน (โหนด `PreviewImage` ของ workflow) ไปเป็นเฟรมแรกของช็อตถัดไป
  - Ref2VA ใช้โหนด `MiniMaxH3AddGuide` (frame_idx 0)
  - FL2VA ใช้ช่อง `first_frame` ของ `MiniMaxH3ImageToVideo`
- **ตัวละคร:** พิมพ์ `@ชื่อ` ใน prompt ระบบแปลงเป็น `<Picture n>` ตามลำดับภาพที่ส่งเข้า `MiniMaxH3ReferenceToVideo` (สูงสุด 9 ภาพ)
- **Post-Upscale:** หลังแต่ละช็อตเสร็จ ส่งวิดีโอต่อเข้า `upscale_video.json` ทันที
- ถ้ามีหลายช็อต จะต่อเป็น `<ชื่องาน>_FULL.mp4` ด้วย ffmpeg

## เพิ่มโมเดลใหม่ (ไม่ต้องแก้หน้าเว็บ)

1. เพิ่มไฟล์ใน `files:` ของ `config/models_registry.yaml` (`folder`, `file`, `url`, `size_gb`)
2. จัดเป็นชุดใน `bundles:` ชุดนั้นจะโหลดได้จากขั้นที่ 3 โดยพิมพ์ชื่อในช่อง `EXTRA_BUNDLES`
3. ถ้าจะใช้ในหน้า Studio: export workflow จาก ComfyUI เป็น **API format** ไว้ใน `workflows/` แล้วตั้ง **title** ของโหนดตามนี้

   | title | โหนด | Studio แก้ค่า |
   |---|---|---|
   | `RMB:unet` | UNETLoader | `unet_name` (และเป็นต้นสาย LoRA) |
   | `RMB:clip` / `RMB:vae` / `RMB:audio_vae` | CLIPLoader / VAELoader | ชื่อไฟล์ |
   | `RMB:cond` | โหนด conditioning | `prompt`, `width`, `height`, `length`, ภาพอ้างอิง |
   | `RMB:seed` / `RMB:sampler` / `RMB:scheduler` / `RMB:ksampler` | sampler | seed, steps, sampler |
   | `RMB:guider` | BasicGuider | ต่อ guide เฟรมแรก (Ref2VA) |
   | `RMB:save` | SaveVideo / SaveImage | `filename_prefix` |
   | `RMB:last_frame` | PreviewImage | เฟรมสุดท้ายสำหรับเชื่อมช็อต |

4. เพิ่ม `presets:` ที่ชี้ไปยัง workflow นั้น (`mode` = `ref2va` / `fl2va` / `image`)

ไม่อยากแก้ไฟล์ใน repo ก็สร้าง `RMB_Video_Source/models_registry.local.yaml` บน Drive ด้วยโครงสร้างเดียวกัน ระบบจะรวมทับให้เอง

## ข้อจำกัดที่ควรรู้

- **Wan 2.1/2.2, HunyuanVideo, Flux** อยู่ใน registry และโหลดได้แล้ว แต่ **ยังไม่มี workflow ในหน้า Studio** ให้ใช้ผ่านหน้า ComfyUI (Workflow → Browse Templates) ไปก่อน หรือเพิ่ม workflow ตามหัวข้อด้านบน
- **Singularity V2** และ **Text Encoder INT4** เป็นไฟล์จากชุมชนบน Hugging Face (ไม่ใช่ของ Comfy-Org) ถ้าเจ้าของย้ายหรือลบไฟล์ ขั้นที่ 3 จะขึ้น ❌ พร้อมลิงก์ให้โหลดเอง
- **Strength ของตัวละคร:** โหนด MiniMax H3 ไม่มีค่าน้ำหนักต่อภาพอ้างอิง ค่า Strength จึงมีผลกับ **LoRA ตัวละคร** (ถ้าเลือกไว้) และ `0` = ไม่ใช้ตัวละครนั้น
- **RefMod `.safetensors` ของ Tela** ใช้กับ ComfyUI ไม่ได้ ให้ใช้ภาพ Character Sheet แทน
- **แปลไทย → Video Prompt** ใช้ Google Translate ผ่าน `deep-translator` (ไม่ต้องมี API key) เป็นการแปลตรง ๆ ไม่ได้เรียบเรียงด้วย AI
- ความยาว 3–4 วินาทีสั้นกว่าช่วงที่ MiniMax H3 เทรน (~5–15 วินาที) คุณภาพอาจลดลง

## ทดสอบ

```bash
pip install pyyaml
python tests/test_workflows.py                                   # ตรวจโครงสร้าง
COMFY_URL=http://127.0.0.1:8188 python tests/test_workflows.py   # ให้ ComfyUI จริง validate ด้วย
```
