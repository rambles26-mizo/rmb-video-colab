# สัญญาส่งเพลง rmb-music-colab → rmb-video-colab (`refmods/from_music/`)

มาตรฐานเดียวกับภาพจาก rmb-image-colab (`refmods/from_image/`): ไฟล์อยู่ใต้ input ของ ComfyUI จึงใช้ `LoadAudio` ได้ตรง ๆ และ Studio สแกนเห็นเอง ไม่ต้องรีเฟรชหน้า

ฝั่ง rmb-video-colab ทำเสร็จแล้วใน Studio v2.9.2 · ฝั่ง rmb-music-colab ผู้ใช้จะแก้เองตามสัญญานี้

## 1. ที่เก็บ

| รายการ | ค่า |
|---|---|
| โฟลเดอร์ปลายทาง | `MyDrive/ComfyUI/RMB_Video_Source/refmods/from_music/` |
| ใน `server.py` ของ music-colab | `VIDEO_DIR / "refmods" / "from_music"` (แทน `VIDEO_DIR / "audio"` ใน `send_to_video()`) |
| โฟลเดอร์ย่อย | ไม่ต้องมี (ถ้ามี Studio ก็สแกนเจอ แต่ให้วางชั้นเดียวเป็นค่าเริ่มต้น) |
| เลิกเขียนที่ | `RMB_Video_Source/audio/` (Studio จะคัดลอกไฟล์ที่ยังตกค้างให้ตอนเปิด ดูข้อ 5) |

## 2. ชนิดไฟล์

- `.flac` / `.wav` คัดลอกตามเดิม · `.mp3` / `.opus` / อื่น ๆ แปลงเป็น WAV 48 kHz ก่อน (ffmpeg) เหมือน `send_to_video()` ปัจจุบัน
- Studio รู้จักนามสกุล `.wav .mp3 .flac .m4a .ogg .aac` (ตัวพิมพ์เล็ก)

## 3. การตั้งชื่อ

- `<stem>.<ext>` ใช้ชื่อไฟล์เพลงเดิมของ music-colab ได้เลย เช่น `20261215-100000_rain_1234.wav`
- ตัวอักษรที่แนะนำ: `A–Z a–z 0–9 _ -` และอักษรไทย · ไม่มีช่องว่าง (แปลงเป็น `_`) · ยาวไม่เกิน 80 ตัว
- ห้ามขึ้นต้นด้วย `.` หรือ `_` (Studio ถือเป็นไฟล์/โฟลเดอร์ซ่อนและข้าม)
- ชื่อซ้ำกับไฟล์ที่มีอยู่: ห้ามเขียนทับเงียบ ๆ · ขนาดเท่ากัน = ถือว่าส่งแล้ว ข้ามได้ · ต่างกัน = เติมท้าย `_2`, `_3` … (หรือถามผู้ใช้ "แทนที่ / เติมเลข" แบบเดียวกับ from_image)

## 4. การเขียนไฟล์ (กัน Studio เห็นไฟล์ครึ่ง ๆ บน Drive)

1. เขียน `.json` ข้อมูลเพลงก่อน (ไม่บังคับ) ชื่อ `<stem>.json` โฟลเดอร์เดียวกัน
2. คัดลอก/แปลงเสียงไปที่ `<stem>.<ext>.part` แล้ว `os.replace` เป็น `<stem>.<ext>`
   (`.part` ไม่ใช่นามสกุลเสียง Studio จึงไม่แสดงจนกว่าจะ rename)

`.json` (ไม่บังคับ) Studio อ่านเฉพาะคีย์เหล่านี้ไปแสดงในเมนู `@` และชิป (ค่าเป็นข้อความ/ตัวเลขเท่านั้น):

```json
{ "title": "Rainy Bangkok", "bpm": 92, "duration_s": 184.2, "key": "A minor", "style_prompt": "city pop, rain", "lyrics_language": "th" }
```

คีย์อื่นในไฟล์ patch เดิมของ music-colab (seed, prompt ฯลฯ) ใส่ไว้ได้ Studio ไม่อ่าน

## 5. ช่วงเปลี่ยนผ่าน (ฝั่ง video-colab ทำให้แล้ว)

- ตอนเปิด Studio จะคัดลอกไฟล์เสียง (+ `.json` คู่กัน) จาก `RMB_Video_Source/audio/` → `refmods/from_music/` **ไม่ลบต้นฉบับ**
- ครั้งเดียวต่อไฟล์ (จำใน `refmods/from_music/.migrated_from_audio.json`) ผู้ใช้ลบเพลงจาก `from_music/` แล้วจะไม่ถูกฟื้น
- ชื่อชนแต่เนื้อหาต่าง → เก็บทั้งคู่ เติม `_from_audio` ไม่เขียนทับ
- ปิดได้ด้วย env `RMB_MUSIC_MIGRATE=0` · สั่งซ้ำเองได้ที่ `POST /api/music/migrate`
- เมื่อ music-colab ส่งเข้า `from_music/` ตรงแล้ว โฟลเดอร์ `audio/` เดิมลบเองได้ภายหลัง (Studio ไม่ลบให้)

## 6. ใน Studio ใช้อย่างไร

- พิมพ์ `@` ในช่อง Prompt: ส่วน 🎵 เสียง / เพลง แสดงเพลงจาก `from_music/` ก่อน (ชื่อเพลงจาก `title`) เลือกแล้วใส่ลงช่องเสียงอ้างอิงและแทรก `<Audio N>` · แสดงเฉพาะโมเดลที่รับเสียงอ้างอิง (MiniMax H3 Ref2VA ฯลฯ)
- ช่องเสียงอ้างอิง (+ เสียง) เลือกไฟล์จาก dropdown ได้เหมือนเดิม
- ไม่เกี่ยวกับใบงาน AutoFlow (`rmb_music_button` → `RMB_AutoFlow/00_Inbox/`) ซึ่งยังเหมือนเดิม
