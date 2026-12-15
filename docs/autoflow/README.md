# RMB AutoFlow · เฟส 1–2: Schema, State Broker, Claude Desktop และ NUC worker

ระบบผลิตวิดีโอ AI ยาว 2–5 นาทีแบบอัตโนมัติ (MV เพลง, ละครสั้นมีบทพูด, คลิปสั้นทั่วไป) ทำงานคู่ขนานกับหน้า Studio โหมด Manual เดิม เอกสารชุดนี้กำหนด **รูปแบบไฟล์กลาง** ที่ทุกเครื่องใช้คุยกันผ่าน Google Drive, **State Broker** ที่เป็นผู้เขียนสถานะคนเดียว และ **NUC worker** (เฟส 2 อยู่ที่ [`/nuc`](../../nuc/README.md)) เฟส 3–4 (n8n workflows, โค้ดใน 3 repo) จะเขียนตามกติกานี้

> เฟส 1–2 **ไม่ได้แก้โค้ด Studio เดิม** เพิ่มเฉพาะ `docs/autoflow/`, `nuc/` และไฟล์ทดสอบ `tests/test_autoflow_schemas.py`, `tests/test_nuc_worker.py` โหมด Manual ใช้งานได้เหมือนเดิม 100%

## ไฟล์ในโฟลเดอร์นี้

| ไฟล์ | คืออะไร |
|---|---|
| [`schemas/manifest.schema.json`](schemas/manifest.schema.json) | สถานะของ 1 โปรเจกต์ ทุก Gate และทุกช็อต (Resume / Retry รายช็อต) |
| [`schemas/active_queue.schema.json`](schemas/active_queue.schema.json) | คิวงานกลางที่ Colab อ่าน, การจองงาน (lease), เครื่องที่ออนไลน์ |
| [`schemas/storyboard.schema.json`](schemas/storyboard.schema.json) | บท + รายการช็อตบนกริดเฟรม (ราว 6 วินาที) + prompt H3 + รายงานความต่อเนื่อง |
| [`schemas/audio_map.schema.json`](schemas/audio_map.schema.json) | โครงสร้างเพลงจาก Gemini + บีต/จุดหายใจ/จุดหั่นบนกริดเฟรมจาก NUC (1 chunk = 1 ช็อต) |
| [`schemas/inbox_ticket.schema.json`](schemas/inbox_ticket.schema.json) | ใบงานมาตรฐานของ 5 ช่องทางเริ่มงาน ใน `00_Inbox/` |
| [`examples/`](examples/) | ไฟล์ตัวอย่างกรอกครบทุกช่อง จำลองโครง `/RMB_AutoFlow/` จริง: MV 20 ช็อตที่กำลังอยู่ Gate 3 (สั่ง `retry 4, 12` แล้ว), ละครสั้น 20 ช็อตที่รอ Gate 1, คิวงาน และใบงาน 2 แบบ |
| [`claude_desktop/claude_desktop_config.json`](claude_desktop/claude_desktop_config.json) | Filesystem MCP สำหรับ Claude Desktop บน Windows NUC (+ ไฟล์สำรองแบบระบุ path ของ npx) |
| [`claude_desktop/SYSTEM_PROMPT.md`](claude_desktop/SYSTEM_PROMPT.md) | Project instructions ของ Claude Desktop (Showrunner / Scriptwriter / Continuity Reviewer) |
| [`claude_desktop/SETUP_WINDOWS_NUC.md`](claude_desktop/SETUP_WINDOWS_NUC.md) | ขั้นตอนติดตั้งบน NUC ทีละข้อ |
| [`tools/validate_autoflow.py`](tools/validate_autoflow.py) | ตัวตรวจไฟล์ทั้งตาม schema และกติกาข้ามไฟล์ (NUC ใช้ตรวจ audio_map ก่อนเขียน) |
| [`broker/Code.gs`](broker/Code.gs) | State Broker (Google Apps Script Web App): ผู้เขียนคนเดียวของ manifest และ active_queue |
| [`broker/DEPLOY.md`](broker/DEPLOY.md) | ขั้นตอน Deploy Broker แบบสั้น + ตาราง action |
| [`broker/test_broker_sim.js`](broker/test_broker_sim.js) | จำลอง Broker บนเครื่องด้วย Node (`node docs/autoflow/broker/test_broker_sim.js`) |
| [`../../nuc/`](../../nuc/README.md) | เฟส 2: `nuc_worker.py`, `requirements.txt`, `.env.example`, คู่มือติดตั้งบน NUC |

## โครงโฟลเดอร์บน Google Drive

