# RMB AutoFlow · เฟสที่ 1: Schema, Claude Desktop และกติกาข้อมูลกลาง

ระบบผลิตวิดีโอ AI ยาว 2–5 นาทีแบบอัตโนมัติ (MV เพลง, ละครสั้นมีบทพูด, คลิปสั้นทั่วไป) ทำงานคู่ขนานกับหน้า Studio โหมด Manual เดิม เอกสารชุดนี้กำหนด **รูปแบบไฟล์กลาง** ที่ทุกเครื่องใช้คุยกันผ่าน Google Drive เฟส 2–4 (NUC worker, n8n workflows, โค้ดใน 3 repo) จะเขียนตามกติกานี้

> เฟสนี้ **ไม่ได้แก้โค้ด Studio เดิม** เพิ่มเฉพาะเอกสารใน `docs/autoflow/` และไฟล์ทดสอบ `tests/test_autoflow_schemas.py` โหมด Manual ใช้งานได้เหมือนเดิม 100%

## ไฟล์ในโฟลเดอร์นี้

| ไฟล์ | คืออะไร |
|---|---|
| [`schemas/manifest.schema.json`](schemas/manifest.schema.json) | สถานะของ 1 โปรเจกต์ ทุก Gate และทุกช็อต (Resume / Retry รายช็อต) |
| [`schemas/active_queue.schema.json`](schemas/active_queue.schema.json) | คิวงานกลางที่ Colab อ่าน, การจองงาน (lease), เครื่องที่ออนไลน์ |
| [`schemas/storyboard.schema.json`](schemas/storyboard.schema.json) | บท + รายการช็อต 6 วินาที + prompt H3 + รายงานความต่อเนื่อง |
| [`schemas/audio_map.schema.json`](schemas/audio_map.schema.json) | โครงสร้างเพลงจาก Gemini + จุดหั่นเสียงจาก NUC (1 chunk = 1 ช็อต) |
| [`schemas/inbox_ticket.schema.json`](schemas/inbox_ticket.schema.json) | ใบงานมาตรฐานของ 5 ช่องทางเริ่มงาน ใน `00_Inbox/` |
| [`examples/`](examples/) | ไฟล์ตัวอย่างกรอกครบทุกช่อง จำลองโครง `/RMB_AutoFlow/` จริง: MV 20 ช็อตที่กำลังอยู่ Gate 3 (สั่ง `retry 4, 12` แล้ว), ละครสั้น 20 ช็อตที่รอ Gate 1, คิวงาน และใบงาน 2 แบบ |
| [`claude_desktop/claude_desktop_config.json`](claude_desktop/claude_desktop_config.json) | Filesystem MCP สำหรับ Claude Desktop บน Windows NUC (+ ไฟล์สำรองแบบระบุ path ของ npx) |
| [`claude_desktop/SYSTEM_PROMPT.md`](claude_desktop/SYSTEM_PROMPT.md) | Project instructions ของ Claude Desktop (Showrunner / Scriptwriter / Continuity Reviewer) |
| [`claude_desktop/SETUP_WINDOWS_NUC.md`](claude_desktop/SETUP_WINDOWS_NUC.md) | ขั้นตอนติดตั้งบน NUC ทีละข้อ |
| [`tools/validate_autoflow.py`](tools/validate_autoflow.py) | ตัวตรวจไฟล์ทั้งตาม schema และกติกาข้ามไฟล์ (NUC ใช้ตรวจก่อนรับงานในเฟส 2) |

## โครงโฟลเดอร์บน Google Drive

