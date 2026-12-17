# Deploy State Broker (Google Apps Script)

State Broker เป็นผู้เขียนคนเดียวของ `manifest.json` และ `_System/active_queue.json` ทุกเครื่อง (n8n, NUC, Colab) เรียกผ่าน HTTPS แทนการเขียนไฟล์เอง ใช้บัญชี Google เดียวกับ Drive ไม่มีค่าใช้จ่าย

## ขั้นตอน (ประมาณ 10 นาที)

1. เปิด [script.google.com](https://script.google.com) ด้วยบัญชีที่เป็นเจ้าของโฟลเดอร์ `RMB_AutoFlow` → **New project** → ตั้งชื่อ `RMB AutoFlow Broker`
2. ลบโค้ดเดิมใน `Code.gs` แล้ววางเนื้อหาทั้งหมดจาก [`state_broker.gs`](state_broker.gs) (v1.4.0) → กด 💾 (ชื่อไฟล์ใน Apps Script เป็นอะไรก็ได้)
3. ⚙ **Project Settings**
   - Time zone: `(GMT+07:00) Bangkok`
   - **Script properties** → Add: `ROOT_FOLDER_ID` = id ของโฟลเดอร์ `RMB_AutoFlow` (ส่วนท้ายของ URL `https://drive.google.com/drive/folders/<id>`)
   - (ไม่บังคับ) `LINE_OWNER_USER_IDS` = userId ของ LINE ที่สั่งงานได้ คั่นด้วย `,`
   - (แนะนำ) `BROKER_SECRET` = สุ่ม 48–64 ตัว (เช่น `python -c "import secrets;print(secrets.token_hex(32))"`) เมื่อตั้งแล้วทุกคำขอต้องมี `ts` + `sig` = hex(HMAC-SHA256(BROKER_SECRET, `ts.action.key`)) นาฬิกาต่างได้ ±300 วินาที กันการยิงคำขอเก่าซ้ำแม้ token รั่ว
4. กลับไป Editor เลือกฟังก์ชัน `setupTokens` → **Run** → อนุญาตสิทธิ์ Drive (ครั้งแรกจะมีหน้าเตือน "Google hasn't verified this app" กด Advanced → Go to ... เพราะเป็นสคริปต์ของคุณเอง)
   - ระบบสร้าง `TOKEN_N8N`, `TOKEN_NUC`, `TOKEN_COLAB_VIDEO`, `TOKEN_COLAB_IMAGE`, `TOKEN_COLAB_MUSIC` ใน Script properties (ยาว 64 ตัว) ถ้าเคยรันแล้ว รันซ้ำได้ ระบบสร้างเฉพาะตัวที่ยังไม่มี
5. **Deploy** → **New deployment** → ⚙ เลือก **Web app**
   - Execute as: **Me**
   - Who has access: **Anyone** (ปลอดภัยด้วย token ในทุกคำขอ ไม่มี token = ปฏิเสธ)
   - กด Deploy แล้วคัดลอก **Web app URL** (`https://script.google.com/macros/s/.../exec`)
6. ใส่ URL + token ให้แต่ละเครื่อง

| เครื่อง | ตัวแปร |
|---|---|
| NUC (`.env`) | `BROKER_URL`, `BROKER_TOKEN` = `TOKEN_NUC`, `BROKER_SECRET` |
| n8n (env ของ container) | `RMB_BROKER_URL`, `RMB_BROKER_TOKEN` = `TOKEN_N8N`, `RMB_BROKER_SECRET` |
| Colab rmb-video-colab (Secrets) | `RMB_BROKER_URL`, `RMB_BROKER_TOKEN` = `TOKEN_COLAB_VIDEO`, `RMB_BROKER_SECRET` |
| Colab rmb-image-colab (Secrets) | `RMB_BROKER_URL`, `RMB_BROKER_TOKEN` = `TOKEN_COLAB_IMAGE`, `RMB_BROKER_SECRET`, `IDEOGRAM_API_KEY` |
| Colab rmb-music-colab (Secrets) | `RMB_BROKER_URL`, `RMB_BROKER_TOKEN` = `TOKEN_COLAB_MUSIC` (ส่งได้แค่ใบงาน `put_ticket` ช่องทาง `rmb_music_button`), `RMB_BROKER_SECRET` |

ถ้าตั้ง `BROKER_SECRET` ใน Apps Script ต้องใส่ค่าเดียวกันให้ทุกเครื่องก่อน ไม่งั้นทุกคำขอจะได้ `UNAUTHORIZED` (Colab ทั้ง 3 repo รองรับแล้ว: ใส่ `RMB_BROKER_SECRET` ใน Colab Secrets)

อัปเดตจากเวอร์ชันก่อน: วางโค้ด `state_broker.gs` ใหม่ → รัน `setupTokens` อีกครั้ง (ได้ `TOKEN_COLAB_MUSIC`) → **Deploy → Manage deployments → Edit → New version** (URL เดิม)
v1.3.0 ไม่ต้องเพิ่ม token หรือ Script property ใหม่ (manifest เดิมใช้ต่อได้ ช็อตที่ไม่มี `takes[]` / `shot_type` ทำงานแบบเดิม)
v1.3.1 (Batch Upscale): `heartbeat` รับ `shot_ids` ต่ออายุ lease ทุกช็อตที่ worker ถือไว้ในคำขอเดียว และตอบ `lost_shot_ids` · ไม่มี token/property ใหม่ แค่ Deploy → New version (URL เดิม) · ถ้ายังไม่อัปเดต Colab ใช้ได้ต่อ: worker หมุนต่ออายุทีละช็อตแทน และจำกัดชุดอัพสเกลไว้ 8 ช็อต (lease 600 วิ ยังไม่หมด)
v1.4.0 (ลำดับคิวข้ามโปรเจกต์): `claim` เลือกงานตาม priority หลังบวก aging (รอครบ 30 นาที ดีขึ้น 1 ขั้น สูงสุด 2 ขั้น) → priority เท่ากัน `upscale` มาก่อน → `created_at` · ตอบ `order` เพิ่ม (worker เก่าไม่อ่าน) · action ใหม่ `queue_order` (อ่านอย่างเดียว) · ปรับได้ที่ `active_queue.settings.aging_minutes` (0 = ปิด) / `aging_max_boost` ไม่ตั้ง = ค่าเริ่มต้น · ไม่มี token/property ใหม่ แค่ Deploy → New version (URL เดิม) · ข้ามจาก v1.3.0 มา v1.4.0 ได้เลย (รวม v1.3.1)

7. ทดสอบ: เปิด `{Web app URL}?action=health` ในเบราว์เซอร์ ต้องได้ `{"ok":true,...}` และจาก NUC: `python nuc/nuc_worker.py check`

**แก้โค้ดภายหลัง**: วางโค้ดใหม่ → Deploy → **Manage deployments** → ✏ → Version: **New version** → Deploy (URL เดิมใช้ต่อได้)

## วิธีเรียก

```http
POST {Web app URL}
Content-Type: application/json

{"token": "...", "action": "transition", "key": "J20261215-0007:S04:done:2",
 "args": {"project_id": "20261215_RainyBangkok", "shot_id": "S04", "from": "rendering_draft", "to": "review",
          "worker_id": "colab_video-L4-3f9a1c22", "patch": {"draft": {"seed": 3684021957, "...": "..."}}}}
```

- Apps Script ตอบด้วย redirect 302 ไคลเอนต์ต้อง follow redirect (`requests` และ n8n HTTP Request ทำให้อัตโนมัติ)
- ตอบกลับ `{"ok": true, "data": ..., "rev": 58}` หรือ `{"ok": false, "code": "CONFLICT", "error": "..."}`
- ส่ง `key` (idempotency key) ทุกคำขอที่เปลี่ยนข้อมูล ถ้าเครือข่ายหลุดแล้วส่งซ้ำด้วย key เดิม Broker ตอบ `duplicate` ไม่ทำซ้ำ
- `BUSY` = รอล็อกเกิน 30 วินาที ให้ลองใหม่ด้วย key เดิม

| action | ใครเรียก | ใช้ทำอะไร |
|---|---|---|
| `health` | ทุกคน | ตรวจว่า Broker ทำงาน |
| `get_manifest`, `get_queue` | ทุกคน | อ่านสถานะล่าสุด (Colab ต้องอ่านทางนี้ ไม่อ่านผ่าน drive.mount) |
| `create_project` | n8n | สร้างโฟลเดอร์โปรเจกต์ครบชุด + manifest rev 1 |
| `approve_storyboard` | n8n | ok_sb: ตั้ง storyboard เป็น approved + บันทึก `approved_sha256` |
| `init_shots` | n8n | สร้าง `shots[]` / `references[]` จาก storyboard + audio_map |
| `set_stage`, `set_paused` | n8n | เปลี่ยนขั้นโปรเจกต์ / หยุดคิว |
| `mark_card_sent` | n8n | บันทึกว่าส่งการ์ด Gate แล้ว คืน `card_rev` ให้ใส่ในปุ่ม postback |
| `gate_command` | n8n | คำสั่งจาก LINE: กันซ้ำด้วย `webhook_event_id`, ปฏิเสธการ์ดเก่า (`stale_card`), retry/upscale เปลี่ยนสถานะช็อตและสร้างงานในล็อกเดียว |
| `reconcile` | n8n (ทุก 5 นาที) | คืนงาน/ช็อตที่ lease หมดอายุ (ครบ 3 ครั้ง = failed) ลบ worker ที่เงียบเกิน 15 นาที |
| `ingest_events` | n8n | นำเข้าไฟล์เหตุการณ์สำรองใน `_System/events/` |
| `enqueue` | n8n | เพิ่มงาน (กันซ้ำด้วย `idempotency_key`) |
| `register_worker`, `unregister_worker`, `claim`, `heartbeat`, `job_done` | Colab | รับงานและต่ออายุ lease |
| `transition` | Colab, n8n | เปลี่ยนสถานะช็อตตามตาราง (ตรวจ `from`, สิทธิ์, lease, seed ซ้ำ, ล้าง VRAM) ตัวร่างเสร็จ → เพิ่มเทคใน `takes[]` (ชื่อไฟล์ต้องมี `_a{attempt}_` ของรอบนี้ กันทับเทคเก่า) `draft.attempt` ไม่รีเซ็ต |
| `select_take` | n8n (LINE `เทค 4 2` ผ่าน `gate_command` คำสั่ง `take`) | เลือกเทคเก่ากลับมาใช้: คืน `draft.path/seed/content_hash/probe` จาก `takes[]` ตั้ง `selected_take_id` (ช็อตที่ pending_draft / failed กลับเป็น review ไม่ต้องเรนเดอร์ใหม่) |
| `take_qc` | n8n, NUC | บันทึกผลตรวจของเทค (`qc_status` pass / fail / pending + `qc_notes`) จาก Vision QC หรือ `post_render_hooks` |
| `patch` | n8n, NUC, colab_image | แก้เฉพาะส่วนที่ได้รับอนุญาต (NUC: `grids`, `final.*`, `cleanup.*`, `files.audio_map`, `inputs.master_audio`) |

## เมื่อ Broker ล่ม (outbox)

worker เขียนไฟล์ใหม่ชื่อไม่ซ้ำลง `_System/events/` เช่น `20261215T041210Z_nuc_grid_r1.json` เนื้อหา `{"actor": "nuc_worker", "action": "patch", "key": "...", "args": {...}}` (เขียนเป็น `.part` แล้วเปลี่ยนชื่อ) n8n เรียก `ingest_events` เพื่อนำเข้าตามลำดับเวลา ไฟล์ที่ทำแล้วย้ายไป `_System/events/done/`

## โควตาที่ควรรู้

- Apps Script บัญชีส่วนตัว: รันพร้อมกันได้ราว 30 คำขอ, คำขอละไม่เกิน 6 นาที, เวลารันรวมของ trigger 90 นาที/วัน (Web app ไม่นับเป็น trigger)
- heartbeat ทุก 60 วินาที + reconcile ทุก 5 นาที ใช้ไม่ถึง 2,000 คำขอต่อวันต่อ Colab 1 เครื่อง
- ทดสอบตรรกะทั้งหมดได้บนเครื่องด้วย `node docs/autoflow/broker/test_broker_sim.js` (จำลอง DriveApp ด้วยโฟลเดอร์จริง)
