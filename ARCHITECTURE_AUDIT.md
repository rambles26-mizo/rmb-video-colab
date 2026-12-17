# RMB AutoFlow · Architecture & Stability Audit

รอบตรวจ: ธันวาคม 2026 (หลังเฟส 4) · branch `feat/rmb-autoflow` ทั้ง 3 repo · State Broker v1.3.0 · NUC worker 2.1.0

เป้าหมายรอบนี้มี 2 ข้อ:

1. **ความยืดหยุ่นในการเริ่มงาน:** ไม่บังคับว่าต้องเริ่มจากเพลง
2. **ความเสถียรของระบบจริง:** คิวไม่ค้าง งานไม่ทำซ้ำ และไฟล์ไม่หาย

ไม่เพิ่มไลบรารีหนัก มีแค่ 2 อย่าง:
- PyYAML บน NUC ซึ่งเบาและไม่มี dependency อื่น
- faster-whisper ซึ่งไม่บังคับ และโหลดเฉพาะตอนเปิด `enable_asr_qc`

---

## 1. เส้นทางข้อมูลและรอยต่อที่ตรวจ

```
LINE / Claude Desktop (SKILL.md + SYSTEM_PROMPT.md) / RMB Music
        │  inbox_ticket (00_Inbox)              storyboard.json (02_Storyboard)
        ▼
n8n (NAS, stateless) ──── action + HMAC ────▶ State Broker (Apps Script, single writer)
        │                                         │ manifest.json · active_queue.json
        │ HMAC jobs                               ▼
        ▼                              Colab video (render_drafts / upscale)
NUC worker (หั่นเสียง, voice master,    Colab image (gen_references)
 ตาราง 3x3, ต่อไฟล์, Final QC, hooks)     Colab music (put_ticket อย่างเดียว)
        ▲                                         │
        └──────────── Google Drive /RMB_AutoFlow/ ◀┘  (ไฟล์ทั้งหมด ไม่มีไฟล์พักบน NAS)
```

### 1.1 ตารางเทียบชื่อฟิลด์ (API Contract)

| ฟิลด์ / กติกา | Schema | SKILL.md / SYSTEM_PROMPT | Broker | n8n | Colab video | Colab image | Colab music | NUC | ผล |
|---|---|---|---|---|---|---|---|---|---|
| `entry_type` / `timing_mode` (โปรเจกต์) | manifest.settings, storyboard, inbox_ticket.request | ✅ ข้อ 1.1 | init_shots คัดลอกจาก storyboard | `flowFromTicket`, `timingMode()`, `entryType()` | – | – | ส่ง `song_first` + `beat_grid` | ผ่าน `auto_trim_silence` | ✅ ตรงกัน (ใหม่) |
| `shot_type` (ช็อต) | storyboard + manifest (`VOCAL_SYNC`/`NATIVE_DIALOGUE`/`B_ROLL`) | ✅ | `shotTypeOf_()` | `shotType()` | `ap.shot_type_of()` | – | – | `shot_type_of()` | ✅ ค่าเริ่มต้นจาก label เหมือนกันทั้ง 5 จุด |
| `trim_head_s` / `trim_tail_s` | storyboard.shots, manifest.timing | ✅ | init_shots คัดลอก | voice_tts ส่งใน `lines[]` | – | – | – | `trim_voice()` | ✅ |
| `takes[]` / `selected_take_id` | manifest `$defs.take` | ✅ ข้อ 9 | `addTake_`, `select_take`, `take_qc` | LINE `เทค 4 2` | ชื่อไฟล์ `_a{attempt}_` | – | – | `selected_draft()`, `job_take_qc` | ✅ |
| `draft.path` = `04_Chunks/drafts_480p/Sxx_aN_WxH.mp4` | pattern | – | ตรวจ `_a{attempt}_` ตอน review | – | ตั้งชื่อตาม attempt จาก claim | – | – | อ่านไฟล์ของเทคที่เลือก | ✅ (validator ตรวจกับเทคที่เลือก) |
| `upscale.source_draft_attempt` | = attempt ของเทคที่เลือก | – | ตั้งตอน review→pending_upscale | – | ชื่อไฟล์อัพสเกลมาจากชื่อไฟล์เทค | – | – | – | ✅ แก้แล้ว (เดิมใช้ `draft.attempt` ตรง ๆ) |
| `references[]` | manifest | ✅ | patch: n8n + colab_image | gen_references | – | read-modify-write + expected_rev | – | ref_previews | ✅ |
| `final_qc.hooks[]`, issue `hook` / `shot_id` | manifest | ✅ ข้อ 9 | patch whitelist `final_qc` | การ์ด Gate 4 | – | – | – | `merge_into_qc()` | ✅ (ใหม่) |
| inbox_ticket `music.*`, `song_meta` | inbox_ticket | ✅ | put_ticket (colab_music) | processTicket | – | – | `autoflow_send.py` | – | ✅ |
| lease owner `colab_video-*` / `colab_image-*` | manifest pattern | – | claim | reconcile | ✅ | ✅ | – | – | ✅ |

