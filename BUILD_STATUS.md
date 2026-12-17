# BUILD_STATUS

**สถานะ: 🟡 IN_REVIEW · Stability Hotfix R1–R3 (branch `claude/project-thread-rymyzg` → `main`) · PR #1 AutoFlow เฟส 1–4 + Studio v2.5–v2.9 merge เข้า `main` แล้ว (`93aefa0`) · ยังไม่ได้ทดสอบบน Colab L4 จริง**

งาน: RMB AutoFlow ระบบผลิตวิดีโอ AI 2–5 นาทีอัตโนมัติ คู่ขนานกับโหมด Manual เดิม · เฟส 1 = Schema ไฟล์กลาง + State Broker + Claude Desktop · เฟส 2 = สคริปต์ฝั่ง Intel NUC · เฟส 3 = n8n workflows 3 ตัว + Skill `rmb-autoflow-director`

Branch: `feat/rmb-autoflow` · merge `main` (Studio v2.5 Live Log/ลบการ์ด/คีย์ลัด, v2.6 C++ 3D Scene, v2.7 แท็บ/6 โหมด/V2V/ไฟ AutoFlow) และ v2.8–v2.9 (PR #5, #6 ผ่าน PR #8) เข้ามาแล้ว → PR เข้า `main`

| # | ส่วน | ไฟล์หลัก | สถานะ |
|---|---|---|---|
| 0 | ไฟล์สถานะงาน | `BUILD_STATUS.md` | ✅ เสร็จ |
| 1 | JSON Schema v1 (Draft 2020-12): manifest, active_queue, storyboard, audio_map, inbox_ticket พร้อม `rev`, `lease`, `attempt`, `content_hash`, `history`, `card_rev`, `processed_event_ids` และกริดเฟรม 17k+5 | `docs/autoflow/schemas/*.schema.json` | ✅ เสร็จ (อัปเดต v1) |
| 2 | ไฟล์ตัวอย่างกรอกครบ: MV 20 ช็อตบนกริดเฟรม (Gate 3 รอบ 2, S04 กำลังเรนเดอร์ถือ lease), ละครสั้น 20 ช็อต (Gate 1), คิวงาน, ใบงาน 2 แบบ | `docs/autoflow/examples/` | ✅ เสร็จ (อัปเดต v1) |
| 3 | ตัวตรวจไฟล์ (schema + กริดเฟรม + ตารางสถานะ + lease/attempt/CU/card_rev ข้ามไฟล์) | `docs/autoflow/tools/validate_autoflow.py` | ✅ เสร็จ (อัปเดต v1) |
| 4 | State Broker v1.2 (Google Apps Script) ผู้เขียนคนเดียวของ manifest + active_queue: LockService, idempotency key, rev, ตารางสถานะ, claim/heartbeat/transition/reconcile, LINE dedup + stale_card, outbox, try_lock, put_ticket, `BROKER_SECRET` (HMAC ts+action+key ±300 วิ), retry `prompt_overrides`, init_shots ส่ง `camera_movement`/`prompt_override`/`subtitle_enabled` | `docs/autoflow/broker/state_broker.gs` (เปลี่ยนชื่อจาก Code.gs), `DEPLOY.md`, `test_broker_sim.js` | ✅ เสร็จ (v1.2) |
| 5 | Claude Desktop: Filesystem MCP 2.4.3 สำหรับ Windows NUC (`_System` อ่านอย่างเดียว) + คู่มือติดตั้ง | `docs/autoflow/claude_desktop/claude_desktop_config*.json`, `SETUP_WINDOWS_NUC.md` | ✅ เสร็จ |
| 6 | System Prompt: Showrunner / Scriptwriter / Continuity Reviewer (อัปเดต look_bible, camera_movement, ซับ, prompt_override) + **Skill `rmb-autoflow-director`** (ผสานเทคนิค AIhubSkill: ฮุก 2 ช็อตแรก, เวลาอิงเฟรม, ลิปซิงก์ตามเนื้อร้องในเครื่องหมายคำพูด, Dual-Track QC 4 ด้าน) | `docs/autoflow/claude_desktop/SYSTEM_PROMPT.md`, `rmb-autoflow-director/SKILL.md`, `rmb-autoflow-director.zip` | ✅ เสร็จ |
| 7 | README (ownership ผ่าน Broker, กติกาข้อมูล, state machine, Gate, คิวงาน) | `docs/autoflow/README.md` | ✅ เสร็จ (อัปเดต v1) |
| 8 | เฟส 2: NUC worker: webhook server (HMAC + idempotency), หั่นเสียงกริดเฟรม 17k+5 ด้วย DP, voice master ละคร, ตาราง 3x3 ติดเลขช็อต < 500KB, Image Proxy URL ให้ LINE, ต่อคลิปตัวเต็ม 2–5 นาที, cleanup, outbox, `GET /jobs?key=`, `BROKER_SECRET` + **ส่วนเสริม `nuc_worker_patch.py`**: ซับ `.ass` อัตโนมัติ (Noto Sans Thai) เมื่อ `subtitle_enabled` และ Final QC (ffprobe ภาพ/เสียง + blackdetect + volumedetect) ก่อน Gate 4 | `nuc/nuc_worker.py`, `nuc/nuc_worker_patch.py`, `nuc/requirements.txt`, `nuc/.env.example`, `nuc/README.md` | ✅ เสร็จ |
| 9 | ทดสอบ | `tests/test_autoflow_schemas.py`, `tests/test_nuc_worker.py`, `docs/autoflow/n8n/test/` | ✅ เสร็จ |
| 10 | เฟส 3: n8n workflows (Inbound & Kickoff, Quality Gate & LINE Control, 24/7 CU Watchdog + Error Trigger) ไลบรารีเดียวจาก `src/` (Broker single writer, LINE Flex/postback + `card_rev` + `webhookEventId` dedup, Gemini Paid Tier 1 ฟังเพลง/เขียนบท/Vision QC 4 ด้าน/prompt_override, การ์ด Gate 4 แสดง Final QC) | `docs/autoflow/n8n/` (`workflows/*.json`, `src/`, `build.js`, `README.md`, `test/`) | ✅ เสร็จ |
| 11 | เฟส 4: AutoFlow Background Worker ใน Studio: Broker client (HTTPS + `BROKER_SECRET` HMAC + idempotency key, Broker ล่ม → ไฟล์เหตุการณ์ชื่อไม่ซ้ำใน `_System/events/`), `drive.mount` เฉพาะไฟล์สื่อแบบ `.part` → rename | `studio/autoflow_broker.py` | ✅ เสร็จ |
| 12 | เฟส 4: วนรับงาน Draft 6s (864x480 / 480x864) + Upscale Only, ข้ามช็อตที่ `content_hash` ตรง, heartbeat ทุก 60 วิ, ส่ง `load_s` (model load) / `render_s` / `cu_rate` ให้ Broker บันทึก CU ลง manifest, งาน Manual ได้ GPU ก่อน (GPU lock ร่วม), resume หลัง Studio รีสตาร์ท, ตรวจ storyboard rev + sha256 ที่อนุมัติ | `studio/autoflow_worker.py`, `studio/server.py` (`/api/autoflow`), `studio/jobs.py`, `studio/static/autoflow.js`, `index.html` (ปุ่ม AutoFlow) | ✅ เสร็จ |
| 13 | เฟส 4: MiniMax H3 Ref2VA ตาม `render_frames` (17k+5) + ล้าง VRAM หลังทุกช็อต, prompt = look_bible + ฉาก/`prompt_override` + `Camera:`, VOCAL (`<Audio 1>` จาก Vocal Stem, เนื้อร้องในเครื่องหมายคำพูด, `fully_copy` ผ่าน `MiniMaxH3AddGuide` audio / `reference`), B-ROLL ไม่มีเสียงอ้างอิง | `studio/autoflow_prompt.py`, `studio/workflow_builder.py` (`add_audio_guide`) | ✅ เสร็จ |
| 14 | เฟส 4: Conditional Frame Bridging (`continuous` / `cut` / `match_cut`) เลือกเฟรมคมสุดจาก 5 เฟรมท้ายด้วย Laplacian variance, continuous ติดกัน ≤ 4 ช็อต, ต่อเข้า `MiniMaxH3AddGuide` และ `ref_images` เมื่อ prompt อ้างถึง | `studio/autoflow_prompt.py` | ✅ เสร็จ |
| 15 | เฟส 4: Upscale: SeedVR2 `temporal_overlap` 3 (2–4) + `frames_per_chunk` 4n+1 + `color_correction_method: lab`, FlashVSR 1.1 `AILab_FlashVSR_Advanced` (sageattention + tiling + vae_tiling, ถอยกลับโหนดเดิมได้), สูตร SeedVR2 / FlashVSR / SeedVR2 → FlashVSR / **Smart** (ใช้ได้ทั้ง Manual), ไฟล์กลาง CRF 12, ชื่อจาก ffprobe `_864x480_UP-1080p_FlashVSR1.1.mp4` · schema/validator/n8n รองรับ `smart` | `config/models_registry.yaml`, `studio/workflow_builder.py`, `docs/autoflow/schemas/`, `validate_autoflow.py`, `n8n/src/01_core.js`, `06_parse.js` | ✅ เสร็จ |
| 16 | เฟส 4: Auto-Unassign: คิวว่าง > 10 นาที และทุกโปรเจกต์รอคนอนุมัติ → แจ้ง Broker (`stopping` + `unregister_worker`) → notebook flush Drive + `google.colab.runtime.unassign()` (Studio เป็น subprocess จึงส่งผ่านไฟล์สัญญาณ `/content/.rmb_autoflow_unassign`) | `studio/autoflow_worker.py`, `rmb_video_studio.ipynb` ขั้นที่ 5 (`AUTOFLOW`, `AUTOFLOW_AUTO_UNASSIGN`, Secrets `RMB_BROKER_*`) | ✅ เสร็จ |
| 17 | เฟส 4 ส่วนที่ repo นี้ต้องรองรับ rmb-image-colab / rmb-music-colab: Broker actor `colab_music` (`TOKEN_COLAB_MUSIC` ใช้ได้แค่ `put_ticket` ใบงาน `rmb_music_button` ไม่แนบ base64), role `song_meta` + `music.style_prompt` / `duration_s` ใน inbox_ticket, n8n รอไฟล์ใน `00_Inbox` ซิงก์ครบขนาด (≤ 30 นาที) ก่อนสร้างโปรเจกต์, idempotency key ของ `gen_references` รวม attempts (เจนซ้ำหลังล้มได้), prompt Character Sheet พื้นเทา + ตัวเต็ม + หน้าใกล้ | `state_broker.gs`, `DEPLOY.md`, `inbox_ticket.schema.json`, `n8n/src/04_storyboard.js`, `07_engine.js`, `08_handlers.js`, `SYSTEM_PROMPT.md` | ✅ เสร็จ (PR rmb-image-colab / rmb-music-colab แยก) |
| 18 | Architecture & Stability Audit: ตารางเทียบชื่อฟิลด์ SKILL → Broker → 3 repo → NUC และจุดเสี่ยง 18 ข้อพร้อมวิธีแก้ (แก้ในรอบนี้ 11 ข้อ: attempt ไม่รีเซ็ต/ชื่อไฟล์ไม่ชน, retry เกินเพดานแล้วช็อตค้าง, Drive sync ตรวจขนาดตาม `probe.bytes`, ช็อตไม่มีเสียงทำ FFmpeg ล้ม, Ideogram timeout/429 ค้าง ฯลฯ) | `ARCHITECTURE_AUDIT.md`, `state_broker.gs`, `nuc/nuc_worker.py` | ✅ เสร็จ |
| 19 | จุดเริ่มงานไม่บังคับ: `entry_type` (song_first / script_first / asset_first), `timing_mode` (beat_grid / speech_driven / free_pacing), `shot_type` (VOCAL_SYNC / NATIVE_DIALOGUE / B_ROLL ผสมได้) ใน schema + validator + SKILL.md/SYSTEM_PROMPT + Broker init_shots + n8n (`timingMode()` แทน `m.mode`, ไม่เจน TTS ให้ NATIVE_DIALOGUE) + Colab (ไม่ส่งเสียงอ้างอิงให้ NATIVE_DIALOGUE) + NUC (`trim_head_s` / `trim_tail_s` / `auto_trim_silence`, ผสมเสียง H3 ของ NATIVE_DIALOGUE ตอนต่อไฟล์) | `schemas/*`, `validate_autoflow.py`, `rmb-autoflow-director/SKILL.md` (+zip), `n8n/src/*`, `studio/autoflow_*.py`, `nuc/*` | ✅ เสร็จ |
| 20 | หลายเทค `takes[]` + `selected_take_id`: Broker เพิ่มเทคตอนตัวร่างเสร็จ, retry = rejected (ไฟล์ยังอยู่), action `select_take` / `take_qc`, LINE `เทค 4 2`, อัพสเกล/ต่อไฟล์ใช้เทคที่เลือก | `state_broker.gs` (v1.3.0), `manifest.schema.json`, `n8n/src/06_parse.js`, `08_handlers.js`, `nuc_worker.py` | ✅ เสร็จ |
| 21 | NUC `config.yaml` จุดเดียว (env ทับได้ ความลับอยู่ `.env` เท่านั้น) + Feature Flags ปิดเป็นค่าเริ่มต้น (`enable_auto_silence_trim`, `enable_asr_qc`, `enable_audio_spike_check`) + `nuc/hooks/` (post_render_hooks: `audio_spike_check`, `asr_qc` faster-whisper, ปลั๊กอิน `โมดูล:ฟังก์ชัน`) + งาน `take_qc` | `nuc/config.yaml`, `nuc/hooks/`, `nuc/nuc_worker.py` (2.1.0), `nuc_worker_patch.py` (1.1.0), `requirements.txt` (+pyyaml) | ✅ เสร็จ |
| 22 | **Stability Hotfix (Audit R1–R3, Studio v2.9.1 / worker 1.0.1)**: R1 Auto-Unassign นับงาน Manual ที่ไม่ใช้ GPU เป็น active (🧊 C++ 3D ในคิว CPU, การพิมพ์/คลิกในหน้า Studio เช่นแก้ Storyboard ผ่าน `POST /api/activity` จาก `activity.js` ไม่เกินนาทีละครั้ง) · R2 `comfy.free()` คืนผลจริง (ไม่กลืน error) + `verify=True` ของ AutoFlow เช็ก `/system_stats` ว่า VRAM ว่าง ≥ 60% (`RMB_VRAM_FREE_MIN_RATIO`) ก่อนส่ง `vram_freed` ให้ Broker ล้างไม่ผ่าน → ช็อตคืน `pending_draft` (OOM) · R3 ไฟ AutoFlow ส่ง `action: health` ด้วย body + ลายเซ็น `ts.action.key` ตัวเดียวกับ worker (`autoflow_broker.request_body`) แสดงเวอร์ชัน Broker · ส่วนเสริม: ลบไฟล์ชั่วคราว `outputs/autoflow/` เมื่ออัพสเกลล้ม, ไม่ล้าง VRAM ซ้ำก่อนรอบอัพสเกลที่ 2, `/api/free` ไม่ล้างระหว่าง AutoFlow ถือ GPU, log Draft Mode บอกผลล้าง VRAM จริง | `studio/autoflow.py`, `autoflow_broker.py`, `autoflow_worker.py`, `comfy_client.py`, `jobs.py`, `server.py`, `static/activity.js`, `static/autoflow.js`, `index.html`, `README.md`, `tests/test_autoflow.py`, `tests/test_autoflow_worker.py` | 🟡 IN_REVIEW (PR) |


## Stability Hotfix R1–R3 (รอบนี้)
กติกาที่ผู้ใช้ยืนยัน: ล้าง VRAM ทุกช็อตใช้กับ **ตัวร่าง (Draft) เท่านั้น** ส่วน Final Upscale จะเปลี่ยนเป็น **Batch Upscale** ในรอบถัดไป (เตรียมโครงไว้แล้ว: `AutoflowWorker._upscale_stages()` แยกเป็นหน่วยย่อยของ 1 ช็อต ใช้ซ้ำในลูปแบบรวมรอบได้)

| ข้อ | ปัญหาเดิม | แก้แล้ว |
|---|---|---|
| R1 | Auto-Unassign นับแค่งาน GPU ของ Manual ปิด Colab ได้ระหว่างเรนเดอร์ C++ 3D หรือแก้ Storyboard | `AutoflowWorker.user_activity()` / `idle_start()` นับ `jobs.cpu_current` / `cpu_queue` และ `ctx.activity` (จาก `POST /api/activity`) เวลาว่างเริ่มนับใหม่หลังกิจกรรมล่าสุด · เปิดแท็บทิ้งไว้เฉย ๆ ไม่นับ |
| R2 | `comfy_client.free()` กลืน exception ทุกชนิด `vram_freed` เป็น true เสมอ | `free()` คืน `{ok, error, verified, free_gb, total_gb}` ไม่โยน error (Manual เรียกได้เหมือนเดิม `verify=False`) · AutoFlow ใช้ `verify=True` รอ ≤ 15 วิ ให้ VRAM ว่างกลับ ≥ 60% · ComfyUI ที่ไม่มี `/system_stats` → เชื่อคำสั่ง `/free` (`verified: false`) |
| R3 | ไฟ AutoFlow ส่ง `action: ping` (Broker ไม่รู้จัก) และเซ็น HMAC ทั้ง body ใน header (Broker ไม่ตรวจ) → แดงตลอด | `ping_broker()` ส่ง `health` ผ่าน `request_body()` ตัวเดียวกับ `BrokerClient` (token/ts/sig ใน body) ไม่ส่ง token ใน header · ไม่มี token → ส้ม ไม่ยิง · `UNAUTHORIZED` แนะนำให้ตรวจ token/secret |

ข้อสังเกต R5 (ยังไม่แก้ เป็นไฟล์นอก repo): `autoflow/phase3/state_broker.gs` ในโฟลเดอร์กลางของโปรเจกต์เป็น v1.2.0 แต่ใน repo เป็น v1.3.0 (มี `takes[]`, `select_take`) ให้ deploy จาก `docs/autoflow/broker/state_broker.gs` ใน repo เท่านั้น

### ผลทดสอบรอบ Hotfix
`test_autoflow` 29 · `test_autoflow_worker` 73 · `test_server` 186 · `test_cpp3d` 45 · `test_workflows` 36 · `test_autoflow_schemas` 71 · `test_cu_ledger` 14 · `test_naming` 16 · n8n `test_lib` 62 · Broker sim 95 ผ่านทั้งหมด · `test_nuc_worker` 106 ผ่านบน `main` ก่อนแก้ (ไม่มีไฟล์ `nuc/` เปลี่ยน) · n8n `e2e.js` ต้องมี n8n CLI (ไม่มีในเครื่องทดสอบ ล้มเหมือนกันบน `main`) · ยังไม่ได้ทดสอบบน Colab L4 จริง

## รวม PR #1 กับ Studio v2.5–v2.9 (แก้ conflict 8 ไฟล์ + 5 ไฟล์รอบ v2.8–v2.9)
| ไฟล์ | วิธีรวม |
|---|---|
| `studio/server.py` | import ครบทั้งสองฝั่ง (`workflow_builder`, `userdata`, `cpp3d`) · ชื่อชนกัน: `ctx.autoflow` = ไฟสถานะ Broker/Webhook ของ v2.7 (`studio/autoflow.py`) ส่วน AutoFlow Background Worker ของเฟส 4 เปลี่ยนเป็น `ctx.af_worker` (`/api/autoflow` GET/POST, startup/cleanup) · เริ่ม `cpu_worker` + `cpp3d_probe` และ worker AutoFlow ทั้งคู่ |
| `studio/jobs.py` | `worker()` ถือ `gpu_lock` (AutoFlow worker ปล่อย GPU ระหว่างช็อต งาน Manual ได้ก่อน) แล้วเรียก `_execute()` ของ v2.7 (แถบ Pipeline, cpp3d, สถิติ) |
| `studio/workflow_builder.py` | `build_video_shot` รับทั้ง `guide_audio` (VOCAL fully_copy ของ AutoFlow) และ `control` (V2V Wan VACE) |
| `studio/static/index.html` | โหลด `autoflow.js` (สวิตช์ 🤖 AutoFlow worker) ต่อจากสคริปต์ของ v2.5–v2.7 |
| `rmb_video_studio.ipynb` | ขั้นที่ 5: env ของ AutoFlow worker (`RMB_AUTOFLOW` จากช่องติ๊ก, `RMB_AUTOFLOW_IDLE_MIN`, `RMB_AUTOFLOW_ROOT`) + Secrets `RMB_BROKER_*` / `RMB_WEBHOOK_URL` · แสดงทั้งสถานะ worker, ตัวเฝ้า Auto-Unassign และไฟ AutoFlow |
| `README.md` | ตาราง Secrets: `RMB_BROKER_*` ใช้ร่วมกันทั้ง worker และไฟสถานะ · รายการทดสอบมีทั้ง `test_autoflow_worker.py` และ `test_autoflow.py` |
| `tests/test_autoflow_worker.py` | ใช้ `ctx.af_worker` ตามชื่อใหม่ |
| รอบ v2.8–v2.9: `config/models_registry.yaml` | SeedVR2 คงทั้ง `temporal_overlap` / `frames_per_chunk` / `lab` (AutoFlow) และ `image: true` (Upscale Image) |
| รอบ v2.8–v2.9: `studio/jobs.py` | `_upscale_stages(reg, key, label=None, image=False)` รองรับทั้งสูตร Smart ตามชนิดช็อต และ workflow ภาพนิ่ง · `free_vram_each_shot` ของ Draft Mode อยู่ครบ |
| รอบ v2.8–v2.9: `studio/server.py`, `index.html` | import `is_image` / `image_capable` + `AutoflowWorker` · แถบบนมีทั้งปุ่ม 🤖 AutoFlow และ RAM/VRAM HUD · โหลดสคริปต์ v2.8–v2.9 (`cardots`, `storypro`, `storymode`, `mention`) และ `autoflow.js` |
| `BUILD_STATUS.md` | ไฟล์นี้ · Gemini ฝั่ง n8n = Paid Tier 1 ตามคีย์ที่ใช้งานจริง (ผู้ใช้ยืนยัน) |

### ผลทดสอบหลังรวม
- `test_server` ALL OK (186) · `test_workflows` ALL OK · `test_autoflow` 24 · `test_autoflow_worker` 60 · `test_cpp3d` 45 · `test_naming` 16 · `test_cu_ledger` 14
- `test_autoflow_schemas` 71 · `test_broker_sim.js` 95 · n8n `test_lib.js` 62 · `test_nuc_worker` 106 (ไฟล์ NUC ไม่ถูกแก้ในการรวม)
- Playwright หน้าเว็บที่รวมแล้ว: ไม่มี JS error, ปุ่ม 🤖 AutoFlow + `/api/autoflow` ของ worker, RAM/VRAM HUD และแถบโหมด Storyboard แสดงครบ
- ยังไม่ได้ทดสอบบน Colab L4 / Apps Script จริงหลังรวม


## Studio v2.8–v2.9 ที่รวมเข้ามา
- v2.8 (PR #5): Gemini สำรองรุ่น + แปลสำรอง, จุดสีหัวการ์ด, ลบไฟล์ outputs/refmods 2 สเตป, Upscale Image, Pro Storyboard (Take / Approve / Timeline / รวม MP4 / AI Fix), RAM/VRAM HUD
- v2.9 (PR #6): ไฟ Gemini ตามผลเรียกจริง, ⚡ Draft Mode / 💎 Final Upscale (ล้าง VRAM หลังทุกช็อตใน Draft), `@` Autocomplete + Visual Chips, Take ของ Storyboard บน Drive `story_takes/` รูปแบบ `takes[]`
## สรุปเฟส 1 (Schema v1)
- ไม่แก้โค้ด Studio เดิม (`studio/`, notebook, workflows) โหมด Manual ทำงานเหมือนเดิม
- เวลาทุกช่องนับเป็นเฟรมที่ 24 fps: `trim_frames` 120–175 (เป้าหมาย 144, ช็อตสุดท้าย 24–175), `render_frames` = 17k+5 ที่เล็กที่สุดที่ครอบ (124/141/158/175), ตัวร่าง 864x480 / 480x864, ปิดอัพสเกลในขั้นร่าง, `free_vram_after_each_shot: true` และ `vram_freed` ทุกช็อต (Broker ไม่รับผลที่ไม่ได้ล้าง VRAM)
- Drive `/RMB_AutoFlow/` เป็นศูนย์กลาง n8n (Gemini API Paid Tier 1 ตามคีย์ที่ใช้งานจริง) เป็น stateless, State Broker บน Apps Script เป็นผู้เขียน manifest/คิวคนเดียว, Claude Desktop (Claude Pro) เขียนบทผ่าน MCP ไม่ใช้ Claude API แบบเสียเงิน
- กันงานซ้ำ: idempotency key ทุกคำขอ, `webhookEventId` ของ LINE, `card_rev` บนปุ่ม postback, `content_hash` รายช็อตให้ Colab ข้ามงานที่เคยเรนเดอร์ (ประหยัด CU)

## สรุปเฟส 2 (NUC)
- หั่นเสียง: librosa หาบีต/จุดลงห้อง, พลังงานเสียงร้องรายเฟรม (เลือกแยกเสียงร้องด้วย Demucs ได้), ขอบท่อนจาก Gemini ขยับไปที่จุดลงห้อง แล้ว DP เลือกจุดตัดที่จุดหายใจ/ขอบท่อน ตัดเสียงตรงตัวอย่าง (1 เฟรม = 2000 ตัวอย่างที่ 48 kHz) ไม่มีความคลาดเคลื่อนสะสม
- ต่อคลิป: ตัดด้วยเลขเฟรม, ครอปเต็มเฟรมเป็น 1920x1080 / 2560x1440, dissolve 12 เฟรมที่ไม่ทำให้เวลาเลื่อน, ทิ้งเสียง H3 แล้ววางเสียงมาสเตอร์ไฟล์เดียว, x264 CRF 17 slow +faststart AAC 320k เข้ารหัสครั้งเดียว
- ไม่เก็บไฟล์บน NAS: ทำงานในดิสก์ของ NUC แล้วเขียน Drive แบบ `.part` + เปลี่ยนชื่อ

## สรุปเฟส 3 (n8n) + Director skill
- n8n เป็น control loop ที่ทำซ้ำได้: `advance(pid)` ถือ try_lock ของ Broker, หางาน NUC จาก idempotency key, ไม่มี Wait node, การ์ดส่งหลัง `mark_card_sent` (ล้มเหลวคืน Gate เป็น not_started)
- Schema เพิ่มฟิลด์ไม่บังคับ (ไฟล์เดิมยังผ่าน): storyboard `subtitle_enabled`, `look_bible`, shot `camera_movement` / `prompt_override` / `subtitle_text`; manifest `settings.subtitle_enabled`, `final.subtitles_path`, `final_qc`, shot `prompt_override` / `camera_movement`, grid flag `aspect`, gate args `prompt_overrides`; active_queue params `prompt_overrides` / `subtitle_enabled`; ticket `subtitle_enabled`
- validator ใหม่: prompt ต้องขึ้นต้นด้วย `look_bible.style_lock_en`, เตือน camera_movement ซ้ำใน prompt, เตือนช็อตลิปซิงก์ไม่มีคำในเครื่องหมายคำพูด, แท็กใน prompt_override ต้องตรง refs
- AIhubSkill อ่านเฉพาะ README, AGENTS และ skill 3 ตัว (vocal-lipsync-reel, bright-family-story-reel, cinematic-3d-tech-story) ไม่ได้คัดลอกโค้ดหรือไฟล์มา

## สรุปเฟส 4 (rmb-video-colab)
- โหมด Manual ไม่เปลี่ยนพฤติกรรม: AutoFlow ปิดเป็นค่าเริ่มต้น, งาน Manual ได้ GPU ก่อน (worker พักระหว่างช็อต), ถ้า ComfyUI ไม่มีโหนด `AILab_FlashVSR_Advanced` ใช้ `AILab_FlashVSR` เดิม
- Colab อ่านสถานะผ่าน Broker (`get_manifest`) เท่านั้น อ่าน Drive เฉพาะ storyboard (ตรวจ rev + sha256) และไฟล์สื่อ
- `BROKER_SECRET` ของ Colab ใช้ได้แล้ว (ข้อจำกัดใน DEPLOY.md เดิมหมดไป)
- H3 ref slot ต้องต่อกัน: `renumber_refs` เรียง `<Picture n>` ใหม่ และเฟรมเชื่อมได้ช่องถัดไป
- ยังไม่ได้ทดสอบบน Colab L4 + Apps Script จริง: ชื่อ input ของ `AILab_FlashVSR_Advanced` อ้างอิงจาก 1038lab/ComfyUI-FlashVSR (ถ้าไม่ตรง Studio ถอยไปโหนดเดิม)

## ผลทดสอบ (รอบ Architecture Audit · ยืดหยุ่น + เสถียร)
- `tests/test_autoflow_schemas.py` ALL OK (71) · validator ตัวอย่าง ERROR 0 / WARN 0 (ตัวอย่างมี entry_type/timing_mode/shot_type, takes[], ช็อต NATIVE_DIALOGUE)
- `test_broker_sim.js` ALL OK (95): takes[], ชื่อไฟล์ attempt เก่าถูกปฏิเสธ, select_take, take_qc, retry ขยายเพดาน, init_shots force เก็บเทค
- `tests/test_nuc_worker.py` ALL OK (106): config.yaml + env ทับ + ความลับใน yaml ไม่ถูกอ่าน, ตัดความเงียบ (flag ปิด/เปิด, trim_head_s), audio spike, ASR เทียบบท, ปลั๊กอิน/hook ล้มไม่ทำงานหลักล้ม, final_qc.hooks ผ่าน schema, ต่อไฟล์ใช้เทคที่เลือก + ช็อตไม่มีเสียง + ผสมเสียง NATIVE_DIALOGUE, take_qc
- `tests/test_autoflow_worker.py` ALL OK (60) (NATIVE_DIALOGUE ไม่ส่งเสียงอ้างอิง, retry ได้เทคใหม่ไฟล์เก่ายังอยู่) · `tests/test_server.py` ALL OK (108) · `test_workflows.py` ALL OK · `test_naming.py` (16) · `test_cu_ledger.py` (14): โหมด Manual ไม่เปลี่ยน
- n8n `test_lib.js` ALL OK (62) · `e2e.js` E2E ALL OK (52) บน n8n จริง + NUC จริง

## ผลทดสอบ (รอบล่าสุด · เฟส 4)
- รอบเพิ่ม image/music: `test_broker_sim.js` ALL OK (83) รวม colab_music, n8n `test_lib.js` ALL OK (59) รวมรอไฟล์ 00_Inbox, `test_autoflow_schemas.py` ALL OK (60), validator ตัวอย่าง ERROR 0 / WARN 0
- `tests/test_autoflow_worker.py` ALL OK (58): BrokerClient (302 echo, HMAC, BUSY retry, outbox ชื่อไม่ซ้ำ, `.part`), Laplacian 5 เฟรมท้าย, bridge plan, render 6 ช็อต (length = render_frames, `/free` หลังทุกช็อต, prompt, VOCAL fully_copy/reference, B-ROLL, bridging + ref_images), content_hash resume, storyboard sha ไม่ตรง, ช็อตล้ม, lease_lost, Upscale Smart/SeedVR2 → FlashVSR + ชื่อไฟล์ + CRF 12 + fallback, Manual ก่อน, Auto-Unassign
- `tests/test_server.py` ALL OK (108) · `tests/test_workflows.py` ALL OK · `tests/test_naming.py` ALL OK (16) · `tests/test_cu_ledger.py` ALL OK (14): โหมด Manual ผ่านครบ (+ SeedVR2 overlap, FlashVSR Advanced, fallback, `/api/autoflow`)
- `tests/test_autoflow_schemas.py` ALL OK (60) · validator ตัวอย่าง ERROR 0 / WARN 0 · `test_broker_sim.js` ALL OK (78) · `tests/test_nuc_worker.py` ALL OK (85) · n8n `test_lib.js` ALL OK (57) หลัง build ใหม่
- ไม่ได้รัน n8n E2E ซ้ำ (แก้ n8n แค่เพิ่มคำสั่ง/สูตร `smart` ซึ่ง test_lib ครอบแล้ว)

## ผลทดสอบเฟส 3
- `tests/test_autoflow_schemas.py` ALL OK (60) · ตัวอย่างผ่าน validator ERROR 0 / WARN 0
- `node docs/autoflow/broker/test_broker_sim.js` ALL OK (78) รวม BROKER_SECRET (ไม่มีลายเซ็น / ลายเซ็นเก่า / ลายเซ็นของ action อื่น ถูกปฏิเสธ) และ retry พร้อม prompt_override
- `tests/test_nuc_worker.py` ALL OK (85) รวม Final QC หลังต่อไฟล์, จับภาพดำ 3 วิ + เสียงเงียบ, ซับจากเนื้อร้องไม่ซ้อนกัน, ฝังซับในการเข้ารหัสรอบเดียวโดยจำนวนเฟรมไม่เปลี่ยน
- `node docs/autoflow/n8n/test/test_lib.js` ALL OK (57) · `node docs/autoflow/n8n/test/e2e.js` E2E ALL OK (52) บน n8n 2.50.11 จริง + NUC จริง: LINE ส่งเพลง → `/mv ... ซับ` → Gate 1–4, edit_sb, การ์ดเก่า, event ซ้ำ, retry พร้อมหมายเหตุ (prompt_override), upscale, ต่อไฟล์ + ซับ + Final QC, ส่งงาน, Watchdog, Error Trigger, Broker เปิด BROKER_SECRET (รอบแรกค้างที่ Gate 1 หนึ่งครั้งโดยไม่ทราบสาเหตุ รอบถัดไปผ่านครบ)

## ผลทดสอบเฟส 1–2 (เดิม)
- `tests/test_autoflow_schemas.py` ALL OK (60): schema ถูกต้อง, ตัวอย่างผ่าน ERROR 0 / WARN 0, กรณีผิด (กริดเฟรม, continuous, lease, history, dedup, CU, probe, content_hash ฯลฯ) ถูกจับได้
- `node docs/autoflow/broker/test_broker_sim.js` ALL OK (44): จำลอง DriveApp บนสำเนาตัวอย่าง ไล่ทุก action แล้วตรวจไฟล์ผลลัพธ์ด้วย validator
- `tests/test_nuc_worker.py` ALL OK (71): เพลงสังเคราะห์ 121.625 วินาที หั่นได้ 2919 เฟรมต่อกลับตรงทุกตัวอย่าง, ตาราง 3x3 ทุกหน้า < 500KB, Image Proxy (ลายเซ็นผิด/หมดอายุ/path นอกขอบเขต), HMAC + idempotency, ต่อคลิป 1920x1080 ทุกช็อตตรงเฟรมรวมจุด dissolve, เสียงมาสเตอร์แทนเสียง H3, ละครวางเสียงพากย์ตามช่อง, outbox เมื่อ Broker ล่ม (ffmpeg 6.1.1, Python 3.13 บน Linux)
- ยังไม่ได้ทดสอบบน Windows NUC, Drive for desktop, Apps Script และ Cloudflare Tunnel จริง
- ไม่ได้รัน test ของ Studio ซ้ำ เพราะไม่มีไฟล์โค้ด Studio เปลี่ยน