```
MyDrive/
├── ComfyUI/                         ← ของเดิม (โหมด Manual) ไม่แตะ
│   └── colab_cu_ledger.json         ← บัญชี CU กลาง (Watchdog ของ n8n อ่านทุก 15 นาที)
└── RMB_AutoFlow/
    ├── _System/active_queue.json    ← State Broker เขียนคนเดียว, Claude อ่านอย่างเดียว
    ├── _System/events/              ← outbox ของ worker ตอน Broker ล่ม (n8n นำเข้า)
    ├── 00_Inbox/                    ← ใบงาน *.ticket.json + ไฟล์แนบ
    └── Projects/{YYYYMMDD_ProjectName}/
        ├── manifest.json
        ├── 01_Input/                ← เพลง, lyrics.txt, plot.md, ภาพจาก /i2v, ticket.json
        ├── 02_Storyboard/           ← storyboard.json, audio_map.json
        ├── 03_References/Character/ Object/ Location/   ← <Picture 1> / <Picture 2> / <Picture 3>
        ├── 04_Chunks/audio_6s/ drafts_480p/             ← ลบอัตโนมัติหลังจบงาน (Sxx.wav, Sxx_vocal.wav)
        ├── 05_LINE_Previews/        ← ภาพย่อ <500KB, ตาราง 3x3 (+ _preview.jpg) LINE ดึงผ่าน Image Proxy ของ NUC
        └── 06_Final/upscaled_6s/ + FINAL_{ProjectName}.mp4
```

ทุก path ในไฟล์ JSON เป็น **path สัมพัทธ์จากโฟลเดอร์โปรเจกต์ ใช้ `/` เสมอ** แต่ละเครื่องต่อ root เอง:

| เครื่อง | root ของ `RMB_AutoFlow` |
|---|---|
| Colab | `/content/drive/MyDrive/RMB_AutoFlow` |
| Intel NUC | `G:\My Drive\RMB_AutoFlow` (ดู SETUP ถ้า Drive อยู่ที่อื่น) |
| n8n บน Synology | Google Drive API (ค้นไฟล์ตามชื่อในโฟลเดอร์ ไม่เก็บไฟล์บน NAS) |

## ใครเขียนไฟล์ไหน (ownership)

`manifest.json` และ `_System/active_queue.json` มี **ผู้เขียนคนเดียวคือ State Broker** (Apps Script) ทุกเครื่องส่งคำขอผ่าน HTTPS พร้อม token ของตัวเอง Broker ล็อกด้วย `LockService` ตรวจสิทธิ์ตามผู้เรียก ตรวจตารางการเปลี่ยนสถานะ เพิ่ม `rev` และเขียนไฟล์ ไฟล์อื่นมีเจ้าของคนเดียวตามตาราง

| ไฟล์ / ส่วน | ผู้เขียน | ผ่านทาง |
|---|---|---|
| `00_Inbox/*.ticket.json` | ทุกช่องทาง (n8n จาก LINE/Form, Claude Desktop, ปุ่ม RMB Music, ผู้ใช้) | เขียนไฟล์ใหม่ตรง |
| `manifest.json` ส่วน stage, gates, line, references, init shots, คำสั่ง Gate | n8n | Broker `set_stage`, `gate_command`, `mark_card_sent`, `init_shots`, `patch` |
| `manifest.json` ส่วน `shots[].draft/upscale`, สถานะช็อต, `lease` | Colab (rmb-video-colab) | Broker `claim`, `transition`, `heartbeat` |
| `manifest.json` ส่วน `grids`, `final.*`, `cleanup.*`, `files.audio_map`, `inputs.master_audio` | nuc_worker | Broker `patch` (ล่ม = outbox) |
| `storyboard.json` | Claude Desktop (หรือ Gemini ใน n8n สำหรับงานด่วน) ยกเว้น `status = approved` ที่ Broker ตั้งตอน `ok_sb` | เขียนไฟล์ตรง |
| `audio_map.json` ทั้งไฟล์ (`analysis` มาจาก Gemini ผ่านคำขอของ n8n) | nuc_worker | เขียนไฟล์ตรง |
| `04_Chunks/audio_6s/`, `05_LINE_Previews/`, `06_Final/FINAL_*.mp4` | nuc_worker | เขียนไฟล์ตรง |
| `04_Chunks/drafts_480p/`, `06_Final/upscaled_6s/` | Colab | เขียนไฟล์ตรง |
| `_System/active_queue.json` | Broker (n8n `enqueue`, Colab `claim/heartbeat/job_done`, n8n `reconcile`) | Broker |

### กติกาข้อมูล (ทุกเครื่องต้องทำเหมือนกัน)

