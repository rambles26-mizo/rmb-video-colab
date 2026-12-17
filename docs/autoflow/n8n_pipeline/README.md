# n8n + LINE OA สำหรับ Automate Flow (`pipeline_webhook.py`)

Workflow **`RMB_Pipeline_Notify.json`** รับ `POST` จาก `studio/pipeline_webhook.py` (PR D) แล้ว Push การ์ด Flex (ธีม Dark Slate เดียวกับ `RMB_Notify_Gate`) เข้า LINE OA ใช้ได้ทั้ง n8n Cloud และ n8n self-hosted บน Synology DS220+

```
Colab (rmb-video-colab) ──POST JSON──▶ n8n  Webhook_RMB_Pipeline ─▶ Build_LINE_Message ─▶ Push_LINE_Pipeline ──▶ LINE OA
   X-RMB-Token, X-RMB-Event,             (path rmb-pipeline,          (เลือกข้อความตาม event,     (api.line.me push,
   X-RMB-Idempotency-Key                  Header Auth = X-RMB-Token)    กันซ้ำ, นโยบายจำนวน)        X-Line-Retry-Key)
```

| event (`X-RMB-Event`) | มาจากช่องใน manifest | การ์ด LINE |
|---|---|---|
| `step_done` | `webhooks.on_step_done` | 🔵 อัปสเกลรวดเสร็จ / รวม MP4 เสร็จ / ❌ ตัวร่างช็อตไหนล้ม (ค่าเริ่มต้น **milestones** ไม่แจ้งตัวร่างที่ผ่านทีละช็อต) |
| `awaiting_approval` | `webhooks.on_step_done` | 🟡 ตัวร่างครบ รออนุมัติ + ช็อตที่รอ |
| `pipeline_done` | `webhooks.on_pipeline_done` | 🟢 Final MP4 เสร็จแล้ว + path ใน `outputs/` |
| `error` | `webhooks.on_error` | 🔴 Pipeline มีปัญหา + ขั้นที่ล้ม + ช็อตที่ล้ม + วิธีทำต่อ |

ทั้งสามช่องใช้ URL เดียวกันได้ (`.../webhook/rmb-pipeline`) เพราะ workflow แยกตาม `event` เอง

---

## 1. ค่าลับ 3 ตัวอยู่ตรงไหน

| ค่า | ใส่ที่ไหน | ห้ามใส่ที่ไหน |
|---|---|---|
| **`LINE_CHANNEL_ACCESS_TOKEN`** | n8n › **Credentials** › *Header Auth* ชื่อ `LINE_MIZO_Flow_Auth` · Name = `Authorization` · Value = `Bearer <token>` (ถ้ามี credential นี้จาก `RMB_Notify_Gate` อยู่แล้ว ใช้ตัวเดิมได้เลย) | ในโค้ด Code node, ในไฟล์ JSON ที่ export, ใน `job_manifest.json` |
| **`LINE_USER_ID`** (U + hex 32 ตัว) | self-hosted: env ของ n8n `RMB_LINE_DEFAULT_TO` (ชื่อเดียวกับ workflow AutoFlow เดิม) · n8n Cloud: แก้ `const LINE_USER_ID = 'REPLACE_WITH_LINE_USER_ID'` บรรทัดแรก ๆ ของ Code node `Build_LINE_Message` | ใน repo (`REPLACE_…` ต้องคงไว้ในไฟล์ที่ commit) |
| **`X-RMB-Token`** | ① n8n › Credentials › *Header Auth* ชื่อ `RMB_Pipeline_Token` · Name = `X-RMB-Token` · Value = สุ่มยาว ๆ เช่น `openssl rand -hex 32` ② **Colab Secrets** ชื่อ `RMB_PIPELINE_WEBHOOK_TOKEN` = ค่าเดียวกัน (notebook ส่งให้ Studio เอง, `pipeline_webhook.py` ใส่ header ให้และชนะค่าใน manifest) | `webhooks.headers` ใน `job_manifest.json` (ไฟล์อยู่บน Drive และถูกแชร์/สำรองได้) |

ไม่บังคับแต่แนะนำ (self-hosted): ลายเซ็น HMAC กันคนที่ได้ token ไปปลอมข้อความ/ยิงซ้ำ
- Colab Secrets `RMB_PIPELINE_WEBHOOK_SECRET` = ค่าสุ่มอีกตัว
- n8n env `RMB_PIPELINE_WEBHOOK_SECRET` = ค่าเดียวกัน + `NODE_FUNCTION_ALLOW_BUILTIN=crypto` (ตั้งไว้แล้วถ้าใช้ workflow AutoFlow เฟส 3)
- n8n Cloud อ่าน env ใน Code node ไม่ได้ → ใส่ใน `const WEBHOOK_SECRET = ''` ของ Code node แทน (หรือข้ามข้อนี้)

ตัวเลือกจำนวนข้อความ: env `RMB_PIPELINE_STEP_PUSH` (หรือ `const STEP_PUSH`) = `milestones` (ค่าเริ่มต้น) / `all` / `off` · LINE OA แพ็กเกจฟรีในไทยส่ง Push ได้ 300 ข้อความ/เดือน ถ้าตั้ง `all` MV 20 ช็อตจะใช้ราว 25 ข้อความต่อเรื่อง

## 2. Import + เปิดใช้

