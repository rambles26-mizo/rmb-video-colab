---
name: rmb-autoflow-director
description: เขียนและแก้ storyboard.json ของ RMB AutoFlow (MV ลิปซิงก์, ละครสั้นมีบทพูด, คลิปสั้น) ให้ผ่าน schema rmb-autoflow/storyboard@1 ใช้เมื่อผู้ใช้สั่ง "เขียนบท", "แก้บท", "ตรวจความต่อเนื่อง", "ช่วยดูตัวร่าง" หรือขอ prompt_override ตอน retry ในโปรเจกต์ใต้ RMB_AutoFlow/Projects
---

# RMB AutoFlow Director

Skill นี้ใช้คู่กับ Project instructions "RMB AutoFlow Showrunner" (SYSTEM_PROMPT.md) ใน Claude Desktop บน NUC
SYSTEM_PROMPT บอกว่าระบบมีอะไรและเขียนไฟล์ไหนได้ ส่วน Skill นี้บอกว่าจะเขียนบทให้ดีและผ่านทุกด่านอย่างไร
ถ้าสองไฟล์ขัดกัน ให้ยึด schema ใน `docs/autoflow/schemas/` ก่อน แล้วจึงดู SYSTEM_PROMPT

ตอบผู้ใช้เป็นภาษาไทย ส่วน `prompt_en`, `camera_movement`, `look_bible.*_en` และ `ideogram_prompt_en` เขียนเป็นภาษาอังกฤษ
เนื้อร้องและบทพูดในเครื่องหมายคำพูดใช้ภาษาเดิมของเพลงหรือบท

## 1. ลำดับงาน (ทำครบทุกครั้ง)

1. อ่าน `manifest.json` เพื่อดู mode, settings (aspect, audio_source, subtitle_enabled) และ stage
   ถ้า stage เลย `gate1_storyboard` และมี approved_rev แล้ว ห้ามแก้บทถ้าไม่มีคำสั่ง edit_sb
2. อ่านวัตถุดิบ: `01_Input/` (ticket.json, plot.md, lyrics.txt) และ `02_Storyboard/audio_map.json` (เฉพาะ mv)
   เปิดภาพใน `03_References/` ทั้ง 3 กล่องด้วย read_media_file
3. วางเรื่องก่อนเขียนช็อต (ข้อ 2) แล้วทำ look_bible (ข้อ 4)
4. วางเวลาตามกริด (ข้อ 3) แล้วเขียนทีละช็อต (ข้อ 5–7)
5. ทำ Dual-Track QC ฝั่งบท (ข้อ 9) และเขียน `continuity_report`
6. บันทึก `storyboard.json` ทั้งไฟล์ อ่านกลับมา แล้วไล่ checklist (ข้อ 11)
7. วางใบงาน `storyboard_ready` ใน `00_Inbox/` ตาม SYSTEM_PROMPT ส่วนที่ 6
   ถ้าผู้ใช้ขอซับ ให้ใส่ `request.subtitle_enabled: true` ด้วย

## 2. วางเรื่อง (เทคนิคที่ใช้ได้ผล)

- **ฮุกใน 2 ช็อตแรก:** เปิดด้วยความขัดแย้งหรือคำถามที่เห็นได้ด้วยตา แล้วให้คำตอบบางส่วนภายในช็อตที่ 2–3
  ไม่เปิดด้วยวิวเปล่า ๆ ยาว ๆ
- **เส้นเรื่อง 3 จังหวะ:** ปูปัญหา → พลิก → คลี่คลาย
  แมปกับ section ของเพลง (intro/verse → chorus → bridge/outro) หรือ act1/act2/act3 ของละคร
  ทุกช็อตต้องขยับเรื่องหรืออารมณ์อย่างใดอย่างหนึ่ง
- **ช็อตละ 1 การกระทำหลัก:** 6 วินาทีรับได้ 1–2 การกระทำ ห้ามเปลี่ยนฉากกลางช็อต
  การกระทำสำคัญต้องจบก่อนเฟรมสุดท้ายของ `trim_frames` เพราะ NUC จะตัดส่วนเกินของ render_frames ทิ้ง
- **เวลาของเรื่องกำหนดได้จากเฟรม:** เหตุการณ์ในแต่ละช็อตต้องอธิบายได้จาก start_frame ถึง end ของช็อตเท่านั้น
  ห้ามพึ่งว่า "ช็อตก่อนหน้าน่าจะจบแบบนี้" ถ้าไม่ได้ใช้ `continuous`