```
MyDrive/
├── ComfyUI/                         ← ของเดิม (โหมด Manual) ไม่แตะ
│   └── colab_cu_ledger.json         ← บัญชี CU กลาง (Watchdog ของ n8n อ่านทุก 15 นาที)
└── RMB_AutoFlow/
    ├── _System/active_queue.json    ← n8n + Colab เขียน, Claude อ่านอย่างเดียว
    ├── 00_Inbox/                    ← ใบงาน *.ticket.json + ไฟล์แนบ
    └── Projects/{YYYYMMDD_ProjectName}/
        ├── manifest.json
        ├── 01_Input/                ← เพลง, lyrics.txt, plot.md, ภาพจาก /i2v, ticket.json
        ├── 02_Storyboard/           ← storyboard.json, audio_map.json
        ├── 03_References/Character/ Object/ Location/   ← <Picture 1> / <Picture 2> / <Picture 3>
        ├── 04_Chunks/audio_6s/ drafts_480p/             ← ลบอัตโนมัติหลังจบงาน
        ├── 05_LINE_Previews/        ← ภาพย่อ <500KB, ตาราง 3x3
        └── 06_Final/upscaled_6s/ + FINAL_{ProjectName}.mp4
```

ทุก path ในไฟล์ JSON เป็น **path สัมพัทธ์จากโฟลเดอร์โปรเจกต์ ใช้ `/` เสมอ** แต่ละเครื่องต่อ root เอง:

| เครื่อง | root ของ `RMB_AutoFlow` |
|---|---|
| Colab | `/content/drive/MyDrive/RMB_AutoFlow` |
| Intel NUC | `G:\My Drive\RMB_AutoFlow` (ดู SETUP ถ้า Drive อยู่ที่อื่น) |
| n8n บน Synology | Google Drive API (ค้นไฟล์ตามชื่อในโฟลเดอร์ ไม่เก็บไฟล์บน NAS) |

## ใครเขียนไฟล์ไหน (ownership)

| ไฟล์ / ส่วน | ผู้เขียน | ผู้อ่าน |
|---|---|---|
| `00_Inbox/*.ticket.json` | ทุกช่องทาง (n8n จาก LINE/Form, Claude Desktop, ปุ่ม RMB Music, ผู้ใช้) | n8n |
| `manifest.json` ส่วน stage, gates, line, references, final, cleanup | n8n | ทุกคน |
| `manifest.json` ส่วน `shots[].draft`, `shots[].upscale`, status `rendering_draft → review`, `upscaling → done` | Colab (rmb-video-colab) | ทุกคน |
| `manifest.json` ส่วน `grids`, `final.path/probe/assembled_at`, `cleanup.chunks_deleted_at` | nuc_worker | ทุกคน |
| `storyboard.json` | Claude Desktop (หรือ Gemini ใน n8n สำหรับงานด่วน) ยกเว้น `status = approved` ที่ n8n ตั้ง | n8n, Colab, NUC |
| `audio_map.json` ส่วน `analysis` | n8n (Gemini, Google AI Pro / Paid Tier) | Claude, NUC |
| `audio_map.json` ส่วน `slicing` + `chunks` | nuc_worker | Claude, n8n |
| `_System/active_queue.json` `jobs` (เพิ่ม/ยกเลิก) | n8n | Colab |
| `_System/active_queue.json` `lease`, `workers`, `result` | Colab | n8n (Watchdog) |

### กติกาการเขียนไฟล์ JSON (ทุกเครื่องต้องทำเหมือนกัน)