1. n8n › **Workflows › Import from File** › เลือก `RMB_Pipeline_Notify.json`
2. สร้าง/เลือก credential ตามตารางข้อ 1 ใน node `Webhook_RMB_Pipeline` (`RMB_Pipeline_Token`) และ `Push_LINE_Pipeline` (`LINE_MIZO_Flow_Auth`)
3. ตั้ง LINE User ID (env หรือแก้ในโค้ด)
4. กด **Active** · URL จริงคือ `https://<n8n ของคุณ>/webhook/rmb-pipeline` (ตอนกด *Listen for test event* ใช้ `/webhook-test/rmb-pipeline`)
5. Synology: ถ้า n8n อยู่หลัง Reverse Proxy ของ DSM ให้ Colab เรียกผ่าน HTTPS ที่เปิดสู่ภายนอก (เช่น DDNS + Let's Encrypt หรือ Cloudflare Tunnel) Colab อยู่บน Google Cloud มองไม่เห็น LAN บ้าน

## 3. ทดสอบด้วย curl ก่อนต่อของจริง

ไฟล์ตัวอย่างอยู่ใน `test/payloads/` (รูปแบบเดียวกับที่ `pipeline_webhook.py` ส่งจริง)

```bash
N8N=https://n8n.example.com            # ← เปลี่ยน
TOKEN='ค่าเดียวกับ credential RMB_Pipeline_Token'
cd docs/autoflow/n8n_pipeline/test/payloads

# ✅ แต่ละ event (ควรได้ HTTP 200 และการ์ดเด้งใน LINE ภายในไม่กี่วินาที)
for f in on_pipeline_done on_awaiting_approval on_error on_step_done on_step_done_draft_failed; do
  curl -sS -o /dev/null -w "$f → %{http_code}\n" -X POST "$N8N/webhook/rmb-pipeline" \
    -H 'Content-Type: application/json' -H "X-RMB-Token: $TOKEN" \
    -H "X-RMB-Event: $(python3 -c "import json;print(json.load(open('$f.json'))['event'])")" \
    -H "X-RMB-Idempotency-Key: test-$f-$(date +%s)" \
    --data-binary @"$f.json"
done

# 🔒 token ผิด → 403 หรือ 401 ตามรุ่น n8n (ไม่มีการ์ด)
curl -sS -o /dev/null -w "%{http_code}\n" -X POST "$N8N/webhook/rmb-pipeline" \
  -H 'Content-Type: application/json' -H 'X-RMB-Token: wrong' --data-binary @on_error.json

# 🔁 key ซ้ำ → n8n ตอบ 200 แต่ไม่ push ซ้ำ (ดูใน Executions: Build_LINE_Message คืนค่าว่าง)
for i in 1 2; do curl -sS -o /dev/null -w "%{http_code}\n" -X POST "$N8N/webhook/rmb-pipeline" \
  -H 'Content-Type: application/json' -H "X-RMB-Token: $TOKEN" -H 'X-RMB-Idempotency-Key: same-key-1' \
  --data-binary @on_pipeline_done.json; done
```

ถ้าเปิด HMAC: สร้าง header ด้วยโค้ดเดียวกับ Studio
```bash
SECRET='ค่า RMB_PIPELINE_WEBHOOK_SECRET'
TS=$(date +%s)
SIG=$(python3 -c "import hmac,hashlib,sys;raw=open('on_pipeline_done.json','rb').read();print(hmac.new(sys.argv[1].encode(),sys.argv[2].encode()+b'.'+raw,hashlib.sha256).hexdigest())" "$SECRET" "$TS")
curl -sS -X POST "$N8N/webhook/rmb-pipeline" -H 'Content-Type: application/json' -H "X-RMB-Token: $TOKEN" \
  -H "X-RMB-Timestamp: $TS" -H "X-RMB-Signature: $SIG" --data-binary @on_pipeline_done.json
```

หมายเหตุ: Webhook ตอบ 200 ทันทีที่รับ (ก่อน push LINE) เพื่อไม่ให้ Colab รอ · ถ้า LINE ปฏิเสธ (token หมดอายุ, User ID ผิด, โควตาหมด) ดูที่ n8n › **Executions** (node `Push_LINE_Pipeline` ลองเอง 3 ครั้งด้วย `X-Line-Retry-Key` เดิม จึงไม่ push ซ้ำ)

## 4. ต่อกับ pipeline จริง

ใน `job_manifest.json` (โหมด `cross_colab`):
```json
"webhooks": {
  "enabled": true,
  "on_step_done": "https://n8n.example.com/webhook/rmb-pipeline",
  "on_pipeline_done": "https://n8n.example.com/webhook/rmb-pipeline",
  "on_error": "https://n8n.example.com/webhook/rmb-pipeline",
  "headers": {}
}
```
แล้วใส่ Colab Secrets `RMB_PIPELINE_WEBHOOK_TOKEN` (+ `RMB_PIPELINE_WEBHOOK_SECRET` ถ้าเปิด HMAC) แล้วรันขั้นเปิด Studio ใหม่ · โหมด `local_auto` จะไม่ยิงเลยแม้ตั้ง URL ไว้

## 5. แก้ไข / ทดสอบ workflow

แก้ที่ `src/build_line_message.js` แล้ว
```bash
node docs/autoflow/n8n_pipeline/build.js                          # สร้าง RMB_Pipeline_Notify.json ใหม่
node docs/autoflow/n8n_pipeline/test/test_build_line_message.js   # รันโค้ดใน Code node จริงกับ payload ตัวอย่าง + ลายเซ็นจาก Python
```
