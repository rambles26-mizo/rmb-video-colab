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
   | `ELEVENLABS_API_KEY` | การ์ด 🎙️ ElevenLabs สร้างเสียงพากย์ส่งเข้า Audio 1 | การ์ดเป็นสีเทา (กรอกคีย์ในหน้าเว็บแทนได้) |
   | `RMB_BROKER_URL` | (AutoFlow) URL Web App ของ State Broker | สวิตช์ AutoFlow ใช้ไม่ได้ โหมด Manual ปกติ |
   | `RMB_BROKER_TOKEN` | (AutoFlow) `TOKEN_COLAB_VIDEO` ของ Broker | เหมือนข้างบน |
   | `RMB_BROKER_SECRET` | (AutoFlow) `BROKER_SECRET` ค่าเดียวกับใน Apps Script ใช้ลงชื่อ HMAC ทุกคำขอ | ถ้า Broker ตั้ง secret ไว้ ทุกคำขอได้ `UNAUTHORIZED` |
   | (3 ค่าข้างบนชุดเดียวกัน) | ไฟ AutoFlow บนแถบด้านบน: ตรวจการเชื่อมต่อ State Broker (Google Apps Script) ของ MIZO Flow | ไฟ AutoFlow เป็นสีเทา ระบบอื่นทำงานปกติ |

3. กด **Open in Colab** → **Runtime → Change runtime type → L4 + High-RAM**
4. รันตามลำดับ
   - ครั้งแรก: ขั้นที่ 0 → 1 → 2 → 3 (ติ๊กเลือกชุดโมเดลที่จะโหลด)
   - ทุกครั้ง: ขั้นที่ 0 → 1 → 2 → 4 → 5 แล้วคลิกลิงก์ **🎬 RMB Studio**
   - ก่อนปิด: ขั้นที่ 7

| ขั้น | ทำอะไร |
|---|---|
| 0 | ตรวจ GPU (เตือนถ้าไม่ใช่ L4 / A100), RAM, ดิสก์ |
| 1 | Mount Drive, ตั้ง `WORK_DIR` และสร้าง `models/ refmods/ workflows/ outputs/` ถ้ายังไม่มี |
| 2 | `git pull` โค้ดล่าสุด + ติดตั้ง ComfyUI และไลบรารีของ Studio (ใช้โหนดในตัว ComfyUI ยกเว้น FlashVSR 1.1 ที่ติดตั้ง custom node ให้อัตโนมัติเมื่อมีไฟล์โมเดลแล้ว) |
| 3 | Selective Model Downloader: ติ๊กเลือกชุด MiniMax H3, Wan 2.1/2.2, HunyuanVideo, Flux, Upscaler ข้ามไฟล์ที่มีบน Drive แล้ว |
| 4 | ให้ ComfyUI เห็นโมเดลบน Drive และคัดลอกไฟล์ของ Preset ที่จะใช้ลงดิสก์ Colab |
| 5 | เปิด ComfyUI API (`127.0.0.1:8188`) + RMB Studio (`:7860`) + ลิงก์ cloudflared (มีตัวเฝ้าเปิดใหม่อัตโนมัติ) |
| 6 | คู่มือหน้าเว็บ |
| 7 | ปิดทุกอย่างและซิงก์ Drive |

## v2.35: ตั้งหน้าตา RMB Studio v3 เป็นค่าเริ่มต้น (สลับกลับ Classic ได้ทุกเมื่อ)
- เปิดลิงก์ RMB Studio แล้วเข้าหน้าตา **RMB Studio v3** ทันที (ธีมสว่าง Neo-gradient, เมนูซ้าย 6 หมวด, Video/Image 2 คอลัมน์, Drama Board, Clone Mode, Before/After Pro, Face Swap) โดยไม่ต้องเติม `?ui=v3`
- สลับกลับหน้าตา **Classic (v2.17)** ได้ทุกเมื่อผ่าน **⚙ ตั้งค่า → 🎨 หน้าตา**, คีย์ลัด **`Ctrl+K` → กลับหน้าตา Classic**, หรือเปิดลิงก์ด้วย **`?ui=classic`** (พฤติกรรมโหมด Classic/Manual คงเดิม 100%)

## v2.34: 🎭 Face Swap (ComfyUI-ReActor · โหมด v3)
- เมนู สร้างงาน → Face Swap: เลือก **ภาพหน้า 1 ภาพ** + **วิดีโอต้นแบบ 1 คลิป** (อัปโหลดเข้า refmods/ ได้ในหน้า) → ซ่อมหน้า ไม่ใช้ / CodeFormer / GFPGAN → กด 🎭 สลับหน้า
- ใช้โหนด Gourieff/ComfyUI-ReActor + โมเดล `inswapper_128.onnx` · ผลเก็บที่ `outputs/faceswap/` พร้อม `.json` · เสียงต้นฉบับครบ (ถ้า ComfyUI ไม่ส่งเสียงมา จะ remux เสียงเดิมกลับให้) · ล้าง VRAM ทุกครั้งหลังจบงาน
- โหลดเฉพาะที่ขาด: โมเดลไม่มีใน ComfyUI → ใช้ไฟล์บน Drive (`models/insightface/`, `models/facerestore_models/`) หรือโหลดลง Drive ครั้งแรกครั้งเดียว · โหนดไม่มี → ติดตั้งให้แล้วรีสตาร์ท ComfyUI หนึ่งครั้ง (หรือติ๊ก `faceswap_reactor` ใน notebook ขั้นที่ 3 ล่วงหน้า)
- ⚠ `inswapper_128.onnx` ของ InsightFace อนุญาตเฉพาะงานที่ **ไม่ใช่เชิงพาณิชย์ (non-commercial)** · ใช้หน้าบุคคลจริงต้องได้รับอนุญาต · วิดีโอยาวไม่เกิน 120 วิ

## v2.33: Drama / Storyboard Board 2 คอลัมน์ (โหมด v3)
- เมนู Drama / Storyboard เปิดแท็บใหม่ 🧩 Board (แท็บเดิม บท / ตัวละคร / ฉาก / Storyboard & VDO / Timeline ยังอยู่ครบ)
- ซ้าย: ใส่บท → ✨ แตกช็อตอัตโนมัติ (Auto-Split Shots) · นักแสดงที่ล็อก `<Picture 1..N>` (คลิกภาพ = ภาพหลัก) · สัดส่วน 9:16 / 16:9 · สไตล์สำเร็จรูป + ช่องสไตล์รวม · ความยาวต่อช็อต (ตั้งต้น 6 วิ) · ปุ่ม **สร้างภาพ Storyboard ทั้งหมด** (ใช้โมเดลภาพนิ่ง 1 งานต่อช็อต)
- ขวา: สรุป `N ช็อต · X วิ` + Grid / Timeline · การ์ดช็อตมีภาพ เลขช็อต ความยาว ฉาก + ท่ากล้อง และจุดสถานะ Pending / Image Ready / Video Ready / Approved · ปุ่ม Re-roll · Edit Prompt · Approve · → Video Studio
- แถบล่าง: **Render Video for Approved Shots** (เฉพาะช็อตที่ Approve และยังไม่มีวิดีโอ · ใช้ภาพ Storyboard เป็นเฟรมแรก) · **Export Joined Story MP4**

## v2.32: ลบผลงานแบบ 2 ทางเลือก + Undo (โหมด v3)
- กด 🗑 ครั้งเดียว → เลือก "ซ่อนจากโปรแกรม (เก็บไฟล์ใน Drive)" หรือ "ลบถาวร (ทั้งโปรแกรมและ Drive)" หรือ "ยกเลิก"
- การ์ดหายจากจอทันที · ถ้าเลือกซ่อน มีปุ่ม Undo ให้กดคืนภายใน 5 วินาที

## v2.31: Clone Mode เทียบ SOURCE | OUTPUT รายช็อต (โหมด v3)
- เหนือการ์ดชิ้นมีเครื่องเล่นคู่: วิดีโอต้นแบบซ้าย ผลลัพธ์ขวา · สลับ Side-by-Side / Slider / Output Only · เล่นพร้อมกัน เสียงต้นฉบับปิดไว้ (กด 🔊 เปิดได้)
- แถบช็อต `Shot 01 (0–6s)` … คลิกเพื่อดูคู่ของช็อตนั้น · สถานะ Pending / Rendered / Approved · ปุ่ม 🎲 Re-roll Seed · ✓ Approve · ⇧ Upscale
- ✨ Upscale ช็อตที่ผ่าน และ ☁ บันทึกคู่ช็อตลง Drive → `RMB_Studio/Projects/<โปรเจกต์>/04_Chunks/source_shot_01.mp4` + `output_shot_01.mp4` (กด Approve ก็บันทึกคู่นั้นให้เอง)

## v2.30: Video / Image Studio แบบ 2 คอลัมน์ (โหมด v3)
- ซ้าย = ตัวควบคุมเรียงจากบนลงล่าง: โหมด (T2V / FL2V / Ref→Video / Story / Clone) → โมเดล → ไฟล์อ้างอิง → Prompt + ✨ ไทย → Prompt → สัดส่วน / ความละเอียด / ความยาว → ▾ ตั้งค่าขั้นสูง → ปุ่มเรนเดอร์ด้านล่าง
- ขวา = จอพรีวิวใหญ่ + สถานะ + ขั้น Load → Encode → Sample → Decode → Save + เวลาแต่ละขั้น (รวม / Encoding / Sampling / Decoding) + ปุ่มลัด ดาวน์โหลด / Drive / Before-After / ใช้เฟรมสุดท้ายต่อ / Upscale
- แถบบนเหลือแถวเดียว: VRAM + จุด Live (คลิกเพื่อดูไฟสถานะ GPU / VRAM / RAM / Drive / AutoFlow) · จอมือถือ พรีวิวอยู่บน ตัวควบคุมอยู่ล่าง · โหมด Classic เหมือนเดิม

## v2.29: ธีม Neo-gradient สว่าง (โหมด v3)
- โหมด v3 เปิดมาเป็นธีมสว่างโทนลาเวนเดอร์-ฟ้าอ่อน การ์ดกระจกขาว ตัวหนังสือ slate เข้ม · เมนูที่เลือกและการ์ดโหมดที่เลือกเป็นแคปซูลไล่สีน้ำเงิน-ม่วง
- กด 🌙 มุมขวาบนเพื่อกลับธีมมืด (v3 จำแยกจาก Classic) · โหมด Classic หน้าตาเหมือนเดิม

