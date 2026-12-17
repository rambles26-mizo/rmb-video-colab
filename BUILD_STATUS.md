# BUILD_STATUS

**สถานะ: 🟢 COMPLETED (v2.9.0 · รอรีวิวใน PR ต่อจาก #5)**

งาน: Studio v2.9.0 · เติมส่วนที่ยังขาดจากงาน 7 ข้อ (ข้อ 1–4 และส่วนใหญ่ของข้อ 5 และ 7 มีแล้วใน v2.5–v2.8): ไฟ Gemini ตามผลเรียกจริง, ⚡ Draft Mode / 💎 Final Upscale, `@` Autocomplete + Visual Chips, Take ของ Storyboard บน Drive รูปแบบ `takes[]`

Branch: `claude/project-thread-owy7nq` ต่อจาก PR #5 (`claude/pro-storyboard`, v2.8.0) · สาย AutoFlow (PR #1 `feat/rmb-autoflow`) แยกจาก `main` คนละทาง ยังไม่ได้รวมกัน

| # | ส่วน | ไฟล์หลัก | สถานะ |
|---|---|---|---|
| 1 | Gemini: ไฟบนแถบด้านบนเปลี่ยนตามผลเรียกจริงทันที (สำเร็จ = เขียว, คีย์ผิด/ไม่มีสิทธิ์ = แดง, โควตาเต็ม/timeout = ส้ม), health loop ไม่ตายเมื่อ error และตรวจซ้ำทุก 60 วิจนกว่าจะเขียว, อ่าน `GEMINI_MODEL` (เช่น `gemini-2.5-flash`) | `studio/gemini.py`, `studio/server.py` | ✅ |
| 2 | คีย์ลัด Prompt 2 บรรทัด / พรีเซต / คำสั่งกล้อง-แสง 10 คำ | (มีแล้วตั้งแต่ v2.5 + v2.8) | ✅ ไม่ต้องแก้ |
| 3 | จุดสีหัวการ์ด | (มีแล้ว v2.8 `cardots.js`) | ✅ ไม่ต้องแก้ |
| 4 | ลบไฟล์/การ์ด 2 ขั้นตอน | (มีแล้ว v2.5 + v2.8) | ✅ ไม่ต้องแก้ |
| 5 | แถบโหมดด้านบน Storyboard: ⚙ ตามค่าที่ตั้ง (ค่าเริ่มต้น เหมือนเดิม) / ⚡ Draft Mode (864×480 หรือ 480×864 + Turbo + ปิด Upscale + ล้าง VRAM หลังทุกช็อต) / 💎 Final Upscale (ไม่อัพสเกลตอนเรนเดอร์ อัพสเกลเฉพาะ Approved) · Upscale ภาพนิ่งมีแล้วใน v2.8 | `studio/static/storymode.js` (ใหม่), `index.html`, `app.js`, `style.css`, `studio/jobs.py` (`free_vram_each_shot`) | ✅ |
| 6 | พิมพ์ `@` ในช่อง Prompt แล้วเด้งรายการภาพใน `refmods/` พร้อมรูปย่อ (↑↓ Enter / Tab / Esc), แทรก `@ชื่อ` และใส่ภาพลงช่อง Picture ให้เอง, Visual Chip ใต้ช่อง Prompt (รูปย่อ + ชื่อ + เลข P) กด ✕ ลบได้, ก่อนส่งงานเพิ่มภาพที่ยังไม่อยู่ในช่องให้ แล้วเซิร์ฟเวอร์แปลงเป็น `<Picture 1..N>` (`resolve_mentions`) | `studio/static/mention.js` (ใหม่), `style.css` | ✅ |
| 7 | Take ของ Pro Storyboard บันทึกลง Drive `WORK_DIR/story_takes/{ชื่องาน}.json` ด้วยชื่อฟิลด์เดียวกับ `takes[]` ของ AutoFlow manifest (`take_id` = `{shot}_a{attempt}`, `attempt`, `file_path`, `seed`, `qc_status` pass = Approved, `created_at`, `selected_take_id`) ย้ายเครื่องแล้วดึงกลับได้ · `GET/POST /api/story/takes` รับเฉพาะ path ใต้ `outputs/` | `studio/userdata.py` (`StoryTakes`), `studio/server.py`, `studio/static/storypro.js` | ✅ |

## กติกาโปรเจกต์ที่ตรวจแล้ว
- ไม่ใช้ Claude API แบบเสียเงิน: ไม่มีการเรียก Claude ในโค้ดนี้ ใช้ Gemini (คีย์ Free Tier ได้) และถอยไป Google Translate เมื่อไม่มีคีย์
- โหมด Manual ไม่เปลี่ยน: แถบโหมด Storyboard ค่าเริ่มต้นคือ "⚙ ตามค่าที่ตั้ง" และ `free_vram_each_shot` ทำงานเฉพาะ Draft Mode
- L4 24GB: Draft Mode ใช้ 864×480 และล้าง VRAM (`/free`) หลังทุกช็อต
- Drive เป็นศูนย์กลาง: Take เก็บใน WORK_DIR บน Drive เขียนแบบไฟล์ชั่วคราวแล้ว `os.replace`

## ผลทดสอบ
- `test_server` ALL OK (181, เพิ่ม 7: Draft Mode ล้าง VRAM 2 ครั้งต่อ 2 ช็อต, โหมดปกติไม่ล้าง, story takes บันทึก/อ่าน/ตัด path นอก outputs/ / ฟิลด์ตรง takes[] / 400)
- `test_workflows` ALL OK (เพิ่ม: ไฟ Gemini ตามผลเรียกจริง, โควตาเต็ม = ส้ม, อ่าน `GEMINI_MODEL`) · `test_autoflow` 24 · `test_cpp3d` 45 · `test_naming` 16 · `test_cu_ledger` 14
- Playwright 1500×950 และมือถือ 390px กับ ComfyUI จำลอง: ไม่มี JS error, สลับ 3 โหมดแล้วคำขอเปลี่ยนถูกต้อง, พิมพ์ `@al` → เลือก `@alice` → ชิปพร้อมรูปย่อ, ลบชิป, `@bob` ที่ยังไม่อยู่ในช่องถูกเพิ่มตอนส่งงาน, Take ถูกเขียนลง `story_takes/story.json`
- ยังไม่ได้ทดสอบ: Gemini API จริง, บน Colab L4 จริง

## วิธีอัปเดตใน Colab
หลัง merge: รันขั้นที่ 2 แล้วกด ⚠ รีสตาร์ท Studio

---

## ก่อนหน้า: v2.8.0 (PR #5) ✅ COMPLETED
Gemini สำรองรุ่น + แปลสำรอง, จุดสีหัวการ์ด, ลบไฟล์ outputs/refmods 2 สเตป, Upscale Image, Pro Storyboard (Take / Approve / Timeline / รวม MP4 / AI Fix), RAM/VRAM HUD · `test_server` 174 · `test_workflows` ALL OK
