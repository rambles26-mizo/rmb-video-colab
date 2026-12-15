# RMB AutoFlow · เฟส 3: n8n workflows บน Synology

มี workflow 3 ไฟล์ใน [`workflows/`](workflows/) ที่ import เข้า n8n ได้ทันที
ทุก Code node เรียกไลบรารีเดียวกัน ซึ่งสร้างจาก [`src/`](src/) ด้วย `node build.js`
n8n ทำหน้าที่เป็น **stateless hub** ไม่เก็บไฟล์บน NAS:

- สถานะทั้งหมดอยู่บน Drive และเขียนผ่าน State Broker เท่านั้น
- งานไฟล์หนักทำบน NUC ผ่าน `nuc_worker.py`
- งาน Multimodal ใช้ Gemini API (Paid Tier)

| ไฟล์ | Trigger | ทำอะไร |
|---|---|---|
| `01_inbound_kickoff.json` (RMB AutoFlow 1 · Inbound & Kickoff) | Webhook `POST /webhook/rmb-line` + ทุก 1 นาที | ตรวจลายเซ็น LINE, กันซ้ำด้วย `webhookEventId`, จำไฟล์ที่ผู้ใช้ส่ง, `/mv` `/t2v` `/drama` `/i2v` (ตัวเลือก 9:16, 2k/1080p/none, claude/gemini, 2 นาที, **ซับ/ไม่มีซับ**) → ใบงานใน `00_Inbox` → สร้างโปรเจกต์ |
| `02_quality_gate_line_control.json` (RMB AutoFlow 2 · Quality Gate & LINE Control) | ทุก 2 นาที + Webhook `POST /webhook/rmb-nuc` | เดินทุกโปรเจกต์ (ฟังเพลง → หั่นเสียง → บท → Gate 1–4) ส่งการ์ด Flex พร้อม `card_rev` รับ callback จาก NUC |
| `03_cu_watchdog.json` (RMB AutoFlow 3 · 24/7 CU Watchdog) | ทุก 5 นาที + Execute Workflow Trigger + Error Trigger | reconcile lease, นำเข้า outbox, เตือน NUC ล่ม, Colab ว่าง/ต้องเปิด, CU ต่ำ, Gate ค้าง, ล้าง 04_Chunks หลัง 48 ชม. และแจ้ง error ของทุก workflow ใน LINE |

## ติดตั้งบน Synology (Container Manager)

1. ตั้ง environment ของ container n8n (n8n 2.x) ตามตารางด้านล่าง แล้ว restart
2. ใน n8n ไปที่ **Workflows → Import from file** แล้วนำเข้า `03_cu_watchdog.json` ก่อน ตามด้วย `01` และ `02`
   (ทั้งสองไฟล์ตั้ง Error workflow ไว้ที่ไฟล์ 03)
   หรือใช้ CLI: `n8n import:workflow --input=...` แล้ว `n8n publish:workflow --id=RmbAfWatchdog003`, `RmbAfInbound0001`, `RmbAfQualGate002`
3. เปิด (Publish) ทั้ง 3 workflow
4. LINE Developers → Messaging API → Webhook URL = `https://<n8n ของคุณ>/webhook/rmb-line` → Verify → เปิด Use webhook
5. NUC `.env`: `N8N_CALLBACK_URL=https://<n8n ของคุณ>/webhook/rmb-nuc`
6. ทดสอบโดยพิมพ์ `สถานะ` ใน LINE แล้วต้องได้การ์ดสถานะกลับมา

### Environment ของ n8n