เทสต์ที่ใช้ยืนยันว่ารอยต่อตรงกัน มีไฟล์ตัวอย่างชุดเดียว (`docs/autoflow/examples`) ที่ทุกฝั่งใช้ร่วมกัน:
- validator
- broker sim
- n8n test_lib และ e2e
- NUC test
- music test ซึ่งตรวจ ticket ด้วย schema ของ rmb-video-colab

---

## 2. จุดเสี่ยงที่พบ และวิธีแก้

ระดับ: 🔴 ทำให้คิวค้าง / ไฟล์หาย · 🟠 งานล้มทั้งงานโดยไม่จำเป็น · 🟡 ควรรู้

| # | ระดับ | จุดเสี่ยง | อาการ | วิธีแก้ (รอบนี้) | ไฟล์ |
|---|---|---|---|---|---|
| R1 | 🔴 | `failed → pending_draft` รีเซ็ต `draft.attempt = 0` | รอบใหม่ตั้งชื่อ `S04_a1_…` ซ้ำ ทับไฟล์เทคแรก และถ้า lease เก่ายังเขียนอยู่ สองเครื่องจะเขียนไฟล์เดียวกัน | attempt ไม่รีเซ็ตแล้ว (เป็นตัวนับการ claim) Broker ขยาย `max_attempts` แทน เพดานรวม 30 Broker ปฏิเสธผลที่ชื่อไฟล์ไม่มี `_a{attempt}_` ของรอบนี้ | `state_broker.gs` |
| R2 | 🔴 | retry จาก Gate 3 เกิน `max_attempts` (3) | claim ล้ม `MAX_ATTEMPTS` → Colab ข้าม ช็อตค้าง `pending_draft` ตลอด Gate 3 ไม่ครบ | retry ที่ผู้ใช้สั่งเองขยายเพดานเป็น attempt + 3 (เพดานอัตโนมัติยังเป็น 3 รอบต่อครั้ง) ถึงเพดานรวม 30 ให้ใช้ `เทค` เลือกเทคเก่า | `state_broker.gs` |
| R3 | 🔴 | retry ทับไฟล์ตัวร่างเดิม ไม่มีประวัติ | ผู้ใช้ retry แล้วได้ภาพแย่กว่า เอาของเดิมคืนไม่ได้ | `takes[]` + `selected_take_id` เก็บทุกเทค ใช้ `select_take` / LINE `เทค 4 2` (ไม่เรนเดอร์ใหม่ ไม่เสีย CU) | schema, Broker, n8n, Colab, NUC |
| R4 | 🔴 | Ideogram timeout (`asyncio.TimeoutError`) / เน็ตหลุด ไม่ถูกจับใน `gen_ref` | ภาพอ้างอิงค้างสถานะ `generating` ตลอด Gate 2 ไม่ขยับ | แปลงเป็น `IdeogramError` (`TIMEOUT` / `NETWORK`) → คืน `missing` ตามปกติ | `rmb_image/ideogram.py` |
| R5 | 🟠 | Ideogram 429 / 5xx ไม่ลองใหม่ | งาน `gen_references` ล้มทั้งงานเพราะ rate limit ชั่วคราว | ลองใหม่ 2 ครั้ง (รอ 3, 6 วิ) เฉพาะ `RATE_LIMIT` / `SERVER` / `TIMEOUT` / `NETWORK` (ไม่ลองซ้ำกับ AUTH / QUOTA / REJECTED) | `rmb_image/ideogram.py` |
| R6 | 🔴 | regen ภาพอ้างอิงเขียนทับไฟล์เดิม | ภาพที่อนุมัติแล้วหาย | คัดลอกรุ่นก่อนไว้ `03_References/<Box>/_history/{ref_id}_v{N}` ก่อนเขียนทับ | `rmb_image/autoflow_worker.py` |
| R7 | 🔴 | Drive sync delay: NUC รอแค่ "ขนาดไฟล์คงที่ 2 รอบ" | ไฟล์ที่ซิงก์มาไม่ครบหรือรุ่นเก่า (ชื่อเดียวกัน) ผ่านการตรวจ → ต่อไฟล์ได้ภาพผิด | `wait_for(expect_bytes=probe.bytes)` รอจนขนาดตรงกับที่ Colab บันทึก ชื่อไฟล์เทคไม่ซ้ำแล้ว (R1) จึงไม่มีกรณี "รุ่นเก่าชื่อเดียวกัน" | `nuc_worker.py` |
| R8 | 🟠 | FFmpeg: ช็อตที่ไฟล์ไม่มี audio stream (`[i:a]`) | `assemble` แบบ `ai_generated` ล้มทั้งงาน | ช็อตไม่มีเสียง = `anullsrc` ยาวเท่าช็อต (ตัดด้วยเลขตัวอย่าง ไม่เลื่อนเวลา) | `nuc_worker.py` |
| R9 | 🟠 | n8n ตัดสินเส้นทางจาก `m.mode` ตายตัว (`mv` / `drama`) | เริ่มจากบทแต่อยากใช้เสียงพากย์ หรือเริ่มจากภาพ ทำไม่ได้ | `timingMode(m)` / `entryType(m)` เลือกเส้นทาง (intake, audio_slicing, gate1, voice_tts, newManifest) ค่าเริ่มต้นตาม mode เดิม | `n8n/src/01_core.js`, `07_engine.js`, `04_storyboard.js` |
| R10 | 🟠 | `init_shots` บังคับ chunk เสียงให้ทุกช็อต DIALOGUE | ช็อตที่ H3 พูดเอง (ไม่มีเสียงพากย์) เปิดโปรเจกต์ไม่ได้ | บังคับเฉพาะ `VOCAL_SYNC` | `state_broker.gs` |
| R11 | 🟠 | ต่อไฟล์แบบ master/voiceover ทิ้งเสียง H3 ทุกช็อต | เสียงพูดของช็อต `NATIVE_DIALOGUE` หาย | ผสมเสียงของช็อตนั้นทับเสียงหลักตรงช่วงเฟรม (`amix`, normalize=0) | `nuc_worker.py` |
| R12 | 🟡 | Lease หมดอายุกลางช็อต (Colab หลุด) | reconcile คืนช็อตเข้าคิว เครื่องเดิมอาจส่งผลตามมา | มีอยู่แล้ว: เครื่องเดิมได้ `LEASE_LOST` และ heartbeat ตอบ `lease_lost` แล้วหยุดหลังช็อตปัจจุบัน รอบนี้เพิ่ม R1 ทำให้ไฟล์ของสองเครื่องไม่ชนกัน | – |
| R13 | 🟡 | งานซ้ำจาก n8n / LINE ส่งซ้ำ | ทำงานซ้ำ / เสีย CU | มีอยู่แล้ว: idempotency key ทุก action, `webhook_event_id`, `card_rev`, NUC `X-RMB-Idempotency-Key`, Colab ดู `content_hash` cache ก่อนเรนเดอร์ | – |
| R14 | 🟡 | API timeout ฝั่ง n8n (Gemini / ElevenLabs / NUC) | – | มีอยู่แล้ว: `http()` ลองใหม่ 3 ครั้ง, `tryLock` กันทำซ้ำ, งาน NUC ที่ล้มส่ง key เดิม = ลองใหม่ | – |
| R15 | 🟡 | `job_cleanup` ลบ `04_Chunks/` ทั้งหมดหลังส่งงาน | ไฟล์ของเทคเก่าหายตามไปด้วย | ตั้งใจ (ประหยัด Drive) Broker ปฏิเสธ `select_take` หลัง `cleanup.chunks_deleted_at` | `state_broker.gs` |
| R16 | 🟡 | Broker ใช้ LockService ตัวเดียว (คอขวด) | ช่วงคนใช้เยอะได้ `BUSY` | ไคลเอนต์ทุกตัว retry ด้วย key เดิม heartbeat 60 วิ + reconcile 5 นาที ยังห่างจากโควตามาก ถ้าขยายเกิน 3 Colab ควรแยก queue/manifest lock | – |
| R17 | 🟡 | นาฬิกาเครื่องคลาด (HMAC ts ±300 วิ) | `UNAUTHORIZED` ทั้งระบบ | `nuc_worker.py check` แสดงสถานะ Broker แล้ว แนะนำเปิด Windows time sync บน NUC | – |
| R18 | 🟡 | ไฟล์ชื่อซ้ำบน Drive (`name (1).json`) | อ่านไฟล์ผิดตัว | Broker `findFile_` เลือกตัวล่าสุดและทิ้งที่เหลือ ฝั่งเครื่องเขียน `.part` แล้ว rename | – |

