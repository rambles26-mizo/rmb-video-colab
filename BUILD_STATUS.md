# BUILD_STATUS

**สถานะ: 🟡 IN_REVIEW · Studio v2.30.0 = เฟส 1 ของงานออกแบบใหม่ที่อนุมัติแล้ว: หน้า Video / Image ของ v3 เป็น 2 คอลัมน์ (แผงควบคุมซ้าย 356px · เวทีพรีวิวขวา) + แถบบนแถวเดียว (VRAM + จุด Live) + เวลาแยกขั้น Load → Encode → Sample → Decode → Save จาก backend · Classic ไม่เปลี่ยน · ถัดไป: เฟส 2 Clone Side-by-Side · เฟส 3 ลบ 2 ทางเลือก + Undo · เฟส 4 Drama / Storyboard · เฟส 5 Face Swap · P7 ย้าย Drive เสร็จแล้ว 18 ธ.ค. · ยังไม่ได้ทดสอบเรนเดอร์บน Colab L4 จริง**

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
| 22 | **Stability Hotfix (Audit R1–R3, Studio v2.9.1 / worker 1.0.1)**: R1 Auto-Unassign นับงาน Manual ที่ไม่ใช้ GPU เป็น active (🧊 C++ 3D ในคิว CPU, การพิมพ์/คลิกในหน้า Studio เช่นแก้ Storyboard ผ่าน `POST /api/activity` จาก `activity.js` ไม่เกินนาทีละครั้ง) · R2 `comfy.free()` คืนผลจริง (ไม่กลืน error) + `verify=True` ของ AutoFlow เช็ก `/system_stats` ว่า VRAM ว่าง ≥ 60% (`RMB_VRAM_FREE_MIN_RATIO`) ก่อนส่ง `vram_freed` ให้ Broker ล้างไม่ผ่าน → ช็อตคืน `pending_draft` (OOM) · R3 ไฟ AutoFlow ส่ง `action: health` ด้วย body + ลายเซ็น `ts.action.key` ตัวเดียวกับ worker (`autoflow_broker.request_body`) แสดงเวอร์ชัน Broker · ส่วนเสริม: ลบไฟล์ชั่วคราว `outputs/autoflow/` เมื่ออัพสเกลล้ม, ไม่ล้าง VRAM ซ้ำก่อนรอบอัพสเกลที่ 2, `/api/free` ไม่ล้างระหว่าง AutoFlow ถือ GPU, log Draft Mode บอกผลล้าง VRAM จริง | `studio/autoflow.py`, `autoflow_broker.py`, `autoflow_worker.py`, `comfy_client.py`, `jobs.py`, `server.py`, `static/activity.js`, `static/autoflow.js`, `index.html`, `README.md`, `tests/test_autoflow.py`, `tests/test_autoflow_worker.py` | ✅ merge แล้ว (PR #9 `71a00e9`) |
| 24 | **เพลง `from_music/` + เมนู @ + ลำดับคิว (Studio v2.9.2 / worker 1.1.1 / Broker v1.4.0)**: Studio สแกนเพลงจาก `refmods/from_music/` (มาตรฐานเดียวกับ `from_image/`) แสดงในเมนู `@` เป็น `<Audio N>` · คัดลอกเพลงเดิมจาก `RMB_Video_Source/audio/` ครั้งเดียวต่อไฟล์ ไม่ลบต้นฉบับ · เมนู `@` ดึงรายการใหม่เอง (ไม่ต้องรีเฟรชหน้า) · ชื่อซ้ำต่างโฟลเดอร์ได้ชื่อโฟลเดอร์นำหน้า · Broker `claim` เรียง priority หลัง aging → upscale ก่อนเมื่อเท่ากัน → created_at, action `queue_order` · สัญญาฝั่ง rmb-music-colab | `studio/music_bridge.py`, `studio/server.py`, `studio/static/mention.js`, `dashboard.js`, `style.css`, `studio/autoflow_worker.py`, `docs/autoflow/broker/state_broker.gs`, `DEPLOY.md`, `test_broker_sim.js`, `schemas/active_queue.schema.json`, `docs/MUSIC_HANDOFF.md`, `README.md`, `docs/autoflow/README.md`, `tests/test_music_bridge.py`, `tests/test_server.py`, `tests/test_autoflow_worker.py` | ✅ merge แล้ว (PR #11) |
| 23 | **Batch Upscale (worker 1.1.0)**: ล้าง VRAM ทุกช็อตเฉพาะตัวร่าง · อัพสเกลโหลดโมเดลรอบละครั้งต่อชุด (≤ 8 ช็อต: SeedVR2 ทุกช็อต → `/free` → FlashVSR 1.1 ทุกช็อต → `/free`) · Smart + ช็อตเด่น `upscale_hero` → SeedVR2 → FlashVSR 2K · SeedVR2 overlap 3 / lab / ไฟล์กลาง CRF 12 คงเดิม · รอบ 2 ล้ม → fallback ไฟล์รอบก่อน (done + เหตุผลใน history) · รอบแรกล้ม → `pending_upscale` · OOM ช็อตเดียวไม่ล้มทั้งคิว · Broker v1.3.1 `heartbeat` รับ `shot_ids` / ตอบ `lost_shot_ids` · ส่วนเสริม Manual: ไฟล์กลาง CRF 12 ของสูตร 2 ต่อ, ล้าง VRAM หลังช็อตอัพสเกลล้ม, ป้ายเตือนความยาวช็อตนอก 5–8 วิ (สูงสุด 10) | `studio/autoflow_worker.py`, `workflow_builder.py`, `jobs.py`, `static/app.js`, `static/style.css`, `config/models_registry.yaml`, `docs/autoflow/broker/state_broker.gs`, `DEPLOY.md`, `test_broker_sim.js`, `schemas/storyboard.schema.json`, `README.md`, `docs/autoflow/README.md`, `tests/test_autoflow_worker.py`, `tests/test_server.py` | ✅ merge แล้ว (PR #10) |
| 25 | **Unified Shell เฟส 1 (Studio v2.10.0)**: เมนูซ้ายบนจอ PC (≥ 1181px) + หน้า 🏠 Home จาก Studio Registry `config/studios.yaml` (+ `WORK_DIR/studios.local.yaml`, ลิงก์ Colab แยกผ่าน `url_env`) · ทุกเมนูชี้หน้าเดิม (setView / toolsSub / setInMode) · แถบบน `RMB Studio v2.10.0` + 💾 free_gb + 🧩 Models · ปุ่มกลับแท็บแบบเดิม · มือถือใช้แท็บบนเหมือนเดิม | `config/studios.yaml`, `studio/studios.py`, `studio/server.py` (`GET /api/studios`), `studio/static/shell.js`, `index.html`, `style.css`, `app.js` (view `home`, Alt+H), `flow.js` (`RMB.curInMode`), `README.md`, `tests/test_studios.py`, `tests/test_server.py` | ✅ merge แล้ว (PR #12) |
| 26 | **Unified Shell เฟส 2d · ⇆ Before/After (Studio v2.10.1)**: หน้าต่างเทียบไฟล์อัพสเกลกับต้นฉบับ ลากเส้นแบ่งได้ วิดีโอเล่น/หยุด/กรอพร้อมกัน · ทางเข้า: คลังผลงาน (การ์ดงาน + ไฟล์ `_UP-`), รายการไฟล์หน้า Upscale, ปุ่มใต้จอผลลัพธ์ · `GET /api/compare` หา Before จากประวัติงานก่อน แล้วจากชื่อไฟล์ (`naming.source_stems`) อ่านอย่างเดียว | `studio/server.py`, `studio/naming.py`, `studio/static/compare.js`, `gallery.js`, `upscale.js`, `index.html`, `style.css`, `tests/test_server.py`, `tests/test_naming.py` | ✅ merge แล้ว (PR #13) |
| 27 | **ไอคอนเส้นบาง + ธีม Dark Neon (Studio v2.11.0)**: `icons.js` แทน emoji ที่อยู่คู่กับปุ่ม/ฟังก์ชัน/คำอธิบายด้วย SVG เส้นบาง 1.6 ปลายมน (วาดเอง 60+ ไอคอน) ตอนโหลดและเมื่อข้อความเปลี่ยน · `theme-neon.css` (Design Tokens แยกไฟล์) นีออนชมพู→ม่วง→น้ำเงิน→แดงเฉพาะพื้นหลัง + แถบบน, กล่องงานเป็น Darkroom Glass `#11121a`–`#161822`, ปุ่มหลักไม่เรืองฟุ้ง · ธีมสว่างไม่เปลี่ยน · ถอดกลับ = ลบ 2 บรรทัดใน index.html หรือ `localStorage.rmbIcons="emoji"` | `studio/static/icons.js`, `theme-neon.css`, `index.html`, `app.js` (theme-color), `server.py` (UI_VERSION), `tests/test_server.py` | ✅ merge แล้ว (PR #13) |
| 28 | **Unified Shell เฟส 2a · แท็บย่อย Drama (Studio v2.12.0)**: หน้าสตอรี่บอร์ดแบ่งเป็น 📜 บท > 👤 ตัวละคร > 🎬 ฉาก > 🎞 Storyboard & VDO > ⏱ Timeline (+ ☰ ทั้งหมด = หน้าเดียวแบบเดิม) โดยย้ายการ์ดเดิมเข้าแท็บด้วย `data-st` ไม่เขียนใหม่ · แผงขวา (โมเดล, แถบเรนเดอร์, คีย์ลัด) แสดงทุกแท็บ · ตัวละคร = โปรไฟล์ `/api/characters` + ภาพ `refmods/from_image/` (ใส่ในช็อต / ตั้งเป็นภาพหลัก) · ฉาก = สรุป S01, S02 … · Timeline มีช่องดูคลิป · ไม่มี API ใหม่ | `studio/static/storytabs.js` (ใหม่), `index.html`, `style.css`, `theme-neon.css`, `storypro.js` (`RMB.storyInfo`, คลิกคลิป), `app.js` / `flow.js` (สลับแท็บหลังแตกบท), `server.py` (UI_VERSION), `README.md`, `tests/test_server.py` | ✅ merge แล้ว (PR #14) |
| 29 | **Unified Shell เฟส 2c · Shot Editor (Studio v2.13.0)**: การ์ดช็อตในแท็บ Storyboard & VDO เป็นการ์ดละแถว คอลัมน์ขวา = Preview วิดีโอของ Take ปัจจุบัน (ยังไม่เรนเดอร์ = ภาพเริ่ม/ภาพตัวละครจาง) + ปุ่มเรนเดอร์ใหญ่ (กดปุ่ม `.sp-new` เดิม) + 🎥 ท่ากล้อง + ⇆ เทียบเมื่อมีไฟล์อัพสเกล · แถวภาพตัวละครที่ Prompt อ้างถึง (`<Picture N>`) + ภาพเริ่มช็อต ใต้ Prompt · หน้าต่าง 🎥 Camera Templates ค้นหาได้ แบ่งหมวด ใช้คีย์ลัด Prompt ชุดเดิม (นับสถิติการใช้เหมือนเดิม) · ปุ่ม ☰ ตาราง (เดิม) กลับเป็นแบบ v2.12 · ไม่มี API ใหม่ | `studio/static/shoteditor.js` (ใหม่), `index.html` (`#seViewSeg`, `#camModal`), `style.css`, `manage.js` (`RMB.Chips.list/pick`), `storypro.js` (เรียก `RMB.shotEditorPaint`), `server.py` (UI_VERSION), `README.md`, `tests/test_server.py` | ✅ merge แล้ว (PR #15) |
| 30 | **Unified Shell เฟส 2b · Character Sheet (Studio v2.14.0)**: หน้าต่างต่อ 1 ตัวละคร (ปุ่ม 📋 Sheet ในแท็บ 👤 ตัวละคร) ซ้าย = คำบรรยาย (แก้/✨ บรรยายจากภาพ/💾) · กลาง = ภาพโปรไฟล์ · ขวา = Front / Back / Side / Face + Sheet (แผ่นรวม) · ภาพมุมหาอัตโนมัติจากชื่อไฟล์ใน `refmods/` (เน้น `from_image/<ชื่อ>_front.png` จาก rmb-image-colab) · เลือกเอง / ⬆ อัปโหลด / ล้าง ต่อมุม · ＋ ใส่ในช็อต · 🎨 เจน 4 มุม = ทางเลือก เปิดหน้าสร้างงานด้วย preset `h3_image_turnaround` · `studio_characters.json` มีฟิลด์ `views` ไม่บังคับ (ไฟล์เก่าอ่านได้, ฟอร์มเดิมไม่ลบ views) · `POST /api/characters/{name}/views` | `studio/charsheet.py` (ใหม่), `studio/server.py` (`/api/characters*`, UI_VERSION), `studio/static/charsheet.js` (ใหม่), `storytabs.js`, `index.html` (`#chsModal`), `style.css`, `README.md`, `tests/test_charsheet.py` (ใหม่), `tests/test_server.py` | ✅ merge แล้ว (PR #16) |
| 31 | **Unified Shell เฟส 3a · Mini-Timeline (Studio v2.15.0)**: แท็บ ⏱ Timeline มี 4 แทร็ก 🎞 Video (Take ปัจจุบัน = ชุดเดียวกับรวม MP4) / 🎙 Voice / 🎵 BGM (`<Audio N>` ที่ Prompt อ้างถึง, `from_music/` = BGM) / 💬 Subtitle (บทพูดในเครื่องหมายคำพูด) แบบอ่านอย่างเดียว · ลากคลิปหรือ ‹ › เพื่อเรียงลำดับ (= ย้ายช็อตใน Storyboard) · Trim In/Out ต่อคลิป เก็บใน Take (`take.trim`) แล้วส่ง `trims` ไปกับ `/api/story/concat` เดิม · ไม่มี Trim = คำขอและผลเหมือนเดิม | `studio/server.py` (`concat_trims`, `/api/story/concat` รับ `trims` ไม่บังคับ, UI_VERSION), `studio/static/minitimeline.js` (ใหม่), `storypro.js` (ส่ง trims), `storytabs.js`, `icons.js` (💬), `index.html` (`#mtl`), `style.css`, `README.md`, `tests/test_server.py` | ✅ merge แล้ว (PR #17) |
| 32 | **Unified Shell เฟส 3b · ลิงก์ Colab ผ่าน Drive (Studio v2.16.0)**: สตูดิโอภายนอก (เช่น 🎵 Music) อ่านไฟล์แจ้งลิงก์ `/RMB_AutoFlow/_System/studios/<id>.json` `{id, url, state, updated_at, ttl_s}` ที่ Colab ของสตูดิโอนั้นเขียนเอง → ลิงก์ขึ้นเองในเมนูซ้าย/การ์ด Home พร้อมไฟ 🟢 เปิดอยู่ / 🟡 เงียบ (เกิน TTL) / ⚪ ปิด · ลำดับ `url_env` (Secret) > ไฟล์แจ้งลิงก์ที่ยังสด > `url` · หน้าเว็บโหลดสถานะใหม่ทุก 60 วิ | `studio/studios.py` (`read_beacons`, `validate`/`load`), `studio/static/shell.js`, `style.css`, `config/studios.yaml` (ฟิลด์ `beacon`), `studio/server.py` (UI_VERSION), `README.md`, `tests/test_studios.py`, `tests/test_server.py` | 🟡 IN_REVIEW (PR) |
| 33 | **Automate Flow PR A · `job_manifest.json` (ไฟล์ใหม่)**: schema 1.0 (mode `local_auto` / `cross_colab`, options, assets `refmods/from_image/` / `from_music/`, shots, webhooks, output, checkpoints) + ตรวจ + บันทึก atomic ใต้ไฟล์ล็อก + สถานะรายช็อต + Resume | `studio/pipeline_manifest.py`, `tests/test_pipeline_manifest.py` | ✅ เสร็จ (PR #19) |
| 34 | **Automate Flow PR B · ตัวคุมลำดับ + `/api/pipeline/*`**: Import Ref → Render Draft (1 ช็อต/งาน, Draft Mode) → อนุมัติ (`auto_approve`) → Batch Upscale → Concat MP4 (+ ผสมเพลง) ผ่าน API เดิมทาง HTTP, Resume / ลองใหม่เฉพาะช็อตที่ล้ม / ยกเลิก | `studio/pipeline_runner.py`, `studio/server.py` (`/api/pipeline/*`), `tests/test_pipeline_runner.py` | ✅ เสร็จ (PR #20) |
| 35 | **Automate Flow PR C · หน้าเว็บ (Studio v2.17.0)**: แท็บ ▶ Automate Flow ใน ✨ เครื่องมือเสริม: รายการ pipeline บน Drive, เลือกไฟล์ manifest, สลับโหมด, `auto_approve`, ▶ Run Full Pipeline, แถบความคืบหน้ารายช็อต, ✅/🔄 รายช็อต + อนุมัติทั้งหมด, ⏹ หยุด, เปิด Final MP4 | `studio/static/pipeline.js`, `index.html`, `tabs.js`, `style.css`, `server.py` (`/options`), `tests/test_pipeline_ui.py` + `pipeline_ui.spec.js` | ✅ เสร็จ (PR #21) |
| 36 | **Automate Flow PR D · webhook n8n / LINE OA**: `on_event` → JSON ไป `on_step_done` / `on_pipeline_done` / `on_error` เฉพาะ cross_colab, non-blocking (คิวเดียวเรียงลำดับ), timeout + retry 2 ครั้ง, idempotency key, HMAC ไม่บังคับ, ล้ม = log เตือน ไม่หยุด pipeline | `studio/pipeline_webhook.py`, `studio/server.py` (ผูก webhook), `rmb_video_studio.ipynb` (ส่ง Secret 2 ตัว), `tests/test_pipeline_webhook.py`, `docs/autoflow/n8n_pipeline/` | ✅ เสร็จ (PR #22) |
| 37 | **Automate Flow · การ์ดอัปโหลด Manifest (Studio v2.17.1)**: ไอคอน SVG เส้นบางในป้ายเรืองจาง, ป้าย "อัปโหลด Manifest (.json)" + "ลากไฟล์มาวาง หรือคลิกเพื่อเลือกไฟล์", hover / ลากไฟล์ = ขอบไล่สีม่วง→น้ำเงิน, ลากไฟล์มาวางได้, Enter / Space เปิดตัวเลือกไฟล์, แถวท้าย: schema 1.0 + พาธเต็ม (ตัดซ้ายเมื่อล้น) + ปุ่มคัดลอก + ทูลทิป ⓘ | `studio/static/index.html`, `pipeline.js`, `style.css`, `studio/server.py` (`UI_VERSION`), `tests/pipeline_ui.spec.js` | 🟡 รอรีวิว |
| 38 | **RMB Studio v3 · P0 Foundations (Studio v2.18.0)**: `static/v3/tokens.css` สีประจำ 6 หมวด + สีประจำเครื่องมือ + สีสถานะ + มุมโค้ง/ตัวอักษร (Classic ไม่เปลี่ยนหน้าตา) · ไอคอน 2 โทนใน `icons.js` (ชั้น `.i-fill` สี `--ac` เฉพาะโหมด v3, `RMB.icons.duo()` / `cat`) · `v3/store.js` (get / set / patch / subscribe / select / transaction · slice session, system, cu, jobs, projects, assets, studios, logs) อ่านสถานะจาก `/ws/live` เดิม + `/api/jobs` ทุก 10 วิ แท็บผู้นำเดียว (Web Locks + BroadcastChannel) · `v3/router.js` 17 route `#/create/video?p=<project>` ↔ `setView` / `toolsSub` / `setInMode` / `storySub` เดิม (เฉพาะโหมด v3) · สวิตช์ ⚙ ตั้งค่า > 🎨 หน้าตา หรือ `?ui=v3` / `?ui=classic` · ไม่มี API ใหม่ | `studio/static/v3/{tokens.css,store.js,router.js,boot.js}`, `icons.js`, `index.html`, `studio/server.py` (`UI_VERSION`), `tests/ui_v3_unit.mjs`, `tests/ui_v3.spec.js`, `tests/test_ui_v3.py`, `README.md` | ✅ merge แล้ว (PR #24) |
| 39 | **RMB Studio v3 · P1 Shell (Studio v2.19.0)** เฉพาะโหมด v3: แถบบน = จุดไฟ 5 ดวง (GPU / VRAM / RAM / Drive / AutoFlow · ทูลทิปค่าจริง · คลิก VRAM = เคลียร์ VRAM เดิม) + TH/EN (ป้ายของ Shell v3) + ปุ่ม Ctrl/⌘ K · ซ่อน ticker / ไฟสถานะ / free_gb / RAM-VRAM HUD เดิม (ยังอยู่ใน DOM) · แถวที่ 2 (`#pipe`) = เลือกโปรเจกต์ (Automate Flow จาก `/api/pipeline`, AutoFlow จาก `/api/autoflow`, Storyboard ในหน้า) + ขั้น 1–5 (วางแผน / ภาพ-เสียงอ้างอิง / ตัวร่าง / อัพสเกล / ไฟล์จบ · กำลังทำ = กะพริบ, รอคุณตรวจ = เหลือง, ล้ม = แดง · คลิก = ไปหน้าที่เกี่ยว) แทนขั้นงานเรนเดอร์เดิม (ความคืบหน้า / ETA เดิมยังอยู่) · เมนูซ้าย 6 หมวด 17 หน้า ไอคอน 2 โทนสีประจำหมวด (`#snList` เดิมซ่อน, เปิดเสมอบนจอกว้าง) · แถบล่างมือถือ ≤ 1180px 6 หมวด + แผ่นรายการ · ส่วนเพิ่ม: Command Palette (หน้า / โปรเจกต์ / คำสั่ง · ค้นไทย-อังกฤษ) และป้าย "เชื่อมต่อ Colab ไม่ได้ / ComfyUI ไม่ตอบ / ต่อได้อีกครั้ง" · `studios.yaml` เพิ่ม `categories` (6 หมวด + สี) และ `cat` / `color` ต่อรายการ (ไม่บังคับ, Classic ไม่ใช้) | `studio/static/v3/{shell.js,shell.css,i18n.js,store.js,router.js,boot.js}`, `index.html`, `config/studios.yaml`, `studio/studios.py`, `studio/server.py` (`UI_VERSION`), `tests/ui_v3_unit.mjs`, `tests/ui_v3.spec.js`, `tests/test_studios.py`, `README.md` | ✅ merge แล้ว (PR #25) |
| 40 | **RMB Studio v3 · P2 Workspaces + ด่านอัปสเกล (Studio v2.20.0)** · Backend: `POST /api/pipeline/{pid}/run` รับ `{"end_to_end": bool}` (false = Render Drafts หยุดรอตรวจ · true = อนุมัติเอง → อัพสเกล → รวม MP4 · ไม่ส่ง = ตาม `auto_approve` เดิม) · ใหม่ `POST /api/pipeline/{pid}/upscale` `{"shots"?: [...]}` อนุมัติช็อตที่ส่งมาแล้วอัพสเกลเฉพาะช็อต approved (Batch Upscale เดิม) · ช็อตที่เหลือยังรอตรวจ · ครบทุกช็อต → รวม MP4 → done (`PipelineRunner.run(pid, upscale_only=True)`) · `/api/jobs` เพิ่มฟิลด์ `pipeline_id` / `upscale` · หน้า Automate Flow (ทั้ง Classic และ v3): สวิตช์ auto_approve → ปุ่ม ▶ Render Drafts (หลัก) + ⏩ Run End-to-End · ปุ่ม ⬆ รายช็อต + ⬆ อัพสเกลที่อนุมัติ (n) · v3: แถบ Workspace ใต้แถวขั้น 1–5 (ไอคอนหมวด + ชื่อ + คำอธิบาย + จำนวนงานกำลังทำ / ล้ม) และแถบผลงานแยกหมวด (Video / Image / Upscale / 3D / Automate Flow · ใหม่สุดก่อน 18 ใบ · ชิป source เช่น i2v, up-sv2-fvsr + res 480p / 1080p / 2K / 4K · การ์ดสถานะรอคิว / กำลังทำ % / ล้ม · คลิก = เปิดในจอพรีวิวเดิม) · หน้า Video ซ่อนโหมด Prompt → Image, หน้า Image โชว์เฉพาะ p2i | `studio/pipeline_runner.py`, `studio/server.py` (`UI_VERSION`, `/run`, `/upscale`), `studio/jobs.py`, `studio/static/{pipeline.js,index.html,style.css,app.js}`, `studio/static/v3/{workspace.js,workspace.css,parts/outputs.js,i18n.js,boot.js}`, `tests/test_pipeline_runner.py`, `tests/pipeline_ui.spec.js`, `tests/ui_v3_unit.mjs`, `tests/ui_v3.spec.js`, `README.md` | ✅ merge แล้ว (PR #26) |
| 41 | **RMB Studio v3 · P3 Command Center (Studio v2.21.0)** · ใหม่ `studio/overview.py` + `GET /api/overview` (อ่านอย่างเดียว ไม่เขียนไฟล์ ไม่เรียก Broker): Automate Flow ทุกตัว + กล่องรออนุมัติ (ช็อต draft_done / approved ที่มีตัวร่าง) · โปรเจกต์ AutoFlow จาก `<RMB_AutoFlow>/Projects/*/manifest.json` (ใหม่สุด 30 ตัว) ใช้ `stage` จริง → ขั้น 1–5 (Gate = รอคุณตรวจ · paused / failed / cancelled ใช้ขั้นก่อนหน้า) + สถานะ Gate + จำนวนช็อตตามสถานะ · สรุปคิวงาน · Shell v3 ใช้ `/api/overview` แทน 2 API เดิม (Studio เก่า = ถอยไปใช้แบบเดิม) และรีเฟรชทุก 10 วิเมื่ออยู่หน้า Home · หน้า Home โหมด v3: กล่องรออนุมัติ (วิดีโอตัวร่าง + ✅ อนุมัติ / ↻ วาดใหม่ (ไม่ลบไฟล์เดิม) / ⬆ อัพสเกลรายช็อต · ⬆ อัพสเกลที่อนุมัติ · อนุมัติ + อัพสเกลทั้งหมด · AutoFlow ใน Gate แสดงสถานะ + ปุ่มไปหน้าคิว เพราะตอบผ่าน LINE OA) · การ์ดโปรเจกต์ (ขั้น 1–5 สีตามสถานะ + แถบความคืบหน้า + ไปต่อ) · ถาดคิวงาน 8 งานล่าสุด · การ์ดสตูดิโอเดิมยังอยู่ด้านล่าง | `studio/overview.py`, `studio/server.py` (`UI_VERSION`, `/api/overview`), `studio/static/v3/{pages/home.js,home.css,store.js,shell.js,i18n.js,boot.js}`, `studio/static/index.html`, `tests/test_overview.py`, `tests/test_pipeline_runner.py`, `tests/ui_v3_unit.mjs`, `tests/ui_v3.spec.js`, `tests/test_ui_v3.py`, `README.md` | ✅ merge แล้ว (PR #27) |
| 42 | **RMB Studio v3 · P4 Drama Timeline Editor (Studio v2.22.0)** · `v3/pages/drama.js` + `v3/drama.css` (เฉพาะโหมด v3, แท็บ ⏱ Timeline ของ Drama): ซ้าย Shot Editor (ชื่อช็อต + ป้ายสถานะ, Prompt, โมเดล / ความละเอียด / ความยาว / Seed ครั้งหน้า, ชิป @tag, ต่อเฟรม, Save, Re-roll) · กลาง Preview object-contain + ขยาย / เต็มจอ + ปุ่ม Take `Take 1 (480p) ✓` (คลิก = Pin = `selected_take_id`) + ↻ Take ใหม่ + A/B เทียบ 2 Take ข้างกันเล่นพร้อมกัน · ขวา Review (In episode, Approve, 1 Take / A/B / ตามโปรเจกต์, Upscale Take นี้ SeedVR2 / FlashVSR / Smart, Frame rate ตอน Export, Ask for a fix → Gemini แก้ Prompt + Re-roll เป็น Take ใหม่) · ล่าง Timeline: ความยาวรวม + จำนวนคลิป, ▶ เล่นทั้งหมด, 🎬 Export MP4, อนุมัติ X/Y, ตัวกรอง ทุกคลิป / รอตรวจ / อนุมัติแล้ว, ค้นหา, โปรเจกต์ 1 Take / A/B, + ฉาก, Render missing (ตัวร่างเท่านั้น), อัพสเกลที่อนุมัติ · การ์ดคลิปแยกฉาก S01… (ภาพย่อ, สถานะ, ชิป 480p / 1080p / 2K, ความยาว, จำนวน Take) + ไอคอน 🔗 / ✂ คลิกสลับต่อเฟรม / ตัดคัต + ปุ่ม + ท้ายฉาก · ปุ่ม แบบเดิม = กลับไป Timeline / Mini-Timeline (Trim) เดิม · `storypro.js` แยกคำสั่งเป็น `RMB.storyPro.{reroll, fixShot, upscaleShots, renderMissing, merge, playAll}` ให้ปุ่มเดิมและหน้าใหม่ใช้ร่วมกัน · In episode ปิด (`s.off`) = ไม่รวมใน Export / เล่นทั้งหมด / Render missing / Trim แต่ไม่ลบช็อต · `story_takes/*.json` เก็บ `in_episode` / `ab` เพิ่ม · `/api/story/concat` รับ `fps` 24 / 25 / 30 (ไม่ส่ง = 24 เหมือนเดิม) | `studio/static/v3/{pages/drama.js,drama.css,i18n.js,boot.js}`, `studio/static/{storypro.js,minitimeline.js,index.html}`, `studio/userdata.py`, `studio/server.py` (`UI_VERSION`, concat `fps`), `tests/ui_v3_unit.mjs`, `tests/ui_v3.spec.js`, `tests/test_server.py`, `README.md` | ✅ merge แล้ว (PR #28) |
| 43 | **RMB Studio v3 · P4.1 ปรับ Drama Timeline Editor (Studio v2.22.1)** · หน้าเว็บอย่างเดียว ตามรีวิว 5 ข้อ: (1) แถบเครื่องมือ Timeline อยู่บรรทัดเดียวไม่ล้นขอบขวา: ปุ่ม `⬆ Upscale (n)`, ช่องค้นหา / ตัวกรอง / ค่าเริ่มต้น `ทุกช็อต 1 Take` แคบลง (2) คอลัมน์ขวา: ปุ่ม `Auto` แทน ตามโปรเจกต์, ระยะห่างแน่นขึ้น, เลื่อนได้เองในคอลัมน์ → ช่อง ขอให้แก้ + ปุ่มส่ง เห็นครบ (3) ตัวเลือก `1 Take | A/B | Auto` ย้ายไปคอลัมน์ซ้ายใต้ ความยาว / Seed · `↻ Re-roll ช็อตนี้` = ปุ่มหลัก (ใช้ GPU) · `บันทึก` = ปุ่มรอง (4) การ์ดคลิปที่ยังไม่เรนเดอร์และมี Prompt มีชิป `⚡ เรนเดอร์` (Re-roll ช็อตนั้นเป็นตัวร่าง) · ชิปความละเอียดบอก Take ที่เลือก `480p · A` (5) แถบ telemetry ล่าง (CPU/RAM/VRAM) ซ่อนเป็นค่าเริ่มต้นบนจอกว้างในโหมด v3 (จุดไฟอยู่บนแถบบนแล้ว) · ท้ายแถบข้างมีปุ่ม แสดง/ซ่อนแถบสถานะล่าง (จำค่าใน `localStorage.rmbTmBar`) + เวอร์ชัน `UI v… · git …` · Classic ไม่เปลี่ยน | `studio/static/v3/{pages/drama.js,drama.css,shell.js,shell.css,i18n.js}`, `studio/server.py` (`UI_VERSION`), `tests/ui_v3_unit.mjs`, `tests/ui_v3.spec.js`, `README.md` | ✅ merge แล้ว (PR #29) |
| 44 | **RMB Studio v3 · P5 คลัง Asset (Studio v2.23.0)** · ใหม่ `studio/assets.py`: ข้อมูลเสริมไม่บังคับ `refmods/<ไฟล์>.meta.json` (`kind` character/location/prop/style/other, `scope` global หรือรหัสโปรเจกต์, `tags` ≤ 12, `note` ≤ 300, `fav`) ไม่มีไฟล์ = ค่าเริ่มต้น · ถังขยะ `<RMB_AUTOFLOW_ROOT>/_System/trash/refmods/<เวลา>__<ชื่อ>` (ไม่มีโฟลเดอร์ AutoFlow = `WORK_DIR/_System/trash/refmods/`) ย้ายไฟล์ + `.meta.json` + `.json` คู่ของเพลงไปด้วย และเก็บที่อยู่เดิมใน `.origin.json` · API ใหม่ `GET /api/assets`, `POST /api/assets/meta`, `GET /api/assets/trash`, `POST /api/assets/restore` · `POST /api/delete_refmod` เดิม (Classic + v3) เปลี่ยนจากลบถาวรเป็นย้ายไปถังขยะ (คำตอบเพิ่ม `trashed`) · หน้า v3 `#/create/assets`: การ์ดภาพ / วิดีโอ / เสียง (@tag = `RMB.mention.mentionOf` ชื่อเดียวกับเมนู @, ตัวละครที่ใช้ไฟล์, ชิปประเภท / ขอบเขต / แท็ก, ดาวขึ้นก่อน) · ตัวกรองชนิดไฟล์ + จำนวน, ประเภท, ขอบเขต (ทุกโปรเจกต์ / โปรเจกต์ที่เลือกบนแถบบน), ★, ค้นหา @tag / #แท็ก / ชื่อไฟล์ / ตัวละคร · แผงขวา: พรีวิว, แทรกลง Prompt หลักหรือช็อต N (`ensurePicture` → `<Picture N>` + `@ชื่อ`, เสียง → `<Audio N>`, ไม่ซ้ำ), คัดลอก, แก้ข้อมูลเสริม, ย้ายไปถังขยะ (กด 2 ครั้ง) · ถังขยะ + ♻ กู้คืน · อัปโหลด (ปุ่ม / ลากวาง) ผ่าน `/api/refs/upload` เดิม · Drama → ตัวละคร ยังเป็นหน้าเดิม | `studio/assets.py` (ใหม่), `studio/server.py` (`UI_VERSION`, API ด้านบน), `studio/static/v3/{pages/assets.js,assets.css}` (ใหม่), `studio/static/v3/{i18n.js,boot.js}`, `studio/static/{index.html,manage.js}`, `tests/test_assets.py` (ใหม่), `tests/test_server.py`, `tests/ui_v3_unit.mjs`, `tests/ui_v3.spec.js`, `README.md` | ✅ merge แล้ว (PR #30) |
| 45 | **RMB Studio v3 · P6 DrivePaths + ชื่อไฟล์ + Finalize (Studio v2.24.0)** · ใหม่ `studio/drive_paths.py`: root = env `RMB_STUDIO_ROOT` → `RMB_AUTOFLOW_ROOT` → โฟลเดอร์ข้างกันชื่อ `RMB_Studio` / `RMB_AutoFlow` (env ชี้ชื่อเดิมที่ถูกเปลี่ยนชื่อแล้วก็ยังหาเจอ = พร้อมสำหรับ P7) · บทบาท root / system / pipelines / studios / events / trash / inbox / gallery (`02_Gallery_Global`) / projects · ในโปรเจกต์ project / manifest / input … final (ชื่อเดิม 01_Input … 06_Final) · Manual work / refmods / outputs · ถังขยะของ P5 ใช้ resolver นี้ · `GET /api/paths[?project=]` (อ่านอย่างเดียว ไม่สร้างโฟลเดอร์) · `naming.py` เพิ่ม `structured_name` / `parse_structured` / `short_source` / `take_label` / `slug` / `short_id` ชื่อ `{YYYYMMDD}_{project}_{source}_{res}_{take}_{id}.ext` (รหัสโปรเจกต์ที่ขึ้นต้นด้วยวันที่ไม่ใส่วันที่ซ้ำ) · `POST /api/finalize` `{project, files:[{file, source?, take?}], create?}` คัดลอก (ผ่าน `.part` → rename) จาก outputs/ ไป `Projects/<id>/06_Final/` ไฟล์เดิมไม่ย้าย · กดซ้ำ = ข้าม (id เดียวกัน) · โปรเจกต์ที่ไม่มี = 404 เว้นแต่ `create: true` (สร้างแค่ `06_Final/` ไม่มี manifest.json จึงไม่กระทบ AutoFlow / NUC ที่อ่าน `Projects/*/manifest.json`) · ไม่ใช้ชื่อ `FINAL_*` ของ nuc_worker · หน้าเว็บ: ปุ่ม 🏁 Finalize ในแถบ Timeline (ไฟล์รวมล่าสุดจาก Export + Take ที่อนุมัติ, เลือกโปรเจกต์ Manual `YYYYMMDD_ชื่องาน` หรือโปรเจกต์ AutoFlow) · แถบผลงานอ่านชิป source / res / take จากชื่อแบบมีโครงสร้าง | `studio/drive_paths.py` (ใหม่), `studio/naming.py`, `studio/server.py` (`UI_VERSION`, `/api/paths`, `/api/finalize`, `_trash_dir`), `studio/static/v3/{pages/drama.js,drama.css,parts/outputs.js,i18n.js}`, `tests/test_drive_paths.py` (ใหม่), `tests/test_server.py`, `tests/ui_v3_unit.mjs`, `tests/ui_v3.spec.js`, `README.md` | ✅ merge แล้ว (PR #31) |
| 46 | **RMB Studio v3 · P6.5 Clone Mode (Auto-Slice V2V) (Studio v2.25.0)** · ใหม่ `studio/clone_mode.py`: แผน `WORK_DIR/clone_plans/<id>.json` (เขียนแบบ atomic) · ตัดวิดีโอต้นแบบใน refmods/ ด้วย FFmpeg บน CPU ทีละ 6 วิ เก็บเศษท้าย (≥ 0.5 วิ) → `refmods/_clone/<id>/chunk_NN.mp4` 24 fps ครอป 864×480 (แนวตั้ง 480×864) ยาวสุด 180 วิ · โมเดล H3 Ref2VA ★ (ชิ้น = `<Video 1>`, หน้า `<Picture 1>`, Prop / ฉาก เลขต่อกัน) หรือ Wan VACE (เส้นขอบ + หน้า) · Global Style & Override: `global.prompt` ต่อท้ายทุกชิ้น, `global.refs.{prop,background}` · ต่อชิ้น: `prompt_override` แทนพรอมต์ชิ้น, `refs_override` ทับทีละช่อง ("" = ไม่ใช้ในชิ้นนี้) · Chain Last Frame: เปิดตั้งต้นตั้งแต่ชิ้น 2 ปิดได้รายชิ้น · ชิ้นที่ต่อเฟรมรอชิ้นก่อนหน้าเสร็จ (สถานะ waiting) แล้วตัวส่งงานเบื้องหลัง (ทุก 6 วิ) ดึงเฟรมสุดท้ายของ Take ที่เลือกเป็น `first_frame` · ชิ้นก่อนหน้าล้มเหลว = เรนเดอร์โดยไม่ต่อเฟรม · 1 ชิ้น = 1 งานในคิวเดิม (`upscale: off`, `free_vram_each_shot: true`) · Take ต่อชิ้น (สูงสุด 12) เลือก / อนุมัติได้ · API `GET /api/clone/plans`, `GET|POST /api/clone/plan`, `POST /api/clone/update`, `/api/clone/render` (`all` / `missing` / [i]), `/api/clone/upscale` (Manual Gate 1 ชิ้น = 1 งาน), `/api/clone/join` (Take ที่เลือก ใช้ไฟล์ Upscale ถ้ามี + เสียงต้นฉบับ → `outputs/clone/`), `/api/clone/zip` (ZIP รายชิ้น) · `/api/story/concat` แยกแกนเป็น `_concat_paths` (ผลเหมือนเดิม) · หน้า v3 `#/create/clone` เมนู Create (18 route) | `studio/clone_mode.py` (ใหม่), `studio/server.py` (`UI_VERSION`, API ด้านบน, `_concat_paths`, `_clone_loop`), `studio/static/v3/{pages/clone.js,clone.css}` (ใหม่), `studio/static/v3/{router.js,boot.js,shell.js,i18n.js}`, `studio/static/index.html`, `tests/test_clone_mode.py` (ใหม่), `tests/test_server.py`, `tests/test_ui_v3.py`, `tests/ui_v3_unit.mjs`, `tests/ui_v3.spec.js`, `README.md` | ✅ merge แล้ว (PR #32) |
| 47 | **RMB Studio v3 · P6.7 Before / After Pro (Studio v2.26.0)** · ใหม่ `studio/compare_tools.py`: `recipe_for` อ่านสูตรจากประวัติงาน (preset → ชื่อโมเดลสั้น, steps / sampler / scheduler จาก `render` หรือ `sampling` ของ preset ตาม Turbo LoRA, seed ของช็อต, prompt, Upscale) · ไฟล์ Upscale (ในงานเดียวกันหรืองาน Upscale อย่างเดียว) = สูตรต้นฉบับ + สูตร Upscale · ไม่มีประวัติ = ใช้ stats (preset) · `badge` = `steps | sampler | model | resolution | seed` · `diff_rows` · `export_graph` / `export_compare` (sbs = ปรับสูงเท่ากัน ≤ 1080 แล้ว hstack · slider = B เต็มจอ A ทับซ้ายถึง pos% + เส้นแบ่ง · ป้ายด้วย drawtext textfile · เสียงจาก A หรือ B · เขียนดิสก์เครื่องแล้วย้าย) · API `GET /api/recipe?file=[&b=]`, `POST /api/compare/export` → `outputs/compare/` · `app.js` `RMB.reuseJob(id, {newSeed, seed})` (ปุ่ม ♻ เดิมทำงานเหมือนเดิม) · หน้า v3 `#/enhance/compare` (แทนหน้า Upscale เดิมเฉพาะ route นี้) · `RMB.compare(file)` ในโหมด v3 เปิดหน้านี้พร้อมคู่ Before/After (ภาพนิ่งยังใช้หน้าต่างเดิม) | `studio/compare_tools.py` (ใหม่), `studio/server.py` (`UI_VERSION`, `/api/recipe`, `/api/compare/export`), `studio/static/v3/{pages/compare.js,compare.css}` (ใหม่), `studio/static/v3/{boot.js,i18n.js}`, `studio/static/{index.html,app.js}`, `tests/test_compare_tools.py` (ใหม่), `tests/test_server.py`, `tests/ui_v3_unit.mjs`, `tests/ui_v3.spec.js`, `README.md` | ✅ merge แล้ว (PR #33) |
| 48 | **RMB Studio v3 · P6.6 MV / Concert Mode (Studio v2.27.0)** · `studio/clone_mode.py` เพิ่มแผน `kind: "mv"` (ที่เก็บ / API เดียวกับ Clone): `create_mv` ตัดเพลงใน refmods/ (.mp3 .wav .m4a .flac .ogg .aac ≤ 300 วิ) ทีละ 6 วิ เก็บชิ้นท้าย → `refmods/_mv/<id>/audio_6s/chunk_NN.wav` (48 kHz) · `vocal_level` (ffmpeg highpass 300 / lowpass 3400 + volumedetect บน CPU) → `tag_shots` ครึ่งที่ดังกว่า = vocal ที่เหลือ = broll (เก็บ `shot_auto` + `level`) · ตัวละคร @tag ≤ 3 + Prop / ฉาก ≤ 2 · `build_mv_request`: vocal = `ref_audios` ชิ้นนั้น + `audio_mode: ref` + พรอมต์ลิปซิงก์ `<Picture 1>` / `<Audio 1>` · broll = เวที / เต้น / คนดู ไม่แนบเสียง · ธีม (`global.prompt`) ต่อท้ายทุกชิ้น · Chain Last Frame ปิดตั้งต้น (เปิดรายชิ้นได้) · `POST /api/clone/update` รับ `shot` (vocal / broll) และ `chars` · `POST /api/clone/upscale` สูตร Smart → `smart_upscaler` ตาม `smart.by_label` (VOCAL → seedvr2 · B-ROLL → flashvsr) · `POST /api/clone/join` ตัดคลิปที่ยาวเกินความยาวชิ้น (เช่น H3 ปัด 17k+5 เฟรม) ก่อนต่อ แล้วใส่เสียง master ทั้งเพลง (ใช้กับ Clone Mode ด้วย = ภาพตรงเสียงต้นฉบับ) · หน้า v3 `#/production/mv` (19 route) ใช้ `pages/clone.js` เดียวกัน (kind ตาม route, แผนแยกตามชนิด) · การ์ดมีป้าย 🎤 vocal / 🎬 broll คลิกสลับ + ฟังชิ้นเสียงก่อนเรนเดอร์ | `studio/clone_mode.py`, `studio/server.py` (`UI_VERSION`, `/api/clone/*`), `studio/static/v3/{pages/clone.js,clone.css,router.js,shell.js,i18n.js}`, `tests/test_server.py`, `tests/test_ui_v3.py`, `tests/ui_v3_unit.mjs`, `tests/ui_v3.spec.js`, `README.md` | ✅ merge แล้ว (PR #34) |
| 49 | **RMB Studio v3 · P7 ย้าย Drive (Studio v2.28.0)** · ใหม่ `tools/migrate_layout.py`: ไม่ใส่อะไร = ดูแผน (ไม่แตะ Drive) · `--apply` = เปลี่ยนชื่อ `MyDrive/RMB_AutoFlow` → `RMB_Studio` (os.rename = folder ID เดิม Broker ที่หา root ด้วย `ROOT_FOLDER_ID` ใช้ต่อได้) + สร้างโฟลเดอร์บทบาทที่ยังไม่มี (`02_Gallery_Global`, `00_Assets_Clone`, `00_Inbox`, `_System/*`, `Projects`) + บันทึก `_System/layout.json` · `--move-manual` (ทางเลือก) ย้าย `RMB_Video_Source/refmods` → `00_Assets_Clone` และ `outputs` → `02_Gallery_Global` ทั้งโฟลเดอร์ (ชื่อไฟล์ข้างในเดิม @tag ไม่เปลี่ยน) · ปลายทางมีไฟล์ / มีทั้งสองชื่อ = ไม่ทำอะไรเลย (exit 2) · ไม่ลบ ไม่เขียนทับ · `--verify` = บทบาทระดับ root ที่หายไปต้องเป็น 0 (exit 1 ถ้าไม่) + เตือนโฟลเดอร์ย่อยโปรเจกต์ / env ชื่อเดิม / Manual ยังใช้ที่เดิม · `drive_paths`: บทบาทใหม่ `assets` (`00_Assets_Clone`) + `autoflow_root()` + `manual_dirs()` (ที่เดิมยังอยู่ = ใช้ที่เดิมก่อนเสมอ) · `pipeline_manifest.ManifestStore`, `autoflow_worker`, `studios.load`, `server._pipelines` เลิกอ่าน `RMB_AUTOFLOW_ROOT` ตรง ๆ → `drive_paths.autoflow_root()` · `nuc/nuc_worker.py` `renamed_root()`: `RMB_ROOT` ที่ชี้ชื่อเดิมซึ่งถูกเปลี่ยนชื่อแล้ว → ใช้ `RMB_Studio` + log เตือน · notebook ขั้นที่ 1 หา `STUDIO_ROOT` (Secret `RMB_STUDIO_ROOT` → `RMB_Studio` → `RMB_AutoFlow`) + เลือก input / output ของ ComfyUI ตาม `manual_dirs` · ขั้นที่ 5 ส่ง `RMB_AUTOFLOW_ROOT` = `RMB_STUDIO_ROOT` = `STUDIO_ROOT` · rmb-music-colab PR แยก (หา `RMB_Studio` + ส่งเพลงตาม `refmods` ที่ย้าย) · rmb-image-colab ยังมีแค่ README ไม่มีอะไรต้องแก้ | `tools/migrate_layout.py` (ใหม่), `studio/drive_paths.py`, `studio/pipeline_manifest.py`, `studio/autoflow_worker.py`, `studio/studios.py`, `studio/server.py` (`UI_VERSION`, `_pipelines`), `nuc/nuc_worker.py`, `rmb_video_studio.ipynb`, `tests/test_drive_paths.py`, `tests/test_nuc_worker.py`, `README.md` | ✅ merge แล้ว (PR #35 + rmb-music-colab PR #4) · ย้ายบน Drive แล้ว 18 ธ.ค. (`--verify` ผ่าน 0 บทบาทที่หายไป) |
| 50 | **RMB Studio v3 · ธีม Neo-gradient สว่าง (Studio v2.29.0 · หน้าเว็บอย่างเดียว)** · ใหม่ `v3/theme-neo.css` ทุกกฎผูกกับ `html.ui-v3[data-theme="light"]` · พื้นหลัง `linear-gradient(135deg, #f0f4ff, #f5f0ff, #eef7ff)` · การ์ดกระจกขาว `rgba(255,255,255,.82)` + `blur(12px)` + เส้นขอบ slate 10–16% · ตัวหนังสือ `#0f172a` / `#475569` · เมนูซ้าย `linear-gradient(180deg, #eef2ff, #f5f3ff, #edf6ff)` + เส้นขวา · หัวหมวด `#334155` รายการที่ไม่ได้เลือก `#64748b` · รายการที่เลือก = แคปซูล `linear-gradient(90deg, #3b82f6, #6366f1, #8b5cf6)` ตัวขาว · ป้าย "เร็ว ๆ นี้" / ↗ พื้นอ่อนตัวเข้ม · การ์ดเลือกโหมด 6 ใบ: ปกติขาวโปร่ง ขอบบาง · hover ขอบเรืองน้ำเงิน-ม่วง + ยกขึ้น 1px · ที่เลือก `linear-gradient(135deg, #1e293b, #312e81, #4c1d95)` ตัวขาว · แถบขั้นตอน 1–5 พื้น neo-gradient + เส้นล่าง · วงขั้นที่ยังไม่ถึง = เส้น / เลข slate · ขั้นที่ทำอยู่ / เสร็จ = วงไล่สีน้ำเงิน-ม่วง · ขั้นที่รอคน (Gate) คงสีส้ม · จุดสถานะข้าง "พร้อม" กะพริบเบา ๆ · ปุ่มหลัก / ปุ่มสลับ / แถบความคืบหน้าใช้ไล่สีเดียวกัน · หน้าตัวอย่างวิดีโอยังพื้นดำ · `index.html` v3 อ่านธีมจาก `rmbV3Theme` (ไม่มี = light) · `app.js setTheme` บันทึกลง `rmbV3Theme` เมื่ออยู่ใน v3 (Classic ยังใช้ `rmbTheme`) | `studio/static/v3/theme-neo.css` (ใหม่), `studio/static/index.html`, `studio/static/app.js` (`setTheme`), `studio/server.py` (`UI_VERSION`), `tests/ui_v3.spec.js`, `README.md` | ✅ merge แล้ว (PR #37) |
| 51 | **RMB Studio v3 · Studio 2 คอลัมน์ + แถบบนแถวเดียว (Studio v2.30.0 · เฟส 1 ของงานออกแบบใหม่)** · ใหม่ `v3/parts/ws2.js` + `v3/ws2.css` (ผูกกับ `html.ui-v3` + `#workstation.w2` → Classic ไม่เปลี่ยน): ตอนเปิดแบบ v3 ย้าย DOM เดิมของ Workstation เข้า 2 คอลัมน์ครั้งเดียว **id เดิมทุกตัว** (app.js / tabs.js / storyboard ทำงานต่อ) · ซ้าย 356px เลื่อนแยก เส้นคั่นบางแทนการ์ดซ้อน: โหมดแบบ segmented 3×2 (T2V / FL2V / Ref→Video / Story / Clone · ที่เลือก = ไล่สีคราม-ม่วงเข้ม) → โมเดล → ไฟล์อ้างอิง + RefMod → Prompt + ✨ แปลงไทย → Prompt → แถวเดียว สัดส่วน / ความละเอียด / ความยาว (`#v3Ar` / `#v3Dur` เป็นตัวแทนปุ่มเดิม `#aspect` / `#durStd` · `#sizeTier` ย้ายมาเลย) → ▾ ตั้งค่าขั้นสูง (Render Stage · ขนาด WxH · Post-Upscale · เสียง · Attention · Steps / Shift / Seed · Sampler · LoRA · Preset) → ปุ่มเรนเดอร์ติดล่าง `#v3Gen` (ตัวแทน `#renderBtn` ข้อความ/สถานะตามกัน · Ctrl+Enter เดิม) + VRAM Guard · ขวา: จอพรีวิวใหญ่ (ป้ายความละเอียด + ⤢ เต็มจอบนจอ) → สถานะในบรรทัด (แถบเรนเดอร์เดิมแบบเรียบ + ■ หยุด) → แถบขั้น Load → Encode → Sample → Decode → Save + `VRAM · steps · seed` → เวลา 4 ช่อง รวม / Encoding (Load+Encode) / Sampling / Decoding (Decode+Save) นับสดทุก 1 วิ → ปุ่มลัด ⬇ ดาวน์โหลด · ☁ Drive · ⇆ Before/After · ⟲ ใช้เฟรมสุดท้ายต่อ · ⇧ Upscale · 🎬 แตกเป็น Storyboard · 📁 โฟลเดอร์ (ปุ่ม 🗑 ลบมากับเฟส 3) → ผลงานล่าสุดของหมวด (แถบ workspace เดิมย้ายเข้ามา) → Live Log · จอ ≤ 1100px พรีวิวอยู่บน ตัวควบคุมอยู่ล่าง · หน้า Video / Image ซ่อนแถวโปรเจกต์ + ขั้น 1–5 (หน้าอื่นยังมี) · แถบบน (ทุกหน้า v3): ไฟ 5 ดวงพับเข้า popover ของจุด **Live** กะพริบ (สีตามสถานะแย่สุด · Esc ปิด) + ตัวเลข `VRAM x / 24 GB` (คลิก = /free) · ปุ่ม Live Log / AutoFlow เหลือไอคอน · Backend: `comfy_client.submit` เก็บ class_type ต่อ prompt แล้วแนบ `cls` ใน event node · `jobs.node_stage()` จัดโหนดเข้า 5 ขั้น (Loader/LoRA → load · TextEncode/ImageToVideo/EmptyLatent → encode · Sampler/Guider/Noise → sample · VAEDecode → decode · Save*/CreateVideo/VideoCombine → save · ไม่รู้จัก = นับให้ขั้นเดิม) · `jobs.stage_tick()` สะสมวินาทีใน `job.timing` + `stage` / `stage_at` / `stage_done` / `steps` (ส่งผ่าน `/api/jobs` + `/ws/live`) · `/api/jobs` เพิ่ม `seed` · เทสต์: ใหม่ `tests/test_stage_timing.py` 31 ข้อ · `test_ui_v3` unit 133 (+13) + เบราว์เซอร์ 175 (+18: โครง 2 คอลัมน์, segmented, select ตัวแทน, Live popover, เรนเดอร์จริงกับ ComfyUI จำลองได้เวลา + ขั้นติ๊ก, หน้า Image, ออกจากหน้าแล้วคืนที่เดิม, 390px) · `test_server` 287 · `test_pipeline_ui` 41 · `test_studios` 36 · `test_overview` 13 · `test_autoflow_worker` 91 ผ่าน · ภาพ: `screens/v3w2_video_1440.png`, `v3w2_image_1440.png`, `v3w2_video_390.png` | `studio/static/v3/parts/ws2.js`, `studio/static/v3/ws2.css`, `studio/static/v3/shell.js`, `studio/static/v3/shell.css`, `studio/static/v3/i18n.js`, `studio/static/v3/boot.js`, `studio/static/index.html`, `studio/jobs.py`, `studio/comfy_client.py`, `studio/server.py`, `tests/test_stage_timing.py`, `tests/ui_v3_unit.mjs`, `tests/ui_v3.spec.js` | 🟡 รอรีวิว |

## RMB Studio v3 · ธีม Neo-gradient สว่าง (รอบนี้ · Studio v2.29.0)
- เปลี่ยนแค่โทเคนสี / พื้นผิว / เงาใน `v3/theme-neo.css` · ไม่แก้ HTML layout ระยะห่าง และหน้าตัวอย่างบนมือถือ
- ใช้กับทุกหน้าของ v3 ผ่านตัวแปรเดิม (`--bg`, `--glass`, `--text`, `--line` …) จึงได้สีเดียวกันทุกแท็บ: Home, Video / Image Studio, Clone & Assets, Clone Mode, Upscale, Before / After, Drama, MV, 3D, คลังผลงาน, Automate Flow, ตั้งค่า
- ถอดกลับ: ลบ `<link>` ของ `theme-neo.css` ใน index.html (ได้ธีมสว่างเดิมของ v3) หรือกด 🌙 เพื่อใช้ธีมมืด
- ทดสอบ: `test_ui_v3` ตรรกะ 120 + หน้าเว็บ 157 (เพิ่ม 3: v3 เริ่มที่ Neo สว่าง, 🌙 → มืดจำใน `rmbV3Theme`, ธีม Classic ไม่ถูกเปลี่ยน), `test_pipeline_ui` 41, `test_studios` 36

## RMB Studio v3 · P7 ย้าย Drive (PR #35 · Studio v2.28.0 · ✅ ย้ายแล้ว)
- **ผลจริง 18 ธ.ค. 2026 (ผู้ใช้รันบน Colab):** `migrate_layout.py --apply` แล้ว `--verify` → root `/content/drive/MyDrive/RMB_Studio` (found) · บทบาทที่หายไป 0 · ✅ ผ่าน
- โหมด Manual คง `RMB_Video_Source/refmods` และ `outputs` ไว้ที่เดิมตามที่ผู้ใช้เลือก (`--move-manual` ทำทีหลังได้)
- NUC: ยังไม่ได้ติดตั้ง ทุกอย่างรันบน Cloud จึงยังไม่ต้องแก้ `.env` · ตอน deploy NUC ให้ตั้ง `RMB_ROOT` เป็นโฟลเดอร์ `RMB_Studio` (ถ้าลืม `renamed_root()` หาเจอเองแต่มีคำเตือนใน log) และทดสอบ NUC จริงตอนนั้น
- ผู้ใช้ตรวจ n8n แล้ว (18 ธ.ค. 2026): `RMB_LINE_Webhook` และ `RMB_Notify_Gate` ไม่มีโหนด Google Drive (ใช้แค่ Webhook / Code / If / HTTP Request คุย LINE + Apps Script Broker) · `Update_State_Broker` ปิดอยู่ → เปลี่ยนชื่อโฟลเดอร์ไม่กระทบ n8n
- ลำดับที่แนะนำ: merge PR นี้ + PR ของ rmb-music-colab → รันขั้นที่ 2 ของ notebook (git pull) → `python tools/migrate_layout.py` ดูแผน → `--apply` (หรือเปลี่ยนชื่อในหน้า Drive เองแล้วรัน `--apply` เพื่อสร้างโฟลเดอร์ที่ขาด) → `--verify` ต้องขึ้น "บทบาทที่หายไป: 0" → แก้ `RMB_ROOT` ใน `.env` ของ NUC เป็น `...\RMB_Studio` (ไม่แก้ก็หาเจอเอง แต่มี log เตือน) → (ทางเลือก) ใส่ Colab Secret `RMB_STUDIO_ROOT`
- `--move-manual` เป็นขั้นแยก ทำทีหลังได้: หลังย้าย ComfyUI ใช้ `00_Assets_Clone/` เป็น input และ `02_Gallery_Global/` เป็น output · ประวัติงานเก็บ path แบบ relative จึงเปิดผลงานเดิมได้ · rmb-music-colab ส่งเพลงไป `00_Assets_Clone/from_music/` เอง
- ย้อนกลับ: เปลี่ยนชื่อ `RMB_Studio` กลับเป็น `RMB_AutoFlow` (และย้าย refmods / outputs กลับ ถ้าย้ายไปแล้ว) โค้ดหาที่เดิมเองโดยไม่ต้องแก้
- CU ledger ยังอยู่ที่ `MyDrive/ComfyUI/colab_cu_ledger.json` (ย้ายใน P8 หลัง n8n Watchdog อ่านที่ใหม่)
- ทดสอบ: `test_drive_paths` 51 (P7 23: dry run ไม่แตะ, `--apply` เปลี่ยนชื่อในที่ไฟล์ครบ, `--verify` 0 บทบาทที่หายไป, env ชื่อเดิมหาเจอ, `--move-manual` ไม่ทับ / ย้ายจริง, มีทั้งสองชื่อ = ไม่ทำ), `test_nuc_worker` (เพิ่ม 2 เช็ก `renamed_root` · ทั้งชุดผ่าน 106 ครั้งแรก รอบหลังค้างช่วงเทสต์ hook ในเครื่อง cloud จึงตรวจ `renamed_root` แยกแบบ offline ผ่าน · ยังไม่ได้ทดสอบกับ NUC จริงเพราะเครื่องปิดอยู่), `test_pipeline_manifest` 130, `test_autoflow_worker` 91, `test_studios` 36, `test_pipeline_runner` 76, `test_server` / `test_ui_v3` ผ่านเท่าเดิม

## RMB Studio v3 · P6.6 MV / Concert Mode (PR #34 · Studio v2.27.0)
- การเดา vocal / broll เป็นแค่จุดเริ่ม (ความดังช่วงเสียงร้อง ไม่ได้แยกเสียงร้องออกจากดนตรี) · ผู้ใช้คลิกสลับได้ทุกชิ้น
- ชิ้น vocal ส่งเสียงชิ้นนั้นเป็น `<Audio 1>` และใช้เป็นเสียงของคลิป (`audio_mode: ref`) · ตอน Export แทนด้วยเสียง master ทั้งเพลงเสมอ
- ยังไม่ได้ทดสอบลิปซิงก์ของ H3 Ref2VA กับเสียงเพลงจริงบน Colab L4 (เทสต์ใช้ ComfyUI จำลอง)
- ทดสอบ: `test_server` 287 (MV 13: ตัดเพลง 14 วิ → 6+6+2, เดาชนิดช็อต, สลับ vocal/broll, Chain ปิด, Smart Upscale, Export เสียง master), `test_ui_v3` ตรรกะ 120 + หน้าเว็บ 154, `test_clone_mode` 35, `test_compare_tools` 17, `test_pipeline_ui` 41, `test_studios` 36, `test_assets` 26, `test_drive_paths` 28, `test_naming` 19, `test_overview` 13, `test_charsheet` 16 ผ่าน

## RMB Studio v3 · P6.7 Before / After Pro (PR #33 · Studio v2.26.0)
- อ่านอย่างเดียวกับไฟล์ผลงาน · Export เขียนไฟล์ใหม่ใน `outputs/compare/` เท่านั้น · ไม่ใช้ GPU
- ป้ายสูตรมาจากประวัติงานในคิว (jobs.json) · ไฟล์เก่าที่ไม่มีประวัติแสดง — และปุ่มใช้สูตรกดไม่ได้
- Classic และหน้าต่าง ⇆ Before/After เดิมไม่เปลี่ยน
- ทดสอบ: `test_compare_tools` 17, `test_server` 274 (สูตร / diff / ไฟล์ Upscale / Export sbs + slider), `test_ui_v3` ตรรกะ 118 + หน้าเว็บ 147, `test_clone_mode` 35, `test_pipeline_ui` 41, `test_studios` 36, `test_assets` 26, `test_drive_paths` 28, `test_naming` 19, `test_overview` 13, `test_charsheet` 16 ผ่าน

## RMB Studio v3 · P6.5 Clone Mode (Auto-Slice V2V) (PR #32 · Studio v2.25.0)
- กติกา L4: ทุกชิ้น ≤ 6 วิ เรนเดอร์ตัวร่าง 864×480 เป็นงานละ 1 ช็อต และล้าง VRAM หลังจบทุกชิ้น · ไม่มี Upscale อัตโนมัติ (ติ๊กเลือกชิ้นเอง)
- ไฟล์ชิ้นอยู่ใน `refmods/_clone/` ("_" = ไม่โผล่ในรายการไฟล์อ้างอิง) · ผลลัพธ์อยู่ใน outputs/ ตามชื่อเดิมของคิวงาน · ไฟล์รวม / ZIP → `outputs/clone/`
- โหมด Manual เดิมไม่เปลี่ยน: `/api/story/concat` ใช้แกนเดียวกันแต่ผลเท่าเดิม (เทสต์ Trim / ต่อไฟล์เดิมผ่านครบ)
- ยังไม่ได้ทดสอบ H3 Ref2VA + `<Video 1>` + เฟรมแรก บน Colab L4 จริง (เทสต์ใช้ ComfyUI จำลอง)
- ทดสอบ: `test_clone_mode` 35, `test_server` 266 (Clone 23: ตัด 13 วิ → 6+6+1, Global / override, Chain รอชิ้นก่อน, Re-roll ชิ้นเดียว, Upscale ชิ้นเดียว, ZIP, Join + เสียงต้นฉบับ), `test_ui_v3` ตรรกะ 112 + หน้าเว็บ 134, `test_pipeline_ui` 41, `test_studios` 36, `test_assets` 26, `test_drive_paths` 28, `test_naming` 19, `test_overview` 13, `test_charsheet` 16 ผ่าน

## RMB Studio v3 · P6 DrivePaths + ชื่อไฟล์ + Finalize (PR #31 · Studio v2.24.0)
- ทุกที่ที่ต้องรู้ path บน Drive เรียก `DrivePaths.path(บทบาท, โปรเจกต์)` · เปลี่ยนชื่อ RMB_AutoFlow → RMB_Studio ใน P7 แล้ว Studio หาเจอเอง
- Finalize = คัดลอก ไม่ย้าย · ไฟล์ใน outputs/ ของโหมด Manual ยังชื่อเดิม (render_name / upscaled_name) เพื่อไม่ให้ Story Takes, Before/After และแกลเลอรีเดิมพัง
- งาน Manual ที่เรนเดอร์ไปเก็บที่ `02_Gallery_Global/` = ส่วนของ P7 (ย้ายโฟลเดอร์) ยังไม่ทำในรอบนี้
- ทดสอบ: `test_drive_paths` 28, `test_server` 243, `test_ui_v3` ตรรกะ 105 + หน้าเว็บ 121 (Finalize Manual → 06_Final/ 2 ไฟล์ชื่อแบบมีโครงสร้าง, กดซ้ำข้าม), `test_pipeline_ui` 41, `test_studios` 36, `test_assets` 26, `test_overview` 13, `test_naming` 19 ผ่าน

## RMB Studio v3 · P5 คลัง Asset (PR #30 · Studio v2.23.0)
- เปิด: โหมด v3 → Clone & Assets (`#/create/assets`) · ไฟล์ทั้งหมดใน refmods/ (รวม from_image/ จาก rmb-image-colab และ from_music/ จาก rmb-music-colab) เป็นการ์ด
- แทรก = ผลเหมือนเลือกจากเมนู @ ทุกอย่าง (ภาพเข้าช่อง `<Picture N>` + `@ชื่อ` · เสียง `<Audio N>`) · ดับเบิลคลิกการ์ด = แทรกทันที
- ข้อมูลเสริมเป็นไฟล์ `.meta.json` คู่กับไฟล์ ไม่บังคับ · ไฟล์เดิมและ rmb-image-colab / rmb-music-colab ไม่ต้องเปลี่ยนอะไร
- ลบ = ย้ายไปถังขยะ `_System/trash/refmods/` บน Drive (Classic ด้วย) · กู้คืนกลับที่เดิมได้ (ชื่อชน → `_restored`) · ยังไม่มีการล้างถังขยะอัตโนมัติ
- ทดสอบ: `test_assets` 26, `test_server` 234, `test_ui_v3` ตรรกะ 100 + หน้าเว็บ 118 (อัปโหลด, แทรกลงช็อต, แก้แท็ก/ดาว, ตัวกรอง, ถังขยะ → กู้คืน, 1366×768, 390 px) ผ่าน

## RMB Studio v3 · P4.1 ปรับ Drama Timeline Editor (PR #29 · Studio v2.22.1 · หน้าเว็บอย่างเดียว)
- แถบเครื่องมือ Timeline บรรทัดเดียว · คอลัมน์ขวาไม่ตัดล่าง · `1 Take | A/B | Auto` อยู่ซ้ายข้าง ความยาว / Seed · Re-roll เป็นปุ่มหลัก
- การ์ดคลิปว่างที่มี Prompt: ชิป ⚡ เรนเดอร์ (ตัวร่าง Draft Mode เดิม) · ชิป `480p · A` = Take ที่เลือก
- แถบสถานะล่างซ่อนเป็นค่าเริ่มต้น (เปิดได้ที่ท้ายแถบข้าง) · เวอร์ชัน UI ย้ายไปท้ายแถบข้าง
- ทดสอบ: `test_ui_v3` ตรรกะ 92 + หน้าเว็บ 102 ผ่าน (เพิ่มตรวจ 8 ข้อของรอบนี้ที่ 1366×768)

## RMB Studio v3 · P4 Drama Timeline Editor (PR #28 · Studio v2.22.0)
- เปิด: โหมด v3 → Drama / Storyboard → แท็บ ⏱ Timeline (`#/production/drama/timeline`) · ทั้งหน้าพอดีจอ 1366×768 ไม่ต้องเลื่อนหน้า · มือถือเรียงเป็นคอลัมน์เดียว
- ใช้ข้อมูลช็อตและ Take ชุดเดิม (`S.shots`, `story_takes/*.json` บน Drive) → การ์ด Storyboard เดิม, Mini-Timeline และหน้าใหม่ตรงกันเสมอ
- Re-roll / Ask for a fix เพิ่ม Take ใหม่ ไม่ลบ Take เดิม · โหมด A/B ส่ง 2 งาน (seed ต่างกัน) ได้ 2 Take · ทุกงานยังผ่าน Draft Mode + ล้าง VRAM ทุกช็อตตามเดิม
- ไม่มีอะไรอัพสเกลเอง: อัพสเกลได้จากคอลัมน์ขวา (Take นี้) หรือปุ่ม อัพสเกลที่อนุมัติ เท่านั้น · Render missing วาดตัวร่างอย่างเดียว
- ส่วนเพิ่ม: ← / → เลือกช็อตก่อน / ถัดไป, Ctrl+S บันทึก Prompt, ปุ่มกลับไปหน้า Timeline แบบเดิม (Trim อยู่ที่นั่น)
- ทดสอบ: `test_ui_v3` (ตรรกะ 91 + หน้าเว็บ 94 รวม Re-roll A/B, Pin, Approve, In episode, Render missing, ตัวกรอง, 🔗/✂, + ฉาก, Export fps 30, 1366×768, 390 px), `test_server` 224, `test_pipeline_ui` 41, `test_studios` 36 ผ่าน

## RMB Studio v3 · P3 Command Center (PR #27 · Studio v2.21.0)
- หน้า Home โหมด v3 = ศูนย์ควบคุม: งานที่รอคุณตรวจอยู่บนสุด กดอนุมัติ / วาดใหม่ / อัพสเกลได้จากหน้าเดียว (ใช้ `/api/pipeline/{id}/approve|reject|upscale` เดิม)
- AutoFlow (LINE) ยังอนุมัติผ่าน LINE OA ตามเดิม · หน้า Home อ่าน `manifest.json` บน Drive เพื่อแสดงขั้นและ Gate จริงเท่านั้น ไม่เขียนไฟล์
- `GET /api/overview` เป็นจุดเดียวที่ Shell ดึง (แทน `/api/pipeline` + `/api/autoflow`) → ลดการเรียก API ต่อรอบ
- Command Palette อยู่ใน P1 แล้ว · Job tray ของ P3 = ถาดคิวงานบนหน้า Home
- ทดสอบ: `test_overview` 13, `test_pipeline_runner` 76, `test_ui_v3` (ตรรกะ 86 + หน้าเว็บ 70), `test_server` 221, `test_pipeline_ui` 41, `test_studios` 36 ผ่าน

## RMB Studio v3 · P2 Workspaces + ด่านอัปสเกล (PR #26 · Studio v2.20.0)
- ด่านอัปสเกลแบบเลือกเอง (ตามที่อนุมัติ 18 ธ.ค. 2026): ค่าเริ่มต้น = ▶ Render Drafts (ตัวร่าง 864x480 ล้าง VRAM ทุกช็อต แล้วหยุดรอตรวจ) · ⏩ Run End-to-End = แบบเดิมที่เปิด auto_approve
- อัพสเกลเฉพาะช็อตที่ผ่าน: ⬆ รายช็อต หรือ ⬆ อัพสเกลที่อนุมัติ (n) → Batch Upscale เดิมเฉพาะช็อตนั้น แล้วกลับมารอตรวจ · ครบทุกช็อตจึงรวม MP4
- manifest ไม่เปลี่ยน schema (ใช้ `options.auto_approve` เดิม) · n8n / LINE OA ที่เรียก `/run` แบบไม่มี body ทำงานเหมือนเดิม
- แถบผลงานใช้ข้อมูล `/api/jobs` ที่ Store ดึงอยู่แล้วทุก 10 วิ (ไม่ยิง API เพิ่ม) · ชื่อไฟล์แบบใหม่ `{YYYYMMDD}_{project}_{source}_{res}_{take}_{shortid}` และชิป take มาใน P6
- ส่วนเพิ่ม: ป้ายนับงานกำลังทำ / ล้มของหมวด บนหัว Workspace
- ทดสอบ: `test_pipeline_runner` 73, `test_pipeline_ui` 41, `test_ui_v3` (ตรรกะ 78 + หน้าเว็บ 61), `test_server` 221, `test_pipeline_manifest` 130, `test_pipeline_webhook` 27, `test_studios` 36 ผ่าน

## RMB Studio v3 · P1 Shell (PR #25 · Studio v2.19.0 · หน้าเว็บ + studios.yaml)
- เปิดดู: `?ui=v3` หรือ ⚙ ตั้งค่า > 🎨 หน้าตา · Classic (ค่าเริ่มต้น) ไม่เปลี่ยน: Shell v3 ไม่ถูกสร้างเลยในโหมด Classic
- ปุ่ม/ id เดิมในแถบบนอยู่ครบ (CU, AutoFlow, Sync, ธีม, Models, ตั้งค่า, Live Log) · ที่ซ่อนมีจุดไฟแทน
- ขั้น 1–5 ของ AutoFlow ใน P1 ยังประมาณจากงานที่ worker ถืออยู่ (ขั้น 3) · ขั้นจริงจาก `manifest.stage` มาใน P3 (`GET /api/overview`)
- ส่วนเพิ่มที่ไม่ได้อยู่ในแผนเดิมของ P1: Command Palette (เดิมอยู่ P3) และป้ายเชื่อมต่อ Colab
- ความต้องการใหม่ (18 ธ.ค. 2026): หน้า Drama Timeline Editor 3 คอลัมน์ + แถบ Timeline แนวนอนตามฉาก → อยู่ใน P4
- ทดสอบ: `test_ui_v3` (ตรรกะ 63 + หน้าเว็บ 51), `test_studios` 36, `test_server` 221, `test_pipeline_ui` 41 ผ่าน

## RMB Studio v3 · P0 Foundations (Studio v2.18.0 · หน้าเว็บอย่างเดียว)
- แผนทั้งหมด (9 เฟส P0–P8 + ส่วนเพิ่มที่อนุมัติ 18 ธ.ค. 2026: Storyboard Board/Timeline + A/B Takes, หยุดหลังตัวร่างเป็นค่าเริ่มต้น, Output แยกหมวด + ชื่อไฟล์แบบมีโครงสร้าง, Manual เก็บใน Gallery จนกด Finalize) อยู่ในเอกสารแผน "RMB Studio v3 — UI/UX and Drive refactor plan"
- ตัดสินแล้ว: คงชื่อโฟลเดอร์ย่อยของ AutoFlow (`01_Input` … `06_Final`) + DrivePaths แบบ role, เปลี่ยนชื่อ `MyDrive/RMB_AutoFlow` → `MyDrive/RMB_Studio` ในที่เดิม (folder ID เดิม), ใช้ ES module ไม่มีขั้น build
- P0 ไม่เปลี่ยนหน้า Classic: โหมด v3 เปิดเองเท่านั้น (`localStorage.rmbUi = "v3"`) · ถอดออก = ลบ 2 บรรทัด (`v3/tokens.css`, `v3/boot.js`) ใน index.html
- ทดสอบ: `python tests/test_ui_v3.py` (ตรรกะ 48 + หน้าเว็บ 27 ข้อ) · `test_server` 221, `test_pipeline_ui` 41, `test_studios` 30, `test_naming` 19 ผ่าน
- ต่อไป: P1 Shell (แถบบน + เมนูซ้าย 6 หมวดจาก `studios.yaml` + แถบล่างมือถือ)

## Automate Flow · การ์ดอัปโหลด Manifest (Studio v2.17.1 · หน้าเว็บอย่างเดียว)
- id เดิมอยู่ครบ (`pfDrop`, `pfFile`, `pfRoot`) · พฤติกรรมเลือกไฟล์เดิมไม่เปลี่ยน (ย้ายโค้ดอ่านไฟล์ไปเป็น `loadFile()` ให้ทั้งตัวเลือกไฟล์และการลากวางใช้ร่วมกัน)
- id ใหม่: `pfUpHint` (ข้อความรอง เปลี่ยนเป็น "ปล่อยเพื่อโหลดไฟล์" ตอนลากไฟล์เข้า), `pfCopyRoot` (คัดลอก `<root>/_System/pipelines/<pipeline_id>/`)
- `#pfRoot` แสดงพาธเต็มแบบตัดด้านซ้ายเมื่อล้น (เห็น `_System/pipelines/` เสมอ) · พาธเต็ม + `job_manifest.json` อยู่ใน title · ทูลทิป ⓘ ใช้ `[data-tip]` เดิม (+ เปิดด้วยคีย์บอร์ดได้)
- สีใช้ token เดิม (`--accent`, `--field`, `--line2`, `--muted`) + ฟ้า `#2fb8ff` แบบเดียวกับปุ่ม `.seg`/`.modes` · ไม่มี emoji ในการ์ด (icons.js ไม่ต้องแปลง) · ใช้ได้ทั้งธีมมืด/สว่าง · `prefers-reduced-motion` ปิด transition
- จอแคบ: `.pf-grid` ใช้ `minmax(0, 1fr)` + `.pf-side { min-width: 0 }` ให้แถวพาธไม่ดันการ์ดล้นจอ 390px
- ทดสอบ: `test_pipeline_ui` 41 checks (+10: ป้าย/ไอคอน/ไม่มี emoji, พาธเต็ม + title + ทูลทิป, ปุ่มคัดลอก, hover ขอบทึบ, dragenter → `.drag`, drop ไฟล์ → อ่านไฟล์ที่วาง, Enter เปิดตัวเลือกไฟล์, จอ 390px ไม่ล้น) · `test_server` 221

## Automate Flow · PR D (PR #22 · `pipeline_webhook.py` · แจ้ง n8n / LINE OA)
`server._pipelines()` ผูก `PipelineWebhook.on_event` เข้ากับ PipelineRunner ให้เอง (ยังลง 📜 Live Log เหมือนเดิม)

| ส่วน | ทำอย่างไร |
|---|---|
| ยิงเมื่อไร | เฉพาะ `mode: cross_colab` + `webhooks.enabled: true` · `local_auto` ไม่ยิงเลย · URL เป็น null = ข้ามเหตุการณ์นั้น |
| เส้นทาง | `step_done` (import_refs, ตัวร่างรายช็อต, upscale, concat) + `awaiting_approval` → `on_step_done` · `pipeline_done` → `on_pipeline_done` · `error` (ตัวร่าง/อัปสเกลล้ม, ไฟล์ขาด, ยกเลิก) → `on_error` |
| JSON | `event`, `event_id`, `sent_at`, `pipeline_id`, `title`, `mode`, `status`, `auto_approve`, `step`, `progress` (+ `shot_id`, `draft_path`, `final_path`, `error`, `failed`, `shots` ตามเหตุการณ์) · ไม่ส่ง prompt |
| ส่วนหัว | `headers` ใน manifest (ยกเว้น Host / Content-* / X-RMB-*) + `X-RMB-Event` + `X-RMB-Idempotency-Key` = `event_id` (เดิมทุกครั้งที่ลองซ้ำ ให้ n8n กันส่ง LINE ซ้ำ) · ตั้ง env `RMB_PIPELINE_WEBHOOK_SECRET` → `X-RMB-Timestamp` + `X-RMB-Signature` = hex HMAC-SHA256(secret, ts + "." + body) แบบเดียวกับ `verifyNuc()` |
| non-blocking | `on_event` ใส่คิวแล้วคืนทันที · task เดียวส่งเรียงตามลำดับเหตุการณ์ · คิวเต็ม 500 = ทิ้ง + เตือน |
| timeout / retry | ครั้งละ 10 วิ · ลองซ้ำ 2 ครั้ง (หน่วง 1 → 2 วิ) เมื่อเครือข่ายล่ม / timeout / 408 / 425 / 429 / 5xx · 4xx อื่นไม่ลองซ้ำ |
| ล้มเหลว | log เตือน + 📜 Live Log "⚠️ webhook … ส่งไม่สำเร็จ … pipeline ทำงานต่อ" · ไม่ raise ไม่หยุด pipeline |

| X-RMB-Token | Colab Secret `RMB_PIPELINE_WEBHOOK_TOKEN` → header `X-RMB-Token` (ชนะค่าใน manifest จึงไม่ต้องเก็บ token บน Drive) · notebook ขั้นเปิด Studio ส่ง `RMB_PIPELINE_WEBHOOK_TOKEN` / `RMB_PIPELINE_WEBHOOK_SECRET` ให้ Studio (เพิ่มในรายการ Secrets เดิม) |

### n8n + LINE OA (`docs/autoflow/n8n_pipeline/`)
| ไฟล์ | ทำอะไร |
|---|---|
| `RMB_Pipeline_Notify.json` | workflow import ได้ทันที: Webhook `POST /webhook/rmb-pipeline` (Header Auth `X-RMB-Token`, rawBody) → Code `Build_LINE_Message` → HTTP push `api.line.me/v2/bot/message/push` (credential `LINE_MIZO_Flow_Auth` เดิม, `X-Line-Retry-Key`, retry 3) |
| `src/build_line_message.js` + `build.js` | การ์ด Flex Dark Slate 4 แบบ (step_done 🔵 / awaiting_approval 🟡 / pipeline_done 🟢 / error 🔴) + แถบความคืบหน้า · กันซ้ำด้วย idempotency key (static data 300 ตัว) · นโยบาย `RMB_PIPELINE_STEP_PUSH` = milestones (ค่าเริ่มต้น ประหยัดโควตา LINE ฟรี 300/เดือน) / all / off · ตรวจ HMAC (ไม่บังคับ) · LINE User ID จาก env `RMB_LINE_DEFAULT_TO` หรือค่าคงที่ (n8n Cloud) |
| `README.md` | ตำแหน่ง `LINE_CHANNEL_ACCESS_TOKEN` / `LINE_USER_ID` / `X-RMB-Token`, ขั้น import, curl ทดสอบ (5 payload, token ผิด, key ซ้ำ, HMAC), ตั้งค่า manifest |
| `ANALYSIS.md` | คอขวด 7 จุด, ความเสี่ยง 9 ข้อ (Studio ไม่มี auth, n8n CVE-2026-21858/25049, token บน Drive ฯลฯ), ปรับปรุงเล็ก 4 ข้อ, เฟสถัดไป: Approve/Reject จาก LINE ผ่าน `commands/` บน Drive, แจ้ง Colab เงียบ / pipeline ค้าง / CU ใกล้หมด, สรุปรายวัน |
| `test/` | `test_build_line_message.js` 33 checks (รันโค้ดใน workflow จริง + ลายเซ็นจาก Python จริง) + `payloads/*.json` 5 ไฟล์สำหรับ curl |

- ไฟล์ใหม่ 1 ไฟล์ + `server.py` ผูก/ปิดตอน cleanup · ไม่แตะ `autoflow_broker.py` / `autoflow_worker.py` / `jobs.py` / `notify.py` / หน้าเว็บ / notebook / โหมด Manual
- ถอดกลับ: ลบ 3 บรรทัดที่สร้าง `PipelineWebhook` ใน `_pipelines()` (pipeline ยังทำงาน แค่ไม่แจ้ง n8n)

### ผลทดสอบรอบนี้
`test_pipeline_webhook` 27 checks (n8n จำลอง, + X-RMB-Token จาก Secret ชนะ manifest): local_auto / enabled false ไม่ยิง, เส้นทาง 4 ชนิดเรียงลำดับถูก, JSON + headers + ไม่ส่ง prompt, on_event คืนทันที (< 20 ms) แม้ n8n ช้า, 500→503→200 สำเร็จด้วย idempotency key เดิม, 429 ลองซ้ำ, 400 ไม่ลองซ้ำ, 5xx × 3 / timeout × 3 / ต่อไม่ได้ = log เตือนไม่ raise, HMAC ตรงกับแบบ n8n, รวมกับ PipelineRunner: n8n ล่มทุกขั้น pipeline ยังจบ done + on_pipeline_done ได้ final_path, server ผูกให้เอง · `test_build_line_message.js` 33 · `test_pipeline_runner` 59 · `test_pipeline_ui` 31 · `test_server` 221 · `test_pipeline_manifest` 130 · ยังไม่ได้ทดสอบบน Colab L4 / n8n / LINE จริง

## Automate Flow · PR C (PR #21 · Studio v2.17.0 · หน้าเว็บ ▶ Automate Flow)
แท็บย่อยที่ 3 ใน ✨ เครื่องมือเสริม (`#toolsSeg` ปุ่ม `data-sub="pf"`) คุยกับ `/api/pipeline/*` เท่านั้น

| ส่วน | ทำอย่างไร |
|---|---|
| รายการ | `GET /api/pipeline` ทุก pipeline ใน `_System/pipelines/` พร้อมสถานะ (● = กำลังรัน) และ x/n ช็อตที่เสร็จ · โหลดใหม่ทุก 2 วิตอนมีงานรัน / 10 วิตอนว่าง เฉพาะตอนแท็บนี้เปิดอยู่ |
| เลือก manifest | 📄 เลือกไฟล์ `.json` ในเครื่อง → แสดงตัวอย่าง (ยังไม่บันทึก) · JSON เสีย / ไม่มี `pipeline_id` หรือ `shots[]` = เตือน · `pipeline_id` ซ้ำกับบน Drive = เปิดตัวเดิม ไม่สร้างทับ |
| โหมด + auto_approve | สลับ 🖥 `local_auto` / 🔗 `cross_colab` + สวิตช์ ✅ `auto_approve` · ไฟล์ในเครื่อง = แก้ก่อนบันทึก · pipeline บน Drive = `POST /api/pipeline/{id}/options` (ใหม่, ปิดตอนกำลังรัน 409) |
| ▶ Run Full Pipeline | ไฟล์ในเครื่อง → `POST /api/pipeline?run=1` (บันทึกลง Drive + เริ่มรัน) · บน Drive → `POST /run` (ทำต่อจาก checkpoint) · ข้อผิดพลาด schema แสดงในกล่องเตือน |
| ความคืบหน้า | แถบสีรายช็อต (กว้างตาม `duration_sec`) + แถวช็อต: สถานะ, prompt, error, ▶ เปิดตัวร่าง/ไฟล์อัพสเกล · สี: รอ / วาดร่าง (กะพริบ) / รออนุมัติ / อนุมัติ / อัพสเกล (กะพริบ) / เสร็จ / ล้ม |
| อนุมัติ | ✅ / 🔄 รายช็อต (ไม่รันต่อเอง) · ✅ อนุมัติทั้งหมด (รันต่อทันที → อัพสเกลรวด + รวม MP4) · ⏹ หยุด · 🎬 เปิด Final MP4 |

- id ใหม่ขึ้นต้นด้วย `pf` ทั้งหมด · id เดิมคงไว้ครบ · `tabs.js` แก้แค่ให้รู้จัก sub `pf` (ไม่มี `#toolsPipe` = ทำงานเหมือนเดิม) · ไม่แตะ Broker / worker / jobs / notebook / โหมด Manual
- ถอดกลับ: ลบ `<section id="toolsPipe">`, ปุ่ม `data-sub="pf"` และ `<script src="static/pipeline.js">` ใน `index.html`

### ผลทดสอบรอบนี้
`test_pipeline_ui` 31 checks (Playwright 1440×900 + 820 กับ Studio จริง + ComfyUI จำลอง): id เดิมครบ, ไม่มี id ซ้ำเพิ่ม (`upWarn` ซ้ำมาตั้งแต่เดิม), JSON เสียถูกเตือน, เลือก manifest → สลับโหมด → ▶ Run บันทึกลง Drive → รออนุมัติ → 🔄 S02 + ✅ S01 → ▶ วาด S02 ใหม่อย่างเดียว → อนุมัติทั้งหมด → แถบเขียวครบ + Final MP4 เปิดได้, สวิตช์บน pipeline เดิมบันทึกลง manifest, id ซ้ำเปิดตัวเดิม, จอแคบไม่ล้น, กลับแท็บ Upscale ได้, ไม่มี JS error · `test_pipeline_runner` 59 · `test_server` 221 · `test_studios` 30 · `node --check` · ยังไม่ได้ทดสอบบน Colab L4 จริง

## Automate Flow · PR B (PR #20 · `pipeline_runner.py` + `/api/pipeline/*`)
ตัวคุมลำดับเรียก API เดิมของ Studio ทาง HTTP loopback เท่านั้น (ไม่ import jobs / worker / Broker) งานตัวร่างจึงเข้าคิว GPU เดียวกับโหมด Manual

| ขั้น | ทำอย่างไร |
|---|---|
| 0. Resume | `store.resume()` กู้ช็อตค้าง (draft_running → pending, upscaling → approved) + ช็อต `failed` ถูกลองใหม่: มีตัวร่างแล้ว → approved (อัปสเกลใหม่), ยังไม่มี → pending (วาดใหม่) · ช็อตที่เสร็จแล้วไม่ถูกเรนเดอร์ซ้ำ |
| 1. Import Ref | ตรวจไฟล์ required ใน `refmods/from_image/` + `from_music/` · `local_auto` ขาด = failed ทันที (บอกชื่อไฟล์) · `cross_colab` รอไฟล์จาก Colab อื่นได้ถึง 10 นาที (ตรวจทุก 15 วิ) → `assets_ready` |
| 2. Render Draft | `POST /api/jobs` 1 ช็อต / งาน = คำขอแบบ ⚡ Draft Mode: ตามสัดส่วน 864x480 / 480x864 / 960x416, Turbo, `upscale: off`, `free_vram_each_shot` (ล้าง VRAM หลังจบช็อต), `concat: false`, ช็อต `duration_sec` (6 วิ) · `@tag` ใน `refs[]` → ภาพอ้างอิง `characters` (ไฟล์ไม่บังคับที่ยังไม่มีถูกข้าม) · ช็อตล้ม → `failed` + error แล้วทำช็อตอื่นต่อ, จบรอบ = pipeline failed |
| 3. อนุมัติ | `auto_approve` true → อนุมัติเองแล้วไปต่อ · false → `awaiting_approval` จนกด approve (`/approve`) หรือส่งกลับวาดใหม่ (`/reject`) |
| 4. Batch Upscale | เริ่มเมื่อทุกช็อตอนุมัติแล้ว · `POST /api/upscale` งานเดียวทุกช็อต (ครั้งละ ≤ 50 ไฟล์, โหลดโมเดลอัปสเกลรอบละครั้ง) · ช็อตที่ไม่ได้ไฟล์อัปสเกล → failed (ตัวร่างยังอยู่) · upscaler `off` = ข้าม ใช้ตัวร่าง |
| 5. Concat MP4 | `POST /api/story/concat` (ตัดตรง: `transition_next` อื่นยังไม่รองรับ บันทึกใน log) → ย้ายเป็น `outputs/<save_dir>/<final_filename>` · ช็อตเดียว = คัดลอก · `assets.music` → ผสมเพลง (`volume`, `fade_out_sec`, ยาวเท่าวิดีโอ, วิดีโอ copy ไม่เข้ารหัสใหม่) บนดิสก์ Colab ก่อนย้ายเข้า Drive |
| ยกเลิก | `/cancel` → สั่งยกเลิกงานใน Studio ที่กำลังรอ + ช็อตค้างกลับเป็น pending, status cancelled |
| แจ้งเหตุการณ์ | `on_event(kind, data, manifest)`: step_done / awaiting_approval / pipeline_done / error (ตอนนี้ลง 📜 Live Log · PR D ต่อ webhook ผ่าน `ctx.pipeline_on_event`) · error จาก on_event ถูกกลืนเสมอ |

| API | ทำอะไร |
|---|---|
| `GET /api/pipeline` | สรุปทุก pipeline (status, progress, running) |
| `POST /api/pipeline` (`?run=1`) | สร้าง `job_manifest.json` จาก body (ตรวจ preset/upscaler กับ registry) · id ซ้ำ 409 |
| `GET /api/pipeline/{id}` | manifest + running + งาน Studio ที่กำลังรอ + progress |
| `POST /api/pipeline/{id}/run` | ▶ Run Full Pipeline / ทำต่อจาก checkpoint (202 · รันอยู่ 409) |
| `POST /api/pipeline/{id}/approve` | `{"shots"?: [...], "continue": true}` ไม่ส่ง shots = ทุกช็อตที่ draft_done |
| `POST /api/pipeline/{id}/reject` | `{"shots": [...], "continue": true}` ส่งกลับวาดใหม่ |
| `POST /api/pipeline/{id}/cancel` | หยุดกลางทาง |

- `server.py` แก้แค่เพิ่ม route + ปิด PipelineManager ตอน cleanup (สร้างครั้งแรกที่เรียก `/api/pipeline` ไม่เรียก = ไม่มีอะไรรันเพิ่ม) · ไม่แตะ `autoflow_broker.py` / `autoflow_worker.py` / `jobs.py` / หน้าเว็บ / notebook / โหมด Manual
- env ใหม่ (ไม่บังคับ): `RMB_PIPELINE_API` (ค่าเริ่มต้น `http://127.0.0.1:<port ของ Studio>`) · ใช้ `RMB_AUTOFLOW_ROOT` เดิม
- ถอดกลับ: revert ส่วน `/api/pipeline` ใน `server.py` + ลบ `pipeline_runner.py`

### ผลทดสอบรอบนี้
`test_pipeline_runner` 59 checks ผ่าน · ส่วน mock worker: auto_approve จนได้ Final MP4, หยุด awaiting_approval → reject 1 ช็อต วาดใหม่เฉพาะช็อตนั้น → อนุมัติ → อัปสเกลรวดเดียว, ตัวร่างล้ม/อัปสเกลล้มแล้วรันใหม่ทำเฉพาะช็อตที่ล้ม, Resume หลังล่มกลางช็อต, upscaler off + ช็อตเดียว + ผสมเพลง (ffmpeg จริง ยาวเท่าวิดีโอ), local_auto ขาดไฟล์, cross_colab รอไฟล์มาถึง, ยกเลิกกลางทาง, Studio ต่อไม่ได้, on_event ล้มไม่หยุด · ส่วน Studio จริง + ComfyUI จำลอง: `POST /api/pipeline` → ตัวร่างผ่าน `/api/jobs` จริง → reject/approve → `/api/upscale` (SeedVR2) → `/api/story/concat` ได้ MP4 2 ช็อต, `?run=1` จบในคลิกเดียว, 400/404/409 และงาน Manual เดิมยังรันได้ · `test_pipeline_manifest` 130 · `test_server` 221 (ไม่กระทบ) · ยังไม่ได้ทดสอบบน Colab L4 จริง

## Automate Flow · PR A (PR #19 · `pipeline_manifest.py` · ไฟล์ใหม่อย่างเดียว)
One-Click Pipeline แบ่ง 4 PR: **A** ไฟล์กลาง + Checkpoint (รอบนี้) → B `pipeline_runner.py` + `/api/pipeline/*` → C `pipeline.js` + UI → D `pipeline_webhook.py`

| ส่วน | ทำอย่างไร |
|---|---|
| ที่อยู่ไฟล์ | `/RMB_AutoFlow/_System/pipelines/<pipeline_id>/job_manifest.json` (Drive = ศูนย์กลาง, NAS ไม่เก็บไฟล์) · `pipeline_id` = `A-Z a-z 0-9 _ -` ยาว 3–64 (กัน path หลุด) |
| schema 1.0 | `schema_version`, `pipeline_id`, `title`, `created_at`/`updated_at` (ISO 8601 UTC), `status` (queued → importing → drafting → awaiting_approval → upscaling → concatenating → done / failed / cancelled), `mode`, `options`, `assets`, `shots[]`, `webhooks`, `output`, `checkpoints` · ฟิลด์ที่ไม่รู้จัก (พิมพ์ผิด เช่น `auto_aprove`) = ผิด |
| ค่าเริ่มต้น | `auto_approve` false (หยุดที่ awaiting_approval หลังตัวร่างครบ), `preset` `h3_ref2va_singularity_turbo`, `upscaler` `smart`, `aspect_ratio` 16:9 → ตัวร่าง 864x480 (9:16 → 480x864), `target_fps` 24, `resume_from_checkpoint` true · ช็อต `duration_sec` 6, `transition_next` cut · `output` → `/api/story/concat`, `pipelines/<id>/`, `<id>_final.mp4` |
| ตรวจ | assets ต้องอยู่ใน `refmods/from_image/` / `refmods/from_music/` (ห้าม `..` / path เต็ม), `@tag` ไม่ซ้ำ, `refs[]` ต้องมีใน assets, `shot_id`/`order` ไม่ซ้ำ, ≤ 60 ช็อต (เท่าเพดาน concat), webhook ต้อง http(s) + header ห้ามขึ้นบรรทัดใหม่, preset/upscaler ตรวจกับ `models_registry.yaml` ได้ (`registry_keys`) |
| mode | `local_auto` ไม่ยิง webhook เสมอ (`webhooks_active()`) · `cross_colab` ยิงเมื่อ `enabled` + `missing_assets()` บอกไฟล์ required ที่ยังไม่มาใน refmods/ |
| Checkpoint | ต่อช็อต `state`, `draft_path`, `upscaled_path`, `error`, `attempts`, `updated_at` · เปลี่ยนสถานะตามตาราง (pending → draft_running → draft_done → approved → upscaling → upscaled, failed; ข้ามลำดับ = `TransitionError`) · upscaler `off` → approved → upscaled ใช้ตัวร่าง · `set_concat_done` ต้องอัปสเกลครบ · ทำช็อตใหม่ → ล้าง `concat_done`/`final_path` |
| Resume | `recover_interrupted()` หลัง Colab ล่ม: draft_running → pending, upscaling → approved (ตัวร่างยังอยู่ ไม่เรนเดอร์ซ้ำ) · `resume_from_checkpoint` false → เริ่มใหม่หมด |
| เขียนไฟล์ | `ManifestStore`: อ่าน-แก้-เขียนใต้ `.lock` (O_EXCL, ล็อกค้าง > 30 วิ = ตาย) + `.tmp` → fsync → `os.replace` · ตรวจไม่ผ่าน = ไฟล์เดิมไม่ถูกแตะ · stdlib อย่างเดียว ไม่เพิ่ม dependency |

- ไฟล์ใหม่ 2 ไฟล์ ยังไม่มีโค้ดเดิมเรียกใช้ · ไม่แตะ `autoflow_broker.py` (v1.4.0) / `autoflow_worker.py` / `jobs.py` / server / หน้าเว็บ / notebook / โหมด Manual
- ถอดกลับ: ลบ 2 ไฟล์นี้

### ผลทดสอบรอบนี้
`test_pipeline_manifest` 130 checks ผ่าน (schema + ค่าเริ่มต้น, ข้อผิดพลาด 50+ แบบ, ลำดับสถานะช็อต, upscaler off, concat_done, Resume, โหลด/บันทึก/JSON เสีย/ไฟล์ใหญ่/`pipeline_id` ไม่ตรงโฟลเดอร์, ล็อกค้าง/timeout, เขียนพร้อมกัน 3 เธรด ไม่มีข้อมูลหาย) · upscaler ในตัวตรงกับ `config/models_registry.yaml` · ยังไม่ได้ทดสอบบน Colab L4 จริง (PR นี้ไม่ใช้ GPU)

## Unified Shell เฟส 3b (Studio v2.16.0 · ลิงก์ Colab ผ่าน Drive)
ตามการตัดสินใจข้อ 5: ลิงก์ Music Studio มาจาก `_System/studios/<id>.json` ที่ Colab เขียนลง Drive เอง ไม่ต้องใส่ Secret ด้วยมือ (Drive เป็นศูนย์กลาง NAS ไม่เก็บอะไร)

| ส่วน | ทำอย่างไร |
|---|---|
| ไฟล์แจ้งลิงก์ | `/RMB_AutoFlow/_System/studios/<id>.json` = `{id, url, state: running\|stopped, updated_at (epoch วิ), ttl_s}` · Colab แยก (rmb-music-colab PR คู่กัน) เขียนทุก ~60 วิ แบบ `.part` → rename และเขียน `stopped` ตอนปิด · root จาก env `RMB_AUTOFLOW_ROOT` (ค่าเริ่มต้น `/content/drive/MyDrive/RMB_AutoFlow`) |
| อ่าน | `studios.read_beacons()` ข้ามไฟล์ JSON เสีย, ใหญ่เกิน 64 KB, ชื่อไฟล์ไม่ผ่านกฎ id, `id` ในไฟล์ไม่ตรงชื่อไฟล์, `updated_at` ไม่ใช่ตัวเลข · `ttl_s` บีบให้อยู่ 30–3600 (ค่าเริ่มต้น 180) · URL ที่ไม่ใช่ http(s) ไม่ใช้ |
| ลิงก์ที่ใช้ | เฉพาะรายการภายนอก (ไม่มี `view`) · `url_env` (Secret/env) > ไฟล์แจ้งลิงก์ `running` ที่ยังไม่เกิน TTL > `url` ใน yaml · ฟิลด์ใหม่ `source` (env/beacon/config), `live` (on/stale/off), `live_age_s` · รายการ `view` (เช่น 🖼 Image) ไม่เปลี่ยน |
| หน้าเว็บ | `shell.js` ป้ายข้างชื่อ 🟢 เปิดอยู่ / 🟡 เงียบ / ⚪ ปิด + tooltip อายุสัญญาณ · คำใบ้ "Colab ปิดอยู่ · เปิด Colab ของสตูดิโอนี้แล้วลิงก์จะขึ้นเองภายใน 1 นาที" · โหลด `/api/studios` ใหม่ทุก 60 วิ (เฉพาะตอนแท็บเปิดอยู่) |

- ไม่แตะ Broker / worker / notebook / jobs · ไม่มีไฟล์แจ้งลิงก์ = ทำงานเหมือน v2.15 ทุกอย่าง (Secret `RMB_MUSIC_STUDIO_URL` ยังใช้ได้และชนะเสมอ)
- ถอดกลับ: ลบโฟลเดอร์ `_System/studios/` หรือ revert `studios.py` (ป้ายไฟหายเอง)

### ผลทดสอบรอบนี้
`test_studios` 30 (+10: ไฟล์สด = on + ใช้ลิงก์จากไฟล์, env ชนะ, เกิน TTL = stale ไม่ใช้ลิงก์, `stopped` = off, ไฟล์เสีย/ใหญ่/id ไม่ตรง/`updated_at` ไม่ใช่ตัวเลข ถูกข้าม, รายการ view ไม่ถูกกระทบ) · `test_server` 221 (+1: `/api/studios?force=1` อ่านไฟล์แจ้งลิงก์จาก `RMB_AUTOFLOW_ROOT`) · `node --check` · Playwright 1440×900: เมนูซ้าย 🎵 Music ขึ้น "เปิดอยู่" + tooltip "Colab เปิดอยู่ · 27 วินาทีที่แล้ว", คลิกแล้วเปิดลิงก์จากไฟล์, ไม่มี JS error · ยังไม่ได้ทดสอบบน Colab L4 จริง

## Unified Shell เฟส 3a (Studio v2.15.0 · Mini-Timeline)
ตามการตัดสินใจข้อ 4 (รอบแรก): ดู 4 แทร็กแบบอ่านอย่างเดียว + เรียงลำดับ + Trim In/Out ที่ส่งเข้า `/api/story/concat` เดิม

| ส่วน | ทำอย่างไร |
|---|---|
| แทร็ก | 🎞 Video = Take ปัจจุบันของทุกช็อตที่มีวิดีโอ (ชุดเดียวกับ 🎬 รวมเป็น 1 MP4) ความกว้างตามความยาวจริงหลัง Trim (อ่านจาก metadata ของไฟล์) · 🎙 Voice = ไฟล์เสียง `<Audio N>` ที่ Prompt ของช็อตอ้างถึง (ไม่ใช่ from_music) · 🎵 BGM = เพลงจาก `refmods/from_music/` ที่อ้างถึง (ช็อตติดกันใช้เพลงเดียวกันรวมเป็นแถบเดียว, ชื่อเพลงจาก .json คู่กัน) · 💬 Subtitle = บทพูดในเครื่องหมายคำพูด / หลัง `speaks:` · ไม้บรรทัดวินาที · Voice/BGM/Subtitle อ่านอย่างเดียว (เสียงในไฟล์รวมมาจากเสียงของแต่ละคลิปเหมือนเดิม) |
| เรียงลำดับ | ลากคลิปในแทร็ก Video ไปวางบนคลิปอื่น หรือปุ่ม ‹ ย้าย / ย้าย › = ย้ายช็อตใน `S.shots` (เหมือนปุ่ม ↑ ↓ ในการ์ดช็อต ลำดับเดียวกันทุกแท็บ) |
| Trim In/Out | คลิกคลิป → ช่อง In / Out (0.1 วิ), [ ตั้ง In / ตั้ง Out ] จากตำแหน่งที่เล่นในช่องดูคลิป, ▶ เล่นช่วงนี้ (หยุดที่ Out), ↺ ล้าง Trim · เก็บใน Take (`take.trim = [in, out]`) ไฟล์ต้นฉบับไม่ถูกแก้ |
| ส่งรวม MP4 | `storypro.js` ส่ง `trims` (คู่กับ `files`) เฉพาะเมื่อมี Trim · server `concat_trims()` ตรวจ/ตัดให้อยู่ในความยาวคลิป (เต็มคลิป = ไม่ตัด, สั้นกว่า 0.2 วิ หรือไม่ใช่ตัวเลข = 400) แล้วใส่ `trim`/`atrim` + `setpts` หน้า filter เดิม · คลิปไม่มีเสียงเติมเสียงเงียบยาวเท่าช่วงที่ตัด · ไม่มี `trims` = filter และผลเหมือนเดิมทุกอย่าง |

- ไม่แตะ Broker / worker / notebook / jobs · ขนาด/fps/ครอปของไฟล์รวมเหมือนเดิม
- ถอดกลับ: ลบ `<script src="static/minitimeline.js">` → ไม่ส่ง trims อีก (คำขอรวม MP4 กลับเป็นแบบเดิม)

### ผลทดสอบรอบนี้
`test_server` 220 (+8: ไม่มี trim / trim เต็มคลิป = ความยาวเดิม 4.02 วิ, trim [0.5–2.5] + [0.2–จบ] = 2.8 วิ ตรงผลรวม, ไฟล์ยังมีภาพ + เสียง, trim สั้น/ไม่ใช่ตัวเลข → 400, `concat_trims` ตัด Out ที่เกินความยาว) · `node --check` · Playwright 1440×900 + 390px: 4 แทร็ก (Video 2 คลิป, Voice 1, BGM 1 แถบรวม 2 ช็อต, Subtitle 1), ตั้ง In 0.5 / Out 1.5 แล้วรวม MP4 ส่ง `trims` ได้ไฟล์ 3.0 วิ, ล้าง Trim แล้วคำขอมีแค่ `files`, `name` ได้ 4.0 วิ, ลากเรียง + ปุ่มย้ายเปลี่ยนลำดับช็อต, ธีมมืด/สว่าง, ไม่มี JS error · ยังไม่ได้ทดสอบบน Colab L4 จริง

## Unified Shell เฟส 2b (รอบนี้ · Studio v2.14.0 · Character Sheet)
ตามการตัดสินใจข้อ 3: ภาพ 4 มุมมาจาก rmb-image-colab เข้า `refmods/from_image/` เป็นหลัก และคง preset `image_turnaround` ไว้เป็นทางเลือก

| ส่วน | ทำอย่างไร |
|---|---|
| ข้อมูล | `studio_characters.json` เดิม `{name, image, desc, saved_at}` + ฟิลด์ไม่บังคับ `views` = `{front, back, side, face, sheet: <ไฟล์ใน refmods/>}` · ไฟล์เก่าไม่มี `views` อ่านได้เหมือนเดิม · บันทึกจากฟอร์มเดิมในหน้าสร้างงาน (ไม่ส่ง views) เก็บ views เดิมไว้ · บนดิสก์เก็บเฉพาะค่าที่เลือกเอง |
| หาภาพมุมอัตโนมัติ | `charsheet.py`: ชื่อไฟล์ `<ชื่อ>[_- ]<front/back/side/face/sheet/turnaround/profile/closeup/head>[_vN]` เทียบกับชื่อโปรไฟล์และชื่อไฟล์ภาพโปรไฟล์ (ไม่สนตัวพิมพ์, รองรับชื่อไทย) · `from_image/` มาก่อน แล้วเวอร์ชันใหม่กว่า · ค่าที่เลือกเองชนะเสมอ · `GET /api/characters` ส่ง `views_auto` + `sheet` (ค่าที่ใช้จริง) เพิ่ม |
| API | `POST /api/characters/{name}/views {view, image}` ตั้ง/ล้างทีละมุม (กัน path นอก refmods/, มุมที่ไม่รู้จัก 400, ไม่พบตัวละคร 404) · `POST /api/characters` รับ `views` ได้ (ไม่บังคับ) |
| หน้าต่าง Character Sheet | `charsheet.js` + `#chsModal`: ซ้าย คำบรรยาย (✨ บรรยายจากภาพ ใช้ API เดิม, 💾 บันทึก) · กลาง ภาพโปรไฟล์ + ＋ ใส่ในช็อต · ขวา 4 มุม + Sheet แต่ละช่องมีป้าย "จากชื่อไฟล์ / เลือกเอง", เลือกจาก refmods/ (from_image ก่อน), ⬆ อัปโหลด (บันทึกชื่อ `<ชื่อ>_<มุม>.png` ใช้ `/api/refs/upload` เดิม), ＋ ใส่ในช็อต (`useCharacter` เดิม), ✕ ล้าง |
| 🎨 เจน 4 มุม (ทางเลือก) | เปิดหน้าสร้างงาน ตั้ง preset `h3_image_turnaround` + ภาพโปรไฟล์ใน `<Picture 1>` + Prompt แผ่น turnaround (ไม่กดเรนเดอร์ให้) · ได้ภาพแล้วใช้เป็น ref แล้วตั้งในช่อง Sheet |
| แท็บ 👤 ตัวละคร | การ์ดตัวละครมีแถบรูปเล็ก F/B/S/F และปุ่ม 📋 Sheet |

- ไม่แตะ Broker / worker / notebook / jobs · @ Autocomplete และโหมด Manual ไม่เปลี่ยน
- ถอดกลับ: ลบ `<script src="static/charsheet.js">` (ปุ่ม 📋 Sheet หายเอง) · ฝั่งเซิร์ฟเวอร์เพิ่มฟิลด์อย่างเดียว เข้ากันกับไฟล์เดิม

### ผลทดสอบรอบนี้
`test_charsheet` 16 (ใหม่: จับชื่อไฟล์มุม, from_image ก่อน, ไม่ดึงภาพตัวละครอื่น, ไฟล์เก่าไม่มี views, ข้ามข้อมูลเสีย) · `test_server` 212 (+10: หาภาพมุม, ตั้ง/ล้างมุม, ค่าที่เลือกเองชนะ, ฟอร์มเดิมไม่ลบ views, กัน path/มุมผิด/ไม่พบ, ดิสก์ไม่เก็บค่าคำนวณ) · `test_studios` 20 · `node --check` · Playwright 1440×900 + 390px: แถบรูปเล็กบนการ์ด, เปิด Sheet เห็น Front/Side จากชื่อไฟล์, เลือก Back เอง, อัปโหลด Face, บันทึกคำบรรยายแล้ว views ยังอยู่, ล้าง Back, ใส่ภาพ Side ในช็อต, 🎨 เปิดหน้าสร้างงานด้วย `h3_image_turnaround`, ธีมมืด/สว่าง, ไม่มี JS error · ยังไม่ได้ทดสอบบน Colab L4 จริง

## Unified Shell เฟส 2c (รอบนี้ · Studio v2.13.0 · Shot Editor)
ตามลำดับที่อนุมัติ (2d > 2a > **2c** > 2b > 3a > 3b): ปรับการ์ดช็อตให้เหมือน Shot Editor ของโปรแกรมอ้างอิง โดยไม่เขียนปุ่มทำงานใหม่และไม่แตะหลังบ้าน

| ส่วน | ทำอย่างไร |
|---|---|
| คอลัมน์ Preview ขวา | วิดีโอของ Take ปัจจุบัน (ไฟล์อัพสเกลถ้ามี) เล่นในการ์ด · ยังไม่เรนเดอร์ = ภาพเริ่มช็อตหรือภาพตัวละครแบบจาง + สถานะ · คำอธิบาย Take #k/n · Approved/Draft · UP · ความยาว · ปุ่มใหญ่ ▶ Render ช็อตนี้ / 🔄 New Take = กดปุ่ม `.sp-new` ของ storypro.js (seed ใหม่, เก็บ Take เดิม, ใช้โหมด Draft/Final เดิม) · ⇆ เทียบ Before/After เมื่อ Take อัพสเกลแล้ว · ซ่อนรูปย่อในแถบ Take เพราะซ้ำกับ Preview |
| ภาพตัวละครบนการ์ด | ใต้ Prompt แสดงภาพที่ Prompt อ้างถึง (`<Picture N>` → ช่องภาพอ้างอิงเดิม พร้อมชื่อ) + ภาพเริ่มช็อต · อัปเดตตอนพิมพ์ · ฉาก S01 … อยู่ที่แถบ Take เดิม |
| 🎥 Camera Templates | หน้าต่าง `#camModal` ค้นหาได้ (ชื่อ + ข้อความ) แบ่งหมวด เคลื่อนกล้อง / มุมภาพ / แสง / เสียง-บทพูด / อื่น ๆ · ใช้คีย์ลัด Prompt ชุดเดิมจาก manage.js (รวมพรีเซตของฉัน ไม่รวมที่ซ่อน) · คลิก = แทรกท้าย Prompt ของช็อตนั้นแบบเดียวกับคลิกคีย์ลัด + นับสถิติการใช้ · กดได้หลายท่า · Enter = รายการแรก |
| มุมมอง | `🎞 Shot Editor` (ค่าเริ่มต้น) / `☰ ตาราง (เดิม)` จำใน `localStorage.rmbShotView` · จอ ≤ 860px Preview อยู่ใต้ Prompt |

- Draft → Approve, Take ‹ ›, 🪄 AI Fix, ▶ รายช็อต, ↑ ↓ ✕, ภาพเริ่มช็อต, เชื่อมภาพต่อเนื่อง, Upscale Approved ไม่เปลี่ยน (เป็นปุ่มเดิมในการ์ด)
- ถอดกลับ: กด ☰ ตาราง (เดิม) หรือลบ `<script src="static/shoteditor.js">` ใน `index.html`

### ผลทดสอบรอบนี้
`test_server` 202 (index.html มี Shot Editor + `#camModal` และแม่แบบการ์ดช็อตเดิมครบ) · `test_studios` 20 · `node --check` ทุกไฟล์ · Playwright 1440×900 + มือถือ 390px กับ ComfyUI จำลอง: การ์ด 2 คอลัมน์, Preview เล่นไฟล์ Take, ช็อตว่างแสดง "ยังไม่เรนเดอร์", ภาพ Alice แสดงในการ์ดที่มี `<Picture 1>`, ค้นหา "orbit" เจอ 1 ท่า + หมวดแสง 7 ท่า แทรกใน Prompt ช็อต 3 ถูกช็อต, ปุ่มใหญ่เรนเดอร์ช็อต 3 ได้ Take ใหม่แสดงใน Preview, ✅ Approve เดิมทำงาน + Upscale Approved (2), สลับตาราง (เดิม) ได้, ธีมมืด/สว่าง, ไม่มี JS error · ยังไม่ได้ทดสอบบน Colab L4 จริง

## Unified Shell เฟส 2a (รอบนี้ · Studio v2.12.0 · แท็บย่อย Drama)
ตามแผนที่ผู้ใช้อนุมัติ (ลำดับ 1 > 1b > 2d > 2a > 2c > 2b > 3a > 3b): แบ่งหน้าสตอรี่บอร์ดเป็นแท็บย่อยแบบเดียวกับโปรแกรมอ้างอิง โดยย้ายการ์ดเดิมเข้าแท็บ ไม่เขียนใหม่ และไม่แตะหลังบ้าน (Broker / worker / notebook / jobs)

| แท็บ | มีอะไร |
|---|---|
| 📜 บท | การ์ด ✨ แตกสคริปต์เป็นหลายช็อต (`#splitBox`, ภาพหลัก `#lockImg`, `#script`, `#splitBtn`) · แตกเสร็จสลับไปแท็บ Storyboard & VDO ให้เอง · 🎬 แตกเป็น Storyboard จากหน้าสร้างงาน/คลังผลงานเปิดแท็บนี้ |
| 👤 ตัวละคร | โปรไฟล์จาก `GET /api/characters` (ปุ่ม ＋ ใส่ในช็อต = `useCharacter` เดิม, 🔒 ภาพหลัก) + ภาพจาก Image Studio ใน `refmods/from_image/` (48 ล่าสุด, ตั้งเป็นภาพหลักได้) · ⚙ จัดการโปรไฟล์ = ไปคอลัมน์ซ้ายของหน้าสร้างงาน · Character Sheet 4 มุมทำในเฟส 2b |
| 🎬 ฉาก | ช็อตที่ 🔗 ต่อเฟรมกันรวมเป็นฉาก S01, S02 … (ข้อมูลเดียวกับแถบ Timeline) แสดงช่วงช็อต ความยาว Approved/Draft/Empty และปุ่มไปแก้ช็อต |
| 🎞 Storyboard & VDO | โหมดเรนเดอร์ (⚙ / ⚡ Draft / 💎 Final), การ์ดช็อตเดิมทั้งหมด (Take, ✅ Approve, 🔄 New Take, 🪄 AI Fix), + เพิ่มช็อต, ▶ เรนเดอร์ทั้งคิว |
| ⏱ Timeline | แถบ Timeline เดิม (⚡ Render Missing, ✨ Upscale Approved, ▶ Play All, 🎬 รวมเป็น 1 MP4, 🔗/✂) + ช่องดูคลิป: คลิกคลิปที่เรนเดอร์แล้วเล่นในหน้านี้ (ช็อตที่ยังไม่เรนเดอร์พาไปที่การ์ดช็อต) · Mini-Timeline 4 แทร็กทำในเฟส 3a |
| ☰ ทั้งหมด | แสดงทุกการ์ดในหน้าเดียวเหมือน v2.11 |

- จำแท็บล่าสุดใน `localStorage.rmbStorySub` · ยังไม่เคยเลือก: มีช็อตแล้วเปิด Storyboard & VDO ไม่มีเปิด บท · ← → เลื่อนแท็บเมื่อโฟกัสที่แถบแท็บ (ไม่ใช้ Alt+1–6 เพราะเป็นคีย์โหมดอินพุตเดิม)
- id ปุ่ม/ช่องเดิมครบ งานที่รันอยู่ไม่สะดุดเมื่อสลับแท็บ (ซ่อนด้วย CSS ไม่ลบ DOM) · Draft → Approve, Upscale Approved, @ Autocomplete, โหมด Manual ไม่เปลี่ยน
- ถอดกลับ: ลบ `<script src="static/storytabs.js">` ใน `index.html` → ทุกการ์ดแสดงหน้าเดียวแบบเดิม (แผงใหม่ซ่อนอัตโนมัติ)

### ผลทดสอบรอบนี้
`test_server` 201 (index.html มีแถบแท็บย่อย, แผงใหม่ และ id การ์ดเดิมครบ) · `node --check` ทุกไฟล์ · Playwright 1440×900 + มือถือ 390px: ทุกแท็บแสดงเฉพาะการ์ดของตัวเองและแผงขวาทุกแท็บ, ☰ ทั้งหมดเหมือนเดิม, ตัวเลขบนแท็บถูก (ตัวละคร 2 · ฉาก 2 · ช็อต 3 · Approved 1), คลิกคลิปใน Timeline เล่นในช่องดูคลิป / คลิปว่างไปแท็บช็อต, ตั้งภาพหลักจาก `from_image/` ได้, ใส่ตัวละครในช็อตได้, จำแท็บหลังรีโหลด, ธีมมืด/สว่าง, ไม่มี JS error · ยังไม่ได้ทดสอบบน Colab L4 จริง

## ไอคอนเส้นบาง + ธีม Dark Neon (รอบนี้ · Studio v2.11.0 · หน้าเว็บอย่างเดียว)
ผู้ใช้ขอเพิ่มจากเฟส 2d: ไอคอนเล็กสไตล์ Modern iOS (SVG เส้นบาง 14–16px stroke 1.5–1.75 มน) แทน emoji และธีม Dark Neon Gradient จำกัดโซน (พื้นหลัง + แถบบนเท่านั้น) โดยคง id/ฟีเจอร์/ระบบสลับธีมเดิม และแยกให้ถอดกลับง่าย

| หัวข้อ | ทำอย่างไร |
|---|---|
| ไอคอน | `icons.js`: ไอคอนวาดเอง 60+ ตัว (viewBox 24, stroke 1.6, `round`) ไม่ใช้ไฟล์ของ Apple · แปลง emoji → `<svg class="ico">` เฉพาะในปุ่ม หัวการ์ด เมนู ป้าย สถานะ ช่องวางไฟล์ (ไม่แตะ textarea/input/select/option/log/code) · `MutationObserver` แปลงข้อความที่ JS เปลี่ยนภายหลังในเฟรมถัดไป (ปุ่มเรนเดอร์, ปุ่มธีม ฯลฯ) · emoji ที่ไม่มีในรายการคงเดิม · ไม่แก้ HTML/id เดิม · ปิดเฉพาะเครื่อง: `localStorage.rmbIcons = "emoji"` |
| ธีม | `theme-neon.css` เฉพาะ `[data-theme="dark"]`: พื้นหลังไล่ `#07070c` → `#0c0c16` + radial ambient จาง ชมพู `#ff2d95` / ม่วง `#8b5cf6` / น้ำเงิน `#3b82f6` / แดง `#ef4444` · แถบบนเข้มโปร่ง + เส้นนีออนบางด้านล่าง · แถบขั้นตอน/เมนูซ้าย/ท้ายจอเข้มเรียบ · กล่องงาน (การ์ด, Prompt, การ์ดช็อต, ฟอร์ม, หน้าต่าง, Timeline) พื้นทึบ `#13141d`/`#161822` เส้นขอบโปร่ง 7–12% ไม่มี blur/เรือง · ปุ่มหลักม่วง→น้ำเงิน เงาบาง |
| ถอดกลับ | ลบ `<link ... theme-neon.css>` และ `<script ... icons.js>` ใน `index.html` (มีหมายเหตุกำกับ) → กลับเป็นหน้าตา v2.10 · ธีมสว่างและปุ่ม 🌙/☀ เดิมทำงานเหมือนเดิม |

### ผลทดสอบรอบนี้
`test_server` 200 (index.html มี `icons.js` + `theme-neon.css` และ id เดิมครบ) · `node --check` · Playwright 1600×900: แปลงเป็นไอคอน 188 จุด, ไม่เหลือ emoji ที่มองเห็นนอกช่องพิมพ์, ปุ่มเรนเดอร์/ปุ่มธีมที่ JS เปลี่ยนข้อความยังเป็นไอคอน, สลับธีมมืด ↔ สว่างได้, ไม่มี JS error · ยังไม่ได้ทดสอบบน Colab L4 จริง

## Unified Shell เฟส 2d (รอบนี้ · Studio v2.10.1 · ⇆ Before/After)
ผู้ใช้ merge PR #12 แล้วสั่งเริ่มเฟสถัดไปตามลำดับ (2d) · การตัดสินใจของผู้ใช้: หน้าแรกคง 🎬 สร้างงาน, Image Edit = เร็ว ๆ นี้, Character Sheet ให้ rmb-image-colab เจนเข้า `refmods/from_image/` (คง `image_turnaround`), Mini-Timeline 3a = ดู 4 แทร็ก + เรียง + Trim ผ่าน `/api/story/concat`, ลิงก์ Music ทำใน 3b ผ่าน `_System/studios/<id>.json`

| หัวข้อ | ทำอย่างไร |
|---|---|
| หา Before | `compare_pair()`: (1) ประวัติงาน: ผลที่ `upscaled` ตรงกับไฟล์ → `file` ของผลเดียวกัน (แม่นสุด, รองรับไฟล์ใน `uploads/` ที่ผลไปอยู่ราก และอัพสเกลต่อ 2 รอบ = เทียบกับไฟล์ก่อนหน้า) (2) ชื่อไฟล์: `naming.source_stems()` ตัด `_UP-`/`_UP_` จากท้ายสุดก่อน หาไฟล์ชนิดเดียวกันชื่อตรง โฟลเดอร์เดียวกันก่อน แล้วทั้ง `outputs/` (ข้าม `.`/`_`) ใหม่สุดก่อน · path นอก outputs / ไม่ใช่ผลอัพสเกล / ไม่มีต้นฉบับ → 404 |
| หน้าต่าง | `compare.js`: ซ้อน After ใต้ Before ตัดด้วย `clip-path` · ลากบนภาพ / ตัวเลื่อน / ลูกศร ←→ · วิดีโอ After เป็นตัวหลัก Before ตามเวลาเดียวกัน (คลาด > 0.08 วิ กรอให้ตรง) · Space เล่น/หยุด · ปิดแล้วปล่อยไฟล์วิดีโอ · ขนาดทั้งสองไฟล์จาก ffprobe · ภาพนิ่งใช้ได้เหมือนกัน |
| ไม่แตะ | งานอัพสเกล (Batch/Smart, Manual, AutoFlow), ชื่อไฟล์ผลลัพธ์, ไฟล์บน Drive (อ่านอย่างเดียว) |

### ผลทดสอบรอบนี้
`test_server` 200 (+6: Before จากประวัติ + ขนาด, ไฟล์ uploads/ → ราก, อัพสเกลต่อ 2 รอบ, หาจากชื่อไฟล์, 404 สามกรณี, ไฟล์ยังอยู่) · `test_naming` 19 (+3 `source_stems`) · `node --check` ทุกไฟล์ · Playwright: คลังผลงาน → ⇆ เปิดหน้าต่าง, คลิกบนภาพเลื่อนเส้นแบ่ง, เล่นพร้อมกัน (ต่างกัน 0.01 วิ), Esc ปิดแล้วปล่อยวิดีโอ, ปุ่ม ⇆ เทียบ ในหน้า Upscale เปิดหน้าต่างโดยไม่เลือกไฟล์ · ไม่มี JS error · ยังไม่ได้ทดสอบบน Colab L4 จริง


## Unified Shell เฟส 1 (รอบนี้ · Studio v2.10.0 · หน้าเว็บอย่างเดียว)
ผู้ใช้ขอปรับ UI เป็น Desktop-first Unified Shell (Left Sidebar + Top Status Bar + Modular Workspace) โดยคงหลังบ้าน/ฟีเจอร์เดิม 100% · แผนเต็ม 3 เฟส + ทางเลือกสถาปัตยกรรมอยู่ในเอกสารแผน (ลิงก์ในเธรดโปรเจกต์) · รอบนี้ทำแค่โครงเฟส 1 ที่เล็กและถอดกลับได้

| หัวข้อ | ทำอย่างไร |
|---|---|
| Registry | `config/studios.yaml`: groups + items (`view` หน้าเดิม / `sub` ของเครื่องมือ / `in_modes` ของหน้าสร้างงาน / `url` หรือ `url_env` ลิงก์ Colab แยก / `status: soon` / `order`) · `studio/studios.py` ตรวจทุกฟิลด์ รายการผิดถูกข้ามพร้อมข้อความ (ไม่ล้ม) · url รับเฉพาะ http(s) · `WORK_DIR/studios.local.yaml` ทับทีละฟิลด์ / `hidden: true` · ไฟล์หลักเสีย → เมนูว่าง หน้าเว็บกลับไปใช้แท็บบน |
| API | `GET /api/studios` (แคช 30 วิ, `?force=1`, ⟳ Sync ล้างแคช) คืน `items`, `groups`, `errors`, `ui_version` |
| เมนูซ้าย | `static/shell.js`: วาดจาก registry · ไฮไลต์ตามหน้า + โหมดอินพุต (Image = p2i, Video = โหมดอื่น) + sub ของเครื่องมือ (Upscale / 3D) · ⇤ ย่อเหลือไอคอน · ☰ กลับแท็บแบบเดิม (จำใน localStorage) · ⚙ ตั้งค่า → 🧭 เปิด/ปิด · จอ ≤ 1180px ไม่แสดง |
| Home | การ์ดทุกสตูดิโอ + คำอธิบาย · สตูดิโอภายนอกที่ยังไม่ตั้งลิงก์บอกชื่อ Secret ที่ต้องใส่ · error ของ registry แสดงใต้การ์ด · แท็บ 🏠 บนแถบแท็บเดิมด้วย, `Alt+H` |
| แถบบน | `RMB Studio` + `v2.10.0` · 💾 `free_gb` ของ Drive จาก Monitor เดิม · 🧩 Models → Dashboard ส่วนตรวจโมเดล · ไฟ ComfyUI / Drive / Gemini / AutoFlow, ปุ่ม AutoFlow, CU, RAM/VRAM, Live Log, ⚙ คงเดิม |
| ไม่แตะ | หลังบ้านทั้งหมด (jobs, AutoFlow worker/Broker, Batch/Smart Upscale, Draft → Approve, from_image/from_music, @ Autocomplete, โหมด Manual) · id ของปุ่ม/ช่องเดิมทุกตัว · คีย์ลัดเดิม · ค่าเริ่มต้นหน้าแรกยังเป็น 🎬 สร้างงาน (ผู้ใช้เดิมไม่สะดุด) |

### ผลทดสอบรอบนี้
`test_studios` 20 (ใหม่: ไฟล์จริงไม่มี error + ลำดับเมนู, ทุกเมนูชี้หน้าเดิม, env URL + กัน `javascript:`, รายการผิด 13 แบบถูกข้ามพร้อมข้อความ, local ซ่อน/ทับ/เพิ่มสตูดิโอใหม่, local เสีย/ไฟล์หลักเสียไม่ล้ม) · `test_server` 194 (+3: `/api/studios` ครบ, ชี้หน้าเดิม, index.html ยังมีแท็บเดิม/Upscale/Upscale Approved/ปุ่ม AutoFlow) · `node --check` ทุกไฟล์ใน `static/` · Playwright (1600×900 + มือถือ 420×860): ไม่มี JS error (มีแค่ 502 จาก ComfyUI ที่ไม่ได้เปิดในเครื่องทดสอบ), เมนู 10 รายการ, Home 9 การ์ด, Enhance → Upscale, 3D → C++ 3D, Image → p2i, Video → i2v, คลิกโหมดอินพุตแล้วไฮไลต์ตาม, Drama → สตอรี่บอร์ด, Music ไม่มีลิงก์ → toast บอก Secret, Alt+H / Alt+D, ย่อเมนู 60px, แท็บแบบเดิมกลับมา (workspace left 0), มือถือไม่แสดงเมนูซ้าย · ไม่ได้แตะไฟล์ที่ test อื่นครอบคลุม (worker / Broker / n8n / NUC) · ยังไม่ได้ทดสอบบน Colab L4 จริง

## เพลง from_music + ลำดับคิว (รอบนี้ · Studio v2.9.2 · worker 1.1.1 · Broker v1.4.0)
การตัดสินใจของผู้ใช้หลังรีวิว PR #10: (1) เพลงจาก music-colab ไปที่ `refmods/from_music/` (2) Upscale มาก่อนเมื่อ priority เท่ากัน (3) VRAM 60% ยังไม่ปรับ (4) n8n `advance` เก็บรอบหน้า (5) ความยาวช็อต Manual เป็นแค่ป้ายเตือน

| หัวข้อ | ทำอย่างไร |
|---|---|
| ที่เก็บเพลง | `RMB_Video_Source/refmods/from_music/` อยู่ใน input ของ ComfyUI → Studio สแกนเห็น (`ref_media().audios`) และ `LoadAudio` อ่านได้ · `ref_media().music` = เพลงใน from_music พร้อม `title`/`bpm`/… จาก `.json` คู่กัน |
| ย้ายของเดิม | `music_bridge.migrate_legacy_audio()` ตอนเปิด Studio (background thread): คัดลอกเสียง + `.json` จาก `audio/` → `from_music/` แบบ `.part` → rename · **ไม่ลบต้นฉบับ** · ครั้งเดียวต่อไฟล์ (`.migrated_from_audio.json` จำขนาด + mtime: ผู้ใช้ลบจาก from_music แล้วไม่ฟื้น) · ปลายทางมีไฟล์ขนาดเท่ากัน → ข้าม · ชื่อชนเนื้อหาต่าง → `_from_audio` ไม่เขียนทับ · `RMB_MUSIC_MIGRATE=0` ปิด · `POST /api/music/migrate` สั่งซ้ำ |
| สัญญา music-colab | [`docs/MUSIC_HANDOFF.md`](docs/MUSIC_HANDOFF.md): `VIDEO_DIR/refmods/from_music/<stem>.wav|.flac` (+ `<stem>.json`), mp3/opus → WAV 48 kHz, เขียน `.part` → rename, ห้ามขึ้นต้น `.`/`_`, ห้ามเขียนทับเงียบ · repo rmb-music-colab ไม่ได้แก้ในรอบนี้ (ผู้ใช้แก้เอง) |
| เมนู @ | ส่วน 🎵 เสียง/เพลง (from_music ก่อน) เมื่อโมเดลรับเสียงอ้างอิง (`caps.ref_media` / `caps.audio` เงื่อนไขเดียวกับช่องเสียง) → ใส่ช่องเสียง + แทรก `<Audio N>` · ชิป 🎵 แสดงชื่อเพลง |
| ไฟล์ใหม่ไม่ต้องรีเฟรช | เปิดเมนู @ / กลับมาที่แท็บ (focus, visibilitychange) → `GET /api/refs` (เว้น 8 วิ) ถ้ารายการเปลี่ยน วาดแกลเลอรี refmods + ช่องภาพ/เสียง + เมนูใหม่ (เดิมรอรอบ `loadState` 60 วิ และแกลเลอรีไม่อัปเดต) |
| ชื่อซ้ำต่างโฟลเดอร์ | ชื่อ @ ไม่ซ้ำ: stem เดียว → `@alice` เหมือนเดิม · ซ้ำ → `@<โฟลเดอร์>_<stem>` (เช่น `@from_image_alice`, `@chars_alice`) ซ้ำอีก → path เต็ม · `@alice` ที่กำกวมขึ้นชิป ⚠ บอกไฟล์ที่ชน ไม่เดาไฟล์แรก · การ์ด Dashboard ใช้ชื่อเดียวกัน |
| ลำดับคิว | `queueOrder_()` ใน Broker: priority − aging (ทุก `aging_minutes` = 30 นาทีดีขึ้น 1 ขั้น สูงสุด `aging_max_boost` = 2 ขั้น ไม่ต่ำกว่า 1) → ชนิดงาน `upscale` < `render_drafts` < `gen_references` → `created_at` → `job_id` · `claim` ตอบ `order` เพิ่ม (worker 1.1.1 เขียน log เหตุผล) · action `queue_order` อ่านอย่างเดียว · `settings.aging_*` ไม่บังคับใน schema (คิวเดิมใช้ได้) · `priority` ในไฟล์ไม่เปลี่ยน |
| เข้ากันได้ | Broker v1.4.0 กับ worker 1.1.0 / 1.0.x: ไม่อ่าน `order` ทำงานเหมือนเดิม · worker 1.1.1 กับ Broker v1.3.x: ไม่มี `order` log ไม่เพิ่มข้อความ · โหมด Manual ไม่ผ่าน Broker ไม่กระทบ |

ไม่ได้แตะตามที่ตกลง: `RMB_VRAM_FREE_MIN_RATIO` (ยัง 60%), n8n เรียก `advance`, ล็อกความยาวช็อต Manual (ยังเป็นป้ายเตือน)

ส่วนเสริมที่ทำในรอบนี้ (เล็ก ปลอดภัย)
- `POST /api/music/migrate`: สั่งคัดลอกซ้ำได้โดยไม่ต้องรีสตาร์ท Studio (เช่นหลังวางเพลงเพิ่มใน `audio/` ระหว่างที่ music-colab ยังไม่อัปเดต)
- action `queue_order` ของ Broker: ดูว่าทำไมงานไหนได้ก่อน (debug ลำดับคิวข้ามโปรเจกต์โดยไม่ต้องเปิดไฟล์คิว)
- `settings.aging_minutes` / `aging_max_boost` ปรับได้ในไฟล์คิวโดยไม่ต้องแก้โค้ด (0 = ปิด aging)
- ชิป `<Audio N>` ใต้ช่อง Prompt (เดิมแสดงเป็นข้อความเฉย ๆ) และชิป ⚠ สำหรับ @ชื่อกำกวม

### ผลทดสอบรอบนี้
`test_autoflow_worker` 91 (+3 `order_note`) · `test_server` 191 (+3: เริ่ม Studio คัดลอกเพลงเดิมเข้า from_music พร้อม title/bpm, ต้นฉบับยังอยู่, `/api/music/migrate` ไม่คัดลอกซ้ำ) · `test_music_bridge` 12 (ใหม่: ไม่ลบต้นฉบับ, ข้ามไฟล์ไม่ใช่เสียง/.part/ซ่อน, ชื่อชนไม่เขียนทับ, ครั้งเดียวต่อไฟล์, ไม่ฟื้นไฟล์ที่ผู้ใช้ลบ, .json เสียไม่ล้ม) · Broker sim 113 (+15: upscale ก่อนเมื่อเท่ากัน, priority ต่างยังตาม priority, ลำดับชนิดงาน, aging/เพดาน/ไม่ต่ำกว่า 1/ปิดได้/ปรับได้, `queue_order`, `claim` ข้ามโปรเจกต์จริง) · `test_autoflow` 29 · `test_autoflow_schemas` 71 · `test_cpp3d` 45 · `test_workflows` ALL OK · `test_cu_ledger` 14 · `test_naming` 16 · `test_nuc_worker` 106 · n8n `test_lib` 62 · validator ตัวอย่าง ERROR 0 / WARN 0 · Playwright หน้า Studio: ไม่มี JS error, เมนู @ แสดง `@chars_alice` / `@from_image_alice` / 🎵 Rainy Bangkok, ภาพใหม่ใน from_image ขึ้นโดยไม่รีโหลด, เลือกเพลงแล้วได้ `<Audio 1>` + ชิป 🎵 · n8n `e2e.js` รันไม่ได้ในเครื่องนี้ (ต้องมี n8n CLI จริง ผลเหมือน branch ก่อนแก้) · ยังไม่ได้ทดสอบบน Colab L4 / Apps Script จริง

## Batch Upscale (PR #10 · worker 1.1.0 · Broker v1.3.1)
กติกาที่ผู้ใช้ยืนยัน: ล้าง VRAM หลังทุกช็อต **เฉพาะตัวร่าง (Draft)** ส่วน Final Upscale โหลดโมเดลรอบเดียวต่อชุด

| หัวข้อ | ทำอย่างไร |
|---|---|
| ลำดับรอบ | `AutoflowWorker.upscale()` แบ่งงานเป็นชุดละ `RMB_AUTOFLOW_UPSCALE_BATCH` ช็อต (ค่าเริ่มต้น 8, 1 = ทีละช็อตแบบเดิม, 0 = ทั้งงาน) ในชุด claim ทุกช็อต → `_pick_pass()` เลือกโมเดลที่ไม่มีช็อตไหนต้องใช้ทีหลังก่อน (SeedVR2 ก่อน FlashVSR) → `_upscale_pass()` รันทุกช็อตที่ถึงขั้นนั้นโดยไม่ล้าง VRAM ระหว่างช็อต → `/free` + ตรวจ `/system_stats` ครั้งเดียวต่อรอบ → `_upscale_settle()` ส่งผลช็อตที่จบ |
| ล้าง VRAM | ก่อนรอบแรกของชุด, หลังจบทุกรอบโมเดล, ทันทีหลังช็อตที่ล้ม (OOM ไม่ลาม), และก่อนปล่อย `gpu_lock` เมื่องาน Manual รอ GPU (Manual เริ่มบน VRAM ว่างเหมือนเดิม) · `vram_freed` ที่ส่ง Broker = ผลล้างจริงหลังรอบ (ล้างไม่ผ่าน 2 ครั้ง → คืน `pending_upscale` OOM แต่ผลที่เสร็จอยู่ในแคช รอบหน้าข้ามได้) |
| Smart | `wb.resolve_smart(..., hero=)`: VOCAL/DIALOGUE → SeedVR2, B-ROLL → FlashVSR 1.1, ช็อตที่ storyboard ติด `"upscale_hero": true` → `smart.hero` (SeedVR2 → FlashVSR 2K) · Manual ไม่รู้ชนิดช็อตจึงยังใช้ `default` เดิม |
| คุณภาพ | คง SeedVR2 `temporal_overlap: 3` (2–4), `color_correction_method: lab`, ไฟล์กลาง CRF 12 ทุกขั้น ตั้งชื่อจาก ffprobe + เครื่องมือที่ใช้จริง |
| ล้มกลางทาง | รอบ 2 ขึ้นไปล้ม → ใช้ไฟล์จากรอบก่อนหน้า (เช่น `_UP-1080p_SeedVR2.mp4`) ส่ง `done` พร้อม `reason: fallback ...` ใน history (`content_hash` แยกจากสูตรเต็ม ไม่นับเป็นแคชของสูตรเต็ม) · รอบแรกล้ม/เขียน Drive ไม่ได้ → `pending_upscale` ตามเพดาน attempt · ไฟล์ชั่วคราวใน `outputs/autoflow/` ลบทุกกรณี · ช็อตที่จบขั้นสุดท้ายเขียน Drive + แคชทันที (Colab ดับกลางชุดไม่เสียงาน) |
| lease | ช็อตที่รอรอบถัดไปค้างสถานะ `upscaling` นานขึ้น: heartbeat ส่ง `shot_ids` ทุกช็อตที่ถือ (Broker v1.3.1 ต่ออายุทั้งหมดในคำขอเดียว ตอบ `lost_shot_ids` ให้ข้ามเฉพาะช็อตนั้น) · Broker v1.3.0 ที่ deploy อยู่ยังใช้ได้: worker หมุน `shot_id` ทีละช็อต (8 ช็อต × 60 วิ < lease 600 วิ) |
| ข้อจำกัดที่พบ | โหนด FlashVSR ของ 1038lab สร้าง pipeline ใหม่ทุกครั้งที่รัน (`init_pipe` → `del pipe`) จึงประหยัดได้แค่ `/free` + ตรวจ VRAM ระหว่างช็อต และไฟล์โมเดลอยู่ใน page cache · SeedVR2 ใช้ `UNETLoader`/`VAELoader` ของ ComfyUI ที่แคชผลข้าม prompt ได้เต็มที่ (โหลดครั้งเดียวต่อรอบ) · ตัวเลข CU ที่ประหยัดได้จริงต้องดูจาก `load_s` บน L4 |

ส่วนเสริมที่ทำในรอบนี้ (เล็ก ปลอดภัย ไม่เปลี่ยนพฤติกรรมหลักของ Manual)
- Manual อัพสเกล 2 ต่อ: รอบกลาง (SeedVR2) บันทึก CRF 12 แทนค่าบันทึกอัตโนมัติ ลดการเสียรายละเอียดตอนเข้ารหัสซ้ำในรอบ FlashVSR (ไฟล์รอบกลางใหญ่ขึ้น รอบสุดท้ายเหมือนเดิม)
- Manual อัพสเกลช็อตใดล้ม: ล้าง VRAM ก่อนช็อตถัดไป (เดิมทำต่อทันที OOM มักลามทั้งรอบ)
- Manual ความยาวช็อต: ป้าย ⚠️ / คำเตือนในบรรทัดเฟรมเมื่ออยู่นอก 5–8 วิ (ℹ️ 9–10 วิ) เฉพาะ preset กริด H3 ยังเลือก 3–15 วิได้ตามเดิม ตั้งช่วงที่ `video.recommended_seconds` / `max_recommended_seconds`
- worker หยุดกลางชุด (ปิดสวิตช์ / lease หลุด): ช็อตที่เสร็จแล้วยังส่งผล ช็อตที่ไม่เสร็จปล่อยให้ reconcile คืนคิว

ตรวจสอบหัวข้อถัดไป (ยังไม่แก้โค้ด เป็นข้อเสนอใน PR)
- เพลงจาก `rmb-music-colab` ("ส่งเข้า Video") ถูกคัดลอกไป `RMB_Video_Source/audio/` แต่ Studio สแกนเฉพาะ `refmods/` (= input ของ ComfyUI) จึงไม่เห็น และ `LoadAudio` อ่านนอก input ไม่ได้ · ใน repo นี้ยังไม่มีหน้า MV Canvas
- ภาพจาก `rmb-image-colab` ใน `refmods/from_image/` Studio เห็นอยู่แล้ว (สแกน `refmods/` แบบ recursive) และ `@ชื่อ` ใช้ชื่อไฟล์ (stem) ได้ แต่รายการโหลดตอนเปิดหน้า ภาพใหม่ต้องรีเฟรช และชื่อซ้ำต่างโฟลเดอร์จะชนกัน · `main` ของ rmb-image-colab ยังมีแค่ initial commit (งานอยู่ใน branch PR ที่ยังไม่ merge)

### ผลทดสอบรอบ Batch Upscale
`test_autoflow_worker` 88 (+15: ลำดับรอบ SeedVR2 → FlashVSR, ไม่ล้างระหว่างช็อตในรอบ, ช็อตเด่น, OOM ช็อตเดียว, fallback, รอบแรกล้ม, แบ่งชุด, `lost_shot_ids`, หลีกทาง Manual) · `test_server` 188 (+2: Manual CRF 12 รอบกลาง / ล้าง VRAM หลังช็อตล้ม) · Broker sim 98 (+3 heartbeat `shot_ids`) · `test_autoflow` 29 · `test_autoflow_schemas` 71 · `test_cpp3d` 45 · `test_workflows` ALL OK · `test_cu_ledger` 14 · `test_naming` 16 · `test_nuc_worker` 106 · n8n `test_lib` 62 · validator ตัวอย่าง ERROR 0 / WARN 0 · Playwright หน้า Studio: ไม่มี JS error, ป้ายเตือนความยาวแสดงที่ 3/4/12/15 วิ · ยังไม่ได้ทดสอบบน Colab L4 / Apps Script จริง

## Stability Hotfix R1–R3 (PR #9 merge แล้ว)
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