1. **อ่านก่อนเขียนทุกครั้ง** แล้วเขียนกลับเฉพาะเมื่อ `revision` บน Drive ยังเท่าค่าที่อ่านมา (optimistic lock) เขียนด้วย `revision + 1`, `updated_at`, `updated_by` ถ้า revision เปลี่ยนแล้ว ให้อ่านใหม่และทำซ้ำ (สูงสุด 5 ครั้ง)
2. **แก้เฉพาะส่วนที่ตัวเองเป็นเจ้าของ** (ตามตารางข้างบน) แล้วคงส่วนอื่นตามที่อ่านมาล่าสุด
3. **เขียนแบบ atomic** บน Colab/NUC: เขียน `ชื่อไฟล์.tmp` แล้ว `os.replace()` ทับ (ใช้วิธีเดียวกับ `cu_ledger.py`) บน n8n ใช้ Drive API *update file content* กับ file id เดิม
4. **n8n ต้องค้นไฟล์ตามชื่อในโฟลเดอร์ทุกครั้ง** ห้ามจำ file id ข้ามรอบ เพราะ `os.replace()` บน Colab/Drive for desktop อาจสร้าง file id ใหม่ ถ้าเจอชื่อซ้ำ 2 ไฟล์ (Drive ยอมให้ชื่อซ้ำ) ให้ใช้ไฟล์ที่ `revision` สูงกว่า แล้วลบอีกไฟล์ทิ้ง
5. **ความหน่วงของ Drive**: Colab mount และ Drive for desktop ซิงก์ช้าได้หลายวินาทีถึงนาที ห้ามสมมติว่าอีกเครื่องเห็นไฟล์ทันที การจองงานจึงต้องยืนยันซ้ำ (ดูคิวงานด้านล่าง)
6. `stats` ใน manifest ให้ผู้เขียนคนสุดท้ายคำนวณใหม่จาก `shots[]` ทุกครั้ง
7. ไฟล์ที่ผ่าน Gate แล้วต้องไม่ถูกแก้: manifest เก็บ `approved_sha256` ของ storyboard/audio_map ไว้ Colab ตรวจ sha256 ก่อนเรนเดอร์ ถ้าไม่ตรงให้หยุดและรายงาน `STALE_REVISION`

## ลำดับขั้นของโปรเจกต์ (`manifest.stage`)

| โหมด | ลำดับ |
|---|---|
| `mv` | intake → audio_analysis → audio_slicing → storyboard_writing → **gate1_storyboard** → references → **gate2_references** → drafting → **gate3_drafts** → upscaling → assembling → **gate4_final** → cleanup → done |
| `drama` | intake → storyboard_writing → **gate1_storyboard** → voice_tts → audio_slicing → references → **gate2_references** → drafting → **gate3_drafts** → upscaling → assembling → **gate4_final** → cleanup → done |
| `short` | intake → storyboard_writing → **gate1_storyboard** → references → **gate2_references** → drafting → **gate3_drafts** → upscaling → assembling → **gate4_final** → cleanup → done |

ทุกขั้นเข้าสู่ `paused` (คำสั่ง `pause`), `failed` หรือ `cancelled` ได้ และกลับมาทำต่อจาก `stage_history` ได้ (Resume)

- mv: Gemini ฟังเพลงเต็ม → `audio_map.analysis` → NUC หั่นเสียงตามจุดหายใจ → `audio_map.chunks` → Claude เขียนบท 1 ช็อตต่อ 1 chunk
- drama: Claude เขียนบทช็อตละ 6.0 วินาทีก่อน → ผ่าน Gate 1 → ElevenLabs สร้างเสียงพากย์รายช็อต → NUC รวมเป็น `voiceover_tts` แล้วหั่น → อัปเดตเวลาช็อตใน storyboard เป็น revision ใหม่ (เปลี่ยนแค่เวลา n8n จึงตั้ง `approved_revision` / `approved_sha256` เป็น revision ใหม่ได้เลยโดยไม่ต้องผ่าน Gate 1 ซ้ำ) → ต่อเหมือน mv
- short (`/t2v`, `/i2v`): ไม่มีเสียงต้นฉบับ ช็อตละ 6.0 วินาที เสียงมาจาก H3 (`ai_generated`) หรือไม่มี (`none`) `/i2v` ใช้ preset `h3_fl2va_turbo`

## สถานะรายช็อต (`manifest.shots[].status`)

```
pending_draft ──(Colab จองงาน, attempt+1, seed ใหม่)──▶ rendering_draft ──(เสร็จ + ล้าง VRAM)──▶ review
     ▲                                                        │ error                         │
     │                                                        ▼                               │ upscale (Gate 3)
     └──────────── retry N (Gate 3) / retry อัตโนมัติ ◀──── failed                             ▼
                                                                          pending_upscale ──▶ upscaling ──(เสร็จ + ล้าง VRAM)──▶ done
```

