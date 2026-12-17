# RMB AutoFlow · NUC worker (เฟส 2)

`nuc_worker.py` ทำงานส่วนที่ใช้ CPU + FFmpeg บน Intel NUC แทน GPU ของ Colab: หั่นเสียงตามกริดเฟรม 17k+5, รวมเสียงพากย์ละคร, ทำภาพตาราง 3x3 ติดเลขช็อต, เปิด Image Proxy ให้ LINE ดึงรูป, ต่อคลิปตัวเต็ม 2–5 นาที และล้าง `04_Chunks/` หลังจบงาน

- n8n สั่งงานผ่าน HTTP (ลายเซ็น HMAC) NUC ตอบ `202` ทันทีแล้วทำในคิวพื้นหลังทีละงาน เสร็จแล้วแจ้งผลกลับ n8n และบันทึกสถานะผ่าน State Broker
- ไม่เก็บไฟล์บน NAS: อ่าน/เขียนใน Google Drive (`RMB_AutoFlow`) ผ่าน Drive for desktop ไฟล์พักชั่วคราวอยู่ใน `NUC_WORK_DIR` ของ NUC เอง
- ไม่เรียก Claude API ใด ๆ

## ติดตั้ง (Windows 11, ประมาณ 15 นาที)

1. ติดตั้ง **Python 3.12** (python.org, ติ๊ก *Add to PATH*) และ **FFmpeg 6.1+** (build "full" จาก gyan.dev แตกไว้ที่ `C:\ffmpeg`)
2. Google Drive for desktop โหมด **Mirror files** (หรือตั้ง `RMB_AutoFlow` เป็น *Available offline*) ดู [SETUP_WINDOWS_NUC.md](../docs/autoflow/claude_desktop/SETUP_WINDOWS_NUC.md)
3. ติดตั้งไลบรารี

```powershell
cd C:\RMB\rmb-video-colab\nuc
py -3.12 -m venv .venv
.venv\Scripts\pip install -r requirements.txt
copy .env.example .env
notepad .env
```

4. สร้าง secret 2 ตัวใส่ `.env` (`NUC_SHARED_SECRET`, `IMAGE_PROXY_SECRET`) และใส่ `BROKER_URL` / `BROKER_TOKEN` (`TOKEN_NUC` จาก [DEPLOY.md](../docs/autoflow/broker/DEPLOY.md))

```powershell
.venv\Scripts\python -c "import secrets;print(secrets.token_hex(32))"
```

   ค่าตั้งค่าอื่นทั้งหมดอยู่ใน [`config.yaml`](config.yaml) จุดเดียว (path, พอร์ต, FFmpeg, CRF, กริด, timeout, Feature Flags, hooks) ตัวแปรใน `.env` ทับค่าใน `config.yaml` ได้ ส่วนความลับใส่ใน `.env` เท่านั้น
5. ตรวจระบบ: `.venv\Scripts\python nuc_worker.py check` ต้องได้ ✅ ทุกบรรทัด
6. รันทดสอบ: `.venv\Scripts\python nuc_worker.py serve` แล้วเปิด `http://127.0.0.1:8790/health`

## เปิดออกอินเทอร์เน็ตด้วย Cloudflare Tunnel

LINE ต้องดึงรูปจาก URL `https://` สาธารณะ และ n8n บน Synology ต้องเรียก NUC ได้ ใช้ Cloudflare Tunnel (ฟรี ไม่ต้องเปิด port ที่เราเตอร์)

```powershell
winget install --id Cloudflare.cloudflared
cloudflared tunnel login
cloudflared tunnel create rmb-nuc
cloudflared tunnel route dns rmb-nuc nuc.example.com
```

สร้าง `%USERPROFILE%\.cloudflared\config.yml`

```yaml
tunnel: rmb-nuc
credentials-file: C:\Users\<user>\.cloudflared\<tunnel-id>.json
ingress:
  - hostname: nuc.example.com
    service: http://127.0.0.1:8790
  - service: http_status:404
```