## v2.28: ย้าย Drive เป็น RMB_Studio (P7)
- โฟลเดอร์ศูนย์กลางเปลี่ยนชื่อจาก `MyDrive/RMB_AutoFlow` เป็น `MyDrive/RMB_Studio` ในที่ (folder ID เดิม Broker / LINE / n8n ใช้ต่อได้) · Studio, AutoFlow worker, Automate Flow และ NUC หาชื่อใหม่เอง ชื่อเดิมก็ยังใช้ได้
- เปิด notebook แล้วรันในเซลล์โค้ด: `!python /content/rmb-video-colab/tools/migrate_layout.py` (ดูแผน) → ใส่ `--apply` เพื่อทำจริง → `--verify` ตรวจ (ต้องขึ้น ✅ ผ่าน)
- ทางเลือก: `--apply --move-manual` ย้าย `RMB_Video_Source/refmods` → `RMB_Studio/00_Assets_Clone` และ `outputs` → `RMB_Studio/02_Gallery_Global` (ไม่ย้าย = โหมด Manual ใช้ที่เดิมต่อ)
- NUC: แก้ `RMB_ROOT` ใน `.env` เป็น `G:\My Drive\RMB_Studio` · Colab: ใส่ Secret `RMB_STUDIO_ROOT` ได้ถ้าโฟลเดอร์ไม่ได้อยู่ใน MyDrive

## v2.27: MV / Concert Mode ตัดเพลงเป็นช็อต 6 วิ (โหมด v3)
- เมนู Production → 🎤 MV / Concert: เลือกเพลงใน refmods/ (.mp3 / .wav ยาวสุด 5 นาที) + ตัวละคร @tag 1–3 ภาพ + ธีมรวม แล้วกด ✂️ ตัดเพลง 6 วิ
- ระบบตัดเสียงเป็น `audio_6s/chunk_NN.wav` และเดาชนิดช็อตจากความดังช่วงเสียงร้อง: 🎤 vocal (ลิปซิงก์กับเสียงชิ้นนั้น `<Audio 1>` + ตัวละคร `<Picture 1>`) หรือ 🎬 broll (เวที เต้น คนดู) · คลิกป้ายเพื่อสลับได้
- การ์ด / Take A/B / Re-roll / Upscale ที่เลือก / Download Chunks เหมือน Clone Mode · ⛓ Chain Last Frame ปิดตั้งต้น
- Upscale สูตร Smart: vocal → SeedVR2 · broll → FlashVSR 1.1
- 🎬 Export Joined MP4 ใช้เสียง master ทั้งเพลงแทนเสียงของแต่ละชิ้น (ไม่มีรอยต่อเสียง) · คลิปที่ยาวเกินชิ้นถูกตัดให้ตรงจังหวะเพลง

## v2.26: Before / After Pro เทียบสูตร A/B (โหมด v3)
- เมนู Enhance → ⇆ Before / After: เลือก Clip A / Clip B จาก outputs/ (หรือกด ⇆ Before/After จากคลังผลงาน / Upscale)
- ซ้าย-ขวา หรือ รูดเทียบ · ป้ายสูตร `steps | sampler | model | resolution | seed` บนทั้ง 2 คลิป · ⇵ ตารางเทียบค่า (ค่าที่ต่างมีไฮไลต์)
- ▶ เล่นพร้อมกัน · ⏮ 0:00 · ‹ 1f / 1f › (ปุ่ม , .) · ความเร็ว 0.25x / 0.5x / 1x · เสียงจาก Clip A / B · ซูม 100% / 2x / 4x
- 🎞 Export วิดีโอเทียบเป็น MP4 เดียว (Side-by-Side / Slider, เลือกฝังป้ายสูตร) ด้วย FFmpeg บน CPU → `outputs/compare/`
- ใช้สูตร A / B (seed เดิม) หรือ A / B (seed ใหม่) → กลับ Video Studio พร้อมค่าทั้งหมด

## v2.25: Clone Mode ตัดวิดีโอเป็นชิ้น 6 วิ (โหมด v3)
- เมนู Create → ✂️ Clone Mode: เลือกวิดีโอต้นแบบใน refmods/ + ภาพหน้า (@tag = `<Picture 1>`) แล้วกด ✂️ ตัดชิ้น 6 วิ · 33 วิ ได้ 6 ชิ้น (6+6+6+6+6+3)
- Global Style & Override (พับไว้): พรอมต์รวมที่ต่อท้ายทุกชิ้น + ภาพ Prop `<Picture 2>` + ภาพฉาก `<Picture 3>`
- การ์ดชิ้น: แก้พรอมต์ / ภาพเฉพาะชิ้น · ⛓ Chain Last Frame (เปิดตั้งต้น ปิดได้ทีละชิ้น) · Take A/B · ↻ Re-roll เฉพาะชิ้น
- ชิ้นละ 1 งาน ตัวร่าง 864×480 ล้าง VRAM หลังจบทุกชิ้น · ติ๊กชิ้นที่ต้องการแล้ว ✨ Upscale ที่เลือก
- 🎬 Export Joined MP4 (เสียงต้นฉบับ) → `outputs/clone/` · 📦 Download Chunks = ZIP ทุกชิ้นไปตัดต่อเอง

## v2.24: Finalize ไป 06_Final (โหมด v3)
- Drama → ⏱ Timeline → 🏁 Finalize: คัดลอกไฟล์รวมล่าสุดและ Take ที่อนุมัติไป `Projects/<โปรเจกต์>/06_Final/` บน Drive
- ชื่อไฟล์ปลายทาง `{วันที่}_{โปรเจกต์}_{source}_{res}_{take}_{id}.mp4` เช่น `20261218_RainyBangkok_i2v_1080p_A_3f9c2a.mp4` · ไฟล์เดิมใน outputs/ อยู่ที่เดิม
- `GET /api/paths` บอกที่อยู่ทุกโฟลเดอร์บน Drive (รองรับทั้ง RMB_AutoFlow และ RMB_Studio)

## v2.23: คลัง Asset (Clone & Assets โหมด v3)
- ไฟล์อ้างอิงทั้งหมดใน refmods/ เป็นการ์ดพร้อม @tag · กรองตามชนิด ประเภท ขอบเขต ดาว หรือค้นหา
- กด แทรก (หรือดับเบิลคลิก) = ใส่ @ชื่อ ลง Prompt หลักหรือช็อตที่เลือก เหมือนเลือกจากเมนู @
- ใส่ประเภท แท็ก โน้ต ดาว ได้ (เก็บเป็นไฟล์ .meta.json คู่กับไฟล์บน Drive)
- ลบไฟล์ = ย้ายไปถังขยะ `_System/trash/refmods/` กู้คืนได้จากปุ่ม ถังขยะ

## v2.22.1: ปรับหน้า Drama Timeline
- `1 Take | A/B | Auto` อยู่คอลัมน์ซ้ายข้าง ความยาว / Seed · ↻ Re-roll เป็นปุ่มหลัก
- คลิปที่ยังไม่เรนเดอร์กด ⚡ เรนเดอร์ ได้จากแถบ Timeline เลย · ชิป `480p · A` บอก Take ที่เลือก
- แถบสถานะล่างซ่อนไว้ (เปิดได้ที่ท้ายแถบข้าง) ให้พื้นที่จอพรีวิวมากขึ้น

## v2.22: Drama Timeline Editor (โหมด v3)
- Drama / Storyboard → ⏱ Timeline: แก้ Prompt ทางซ้าย ดูคลิปตรงกลาง ตรวจ / อนุมัติทางขวา และเรียงคลิปตามฉากในแถบล่าง
- ↻ Re-roll หรือ 🪄 ขอให้แก้ = ได้ Take ใหม่ Take เดิมยังอยู่ · เลือก 1 Take หรือ 2 Takes (A/B) ต่อช็อตหรือทั้งโปรเจกต์ · คลิก Take เพื่อ Pin
- ปิด "อยู่ในตอน" = ช็อตนั้นไม่ถูกรวมตอน Export MP4 (ไม่ลบ) · เลือก Frame rate 24 / 25 / 30 ตอน Export
- อัพสเกลเฉพาะเมื่อกดเท่านั้น (Take นี้ หรือ อัพสเกลที่อนุมัติ)

## v2.21: Command Center (หน้า Home โหมด v3)
- งานที่รอคุณตรวจขึ้นบนสุด: ดูตัวร่างแล้วกด ✅ อนุมัติ, ↻ วาดใหม่ หรือ ⬆ อัพสเกล ได้ทันที
- การ์ดโปรเจกต์บอกขั้น 1–5 (เขียว = ผ่าน · เหลือง = รอคุณตรวจ · ฟ้า = กำลังทำ · แดง = ล้ม) รวมโปรเจกต์ AutoFlow จาก LINE ด้วย
- ถาดคิวงานแสดงงานล่าสุดและจำนวนที่กำลังทำ / รอคิว / ล้ม
- API อ่านอย่างเดียว: `GET /api/overview`

## v2.20: Workspaces + ด่านอัปสเกลแบบเลือกเอง
- Automate Flow: ▶ **Render Drafts** (ค่าเริ่มต้น · วาดตัวร่างแล้วหยุดรอตรวจ) หรือ ⏩ **Run End-to-End** (อนุมัติเอง → อัพสเกล → รวม MP4)
- ตรวจแล้วกด ⬆ ที่ช็อตที่ผ่าน หรือ ⬆ อัพสเกลที่อนุมัติ เพื่ออัพสเกลเฉพาะช็อตนั้น ช็อตอื่นยังรอตรวจ · ครบทุกช็อตแล้วรวม MP4 ให้เอง
- API: `POST /api/pipeline/<id>/run` รับ `{"end_to_end": true|false}` · `POST /api/pipeline/<id>/upscale` รับ `{"shots": ["S01", …]}`
- โหมด v3: ทุกหมวด (Video / Image / Upscale / 3D / Automate Flow) มีหัวหน้า + แถบผลงานของหมวดนั้น พร้อมชิป source / ความละเอียด · คลิกเพื่อเปิดในจอพรีวิว

## v2.19: RMB Studio v3 เฟส P1 · Shell ใหม่ (ทดลอง · เปิดด้วย `?ui=v3`)
- แถบบน: จุดไฟ GPU / VRAM / RAM / Drive / AutoFlow (ชี้ดูค่า · คลิก VRAM = เคลียร์ VRAM) · ปุ่ม TH/EN · `Ctrl K` (Mac: `⌘ K`) เปิด Command Palette ค้นหน้า โปรเจกต์ หรือคำสั่ง
- แถวที่ 2: เลือกโปรเจกต์ (Automate Flow / AutoFlow / Storyboard ในหน้า) + ขั้น 1–5 ของโปรเจกต์ คลิกขั้นเพื่อไปหน้าที่เกี่ยว
- เมนูซ้าย 6 หมวด: หน้าหลัก · สร้างงาน · เพิ่มคุณภาพ · โปรดักชัน · อัตโนมัติ · ระบบ (สีหมวดตั้งได้ที่ `categories` ใน `config/studios.yaml`) · มือถือใช้แถบล่าง
- ป้ายแจ้งเมื่อเชื่อมต่อ Colab ไม่ได้หรือ ComfyUI ไม่ตอบ