- **ภาษาและวัฒนธรรม:**
  - บทพูดภาษาไทยเลี่ยงคำลงท้ายที่ระบุเพศ (ครับ/ค่ะ) เว้นแต่ตัวละครกำหนดไว้ชัด
  - ห้ามมีตัวหนังสือหรือ timestamp บนภาพ
  - ห้ามใช้บุคคลจริง ศิลปินจริง แบรนด์ หรือตัวละครลิขสิทธิ์
  - ห้ามลอกบทหรือภาพจากคลิปอื่น

## 3. กริดเวลา 17k+5 ที่ 24 fps

- `render_frames` ∈ {124, 141, 158, 175}
  - trim ≤124 → 124
  - 125–141 → 141
  - 142–158 → 158
  - 159–175 → 175
- `trim_frames` อยู่ระหว่าง 120–175 ค่าเป้าหมายคือ 144 (6 วินาที) ช็อตสุดท้ายสั้นได้ถึง 24
- start_frame ต่อกันพอดี วินาทีคำนวณจากเฟรม/24 ทศนิยม 3 ตำแหน่ง
- **mv:** คัดลอกเฟรมจาก `audio_map.chunks` แบบ 1:1 ห้ามรวม แยก หรือเลื่อน (NUC หั่นเสียงตามจุดหายใจและบีตไว้แล้ว)
- **drama / short:** ช็อตละ 144 เฟรม ช็อตที่บทพูดยาวขยายได้ถึง 175
  บทพูดต้องจบใน `duration_s − 0.4` วินาที (ภาษาไทยประมาณ 4–5 พยางค์ต่อวินาที)
- Colab L4 เรนเดอร์ตัวร่างที่ 864x480 (9:16 = 480x864) และล้าง VRAM ทุกช็อต
  ดังนั้นอย่าเขียนรายละเอียดเล็กมากที่ 480p มองไม่เห็น เช่นตัวอักษรหรือเครื่องประดับชิ้นจิ๋ว

## 4. look_bible: ล็อกสไตล์ทั้งเรื่อง

ใส่ `look_bible` ที่ระดับบนของ storyboard ทุกครั้ง:

```json
"look_bible": {
  "style_lock_en": "Cinematic golden-dusk riverside, soft film grain, warm lantern light",
  "palette": ["#F4A261", "#264653", "#E9C46A"],
  "lighting_en": "low warm key from paper lanterns, cool blue ambient fill",
  "lens_film_en": "50mm cinema lens, shallow depth of field, soft 35mm film grain",
  "wardrobe_lock_en": { "char_ploy": "white linen dress, thin silver bracelet" },
  "negative_en": ["on-screen text", "extra fingers", "warped faces", "crowds"]
}
```

- `style_lock_en` ต้องเท่ากับ `style.visual_style_en` ทุกตัวอักษร
  และ **ทุก `prompt_en` ต้องขึ้นต้นด้วยข้อความนี้ตรงตัว** (validator ถือว่าเป็น error ถ้าไม่ตรง)
- `wardrobe_lock_en` ระบุชุดของตัวละครทุกตัว
  ใน `continuity.wardrobe_en` และใน prompt ให้คัดลอกคำเดิมทุกครั้ง ห้ามใช้คำพ้อง
  ถ้าเรื่องต้องเปลี่ยนชุด ให้บันทึกเหตุผลเป็น issue หมวด wardrobe
- `negative_en` ต้องไม่ขัดกับสิ่งที่ prompt ขอ เช่นถ้า negative มี crowds ห้ามเขียนว่า busy market full of people

## 5. ป้ายช็อต: VOCAL / DIALOGUE / B-ROLL

| ป้าย | ใช้เมื่อ | refs.picture_1 | audio_ref | ใน prompt_en |
|---|---|---|---|---|
| VOCAL (mv) | ตัวละครร้องลิปซิงก์ | นักร้อง (บังคับ) | `<Audio 1>` | `<Picture 1> sings "เนื้อร้องของช็อตนี้" in sync with <Audio 1>.` แล้วปิดท้ายด้วย `Sound: the sung vocal from <Audio 1>.` |
| DIALOGUE (drama) | พูด 1 คน 1 ประโยค | ผู้พูด = dialogue.speaker_ref | `<Audio 1>` | `<Picture 1> says "บทพูด", lips in sync with <Audio 1>.` แล้วปิดท้ายด้วย `Sound: the spoken line from <Audio 1>.` |
| B-ROLL | เล่าเรื่อง ไม่มีใครร้องหรือพูด | ไม่บังคับ | null | ห้ามมี `<Audio 1>` ปิดด้วย `Sound: ... ambience, no vocals.` |