### 2.1 สิ่งที่ยังไม่ได้ทำ (แนะนำเฟส 5)

- เปิด `enable_audio_spike_check` หลังลองกับงานจริง 2–3 งาน แล้วปรับ `jump_db` ตามเพลงจริง (ค่าเริ่ม 18 dB)
- ติดตั้ง faster-whisper บน NUC แล้วเปิด `enable_asr_qc` ใช้ model `small` int8 บน CPU (ใช้ราว 1–2 เท่าของความยาวคลิป)
- n8n สั่ง `take_qc` อัตโนมัติก่อนส่งการ์ด Gate 3 แล้วแสดง `qc_status` ของเทคบนการ์ด (ตอนนี้ช่องเสียบพร้อม แต่ยังไม่ได้ผูกในขั้น `drafts_review`)
- ถ้าจะรันมากกว่า 1 Colab video พร้อมกันบ่อย ๆ ควรแยกล็อกของ queue กับ manifest ใน Broker (R16)

---

## 3. สิ่งที่เพิ่มรอบนี้

### 3.1 จุดเริ่มงานไม่บังคับ

| ระดับ | ฟิลด์ | ค่า | ค่าเริ่มต้น (ไม่ใส่) |
|---|---|---|---|
| โปรเจกต์ | `entry_type` | `song_first` · `script_first` · `asset_first` | mv → song_first, มีภาพอ้างอิงแต่ไม่มีเพลง → asset_first, อื่น ๆ → script_first |
| โปรเจกต์ | `timing_mode` | `beat_grid` · `speech_driven` · `free_pacing` | mv → beat_grid, drama → speech_driven, short → free_pacing |
| ช็อต | `shot_type` | `VOCAL_SYNC` · `NATIVE_DIALOGUE` · `B_ROLL` | VOCAL/DIALOGUE → VOCAL_SYNC, B-ROLL → B_ROLL |