| ตัวแปร | ค่า |
|---|---|
| `N8N_BLOCK_ENV_ACCESS_IN_NODE` | `false` (Code node อ่าน `RMB_*` จาก env) |
| `NODE_FUNCTION_ALLOW_BUILTIN` | `crypto` |
| `N8N_RUNNERS_TASK_TIMEOUT` | `900` (Gemini เขียนบทยาวใช้เวลาหลายนาที) |
| `GENERIC_TIMEZONE` / `TZ` | `Asia/Bangkok` |
| `EXECUTIONS_DATA_PRUNE` / `EXECUTIONS_DATA_MAX_AGE` | `true` / `168` (ไม่ให้ฐานข้อมูลบน NAS โต) |
| `RMB_BROKER_URL`, `RMB_BROKER_TOKEN` | Web app URL ของ Broker และ `TOKEN_N8N` |
| `RMB_BROKER_SECRET` | ค่าเดียวกับ Script property `BROKER_SECRET` (เว้นว่างถ้าไม่ได้ตั้ง) |
| `RMB_NUC_URL`, `RMB_NUC_SHARED_SECRET` | URL ของ NUC (Cloudflare Tunnel) และ `NUC_SHARED_SECRET` |
| `RMB_LINE_CHANNEL_ACCESS_TOKEN`, `RMB_LINE_CHANNEL_SECRET` | จาก LINE Developers |
| `RMB_LINE_OWNER_USER_IDS`, `RMB_LINE_DEFAULT_TO` | userId ที่สั่งงานได้ (คั่นด้วย `,`) และปลายทางแจ้งเตือน |
| `RMB_GEMINI_API_KEY` | คีย์ Gemini (บัญชี Paid Tier) |
| `RMB_GEMINI_MODEL`, `RMB_GEMINI_MODEL_STORY`, `RMB_GEMINI_FALLBACK_MODEL` | ค่าเริ่มต้น `gemini-3.8-flash` (บทใช้รุ่นเดียวกันถ้าไม่ตั้ง) |
| `RMB_ELEVENLABS_API_KEY`, `RMB_ELEVENLABS_DEFAULT_VOICE_ID` | เสียงพากย์ละคร |
| `RMB_DEFAULT_ASPECT`, `RMB_DEFAULT_UPSCALE`, `RMB_DEFAULT_STORYBOARD_BY` | `16:9`, `flashvsr`, `claude_desktop` |
| `RMB_DEFAULT_SUBTITLES` | `false` (ตั้ง `true` ถ้าต้องการให้ทุกงานมีซับ ยกเว้นสั่ง `ไม่มีซับ`) |
| `RMB_CU_LOW_THRESHOLD`, `RMB_GATE_REMIND_HOURS`, `RMB_DRIVE_ROOT_URL` | `20`, `24` และลิงก์โฟลเดอร์ Drive สำหรับการ์ด |

ถ้าเปิดการป้องกัน SSRF ของ n8n ต้องอนุญาตโฮสต์ของ Broker (`script.google.com`, `script.googleusercontent.com`) และของ NUC

ห้ามใส่ secret ในไฟล์ workflow เพราะทุกค่าอ่านจาก env

## ฟิลด์ใหม่ (Director skill / Dual-Track QC)

- **บทจาก Gemini**:
  - ได้ `look_bible` และทุก prompt ขึ้นต้นด้วย `style_lock_en`
  - `camera_movement` แยกจาก prompt
  - VOCAL/DIALOGUE มีเนื้อร้องหรือบทพูดในเครื่องหมายคำพูด
  - `continuous` และ `match_cut` ติดกันไม่เกิน 4 ช็อต
  - `subtitle_enabled` มาจากใบงาน (คงค่าเดิมตอนแก้บท)
  - `prompt_override` และ `subtitle_text` เป็น null
- **Gate 3**:
  - Gemini Vision ติดธงพร้อม `aspect` (visual / lipsync / continuity / script) และการ์ดแสดงเป็น [ภาพ] [ลิปซิงก์] [ต่อเนื่อง] [ตรงบท]
  - `retry 4, 12 มือให้เป็นธรรมชาติ` ให้ Gemini เขียน `prompt_overrides` รายช็อตแล้วส่งผ่าน Broker ไปกับงานเรนเดอร์
  - ถ้า Gemini ล้มเหลว จะ retry ด้วย seed ใหม่ตามเดิม
- **Gate 4**: การ์ดแสดงผล `final_qc` จาก NUC (ความยาวภาพ/เสียง, ระดับเสียง, ซับ, issues)

## พัฒนา / ทดสอบ

```bash
node docs/autoflow/n8n/build.js                       # src/*.js -> dist/rmb_lib.js + workflows/*.json
PYTHON=python3 node docs/autoflow/n8n/test/test_lib.js
N8N_BIN=$(which n8n) PYTHON=python3 node docs/autoflow/n8n/test/e2e.js   # n8n จริง + NUC จริง ราว 4 นาที
```

ห้ามแก้ `workflows/*.json` หรือ `dist/` ด้วยมือ ให้แก้ใน `src/` แล้ว build ใหม่