## v2.18: RMB Studio v3 เฟส P0 (ทดลอง)
- ⚙ ตั้งค่า > 🎨 หน้าตา: สลับ **Classic** (ค่าเริ่มต้น หน้าเดิม) กับ **v3** (โทเคนสีใหม่ ไอคอน 2 โทน) หรือเปิดลิงก์ด้วย `?ui=v3` / `?ui=classic`
- โหมด v3 มีลิงก์ตรงทุกหน้า เช่น `#/production/drama/timeline?p=<โปรเจกต์>`, `#/automate/flow`, `#/create/image` · คีย์ลัดเดิมใช้ได้ทั้งหมด
- ข้อมูลกลางของหน้าเว็บอยู่ที่ `RMB.v3.store` (อ่านจากการเชื่อมต่อ `/ws/live` เดิม ไม่เพิ่มภาระ Colab) · API หลังบ้านไม่เปลี่ยน

## v2.16: ลิงก์ Colab แยกขึ้นเอง
- เปิด Colab ของ rmb-music-colab แล้ว ลิงก์ 🎵 Music ในเมนูซ้ายจะ **ขึ้นเองภายใน 1 นาที** ไม่ต้องคัดลอกลิงก์ใส่ Secret
- Colab แยกเขียนไฟล์ `/RMB_AutoFlow/_System/studios/<id>.json` ลง Drive · Studio อ่านแล้วแสดงไฟ 🟢 เปิดอยู่ / 🟡 เงียบ / ⚪ ปิด
- Secret `RMB_MUSIC_STUDIO_URL` ยังใช้ได้และชนะเสมอ · ตั้งชื่อไฟล์อื่นด้วยฟิลด์ `beacon` ใน `config/studios.yaml`

## v2.15: Mini-Timeline
- แท็บ ⏱ Timeline มี **4 แทร็ก**: Video / Voice / BGM / Subtitle (Voice, BGM, Subtitle แสดงสิ่งที่ Prompt อ้างถึง อ่านอย่างเดียว)
- **ลากคลิป** เพื่อเรียงลำดับช็อต · คลิกคลิปเพื่อ **Trim In / Out** แล้ว 🎬 รวมเป็น 1 MP4 จะตัดตามช่วงที่เลือก (ไฟล์ต้นฉบับไม่ถูกแก้)
- `/api/story/concat` รับ `trims` แบบไม่บังคับ ไม่ส่ง = ผลเหมือนเดิม

## v2.14: Character Sheet
- แท็บ 👤 ตัวละคร → ปุ่ม **📋 Sheet**: ภาพโปรไฟล์ + **Front / Back / Side / Face** + Sheet (แผ่นรวม) ต่อตัวละคร
- ภาพมุมหาให้อัตโนมัติจากชื่อไฟล์ใน `refmods/` เช่น `from_image/alice_front.png`, `alice_back.png` (ให้ rmb-image-colab ส่งชื่อแบบนี้เข้า `refmods/from_image/`) · เลือกเอง / ⬆ อัปโหลด / ＋ ใส่ในช็อต ต่อมุม
- 🎨 เจน 4 มุม (ทางเลือก): เปิดหน้าสร้างงานด้วย preset `h3_image_turnaround` และภาพโปรไฟล์ใน `<Picture 1>`
- โปรไฟล์เก่าใช้ได้เหมือนเดิม (`views` เป็นฟิลด์ไม่บังคับ)

## v2.13: Shot Editor
- การ์ดช็อตในแท็บ 🎞 Storyboard & VDO มี **Preview วิดีโอด้านขวา** + ปุ่มเรนเดอร์ใหญ่ (▶ Render / 🔄 New Take) และแสดงภาพตัวละครที่ Prompt อ้างถึงใต้ช่อง Prompt
- **🎥 ท่ากล้อง**: หน้าต่าง Camera Templates ค้นหาได้ แบ่งหมวด ใช้คีย์ลัด Prompt ชุดเดิม คลิกแล้วใส่ใน Prompt ของช็อตนั้น
- ปุ่ม **☰ ตาราง (เดิม)** กลับเป็นการ์ดแบบหลายคอลัมน์ของ v2.12

## v2.12: แท็บย่อย Drama / Storyboard
- หน้าสตอรี่บอร์ดแบ่งเป็น **📜 บท > 👤 ตัวละคร > 🎬 ฉาก > 🎞 Storyboard & VDO > ⏱ Timeline** และ **☰ ทั้งหมด** (หน้าเดียวแบบเดิม) · แผงขวา (โมเดล, ปุ่มเรนเดอร์, คีย์ลัด) อยู่ทุกแท็บ
- 👤 ตัวละคร: โปรไฟล์ที่บันทึกไว้ (ใส่ในช็อต / ตั้งเป็นภาพหลัก) + ภาพจาก Image Studio ใน `refmods/from_image/`
- 🎬 ฉาก: ช็อตที่ต่อเฟรมกันรวมเป็น S01, S02 … · ⏱ Timeline: คลิกคลิปเพื่อดูในหน้าเดียวกัน
- ถอดกลับ: ลบบรรทัด `static/storytabs.js` ใน `studio/static/index.html`

## v2.11: ไอคอนเส้นบาง · ธีม Dark Neon
- ไอคอนในปุ่ม เมนู หัวการ์ด และป้ายเป็น SVG เส้นบางปลายมน (`static/icons.js`) แทน emoji · ปิดเฉพาะเครื่องได้ด้วย `localStorage.rmbIcons = "emoji"`
- ธีมมืดใหม่ (`static/theme-neon.css`): แสงนีออนชมพู → ม่วง → น้ำเงิน → แดง เฉพาะพื้นหลังและแถบบน กล่องงานทุกกล่องพื้นเข้มเรียบอ่านง่าย · ธีมสว่างเหมือนเดิม
- ถอดกลับ: ลบ 2 บรรทัดที่มีหมายเหตุ v2.11 ใน `studio/static/index.html`

## v2.10.1: ⇆ เทียบ Before / After
- ปุ่ม **⇆** บนการ์ดคลังผลงาน (งานที่มีผลอัพสเกล และไฟล์ `_UP-`), ปุ่ม **⇆ เทียบ** ในรายการไฟล์หน้า Upscale และ **⇆ Before/After** ใต้จอผลลัพธ์เมื่อไฟล์บนจอเป็นผลอัพสเกล
- ลากบนภาพหรือตัวเลื่อนเพื่อเลื่อนเส้นแบ่ง · ← → ทีละ 5% · Space เล่น/หยุดวิดีโอทั้งสองพร้อมกัน · แสดงขนาดจริงทั้งสองไฟล์
- `GET /api/compare?file=<ไฟล์อัพสเกล>` หาไฟล์ต้นฉบับจากประวัติงานก่อน แล้วจากชื่อไฟล์ (ตัด `_UP-...`) · อ่านอย่างเดียว

## v2.10: Unified Shell เฟส 1 · เมนูซ้ายจาก Registry · หน้า Home
- **เมนูซ้าย (จอ PC กว้าง ≥ 1181px)**: Home · Image Studio · Image Edit (เร็ว ๆ นี้) · Video Studio · Enhance / Upscale · Drama / Storyboard · Music Studio · 3D Scene · Gallery · Models / Flow Manager · ทุกเมนูเปิด **หน้าเดิม** (ไม่มีฟีเจอร์ไหนหาย): Image = โหมด Prompt → Image, Video = โหมด T2V/I2V/FL2V/V2V, Enhance = ✨ Upscale Video/Image, Drama = 🎞 สตอรี่บอร์ด, Flow Manager = 📊 Dashboard
- **เพิ่มสตูดิโอใหม่ไม่ต้องแก้ HTML/JS**: เพิ่ม 1 รายการใน [`config/studios.yaml`](config/studios.yaml) (หรือ `WORK_DIR/studios.local.yaml` เฉพาะเครื่อง: ซ่อนด้วย `hidden: true`, ทับทีละฟิลด์) · สตูดิโอที่อยู่ Colab แยก (เช่น rmb-music-colab) ใส่ลิงก์ผ่าน `url_env` เช่น `RMB_MUSIC_STUDIO_URL` / `RMB_IMAGE_STUDIO_URL` ใน Colab Secrets · ไฟล์พิมพ์ผิด → รายการนั้นถูกข้ามพร้อมคำเตือนบนหน้า Home (`GET /api/studios`)
- **แถบบน**: `RMB Studio v2.10.0` · 💾 `free_gb` ของ Drive (ส้มเมื่อต่ำกว่า `guard.drive_min_gb`) · 🧩 Models (ไปที่ตรวจโมเดลใน Dashboard) · ไฟ ComfyUI/Drive/Gemini/AutoFlow และปุ่ม AutoFlow เดิมครบ
- **กลับไปแบบเดิมได้**: ปุ่ม ☰ แท็บแบบเดิม ใต้เมนู หรือ ⚙ ตั้งค่า → 🧭 เมนูซ้าย · มือถือ/จอแคบใช้แท็บด้านบนเหมือนเดิม (มีแท็บ 🏠 เพิ่ม) · ⇤ ย่อเมนูเหลือไอคอน · `Alt+H` = Home

## v2.9.2: เพลงจาก `refmods/from_music/` · เมนู @ สด · ชื่อซ้ำไม่ชน
- **เพลงจาก rmb-music-colab** อยู่ที่ `RMB_Video_Source/refmods/from_music/` (มาตรฐานเดียวกับภาพ `refmods/from_image/`) Studio สแกนเห็นเอง และ `LoadAudio` อ่านได้ (อยู่ใน input ของ ComfyUI) · สัญญา path/ชื่อไฟล์ที่ music-colab ต้องทำตาม: [`docs/MUSIC_HANDOFF.md`](docs/MUSIC_HANDOFF.md)
- **ย้ายเพลงเดิมอัตโนมัติ (ไม่ลบต้นฉบับ)**: ตอนเปิด Studio คัดลอกไฟล์เสียง + `.json` จาก `RMB_Video_Source/audio/` → `refmods/from_music/` ครั้งเดียวต่อไฟล์ (จำใน `.migrated_from_audio.json`) ชื่อชนแต่เนื้อหาต่าง → เติม `_from_audio` ไม่เขียนทับ · ปิดด้วย `RMB_MUSIC_MIGRATE=0` · สั่งซ้ำ `POST /api/music/migrate`
- **พิมพ์ `@`**: ส่วน 🎵 เสียง / เพลง (เพลงจาก `from_music/` ขึ้นก่อน แสดง `title` จาก `.json`) เลือกแล้วใส่ช่องเสียงอ้างอิง + แทรก `<Audio N>` เป็นชิป 🎵 · แสดงเฉพาะโมเดลที่รับเสียงอ้างอิง
- **รายการไฟล์สด**: เปิดเมนู `@` หรือกลับมาที่แท็บ → ดึงรายการ `refmods/` ใหม่ (เว้น 8 วิ) ภาพที่เพิ่งส่งเข้า `from_image/` ขึ้นโดยไม่ต้องรีเฟรชหน้า
- **ชื่อซ้ำต่างโฟลเดอร์**: `from_image/alice.png` กับ `chars/alice.png` ได้ `@from_image_alice` / `@chars_alice` (ชื่อไม่ซ้ำยังเป็น `@alice` เหมือนเดิม) · `@alice` ที่กำกวมขึ้นชิป ⚠ ให้เลือกจากเมนู