1. **`rev`**: ทุกไฟล์สถานะมีเลข `rev` เพิ่มทีละ 1 ทุกครั้งที่แก้ คำขอที่ต้องการเขียนทับแบบมีเงื่อนไขส่ง `expected_rev` ถ้าไม่ตรง Broker ตอบ `CONFLICT` ให้อ่านใหม่แล้วทำซ้ำ
2. **idempotency key**: ทุกคำขอที่เปลี่ยนข้อมูลมี `key` ไม่ซ้ำ (เช่น `J20261215-0007:S04:done:2`) Broker เก็บ 500 key ล่าสุดใน `applied_keys` ส่งซ้ำด้วย key เดิม = ได้ผลเดิม ไม่ทำซ้ำ
3. **lease + heartbeat**: Colab จองช็อตด้วย `claim` ได้ `lease` (owner, job_id, until) ต่ออายุด้วย `heartbeat` ทุก 60 วินาที n8n เรียก `reconcile` ทุก 5 นาทีเพื่อคืนช็อตที่ lease หมดอายุ (ครบ `max_attempts` = failed) งานที่ worker ทำต่อหลัง lease หลุดจะถูกปฏิเสธ (`LEASE_LOST`)
4. **attempt + seed**: ทุกครั้งที่จองใหม่ `attempt + 1` ไฟล์ตัวร่างแต่ละรอบไม่ทับกัน และ Broker ไม่รับ seed ที่ซ้ำ `seed_history`
5. **content_hash**: sha256 ของ JSON มาตรฐานจาก {prompt_en, sha256 ของภาพอ้างอิง, audio_sha256, seed, render_frames, preset, width, height, steps} Colab ใช้ข้ามงานที่เคยเรนเดอร์แล้วด้วยค่าเดียวกัน (ประหยัด CU)
6. **ไฟล์ที่ผ่าน Gate แล้วต้องไม่ถูกแก้**: manifest เก็บ `approved_rev` + `approved_sha256` ของ storyboard/audio_map Colab ตรวจ sha256 ก่อนเรนเดอร์ ไม่ตรง = หยุดและรายงาน `STALE_REVISION`
7. **เขียนไฟล์แบบ atomic**: NUC/Colab เขียน `ชื่อไฟล์.part` แล้วเปลี่ยนชื่อ ผู้อ่านข้ามไฟล์ `.part` เสมอ Broker เขียนด้วย `setContent` กับไฟล์เดิม และถ้าเจอชื่อซ้ำ (Drive ยอมให้ชื่อซ้ำ) ใช้ไฟล์ที่ `rev` สูงสุด
8. **LINE**: n8n ตอบ webhook 200 ทันที กันซ้ำด้วย `webhookEventId` (เก็บใน `line.processed_event_ids`) และปุ่มในการ์ด Gate ฝัง `card_rev` คำสั่งจากการ์ดเก่าได้ผล `stale_card`
9. **ความหน่วงของ Drive**: Colab mount และ Drive for desktop ซิงก์ช้าได้หลายวินาทีถึงนาที สถานะล่าสุดให้อ่านผ่าน Broker (`get_manifest`) ไม่ใช่จากไฟล์ที่ mount ไว้

## ลำดับขั้นของโปรเจกต์ (`manifest.stage`)

| โหมด | ลำดับ |
|---|---|
| `mv` | intake → audio_analysis → audio_slicing → storyboard_writing → **gate1_storyboard** → references → **gate2_references** → drafting → **gate3_drafts** → upscaling → assembling → **gate4_final** → cleanup → done |
| `drama` | intake → storyboard_writing → **gate1_storyboard** → voice_tts → audio_slicing → references → **gate2_references** → drafting → **gate3_drafts** → upscaling → assembling → **gate4_final** → cleanup → done |
| `short` | intake → storyboard_writing → **gate1_storyboard** → references → **gate2_references** → drafting → **gate3_drafts** → upscaling → assembling → **gate4_final** → cleanup → done |

ทุกขั้นเข้าสู่ `paused` (คำสั่ง `pause`), `failed` หรือ `cancelled` ได้ และกลับมาทำต่อจาก `stage_history` ได้ (Resume)

- mv: Gemini ฟังเพลงเต็ม (โครงสร้างท่อน อารมณ์ เนื้อเพลงพร้อมเวลา) → NUC หาบีต/จุดลงห้องด้วย librosa (เลือกแยกเสียงร้องด้วย Demucs ได้) แล้วหั่นบนกริดเฟรมตรงจุดหายใจ/ขอบท่อน → `audio_map.chunks` → Claude เขียนบท 1 ช็อตต่อ 1 chunk ใช้เลขเฟรมเดียวกันทุกตัว
- drama: Claude เขียนบทบนกริดเฟรม (ช็อตละ 144 เฟรม ขยายได้ถึง 175) → ผ่าน Gate 1 → ElevenLabs สร้างเสียงพากย์รายช็อต → NUC (`build_voice_master`) วางแต่ละบรรทัดลงช่องเวลาของช็อตตัวเองเป็น `01_Input/voice_master.wav` (บรรทัดที่ยาวเกินช่องถูกปฏิเสธเพื่อแก้บท) → หั่นตามกริดของ storyboard (`grid: storyboard`) จึงไม่ต้องแก้เวลาใน storyboard และไม่ต้องผ่าน Gate 1 ซ้ำ → ต่อเหมือน mv
- short (`/t2v`, `/i2v`): ไม่มีเสียงต้นฉบับ ช็อตละ 144 เฟรม เสียงมาจาก H3 (`ai_generated`) หรือไม่มี (`none`) `/i2v` ใช้ preset `h3_fl2va_turbo`