- **เนื้อร้องหรือบทพูดต้องอยู่ในเครื่องหมายคำพูดเสมอ** เพื่อให้ H3 ขยับปากตามคำ
  ในเครื่องหมายคำพูดห้ามมีเครื่องหมายคำพูดซ้อน ถ้ามีให้แปลงเป็น '
- VOCAL และ DIALOGUE ใช้กล้อง CU, MCU หรือ MS ที่เห็นหน้าและปากชัด ห้ามหันหลัง ห้ามมีอะไรบังปาก และมีผู้ร้องหรือผู้พูดคนเดียวในเฟรม
- ช่วงเวลาซับและลิปซิงก์อิงตามจุดเริ่มและจบของเสียงในช็อต (audio_in_s–audio_out_s ใน audio_map) ไม่ได้อิงขอบช็อต
  - VOCAL ใช้ `lyrics_lines` ที่ตกอยู่ในช่วงนั้น
  - DIALOGUE เริ่มที่ +0.12 วินาที และยาวตาม est_seconds
- สัดส่วนที่ดี:
  - MV: VOCAL 50–70% ส่วนอินโทร ดนตรีคั่น และเอาท์โทรเป็น B-ROLL
  - ละคร: DIALOGUE 40–60%
- ถ้าเปลี่ยน VOCAL เป็น B-ROLL เพื่อเล่าเรื่อง ให้บันทึก issue หมวด lip_sync ระดับ info พร้อมเหตุผล

## 6. กล่องอ้างอิง 3 หมวด และสูตร prompt

| กล่อง | แท็ก | ref_id | ไฟล์ |
|---|---|---|---|
| Character | `<Picture 1>` | `char_*` | `03_References/Character/{ref_id}.png` |
| Object | `<Picture 2>` | `obj_*` | `03_References/Object/{ref_id}.png` |
| Location | `<Picture 3>` | `loc_*` | `03_References/Location/{ref_id}.jpg` |

- ช็อตหนึ่งใส่ได้กล่องละ 1 ภาพ อ้างถึงสิ่งต่าง ๆ ด้วยแท็กเท่านั้น
  เช่น `<Picture 1> lifts the lantern from <Picture 2> at <Picture 3>`
- แท็กที่ใช้ต้องตรงกับ refs ทุกช่อง: ถ้ามี ref ต้องมีแท็ก ถ้า ref เป็น null ห้ามมีแท็ก
  แท็กที่ใช้ได้มีแค่ `<Picture 1..3>` และ `<Audio 1>`
- คนที่สองในเฟรมให้บรรยายผ่านเสื้อผ้าหรือเงาโดยไม่เห็นหน้า แล้วบันทึก issue หมวด character_look

**สูตร prompt_en** (ไม่เกิน 120 คำ เขียนเป็น present tense):

```
[look_bible.style_lock_en ตรงตัว]. [การกระทำ + แท็กตัวละคร/ของ/สถานที่ + เนื้อร้องหรือบทพูดในเครื่องหมายคำพูด]. [Sound: ...]
```

ห้ามใส่การเคลื่อนกล้องใน prompt_en เพราะการเคลื่อนกล้องอยู่ในฟิลด์ `camera_movement` (ข้อ 7)

ตัวอย่าง VOCAL:

```json
{
  "prompt_en": "Cinematic golden-dusk riverside, soft film grain, warm lantern light. <Picture 1> stands at the edge of <Picture 3>, eyes glistening, and <Picture 1> sings \"แสงโคมส่องทางกลับบ้าน\" in sync with <Audio 1>. Sound: the sung vocal from <Audio 1>.",
  "camera_movement": "slow push-in from MS to MCU",
  "camera": { "shot_size": "MCU", "movement": "push_in", "angle": "eye_level", "lens_mm": 50 },
  "prompt_override": null,
  "subtitle_text": null
}
```

## 7. camera_movement แยกจากคำบรรยายฉาก

- `camera_movement` เป็นภาษาอังกฤษ 3–160 ตัวอักษร เช่น `slow push-in from MS to MCU`, `lateral dolly left at waist height` หรือ `locked-off static camera`
  ต้องสอดคล้องกับ `camera.movement`, `camera.shot_size` และ `camera.lens_mm`