## v2.9: Draft / Final Mode · @ Autocomplete · Take บน Drive
- **แถบโหมดด้านบน Storyboard**: ⚙ ตามค่าที่ตั้ง (ค่าเริ่มต้น) / ⚡ Draft Mode (864×480 + Turbo + ไม่อัพสเกล + ล้าง VRAM หลังทุกช็อต) / 💎 Final Upscale (อัพสเกลเฉพาะช็อตที่ ✅ Approve ด้วย ✨ Upscale Approved)
- **พิมพ์ `@` ในช่อง Prompt** เพื่อเลือกภาพจาก `refmods/` (มีรูปย่อ) แทรกเป็นชิปกลางประโยคได้หลายตัว ภาพถูกใส่ในช่อง Picture ให้เอง และแปลงเป็น `<Picture N>` ตอนส่งเข้า ComfyUI
- **Take ของ Storyboard** บันทึกลง `WORK_DIR/story_takes/{ชื่องาน}.json` บน Drive ด้วยฟิลด์เดียวกับ `takes[]` ของ AutoFlow
- **ไฟ Gemini** เปลี่ยนตามผลการเรียกจริง: เขียว = ใช้ได้, ส้ม = โควตาเต็ม/timeout, แดง = คีย์ผิด, เทา = ไม่มีคีย์

## v2.8: Pro Storyboard · Upscale Image · ลบไฟล์ 2 สเตป · Gemini สำรองรุ่น

- **Gemini**: อ่าน `GEMINI_API_KEY` + `GEMINI_MODEL` (หรือ `RMB_GEMINI_MODEL`) ถ้ารุ่นที่ตั้งใช้ไม่ได้ (404 / ไม่รองรับ) ลองรุ่นสำรองอัตโนมัติ `gemini-3.8-flash` → `gemini-3.6-flash` → `gemini-2.5-flash` → `gemini-3.5-flash-lite` (ตั้งเองได้ที่ `gemini.fallback_models` ใน registry) timeout 60 วิ ไม่ค้าง
  - ✨ แปลงไทย → Prompt: ไม่มีคีย์หรือ Gemini ล้ม → แปลด้วย `deep-translator` อัตโนมัติ (สำรองอีกชั้นด้วย Google Translate โดยตรง) และแจ้งสาเหตุบนหน้าจอเสมอ
  - ไฟ Gemini: เทา = ไม่มีคีย์ (ไม่ใช่ error), ส้ม = กำลังตรวจ, เขียว = ใช้ได้ (บอกรุ่นที่ใช้จริง), แดง = คีย์ผิด / ไม่มีสิทธิ์ / ไม่มีรุ่นที่ใช้ได้
- **คีย์ลัด Prompt**: 2 บรรทัด + `▾ ทั้งหมด / ▴ ย่อเก็บ`, เรียงตาม usageCount / lastUsed, `＋ พรีเซต` (มีตั้งแต่ v2.5) เพิ่ม Camera Shake / Handheld Shake
- **จุดสีหัวการ์ด**: เขียว = ใช้งานอยู่ (กะพริบช้าระหว่างเรนเดอร์), ม่วง = พร้อมแต่ยังไม่ได้ใส่, ส้ม = ไฟล์ไม่ครบ/ตั้งค่าขาด (ชี้เมาส์ดูเหตุผล)
- **ลบไฟล์ 2 สเตป**: ปุ่ม 🗑 บนไฟล์ในหน้าต่าง 📁 โฟลเดอร์ (`outputs/`) และ ✕ บนภาพใน `refmods/` → กล่องยืนยันแสดงชื่อไฟล์ + คำเตือน → `🔥 ยืนยันลบถาวร` (`POST /api/history/delete`, `POST /api/delete_refmod` จำกัด path ให้อยู่ในโฟลเดอร์นั้น) การ์ดประวัติยังมี 2 ตัวเลือกเดิม (ซ่อนจากหน้าเว็บ / ลบถาวร)
- **Upscale Image**: แท็บ ✨ เครื่องมือเสริม → `🖼 Upscale Image` หรือปุ่ม ✨ บนการ์ดภาพ ใช้ `workflows/upscale_image.json` (4x-UltraSharp ×4 / SeedVR2 ×2) บันทึก `{ชื่อภาพ}_UP-…png` ใน `outputs/`
- **Pro Storyboard**: สถานะช็อต Empty / Draft / Approved, Take หลายรอบ (‹ › สลับ), ✅ Approve, 🔄 New Take, 🪄 AI Fix Shot (Gemini แก้ Prompt ตามคำสั่งไทย/อังกฤษ แล้วเรนเดอร์ Take ใหม่), ⚡ Render Missing, ✨ Upscale Approved, Timeline แบ่งฉาก S01/S02 พร้อมสลับ 🔗 ต่อเฟรม / ✂ ตัดคัตใหม่, ▶ Play All, 🎬 รวมเป็น 1 MP4 (`POST /api/story/concat` → `outputs/story/`)
- **RAM / VRAM** สดข้างยอด CU + 🧹 เคลียร์ VRAM (เรียก `/free` ของ ComfyUI)

## หน้าเว็บ v2.7: แท็บงาน · 6 โหมดเริ่มต้น · Pipeline · AutoFlow

ธีม Dark Neon Punk เดิม ฟีเจอร์เดิมครบ จัดใหม่เป็นแท็บตามลำดับงาน

| แท็บ (คีย์ลัด) | มีอะไร |
|---|---|
| 🎬 สร้างงาน (Alt+Q) | เลือก 6 โหมดเริ่มต้นด้านบน (Alt+1–6) แล้วทำงานในหน้าเดียว |
| 🎞 สตอรี่บอร์ด (Alt+W) | แตกสคริปต์เป็นช็อต, ภาพล็อกลุค (Lock reference), แก้แต่ละช็อต, สรุปโปรเจกต์ + 🚀 เรนเดอร์ทั้งโปรเจกต์ |
| ✨ เครื่องมือเสริม (Alt+E) | ✨ อัพสเกลไฟล์วิดีโอ · 🧊 C++ 3D Scene |
| 📁 คลังผลงาน (Alt+R) | การ์ดงาน/ไฟล์ พร้อมกรองชนิด ค้นหา เล่นตอนชี้ และปุ่ม เปิด / อัพสเกล / ใช้เป็น V2V / ทำสตอรี่บอร์ด / ใช้ค่าซ้ำ / ดาวน์โหลด / ลบ |
| Dashboard (Alt+D) · 📜 Live Log | เหมือนเดิม |

**6 โหมดเริ่มต้น**
1. **ภาพนิ่ง (P2I)** สร้างภาพหลัก/ภาพตัวละครจาก Prompt (Preset โหมด Image)
2. **T2V** ข้อความเป็นวิดีโอ (FL2VA โดยไม่ใช้เฟรมแรก/สุดท้าย)
3. **I2V** ภาพอ้างอิงเป็นวิดีโอ (Ref2VA)
4. **I2S** ภาพเป็นสตอรี่บอร์ด: ภาพแรกเป็น Picture 1 + ภาพล็อกลุค แล้ว Gemini แตกสคริปต์เป็นช็อตที่คุมตัวละคร/สไตล์เดียวกัน (ปุ่ม 🎞 ทำสตอรี่บอร์ดจากภาพนี้ ใต้ผลลัพธ์ภาพก็ได้)
5. **วิดีโอ → (V2I / V2V)**
   - V2I: ดึงคีย์เฟรม 4–12 ภาพจากวิดีโอต้นแบบ (คลิก = ใส่เป็นภาพอ้างอิง, ดับเบิลคลิก = เฟรมแรก) และ ✨ ให้ Gemini อ่านสไตล์/การเคลื่อนไหวเป็น Prompt
   - V2V (โคลนวิดีโอ): **Wan 2.1 VACE** ใช้วิดีโอต้นแบบเป็น control (Canny edge หรือภาพดิบ) + ความแรง 0–2 + ภาพอ้างอิงลุค (ไม่บังคับ) Studio แปลงคลิปเป็น 16 fps ตัด/ครอปตามขนาดงานให้อัตโนมัติ (ไฟล์อยู่ใน `refmods/_v2v/` ซ่อนจากรายการ) ความยาวสูงสุด 10 วิ (14B: 8 วิ) ต้องติ๊กโมเดล `wan21_vace_1_3b` ในขั้นที่ 3 (7 GB)
6. **FL2V** เฟรมแรก → เฟรมสุดท้าย (กรอง Preset ที่รับ last frame)

**แถบ Pipeline (ทุกแท็บ):** เตรียมระบบ ➔ สร้างภาพ/ช็อต ➔ เรนเดอร์วิดีโอ ➔ อัปสเกล ➔ บันทึก Drive แสดงขั้นปัจจุบัน %, ETA และข้ามขั้นที่งานนั้นไม่มี (เช่นไม่ได้เลือกอัพสเกล) ปุ่ม ↗ พาไปหน้าของงาน

**ไฟสถานะย่อข้าง CU:** ComfyUI · Drive · Gemini · AutoFlow (ชี้เมาส์ดูรายละเอียด)

### 🔁 ไฟ AutoFlow (Studio ↔ Apps Script State Broker ↔ n8n ↔ LINE OA / MIZO Flow)

| ไฟ | ความหมาย |
|---|---|
| ⚪ เทา | ยังไม่ได้ตั้ง `RMB_BROKER_URL` และ `RMB_WEBHOOK_URL` (ไม่ยิงอะไร ไม่มี error ค้าง) |
| 🟢 เขียว | Broker ตอบ ping สำเร็จ หรือมีแค่ Webhook และการส่งล่าสุดไม่ล้มเหลว หรือ `RMB_AUTOFLOW=1` |
| 🟠 ส้ม | กำลังตรวจครั้งแรก, Apps Script ขอให้ล็อกอิน (ตั้ง Deploy → Who has access = Anyone), หรือ Broker ผ่านแต่ Webhook ล่าสุดล้มเหลว |
| 🔴 แดง | Broker ตอบ HTTP ≥ 400 / `{"ok": false}` / `{"error": ...}`, ต่อไม่ได้, timeout 8 วิ หรือส่ง Webhook ล่าสุดล้มเหลว |

- Studio ตรวจ Broker ตอนเปิดและทุก 5 นาที (หรือทันทีเมื่อค่าเปลี่ยน) ด้วย `POST RMB_BROKER_URL` body `{"token":RMB_BROKER_TOKEN,"action":"health","args":{},"key":null,"ts":…,"sig":…}` รูปแบบและลายเซ็นเดียวกับ AutoFlow worker (`sig` = HMAC-SHA256(`RMB_BROKER_SECRET`, `ts.action.key`) ตามที่ `state_broker.gs` ตรวจ) ไม่ใส่ token ใน URL หรือ header (Apps Script `doPost(e)` อ่าน token จาก body) ไฟเขียวแสดงเวอร์ชัน Broker ที่ตอบกลับ ต้องตั้ง `RMB_BROKER_TOKEN` ด้วย ถ้าตั้งแค่ URL ไฟจะเป็นสีส้ม
- มีแค่ Webhook: ไม่ยิงเช็กเอง (กัน workflow ของ n8n ทำงานโดยไม่ตั้งใจ) ใช้ผลการส่งแจ้งเตือนครั้งล่าสุดแทน คลิกที่ไฟเพื่อส่งข้อความทดสอบ 1 ครั้ง
- คลิกที่ไฟ = ตรวจใหม่ทันที (`POST /api/autoflow/check`) · สถานะอยู่ใน `GET /api/system-status` → `autoflow` และการ์ด Service Health ใน Dashboard
- ข้อความสถานะแสดงเฉพาะโดเมน ไม่แสดง path, token หรือ secret

