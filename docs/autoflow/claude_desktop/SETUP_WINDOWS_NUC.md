# ติดตั้ง Claude Desktop + Filesystem MCP บน Intel NUC (Windows)

Claude Desktop (บัญชี Claude Pro) บน NUC คือ **Showrunner** ของ RMB AutoFlow: อ่าน/เขียนไฟล์ในโฟลเดอร์ `RMB_AutoFlow` บน Google Drive ผ่าน Filesystem MCP โดยตรง ไม่ใช้ Claude API แบบเสียเงิน

## 1. สิ่งที่ต้องมี

| รายการ | หมายเหตุ |
|---|---|
| Claude Desktop สำหรับ Windows | ลงชื่อเข้าใช้ด้วยบัญชี Claude Pro |
| Node.js **24 ขึ้นไป** (LTS) | Filesystem MCP 2.4.x ต้องใช้ Node 24+ ติดตั้งจาก nodejs.org แล้วเปิด PowerShell ใหม่ ตรวจด้วย `node -v` และ `npx -v` |
| Google Drive for desktop | ลงชื่อบัญชีเดียวกับที่ Colab และ n8n ใช้ |

## 2. ตั้งค่า Google Drive for desktop

1. เปิด Drive for desktop → ⚙ Preferences → Google Drive
2. เลือก **Mirror files** (แนะนำ) หรือถ้าใช้ **Stream files** ให้คลิกขวาที่โฟลเดอร์ `RMB_AutoFlow` → *Offline access* → *Available offline*
   - เหตุผล: ในโหมด Stream ไฟล์ที่ยังไม่ถูกดาวน์โหลดจะเปิดช้าครั้งแรก และ Claude อาจอ่านไฟล์ที่ Colab เพิ่งเขียนไม่ทัน
3. ตรวจตำแหน่งโฟลเดอร์จริงใน File Explorer
   - ค่าเริ่มต้นโหมด Stream: `G:\My Drive\RMB_AutoFlow`
   - Windows ภาษาไทยอาจแสดงเป็น `G:\ไดรฟ์ของฉัน\RMB_AutoFlow`
   - โหมด Mirror: `C:\Users\<ชื่อผู้ใช้>\My Drive\RMB_AutoFlow`
   - ถ้าตำแหน่งไม่ใช่ `G:\My Drive\RMB_AutoFlow` ให้แก้ path **ทั้ง 2 บรรทัด** ใน config ข้อ 3 (โฟลเดอร์หลักและ `_System`)
4. สร้างโครงโฟลเดอร์ (ถ้ายังไม่มี) ด้วย PowerShell:

```powershell
$root = "G:\My Drive\RMB_AutoFlow"
New-Item -ItemType Directory -Force -Path "$root\_System", "$root\00_Inbox", "$root\Projects" | Out-Null
```

> `_System` ต้องมีอยู่ก่อนเปิด Claude Desktop เพราะ Filesystem MCP จะไม่ยอมเริ่มถ้าโฟลเดอร์ read-only หาไม่เจอ

## 3. ใส่ไฟล์ตั้งค่า

1. Claude Desktop → เมนู ☰ → **Settings** → **Developer** → **Edit Config** (จะเปิดไฟล์ `%APPDATA%\Claude\claude_desktop_config.json`)
2. คัดลอกเนื้อหาจาก [`claude_desktop_config.json`](claude_desktop_config.json) ไปวาง
   - ถ้าไฟล์เดิมมี `mcpServers` อื่นอยู่แล้ว ให้เพิ่มเฉพาะ key `"rmb-autoflow-drive"` เข้าไปใน `mcpServers` เดิม
3. บันทึก แล้ว **ปิด Claude Desktop ให้สนิท** (คลิกขวาไอคอนที่ system tray → Quit) แล้วเปิดใหม่
4. เปิดแชตใหม่ กดไอคอนเครื่องมือ (🔨 / ⚙) ต้องเห็น `rmb-autoflow-drive` พร้อมเครื่องมือ `read_text_file`, `write_file`, `list_directory`, `directory_tree` ฯลฯ