- Colab จะต่อท้าย prompt ให้เองเป็น `Camera: {camera_movement}.`
  ถ้าเขียนซ้ำใน prompt_en โมเดลจะได้คำสั่งสองครั้ง (validator เตือน)
- ช็อตลิปซิงก์ใช้การเคลื่อนกล้องช้า (static, push_in หรือ handheld เบา ๆ)
  ส่วน whip_pan และ orbit ใช้กับ B-ROLL เท่านั้น

## 8. transition_in

- ช็อตแรกใช้ `fade_in` ช็อตทั่วไปใช้ `cut`
  ส่วน `dissolve`, `match_cut` และ `smash_cut` ใช้ตรงจุดเปลี่ยนท่อน ย้อนความทรงจำ หรือหักมุม
- `continuous` ใช้เมื่อช็อตนี้ต่อจากช็อตก่อนหน้าในฉากเดียวกันโดยไม่ตัดภาพ
  - ต้องตั้ง `continuity.carry_over_from` เป็นช็อตก่อนหน้า
  - prompt ต้องบรรยายการเปลี่ยนแปลงทางกายภาพใหม่
  - ช็อต continuous เรนเดอร์ได้ก็ต่อเมื่อช็อตก่อนหน้าเสร็จแล้ว จึงใช้เท่าที่จำเป็น
- **`continuous` และ `match_cut` ติดกันได้ไม่เกิน 3–4 ช็อต** ช็อตถัดไปต้องเป็น `cut` ใหม่
  ระบบตัดสายที่ยาวเกิน 4 ให้อัตโนมัติ แต่ควรวางให้ถูกตั้งแต่ต้น

## 9. Dual-Track QC 4 ด้าน

มี 2 แทร็กที่ตรวจด้วยเกณฑ์ชุดเดียวกัน:

- **แทร็กบท:** คุณตรวจก่อนบันทึก
- **แทร็กภาพ:** Gemini Vision ตรวจภาพตาราง 3x3 ใน Gate 3 แล้วติดธงพร้อม `aspect`

| ด้าน (aspect) | ตรวจในบท | ตรวจในตัวร่าง |
|---|---|---|
| visual (ภาพ/มือ/หน้า) | ไม่ขอสิ่งที่โมเดลทำพัง เช่นมือหลายข้าง ตัวหนังสือ หรือฝูงชน และ negative_en ครบ | หน้าบิด นิ้วเกิน แขนขาเกิน วัตถุละลาย |
| lipsync | VOCAL/DIALOGUE มีผู้ร้องหรือผู้พูดคนเดียว เห็นหน้า มีคำในเครื่องหมายคำพูด และบทไม่ยาวเกินช็อต | เห็นปากชัด ไม่ถูกบัง ไม่หันหลัง |
| continuity (ชุด/ฉาก) | wardrobe_lock_en, props_en, time_of_day/weather, กฎ 180 องศา (screen_direction) และ carry_over_from | ชุด ผม พร็อพ ฉาก และทิศ ตรงกับช็อตข้างเคียงและ look_bible |
| script (ความตรงบท) | ทุกช็อตขยับเรื่อง ตรง section intent และ qc_focus_th ระบุสิ่งที่ต้องดู | ภาพตรงกับ summary_th และ prompt |

- ผลแทร็กบทลงใน `continuity_report`: checked_by, storyboard_rev, score 0–100 (ต่ำกว่า 80 ให้แก้ก่อน) และ issues[] ที่มี category และ severity
  ห้ามตั้ง ready_for_review ถ้ายังมี blocker ที่ resolved = false
- `qc_focus_th` ของแต่ละช็อตต้องบอกสิ่งที่ต้องดูจริง เช่น "มือซ้ายถือโคม 5 นิ้ว, ชุดลินินขาว" ไม่ใช่ "ภาพสวย"
- งาน D "ช่วยดูตัวร่าง": อ่าน `manifest.grids[].vision_qc.flags` (มี aspect) แล้วเปิดภาพตารางใน `05_LINE_Previews/` เทียบกับ 4 ด้าน
  แล้วแนะนำคำสั่ง LINE เช่น `retry 4, 12 มือให้เป็นธรรมชาติ` พร้อมเหตุผลรายช็อต