## สถานะรายช็อต (`manifest.shots[].status`)

```
pending_draft ──(Broker claim: lease, attempt+1, seed ใหม่)──▶ rendering_draft ──(เสร็จ + ล้าง VRAM)──▶ review
     ▲                                                        │ error                         │
     │                                                        ▼                               │ upscale (Gate 3)
     └──────────── retry N (Gate 3) / retry อัตโนมัติ ◀──── failed                             ▼
                                                                          pending_upscale ──▶ upscaling ──(เสร็จ + ล้าง VRAM)──▶ done
```

- retry: `gate_command` ของ Broker ย้าย seed ปัจจุบันเข้า `seed_history`, ล้าง `seed/path/probe` ตั้ง `pending_draft` และสร้างงาน `render_drafts` (priority 2, `new_seed: true`) ในล็อกเดียวกัน Colab ได้ `attempt` ใหม่ตอน `claim` และสุ่ม seed ที่ไม่ซ้ำ `seed_history`
- ทุกการเปลี่ยนสถานะถูกบันทึกใน `shots[].history` (from, to, by, at, key, reason) และต้องอยู่ในตารางที่ Broker อนุญาต (validator ตรวจตารางเดียวกัน)
- ไฟล์ตัวร่างแต่ละรอบไม่ทับกัน: `04_Chunks/drafts_480p/S04_a1_864x480.mp4`, `S04_a2_864x480.mp4`
- `recipe = none`: ช็อตจาก `review` ไป `done` ตรง ๆ เมื่อพิมพ์ `upscale`
- error อัตโนมัติ (เช่น `OOM`) Colab ล้าง VRAM แล้วคืนเป็น `pending_draft` เองได้ไม่เกิน `max_attempts` เกินแล้วเป็น `failed` และ n8n แจ้ง LINE
- `transition_in: continuous` = เชื่อมเฟรมท้ายของช็อตก่อน (สายไม่เกิน `chain_max` = 4) ช็อตนั้นเรนเดอร์ได้หลังช็อตก่อนหน้าเสร็จเท่านั้น

## Quality Gates ผ่าน LINE

| Gate | n8n ส่งอะไร | คำสั่งที่รับ | ผลใน manifest |
|---|---|---|---|
| 1 Storyboard | สรุปทุกช็อต (`summary_th`, ป้าย VOCAL/B-ROLL/DIALOGUE, เวลา) | `ok_sb` | storyboard `status = approved`, `files.storyboard.approved_*`, stage → references (drama → voice_tts) |
| | | `edit_sb [คำสั่งแก้]` | gate `changes_requested`, round+1 → Claude (หรือ Gemini) แก้ → ส่งใหม่ |
| 2 References | ภาพจริงของทุก ref (ย่อ <500KB) | `ok_ref` | stage → drafting, สร้างงาน `render_drafts` ทุกช็อต |
| | | `regen char/obj/loc [ข้อความ]` | ref ที่เลือก → `queued`, สร้างงาน `gen_references` (Ideogram 4.6) |
| 3 Drafts | ภาพตาราง 3x3 ติดเลข `#01–#09`, `#10–#18`, ... (NUC ทำ ช็อตที่ Vision QC ติดธงมีกรอบแดง/ส้ม) + ผล Vision QC | `retry 4, 12` | S04, S12 → `pending_draft` seed ใหม่ |
| | | `upscale` | ช็อต `review` ทั้งหมด → `pending_upscale`, สร้างงาน `upscale` |
| 4 Final | ลิงก์ `FINAL_{ProjectName}.mp4` + เตือนปิด Colab | `ok_final` | stage → cleanup (ลบ `04_Chunks/`) → done |
| | | `reassemble` | NUC ต่อไฟล์ใหม่ |

คำสั่งทั่วไป: `pause`, `resume`, `cancel` Broker บันทึกทุกคำสั่งใน `gates.*.commands` พร้อม `webhook_event_id`, `card_rev` และ `idempotency_key` เพื่อกันประมวลผลซ้ำ ตำแหน่งในตาราง: หน้า = ⌈index/9⌉, ช่อง = ((index−1) mod 9)+1

## คิวงาน (`_System/active_queue.json`)