API ใหม่: `POST /api/v2i/keyframes {video|file, n}`, `POST /api/ai/video-style {images, mode}`, `POST /api/outputs/to-ref {file}`, `POST /api/ai/split` รับ `lock_image`, `POST /api/render` รับ `control {video, type, strength, reference}` (Preset โหมด v2v), งานมี `phase` / `phase_done` / `phase_skip` / `eta_s`

## หน้าเว็บ (Workstation UI v2)

ธีมเริ่มต้น Dark + Glassmorphism + ไฟสถานะเรืองแสง สลับ Light/Dark ได้ที่ปุ่ม 🌙 มุมขวาบน (จำค่าไว้ในเบราว์เซอร์)

**Header HUD (บรรทัดเดียว)**: โลโก้ · แท็บ `Studio` / `Dashboard` (คีย์ลัด Alt+D, จุดฟ้ากะพริบบนแท็บ Dashboard เมื่อมีงานเรนเดอร์/รอคิว) · แท็บโหมด `Ref2VA` / `FL2VA / T2V` / `Image` · จุดสถานะกะพริบ Drive / ComfyUI / Gemini / GPU (ชี้เมาส์ดูรายละเอียด เช่น path `/content/drive/MyDrive`, latency, รุ่น GPU) · ตัวเลขวิ่งแบบ monospace อัปเดตทุก 150 ms (ว่าง: `0.0 KB/s` สีจาง, รับส่งข้อมูล: `⇅ 24.6 MB/s` ลูกศรกะพริบ, เรนเดอร์: `⚡ 1.85 it/s · 00:14.2`) · ป้าย `⚡ 387.08 CU ~1.8/hr` (ยอดคงเหลือ + เรตของเครื่องนี้) คลิกเพื่อตั้งยอดหรือ `＋200 CU` · ⟳ Sync · 📂 โหลดค่าจากไฟล์ .json · 🌙 ธีม · ⚙ ตั้งค่า

**คอลัมน์ซ้าย**
- ⭐ Preset ค่าที่ชอบ: ตั้งชื่อแล้วเซฟ / เลือกเพื่อโหลด / ลบ (เก็บใน `WORK_DIR/studio_favorites.json` บน Drive)
- โมเดลหลัก: Preset ตาม registry, ความแม่นยำ (auto / fp8), เปิด-ปิดพรีวิวสด, Turbo LoRA
- รายการ LoRA พร้อมแถบความแรง · RefMod ตัวละคร (พับได้ คลิกหรือลากภาพลงช่อง)
- ไฟล์อ้างอิง: ภาพ (คู่ละ 2 ช่อง สูงสุด 9 ช่อง แท็ก `<Picture N>`), วิดีโอ (`<Video N>` แปลงเป็น 24 fps ไม่เกิน 15 วิ อัตโนมัติ), เสียง .wav/.mp3 (`<Audio N>`) ลากไฟล์มาวางหรือคลิกได้ คลิกแท็กเพื่อแทรกลงพรอมต์ตรงตำแหน่งเคอร์เซอร์

**คอลัมน์กลาง**
- Output Stage: พรีวิวสดระหว่างเรนเดอร์ (ภาพจาก WebSocket ของ ComfyUI) แล้วสลับเป็นเครื่องเล่นวิดีโอ/ภาพเมื่อเสร็จ, ปุ่มโฟลเดอร์ (คลัง outputs + ประวัติงาน: ส่งซ้ำ seed เดิม/ใหม่, ต่อจากช่วงที่เลือก), Drive, ดาวน์โหลด, เต็มจอ
- แถบเรนเดอร์: สถานะ %, 🚀 เรนเดอร์ / ■ หยุด, เวลาที่ใช้, ETA, วินาที/สเต็ป
- Prompt: 🎬 Storyboard หลายช็อต, `+ คั่นจังหวะ ||`, ✨ แปลงไทย → Prompt (Gemini, คงแท็กและ `||` ไว้), ↶ ย้อนกลับ, ล้าง

**คอลัมน์ขวา**
- แนวภาพ 9:16 / 16:9 / 21:9, เรนเดอร์ 1 ขั้นตอน หรือ 2 ขั้นตอน + อัพสเกล (SeedVR2 / 4x-UltraSharp / RelayVSR ×2 / FlashVSR 1.1 / SeedVR2 → FlashVSR 2 ต่อ), ขนาดแนะนำ 3 ระดับ หรือพิมพ์ WxH เอง (ปัดเป็นทวีคูณ 32)
- ความยาว 3–60 วิ พร้อมจำนวนเฟรมตามกฎของโมเดล (H3: 15 วิ = 362 เฟรม) · H3 แนะนำ 5–8 วิ (สูงสุด 10 วิ ตามกริด 17k+5): เลือกนอกช่วงได้ตามเดิมแต่ปุ่ม/ตัวเลือกจะมีป้าย ⚠️ และบรรทัดเฟรมบอกคำเตือน (ตั้งช่วงได้ที่ `video.recommended_seconds` / `max_recommended_seconds`) · **Long take** 20/30/45/60 วิ: แบ่งตาม `||` เป็นจังหวะ แล้วแบ่งย่อยช่วงละไม่เกิน 15 วิ ต่อด้วยเฟรมสุดท้ายของช่วงก่อนและรวมเป็น `_FULL.mp4`
- เสียง (AI สร้าง / ใช้ไฟล์เสียงอ้างอิง / ปิด), ตัวเร่ง Attention (INT8 ถ้า GPU รองรับ ไม่งั้นใช้ PyTorch ปกติ), ขนาดภาพเรฟ, Steps, Shift (H3 = วิดีโอ/เสียง เช่น `12/3`), Seed (-1 = สุ่ม, 🎲, 🔒 ล็อก)
- ขั้นสูง: Sampler / Scheduler (ดึงรายชื่อจาก ComfyUI จริง), CRF ของ mp4, ชื่องาน, ต่อไฟล์, ปุ่มล้าง VRAM/RAM
- Live Log: Log งาน / Log ComfyUI, คัดลอก, 🩺 AI Diagnose, ล้าง

**ช่วยทำงานต่อเนื่อง (v2.1)**
- 📸 **ใช้เฟรมสุดท้ายต่อช็อตถัดไป** ใต้จอ Output: ffmpeg ดึงเฟรมสุดท้ายไปไว้ที่ `refmods/lastframes/` (เก็บ 40 ไฟล์ล่าสุด) แล้วใส่ใน `<Picture 1>` (Ref2VA) หรือช่องภาพตั้งต้น (FL2VA)
- แถบประวัติ 5 งานล่าสุด: คลิกเพื่อดู, **♻ ดึงค่าเดิม** โหลด Prompt / Seed (ล็อกไว้) / Aspect / ภาพอ้างอิง / LoRA / พารามิเตอร์กลับมา
- **Smart VRAM & Time Guard** เหนือปุ่มเรนเดอร์: ป้ายเขียว/เหลือง/แดงจาก โมเดล × ความละเอียด × จำนวนเฟรม × อัพสเกล + เตือนดิสก์ Colab/Drive ใกล้เต็ม และเวลาโดยประมาณ (ใช้สถิติจริงของ preset นั้นเมื่อมี) ปรับเกณฑ์ได้ที่ `guard:` ใน registry
- **โปรไฟล์ตัวละคร** (ชื่อ + ภาพ + คำบรรยายสั้น, ✨ ให้ Gemini บรรยายจากภาพได้) เก็บใน `WORK_DIR/studio_characters.json` คลิกแล้วใส่ภาพในช่องว่างและแทรก `<Picture N> (คำบรรยาย)` ในพรอมต์
- **Quick Chips** มุมกล้อง/แสง/เสียง เหนือกล่อง Prompt (แก้รายการได้ที่ `prompt_chips:` ใน registry)
- Storyboard: การ์ดรายช็อตมี ✨ แปลเฉพาะช็อต, ▶ เรนเดอร์เฉพาะช็อต, สถานะ รอคิว / กำลังทำ / รออัพสเกล / เสร็จแล้ว และปุ่ม **▶ เรนเดอร์ทั้งคิว**
- เบื้องหลัง: เจนทุกช็อตก่อนแล้วค่อยอัพสเกล (ล้าง VRAM ครั้งเดียวระหว่างสองช่วง ไม่สลับโมเดลไปมา), ถ้าอัพสเกลช็อตไหนพังจะใช้ไฟล์ต้นฉบับแทน, ตรวจเจองานหายจากคิวเมื่อ ComfyUI ตาย/รีสตาร์ท (ไม่ค้างตลอดไป), เจอ OOM จะล้างหน่วยความจำและบอกวิธีลดภาระ

**Footer Telemetry**: CPU %, RAM, VRAM (ใช้/ทั้งหมด), GPU %, อุณหภูมิ, เวอร์ชัน UI + git commit, uptime

**📊 Dashboard** (ข้อมูลจริงทั้งหมด ไม่มีค่าจำลอง)
1. Infographic บัญชี CU กลาง: ตัวเลขคงเหลือ, runway L4/T4, แผนภาพการไหลของโควตา, สุขภาพ 4 บริการ + มิเตอร์ VRAM/RAM/Disk, Session Burn, โดนัท CU แยกโปรเจกต์ และกราฟแท่ง CU 7 วัน (รายละเอียดในหัวข้อ "บัญชี Compute Units กลาง")
2. กราฟโดนัทพื้นที่ Drive แยกโฟลเดอร์ (diffusion_models, text_encoders, checkpoints, models อื่น ๆ, outputs, refmods) และกราฟแท่ง จำนวนงาน + เวลาเรนเดอร์เฉลี่ยต่อกลุ่มโมเดล สะสมข้ามเซสชันใน `WORK_DIR/studio_stats.json`
3. ผลงานล่าสุด 6 ชิ้น พร้อมป้ายโหมด ความยาวคลิป เวลาเรนเดอร์จริง ปุ่มเล่นและดาวน์โหลด
4. Active Render & Queue, Models & RefMods และ ComfyUI Log (พับได้)

คีย์ลัด: `Ctrl+Enter` เรนเดอร์ · `Ctrl+S` เซฟ Preset · `Alt+1/2/3` สลับโหมด · `Esc` ปิดหน้าต่าง