- retry: n8n ย้าย seed ปัจจุบันเข้า `seed_history`, ล้าง `seed/path/probe` ตั้ง `pending_draft` แล้วสร้างงาน `render_drafts` (priority 2, `new_seed: true`) Colab เพิ่ม `attempt` ตอนเริ่มเรนเดอร์และสุ่ม seed ที่ไม่ซ้ำ `seed_history`
- ไฟล์ตัวร่างแต่ละรอบไม่ทับกัน: `04_Chunks/drafts_480p/S04_a1_864x480.mp4`, `S04_a2_864x480.mp4`
- `recipe = none`: ช็อตจาก `review` ไป `done` ตรง ๆ เมื่อพิมพ์ `upscale`
- error อัตโนมัติ (เช่น `OOM`) Colab ล้าง VRAM แล้วคืนเป็น `pending_draft` เองได้ไม่เกิน `max_attempts` ของงาน เกินแล้วเป็น `failed` และ n8n แจ้ง LINE

## Quality Gates ผ่าน LINE

| Gate | n8n ส่งอะไร | คำสั่งที่รับ | ผลใน manifest |
|---|---|---|---|
| 1 Storyboard | สรุปทุกช็อต (`summary_th`, ป้าย VOCAL/B-ROLL/DIALOGUE, เวลา) | `ok_sb` | storyboard `status = approved`, `files.storyboard.approved_*`, stage → references (drama → voice_tts) |
| | | `edit_sb [คำสั่งแก้]` | gate `changes_requested`, round+1 → Claude (หรือ Gemini) แก้ → ส่งใหม่ |
| 2 References | ภาพจริงของทุก ref (ย่อ <500KB) | `ok_ref` | stage → drafting, สร้างงาน `render_drafts` ทุกช็อต |
| | | `regen char/obj/loc [ข้อความ]` | ref ที่เลือก → `queued`, สร้างงาน `gen_references` (Ideogram 4.6) |
| 3 Drafts | ภาพตาราง 3x3 ติดเลข `#01–#09`, `#10–#18`, ... + ผล Vision QC | `retry 4, 12` | S04, S12 → `pending_draft` seed ใหม่ |
| | | `upscale` | ช็อต `review` ทั้งหมด → `pending_upscale`, สร้างงาน `upscale` |
| 4 Final | ลิงก์ `FINAL_{ProjectName}.mp4` + เตือนปิด Colab | `ok_final` | stage → cleanup (ลบ `04_Chunks/`) → done |
| | | `reassemble` | NUC ต่อไฟล์ใหม่ |

คำสั่งทั่วไป: `pause`, `resume`, `cancel` n8n บันทึกทุกคำสั่งใน `gates.*.commands` พร้อม `webhook_event_id` ของ LINE เพื่อกันประมวลผลซ้ำ ตำแหน่งในตาราง: หน้า = ⌈index/9⌉, ช่อง = ((index−1) mod 9)+1

## คิวงาน (`_System/active_queue.json`)

1. n8n เพิ่มงาน `queued` (ชนิด `render_drafts`, `upscale`, `gen_references`)
2. Colab ที่ว่าง (`workers[].status = idle` และ `paused = false`) เลือกงานที่รับได้ ตาม priority แล้ว created_at เขียน `lease` (`confirmed: false`) + `status: leased`
3. รอ `confirm_delay_seconds` แล้วอ่านไฟล์ซ้ำ ถ้า lease ยังเป็นของตัวเองจึงตั้ง `confirmed: true`, `status: running` ไม่ใช่ก็ปล่อยงานนั้น
4. ก่อนทำแต่ละช็อต อ่าน manifest เพื่อตรวจว่าช็อตยังเป็น `pending_draft` / `pending_upscale` (งานทำซ้ำได้อย่างปลอดภัย)
5. หลังจบทุกช็อต: เรียก `/free` ของ ComfyUI (`unload_models` + `free_memory`) + `torch.cuda.empty_cache()` แล้วตั้ง `vram_freed: true` (กฎโปรเจกต์ L4 24GB)
6. ส่ง heartbeat ทุก `heartbeat_seconds` ถ้าเกิน `lease_seconds` ไม่มี heartbeat n8n คืนงานเป็น `queued` (`attempts + 1`)
7. งานจบย้ายไป `history` (เก็บไม่เกิน `max_history`)
8. ผู้ใช้เปิดหน้า Studio ทำงาน Manual อยู่ → worker ตั้ง `status: manual` และไม่จองงาน AutoFlow จนกว่าจะว่าง

