# บทวิเคราะห์เส้นทาง rmb-video-colab ↔ Drive `_System/pipelines/` ↔ n8n ↔ LINE OA

สถานะ ณ PR D (Studio v2.17.0 + `pipeline_webhook.py`) · ยังไม่ได้ทดสอบบน Colab L4 / n8n / LINE จริง

```
 Colab L4 ──────────────────────────────────────────────┐
 │ Studio (aiohttp :7860, cloudflared tunnel)            │
 │  ├ pipeline_runner ── HTTP loopback ─▶ /api/jobs, /api/upscale, /api/story/concat (คิว GPU เดียวกับ Manual)
 │  ├ pipeline_manifest ── drive.mount (FUSE) ─▶ Drive /RMB_AutoFlow/_System/pipelines/<id>/job_manifest.json
 │  └ pipeline_webhook ── HTTPS POST (คิวในหน่วยความจำ) ─▶ n8n /webhook/rmb-pipeline ─▶ LINE push API ─▶ LINE OA
 └───────────────────────────────────────────────────────┘
 Colab อื่น (image / music) ── Drive ─▶ refmods/from_image, from_music  (cross_colab รอไฟล์ ≤ 10 นาที)
```

## 1. จุดคอขวด

| # | จุด | ผลกระทบ | แนะนำ |
|---|---|---|---|
| B1 | **โควตา LINE Push** แพ็กเกจฟรีไทย 300 ข้อความ/เดือน (Reply API ไม่นับ) | แจ้งทุกช็อต MV 20 ช็อต ≈ 25 ข้อความ/เรื่อง → หมดใน ~12 เรื่อง | ค่าเริ่มต้น `milestones` (≈ 3–4 ข้อความ/เรื่อง) แล้ว · เฟสถัดไปใช้ Reply API เมื่อผู้ใช้กดปุ่ม (ฟรี) + สรุปรายวันแทนรายขั้น |
| B2 | **Drive FUSE** (`drive.mount`) เขียน manifest + fsync ทุกครั้งที่สถานะเปลี่ยน | ช้าหลักร้อย ms–วินาที และไฟล์จาก Colab อื่นเห็นช้า (sync ล่าช้า) | ยอมรับได้ (เขียนไม่กี่สิบครั้ง/เรื่อง) · ห้ามให้หลายเครื่องเขียน manifest เดียวกัน (ดู S4) |
| B3 | **ไฟล์ล็อก `.lock` บน Drive** กันได้เฉพาะในเครื่องเดียว | ถ้า n8n/Colab อื่นเขียน manifest ผ่าน Drive API พร้อมกัน → เขียนทับกัน | ให้ Colab ที่รัน pipeline เป็นผู้เขียนคนเดียว · คำสั่งจากภายนอกส่งเป็นไฟล์ใน `commands/` (ดูเฟสถัดไป) |
| B4 | คิว webhook อยู่ในหน่วยความจำ | Colab ถูกตัดกลางทาง → การแจ้งที่ค้างหาย (สถานะจริงยังอยู่ใน manifest) | เฟสถัดไป: n8n Watchdog อ่าน manifest ที่ `updated_at` เก่าเกิน N นาทีแล้วแจ้งเอง |
| B5 | Colab ไม่มีทางเข้าจากภายนอกที่เสถียร (URL tunnel เปลี่ยนทุกครั้ง) | n8n สั่ง Colab ตรง ๆ ไม่ได้ | คำสั่งกลับต้องเป็นแบบ **pull** (Colab อ่านจาก Drive) ไม่ใช่ push เข้า Colab |
| B6 | n8n บน DS220+ (RAM 2 GB) | งานนี้เบามาก (≤ หลักสิบ execution/เรื่อง) | เปิด execution pruning, เก็บ log ≤ 7 วัน |
| B7 | `/api/story/concat` ต่อแบบตัดตรง | `transition_next` อื่นยังไม่มีผล | ทำ xfade ใน concat endpoint ใหม่เมื่อต้องการ (ไม่แตะของเดิม) |

## 2. ความเสี่ยงด้านความปลอดภัย