ความลื่นไหล: ข้อมูลสดมาทาง WebSocket ทุก 1 วินาที (สำรองเป็น polling), รวมการวาดใน `requestAnimationFrame`, แก้ DOM เฉพาะค่าที่เปลี่ยน, ไม่วาดการ์ด Dashboard ที่ซ่อนอยู่, หยุดดึงพรีวิวเมื่อแท็บถูกซ่อน, ภาพ lazy-load, บันทึกร่างอัตโนมัติใน localStorage

หน้า ComfyUI เต็มเปิดได้ที่ `<ลิงก์ Studio>/comfy/` (ลิงก์ tunnel เดียว)

## บัญชี Compute Units กลาง (ใช้ร่วมกับ Ace Music Flash)

ไฟล์ `/content/drive/MyDrive/ComfyUI/colab_cu_ledger.json` สร้างให้อัตโนมัติครั้งแรก ยอดเริ่มต้น **387.08 CU** (เปลี่ยนที่อยู่ได้ด้วย env `RMB_CU_LEDGER`)

- ตรวจ GPU จาก `nvidia-smi` แล้วหักยอดทุก 1 นาที: T4 = 1.2, L4 = 1.8, A100 = 6.0 CU/ชม. (แก้เรตได้ในคีย์ `rates` ของไฟล์)
- นับเป็นรายเซสชันตาม `boot_id` ของเครื่อง: รีสตาร์ท Studio ไม่หักซ้ำ และถ้า 2 โปรเจกต์รันบนเครื่องเดียวกันจะหักครั้งเดียว เริ่มนับตั้งแต่เปิดเครื่อง (ย้อนหลังไม่เกิน 6 ชม.)
- เขียนแบบ atomic (ไฟล์ชั่วคราว + fsync + `os.replace`) และมีไฟล์ล็อก `.lock` กันสองโปรเจกต์เขียนชนกัน
- แยกยอดสะสมตามโปรเจกต์ `ComfyUI` และ `Ace Music Flash` และยอดรายวัน (ตัดวันตามเวลา `Asia/Bangkok`, เปลี่ยนได้ด้วย `RMB_TZ`)
- ถ้ายังไม่ได้ mount Drive จะไม่สร้างไฟล์ และ Studio ทำงานต่อได้ตามปกติ
- API: `GET /api/cu` (สรุปทั้งหมด) · `POST /api/cu` `{"action":"set","balance":387.08}` หรือ `{"action":"add","amount":200}`

ให้ rmb-music-colab ส่งยอดเข้าไฟล์เดียวกัน: คัดลอก `studio/cu_ledger.py` (ไฟล์เดียว ไม่มี dependency เพิ่ม) ไปไว้ในโปรเจกต์นั้นแล้วเรียก

```python
from cu_ledger import CULedger
cu = CULedger(project="Ace Music Flash")   # path เดียวกันโดยอัตโนมัติ
cu.start()                                 # เธรดหักยอดทุกนาที
print(cu.summary()["balance"])
```

**Dashboard (Full-Page Infographic)**: ตัวเลข CU คงเหลือขนาดใหญ่ + แถบ runway ว่าใช้ L4 / T4 ได้อีกกี่วัน · แผนภาพการไหลของโควตาจาก ComfyUI (Video) และ Ace Music Flash (Music) เข้า CU Pool · ตารางสุขภาพ 4 บริการ + มิเตอร์ VRAM / RAM / Disk · Session Burn · โดนัท CU สะสมแยกโปรเจกต์ · กราฟแท่ง CU รายวัน 7 วัน · ตามด้วยพื้นที่ Drive, สถิติงานเรนเดอร์ และผลงานล่าสุดเหมือนเดิม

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
│   └── upscale_video.json        ← Post-Upscale: SeedVR2, 4x-UltraSharp, RelayVSR ×2, FlashVSR 1.1
├── studio/
│   ├── server.py                 ← aiohttp (port 7860): API, /ws/live, proxy /comfy/
│   ├── comfy_client.py           ← ต่อ ComfyUI API + WebSocket ตัวเดียว คำนวณ s/it และ ETA
│   ├── monitor.py                ← GPU (NVML), RAM/ดิสก์ (psutil), Drive (heartbeat + statvfs + ขนาดโฟลเดอร์)
│   ├── cu_ledger.py              ← บัญชี Compute Units กลางบน Drive (ใช้ร่วมกับ Ace Music Flash)
│   ├── jobs.py                   ← คิว Multi-Shot, เชื่อมเฟรม, Upscale, _FULL.mp4, ประวัติงาน
│   ├── workflow_builder.py       ← แปลงค่าจากหน้าเว็บเป็น ComfyUI prompt
│   ├── gemini.py                 ← Gemini (แปล/แตกช็อต/Vision/Diagnose)
│   ├── elevenlabs.py             ← ElevenLabs TTS (สถานะโควตา, รายชื่อเสียง, สร้างเสียง)
│   ├── naming.py                 ← ตั้งชื่อไฟล์ผลลัพธ์ตามขนาดจริง (ffprobe) และเครื่องมืออัพสเกล
│   ├── cpp3d.py                  ← 🧊 คลังสไตล์ C++ 3D, ตรวจโค้ด/ไบนารี, คอมไพล์ + เรนเดอร์ใน sandbox
│   ├── cpp3d_job.py              ← งาน C++ 3D ในคิว CPU (Gemini ดัดแปลงโค้ด → เรนเดอร์ → .mp4 + .json + .zip)
│   ├── userdata.py               ← การ์ดที่ซ่อน, ลบไฟล์ใน outputs/ อย่างปลอดภัย, สถิติคีย์ลัด Prompt, log ของ Backend
│   ├── notify.py                 ← Webhook
│   └── static/                   ← index.html, style.css, app.js, dashboard.js, eleven.js, upscale.js, livelog.js, manage.js, cpp3d.js (ไม่มี dependency)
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

## AutoFlow Background Worker (RMB AutoFlow เฟส 4)

ปุ่ม **AutoFlow** บนแถบบนของ Studio เปิด/ปิด worker ที่รับงานจาก State Broker ([docs/autoflow](docs/autoflow/README.md)) อยู่ใน process เดียวกับ Studio
ค่าเริ่มต้นปิด เปิดตั้งแต่เริ่มได้ด้วย `AUTOFLOW = True` ในขั้นที่ 5 (ต้องมี Secrets `RMB_BROKER_*` และ Drive มี `MyDrive/RMB_AutoFlow/`)

- **รับงาน 2 แบบ**: `render_drafts` ตัวร่าง 6 วินาที 864x480 / 480x864 ด้วย MiniMax H3 Ref2VA ยาว `render_frames` (กริด 17k+5 ที่ 24fps) และ `upscale` (Upscale Only หลังผ่าน Gate 3)
- **คุยกับ Broker ทาง HTTPS เท่านั้น** (`claim`, `heartbeat`, `transition`, `job_done`) ลงชื่อ `RMB_BROKER_SECRET` และส่ง idempotency key ทุกคำขอ Broker ล่มเมื่อไรจะเขียนไฟล์เหตุการณ์ชื่อไม่ซ้ำลง `/RMB_AutoFlow/_System/events/` แทน ส่วน `drive.mount` ใช้เฉพาะไฟล์สื่อ (เขียน `.part` แล้วเปลี่ยนชื่อ)
- **Prompt** = `look_bible.style_lock_en` + คำบรรยายฉาก (หรือ `prompt_override`) + `Camera: {camera_movement}.`
  - `VOCAL` / `DIALOGUE`: ต่อ Vocal Stem เป็น `<Audio 1>` และใส่เนื้อร้อง/บทพูดในเครื่องหมายคำพูด โหมดเสียง `fully_copy` (ค่าเริ่มต้น ยึดแทร็กเสียงด้วย `MiniMaxH3AddGuide` ที่เฟรม 0) หรือ `reference`
  - `B-ROLL`: ไม่ส่งเสียงอ้างอิง
- **Frame Bridging**: เฉพาะช็อต `continuous` (ติดกันไม่เกิน 4 ช็อต, `cut` / `match_cut` ไม่เชื่อม) เลือกเฟรมคมที่สุด (Laplacian variance) จาก 5 เฟรมท้ายของช็อตก่อน ต่อเข้า `MiniMaxH3AddGuide` และเข้า `ref_images` ด้วยถ้า prompt อ้างถึงช็อตก่อน
- **ตัวร่าง: ล้าง VRAM ทุกช็อต** (`/free`) ทั้งสำเร็จและล้ม ไม่ล้างไม่ส่งผลให้ Broker, heartbeat ต่ออายุ lease ทุก 60 วินาที, ข้ามช็อตที่ `content_hash` ตรงกับผลเดิม, ส่ง `load_s` (model load), `render_s` และอัตรา CU ให้ Broker บันทึกลง `manifest.json`
- **Final Upscale: Batch Upscale** (worker 1.1.0) โหลดโมเดลรอบละครั้งต่อชุด (ค่าเริ่มต้นชุดละ 8 ช็อต `RMB_AUTOFLOW_UPSCALE_BATCH`): SeedVR2 ทุกช็อตที่ต้องใช้ → `/free` → FlashVSR 1.1 ทุกช็อต → `/free` ไม่ล้าง VRAM ระหว่างช็อตในรอบเดียวกัน · Smart เลือกตามป้ายช็อต และช็อตที่ storyboard ติด `"upscale_hero": true` ได้ SeedVR2 → FlashVSR 2K เฉพาะช็อตนั้น · รอบที่ 2 ล้ม → ใช้ไฟล์จากรอบก่อนหน้า (เช่น SeedVR2 1080p) ส่ง `done` พร้อมเหตุผล `fallback` ใน history · ล้มตั้งแต่รอบแรก → คืน `pending_upscale` · ช็อตหนึ่ง OOM ล้าง VRAM แล้วทำช็อตถัดไปต่อ ไม่ทำให้ทั้งคิวล้ม · ไฟล์ชั่วคราวใน `outputs/autoflow/` ถูกลบทุกกรณี · heartbeat ส่ง `shot_ids` ต่ออายุ lease ทุกช็อตที่ถืออยู่ (Broker v1.3.1 ขึ้นไป ถ้า Broker เก่าจะหมุนต่ออายุทีละช็อต)
- **งาน Manual ได้ GPU ก่อนเสมอ**: worker รอระหว่างช็อตเมื่อมีงานในคิว Manual (ใช้ GPU lock ร่วมกัน) ระหว่าง Batch Upscale ถ้างาน Manual เข้ามา จะล้าง VRAM ก่อนปล่อย GPU ให้ Manual เริ่มบน VRAM ว่างเหมือนเดิม
- **Auto-Unassign**: คิวว่างเกิน 10 นาที (`RMB_AUTOFLOW_IDLE_MIN`) และทุกโปรเจกต์รอคนอนุมัติที่ Gate → แจ้ง Broker → notebook flush Drive แล้วเรียก `google.colab.runtime.unassign()` (ปิดได้ใน `AUTOFLOW_AUTO_UNASSIGN`)

## Post-Upscale และอัพสเกล 2 ต่อ (SeedVR2 → FlashVSR 1.1 → 2K)

