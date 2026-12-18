// Playwright: v3 P0 (Store + Router + Design Tokens + ไอคอน 2 โทน) กับ Studio จริง + ComfyUI จำลอง
// เรียกจาก tests/test_ui_v3.py:  node tests/ui_v3.spec.js <base_url> [<dir ภาพหน้าจอ>]
"use strict";
const path = require("path");
const { chromium } = require("playwright");

const [, , BASE, SHOTS] = process.argv;
let checks = 0;
function ok(cond, msg) {
  if (!cond) throw new Error("FAIL: " + msg);
  checks++;
  console.log("✓ " + msg);
}

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error" && !/favicon|Failed to load resource/.test(m.text())) errors.push(m.text()); });
  const ready = () => page.waitForFunction(() => window.RMB?.state && window.RMB?.v3?.ready);
  const shot = async (name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name) }); };
  try {
    // ---------------- Classic (ค่าเริ่มต้น) ----------------
    await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
    await ready();
    ok(await page.evaluate(() => !document.documentElement.classList.contains("ui-v3") && !RMB.v3.active), "ค่าเริ่มต้น = Classic");
    ok(await page.evaluate(() => document.querySelectorAll(".ico.duo").length === 0 && document.querySelectorAll(".ico").length > 20),
      "Classic: ไอคอนเส้นเดียวแบบเดิม ไม่มีชั้น 2 โทน");
    const keep = ["viewTabs", "toolsSeg", "toolsUp", "cpp3dView", "pfDrop", "pfFile", "pfRoot", "storySeg", "mtl", "settingsBtn", "shellToggle"];
    const missing = await page.evaluate((ids) => ids.filter((i) => !document.getElementById(i)), keep);
    ok(missing.length === 0, "id เดิมยังอยู่ครบ: " + keep.join(", "));
    ok(await page.evaluate(() => !!document.getElementById("uiToggle") && document.getElementById("uiState").textContent === "Classic"),
      "⚙ ตั้งค่า มีสวิตช์ หน้าตา: Classic");
    await page.waitForFunction(() => RMB.v3.store.get("system.at") > 0, null, { timeout: 15000 });
    ok(await page.evaluate(() => RMB.v3.store.get("system.ok") === true && RMB.v3.store.get("system.comfy") === "good"),
      "Store ได้สถานะระบบจาก /ws/live เดิม (ComfyUI online)");
    await page.waitForFunction(() => RMB.v3.store.get("jobs.at") > 0, null, { timeout: 15000 });
    ok(true, "Store ดึง /api/jobs ได้ (แท็บผู้นำ)");
    await page.evaluate(() => document.querySelector('#viewTabs button[data-view="gallery"]').click());
    ok(await page.evaluate(() => location.hash === "" && document.body.dataset.view === "gallery"), "Classic: สลับแท็บแล้ว URL ไม่เปลี่ยน");
    await page.evaluate(() => document.querySelector('#viewTabs button[data-view="studio"]').click());
    await shot("v3p0_classic.png");

    // ---------------- เปิด v3 ผ่าน ⚙ ตั้งค่า ----------------
    await page.click("#settingsBtn");
    await Promise.all([page.waitForEvent("load"), page.click("#uiToggle")]);
    await ready();
    ok(await page.evaluate(() => document.documentElement.classList.contains("ui-v3") && RMB.v3.active && localStorage.rmbUi === "v3"),
      "กดสวิตช์ → รีโหลดเป็นโหมด v3");
    ok(await page.evaluate(() => document.querySelectorAll(".ico.duo .i-fill").length > 20), "v3: ไอคอน 2 โทน (.i-fill + .i-line)");
    ok(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--c-create").trim().toUpperCase() === "#A47CFF"),
      "โทเคนสีหมวด Create = #A47CFF");
    ok(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--bg").trim().toUpperCase() === "#0B0C10"
      && getComputedStyle(document.querySelector(".card")).borderTopLeftRadius === "22px"), "v3 มืด: --bg #0B0C10 + การ์ดมุม 22px");
    ok(await page.evaluate(() => location.hash.startsWith("#/create/")), "v3: hash ตามหน้าปัจจุบัน (" + await page.evaluate(() => location.hash) + ")");
    await shot("v3p0_v3_studio.png");

    // route → หน้าเดิม
    const goto = async (h) => { await page.evaluate((x) => { location.hash = x; }, h); await page.waitForTimeout(150); };
    await goto("#/automate/flow");
    ok(await page.evaluate(() => document.body.dataset.view === "tools" && document.body.dataset.sub === "pf" && !document.getElementById("toolsPipe").hidden),
      "#/automate/flow → เครื่องมือเสริม > Automate Flow");
    await goto("#/production/drama/timeline?p=20261218_mv01");
    ok(await page.evaluate(() => document.body.dataset.view === "story" && document.getElementById("storyView").dataset.sub === "timeline"
      && RMB.v3.store.get("session.projectId") === "20261218_mv01"), "#/production/drama/timeline?p=… → Timeline + โปรเจกต์ใน Store");
    await goto("#/create/image");
    ok(await page.evaluate(() => document.body.dataset.view === "studio" && RMB.curInMode() === "p2i"), "#/create/image → โหมด p2i");
    await goto("#/production/3d");
    ok(await page.evaluate(() => document.body.dataset.sub === "c3"), "#/production/3d → C++ 3D");

    // หน้าเดิม → hash
    await page.evaluate(() => document.querySelector('#viewTabs button[data-view="gallery"]').click());
    await page.waitForTimeout(100);
    ok(await page.evaluate(() => location.hash === "#/production/gallery?p=20261218_mv01"), "กดแท็บเดิม คลังผลงาน → #/production/gallery (คงโปรเจกต์)");
    await page.keyboard.press("Alt+h");
    await page.waitForTimeout(100);
    ok(await page.evaluate(() => location.hash.startsWith("#/home") && document.body.dataset.view === "home"), "Alt+H เดิม → #/home");
    await goto("#/production/drama/script");
    await page.click('#storySeg button[data-k="chars"]');
    await page.waitForTimeout(100);
    ok(await page.evaluate(() => location.hash.startsWith("#/production/drama/chars")), "แท็บย่อย Drama → hash ตาม");
    await goto("#/system/settings");
    ok(await page.evaluate(() => !document.getElementById("settingsModal").hidden), "#/system/settings เปิดหน้าต่างตั้งค่า");
    ok(await page.evaluate(() => document.getElementById("uiState").textContent.startsWith("v3")), "สวิตช์แสดง v3");
    await page.keyboard.press("Escape");
    await goto("#/system/telemetry");
    await shot("v3p0_v3_dashboard.png");

    // Back ของเบราว์เซอร์ใช้ได้
    await goto("#/enhance/upscale");
    await page.goBack();
    await page.waitForTimeout(150);
    ok(await page.evaluate(() => document.body.dataset.view === "dashboard"), "ปุ่ม Back กลับหน้าก่อน");

    // ---------------- ?ui=classic กลับหน้าเดิม ----------------
    await page.goto(BASE + "/?ui=classic", { waitUntil: "domcontentloaded" });
    await ready();
    ok(await page.evaluate(() => !document.documentElement.classList.contains("ui-v3") && localStorage.rmbUi === "classic"), "?ui=classic → กลับ Classic");

    // ---------------- 2 แท็บ: ผู้นำคนเดียว ----------------
    const p2 = await ctx.newPage();
    await p2.goto(BASE + "/", { waitUntil: "domcontentloaded" });
    await p2.waitForFunction(() => window.RMB?.v3?.ready);
    await p2.waitForTimeout(300);
    const leaders = [await page.evaluate(() => RMB.v3.isLeader()), await p2.evaluate(() => RMB.v3.isLeader())];
    ok(leaders.filter(Boolean).length === 1, "2 แท็บ: ดึง /api/jobs แท็บเดียว (Web Locks)");
    await p2.waitForFunction(() => RMB.v3.store.get("jobs.at") > 0, null, { timeout: 15000 });
    ok(true, "แท็บที่ไม่ใช่ผู้นำได้ jobs ผ่าน BroadcastChannel หรือดึงเอง");
    await p2.close();

    // ---------------- จอมือถือ ----------------
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(BASE + "/?ui=v3#/create/video", { waitUntil: "domcontentloaded" });
    await ready();
    ok(await page.evaluate(() => document.documentElement.scrollWidth <= 390 + 1), "390 px: ไม่มีแถบเลื่อนแนวนอน");
    await shot("v3p0_v3_mobile.png");

    ok(errors.length === 0, "ไม่มี error ในหน้าเว็บ" + (errors.length ? ": " + errors.join(" | ") : ""));
    console.log(`ALL OK (${checks} checks)`);
  } catch (e) {
    console.log(String(e.stack || e));
    if (errors.length) console.log("page errors: " + errors.join(" | "));
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();
