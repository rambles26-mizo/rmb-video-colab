# BUILD_STATUS

**สถานะ: 🟡 IN_PROGRESS (RMB AutoFlow · เฟส 1 จาก 4 เสร็จ รอสั่งเฟส 2)**

งาน: RMB AutoFlow ระบบผลิตวิดีโอ AI 2–5 นาทีอัตโนมัติ คู่ขนานกับโหมด Manual เดิม · เฟส 1 = Schema ไฟล์กลาง + Claude Desktop (Filesystem MCP + System Prompt)

Branch: `claude/project-thread-07zuyj` (ยังไม่เปิด Pull Request จนถึงเฟส 4) · งานก่อนหน้า: Studio v2.4.0 Smart Output Naming + Upscale Video Only (`b59fcba`) ✅ COMPLETED

| # | ส่วน | ไฟล์หลัก | สถานะ |
|---|---|---|---|
| 0 | ไฟล์สถานะงาน | `BUILD_STATUS.md` | ✅ เสร็จ |
| 1 | JSON Schema (Draft 2020-12): manifest, active_queue, storyboard, audio_map, inbox_ticket | `docs/autoflow/schemas/*.schema.json` | ✅ เสร็จ |
| 2 | ไฟล์ตัวอย่างกรอกครบ: MV 20 ช็อต (Gate 3, retry 4, 12), ละครสั้น 20 ช็อต (Gate 1), คิวงาน, ใบงาน 2 แบบ | `docs/autoflow/examples/` | ✅ เสร็จ |
| 3 | ตัวตรวจไฟล์ (schema + กติกาข้ามไฟล์) | `docs/autoflow/tools/validate_autoflow.py` | ✅ เสร็จ |
| 4 | Claude Desktop: Filesystem MCP 2.4.3 สำหรับ Windows NUC (`_System` อ่านอย่างเดียว) + คู่มือติดตั้ง | `docs/autoflow/claude_desktop/claude_desktop_config*.json`, `SETUP_WINDOWS_NUC.md` | ✅ เสร็จ |
| 5 | System Prompt: Showrunner / Scriptwriter / Continuity Reviewer | `docs/autoflow/claude_desktop/SYSTEM_PROMPT.md` | ✅ เสร็จ |
| 6 | ทดสอบ + README (ownership, state machine, Gate, คิวงาน, กติกาการเขียนไฟล์) | `tests/test_autoflow_schemas.py`, `docs/autoflow/README.md` | ✅ เสร็จ |
| 7 | เฟส 2: `nuc_worker.py` + `requirements.txt` + `.env.example` | – | ⏳ รอสั่ง |
| 8 | เฟส 3: n8n workflows (Inbound & Kickoff, Quality Gate & LINE Control, CU Watchdog) | – | ⏳ รอสั่ง |
| 9 | เฟส 4: Queue Worker / Upscale Only / Smart Naming / ปุ่ม AutoMV ใน 3 repo + PR | – | ⏳ รอสั่ง |

## สรุปเฟส 1
- ไม่แก้โค้ด Studio เดิม (`studio/`, notebook, workflows) โหมด Manual ทำงานเหมือนเดิม
- กฎโปรเจกต์ฝังใน schema: ตัวร่าง 6 วินาที 158 เฟรม (H3 17k+5) ที่ 864x480 / 480x864, ปิดอัพสเกลในขั้นร่าง, `free_vram_after_each_shot: true` และ `vram_freed` ทุกช็อต, ภาพตาราง LINE ≤ 500 KB, ชื่อไฟล์อัพสเกลตาม Smart Output Naming เดิม
- Drive `/RMB_AutoFlow/` เป็นศูนย์กลาง n8n (Gemini API Paid Tier) เป็น stateless อ่าน/เขียนผ่าน Drive API, Claude Desktop (Claude Pro) เขียนบทผ่าน MCP ไม่ใช้ Claude API แบบเสียเงิน
- Claude แจ้งระบบด้วยใบงาน `storyboard_ready` ใน `00_Inbox/` (เขียน `_System/` ไม่ได้)

## ผลทดสอบ
- `tests/test_autoflow_schemas.py` ALL OK (46): schema ถูกต้อง, ตัวอย่างผ่าน ERROR 0 / WARN 0, กรณีผิด 30 แบบถูกจับได้
- Filesystem MCP 2.4.3 กับ `--read-only-dir`: เขียนใน `_System` ถูกปฏิเสธ เขียนใน `Projects` ได้ (ทดสอบบน Linux, ยังไม่ได้ทดสอบบน Windows NUC จริง)
- ไม่ได้รัน test ของ Studio ซ้ำ เพราะไม่มีไฟล์โค้ด Studio เปลี่ยน