| ตัวเลือก | ทำอะไร | ไฟล์/โหนด |
|---|---|---|
| SeedVR2 (×2) | เติมผิว/เส้นผมสมจริง ช้า | `upscale_seedvr2` (โหนดในตัว) |
| 4x-UltraSharp (×2) | เร็วมาก | `upscale_ultrasharp` |
| RelayVSR ×2 | LightX2V เทรนมาต่อจาก H3 เร็ว | `upscale_relayvsr_x2` (โหนดในตัว `RelayVSRConditioning` + `VSRDecode`) |
| FlashVSR 1.1 (×2) | คมชัดเร็ว | `upscale_flashvsr11` + custom node [1038lab/ComfyUI-FlashVSR](https://github.com/1038lab/ComfyUI-FlashVSR) |
| SeedVR2 → FlashVSR 1.1 | 864×480 → SeedVR2 ×2 (1728×960) → FlashVSR ×1.5 → **2592×1440 (2K)** | ติ๊กทั้ง `upscale_seedvr2` และ `upscale_flashvsr11` |
| Smart | เลือกตามชนิดช็อต: VOCAL/DIALOGUE → SeedVR2, B-ROLL → FlashVSR 1.1, ช็อตเด่น (`upscale_hero`) → SeedVR2 → FlashVSR 2K (AutoFlow) · Manual ใช้ค่า `default` | ตั้งใน `upscalers.smart` |

- **ตั้งค่าใน `config/models_registry.yaml` (ใช้ทั้ง Manual และ AutoFlow)**: SeedVR2 `temporal_overlap: 3` (2–4), `frames_per_chunk: auto` หรือเลข 4n+1, `color_correction_method: lab` · FlashVSR 1.1 ใช้โหนด `AILab_FlashVSR_Advanced` เปิด `sageattention` + tiling (384/32) + `vae_tiling` สำหรับ L4 ถ้า ComfyUI ไม่มีโหนดนี้ใช้ `AILab_FlashVSR` เดิมแทนอัตโนมัติ
- AutoFlow บันทึกไฟล์กลางที่ CRF 12 และตั้งชื่อด้วยขนาดจริงจาก ffprobe เช่น `S04_a2_864x480_UP-1080p_FlashVSR1.1.mp4`

- อัพสเกลทำหลังเจนครบทุกช็อต ทีละรอบ และ **ล้าง VRAM ก่อนทุกรอบ**: H3 → free → SeedVR2 ทุกช็อต → free → FlashVSR ทุกช็อต (FlashVSR ตั้ง `unload_model` ไว้ด้วย)
- รอบกลางของสูตร 2 ต่อบันทึกเป็นไฟล์กลาง CRF 12 (ไม่เสียรายละเอียดตอนเข้ารหัสซ้ำในรอบ FlashVSR) รอบสุดท้ายใช้ค่าบันทึกเดิม
- ช็อตไหนอัพสเกลรอบใดไม่ผ่าน ใช้ไฟล์จากรอบก่อนหน้าแทน และล้าง VRAM ก่อนช็อตถัดไป (OOM ไม่ลามทั้งรอบ) ไม่ทำให้งานล้ม ถ้าผลอัพสเกลไม่ครบทุกช็อต ไฟล์ `_FULL` จะต่อจากต้นฉบับ (ขนาดภาพเท่ากัน)
- ถ้า ComfyUI ยังไม่มีโหนด `AILab_FlashVSR` Studio จะข้ามรอบนั้นและบอกวิธีแก้ใน log
- ไฟล์ FlashVSR อยู่ที่ `RMB_Video_Source/models/FlashVSR/` ขั้นที่ 4 ลิงก์/คัดลอกเข้า `ComfyUI/models/FlashVSR/` ให้ (โหนดอ่านจากที่นั่นเท่านั้น)
- Smart Guard เตือนเมื่อเลือกอัพสเกล 2 ต่อกับความละเอียดสูงกว่า 864×480
- ถ้ามี `workflows/upscale_video.json` รุ่นเก่าบน Drive (ยังไม่มีทางเลือกใหม่) Studio ใช้ไฟล์ใน repo แทนให้อัตโนมัติ

## ชื่อไฟล์ผลลัพธ์ (Smart Output Naming)

ทุกไฟล์ใน `outputs/` ตั้งชื่อจากขนาดภาพจริง (อ่านด้วย `ffprobe` หลังบันทึก) และไม่เขียนทับไฟล์เดิม (ชื่อชนจะต่อท้าย `_v2`, `_v3`)

| กรณี | รูปแบบ | ตัวอย่าง |
|---|---|---|
| เรนเดอร์ครั้งแรก | `{ชื่องาน}_{เวลา}[_sNN]_{W}x{H}.mp4` | `H3_Ref2VA_20261214_150002_864x480.mp4` |
| SeedVR2 | `{ชื่อเดิม}_UP-{ระดับ}_SeedVR2.mp4` | `..._864x480_UP-1080p_SeedVR2.mp4` |
| FlashVSR 1.1 | `{ชื่อเดิม}_UP-{ระดับ}_FlashVSR1.1.mp4` | `..._864x480_UP-1080p_FlashVSR1.1.mp4` |
| อัพสเกล 2 ต่อ | `{ชื่อเดิม}_UP-{ระดับ}_SeedVR2-FlashVSR1.1.mp4` | `..._864x480_UP-2K_SeedVR2-FlashVSR1.1.mp4` |
| 4x-UltraSharp | `{ชื่อเดิม}_UP-4x_UltraSharp.mp4` | `..._864x480_UP-4x_UltraSharp.mp4` |
| RelayVSR | `{ชื่อเดิม}_UP-{ระดับ}_RelayVSR.mp4` | |
| ไฟล์รวม | `{ชื่องาน}_FULL_{W}x{H}.mp4` หรือ `{ชื่องาน}_FULL_UP-2K_...mp4` | |

- ระดับ (`480p` / `720p` / `1080p` / `2K` / `4K`) เลือกจากระดับมาตรฐานที่ใกล้ขนาดจริงที่สุด เช่น 1728×960 = 1080p, 2592×1440 = 2K
- อัพสเกลซ้ำจากไฟล์ที่มี tag แล้ว: ต่อ tag ใหม่ท้ายชื่อ (สูตรเดิมซ้ำจะไม่ต่อ tag ซ้ำ แต่ได้ `_v2`)
- อัพสเกล 2 ต่อ เก็บไฟล์รอบแรก (`_UP-1080p_SeedVR2.mp4`) ไว้ด้วย
- ชื่อเครื่องมือตั้งได้ที่ `tag:` ของแต่ละตัวใน `upscalers:` ของ registry

## ✨ อัพสเกลไฟล์วิดีโอที่มีอยู่ (Upscale Video Only)

อัพสเกลไฟล์ .mp4 ที่เรนเดอร์ไว้แล้วโดยไม่เจนใหม่ (เช่น คลิป 6 วินาทีหลายช็อต)

- **ทางเข้า 1:** ปุ่ม ✨ บนการ์ดในแถบ Recent Takes ใต้จอผลลัพธ์
- **ทางเข้า 2:** ปุ่ม **✨ Upscale Video Only** ใต้จอผลลัพธ์ → ลากไฟล์ .mp4 จากเครื่อง (อัปโหลดลง `outputs/uploads/` ไม่แปลงไฟล์) หรือเลือกหลายไฟล์จาก `outputs/`
- เลือกสูตร SeedVR2, FlashVSR 1.1, SeedVR2 → FlashVSR 1.1 (2K), 4x-UltraSharp หรือ RelayVSR แล้วดูความละเอียดต้นฉบับ → ปลายทาง และชื่อไฟล์ที่จะได้ก่อนกดเริ่ม
- ทำทีละขั้นกับทุกไฟล์ และล้าง VRAM ทั้งก่อนและหลังทุกขั้น (SeedVR2 ทุกไฟล์ → free → FlashVSR ทุกไฟล์ → free) งานเข้าคิวเดียวกับงานเรนเดอร์ ดูความคืบหน้าที่แถบเรนเดอร์ได้ตามปกติ
- API: `GET /api/upscale/sources`, `GET /api/upscale/probe?file=`, `POST /api/upscale/upload`, `POST /api/upscale {files, upscale}`

## 📜 Live Log · 🗑 ลบการ์ดประวัติ · ⌨ คีย์ลัด Prompt (v2.5)

**📜 Live Log** (ปุ่มบนแถบด้านบน ข้าง Dashboard) เปิดหน้าต่างด้านขวา (มือถือ: แผ่นล่าง) แสดง log สด 3 แหล่ง
- **ComfyUI** (ไฟล์ `/content/comfyui.log`), **Backend API** (คำสั่งที่เปลี่ยนข้อมูล, คำขอที่ผิดพลาด/ช้า, log งานทุกงาน), **งานปัจจุบัน**
- เลื่อนตามบรรทัดล่าสุดอัตโนมัติ (เลื่อนขึ้นไปอ่าน = หยุดตาม, กด ⤓ เพื่อตามต่อ), กรอง All/Warn/Error, `📋 Copy Log`, `🗑 Clear`
- มี error ใหม่ตอนปิดหน้าต่างอยู่ ปุ่มจะมีจุดแดง · API: `GET /api/logs?src=studio`

**🗑 ลบการ์ดประวัติ** ปุ่ม ✕ มุมขวาบนของการ์ด Recent Takes (หน้า Studio) และผลงานล่าสุด (หน้า Dashboard)
- **ลบเฉพาะจากหน้าเว็บ (เก็บไฟล์ใน Drive):** ซ่อนการ์ด จำไว้ใน `WORK_DIR/hidden_history.json` รีเฟรช/รีสตาร์ทก็ไม่กลับมา คืนได้ที่ ⚙ ตั้งค่า → 👁 แสดงการ์ดที่ซ่อนไว้
- **ลบออกทั้งสองที่ (ลบถาวรจาก Drive):** กดยืนยัน 2 ครั้ง ลบ .mp4 ทุกไฟล์ของงาน (ช็อต, อัพสเกล, ไฟล์รวม) + ภาพปก .png/.jpg + .json ชื่อเดียวกัน
- API: `POST /api/history/delete {job_id | file, mode: "ui_only" | "both"}` รับเฉพาะไฟล์ใต้ `outputs/` (กัน `../`, path เต็ม, symlink และไฟล์ระบบ `_*.json`) งานที่กำลังรันลบไม่ได้ · `GET /api/history/hidden` · `POST /api/history/unhide`

**⌨ คีย์ลัด Prompt** (เหนือกล่อง Prompt, 31 ปุ่มเริ่มต้นใน `prompt_chips:` ของ registry)
- แสดง 2 บรรทัดแรก ปุ่ม `▾ ทั้งหมด (+N)` ท้ายบรรทัดที่ 2 กางดูทั้งหมด / `▴ ย่อเก็บ`
- เรียงอัตโนมัติตามจำนวนครั้งที่กด (`usageCount`) แล้วตามเวลาล่าสุด (`lastUsed`) เก็บใน `WORK_DIR/prompt_chips.json` และ `localStorage` (รวมค่าแบบเอาค่าสูงสุด จึงจำข้ามเครื่องได้) จัดเรียงใหม่หลังเลิกใช้แถบ ปุ่มไม่กระโดดระหว่างกด
- `＋ พรีเซต` เพิ่มปุ่มเอง (ชื่อปุ่ม + ข้อความ Prompt) · `✎ จัดการ` ลบพรีเซตของฉัน / ซ่อนปุ่มเริ่มต้น (`↺` คืนได้)
- API: `GET /api/chips`, `POST /api/chips/{use,sync,custom,remove,restore}`

## 🧊 C++ 3D Scene (Code-to-Video ด้วย CPU)

แท็บ **✨ เครื่องมือเสริม → 🧊 C++ 3D Scene** แยกจากโหมด ComfyUI (ไม่ใช้ GPU และไม่แตะคิว Wan/H3) เรนเดอร์ฉาก 3 มิติจากโค้ด C++20
โดยอิงคลัง 630 สไตล์ของ [petergpt/cpp-3d-styles](https://github.com/petergpt/cpp-3d-styles)

**ติดตั้ง (ขั้นที่ 2, ติ๊ก `CPP3D`):** sparse clone `--depth 1 --filter=blob:none` เฉพาะ `skills/code-to-video-cpp` (สูตร, ซอร์ส C++, ภาพตัวอย่าง, สคริปต์) ราว 80 MB ลง `/content/cpp-3d-styles` (ดิสก์ Colab ไม่ใช่ Drive) ไม่โหลดไฟล์ Release 1.1 GB และตรวจว่า `g++` คอมไพล์ C++20 ได้ (ไม่ได้จะติดตั้ง clang ให้) + มี `ffmpeg`

**ใช้งาน:** ค้นหาสไตล์ (เลข `#503` หรือคำ เช่น `rain neon reflections`) → บรรยายฉาก → เลือก 3–6 วินาที และ 16:9 (1024×576) / 9:16 (576×1024) → **🧊 สร้างโค้ด + เรนเดอร์**
1. แยกซอร์สของสไตล์ไป temp ด้วยสคริปต์ของรีโปเอง
2. มี `GEMINI_API_KEY` + คำบรรยาย: Gemini อ่านสูตร (transfer, form, optics, timing) + ไฟล์ที่สูตรบอกให้แก้ แล้วส่งไฟล์ที่แก้กลับมาเป็น JSON ปรับจังหวะให้จบใน N เฟรม และจัดกล้องตามสัดส่วนภาพ ถ้าตรวจหรือคอมไพล์ไม่ผ่านจะส่ง error ให้แก้ได้ 2 รอบ ไม่ผ่านก็ถอยไปฉากต้นฉบับ
3. ไม่มีคีย์หรือไม่มีคำบรรยาย: เรนเดอร์ฉากต้นฉบับ ช่วงเฟรมที่ครอบเฟรมเด่นของสไตล์
4. คอมไพล์ `-std=c++20 -O3` แล้วรันแบบแบ่งช่วงเฟรมให้หลายคอร์ (โปรแกรมพ่น RGB24 ออก stdout → ffmpeg ทีละช่วง → ต่อไฟล์)
5. ผลลัพธ์ `outputs/cpp3d/{ชื่อ}_{เวลา}_cpp503_576x1024.mp4` + `.json` (สไตล์, คำบรรยาย, Gemini, log คอมไพล์, license) + `.zip` (ซอร์ส C++ ที่ใช้จริง + LICENSE) ขึ้นในการ์ดประวัติ กด ✨ อัพสเกล หรือ 🎥 ใช้เป็นวิดีโอต้นแบบ (V2V) ได้

**ความปลอดภัยของโค้ดจาก AI:** include ได้เฉพาะ header มาตรฐานในรายการหรือไฟล์ในโฟลเดอร์เดียวกัน, ห้าม `asm`/`fstream`/`filesystem`/`thread`/`#embed`, ไบนารีต้องไม่ import ฟังก์ชันระบบ (system, fork, exec, fopen, open, socket, dlopen ...), รันด้วย `unshare -n --setuid nobody` (ไม่มีเครือข่าย เขียน Drive ไม่ได้) พร้อม env ว่าง (ไม่มีคีย์ API), จำกัดเวลา CPU/หน่วยความจำ/ขนาดไฟล์, nice 10 และรับเฉพาะเฟรมเท่าจำนวนที่สั่ง ซอร์สต้นฉบับทั้ง 255 ชุดผ่านตัวตรวจนี้

**License:** โค้ด สูตร และสกิลของ cpp-3d-styles เป็น MIT (Copyright (c) 2026 petergpt and contributors) ไฟล์ .zip, .json และ metadata ของ mp4 แนบข้อความนี้ไว้ ส่วนของบุคคลที่สาม (เช่น ฟุตเทจ Apple ใน Parkour) ไม่ได้ถูกโคลนมา ตรวจสอบสิทธิ์รายไฟล์ก่อนใช้เชิงพาณิชย์

API: `GET /api/cpp3d/status`, `GET /api/cpp3d/styles?q=&collection=`, `GET /api/cpp3d/styles/{n}`, `GET /api/cpp3d/still/{n}`, `POST /api/render_cpp_3d {style, brief, seconds, aspect, use_ai, name}`, `POST /api/cpp3d/to-ref {file}` · ตั้งค่าใน `cpp3d:` ของ registry

## ElevenLabs สร้างเสียงพากย์ → Audio 1 (Lip-Sync)

การ์ด **🎙️ ElevenLabs สร้างเสียงพากย์** อยู่ในการ์ดไฟล์อ้างอิง (คอลัมน์ซ้าย)

1. เลือกเสียง (▶ ฟังตัวอย่าง) และโมเดล: `eleven_v3` (รองรับภาษาไทย, ≤5,000 ตัวอักษร), `eleven_multilingual_v2` (≤10,000), `eleven_flash_v2_5` (≤40,000) — บทพูดภาษาไทยจะมีคำแนะนำให้ใช้ v3
2. ปรับ ความนิ่ง (stability), เหมือนต้นฉบับ (similarity_boost), ความเร็ว (0.7–1.2) แล้วกด **🎙️ สร้างเสียง & ส่งเข้า Audio 1**
3. ระบบจะ: บันทึก `outputs/tts/<เวลา>_<เสียง>.mp3` และคัดลอกเข้า `refmods/tts/` (input ของ ComfyUI) → ใส่ช่อง Audio 1 → สลับโหมดเสียงเป็น **Lip-Sync** → แทรกแท็ก Audio 1 ในพรอมต์ (ถ้ายังไม่มี) → วัดความยาวเสียงจริงแล้วขยายความยาวคลิปให้พอดี (เกิน 15 วินาทีต่อช็อตจะเตือนให้แบ่งบท)

API: `GET /api/elevenlabs/status` (ยอด `character_count` / `character_limit`), `GET /api/elevenlabs/voices`, `POST /api/elevenlabs/tts`, `POST /api/elevenlabs/key`

คีย์: `ELEVENLABS_API_KEY` ใน Colab Secrets มาก่อนเสมอ ถ้ากรอกในหน้าเว็บ จะเก็บที่ `WORK_DIR/studio_elevenlabs.json` บน Drive ของคุณ (สิทธิ์ 600, ไม่ส่งกลับมาที่หน้าเว็บ, ไม่ลง log) ส่งช่องว่างเพื่อลบ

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
- **ลิงก์ trycloudflare ใช้เครดิต ElevenLabs ได้ด้วย** ถ้าตั้งคีย์ไว้ ใครได้ลิงก์ก็สร้างเสียงได้ (ห้ามแชร์ลิงก์)
- **Compute Units เป็นค่าประมาณ** Colab ไม่มี API บอกยอดจริง ดูยอดจริงที่ Colab → Resources
- **HunyuanVideo 1.5, Wan 2.1 และ Flux ไม่รับภาพตัวละคร** และวิดีโอสองตัวแรกไม่เชื่อมช็อต (ใช้ชื่อใน prompt และ LoRA ตัวละครแทน)
- **Singularity V2** เป็นไฟล์จากชุมชนบน Hugging Face ถ้าเจ้าของย้ายหรือลบไฟล์ ขั้นที่ 3 จะขึ้น ❌ พร้อมลิงก์ให้โหลดเอง
- **Strength ของตัวละคร:** โหนด MiniMax H3 ไม่มีค่าน้ำหนักต่อภาพอ้างอิง ค่า Strength จึงมีผลกับ LoRA ตัวละคร (ถ้าเลือกไว้) และ `0` = ไม่ใช้ตัวละครนั้น
- **RefMod `.safetensors` ของ Tela** ใช้กับ ComfyUI ไม่ได้ ให้ใช้ภาพ Character Sheet แทน
- ความยาว 3–4 วินาทีสั้นกว่าช่วงที่ MiniMax H3 เทรน (~5–15 วินาที) คุณภาพอาจลดลง

## ทดสอบ

```bash
pip install -r requirements.txt
python tests/test_workflows.py                                   # ตรวจโครงสร้างทุก Preset
COMFY_URL=http://127.0.0.1:8188 python tests/test_workflows.py   # ให้ ComfyUI จริง validate ด้วย
python tests/test_server.py                                      # Studio server ครบวงจรกับ ComfyUI จำลอง
python tests/test_cpp3d.py                                       # C++ 3D Scene (คลังจำลอง + g++ + ffmpeg จริง)
python tests/test_naming.py                                      # ชื่อไฟล์ผลลัพธ์ (ffprobe + tag อัพสเกล)
python tests/test_cu_ledger.py                                   # บัญชี CU กลาง (หักยอด, ล็อก, หลายโปรเจกต์)
python tests/test_autoflow_worker.py                             # AutoFlow worker กับ Broker + ComfyUI จำลอง
python tests/test_autoflow.py                                    # ไฟ AutoFlow (Broker จำลอง: ok / 302 / error / timeout)
python tests/test_music_bridge.py                                # ย้ายเพลง audio/ → refmods/from_music/ (ไม่ลบต้นฉบับ)
python tests/test_studios.py                                     # Studio Registry ของเมนูซ้าย (config/studios.yaml + local + env URL)
python tests/test_pipeline_manifest.py                           # Automate Flow: job_manifest.json (schema + Checkpoint + ล็อก)
python tests/test_pipeline_runner.py                             # Automate Flow: ตัวคุมลำดับ + /api/pipeline/* (mock worker + Studio จริง)
python tests/test_pipeline_ui.py                                 # Automate Flow: หน้าเว็บ ▶ Automate Flow (Playwright · ไม่มี node/playwright = SKIP)
python tests/test_pipeline_webhook.py                            # Automate Flow: แจ้ง n8n / LINE OA (non-blocking, timeout, retry 2)
python tests/test_ui_v3.py                                       # v3 P0: Store + Router (node) + หน้าเว็บ Classic / v3 (Playwright · ไม่มี = SKIP)
```