1. n8n เรียก `enqueue` เพิ่มงาน `queued` (ชนิด `render_drafts`, `upscale`, `gen_references`) พร้อม `idempotency_key`, `manifest_rev` และ `params.storyboard_rev`
2. Colab ลงทะเบียน (`register_worker`) แล้วเรียก `claim` Broker เลือกงานตาม priority แล้ว created_at และให้ `lease` ภายใต้ล็อกเดียว ไม่มีการจองซ้อน
3. ก่อนทำแต่ละช็อต Colab เรียก `transition pending_draft → rendering_draft` (ได้ lease ของช็อต) แล้วตรวจ `content_hash` ถ้ามีผลเดิมที่ตรงกันข้ามการเรนเดอร์ได้
4. ระหว่างเรนเดอร์ส่ง `heartbeat` ทุก 60 วินาที หลังจบทุกช็อต: `/free` ของ ComfyUI (`unload_models` + `free_memory`) + `torch.cuda.empty_cache()` แล้วส่ง `transition → review` พร้อม `vram_freed: true` (Broker ไม่รับถ้าไม่ล้าง VRAM ตามกฎ L4 24GB)
5. `reconcile` ของ n8n คืนงาน/ช็อตที่ lease หมดอายุ ลบ worker ที่เงียบเกิน 15 นาที และปลดสถานะ worker ที่ค้างงานที่ถูกคืนไปแล้ว
6. งานจบด้วย `job_done` ย้ายไป `history` (เก็บไม่เกิน `max_history`)
7. ผู้ใช้เปิดหน้า Studio ทำงาน Manual อยู่ → worker ตั้ง `status: manual` และไม่ `claim` งาน AutoFlow จนกว่าจะว่าง เครื่องว่างนานเกิน `idle_unassign_minutes` n8n เตือนให้ปิด Colab

Watchdog ของ n8n อ่านทุก 15 นาที)
└── RMB_AutoFlow/
    ├── _System/active_queue.json    ← State Broker เขียนคนเดียว, Claude อ่านอย่างเดียว
    ├── _System/events/              ← outbox ของ worker ตอน Broker ล่ม (n8n นำเข้า)
    ├── 00_Inbox/                    ← ใบงาน *.ticket.json + ไฟล์แนบ
    └── Projects/{YYYYMMDD_ProjectName}/
        ├── manifest.json
        ├── 01_Input/                ← เพลง, lyrics.txt, plot.md, ภาพจาก /i2v, ticket.json
        ├── 02_Storyboard/           ← storyboard.json, audio_map.json
        ├── 03_References/Character/ Object/ Location/   ← <Picture 1> / <Picture 2> / <Picture 3>
        ├── 04_Chunks/audio_6s/ drafts_480p/             ← ลบอัตโนมัติหลังจบงาน (Sxx.wav, Sxx_vocal.wav)
        ├── 05_LINE_Previews/        ← ภาพย่อ <500KB, ตาราง 3x3 (+ _preview.jpg) LINE ดึงผ่าน Image Proxy ของ NUC
        └── 06_Final/upscaled_6s/ + FINAL_{ProjectName}.mp4