แล้ว `cloudflared service install` ตั้ง `PUBLIC_BASE_URL=https://nuc.example.com` ใน `.env`

> ถ้า n8n อยู่ใน LAN เดียวกับ NUC จะให้ n8n เรียก `http://<IP ของ NUC>:8790` ตรงก็ได้ (ตั้ง `NUC_HOST=0.0.0.0` และเปิด Windows Firewall เฉพาะ IP ของ NAS) แต่ Image Proxy ยังต้องผ่าน tunnel เพราะ LINE อยู่นอกบ้าน

## ให้รันเองตอนเปิดเครื่อง

ใช้ Task Scheduler (ไม่ต้องลงโปรแกรมเพิ่ม):

```powershell
$act = New-ScheduledTaskAction -Execute "C:\RMB\rmb-video-colab\nuc\.venv\Scripts\python.exe" -Argument "nuc_worker.py serve" -WorkingDirectory "C:\RMB\rmb-video-colab\nuc"
$trg = New-ScheduledTaskTrigger -AtLogOn
$set = New-ScheduledTaskSettingsSet -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit 0
Register-ScheduledTask -TaskName "RMB NUC worker" -Action $act -Trigger $trg -Settings $set
```

ใช้ *At log on* (ไม่ใช่ *At startup*) เพราะ Drive for desktop ต้องลงชื่อเข้าใช้ก่อนจึงจะเห็นไดรฟ์ `G:` log อยู่ที่ `NUC_WORK_DIR\nuc_worker.log`

## การเรียกจาก n8n

ทุกคำขอ (ยกเว้น `GET /health` และ `GET /img/...`) ต้องมี header

| Header | ค่า |
|---|---|
| `X-RMB-Timestamp` | Unix time (วินาที) ต่างจากนาฬิกา NUC ได้ไม่เกิน `REQUEST_MAX_SKEW_S` |
| `X-RMB-Signature` | hex ของ HMAC-SHA256(`NUC_SHARED_SECRET`, `timestamp + "." + body`) |
| `X-RMB-Idempotency-Key` | key ไม่ซ้ำของงาน (8–128 ตัว `A-Z a-z 0-9 : . _ -`) ส่งซ้ำด้วย key เดิม = ได้งานเดิม ไม่ทำซ้ำ |

ตัวอย่างใน n8n Code node:

```javascript
const crypto = require('crypto');
const body = JSON.stringify({ args: { project_id: $json.project_id, round: 1, flags: $json.flags } });
const ts = Math.floor(Date.now() / 1000).toString();
const sig = crypto.createHmac('sha256', $env.NUC_SHARED_SECRET).update(ts + '.' + body).digest('hex');
return [{ json: { body, headers: { 'X-RMB-Timestamp': ts, 'X-RMB-Signature': sig,
  'X-RMB-Idempotency-Key': `grid:${$json.project_id}:r1:${$json.manifest_rev}` } } }];
```

ผลลัพธ์ส่งกลับไปที่ `N8N_CALLBACK_URL` ด้วยลายเซ็นแบบเดียวกัน (n8n ต้องตรวจลายเซ็นก่อนเชื่อ) และดูย้อนหลังได้ที่ `GET /jobs/<job_id>`

