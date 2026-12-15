# BUILD_STATUS

**สถานะ: 🟡 IN_PROGRESS (RMB AutoFlow · เฟส 1 (Schema v1) และเฟส 2 (NUC worker) เสร็จ รอสั่งเฟส 3)**

งาน: RMB AutoFlow ระบบผลิตวิดีโอ AI 2–5 นาทีอัตโนมัติ คู่ขนานกับโหมด Manual เดิม · เฟส 1 = Schema ไฟล์กลาง + State Broker + Claude Desktop · เฟส 2 = สคริปต์ฝั่ง Intel NUC

Branch: `claude/project-thread-07zuyj` (ยังไม่เปิด Pull Request จนถึงเฟส 4) · งานก่อนหน้า: Studio v2.4.0 Smart Output Naming + Upscale Video Only (`b59fcba`) ✅ COMPLETED

| # | ส่วน | ไฟล์หลัก | สถานะ |
|---|---|---|---|
| 0 | ไฟล์สถานะงาน | `BUILD_STATUS.md` | ✅ เสร็จ |
| 1 | JSON Schema v1 (Draft 2020-12): manifest, active_queue, storyboard, audio_map, inbox_ticket พร้อม `rev`, `lease`, `attempt`, `content_hash`, `history`, `card_rev`, `processed_event_ids` และกริดเฟรม 17k+5 | `docs/autoflow/schemas/*.schema.json` | ✅ เสร็จ (อัปเดต v1) |
| 2 | ไฟล์ตัวอย่างกรอกครบ: MV 20 ช็อตบนกริดเฟรม (Gate 3 รอบ 2, S04 กำลังเรนเดอร์ถือ lease), ละครสั้น 20 ช็อต (Gate 1), คิวงาน, ใบงาน 2 แบบ | `docs/autoflow/examples/` | ✅ เสร็จ (อัปเดต v1) |
| 3 | ตัวตรวจไฟล์ (schema + กริดเฟรม + ตารางสถานะ + lease/attempt/CU/card_rev ข้ามไฟล์) | `docs/autoflow/tools/validate_autoflow.py` | ✅ เสร็จ (อัปเดต v1) |
| 4 | State Broker (Google Apps Script) ผู้เขียนคนเดียวของ manifest + active_queue: LockService, idempotency key, rev, ตารางสถานะ, lease/heartbeat/reconcile, LINE dedup + stale_card, outbox | `docs/autoflow/broker/Code.gs`, `DEPLOY.md`, `test_broker_sim.js` | ✅ เสร็จ (ใหม่) |
| 5 | Claude Desktop: Filesystem MCP 2.4.3 สำหรับ Windows NUC (`_System` อ่านอย่างเดียว) + คู่มือติดตั้ง | `docs/autoflow/claude_desktop/claude_desktop_config*.json`, `SETUP_WINDOWS_NUC.md` | ✅ เสร็จ |
| 6 | System Prompt: Showrunner / Scriptwriter / Continuity Reviewer (อัปเดตเป็น `rev` + กริดเฟรม + continuous) | `docs/autoflow/claude_desktop/SYSTEM_PROMPT.md` | ✅ เสร็จ (อัปเดต v1) |
| 7 | README (ownership ผ่าน Broker, กติกาข้อมูล, state machine, Gate, คิวงาน) | `docs/autoflow/README.md` | ✅ เสร็จ (อัปเดต v1) |
| 8 | เฟส 2: NUC worker: webhook server (HMAC + idempotency), หั่นเสียงกริดเฟรม 17k+5 ด้วย DP, voice master ละคร, ตาราง 3x3 ติดเลขช็อต < 500KB, Image Proxy URL ให้ LINE, ต่อคลิปตัวเต็ม 2–5 นาที, cleanup, outbox | `nuc/nuc_worker.py`, `nuc/requirements.txt`, `nuc/.env.example`, `nuc/README.md` | ✅ เสร็จ |
| 9 | ทดสอบ | `tests/test_autoflow_schemas.py`, `tests/test_nuc_worker.py` | ✅ เสร็จ |
| 10 | เฟส 3: n8n workflows (Inbound & Kickoff, Quality Gate & LINE Control, CU Watchdog + reconcile) | – | ⏳ รอสั่ง |
| 11 | เฟส 4: Queue Worker ที่คุยกับ Broker / Upscale Only / Smart Naming / ปุ่ม AutoMV ใน 3 repo + PR | – | ⏳ รอสั่ง |

