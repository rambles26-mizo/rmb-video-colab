// Playwright: แท็บ ▶ Automate Flow (pipeline.js) กับ Studio จริง + ComfyUI จำลอง
// เรียกจาก tests/test_pipeline_ui.py:  node tests/pipeline_ui.spec.js <base_url> <dir ของไฟล์ทดสอบ> [<dir ภาพหน้าจอ>]
"use strict";
const path = require("path");
const fs = require("fs");
const { chromium } = require("playwright");

const [, , BASE, DIR, SHOTS] = process.argv;
let checks = 0;
function ok(cond, msg) {
  if (!cond) throw new Error("FAIL: " + msg);
  checks++;
  console.log("✓ " + msg);
}

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error" && !/favicon|Failed to load resource/.test(m.text())) errors.push(m.text()); });
  try {
    await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.RMB && RMB.state && RMB.pipelineShown);
    // id เดิมยังอยู่ครบ
    const keep = ["toolsSeg", "toolsNote", "toolsUp", "upGo", "upList", "cpp3dView", "viewTabs", "concat", "turbo"];
    const missing = await page.evaluate((ids) => ids.filter((i) => !document.getElementById(i)), keep);
    ok(missing.length === 0, "id เดิมยังอยู่ครบ: " + keep.join(", "));
    const dup = await page.evaluate(() => {
      const seen = {}; [...document.querySelectorAll("[id]")].forEach((e) => { seen[e.id] = (seen[e.id] || 0) + 1; });
      return Object.keys(seen).filter((k) => seen[k] > 1);
    });
    ok(dup.every((d) => d === "upWarn") && await page.locator('[id^="pf"]').count() > 10,
      "ไม่มี id ซ้ำเพิ่ม (upWarn ซ้ำมาตั้งแต่เดิม) และ id ใหม่ขึ้นต้นด้วย pf");

    await page.evaluate(() => RMB.setView("tools"));
    await page.click('#toolsSeg button[data-sub="pf"]');
    await page.waitForSelector("#toolsPipe:not([hidden])");
    ok(await page.isHidden("#toolsUp") && await page.isHidden("#cpp3dView"), "แท็บ ▶ Automate Flow ซ่อน Upscale / C++ 3D");
    ok((await page.textContent("#toolsNote")).includes("คลิกเดียว"), "คำอธิบายแท็บแสดงถูก");
    ok(await page.isDisabled("#pfRun"), "ยังไม่เลือก pipeline = ปุ่ม Run ปิด");
    await page.waitForFunction(() => document.querySelector("#pfList").textContent.includes("ยังไม่มี pipeline"));
    ok(true, "รายการว่าง แสดงคำแนะนำ");

    // การ์ดอัปโหลด manifest (v2.17.1): ข้อความสั้น · ไอคอน SVG เส้นบาง · แถวท้ายพาธ + คัดลอก + ทูลทิป
    const dz = await page.evaluate(() => {
      const d = document.querySelector("#pfDrop");
      return { text: d.innerText.replace(/\s+/g, " ").trim(), svg: !!d.querySelector(".pf-drop-ico svg.ico"),
        emoji: /[\u{1F300}-\u{1FAFF}]/u.test(d.textContent), input: !!d.querySelector("#pfFile"),
        root: document.querySelector("#pfRoot").textContent, rootTitle: document.querySelector("#pfRoot").title,
        tip: document.querySelector(".pf-up .pf-info").dataset.tip };
    });
    ok(dz.text === "อัปโหลด Manifest (.json) ลากไฟล์มาวาง หรือคลิกเพื่อเลือกไฟล์", "ป้ายการ์ด: " + dz.text);
    ok(dz.svg && !dz.emoji && dz.input, "ไอคอน SVG ในป้ายเรือง ไม่มี emoji · #pfFile อยู่ในการ์ดเดิม");
    const rootTxt = dz.root.replace(/\u200E/g, "");
    ok(rootTxt.startsWith("/") && rootTxt.endsWith("/_System/pipelines/")
      && dz.rootTitle === rootTxt + "<pipeline_id>/job_manifest.json", "แถวท้าย: พาธเต็ม " + rootTxt + " (ตัดซ้ายเมื่อล้น) + title");
    ok(dz.tip.includes("schema 1.0") && dz.tip.includes(dz.rootTitle.replace("job_manifest.json", "")), "ทูลทิป ⓘ มี schema 1.0 + พาธเต็ม");
    await page.evaluate(() => { window.__copied = null; RMB.copyText = async (t) => { window.__copied = t; }; });
    await page.click("#pfCopyRoot");
    ok(await page.evaluate(() => window.__copied) === dz.rootTitle.replace("job_manifest.json", ""), "ปุ่มคัดลอกพาธเต็ม");
    await page.hover("#pfDrop");
    const hov = await page.evaluate(() => getComputedStyle(document.querySelector("#pfDrop")).borderTopStyle);
    ok(hov === "solid", "hover = ขอบไล่สีทึบ (จากเส้นประ)");
    if (SHOTS) await page.locator(".pf-side").screenshot({ path: path.join(SHOTS, "pf_0_drop_hover.png") });
    // ลากไฟล์มาวาง: dragenter → .drag · drop ไฟล์ JSON เสีย → เตือน
    const dt = await page.evaluateHandle(() => {
      const t = new DataTransfer();
      t.items.add(new File(["{ not json"], "dropped.json", { type: "application/json" }));
      return t;
    });
    await page.dispatchEvent("#pfDrop", "dragenter", { dataTransfer: dt });
    ok(await page.evaluate(() => document.querySelector("#pfDrop").classList.contains("drag"))
      && (await page.textContent("#pfUpHint")) === "ปล่อยเพื่อโหลดไฟล์", "ลากไฟล์เข้า → สถานะ drag-active + ข้อความ ปล่อยเพื่อโหลดไฟล์");
    if (SHOTS) await page.locator(".pf-side").screenshot({ path: path.join(SHOTS, "pf_0_drop_drag.png") });
    await page.dispatchEvent("#pfDrop", "drop", { dataTransfer: dt });
    await page.waitForSelector("#pfMsg.warn:not([hidden])");
    ok(!(await page.evaluate(() => document.querySelector("#pfDrop").classList.contains("drag")))
      && (await page.textContent("#pfUpHint")) === "ลากไฟล์มาวาง หรือคลิกเพื่อเลือกไฟล์"
      && (await page.textContent("#pfMsg")).includes("dropped.json"), "วางไฟล์ → อ่านไฟล์ที่วาง + ขอบกลับปกติ");
    await page.focus("#pfDrop");
    const [chooser] = await Promise.all([page.waitForEvent("filechooser", { timeout: 3000 }), page.keyboard.press("Enter")]);
    ok(!!chooser, "คีย์บอร์ด Enter บนการ์ด → เปิดตัวเลือกไฟล์");

    // ไฟล์ JSON เสีย
    await page.setInputFiles("#pfFile", path.join(DIR, "broken.json"));
    await page.waitForSelector("#pfMsg.warn:not([hidden])");
    ok((await page.textContent("#pfMsg")).includes("JSON เสีย"), "เลือกไฟล์ JSON เสีย → เตือน");

    // เลือก manifest ในเครื่อง
    await page.setInputFiles("#pfFile", path.join(DIR, "ui_review.json"));
    await page.waitForFunction(() => document.querySelector("#pfTitle").textContent === "UI Review MV");
    ok((await page.textContent("#pfStatus")).includes("ยังไม่บันทึก"), "โหลด manifest ในเครื่อง: สถานะ ยังไม่บันทึก");
    ok(await page.locator("#pfShots .pf-shot").count() === 2 && await page.locator("#pfBar i").count() === 2, "แถวช็อต + แถบความคืบหน้า 2 ช็อต");
    ok((await page.textContent("#pfMeta")).includes("ตัวร่าง 864x480"), "แสดงขนาดตัวร่าง 864x480");
    ok(await page.isEnabled("#pfRun") && await page.isEnabled("#pfRunAll")
      && (await page.textContent("#pfRun")).includes("Render Drafts") && (await page.textContent("#pfRunAll")).includes("End-to-End"),
      "ปุ่ม ▶ Render Drafts (หลัก) คู่ ⏩ Run End-to-End เปิด");
    await page.click('#pfMode button[data-m="cross_colab"]');
    ok(await page.getAttribute('#pfMode button[data-m="cross_colab"]', "aria-checked") === "true", "สลับโหมดเป็น cross_colab");
    await page.click('#pfMode button[data-m="local_auto"]');
    ok(await page.evaluate(() => RMB.pipeline.local.mode) === "local_auto", "สลับกลับ local_auto (ค่าใน manifest เปลี่ยนตาม)");
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "pf_1_local.png") });

    // ▶ Run → บันทึกลง Drive + รันจนรออนุมัติ
    await page.click("#pfRun");
    await page.waitForFunction(() => document.querySelector("#pfStatus").dataset.st === "awaiting_approval"
      && !document.querySelector("#pfStatus").textContent.includes("●"), null, { timeout: 60000 });
    ok(fs.existsSync(path.join(DIR, "RMB_AutoFlow", "_System", "pipelines", "ui_review", "job_manifest.json")), "▶ Run บันทึก job_manifest.json ลง Drive");
    ok(await page.locator('#pfBar i[data-st="draft_done"]').count() === 2, "แถบ: ตัวร่างครบ 2 ช็อต (สีรออนุมัติ)");
    ok(await page.isVisible("#pfApproveAll") && await page.locator('#pfShots button[data-a="approve"]').count() === 2
      && await page.locator('#pfShots button[data-a="upscale"]').count() === 2 && !(await page.isVisible("#pfUpSel")),
      "มีปุ่ม ✅ / ⬆ รายช็อต + อนุมัติทั้งหมด (ยังไม่มีช็อตอนุมัติ = ซ่อน ⬆ อัพสเกลที่อนุมัติ)");
    ok(await page.locator('#pfShots .pf-shot a[href*="api/outputs/"]').count() === 2, "ลิงก์เปิดตัวร่างรายช็อต");
    ok(await page.locator('#pfList .pf-item.on').count() === 1, "pipeline ที่สร้างขึ้นรายการซ้ายและถูกเลือก");
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "pf_2_awaiting.png") });

    // 🔄 ส่ง S02 กลับ → ▶ วาดใหม่ → อนุมัติทั้งหมด → เสร็จ
    await page.click('#pfShots button[data-a="reject"][data-s="S02"]');
    await page.waitForFunction(() => document.querySelector('#pfShots .pf-shot[data-shot="S02"]').dataset.st === "pending");
    ok((await page.textContent("#pfMsg")).includes("S02"), "🔄 ส่ง S02 กลับไปวาดใหม่");
    await page.click('#pfShots button[data-a="approve"][data-s="S01"]');
    await page.waitForFunction(() => document.querySelector('#pfShots .pf-shot[data-shot="S01"]').dataset.st === "approved");
    ok(true, "✅ อนุมัติ S01 รายช็อต");
    await page.click("#pfRun");
    await page.waitForFunction(() => document.querySelector('#pfShots .pf-shot[data-shot="S02"]').dataset.st === "draft_done"
      && !document.querySelector("#pfStatus").textContent.includes("●"), null, { timeout: 60000 });
    ok(true, "▶ ทำต่อจาก checkpoint: วาดเฉพาะ S02 ใหม่");
    ok(await page.isVisible("#pfUpSel") && (await page.textContent("#pfUpSel")).includes("(1)"), "ปุ่ม ⬆ อัพสเกลที่อนุมัติ (1)");
    await page.click("#pfUpSel");
    await page.waitForFunction(() => document.querySelector('#pfShots .pf-shot[data-shot="S01"]').dataset.st === "upscaled"
      && document.querySelector("#pfStatus").dataset.st === "awaiting_approval"
      && !document.querySelector("#pfStatus").textContent.includes("●"), null, { timeout: 60000 });
    ok(await page.evaluate(() => document.querySelector('#pfShots .pf-shot[data-shot="S02"]').dataset.st) === "draft_done"
      && !(await page.isVisible("#pfFinal")), "⬆ อัพสเกลเฉพาะ S01 แล้วกลับมารอตรวจ S02 ยังไม่รวม MP4");
    await page.click("#pfApproveAll");
    await page.waitForFunction(() => document.querySelector("#pfStatus").dataset.st === "done", null, { timeout: 60000 });
    ok(await page.locator('#pfBar i[data-st="upscaled"]').count() === 2, "อนุมัติทั้งหมด → อัพสเกลรวด + รวม MP4 → แถบเขียวครบ");
    const href = await page.getAttribute("#pfFinal", "href");
    ok(await page.isVisible("#pfFinal") && href.endsWith("ui_review_final.mp4"), "ปุ่มเปิด Final MP4: " + href);
    const r = await page.request.get(BASE + "/" + href);
    ok(r.status() === 200 && (await r.body()).length > 1000, "Final MP4 เปิดได้จริง");
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "pf_3_done.png") });

    // สลับโหมดบน pipeline ที่มีอยู่ → /api/pipeline/{id}/options
    await page.click('#pfMode button[data-m="cross_colab"]');
    await page.waitForFunction(async () => (await (await fetch("api/pipeline/ui_review")).json()).manifest.mode === "cross_colab");
    ok(true, "สลับโหมดบน pipeline เดิม บันทึกลง manifest");

    // เลือกไฟล์ที่ id ซ้ำ → เปิดตัวเดิม
    await page.setInputFiles("#pfFile", path.join(DIR, "ui_review.json"));
    await page.waitForSelector("#pfMsg.warn:not([hidden])");
    ok((await page.textContent("#pfMsg")).includes("มี pipeline") && await page.evaluate(() => RMB.pipeline.local === null),
      "ไฟล์ที่ pipeline_id ซ้ำ → เปิดตัวเดิม ไม่สร้างทับ");

    // จอแคบ
    await page.setViewportSize({ width: 820, height: 900 });
    await page.waitForTimeout(200);
    ok(await page.evaluate(() => document.querySelector(".pf-grid").getBoundingClientRect().width <= window.innerWidth), "จอแคบ 820px ไม่ล้นจอ");
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "pf_4_narrow.png"), fullPage: true });

    // มือถือ 390px: การ์ดอัปโหลดไม่ล้น · ธีมสว่างยังอ่านได้
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(200);
    const mob = await page.evaluate(() => {
      const r = document.querySelector("#pfDrop").getBoundingClientRect(), m = document.querySelector(".pf-upmeta").getBoundingClientRect();
      return { fit: r.right <= window.innerWidth && m.right <= window.innerWidth, h: r.height };
    });
    ok(mob.fit && mob.h < 90, `จอมือถือ 390px: การ์ดอัปโหลดไม่ล้น สูง ${Math.round(mob.h)}px`);
    if (SHOTS) {
      await page.locator(".pf-up").scrollIntoViewIfNeeded();
      await page.mouse.move(0, 0); await page.waitForTimeout(300);
      await page.locator(".pf-up").screenshot({ path: path.join(SHOTS, "pf_5_mobile_drop.png") });
      await page.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));
      await page.mouse.move(0, 0); await page.waitForTimeout(300);
      await page.locator(".pf-up").screenshot({ path: path.join(SHOTS, "pf_6_light_drop.png") });
      await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
    }

    // แท็บเดิมยังทำงาน
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.click('#toolsSeg button[data-sub="up"]');
    ok(await page.isVisible("#toolsUp") && await page.isHidden("#toolsPipe"), "กลับไปแท็บ ✨ Upscale เดิมได้");
    ok(errors.length === 0, "ไม่มี JS error: " + errors.join(" | "));
    console.log(`ALL OK (${checks} checks)`);
  } catch (e) {
    console.error(e.message);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "pf_fail.png") }).catch(() => {});
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();