| Endpoint | args | ทำอะไร |
|---|---|---|
| `POST /jobs/slice_audio` | `project_id`, `source_path` (`01_Input/...`), `analysis` (ผล Gemini ตาม schema หรือ null), `kind` (`master_song`/`voiceover_tts`), `grid` (`auto`/`storyboard`), `separate_vocals` | ถอดเป็น WAV 48 kHz, (Demucs), librosa หาบีต/จุดลงห้อง, พลังงานเสียงร้องรายเฟรม, ขยับขอบท่อนของ Gemini ไปที่จุดลงห้อง, DP เลือกจุดตัด 120–175 เฟรม, ตัดเสียงตรงตัวอย่าง, เขียน `audio_map.json` (rev+1, ตรวจด้วย validator) แล้ว patch `files.audio_map`, `inputs.master_audio` |
| `POST /jobs/build_voice_master` | `project_id`, `lines: [{shot_id, path, trim_head_s?, trim_tail_s?}]`, `lead_in_s`, `tail_s`, `auto_trim_silence` | `timing_mode = speech_driven`: ตัดหัว/ท้ายตาม `trim_head_s` / `trim_tail_s` (บรรทัดหรือช็อตใน storyboard) และตัดความเงียบอัตโนมัติเมื่อ `auto_trim_silence` + `features.enable_auto_silence_trim` เปิดทั้งคู่ แล้ววางเสียงพากย์ในช่องของช็อต → `01_Input/voice_master.wav` บรรทัดที่ยาวเกินช่อง = `VALIDATION` พร้อมรายการช็อต |
| `POST /jobs/contact_sheet` | `project_id`, `round`, `flags` (ผล Vision QC), `qc_model`, `shot_ids` | ภาพตาราง 3x3 กว้าง 1040px ติดเลข `#NN` เลขรวม กรอบแดง/ส้มตามธง JPEG < 500KB + preview 240px บันทึก `grids` (ตรวจ rev กันชน) คืน URL ที่มีลายเซ็น |
| `POST /jobs/ref_previews` | `project_id`, `ref_ids` | ย่อภาพอ้างอิงสำหรับ Gate 2 |
| `POST /jobs/assemble` | `project_id`, `allow_drafts` | ต่อทุกช็อต (ใช้ไฟล์ของเทคที่เลือก `selected_take_id` รอจนขนาดไฟล์ตรง `probe.bytes` กัน Drive ซิงก์ไม่ครบ) ตัดด้วย `trim_frames`, ขยาย/ครอปเต็มเฟรม (1080p = 1920x1080, 2K = 2560x1440), dissolve 12 เฟรมโดยไม่ทำให้เวลาเลื่อน, LUT (ถ้ามี), วางเสียงมาสเตอร์ไฟล์เดียว (ทิ้งเสียง H3) หรือต่อเสียง H3 (`ai_generated`) · ช็อต `NATIVE_DIALOGUE` ผสมเสียงพูดที่ H3 เจนทับเสียงมาสเตอร์ตรงช่วงช็อต · ช็อตที่ไม่มีเสียงใช้ความเงียบแทน (ไม่ล้มทั้งงาน), x264 CRF 17 slow +faststart AAC 320k, ตรวจจำนวนเฟรม แล้ว patch `final` |
| `POST /jobs/take_qc` | `project_id`, `shot_ids` | รัน `post_render_hooks` กับเทคที่เลือก (`selected_take_id`) ของช็อตสถานะ review แล้วส่ง `take_qc` (pass / fail + notes) ให้ Broker เก็บใน `takes[]` (hook ปิดหมด = ไม่เปลี่ยนสถานะ) |
| `POST /jobs/cleanup` | `project_id`, `force` | ลบไฟล์ใต้ `04_Chunks/` หลัง `final` พร้อม (เก็บ `06_Final/`) |
| `POST /sign` | `project_id`, `paths`, `ttl_days` | ออก Image Proxy URL ให้ไฟล์ใน `05_LINE_Previews/` หรือ `03_References/` |
| `GET /img/<project_id>/<path>?exp=&sig=` | | ให้ LINE ดึงรูป ตรวจลายเซ็นและวันหมดอายุ (ค่าเริ่มต้น 7 วัน) เสิร์ฟจาก cache ของ NUC ก่อน แล้วจึง Drive |
| `GET /jobs?key=<idempotency key>` | | หางานจาก key (n8n ใช้ตรวจว่าเคยสั่งงานนี้แล้วหรือยัง) |
| `GET /health` | | สถานะเครื่อง |