## สรุปเฟส 1 (Schema v1)
- ไม่แก้โค้ด Studio เดิม (`studio/`, notebook, workflows) โหมด Manual ทำงานเหมือนเดิม
- เวลาทุกช่องนับเป็นเฟรมที่ 24 fps: `trim_frames` 120–175 (เป้าหมาย 144, ช็อตสุดท้าย 24–175), `render_frames` = 17k+5 ที่เล็กที่สุดที่ครอบ (124/141/158/175), ตัวร่าง 864x480 / 480x864, ปิดอัพสเกลในขั้นร่าง, `free_vram_after_each_shot: true` และ `vram_freed` ทุกช็อต (Broker ไม่รับผลที่ไม่ได้ล้าง VRAM)
- Drive `/RMB_AutoFlow/` เป็นศูนย์กลาง n8n (Gemini API Paid Tier) เป็น stateless, State Broker บน Apps Script เป็นผู้เขียน manifest/คิวคนเดียว, Claude Desktop (Claude Pro) เขียนบทผ่าน MCP ไม่ใช้ Claude API แบบเสียเงิน
- กันงานซ้ำ: idempotency key ทุกคำขอ, `webhookEventId` ของ LINE, `card_rev` บนปุ่ม postback, `content_hash` รายช็อตให้ Colab ข้ามงานที่เคยเรนเดอร์ (ประหยัด CU)

## สรุปเฟส 2 (NUC)
- หั่นเสียง: librosa หาบีต/จุดลงห้อง, พลังงานเสียงร้องรายเฟรม (เลือกแยกเสียงร้องด้วย Demucs ได้), ขอบท่อนจาก Gemini ขยับไปที่จุดลงห้อง แล้ว DP เลือกจุดตัดที่จุดหายใจ/ขอบท่อน ตัดเสียงตรงตัวอย่าง (1 เฟรม = 2000 ตัวอย่างที่ 48 kHz) ไม่มีความคลาดเคลื่อนสะสม
- ต่อคลิป: ตัดด้วยเลขเฟรม, ครอปเต็มเฟรมเป็น 1920x1080 / 2560x1440, dissolve 12 เฟรมที่ไม่ทำให้เวลาเลื่อน, ทิ้งเสียง H3 แล้ววางเสียงมาสเตอร์ไฟล์เดียว, x264 CRF 17 slow +faststart AAC 320k เข้ารหัสครั้งเดียว
- ไม่เก็บไฟล์บน NAS: ทำงานในดิสก์ของ NUC แล้วเขียน Drive แบบ `.part` + เปลี่ยนชื่อ

## ผลทดสอบ
- `tests/test_autoflow_schemas.py` ALL OK (60): schema ถูกต้อง, ตัวอย่างผ่าน ERROR 0 / WARN 0, กรณีผิด (กริดเฟรม, continuous, lease, history, dedup, CU, probe, content_hash ฯลฯ) ถูกจับได้
- `node docs/autoflow/broker/test_broker_sim.js` ALL OK (44): จำลอง DriveApp บนสำเนาตัวอย่าง ไล่ทุก action แล้วตรวจไฟล์ผลลัพธ์ด้วย validator
- `tests/test_nuc_worker.py` ALL OK (71): เพลงสังเคราะห์ 121.625 วินาที หั่นได้ 2919 เฟรมต่อกลับตรงทุกตัวอย่าง, ตาราง 3x3 ทุกหน้า < 500KB, Image Proxy (ลายเซ็นผิด/หมดอายุ/path นอกขอบเขต), HMAC + idempotency, ต่อคลิป 1920x1080 ทุกช็อตตรงเฟรมรวมจุด dissolve, เสียงมาสเตอร์แทนเสียง H3, ละครวางเสียงพากย์ตามช่อง, outbox เมื่อ Broker ล่ม (ffmpeg 6.1.1, Python 3.13 บน Linux)
- ยังไม่ได้ทดสอบบน Windows NUC, Drive for desktop, Apps Script และ Cloudflare Tunnel จริง
- ไม่ได้รัน test ของ Studio ซ้ำ เพราะไม่มีไฟล์โค้ด Studio เปลี่ยน