| # | ความเสี่ยง | ระดับ | สถานะ / แนะนำ |
|---|---|---|---|
| S1 | **Studio ไม่มีการยืนยันตัวตน** และเปิดผ่าน cloudflared tunnel: ใครได้ URL ก็เรียก `/api/pipeline/*`, `/api/jobs` (เผา CU), อ่าน `outputs/` ได้ | **สูง** (มีมาก่อน pipeline) | ใส่ Cloudflare Access หรือ token ของ Studio (header/cookie) ก่อนแชร์ URL · อย่าใส่ลิงก์ Studio ในการ์ด LINE จนกว่าจะมี auth |
| S2 | Token ใน `webhooks.headers` ของ manifest = เก็บความลับบน Drive (สำรอง/แชร์/เปิดใน Claude Desktop ได้) | กลาง | แก้แล้ว: `RMB_PIPELINE_WEBHOOK_TOKEN` จาก Colab Secrets ชนะค่าใน manifest · ให้ `headers` ว่าง |
| S3 | **n8n self-hosted เปิดสู่อินเทอร์เน็ต** · ปี 2026 มีช่องโหว่ระดับวิกฤต เช่น CVE-2026-21858 ("Ni8mare", ไม่ต้องล็อกอิน, รุ่น 1.65.0–1.120.4) และ CVE-2026-25049 | **สูง** | อัปเดต n8n เป็นรุ่นล่าสุดเสมอ · Reverse Proxy เปิดเฉพาะ `/webhook/*` · หน้า Editor เข้าผ่าน VPN / Tailscale / LAN เท่านั้น · เปิด 2FA |
| S4 | ผู้เขียน manifest หลายราย (Colab + n8n + Claude Desktop) | กลาง | Claude Desktop เดิมเป็น `_System` อ่านอย่างเดียวอยู่แล้ว · n8n ส่งคำสั่งเป็นไฟล์ใหม่ใน `commands/` เท่านั้น |
| S5 | URL webhook ใน manifest = Colab POST ไปที่ใดก็ได้ที่ไฟล์บอก (SSRF / ข้อมูลรั่ว ถ้ามีคนแก้ไฟล์บน Drive ได้) | ต่ำ–กลาง | เฟสถัดไป: env `RMB_PIPELINE_WEBHOOK_ALLOW=n8n.example.com` จำกัดโฮสต์ · payload ไม่มี prompt / headers อยู่แล้ว |
| S6 | ปลอม/ยิงซ้ำ webhook ถ้า token รั่ว | ต่ำ | HMAC + timestamp ±5 นาที (ไม่บังคับ) + idempotency key + `X-Line-Retry-Key` มีแล้ว |
| S7 | LINE Channel Access Token แบบ long-lived | กลาง | เก็บใน n8n Credentials (เข้ารหัส) เท่านั้น · ออก token ใหม่ทุก 3–6 เดือน หรือใช้ stateless channel token v3 · อย่า export workflow พร้อม credential |
| S8 | LINE User ID ของเจ้าของฝังอยู่ในโค้ด workflow เดิม (`RMB_LINE_Webhook.json`, `RMB_Notify_Gate.json` ในโฟลเดอร์โปรเจกต์) | ต่ำ (ไม่ใช่ความลับ แต่เป็นข้อมูลส่วนตัว) | workflow ใหม่อ่านจาก env `RMB_LINE_DEFAULT_TO` / ค่าที่ตั้งใน n8n · ไม่ commit ID จริงเข้า repo |
| S9 | Webhook ตอบ 200 ก่อน push LINE | ต่ำ | ตั้งใจให้ Colab ไม่รอ · ความล้มเหลวฝั่ง LINE ดูใน n8n Executions · เพิ่ม Error Workflow ของ n8n แจ้งช่องทางสำรอง (อีเมล) ได้ |

## 3. จุดที่น่าปรับปรุง (เล็ก ทำได้ทันที)

1. **Allowlist โฮสต์ webhook** (S5) ใน `pipeline_webhook.py` ประมาณ 10 บรรทัด
2. **ปุ่ม URI ในการ์ด LINE** เปิด Final MP4 บน Drive (ต้องได้ file id จาก Drive ซึ่งฝั่ง Colab หาได้ผ่าน FUSE xattr หรือ n8n ค้นด้วย Google Drive node)
3. **Heartbeat ใน manifest** (`checkpoints.heartbeat_at` ทุก 60 วิระหว่างรัน) ให้ n8n แยก "ช้า" กับ "Colab ตาย" ได้
4. **Outbox บน Drive** เมื่อ webhook ล้มครบ 3 ครั้ง (รูปแบบเดียวกับ `_System/events/` ของ Broker) แล้ว n8n เก็บตก

## 4. ไอเดียเฟสถัดไป