แต่ละ `timing_mode` ทำงานต่างกันดังนี้:
- **`beat_grid`:** n8n ให้ Gemini ฟังเพลง แล้ว NUC หั่นตามกริดเฟรม 17k+5 จากนั้น storyboard คัดลอกเฟรมจาก audio_map
- **`speech_driven`:** ElevenLabs เจนเฉพาะช็อต VOCAL_SYNC ที่มีบทพูด จากนั้น NUC สร้าง `voice_master` (ตัด `trim_head_s` / `trim_tail_s` และตัดความเงียบอัตโนมัติถ้าเปิดทั้ง `settings.auto_trim_silence` และ `enable_auto_silence_trim`) แล้วหั่นตาม storyboard
- **`free_pacing`:** ไม่ผูกเสียง ช็อต DIALOGUE ที่ Gemini เขียนจะเป็น NATIVE_DIALOGUE อัตโนมัติ (ไม่มีเสียงพากย์ให้ลิปซิงก์)

กติกาของ `NATIVE_DIALOGUE` ซึ่ง schema และ validator บังคับ:
- label ต้องเป็น DIALOGUE
- `audio_ref` ต้องเป็น null
- ห้ามมี `<Audio 1>` ใน prompt
- ต้องมีบทในเครื่องหมายคำพูด

ฝั่ง Colab จะไม่ส่งเสียงอ้างอิง และใช้ `audio_mode: generate` ส่วน NUC จะผสมเสียงที่ H3 เจนเข้าไฟล์ตัวเต็ม