### ส่วนเสริม `nuc_worker_patch.py` (ซับ .ass + Final QC)
วางไว้โฟลเดอร์เดียวกับ `nuc_worker.py` แล้วโหลดอัตโนมัติ (ถ้าไม่มีไฟล์ งานต่อไฟล์ทำงานแบบเดิม)
- **ซับ**: ถ้า `settings.subtitle_enabled` / `storyboard.subtitle_enabled` = true สร้าง `06_Final/subtitles.ass` จากเนื้อร้อง (VOCAL ตาม `lyrics_lines` ที่ตกในช่วง audio_in–audio_out ของช็อต) และบทพูด (DIALOGUE เริ่ม +0.12 วินาที ยาวตาม est_seconds) ใช้ `subtitle_text` แทนได้รายช็อต (`""` = ปิด) ฟอนต์ Noto Sans Thai (`SUBTITLE_FONTS_DIR`) แล้วฝังด้วยฟิลเตอร์ `ass` ในการเข้ารหัสครั้งเดียว
- **Final QC** ก่อนการ์ด Gate 4: `ffprobe` ความยาวภาพ/เสียง (ต่าง > 0.05 วิ = warn, > 0.5 วิ = fail), `blackdetect` (ภาพดำรวม > 2 วิ = fail ไม่นับ fade-in ≤ 0.6 วิ), `volumedetect` (พีค ≥ −0.1 dB = clipping, เฉลี่ย < −35 dB = เบาเกิน) บันทึก `manifest.final_qc` (passed / warn / failed + issues ภาษาไทย)
- ใช้เดี่ยวได้: `python nuc/nuc_worker_patch.py qc <ไฟล์.mp4> [--frames N] [--no-audio]` และ `python nuc/nuc_worker_patch.py ass <manifest.json> <storyboard.json> <ออก.ass> [--audio-map audio_map.json]`

### `config.yaml` + Feature Flags + `hooks/` (post_render_hooks)
- Feature Flags ค่าเริ่มต้น `false` ทั้งหมด: `enable_auto_silence_trim`, `enable_asr_qc`, `enable_audio_spike_check` (เปิดใน `config.yaml` หรือ env ชื่อเดียวกันตัวพิมพ์ใหญ่ เช่น `ENABLE_ASR_QC=true`)
- `post_render_hooks` รันตามลำดับหลัง Final QC (และในงาน `take_qc`) ผลรวมเข้า `final_qc.issues` + `final_qc.hooks` hook ที่ flag ปิด = `skipped` hook ที่ล้ม = `error` ระดับ warn ไม่ทำให้งานหลักล้ม
- ในตัว: `audio_spike_check` (RMS ทีละ 50 ms หาเสียงกระชาก ใช้แค่ numpy + FFmpeg) และ `asr_qc` (ช่องเสียบ faster-whisper เทียบคำที่ได้ยินกับเนื้อร้อง/บทพูดรายช็อต ติดตั้ง `pip install faster-whisper` ก่อนเปิด)
- เพิ่มปลั๊กอินเอง: วางไฟล์ `hooks/my_check.py` ที่มี `def run(ctx): return {"status": "passed", "issues": [], "metrics": {}}` แล้วใส่ `my_check:run` ใน `post_render_hooks` (ค่าตั้งค่าใส่ใต้ `hooks.my_check`)

## เมื่อ State Broker ล่ม

คำขอที่เปลี่ยนสถานะ (`patch`) ถูกเขียนเป็นไฟล์เหตุการณ์ใน `_System/events/` (`.part` แล้วเปลี่ยนชื่อ) ให้ n8n เรียก `ingest_events` ภายหลัง ส่วนการอ่าน manifest จะใช้ไฟล์บน Drive แทน

## ทดสอบ

```bash
pip install -r nuc/requirements.txt
python tests/test_nuc_worker.py     # ใช้เพลง/วิดีโอสังเคราะห์ ไม่ต้องมี Drive/Broker/n8n จริง ราว 4 นาที (รวมซับ + Final QC)
```