```

ทุก path ในไฟล์ JSON เป็น **path สัมพัทธ์จากโฟลเดอร์โปรเจกต์ ใช้ `/` เสมอ** แต่ละเครื่องต่อ root เอง:

| เครื่อง | root ของ `RMB_AutoFlow` |
|---|---|
| Colab | `/content/drive/MyDrive/RMB_AutoFlow` |
| Intel NUC | `G:\My Drive\RMB_AutoFlow` (ดู SETUP ถ้า Drive อยู่ที่อื่น) |
| n8n บน Synology | Google Drive API (ค้นไฟล์ตามชื่อในโฟลเดอร์ ไม่เก็บไฟล์บน NAS) |

## ใครเขียนไฟล์ไหน (ownership)

`manifest.json` และ `_System/active_queue.json` มี **ผู้เขียนคนเดียวคือ State Broker** (Apps Script) ทุกเครื่องส่งคำขอผ่าน HTTPS พร้อม token ของตัวเอง Broker ล็อกด้วย `LockService` ตรวจสิทธิ์ตามผู้เรียก ตรวจตารางการเปลี่ยนสถานะ เพิ่ม `rev` และเขียนไฟล์ ไฟล์อื่นมีเจ้าของคนเดียวตามตาราง

| ไฟล์ / ส่วน | ผู้เขียน | ผ่านทาง |
|---|---|---|
| `00_Inbox/*.ticket.json` | ทุกช่องทาง (n8n จาก LINE/Form, Claude Desktop, ปุ่ม RMB Music, ผู้ใช้) | เขียนไฟล์ใหม่ตรง |
| `manifest.json` ส่วน stage, gates, line, references, init shots, คำสั่ง Gate | n8n | Broker `set_stage`, `gate_command`, `mark_card_sent`, `init_shots`, `patch` |
| `manifest.json` ส่วน `shots[].draft/upscale`, สถานะช็อต, `lease` | Colab (rmb-video-colab) | Broker `claim`, `transition`, `heartbeat` |
| `manifest.json` ส่วน `grids`, `final.*`, `cleanup.*`, `files.audio_map`, `inputs.master_audio` | nuc_worker | Broker `patch` (ล่ม = outbox) |
| `storyboard.json` | Claude Desktop (หรือ Gemini ใน n8n สำหรับงานด่วน) ยกเว้น `status = approved` ที่ Broker ตั้งตอน `ok_sb` | เขียนไฟล์ตรง |
| `audio_map.json` ทั้งไฟล์ (`analysis` มาจาก Gemini ผ่านคำขอของ n8n) | nuc_worker | เขียนไฟล์ตรง |
| `04_Chunks/audio_6s/`, `05_LINE_Previews/`, `06_Final/FINAL_*.mp4` | nuc_worker | เขียนไฟล์ตรง |
| `04_Chunks/drafts_480p/`, `06_Final/upscaled_6s/` | Colab | เขียนไฟล์ตรง |
| `_System/active_queue.json` | Broker (n8n `enqueue`, Colab `claim/heartbeat/job_done`, n8n `reconcile`) | Broker |

### กติกาข้อมูล (ทุกเครื่องต้องทำเหมือนกัน)

1. **`rev`**: ทุกไฟล์สถานะมีเลข `rev` เพิ่มทีละ 1 ทุกครั้งที่แก้ คำขอที่ต้องการเขียนทับแบบมีเงื่อนไขส่ง `expected_rev` ถ้าไม่ตรง Broker ตอบ `CONFLICT` ให้อ่านใหม่แล้วทำซ้ำ
2. **idempotency key**: ทุกคำขอที่เปลี่ยนข้อมูลมี `key` ไม่ซ้ำ (เช่น `J20261215-0007:S04:done:2`) Broker เก็บ 500 key ล่าสุดใน `applied_keys` ส่งซ้ำด้วย key เดิม = ได้ผลเดิม ไม่ทำซ้ำ
3. **lease + heartbeat**: Colab จองช็อตด้วย `claim` ได้ `lease` (owner, job_id, until) ต่ออายุด้วย `heartbeat` ทุก 60 วินาที n8n เรียก `reconcile` ทุก 5 นาทีเพื่อคืนช็อตที่ lease หมดอายุ (ครบ `max_attempts` = failed) งานที่ worker ทำต่อหลัง lease หลุดจะถูกปฏิเสธ (`LEASE_LOST`)
4. **attempt + seed**: ทุกครั้งที่จองใหม่ `attempt + 1` ไฟล์ตัวร่างแต่ละรอบไม่ทับกัน และ Broker ไม่รับ seed ที่ซ้ำ `seed_history`
5. **content_hash**: sha256 ของ JSON มาตรฐานจาก {prompt_en, sha256 ของภาพอ้างอิง, audio_sha256, seed, render_frames, preset, width, height, steps} Colab ใช้ข้ามงานที่เคยเรนเดอร์แล้วด้วยค่าเดียวกัน (ประหยัด CU)
6. **ไฟล์ที่ผ่าน Gate แล้วต้องไม่ถูกแก้**: manifest เก็บ `approved_rev` + `approved_sha256` ของ storyboard/audio_map Colab ตรวจ sha256 ก่อนเรนเดอร์ ไม่ตรง = หยุดและรายงาน `STALE_REVISION`
7. **เขียนไฟล์แบบ atomic**: NUC/Colab เขียน `ชื่อไฟล์.part` แล้วเปลี่ยนชื่อ ผู้อ่านข้ามไฟล์ `.part` เสมอ Broker เขียนด้วย `setContent` กับไฟล์เดิม และถ้าเจอชื่อซ้ำ (Drive ยอมให้ชื่อซ้ำ) ใช้ไฟล์ที่ `rev` สูงสุด
8. **LINE**: n8n ตอบ webhook 200 ทันที กันซ้ำด้วย `webhookEventId` (เก็บใน `line.processed_event_ids`) และปุ่มในการ์ด Gate ฝัง `card_rev` คำสั่งจากการ์ดเก่าได้ผล `stale_card`
9. **ความหน่วงของ Drive**: Colab mount และ Drive for desktop ซิงก์ช้าได้หลายวินาทีถึงนาที สถานะล่าสุดให้อ่านผ่าน Broker (`get_manifest`) ไม่ใช่จากไฟล์ที่ mount ไว้

## ลำดับขั้นของโปรเจกต์ (`manifest.stage`)

| โหมด | ลำดับ |
|---|---|
| `mv` | intake → audio_analysis → audio_slicing → storyboard_writing → **gate1_storyboard** → references → **gate2_references** → drafting → **gate3_drafts** → upscaling → assembling → **gate4_final** → cleanup → done |
| `drama` | intake → storyboard_writing → **gate1_storyboard** → voice_tts → audio_slicing → references → **gate2_references** → drafting → **gate3_drafts** → upscaling → assembling → **gate4_final** → cleanup → done |
| `short` | intake → storyboard_writing → **gate1_storyboard** → references → **gate2_references** → drafting → **gate3_drafts** → upscaling → assembling → **gate4_final** → cleanup → done |

ทุกขั้นเข้าสู่ `paused` (คำสั่ง `pause`), `failed` หรือ `cancelled` ได้ และกลับมาทำต่อจาก `stage_history` ได้ (Resume)

- mv: Gemini ฟังเพลงเต็ม (โครงสร้างท่อน อารมณ์ เนื้อเพลงพร้อมเวลา) → NUC หาบีต/จุดลงห้องด้วย librosa (เลือกแยกเสียงร้องด้วย Demucs ได้) แล้วหั่นบนกริดเฟรมตรงจุดหายใจ/ขอบท่อน → `audio_map.chunks` → Claude เขียนบท 1 ช็อตต่อ 1 chunk ใช้เลขเฟรมเดียวกันทุกตัว
- drama: Claude เขียนบทบนกริดเฟรม (ช็อตละ 144 เฟรม ขยายได้ถึง 175) → ผ่าน Gate 1 → ElevenLabs สร้างเสียงพากย์รายช็อต → NUC (`build_voice_master`) วางแต่ละบรรทัดลงช่องเวลาของช็อตตัวเองเป็น `01_Input/voice_master.wav` (บรรทัดที่ยาวเกินช่องถูกปฏิเสธเพื่อแก้บท) → หั่นตามกริดของ storyboard (`grid: storyboard`) จึงไม่ต้องแก้เวลาใน storyboard และไม่ต้องผ่าน Gate 1 ซ้ำ → ต่อเหมือน mv
- short (`/t2v`, `/i2v`): ไม่มีเสียงต้นฉบับ ช็อตละ 144 เฟรม เสียงมาจาก H3 (`ai_generated`) หรือไม่มี (`none`) `/i2v` ใช้ preset `h3_fl2va_turbo`

## สถานะรายช็อต (`manifest.shots[].status`)

```
pending_draft ──(Broker claim: lease, attempt+1, seed ใหม่)──▶ rendering_draft ──(เสร็จ + ล้าง VRAM)──▶ review
     ▲                                                        │ error                         │
     │                                                        ▼                               │ upscale (Gate 3)
     └──────────── retry N (Gate 3) / retry อัตโนมัติ ◀──── failed                             ▼
                                                                          pending_upscale ──▶ upscaling ──(เสร็จ + ล้าง VRAM)──▶ done
```

- retry: `gate_command` ของ Broker ย้าย seed ปัจจุบันเข้า `seed_history`, ล้าง `seed/path/probe` ตั้ง `pending_draft` และสร้างงาน `render_drafts` (priority 2, `new_seed: true`) ในล็อกเดียวกัน Colab ได้ `attempt` ใหม่ตอน `claim` และสุ่ม seed ที่ไม่ซ้ำ `seed_history`
- ทุกการเปลี่ยนสถานะถูกบันทึกใน `shots[].history` (from, to, by, at, key, reason) และต้องอยู่ในตารางที่ Broker อนุญาต (validator ตรวจตารางเดียวกัน)
- ไฟล์ตัวร่างแต่ละรอบไม่ทับกัน: `04_Chunks/drafts_480p/S04_a1_864x480.mp4`, `S04_a2_864x480.mp4`
- `recipe = none`: ช็อตจาก `review` ไป `done` ตรง ๆ เมื่อพิมพ์ `upscale`
- error อัตโนมัติ (เช่น `OOM`) Colab ล้าง VRAM แล้วคืนเป็น `pending_draft` เองได้ไม่เกิน `max_attempts` เกินแล้วเป็น `failed` และ n8n แจ้ง LINE
- `transition_in: continuous` = เชื่อมเฟรมท้ายของช็อตก่อน (สายไม่เกิน `chain_max` = 4) ช็อตนั้นเรนเดอร์ได้หลังช็อตก่อนหน้าเสร็จเท่านั้น

## Quality Gates ผ่าน LINE

| Gate | n8n ส่งอะไร | คำสั่งที่รับ | ผลใน manifest |
|---|---|---|---|
| 1 Storyboard | สรุปทุกช็อต (`summary_th`, ป้าย VOCAL/B-ROLL/DIALOGUE, เวลา) | `ok_sb` | storyboard `status = approved`, `files.storyboard.approved_*`, stage → references (drama → voice_tts) |
| | | `edit_sb [คำสั่งแก้]` | gate `changes_requested`, round+1 → Claude (หรือ Gemini) แก้ → ส่งใหม่ |
| 2 References | ภาพจริงของทุก ref (ย่อ <500KB) | `ok_ref` | stage → drafting, สร้างงาน `render_drafts` ทุกช็อต |
| | | `regen char/obj/loc [ข้อความ]` | ref ที่เลือก → `queued`, สร้างงาน `gen_references` (Ideogram 4.6) |
| 3 Drafts | ภาพตาราง 3x3 ติดเลข `#01–#09`, `#10–#18`, ... (NUC ทำ ช็อตที่ Vision QC ติดธงมีกรอบแดง/ส้ม) + ผล Vision QC | `retry 4, 12` | S04, S12 → `pending_draft` seed ใหม่ |
| | | `upscale` | ช็อต `review` ทั้งหมด → `pending_upscale`, สร้างงาน `upscale` |
| 4 Final | ลิงก์ `FINAL_{ProjectName}.mp4` + เตือนปิด Colab | `ok_final` | stage → cleanup (ลบ `04_Chunks/`) → done |
| | | `reassemble` | NUC ต่อไฟล์ใหม่ |

คำสั่งทั่วไป: `pause`, `resume`, `cancel` Broker บันทึกทุกคำสั่งใน `gates.*.commands` พร้อม `webhook_event_id`, `card_rev` และ `idempotency_key` เพื่อกันประมวลผลซ้ำ ตำแหน่งในตาราง: หน้า = ⌈index/9⌉, ช่อง = ((index−1) mod 9)+1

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
| กริดเฟรม | 24 fps, เวลาทุกช่องนับเป็นเฟรม (วินาที = เฟรม / 24 ทศนิยม 3 ตำแหน่ง) 1 เฟรม = เสียง 2000 ตัวอย่างที่ 48 kHz จึงตัดเสียงได้ตรงเฟรมและไม่สะสมความคลาดเคลื่อน | schema + validator |
| ความยาวช็อต | `trim_frames` 120–175 (เป้าหมาย 144 = 6 วินาที, ช็อตสุดท้าย 24–175) | schema + validator |
| ตัวร่าง H3 | `render_frames` = 17k+5 ที่เล็กที่สุดที่ ≥ trim_frames: **124 / 141 / 158 / 175** (k = 7–10) แล้ว NUC ตัดเหลือ `trim_frames` ตอนต่อไฟล์ | schema + validator |
| ขนาดตัวร่าง | 864x480 (16:9) หรือ 480x864 (9:16), ปิดอัพสเกลในขั้นร่าง | schema |
| ล้าง VRAM | ทุกช็อต (`free_vram_after_each_shot: true`, `vram_freed: true`) | schema + validator |
| สายเชื่อมเฟรม (`continuous`) | ไม่เกิน 4 ช็อต ต้องมี `carry_over_from` | validator |
| ไฟล์ตัวเต็ม | x264 CRF 17 preset slow +faststart, AAC 320k 48 kHz, เข้ารหัสครั้งเดียว ทิ้งเสียง H3 ใน mv/drama | nuc_worker |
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
node docs/autoflow/broker/test_broker_sim.js                                # จำลอง State Broker
pip install -r nuc/requirements.txt && python tests/test_nuc_worker.py      # NUC worker (ต้องมี ffmpeg)
```

validator ตรวจสิ่งที่ JSON Schema ตรวจเองไม่ได้ เช่น เฟรมต่อกันพอดีและเป็น 17k+5, ช็อตตรงกับ audio_map ทุกเฟรม, ประวัติสถานะอยู่ในตารางที่อนุญาต, lease/attempt, card_rev, content_hash, แท็ก `<Picture n>` ใน prompt ตรงกับ refs, stats ตรงกับ shots, ตำแหน่งในตาราง 3x3, ชื่อไฟล์อัพสเกล, storyboard ถูกแก้หลังผ่าน Gate และ worker ทำงานที่ไม่ได้จอง

## แผนเฟส

- **เฟส 1** ✅ – Schema v1 (`rev`, `lease`, `attempt`, `content_hash`, กริดเฟรม 17k+5), State Broker (Apps Script), Claude Desktop config + System Prompt, validator + ชุดทดสอบ
- **เฟส 2** ✅ – [`nuc/nuc_worker.py`](../../nuc/README.md): Webhook server (HMAC), หั่นเสียงบนกริดเฟรมด้วย DP (จุดหายใจ/จุดลงห้อง/ขอบท่อน), voice master ของละคร, ตาราง 3x3 ติดเลขช็อต < 500KB, Image Proxy URL ให้ LINE, ต่อไฟล์ตัวเต็ม 2–5 นาที (dissolve ไม่ทำให้เวลาเลื่อน), ล้าง 04_Chunks
- **เฟส 3** – n8n workflow JSON 3 ตัว: Inbound & Kickoff, Quality Gate & LINE Control, 24/7 CU Watchdog + reconcile (Gemini API Paid Tier สำหรับวิเคราะห์เพลง, Vision QC, บทด่วน)
- **เฟส 4** – โค้ดใน `rmb-video-colab` / `rmb-music-colab` / `rmb-image-colab`: Background Queue Worker ที่คุยกับ Broker, Upscale Video Only, Smart Output Naming, ปุ่ม `[🎬 ส่งเพลงเข้า AutoMV]` โดยไม่กระทบ UI Manual เดิม