**ถ้าเซิร์ฟเวอร์ไม่ขึ้น** ใช้ไฟล์สำรอง [`claude_desktop_config.npx-fullpath.json`](claude_desktop_config.npx-fullpath.json) ที่เรียก `C:\Program Files\nodejs\npx.cmd` ตรง ๆ (แก้ path ถ้าติดตั้ง Node ไว้ที่อื่น ดูได้จาก `where.exe npx`) และดู log ที่ `%APPDATA%\Claude\logs\mcp-server-rmb-autoflow-drive.log`

### สิทธิ์ที่ตั้งไว้

| โฟลเดอร์ | สิทธิ์ของ Claude | เหตุผล |
|---|---|---|
| `RMB_AutoFlow\Projects\...` | อ่าน + เขียน | เขียน `storyboard.json`, `plot.md`, รายงานความต่อเนื่อง |
| `RMB_AutoFlow\00_Inbox\` | อ่าน + เขียน | วางใบงาน `*.ticket.json` (เช่นแจ้ง `storyboard_ready`) |
| `RMB_AutoFlow\_System\` | **อ่านอย่างเดียว** (`--read-only-dir`) | `active_queue.json` มีเจ้าของคือ n8n และ Colab เท่านั้น |
| นอก `RMB_AutoFlow` | เข้าไม่ได้ | Claude ไม่เห็น `/ComfyUI/` และไฟล์ส่วนตัวอื่น |

เวอร์ชันของเซิร์ฟเวอร์ถูกปักไว้ที่ `@modelcontextprotocol/server-filesystem@2.4.3` เพื่อไม่ให้พฤติกรรมเปลี่ยนเองเมื่อมีรุ่นใหม่ จะอัปเกรดให้แก้เลขเวอร์ชันใน config แล้วรีสตาร์ท Claude Desktop

## 4. สร้าง Project ใน Claude Desktop

1. แถบซ้าย → **Projects** → **Create project** ตั้งชื่อ `RMB AutoFlow Showrunner`
2. **Project instructions** (หรือ *Set custom instructions*) → วางข้อความทั้งหมดในกรอบ ```text ของ [`SYSTEM_PROMPT.md`](SYSTEM_PROMPT.md)
3. **Project knowledge** (ไม่บังคับ แต่แนะนำ) → อัปโหลด
   - `docs/autoflow/schemas/storyboard.schema.json`
   - `docs/autoflow/examples/Projects/20261215_RainyBangkok/02_Storyboard/storyboard.json` (ตัวอย่าง MV)
   - `docs/autoflow/examples/Projects/20261216_LastTrainHome/02_Storyboard/storyboard.json` (ตัวอย่างละคร)
4. เริ่มงานในแชตของ Project นี้เสมอ เช่น
   - `เขียนบท 20261215_RainyBangkok`
   - `แก้บท 20261215_RainyBangkok ตามคำสั่ง edit_sb ล่าสุด`
   - `ตรวจความต่อเนื่อง 20261216_LastTrainHome`

## 5. ทดสอบหลังติดตั้ง

พิมพ์ในแชตของ Project:

```
list_allowed_directories แล้วแสดง directory_tree ของ Projects ลึก 2 ชั้น
```

ต้องเห็นโฟลเดอร์ `G:\My Drive\RMB_AutoFlow` (เขียนได้) และ `...\_System` (read-only) ถ้าลองสั่งเขียนไฟล์ใน `_System` ต้องได้ error `Access denied - read-only directory`

## 6. ข้อควรรู้

- Claude Desktop ทำงานเมื่อมีคนเปิดแชตเท่านั้น (Claude Pro ไม่มี API ให้ n8n เรียกอัตโนมัติ) งานด่วนจาก LINE ที่ไม่มีคนนั่งหน้า NUC ให้ใช้ `storyboard_by = gemini` ในใบงาน n8n จะให้ Gemini เขียนบทตาม schema เดียวกันแทน
- Drive for desktop อาจใช้เวลาหลายวินาทีถึงหลายนาทีกว่าไฟล์ที่ Claude เขียนจะขึ้น Drive ก่อนวางใบงาน `storyboard_ready` ให้รอให้ไอคอนซิงก์เป็น ✓ หรืออย่างน้อยเขียน storyboard.json ก่อนใบงานเสมอ (n8n จะตรวจ rev และ sha256 ซ้ำอีกชั้น)
- ห้ามเปิด `storyboard.json` ด้วยโปรแกรมที่เปลี่ยน encoding (ต้องเป็น UTF-8)