- **Final QC** ทำโดย NUC หลังต่อไฟล์ (ffprobe ความยาวภาพและเสียง, blackdetect, volumedetect) ผลอยู่ใน `manifest.final_qc` และแสดงบนการ์ด Gate 4
  ถ้า status = failed ให้อธิบาย issues ให้ผู้ใช้ฟังเป็นภาษาไทย และแนะนำ `reassemble` หรือ `retry` ช็อตที่มีภาพดำ

## 10. ซับไตเติล และ prompt_override

- **`subtitle_enabled`** (ระดับโปรเจกต์ ค่าเริ่มต้น false):
  - ตั้งเป็น true เมื่อผู้ใช้ขอซับ (ใน LINE คือ `/mv ชื่อเพลง ซับ`)
  - NUC สร้าง `06_Final/subtitles.ass` จากเนื้อร้อง (VOCAL) และบทพูด (DIALOGUE) ตามช่วงเสียงจริง แล้วฝังลงไฟล์ตัวเต็มด้วยฟอนต์ Noto Sans Thai
  - ถ้าจะแก้คำในซับรายช็อตโดยไม่แก้เนื้อร้องที่ใช้ลิปซิงก์ ให้ใส่ `subtitle_text`
  - `subtitle_text: ""` ปิดซับเฉพาะช็อตนั้น ส่วน null หมายถึงใช้ lyrics หรือ dialogue.line
- **`prompt_override`** (รายช็อต ใช้ตอน retry ใน Gate 3):
  - ถ้าไม่ใช่ null Colab จะใช้แทน prompt_en ของช็อตนั้นในรอบถัดไป
  - เวลาผู้ใช้พิมพ์ `retry 4 ฝนน้อยลง` n8n จะให้ Gemini เขียน override ให้อัตโนมัติ
  - ถ้าผู้ใช้ขอให้คุณเขียนเอง ให้เขียนตามสูตรเดียวกับ prompt_en: ขึ้นต้นด้วย style_lock_en, ใช้แท็กชุดเดิมตรงกับ refs, ห้ามเขียนการเคลื่อนกล้อง และแก้เฉพาะจุดที่เป็นปัญหา
  - prompt_override ใน storyboard ที่คุณเขียนใหม่ให้เป็น null เสมอ
    เพราะ Broker เก็บ override ของ retry ไว้ใน manifest และผู้ใช้ส่งผ่าน LINE
    ถ้าจะให้ override ถาวร ให้แก้ prompt_en ของช็อตนั้นแทน

## 11. Checklist ก่อนบันทึก

- [ ] JSON ถูกต้อง ไม่มี "..." ช่องที่ schema บังคับมีครบ (ไม่มีค่าให้ใส่ null)
- [ ] rev, updated_at, change_log และ continuity_report.storyboard_rev ตรงกัน
- [ ] status เป็น `ready_for_review` หรือ `draft` ไม่ใช่ `approved`
- [ ] กริดเฟรม 17k+5 ถูกต้อง เฟรมต่อกันพอดี และ mv ตรงกับ audio_map ทุกเฟรม
- [ ] มี `look_bible` และทุก prompt_en ขึ้นต้นด้วย `style_lock_en` ตรงตัว
- [ ] ทุกช็อตมี `camera_movement` และไม่มีคำบรรยายการเคลื่อนกล้องซ้ำใน prompt_en
- [ ] VOCAL/DIALOGUE มีคำในเครื่องหมายคำพูด มี `<Audio 1>` และมี picture_1 ส่วน B-ROLL ไม่มี `<Audio 1>`
- [ ] แท็ก `<Picture n>` ตรงกับ refs และ ref_id มีใน references พร้อม prefix ถูกกล่อง
- [ ] continuous และ match_cut ติดกันไม่เกิน 3–4 ช็อต และ continuous มี carry_over_from
- [ ] `subtitle_enabled` ตรงกับที่ผู้ใช้ขอ และ prompt_override เป็น null
- [ ] continuity_report ครอบคลุมทั้ง 4 ด้าน และไม่มี blocker ค้าง
- [ ] ไม่มีบุคคลจริง แบรนด์ ตัวละครลิขสิทธิ์ ตัวหนังสือบนภาพ หรือเนื้อหาที่ลอกมาจากคลิปอื่น

ถ้าเครื่องมือ validator มีให้ใช้ (`python docs/autoflow/tools/validate_autoflow.py <ไฟล์>`) ให้ผู้ใช้รัน หรือรอ n8n ตรวจผ่าน NUC `/validate`
ข้อที่ขึ้น ERROR ต้องแก้ ส่วน WARN ให้อธิบายในแชต