Watchdog ของ n8n (ทุก 15 นาที) ใช้ `workers[].idle_since` + `heartbeat_at` คู่กับ `/ComfyUI/colab_cu_ledger.json` เพื่อเตือนใน LINE เมื่อเปิด Colab ทิ้งไว้โดยไม่มีงาน หรือ CU เหลือน้อย

## ค่าตายตัวที่มาจากกฎโปรเจกต์

| รายการ | ค่า | ตรวจโดย |
|---|---|---|
| ตัวร่าง | 6 วินาที, 24 fps, **158 เฟรม** (H3 ใช้ 17k+5 จึงปัด 144 → 158 = 6.583 วินาที) แล้วตัดตาม `duration_s` ตอนต่อไฟล์ | schema (`const`) |
| ขนาดตัวร่าง | 864x480 (16:9) หรือ 480x864 (9:16), ปิดอัพสเกลในขั้นร่าง | schema |
| ล้าง VRAM | ทุกช็อต (`free_vram_after_each_shot: true`, `vram_freed: true`) | schema + validator |
| ความยาวท่อนเสียง | เป้าหมาย 6.0 วินาที ยอมรับ 4.0–6.5 (ท่อนสุดท้าย ≥ 1.0) | schema + validator |
| ภาพตาราง LINE | ≤ 500 KB (512000 ไบต์) | schema |
| seed | 0 – 4294967295 (n8n เป็น JavaScript อ่านเลขเกิน 2^53 ไม่แม่น) | schema |
| ชื่อไฟล์อัพสเกล | `Sxx_aN_864x480_UP-1080p_FlashVSR1.1.mp4` / `_UP-1080p_SeedVR2` / `_UP-2K_SeedVR2-FlashVSR1.1` (Smart Output Naming เดียวกับ `studio/naming.py`) | schema + validator |
| ไฟล์ตัวเต็ม | `06_Final/FINAL_{ProjectName}.mp4` | schema |

## ตรวจไฟล์

```bash
pip install "jsonschema>=4.18"
python docs/autoflow/tools/validate_autoflow.py docs/autoflow/examples      # ทั้ง RMB_AutoFlow
python docs/autoflow/tools/validate_autoflow.py "G:\My Drive\RMB_AutoFlow\Projects\20261215_RainyBangkok"
python tests/test_autoflow_schemas.py                                       # ชุดทดสอบ (ตัวอย่างผ่าน + กรณีผิดถูกจับได้)
```

validator ตรวจสิ่งที่ JSON Schema ตรวจเองไม่ได้ เช่น เวลาช็อตต่อกันพอดี, ช็อตตรงกับ audio_map, แท็ก `<Picture n>` ใน prompt ตรงกับ refs, stats ตรงกับ shots, ตำแหน่งในตาราง 3x3, ชื่อไฟล์อัพสเกล, storyboard ถูกแก้หลังผ่าน Gate และ worker ทำงานที่ไม่ได้จอง

## แผนเฟสถัดไป

- **เฟส 2** – `nuc_worker.py` + `requirements.txt` + `.env.example`: Webhook server, หั่นเสียง 6 วินาที (silencedetect), ตาราง 3x3, Image Proxy URL ให้ LINE, ต่อไฟล์ตัวเต็ม (ใช้ validator ชุดนี้ตรวจไฟล์ก่อนรับงาน)
- **เฟส 3** – n8n workflow JSON 3 ตัว: Inbound & Kickoff, Quality Gate & LINE Control, 24/7 CU Watchdog (Gemini API Paid Tier สำหรับ audio_map, Vision QC, บทด่วน)
- **เฟส 4** – โค้ดใน `rmb-video-colab` / `rmb-music-colab` / `rmb-image-colab`: Background Queue Worker, Upscale Video Only, Smart Output Naming, ปุ่ม `[🎬 ส่งเพลงเข้า AutoMV]` โดยไม่กระทบ UI Manual เดิม