### 4.1 Two-way: Approve / Reject ตัวร่างจากแชท LINE (แนะนำทำก่อน)

```
LINE การ์ด 🟡 รออนุมัติ  [✅ อนุมัติทั้งหมด] [🔄 S02] [▶ ดูตัวร่าง]
   │ postback data: pf=approve&id=<pipeline_id>&rev=<updated_at>  (≤ 300 ตัว)
   ▼
n8n RMB_LINE_Webhook เดิม (mizo-flow-webhook): ตรวจ x-line-signature + owner userId + webhookEventId ไม่ซ้ำ
   │ เพิ่มเส้นทาง prefix "pf=" → Google Drive node สร้างไฟล์ใหม่
   ▼  _System/pipelines/<id>/commands/<ts>_<uuid>.json  {"action":"approve","shots":null,"rev":"...","by":"line","event_id":"..."}
   │  ตอบกลับด้วย Reply API (ไม่กินโควตา): "รับคำสั่งแล้ว กำลังอัปสเกล"
   ▼
Colab: pipeline_commands.py (ไฟล์ใหม่) วนอ่าน commands/ ทุก 15 วิ เฉพาะ pipeline ที่ awaiting_approval
   ├ ตรวจ rev ตรงกับ manifest (กันกดการ์ดเก่า = stale card) + คำสั่งไม่เกิน 24 ชม.
   ├ store.update → approve / reject (ใช้ฟังก์ชัน PR A เดิม) แล้ว PipelineManager.start → อัปสเกลรวด + รวม MP4 เอง
   └ ย้ายไฟล์คำสั่งไป commands/done/ (idempotent) → pipeline_done แจ้งกลับผ่าน webhook ตามเดิม
```
- Colab ยังเป็นผู้เขียน manifest คนเดียว (แก้ B3/S4) และไม่ต้องเปิดทางเข้า Colab (แก้ B5)
- ใช้ได้ทั้ง `auto_approve: false` บนมือถือ โดยไม่ต้องเปิดหน้า Studio
- ถ้าใช้ State Broker (GAS) เดิมเป็นตัวกลางแทน Drive node ได้ (มี LockService + idempotency อยู่แล้ว) แต่ต้องเพิ่ม route ใหม่ใน Broker ซึ่งตอนนี้ห้ามแตะ (v1.4.0) จึงเสนอแบบไฟล์คำสั่งก่อน

### 4.2 แจ้งสถานะ Colab runtime / ยอด CU ผ่าน n8n
- **Colab เงียบ**: Studio เขียน `_System/studios/<id>.json` (`updated_at`, `ttl_s`) อยู่แล้ว (v2.16) → n8n Schedule ทุก 10 นาที อ่านด้วย Google Drive node → `running` แต่เงียบเกิน TTL = "Colab อาจถูกตัด / หมดเวลา"
- **Pipeline ค้าง**: manifest ที่ `status` อยู่ระหว่างรัน แต่ `updated_at` เก่าเกิน 30 นาที → แจ้ง + ปุ่ม ▶ ทำต่อ (ผ่าน commands/)
- **CU ใกล้หมด**: Workflow 3 (Watchdog) เดิมมี `RMB_CU_LOW_THRESHOLD` อยู่แล้ว → เพิ่มอ่าน `colab_cu_ledger.json` (บัญชี CU กลางของ Studio) แจ้งเมื่อต่ำกว่าเกณฑ์ หรือคาดว่าหมดภายใน N ชั่วโมงจากอัตราใช้ (`cu_rate`)
- **สรุปรายวัน 1 ข้อความ** (Flex carousel): pipeline ที่เสร็จ / ค้าง / ล้ม + CU ที่ใช้ → ประหยัดโควตามากกว่าแจ้งรายขั้น

### 4.3 อื่น ๆ
- แจ้งเฉพาะ Final ที่ผ่าน QC: ต่อ Final QC (ffprobe + blackdetect + volumedetect) ของ NUC patch เข้ากับ pipeline_done
- Gemini Paid Tier 1 ใน n8n ดูตัวร่างแล้วให้คะแนน 4 ด้าน (แบบ Dual-Track QC ของ Director skill) ก่อนส่งการ์ดรออนุมัติ แนบคะแนนในการ์ด
- Rich menu ใน LINE OA: "สถานะ pipeline ล่าสุด" → Reply API (ฟรี) อ่าน manifest ล่าสุดจาก Drive