### 3.2 หลายเทค (`takes[]`)

```json
"takes": [
  {"take_id": "S04_a1", "attempt": 1, "file_path": "04_Chunks/drafts_480p/S04_a1_864x480.mp4", "seed": 3684021957,
   "qc_status": "rejected", "created_at": "2026-12-15T10:31:00+07:00", "content_hash": "…", "probe": {…}, "qc_notes": []},
  {"take_id": "S04_a2", "attempt": 2, "file_path": "04_Chunks/drafts_480p/S04_a2_864x480.mp4", "seed": 112233,
   "qc_status": "pending", "created_at": "2026-12-15T11:02:00+07:00"}
],
"selected_take_id": "S04_a2"
```

การทำงานของเทคในแต่ละจังหวะ:
- **ตัวร่างเสร็จ (`rendering_draft → review`):** Broker เพิ่มเทคใหม่และเลือกเทคนั้นอัตโนมัติ
- **retry:** เทคที่ใช้อยู่เปลี่ยนเป็น `rejected` แต่ไฟล์ยังอยู่
- **`select_take`:** คืนค่า `draft.*` จากเทคที่เลือก ช็อตที่ pending_draft / failed กลับเป็น review ส่วนงานเรนเดอร์ที่ค้างคิว Colab จะเห็นว่ามีตัวร่างแล้วและข้ามให้เอง
- **อัพสเกลและ NUC assemble:** ใช้ไฟล์ของเทคที่เลือก ค่า `upscale.source_draft_attempt` คือ attempt ของเทคนั้น
- **`take_qc`:** n8n / NUC ใช้บันทึกผลตรวจของเทค (`pass` / `fail`)

### 3.3 NUC `config.yaml` + `hooks/`

- `nuc/config.yaml` เป็นค่าตั้งค่าจุดเดียว ครอบคลุม:
  - paths, server, broker URL
  - FFmpeg
  - ตัดความเงียบ
  - CRF, กริด, timeout
  - Feature Flags และ hooks

  ลำดับความสำคัญคือ env > yaml > ค่าเริ่มต้น ความลับอ่านจาก `.env` เท่านั้น (ถ้าใส่ใน yaml ระบบจะเตือนและไม่อ่าน) ส่วน `.env` ของ v1.2 ยังใช้ต่อได้
- Feature Flags ทั้งหมดเป็น `false` เป็นค่าเริ่มต้น: `enable_auto_silence_trim`, `enable_asr_qc`, `enable_audio_spike_check`
- `post_render_hooks` คือรายการชื่อ hook ที่รันตามลำดับหลัง Final QC และในงาน `take_qc`
  - hook ในตัว: `audio_spike_check` (RMS ใช้แค่ numpy + FFmpeg) และ `asr_qc` (faster-whisper โหลดเมื่อเปิด)
  - ปลั๊กอินเพิ่มเองใช้รูปแบบ `โมดูล:ฟังก์ชัน` ใน `nuc/hooks/`
  - hook ที่ปิดจะได้สถานะ `skipped` ส่วน hook ที่ล้มจะได้ `error` ระดับ warn งานหลักไม่ล้ม
  - ผลรวมอยู่ใน `final_qc.issues` และ `final_qc.hooks[]`

---

## 4. ความเข้ากันได้ย้อนหลัง (Manual + งานเดิม)

- **ฟิลด์ใหม่ไม่บังคับทั้งหมด:** storyboard / manifest เก่าที่ไม่มี `entry_type`, `timing_mode`, `shot_type` หรือ `takes[]` ยังผ่าน schema และ validator (มีเทสต์ยืนยัน)
- **โหมด Manual ทั้ง 3 repo ไม่ได้แก้ตรรกะ:**
  - Studio วิดีโอ: `tests/test_server.py`
  - Image Studio: Manual 7 กรณีใน `tests/test_image_studio.py`
  - Music Studio: library และ Send to Video Studio
- **NUC ไม่มี `config.yaml`:** ใช้ `.env` และค่าเริ่มต้นเหมือน v1.2
- **ไม่ได้ติดตั้ง PyYAML แต่มี `config.yaml`:** NUC แจ้งให้ `pip install -r requirements.txt`
