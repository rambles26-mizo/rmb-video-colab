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
    // ---------------- v3 (ค่าเริ่มต้นตั้งแต่ v2.35.0) + สลับกลับ Classic ผ่าน ⚙ ตั้งค่า ----------------
    await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
    await ready();
    ok(await page.evaluate(() => document.documentElement.classList.contains("ui-v3") && RMB.v3.active), "ค่าเริ่มต้น = v3");
    ok(await page.evaluate(() => !!document.getElementById("uiToggle") && document.getElementById("uiState").textContent === "v3"),
      "⚙ ตั้งค่า มีสวิตช์ หน้าตา: v3");
    await page.click("#settingsBtn");
    await Promise.all([page.waitForEvent("load"), page.click("#uiToggle")]);
    await ready();
    ok(await page.evaluate(() => !document.documentElement.classList.contains("ui-v3") && !RMB.v3.active && localStorage.rmbUi === "classic"),
      "กดสวิตช์ → รีโหลดกลับ Classic");
    ok(await page.evaluate(() => document.querySelectorAll(".ico.duo").length === 0 && document.querySelectorAll(".ico").length > 20),
      "Classic: ไอคอนเส้นเดียวแบบเดิม ไม่มีชั้น 2 โทน");
    ok(await page.evaluate(() => !document.querySelector('#storySeg button[data-k="board"]') && !document.getElementById("v3Board")
      && (RMB.storySub("board"), document.getElementById("storyView").dataset.sub !== "board")), "Classic: ไม่มีแท็บ Board (6 แท็บเดิม)");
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
    ok(await page.evaluate(() => !document.getElementById("v3Top") && !document.getElementById("v3Nav") && !document.getElementById("v3Bottom")),
      "Classic: ไม่มี Shell v3 (แถบบน / เมนู / แถบล่าง)");
    await page.evaluate(() => document.querySelector('#viewTabs button[data-view="gallery"]').click());
    ok(await page.evaluate(() => location.hash === "" && document.body.dataset.view === "gallery"), "Classic: สลับแท็บแล้ว URL ไม่เปลี่ยน");
    await page.evaluate(() => document.querySelector('#viewTabs button[data-view="studio"]').click());
    await shot("v3p0_classic.png");

    // ---------------- เปิดกลับ v3 ผ่าน ⚙ ตั้งค่า ----------------
    await page.click("#settingsBtn");
    await Promise.all([page.waitForEvent("load"), page.click("#uiToggle")]);
    await ready();
    ok(await page.evaluate(() => document.documentElement.classList.contains("ui-v3") && RMB.v3.active && localStorage.rmbUi === "v3"),
      "กดสวิตช์ → รีโหลดกลับเป็นโหมด v3");
    ok(await page.evaluate(() => document.querySelectorAll(".ico.duo .i-fill").length > 20), "v3: ไอคอน 2 โทน (.i-fill + .i-line)");
    ok(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--c-create").trim().toUpperCase() === "#A47CFF"),
      "โทเคนสีหมวด Create = #A47CFF");
    const neo = await page.evaluate(() => {
      const cs = getComputedStyle(document.documentElement), side = getComputedStyle(document.getElementById("sideNav") || document.querySelector(".sidenav"));
      const on = document.querySelector("#v3Nav .v3-ni.on"), mode = document.querySelector(".inmodes button.on");
      return { theme: document.documentElement.dataset.theme, text: cs.getPropertyValue("--text").trim(), body: getComputedStyle(document.body).backgroundImage,
        side: side.backgroundImage, on: on && getComputedStyle(on).backgroundImage, onColor: on && getComputedStyle(on).color,
        mode: mode && getComputedStyle(mode).backgroundImage, radius: getComputedStyle([...document.querySelectorAll(".card")].find((c) => !c.closest("#workstation"))).borderTopLeftRadius,
        classic: localStorage.rmbTheme };
    });
    ok(neo.theme === "light" && neo.text === "#0f172a" && neo.body.includes("linear-gradient") && neo.side.includes("linear-gradient")
      && neo.on.includes("linear-gradient") && neo.onColor === "rgb(255, 255, 255)" && (!neo.mode || neo.mode.includes("linear-gradient")) && neo.radius === "22px",
      "v3 เริ่มที่ธีม Neo สว่าง: พื้น / เมนูซ้าย neo-gradient · เมนูที่เลือก = แคปซูลไล่สีตัวขาว · การ์ดโหมดที่เลือกไล่สีเข้ม · ตัวหนังสือ #0f172a");
    await page.click("#themeBtn");
    ok(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--bg").trim().toUpperCase() === "#0B0C10"
      && getComputedStyle([...document.querySelectorAll(".card")].find((c) => !c.closest("#workstation"))).borderTopLeftRadius === "22px" && localStorage.rmbV3Theme === "dark"),
      "ปุ่ม 🌙 → v3 มืด: --bg #0B0C10 + การ์ดมุม 22px (จำใน rmbV3Theme)");
    ok(await page.evaluate((c) => localStorage.rmbTheme === c, neo.classic), "ธีมของ Classic (rmbTheme) ไม่ถูกเปลี่ยน");
    await page.click("#themeBtn");
    ok(await page.evaluate(() => document.documentElement.dataset.theme === "light" && localStorage.rmbV3Theme === "light"), "กดอีกครั้ง = กลับธีม Neo สว่าง");
    ok(await page.evaluate(() => location.hash.startsWith("#/create/")), "v3: hash ตามหน้าปัจจุบัน (" + await page.evaluate(() => location.hash) + ")");
    await shot("v3p0_v3_studio.png");


    // ---------------- P1 Shell ----------------
    ok(await page.evaluate(() => {
      const top = document.getElementById("v3Top"), ctx = document.getElementById("v3Ctx");
      return top && getComputedStyle(top).display === "flex" && top.querySelectorAll(".v3-tdot").length === 5
        && ctx?.parentElement?.id === "pipe" && ctx.querySelectorAll(".v3-step").length === 5 && !!ctx.querySelector("#v3ProjBtn")
        && getComputedStyle(document.getElementById("pSteps")).display === "none";
    }), "แถบบน v3: จุดไฟ 5 ดวง · แถวที่ 2: โปรเจกต์ + ขั้น 1–5 (แทนขั้นงานเรนเดอร์เดิม)");
    ok(await page.evaluate(() => ["ticker", "memHud"].every((i) => getComputedStyle(document.getElementById(i)).display === "none")
      && ["cuBadge", "afPill", "settingsBtn", "logDrawerBtn", "themeBtn"].every((i) => document.getElementById(i).offsetWidth > 0)),
      "ของเดิมที่ซ้ำถูกซ่อน · ปุ่ม CU / AutoFlow / ตั้งค่า / Live Log / ธีม ยังกดได้");
    ok(await page.evaluate(() => document.querySelectorAll("#v3Nav .v3-ng").length === 6 && document.querySelectorAll("#v3Nav .v3-ni").length === 20
      && getComputedStyle(document.getElementById("snList")).display === "none"), "เมนูซ้าย v3: 6 หมวด 20 รายการ (+ Face Swap) (แทนรายการเดิม)");
    ok(await page.evaluate(() => document.querySelector("#v3Nav .v3-ni.on")?.dataset.path === location.hash.slice(2).split("?")[0].split("/").slice(0, 2).join("/")),
      "เมนูไฮไลต์หน้าปัจจุบัน");
    await page.click('#v3Nav .v3-ni[data-path="automate/flow"]');
    await page.waitForTimeout(150);
    ok(await page.evaluate(() => location.hash.startsWith("#/automate/flow") && document.body.dataset.sub === "pf"
      && document.querySelector("#v3Nav .v3-ni.on")?.dataset.path === "automate/flow"), "คลิกเมนู Automate Flow → เปิดหน้าเดิม + ไฮไลต์");
    ok(await page.evaluate(() => {
      const t = document.querySelector('#v3Dots .v3-tdot[data-k="gpu"]');
      return t.querySelector(".v3-dot").dataset.s === RMB.v3.store.get("system.gpu") && ["good", "off"].includes(t.querySelector(".v3-dot").dataset.s)
        && /GPU/.test(t.title);
    }), "จุดไฟ GPU ตรงกับ Store (เครื่องทดสอบไม่มี GPU = off) + ทูลทิป");
    // Command palette
    await page.keyboard.press("Control+k");
    ok(await page.evaluate(() => !document.getElementById("v3Pal").hidden && document.activeElement.id === "v3PalQ"), "Ctrl+K เปิด Command Palette");
    await page.keyboard.type("gallery");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(150);
    ok(await page.evaluate(() => document.getElementById("v3Pal").hidden && location.hash.startsWith("#/production/gallery")), "พิมพ์ gallery + Enter → คลังผลงาน");
    await page.keyboard.press("Control+k");
    await page.keyboard.type("อัพสเกล");
    ok(await page.evaluate(() => document.querySelector("#v3PalList li.sel span")?.textContent === "Upscale"), "ค้นหาภาษาไทยได้ (อัพสเกล → Upscale)");
    await page.keyboard.press("Escape");
    ok(await page.evaluate(() => document.getElementById("v3Pal").hidden), "Esc ปิด Palette");
    // ภาษา
    await page.click("#v3Lang");
    ok(await page.evaluate(() => document.querySelector('#v3Nav .v3-ng[data-cat="create"] .v3-ngl').textContent === "Create"
      && document.querySelector('.v3-step[data-n="3"] span').textContent === "Draft"), "TH/EN: สลับเป็น EN");
    await page.click("#v3Lang");
    ok(await page.evaluate(() => document.querySelector('.v3-step[data-n="3"] span').textContent === "ตัวร่าง" && localStorage.rmbLang === "th"), "สลับกลับ TH (จำค่า)");
    // ป้ายเชื่อมต่อ
    await page.evaluate(() => RMB.tickHandlers.forEach((f) => f(null)));
    ok(await page.evaluate(() => { const b = document.getElementById("v3Banner"); return !b.hidden && b.dataset.kind === "crit"; }), "Colab หลุด → ป้ายแดง");
    await page.evaluate(() => RMB.tickHandlers.forEach((f) => f(RMB.status)));
    ok(await page.evaluate(() => { const b = document.getElementById("v3Banner"); return !b.hidden && b.dataset.kind === "good"; }), "ต่อได้อีกครั้ง → ป้ายเขียว");
    await page.waitForTimeout(3300);
    ok(await page.evaluate(() => document.getElementById("v3Banner").hidden), "ป้ายเขียวหายเองใน 3 วิ");
    // โปรเจกต์ + ขั้น
    const made = await page.evaluate(async () => {
      const r = await fetch("api/pipeline", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        schema_version: "1.0", pipeline_id: "v3_shell", title: "V3 Shell MV", mode: "local_auto", options: { auto_approve: false },
        assets: { images: [{ tag: "@hero", source: "refmods/from_image/hero.png" }] },
        shots: [{ shot_id: "S01", prompt: "@hero walks in neon rain", refs: ["@hero"] }] }) });
      return r.status;
    });
    ok(made === 200 || made === 201, "สร้าง pipeline ทดสอบ (HTTP " + made + ")");
    await page.click("#v3ProjBtn");
    await page.waitForSelector('#v3ProjPop .v3-opt[data-ref="v3_shell"]');
    await page.click('#v3ProjPop .v3-opt[data-ref="v3_shell"]');
    ok(await page.evaluate(() => document.getElementById("v3ProjName").textContent === "V3 Shell MV" && location.hash.includes("p=v3_shell")
      && RMB.v3.store.get("session.projectId") === "v3_shell"), "เลือกโปรเจกต์ → ชื่อบนแถบ + ?p= ใน URL");
    await shot("v3p1_top_project.png");
    ok(await page.evaluate(() => [...document.querySelectorAll(".v3-step")].map((b) => b.dataset.st).join() === "todo,todo,todo,todo,todo"),
      "pipeline queued → ขั้นทั้งหมดยังไม่เริ่ม");
    await page.click('.v3-step[data-n="3"]');
    await page.waitForTimeout(150);
    ok(await page.evaluate(() => location.hash.startsWith("#/automate/flow") && location.hash.includes("p=v3_shell")), "คลิกขั้น 3 ของ pipeline → Automate Flow (คงโปรเจกต์)");
    await shot("v3p1_top_project.png");
    await page.keyboard.press("Control+k");
    await page.keyboard.type("V3 Shell");
    ok(await page.evaluate(() => document.querySelector("#v3PalList li.sel span")?.textContent === "V3 Shell MV"), "Palette ค้นหาโปรเจกต์ได้");
    await page.keyboard.press("Escape");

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

    // ---------------- P2 Workspace bar + แถบผลงานแยกหมวด ----------------
    await goto("#/home");
    ok(await page.evaluate(() => document.getElementById("v3Ws").hidden && !document.documentElement.classList.contains("v3-ws-on")),
      "หน้า Home ไม่มีแถบ workspace");
    const jid = await page.evaluate(async () => (await (await fetch("api/jobs", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ preset: "h3_ref2va_singularity_turbo", width: 864, height: 480, name: "v3strip",
        shots: [{ prompt: "strip test", seconds: 5 }] }) })).json()).id);
    await page.waitForFunction(async (id) => (await (await fetch("api/jobs/" + id)).json()).status === "done", jid, { timeout: 60000 });
    await goto("#/create/video");
    await page.evaluate(() => RMB.v3.store.set("jobs.at", 0));   // ให้ผู้นำดึงรอบใหม่
    await page.evaluate(async () => RMB.v3.store.set("jobs", (await import("./static/v3/store.js")).jobsFromList(await RMB.api("api/jobs"))));
    await page.waitForSelector("#v3Ws .v3-oc[data-url]", { timeout: 15000 });
    const ws = await page.evaluate(() => {
      const bar = document.getElementById("v3Ws").getBoundingClientRect(), wsEl = document.getElementById("workstation").getBoundingClientRect();
      const c = document.querySelector("#v3Ws .v3-oc[data-url]");
      return { path: document.getElementById("v3Ws").dataset.path, below: !!document.getElementById("v3Ws").closest("#v3W2Stage #v3Outs") && wsEl.top <= bar.top, h: bar.height,
        chips: [...c.querySelectorAll(".v3-oc-chip")].map((x) => x.textContent), p2i: getComputedStyle(document.querySelector('#inModes button[data-in="p2i"]')).display,
        t2v: getComputedStyle(document.querySelector('#inModes button[data-in="t2v"]')).display };
    });
    ok(ws.path === "create/video" && ws.below && ws.h >= 60, `หน้า Video (2 คอลัมน์): แถบผลงานของหมวดย้ายเข้าคอลัมน์ขวา สูง ${ws.h}px`);
    ok(ws.chips[0] === "i2v" && ws.chips[1] === "480p", "การ์ดผลงานมีชิป source / res: " + ws.chips.join(" "));
    ok(ws.p2i === "none" && ws.t2v !== "none", "หน้า Video ซ่อนโหมด Prompt → Image (อยู่หน้า Image)");
    await page.click("#v3Ws .v3-oc[data-url]");
    await page.waitForTimeout(150);
    ok(await page.evaluate(() => !document.getElementById("stageVideo").hidden && document.getElementById("stageVideo").src.includes("v3strip")),
      "คลิกการ์ด → เปิดในจอพรีวิวเดิม");
    await shot("v3p2_video_strip.png");
    await goto("#/create/image");
    ok(await page.evaluate(() => document.getElementById("v3Ws").dataset.path === "create/image"
      && getComputedStyle(document.querySelector('#inModes button[data-in="t2v"]')).display === "none"
      && document.querySelector("#v3Ws .v3-ws-empty") !== null), "หน้า Image: โชว์เฉพาะ p2i + แถบว่างของหมวดภาพ");
    await goto("#/enhance/upscale");
    ok(await page.evaluate(() => document.getElementById("v3Ws").dataset.path === "enhance/upscale"
      && document.getElementById("toolsView").getBoundingClientRect().top >= document.getElementById("v3Ws").getBoundingClientRect().bottom - 1),
      "หน้า Upscale มีแถบของตัวเอง");
    await goto("#/automate/flow");
    ok(await page.evaluate(() => document.getElementById("v3Ws").dataset.path === "automate/flow" && !!document.getElementById("pfRunAll")),
      "หน้า Automate Flow: แถบ + ปุ่ม ⏩ Run End-to-End");
    await shot("v3p2_flow.png");
    await page.click("#v3Lang");
    ok(await page.evaluate(() => document.querySelector("#v3Ws .v3-ws-txt b").textContent === "Automate Flow"
      && document.querySelector("#v3Ws .v3-ws-txt small").textContent.includes("approved shots")), "แถบ workspace เปลี่ยนภาษา EN");
    await page.click("#v3Lang");
    await goto("#/system/telemetry");
    ok(await page.evaluate(() => document.getElementById("v3Ws").hidden), "หน้า System ไม่มีแถบ workspace");

    // ---------------- P3 Command Center ----------------
    const pv = await page.evaluate(async () => (await fetch("api/pipeline?run=1", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ schema_version: "1.0", pipeline_id: "v3_home", title: "V3 Home MV", mode: "local_auto",
        options: { auto_approve: false, upscaler: "off" }, assets: { images: [{ tag: "@hero", source: "refmods/from_image/hero.png" }] },
        shots: [{ shot_id: "S01", prompt: "@hero at the door", refs: ["@hero"] }, { shot_id: "S02", prompt: "@hero on the roof", refs: ["@hero"] }] }) })).status);
    ok(pv === 200 || pv === 201, "สร้าง + Render Drafts pipeline v3_home");
    await page.waitForFunction(async () => { const d = await (await fetch("api/pipeline/v3_home")).json(); return !d.running && d.manifest.status === "awaiting_approval"; },
      null, { timeout: 60000 });
    await goto("#/home");
    await page.evaluate(() => RMB.v3.shell.loadProjects(true));
    await page.waitForSelector('#v3Inbox .v3-ib-g[data-ref="v3_home"] .v3-ib-shot', { timeout: 15000 });
    const hm = await page.evaluate(() => ({
      shots: [...document.querySelectorAll('#v3Inbox .v3-ib-g[data-ref="v3_home"] .v3-ib-shot')].map((x) => x.dataset.shot).join(),
      af: document.querySelector('#v3Inbox .v3-ib-g.af[data-ref="20261215_RainyBangkok"] .v3-oc-chip')?.textContent || "",
      n: document.getElementById("v3InboxN").textContent,
      card: document.querySelector('#v3Projs .v3-pc[data-ref="20261215_RainyBangkok"]')?.dataset.state,
      pills: [...document.querySelectorAll('#v3Projs .v3-pc[data-ref="20261215_RainyBangkok"] .v3-pp')].map((x) => x.className.replace("v3-pp ", "")).join(),
      tray: document.querySelectorAll("#v3Tray .v3-tj").length,
      top: document.getElementById("v3Home").getBoundingClientRect().top < document.getElementById("homeGrid").getBoundingClientRect().top,
    }));
    ok(hm.shots === "S01,S02" && Number(hm.n) >= 3, `กล่องรออนุมัติ: ตัวร่าง S01, S02 ของ v3_home (นับ ${hm.n})`);
    ok(hm.af.includes("Gate 3"), "AutoFlow ใน Gate 3 ขึ้นกล่องรออนุมัติ (stage จริงจาก Drive): " + hm.af);
    ok(hm.card === "wait" && hm.pills === "done,done,cur-wait,todo,todo", "การ์ดโปรเจกต์ AutoFlow: ขั้น 3 รอคุณตรวจ");
    ok(hm.tray >= 2 && hm.top, "ถาดคิวงานมีงาน · Command Center อยู่เหนือการ์ดสตูดิโอเดิม");
    await shot("v3p3_home.png");
    await page.click('#v3Inbox .v3-ib-shot[data-shot="S01"] button[data-a="approve"]');
    await page.waitForFunction(() => document.querySelector('#v3Inbox .v3-ib-shot[data-shot="S01"]')?.dataset.st === "approved", null, { timeout: 15000 });
    ok(true, "✅ อนุมัติ S01 จาก Home");
    await page.click('#v3Inbox .v3-ib-shot[data-shot="S02"] button[data-a="upscale"]');
    await page.waitForFunction(async () => (await (await fetch("api/pipeline/v3_home")).json()).manifest.status === "done", null, { timeout: 60000 });
    ok(true, "⬆ อัพสเกล S02 จาก Home → อัพสเกลช็อตที่อนุมัติทั้งหมด → รวม MP4 → done");
    await page.evaluate(() => RMB.v3.shell.loadProjects(true));
    await page.waitForFunction(() => !document.querySelector('#v3Inbox .v3-ib-g[data-ref="v3_home"]'));
    ok(true, "pipeline จบแล้วหายจากกล่องรออนุมัติ");
    await page.click('#v3Projs .v3-pc[data-ref="20261215_RainyBangkok"] .v3-pc-go');
    await page.waitForTimeout(150);
    ok(await page.evaluate(() => location.hash.startsWith("#/automate/queue") && location.hash.includes("p=20261215_RainyBangkok")),
      "ไปต่อ → หน้าคิว AutoFlow (คงโปรเจกต์)");

    // ---------------- P4 Drama Timeline Editor ----------------
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.evaluate(() => {
      S.jobName = "v3drama"; S.spMode = "draft"; S.abDefault = false;
      S.shots = [{ prompt: "@hero walks into the rain", seconds: 5, chain: false }, { prompt: "@hero looks up two", seconds: 5, chain: true },
                 { prompt: "", seconds: 6, chain: false }];
      RMB.renderShots(); RMB.save();
    });
    await goto("#/production/drama/timeline");
    await page.waitForSelector("#v3Drama .v3-clip");
    const dr = await page.evaluate(() => {
      const d = document.getElementById("v3Drama").getBoundingClientRect(), m = document.getElementById("storyMain");
      return { shown: getComputedStyle(document.getElementById("v3Drama")).display === "grid", legacy: getComputedStyle(document.getElementById("spTl")).display,
        side: getComputedStyle(document.getElementById("storySide")).display, bottom: d.bottom, h: innerHeight, scroll: m.scrollHeight - m.clientHeight,
        scenes: document.querySelectorAll("#v3DrStrip .v3-scene").length, clips: document.querySelectorAll("#v3DrStrip .v3-clip").length,
        cols: [...document.querySelectorAll(".v3-dr-col")].map((c) => Math.round(c.getBoundingClientRect().width)),
        title: document.getElementById("v3DrTitle").textContent, badge: document.getElementById("v3DrBadge").dataset.state };
    });
    ok(dr.shown && dr.legacy === "none" && dr.side === "none", "#/production/drama/timeline → Timeline Editor v3 (ซ่อน Timeline / แถบข้างเดิม)");
    ok(dr.bottom <= dr.h && dr.scroll <= 1, `1366×768 พอดีจอ ไม่ต้องเลื่อนหน้า (ล่างสุด ${Math.round(dr.bottom)} / ${dr.h})`);
    ok(dr.cols.length === 3 && dr.cols.every((w) => w > 200), "3 คอลัมน์ Shot Editor / Preview / Review: " + dr.cols.join(" / "));
    ok(dr.scenes === 2 && dr.clips === 3, "แถบ Timeline: 2 ฉาก 3 คลิป (ช็อต 2 ต่อเฟรมจากช็อต 1)");
    ok(dr.title.includes("1") && dr.badge === "empty", "เลือกช็อต 1 · สถานะ ว่าง");
    // P4.1 ปรับเลย์เอาต์ 5 ข้อ
    const r41 = await page.evaluate(() => {
      const tb = document.querySelector(".v3-dr-tb"), rv = document.querySelector(".v3-dr-rv").getBoundingClientRect();
      const fix = document.getElementById("v3DrFixGo").getBoundingClientRect();
      return { tbFit: tb.scrollWidth <= tb.clientWidth + 1, abLeft: !!document.getElementById("v3DrAB").closest(".v3-dr-ed"),
        auto: document.querySelector('#v3DrAB button[data-ab="d"]').textContent.trim(),
        reroll: document.getElementById("v3DrReroll").className, save: document.getElementById("v3DrSave").className,
        fixIn: fix.bottom <= rv.bottom + 0.5 && fix.height > 0, rvScroll: document.querySelector(".v3-dr-rv").scrollHeight - document.querySelector(".v3-dr-rv").clientHeight,
        up: document.getElementById("v3DrUpAppr").textContent.trim(),
        go: document.querySelectorAll('#v3DrStrip .v3-clip-go').length, go1: !!document.querySelector('#v3DrStrip .v3-clip[data-i="1"] .v3-clip-go'),
        tm: getComputedStyle(document.querySelector(".telemetry")).display, ftr: getComputedStyle(document.documentElement).getPropertyValue("--ftr").trim(),
        ver: document.getElementById("v3Ver")?.textContent || "", tmBtn: !!document.getElementById("v3TmToggle") };
    });
    ok(r41.tbFit, "แถบเครื่องมือ Timeline อยู่ในบรรทัดเดียว ไม่ล้นขอบขวา");
    ok(r41.up.includes("Upscale"), "ปุ่ม ⬆ Upscale (n) แบบสั้น: " + r41.up);
    ok(r41.abLeft && r41.auto === "Auto", "1 Take | A/B | Auto อยู่คอลัมน์ซ้ายใต้ ความยาว / Seed");
    ok(/primary/.test(r41.reroll) && !/primary/.test(r41.save), "Re-roll = ปุ่มหลัก · บันทึก = ปุ่มรอง");
    ok(r41.fixIn && r41.rvScroll <= 1, `คอลัมน์ขวา: ช่อง “ขอให้แก้” + ปุ่มส่ง เห็นครบ ไม่ถูกตัด (เกิน ${r41.rvScroll}px)`);
    ok(r41.go === 2 && r41.go1, "คลิปที่ยังไม่เรนเดอร์และมี Prompt มีปุ่ม ⚡ เรนเดอร์ด่วน");
    ok(r41.tm === "none" && r41.ftr === "0px" && r41.tmBtn && /UI/.test(r41.ver), `แถบสถานะล่างซ่อนเป็นค่าเริ่มต้น · เวอร์ชันย้ายไปท้ายแถบข้าง (${r41.ver})`);
    await page.fill("#v3DrPrompt", "@hero walks into the neon rain");
    await page.click("#v3DrSave");
    ok(await page.evaluate(() => S.shots[0].prompt === "@hero walks into the neon rain" && document.querySelector("#v3DrRefs .v3-oc-chip")?.textContent === "@hero"),
      "แก้ Prompt + บันทึก → S.shots + ชิป @tag");
    await page.click("#v3DrReroll");
    await page.waitForFunction(() => S.shots[0].takes?.length === 1 && !S.shots[0]._busy, null, { timeout: 60000 });
    await page.waitForFunction(() => document.querySelectorAll("#v3DrTakes .v3-tp[data-k]").length === 1 && !document.getElementById("v3DrVid").hidden);
    ok(await page.evaluate(() => document.getElementById("v3DrBadge").dataset.state === "review" && document.querySelector("#v3DrTakes .v3-tp.on").textContent.includes("Take 1")),
      "↻ Re-roll → Take 1 ขึ้นพรีวิว · สถานะ รอตรวจ");
    ok(await page.evaluate(() => /480p · A/.test(document.querySelector('#v3DrStrip .v3-clip[data-i="0"] .v3-clip-res')?.textContent || "")
      && !document.querySelector('#v3DrStrip .v3-clip[data-i="0"] .v3-clip-go')), "ชิปคลิป: 480p · A (Take ที่เลือก) · ไม่มีปุ่มเรนเดอร์ด่วนแล้ว");
    await page.click('#v3DrAB button[data-ab="1"]');
    ok(await page.evaluate(() => S.shots[0].ab === true), "ช็อตนี้ 2 Takes (A/B)");
    await page.click('#v3DrTakes button[data-a="new"]');
    await page.waitForFunction(() => S.shots[0].takes?.length === 3 && !S.shots[0]._busy, null, { timeout: 90000 });
    ok(true, "↻ Take ใหม่ในโหมด A/B → เพิ่ม 2 Take โดยไม่ลบ Take เดิม (รวม 3)");
    await page.waitForFunction(() => document.querySelectorAll("#v3DrTakes .v3-tp[data-k]").length === 3);
    await page.click('#v3DrTakes button[data-k="0"]');
    await page.click("#v3DrApprove");
    await page.waitForFunction(() => /✓/.test(document.querySelector("#v3DrTakes .v3-tp.on")?.innerHTML || ""), null, { timeout: 5000 }).catch(() => {});
    ok(await page.evaluate(() => S.shots[0].take === 0 && S.shots[0].approved && document.getElementById("v3DrBadge").dataset.state === "approved"
      && /✓/.test(document.querySelector("#v3DrTakes .v3-tp.on").innerHTML)), "Pin Take 1 + อนุมัติ → ✓ ");
    await page.click('#v3DrTakes button[data-a="ab"]');
    ok(await page.evaluate(() => document.getElementById("v3DrStage").classList.contains("ab") && !document.getElementById("v3DrVidB").hidden), "A/B: เทียบ 2 Take ข้างกัน");
    await shot("v3p4_drama_1366.png");
    // ช็อต 2: ปิด In episode → ไม่นับ · เปิดกลับ → Render missing
    await page.click('#v3DrStrip .v3-clip[data-i="1"]');
    await page.uncheck("#v3DrEp");
    ok(await page.evaluate(() => S.shots[1].off === true && document.querySelector('#v3DrStrip .v3-clip[data-i="1"]').classList.contains("off")
      && document.getElementById("v3DrSum").textContent.includes("1 ")), "ปิด In episode → คลิปจาง + ไม่นับในความยาว/จำนวนคลิป (ไม่ลบช็อต)");
    ok(await page.isDisabled("#v3DrMissing"), "ช็อตนอกตอนไม่นับใน Render missing");
    await page.check("#v3DrEp");
    ok(await page.isEnabled("#v3DrMissing") && (await page.textContent("#v3DrMissing")).includes("(1)"), "เปิดกลับ → Render missing (1)");
    await page.click("#v3DrMissing");
    await page.waitForFunction(() => S.shots[1].takes?.length >= 1 && !S.shots[1]._busy, null, { timeout: 60000 });
    ok(await page.evaluate(() => !S.shots[0].takes.some((t) => t.up)), "Render missing วาดเฉพาะตัวร่าง ไม่มีอะไรอัพสเกลเอง");
    // ตัวกรอง + ค้นหา
    await page.selectOption("#v3DrFilter", "approved");
    ok(await page.evaluate(() => [...document.querySelectorAll("#v3DrStrip .v3-clip")].map((c) => c.dataset.i).join()) === "0", "ตัวกรอง อนุมัติแล้ว → เฉพาะช็อต 1");
    await page.selectOption("#v3DrFilter", "all");
    await page.fill("#v3DrQ", "two");
    ok(await page.evaluate(() => [...document.querySelectorAll("#v3DrStrip .v3-clip")].map((c) => c.dataset.i).join()) === "1", "ค้นหา 'two' → ช็อต 2");
    await page.fill("#v3DrQ", "");
    // ✂ / 🔗 ระหว่างคลิป + เพิ่มช็อต
    await page.click('#v3DrStrip .v3-tr[data-i="1"]');
    ok(await page.evaluate(() => S.shots[1].chain === false && document.querySelectorAll("#v3DrStrip .v3-scene").length === 3), "คลิก 🔗 → ตัดเป็นฉากใหม่ (3 ฉาก)");
    await page.click('#v3DrStrip .v3-tr[data-join="1"]');
    ok(await page.evaluate(() => S.shots[1].chain === true && document.querySelectorAll("#v3DrStrip .v3-scene").length === 2), "คลิก ✂ → ต่อเฟรมกลับ (2 ฉาก)");
    await page.click("#v3DrScene");
    ok(await page.evaluate(() => S.shots.length === 4 && S.shots[3].chain === false && document.getElementById("v3DrTitle").textContent.includes("4")), "+ ฉาก → ช็อตใหม่ฉากใหม่ และเลือกให้เลย");
    // Export MP4 (fps 30) = Take ที่เลือกของช็อตในตอน
    await page.selectOption("#v3DrFps", "30");
    const before = await page.evaluate(() => document.getElementById("stageVideo").dataset.src || "");
    await page.click("#v3DrExport");
    await page.waitForFunction((b) => (document.getElementById("stageVideo").dataset.src || "") !== b && document.getElementById("stageVideo").dataset.src.includes("story"), before, { timeout: 60000 });
    ok(true, "🎬 Export MP4 → outputs/story/ (fps 30)");
    // P6 Finalize → Projects/<YYYYMMDD_v3drama>/06_Final/
    await page.waitForFunction(() => (localStorage["rmbLastExport:v3drama"] || "").startsWith("story/"));
    await page.click("#v3DrFinal");
    const fo = await page.evaluate(() => ({ shown: !document.getElementById("v3DrFin").hidden, full: document.getElementById("v3DrFinFull").checked,
      takes: document.getElementById("v3DrFinTakesL").textContent, proj: document.getElementById("v3DrFinProj").value,
      create: document.getElementById("v3DrFinProj").selectedOptions[0].dataset.create,
      opts: [...document.getElementById("v3DrFinProj").options].map((o) => o.value) }));
    ok(fo.shown && fo.full && /\(1\)/.test(fo.takes) && /^\d{8}_v3drama$/.test(fo.proj) && fo.create === "1" && fo.opts.includes("20261215_RainyBangkok"),
      `Finalize: ไฟล์รวมล่าสุด + Take ที่อนุมัติ (1) · โปรเจกต์ ${fo.proj} (Manual) หรือ AutoFlow`);
    await page.click("#v3DrFinGo");
    await page.waitForFunction(() => /06_Final/.test(document.getElementById("v3DrFinOut").textContent), null, { timeout: 15000 });
    const fr = await page.evaluate(async (pid) => {
      const d = await (await fetch("api/paths?project=" + pid)).json();
      return { out: document.getElementById("v3DrFinOut").textContent, final: d.project.roles.final.exists };
    }, fo.proj);
    const fnames = fr.out.split("\n").slice(1);
    ok(fr.final && fnames.length === 2 && fnames.some((n) => /_story_480p_full_[0-9a-f]{6}\.mp4$/.test(n)) && fnames.some((n) => /_480p_A_[0-9a-f]{6}\.mp4$/.test(n)),
      "🏁 คัดลอกไป 06_Final/ ชื่อแบบมีโครงสร้าง: " + fnames.join(", "));
    await page.click("#v3DrFinGo");
    await page.waitForFunction(() => /ข้าม|skipped/.test(document.getElementById("v3DrFinOut").textContent), null, { timeout: 15000 });
    ok(true, "Finalize ซ้ำ → ข้ามไฟล์ที่คัดลอกแล้ว");
    await shot("v3p6_finalize_1366.png");
    await page.click("#v3DrFinX");
    // แบบเดิมยังเปิดได้
    await page.click("#v3DrLegacy");
    ok(await page.evaluate(() => getComputedStyle(document.getElementById("spTl")).display !== "none" && getComputedStyle(document.querySelector(".v3-dr-cols")).display === "none"),
      "ปุ่ม แบบเดิม → Timeline / Mini-Timeline เดิม");
    await page.click("#v3DrBack");
    ok(await page.evaluate(() => getComputedStyle(document.getElementById("spTl")).display === "none" && getComputedStyle(document.querySelector(".v3-dr-cols")).display === "grid"),
      "← กลับไป Timeline Editor");
    // มือถือ
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(200);
    ok(await page.evaluate(() => document.documentElement.scrollWidth <= 391 && document.getElementById("v3DrPrompt").getBoundingClientRect().width <= 390),
      "390 px: Timeline Editor ไม่ล้นจอ");
    await shot("v3p4_drama_390.png");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.evaluate(() => { S.shots = [{ prompt: "", seconds: 5, chain: false }]; RMB.renderShots(); RMB.save(); });

    // ---------------- P5 คลัง Asset ----------------
    await goto("#/create/assets");
    await page.waitForSelector("#v3AsGrid .v3-as-card");
    const as1 = await page.evaluate(() => ({
      on: document.documentElement.classList.contains("v3-assets-on") && getComputedStyle(document.getElementById("v3Assets")).display === "grid",
      legacy: getComputedStyle(document.getElementById("stChars")).display, side: getComputedStyle(document.getElementById("storySide")).display,
      tabs: getComputedStyle(document.getElementById("storySeg")).display,
      tag: document.querySelector('#v3AsGrid .v3-as-card[data-file="from_image/hero.png"] .v3-as-cb b')?.textContent,
      mention: "@" + RMB.mention.mentionOf("from_image/hero.png") }));
    ok(as1.on && as1.legacy === "none" && as1.side === "none" && as1.tabs === "none", "#/create/assets → คลัง Asset v3 (ซ่อนหน้าตัวละครเดิม / แท็บ Drama)");
    ok(as1.tag === as1.mention && as1.tag === "@hero", "การ์ดแสดง @tag เดียวกับเมนู @: " + as1.tag);
    const png = await (await page.request.get(BASE + "/api/refmods/from_image/hero.png")).body();
    await page.setInputFiles("#v3AsFile", { name: "city night.png", mimeType: "image/png", buffer: png });
    await page.waitForSelector('#v3AsGrid .v3-as-card[data-file="city_night.png"]', { timeout: 15000 });
    ok(true, "⬆ อัปโหลด → การ์ดใหม่ city_night.png (ชื่อไฟล์ถูกทำความสะอาด)");
    await page.click('#v3AsGrid .v3-as-card[data-file="from_image/hero.png"]');
    ok(await page.evaluate(() => document.getElementById("v3AsTag").textContent === "@hero" && document.getElementById("v3AsPath").textContent === "refmods/from_image/hero.png"
      && !document.getElementById("v3AsInsert").disabled), "เลือกการ์ด → แผงขวา: @hero + ที่อยู่ไฟล์ + ปุ่มแทรก");
    await page.selectOption("#v3AsTarget", "shot:0");
    await page.click("#v3AsInsert");
    ok(await page.evaluate(() => S.shots[0].prompt === "@hero" && S.pictures.some((p) => p.file === "from_image/hero.png" && p.name === "hero")),
      "แทรก → ช็อต 1 ได้ @hero + ภาพเข้าช่อง <Picture N> (เหมือนเมนู @)");
    await page.click("#v3AsInsert");
    ok(await page.evaluate(() => S.shots[0].prompt === "@hero"), "แทรกซ้ำไม่เพิ่ม @hero ซ้ำ");
    await page.selectOption("#v3AsMKind", "character");
    await page.fill("#v3AsMTags", "lead, #rain");
    await page.check("#v3AsMFav");
    await page.click("#v3AsSave");
    await page.waitForFunction(() => !!document.querySelector('#v3AsGrid .v3-as-card[data-file="from_image/hero.png"] .v3-as-k'));
    const meta = await page.evaluate(async () => (await (await fetch("api/assets")).json()).items.find((x) => x.file === "from_image/hero.png").meta);
    ok(JSON.stringify(meta) === '{"kind":"character","tags":["lead","rain"],"fav":true}', "บันทึกประเภท / แท็ก / ดาว → refmods/from_image/hero.png.meta.json");
    ok(await page.evaluate(() => document.querySelector("#v3AsGrid .v3-as-card").dataset.file === "from_image/hero.png"), "การ์ดติดดาวขึ้นก่อน");
    await page.selectOption("#v3AsKind", "character");
    ok(await page.evaluate(() => document.querySelectorAll("#v3AsGrid .v3-as-card").length === 1), "กรองประเภท ตัวละคร → 1 การ์ด");
    await page.selectOption("#v3AsKind", "all");
    await page.fill("#v3AsQ", "#rain");
    ok(await page.evaluate(() => document.querySelectorAll("#v3AsGrid .v3-as-card").length === 1), "ค้น #rain → 1 การ์ด");
    await page.fill("#v3AsQ", "");
    await shot("v3p5_assets_1440.png");
    await page.click('#v3AsGrid .v3-as-card[data-file="city_night.png"]');
    await page.click("#v3AsDel");
    ok(await page.evaluate(() => document.getElementById("v3AsDel").classList.contains("armed")), "ลบ: กดครั้งแรก = ยืนยันก่อน");
    await page.click("#v3AsDel");
    await page.waitForFunction(() => !document.querySelector('#v3AsGrid .v3-as-card[data-file="city_night.png"]') && /\(1\)/.test(document.getElementById("v3AsTrash").textContent));
    ok(true, "ย้าย city_night.png ไปถังขยะ · ปุ่ม ถังขยะ (1)");
    await page.click("#v3AsTrash");
    await page.waitForSelector("#v3AsTrashList button[data-name]");
    await page.click("#v3AsTrashList button[data-name]");
    await page.waitForSelector('#v3AsGrid .v3-as-card[data-file="city_night.png"]');
    ok(await page.evaluate(() => RMB.state.media.images.includes("city_night.png")), "♻ กู้คืนจากถังขยะ → กลับมาในรายการ + เมนู @");
    await page.click("#v3AsTrashClose");
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.waitForTimeout(150);
    ok(await page.evaluate(() => { const r = document.getElementById("v3Assets").getBoundingClientRect(); return r.bottom <= innerHeight && r.right <= innerWidth; }),
      "1366×768: คลัง Asset พอดีจอ");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(200);
    ok(await page.evaluate(() => document.documentElement.scrollWidth <= 391), "390 px: คลัง Asset ไม่ล้นจอ");
    await shot("v3p5_assets_390.png");
    await page.setViewportSize({ width: 1440, height: 900 });
    await goto("#/production/drama/chars");
    ok(await page.evaluate(() => !document.documentElement.classList.contains("v3-assets-on") && getComputedStyle(document.getElementById("v3Assets")).display === "none"
      && getComputedStyle(document.getElementById("stChars")).display !== "none"), "Drama → ตัวละคร ยังเป็นหน้าเดิม (คลัง Asset เฉพาะ #/create/assets)");

    // ---------------- P6.5 Clone Mode (Auto-Slice V2V) ----------------
    await goto("#/create/clone");
    await page.waitForFunction(() => document.querySelectorAll("#v3ClSrc option").length > 1);
    const cl0 = await page.evaluate(() => ({
      on: document.documentElement.classList.contains("v3-clone-on") && getComputedStyle(document.getElementById("v3Clone")).display === "flex",
      assets: getComputedStyle(document.getElementById("v3Assets")).display, nav: !!document.querySelector('#v3Nav [data-path="create/clone"], #v3Nav [href="#/create/clone"]'),
      face: [...document.querySelectorAll("#v3ClFace option")].map((o) => o.textContent) }));
    ok(cl0.on && cl0.assets === "none", "#/create/clone → หน้า Clone Mode (ซ่อนคลัง Asset / หน้าเดิม)");
    ok(cl0.face.includes("@hero"), "Clone: ภาพหน้าเลือกจาก @tag เดียวกับคลัง Asset");
    await page.selectOption("#v3ClSrc", "dance.mp4");
    await page.selectOption("#v3ClFace", "from_image/hero.png");
    await page.click("#v3ClSlice");
    await page.waitForFunction(() => document.querySelectorAll("#v3ClGrid .v3-cl-card").length === 2, null, { timeout: 20000 });
    const cl1 = await page.evaluate(() => ({
      open: document.getElementById("v3ClGlobal").open, labels: [...document.querySelectorAll(".v3-cl-card small.mono")].map((x) => x.textContent),
      chain: [...document.querySelectorAll(".v3-cl-card")].map((c) => c.querySelector(".v3-cl-chain")?.classList.contains("on") ?? null),
      newHidden: document.getElementById("v3ClNew").hidden, join: document.getElementById("v3ClJoin").disabled }));
    ok(cl1.labels[0].startsWith("0:00–0:06 · 6.0s") && cl1.labels[1].startsWith("0:06–0:07 · 1.0s") && cl1.newHidden,
      "✂️ ตัด 7 วิ → 2 การ์ด (6 วิ + ชิ้นท้าย 1 วิ) ทันที: " + cl1.labels.join(" | "));
    ok(cl1.open === false, "Global Style & Override พับไว้ตั้งต้น (โคลนหน้าอย่างเดียวยังสะอาด)");
    ok(cl1.chain[0] === null && cl1.chain[1] === true && cl1.join, "⛓ Chain Last Frame เปิดตั้งต้นที่ชิ้น 2 · Export ยังกดไม่ได้");
    await page.click("#v3ClGlobal summary");
    await page.fill("#v3ClGPrompt", "rice field, warm film tone");
    await page.selectOption("#v3ClGProp", "from_image/hero.png");
    await page.click("#v3ClGSave");
    await page.waitForFunction(() => RMB.v3.clone && document.getElementById("v3ClGSum").textContent.includes("2"));
    ok(await page.evaluate(() => document.querySelector('.v3-cl-card[data-i="0"] .v3-cl-info').title.includes("<Picture 2> is the key prop")
      && document.querySelector('.v3-cl-card[data-i="1"] .v3-cl-info').title.endsWith("warm film tone")),
      "Global Prompt + Prop <Picture 2> ไหลเข้าพรอมต์ทุกชิ้น");
    await page.fill('.v3-cl-card[data-i="1"] textarea', "close-up spin");
    await page.click('.v3-cl-card[data-i="1"] .v3-cl-chain');
    await page.waitForFunction(() => !document.querySelector('.v3-cl-card[data-i="1"] .v3-cl-chain').classList.contains("on"));
    ok(await page.evaluate(() => document.querySelector('.v3-cl-card[data-i="1"] .v3-cl-info').title.includes("close-up spin")),
      "การ์ดชิ้น 2: แก้พรอมต์เฉพาะชิ้น + ปิด Chain (ตัดคัต)");
    await page.click("#v3ClRender");
    await page.waitForFunction(() => [...document.querySelectorAll(".v3-cl-card")].every((c) => c.dataset.state === "review"), null, { timeout: 30000 });
    ok(await page.evaluate(() => [...document.querySelectorAll(".v3-cl-card small.mono")].every((x) => x.textContent.includes("480p · A"))),
      "เรนเดอร์ชิ้นที่ยังไม่มี → ทุกการ์ด 480p · A รอตรวจ");
    await page.click('.v3-cl-card[data-i="0"] [data-act="reroll"]');
    await page.waitForFunction(() => document.querySelectorAll('.v3-cl-card[data-i="0"] .v3-cl-tk').length === 2, null, { timeout: 30000 });
    ok(await page.evaluate(() => document.querySelectorAll('.v3-cl-card[data-i="1"] .v3-cl-tk').length === 1
      && document.querySelector('.v3-cl-card[data-i="0"] .v3-cl-tk.on').textContent === "B"), "↻ Re-roll ชิ้น 1 → Take B · ชิ้น 2 ไม่เปลี่ยน");
    await page.check('.v3-cl-card[data-i="1"] [data-act="pick"]');
    ok(await page.evaluate(() => !document.getElementById("v3ClUpGo").disabled && document.getElementById("v3ClUpGo").textContent.includes("(1)")),
      "☐ เลือกชิ้นไป Upscale → ปุ่ม Upscale ที่เลือก (1)");
    await page.click("#v3ClJoin");
    await page.waitForSelector("#v3ClOut a", { timeout: 20000 });
    ok(await page.evaluate(() => document.querySelector("#v3ClOut a").getAttribute("href").startsWith("api/outputs/clone/")), "🎬 Export Joined MP4 → ลิงก์ outputs/clone/");
    await page.click("#v3ClZip");
    await page.waitForFunction(() => document.querySelector("#v3ClOut a")?.textContent.includes(".zip"), null, { timeout: 20000 });
    ok(true, "📦 Download Chunks → ZIP");
    // ---- v2.31 เครื่องเล่นคู่ SOURCE | OUTPUT + แถบช็อต
    const clpl = await page.evaluate(() => {
      const panes = [...document.querySelectorAll("#v3ClStage .v3-cl-pane")].map((x) => x.getBoundingClientRect());
      return { shown: !document.getElementById("v3ClPlayer").hidden, strip: [...document.querySelectorAll("#v3ClStrip .v3-cl-shot")].map((b) => b.textContent + ":" + b.dataset.ss),
        view: document.getElementById("v3ClStage").dataset.view, side: panes.length === 2 && panes[1].left >= panes[0].right - 1 && Math.abs(panes[0].top - panes[1].top) < 2,
        cap: [...document.querySelectorAll("#v3ClStage figcaption")].map((x) => x.textContent).join("|"), muted: document.getElementById("v3ClSrcV").muted,
        src: document.getElementById("v3ClSrcV").getAttribute("src"), out: document.getElementById("v3ClOutV").getAttribute("src") };
    });
    ok(clpl.shown && clpl.strip.join(" ") === "Shot 01 (0–6s):rendered Shot 02 (6–7s):rendered", "Clone: แถบช็อต Shot 01 (0–6s) · Shot 02 (6–7s) สถานะ Rendered");
    ok(clpl.view === "sbs" && clpl.side && clpl.cap === "SOURCE|OUTPUT", "Clone: ค่าตั้งต้น Side-by-Side (SOURCE ซ้าย | OUTPUT ขวา)");
    ok(clpl.muted && /_clone\/.+\/chunk_01/.test(clpl.src) && clpl.out?.startsWith("api/outputs/"), "Clone: เสียงต้นฉบับปิดตั้งต้น · คู่ไฟล์ช็อต 1 " + JSON.stringify([clpl.muted, clpl.src, clpl.out]));
    await page.click("#v3ClMute");
    ok(await page.evaluate(() => !document.getElementById("v3ClSrcV").muted && document.getElementById("v3ClOutV").muted
      && document.getElementById("v3ClMute").getAttribute("aria-pressed") === "true"), "🔊 เปิดเสียงต้นฉบับ (ปิดเสียง OUTPUT กันซ้อน)");
    await page.click("#v3ClMute");
    await page.click('#v3ClView [data-v="slider"]');
    ok(await page.evaluate(() => { const o = document.querySelector('#v3ClStage .v3-cl-pane[data-p="out"]'), sp = document.querySelector('#v3ClStage .v3-cl-pane[data-p="src"]');
      return document.getElementById("v3ClStage").dataset.view === "slider" && getComputedStyle(o).clipPath.startsWith("inset") && Math.abs(o.getBoundingClientRect().left - sp.getBoundingClientRect().left) < 2; }),
      "Clone: Slider = ซ้อนภาพ + เส้นแบ่ง");
    await page.click('#v3ClView [data-v="out"]');
    ok(await page.evaluate(() => getComputedStyle(document.querySelector('#v3ClStage .v3-cl-pane[data-p="src"]')).display === "none" && localStorage.rmbClView === "out"),
      "Clone: Output Only (จำค่า)");
    await page.click('#v3ClView [data-v="sbs"]');
    await page.click('#v3ClStrip [data-i="1"]');
    ok(await page.evaluate(() => RMB.v3.clone.state().cur === 1 && /chunk_02/.test(document.getElementById("v3ClSrcV").getAttribute("src"))
      && document.getElementById("v3ClCur").textContent === "Shot 02 (6–7s)"), "คลิก Shot 02 → โหลดคู่ไฟล์ของช็อตนั้น");
    await page.click("#v3ClApprove1");
    await page.waitForFunction(() => document.querySelector('#v3ClStrip [data-i="1"]').dataset.ss === "approved", null, { timeout: 10000 });
    ok(await page.evaluate(() => document.getElementById("v3ClCurSt").dataset.ss === "approved" && document.getElementById("v3ClUpApproved").textContent.includes("(1)")
      && !document.getElementById("v3ClUpApproved").disabled), "Approve ✓ → สถานะ Approved · ปุ่ม Upscale Approved Shots (1)");
    const pairs = await page.evaluate(async () => (await fetch("api/clone/pairs", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: RMB.v3.clone.state().plan, chunks: "all" }) })).json());
    ok(pairs.ok && pairs.files.join() === "source_shot_01.mp4,output_shot_01.mp4,source_shot_02.mp4,output_shot_02.mp4"
      && /Projects\/clone_dance_\w+\/04_Chunks$/.test(pairs.dir) && pairs.copied === 2, "☁ บันทึกคู่ช็อต → Projects/<โปรเจกต์>/04_Chunks/source_shot_NN + output_shot_NN (คู่ที่ Approve ไปแล้วไม่คัดลอกซ้ำ): " + pairs.dir);
    const tk0 = await page.evaluate(() => document.querySelectorAll('.v3-cl-card[data-i="1"] .v3-cl-tk').length);
    await page.click("#v3ClReroll1");
    await page.waitForFunction((n) => document.querySelectorAll('.v3-cl-card[data-i="1"] .v3-cl-tk').length === n + 1, tk0, { timeout: 30000 });
    ok(true, "🎲 Re-roll Seed ของช็อตที่เปิดอยู่ → Take ใหม่");
    await shot("v3p65_clone_1440.png");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(200);
    ok(await page.evaluate(() => document.documentElement.scrollWidth <= 391), "390 px: Clone Mode ไม่ล้นจอ");
    await shot("v3p65_clone_390.png");
    await page.setViewportSize({ width: 1440, height: 900 });

    // ---------------- P6.6 MV / Concert ----------------
    await goto("#/production/mv");
    await page.waitForFunction(() => document.querySelectorAll("#v3MvSong option").length > 1 && RMB.v3.clone.state().kind === "mv");
    const mv0 = await page.evaluate(() => ({ title: document.querySelector(".v3-cl-title").textContent, song: !document.getElementById("v3MvSong").closest("label").hidden,
      src: document.getElementById("v3ClSrc").closest("label").hidden, plans: [...document.querySelectorAll("#v3ClPlan option")].map((o) => o.textContent) }));
    ok(mv0.title === "MV / Concert" && mv0.song && mv0.src && !mv0.plans.some((x) => x.includes("clone_")), "#/production/mv → หน้า MV / Concert (ฟอร์มเพลง + ตัวละคร · ไม่ปนแผน Clone)");
    await page.selectOption("#v3MvSong", "song.wav");
    await page.selectOption("#v3MvC1", "from_image/hero.png");
    await page.fill("#v3MvTheme", "night concert, neon");
    await page.click("#v3ClSlice");
    await page.waitForFunction(() => document.querySelectorAll("#v3ClGrid .v3-cl-card").length === 2, null, { timeout: 20000 });
    const mv1 = await page.evaluate(() => ({ shots: [...document.querySelectorAll(".v3-mv-shot")].map((b) => b.dataset.shot),
      aud: document.querySelectorAll(".v3-mv-aud audio").length, chain: [...document.querySelectorAll(".v3-cl-chain")].map((b) => b.classList.contains("on")),
      info: document.querySelector('.v3-cl-card[data-i="1"] .v3-cl-info').title }));
    ok(mv1.shots.join() === "broll,vocal" && mv1.aud === 2, "✂️ ตัดเพลง 11 วิ → 2 ชิ้น · เดา 🎬 broll (เงียบ) / 🎤 vocal (ดัง) · ฟังชิ้นเสียงได้ในการ์ด");
    ok(mv1.chain.every((x) => !x) && mv1.info.includes("<Audio 1>") && mv1.info.endsWith("night concert, neon"), "MV: Chain ปิดตั้งต้น · vocal ลิปซิงก์ <Audio 1> + ธีม");
    await page.click('.v3-cl-card[data-i="0"] .v3-mv-shot');
    await page.waitForFunction(() => document.querySelector('.v3-cl-card[data-i="0"] .v3-mv-shot').dataset.shot === "vocal");
    ok(true, "คลิกป้าย 🎬 broll → 🎤 vocal");
    await shot("v3p66_mv_slice_1440.png");
    await page.click("#v3ClRender");
    await page.waitForFunction(() => [...document.querySelectorAll(".v3-cl-card")].every((c) => c.dataset.state === "review"), null, { timeout: 30000 });
    ok(await page.evaluate(() => document.querySelectorAll(".v3-cl-card video").length === 2), "MV: เรนเดอร์ครบ → การ์ดแสดงวิดีโอ Take A");
    await page.click("#v3ClJoin");
    await page.waitForSelector("#v3ClOut a", { timeout: 20000 });
    ok(true, "MV: 🎬 Export MP4 (เสียง master)");
    await shot("v3p66_mv_1440.png");
    await goto("#/create/clone");
    await page.waitForFunction(() => RMB.v3.clone.state().kind === "clone" && document.querySelectorAll("#v3ClGrid .v3-cl-card").length === 2);
    ok(await page.evaluate(() => document.querySelector(".v3-cl-title").textContent === "Clone Mode" && !document.querySelector(".v3-mv-shot")), "กลับ Clone Mode → แผน Clone เดิม (ไม่มีป้าย vocal / broll)");

    // ---------------- P6.7 Before / After Pro ----------------
    const cplan = await page.evaluate(async () => RMB.api("api/clone/plan?id=" + RMB.v3.clone.state().plan));
    const fa = cplan.chunks[0].takes[0].file, fb = cplan.chunks[0].takes[1].file;
    await goto(`#/enhance/compare?a=${encodeURIComponent(fa)}&b=${encodeURIComponent(fb)}`);
    await page.waitForFunction(() => document.querySelectorAll("#v3CpBadgeA span").length >= 5 && document.querySelectorAll("#v3CpBadgeB span").length >= 5, null, { timeout: 15000 });
    const cp0 = await page.evaluate(() => ({
      on: document.documentElement.classList.contains("v3-compare-on") && getComputedStyle(document.getElementById("v3Compare")).display === "flex",
      legacy: getComputedStyle(document.getElementById("toolsUp")).display, mode: document.getElementById("v3CpStage").dataset.mode,
      a: document.getElementById("v3CpA").value, badge: document.getElementById("v3CpBadgeA").textContent,
      use: [...document.querySelectorAll("[data-use]")].map((b) => !b.disabled) }));
    ok(cp0.on && cp0.legacy === "none" && cp0.a === fa, "#/enhance/compare?a=&b= → Before / After Pro (ซ่อนหน้า Upscale เดิม)");
    ok(cp0.mode === "sbs" && /steps 4.*res_multistep.*MiniMax H3 Ref2VA.*seed/.test(cp0.badge), "ป้ายสูตรบน Clip A: " + cp0.badge);
    ok(cp0.use.every(Boolean), "ปุ่มใช้สูตร A / B (seed เดิม / ใหม่) กดได้");
    await page.click("#v3CpDiffBtn");
    ok(await page.evaluate(() => !document.getElementById("v3CpDiff").hidden && [...document.querySelectorAll("#v3CpDiff tr.diff th")].some((x) => /seed/i.test(x.textContent))),
      "⇵ ตารางเทียบค่า: แถว Seed ไฮไลต์ (A/B ต่าง seed)");
    await page.click('#v3CpMode [data-v="slider"]');
    await page.click('#v3CpZoom [data-v="2"]');
    await page.click('#v3CpSpeed [data-v="0.5"]');
    await page.click('#v3CpAudio [data-v="b"]');
    await page.waitForTimeout(300);   // ซูมมี transition 0.15 วิ
    const cp1 = await page.evaluate(() => ({ s: RMB.v3.compare.state(), rate: [document.getElementById("v3CpVA").playbackRate, document.getElementById("v3CpVB").playbackRate],
      muted: [document.getElementById("v3CpVA").muted, document.getElementById("v3CpVB").muted],
      clip: getComputedStyle(document.querySelector('.v3-cp-pane[data-k="a"]')).clipPath, z: getComputedStyle(document.getElementById("v3CpVA")).transform }));
    ok(cp1.s.mode === "slider" && cp1.clip.includes("inset") && cp1.z.startsWith("matrix(2"), "รูดเทียบ + ซูม 2x");
    ok(cp1.rate.join() === "0.5,0.5" && cp1.muted.join() === "true,false", "ความเร็ว 0.5x ทั้งคู่ · เสียงจาก Clip B");
    const box = await page.locator("#v3CpStage").boundingBox();
    await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.5);
    ok(await page.evaluate(() => Math.abs(RMB.v3.compare.state().pos - 30) < 3), "คลิกบนภาพ = ย้ายเส้นรูดเทียบ");
    await page.click("#v3CpNext"); await page.click("#v3CpNext");
    ok(await page.evaluate(() => Math.abs(RMB.v3.compare.state().t - 2 / 24) < 0.02 && Math.abs(document.getElementById("v3CpVB").currentTime - 2 / 24) < 0.02),
      "1f › 2 ครั้ง = 2 เฟรม ทั้ง A และ B");
    await page.click("#v3CpRestart");
    ok(await page.evaluate(() => RMB.v3.compare.state().t === 0), "⏮ เริ่มที่ 0:00");
    await page.click("#v3CpExport");
    await page.waitForSelector("#v3CpOut a", { timeout: 30000 });
    ok(await page.evaluate(() => /^api\/outputs\/compare\/compare_.*_slider\.mp4$/.test(document.querySelector("#v3CpOut a").getAttribute("href"))),
      "🎞 Export วิดีโอเทียบ (Slider + ฝังป้าย) → outputs/compare/");
    await shot("v3p67_compare_1440.png");
    await page.click('#v3CpMode [data-v="sbs"]');
    await page.click('#v3CpZoom [data-v="1"]');
    await shot("v3p67_compare_sbs_1440.png");
    const seedB = await page.evaluate(() => RMB.v3.compare.state().rb.seed);
    await page.click('[data-use="b"][data-seed="same"]');
    await page.waitForFunction(() => location.hash.startsWith("#/create/video"), null, { timeout: 10000 });
    ok(await page.evaluate((sd) => S.seed === sd && S.seedLock === true, seedB), "ใช้สูตร B (seed เดิม) → Video Studio โหลดค่า + seed " + seedB);
    await goto("#/enhance/compare");
    await page.click('[data-use="a"][data-seed="new"]');
    await page.waitForFunction(() => location.hash.startsWith("#/create/video"), null, { timeout: 10000 });
    ok(await page.evaluate(() => S.seedLock === false), "A (seed ใหม่) → ปลดล็อก seed");
    await goto("#/enhance/compare");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(200);
    ok(await page.evaluate(() => document.documentElement.scrollWidth <= 391), "390 px: Before / After ไม่ล้นจอ");
    await shot("v3p67_compare_390.png");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.evaluate(() => { S.shots = [{ prompt: "", seconds: 5, chain: false }]; RMB.renderShots(); RMB.save(); });
    await goto("#/system/telemetry");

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

    // ---------------- v2.30 Studio 2 คอลัมน์ + แถบบนแถวเดียว ----------------
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(BASE + "/?ui=v3#/create/video", { waitUntil: "domcontentloaded" });
    await ready();
    const w2 = await page.evaluate(() => {
      const L = document.getElementById("v3W2Left"), R = document.getElementById("v3W2Stage");
      const lr = L.getBoundingClientRect(), rr = R.getBoundingClientRect();
      return { w2: document.getElementById("workstation").classList.contains("w2") && document.documentElement.classList.contains("v3-ws2"),
        lw: Math.round(lr.width), side: rr.left >= lr.right - 1 && Math.round(rr.width) > Math.round(lr.width),
        pipe: getComputedStyle(document.getElementById("pipe")).display, old: [...document.querySelectorAll("#workstation > .col")].every((c) => getComputedStyle(c).display === "none"),
        left: ["#inModes", "#preset", "#refCard", "#prompt", "#translateBtn", "#v3Fmt", "#v3Adv", "#v3Gen"].every((s) => L.querySelector(s)),
        right: ["#stage", "#rStatus", "#v3Pipe", "#v3MetaTxt", "#v3Timing", "#v3Qa #downloadBtn", "#v3Qa #cmpStageBtn", "#v3Qa #lastFrameBtn", "#v3Qa #upOnlyBtn", "#v3Outs #v3Ws"].every((s) => R.querySelector(s)),
        adv: ["#steps", "#seed", "#addLora", "#favName", "#upscale"].every((s) => document.querySelector("#v3Adv " + s)),
        renderHidden: getComputedStyle(document.getElementById("renderBtn")).display === "none",
        steps: [...document.querySelectorAll("#v3Pipe li span")].map((x) => x.textContent).join(" → "),
        timing: document.querySelectorAll("#v3Timing > div").length,
        modes: [...document.querySelectorAll("#inModes button")].filter((b) => getComputedStyle(b).display !== "none").map((b) => b.dataset.short).join("/") };
    });
    ok(w2.w2 && w2.lw >= 340 && w2.lw <= 370 && w2.side && w2.old, `W2: 2 คอลัมน์ · แผงซ้ายกว้าง ${w2.lw}px · เวทีขวากว้างกว่า · คอลัมน์เดิมว่างและซ่อน`);
    ok(w2.pipe === "none", "W2: แถบบนแถวเดียว (แถวโปรเจกต์ / ขั้น 1–5 ซ่อนบนหน้า Video)");
    ok(w2.left && w2.adv, "W2: ซ้าย = โหมด · โมเดล · ไฟล์อ้างอิง · Prompt + ✨ ไทย → Prompt · แถวสัดส่วน/ความละเอียด/ความยาว · ขั้นสูง (Steps/Seed/LoRA/Preset/Upscale) · ปุ่มเรนเดอร์");
    ok(w2.right && w2.renderHidden, "W2: ขวา = พรีวิว · สถานะ · ขั้น · เวลา · ปุ่มลัด · ผลงานล่าสุด (ปุ่ม 🚀 เดิมย้ายไปแผงซ้าย)");
    ok(w2.steps === "Load → Encode → Sample → Decode → Save" && w2.timing === 4, "W2: แถบขั้น Load → Save + เวลา 4 ช่อง");
    ok(w2.modes === "T2V/Ref→Video/Story/Clone/FL2V", "W2: โหมดแบบ segmented (" + w2.modes + ")");
    // สัดส่วน / ความยาว: select ตัวแทนปุ่มเดิม
    await page.selectOption("#v3Ar", "9:16");
    ok(await page.evaluate(() => document.querySelector('#aspect button[data-ar="9:16"]').classList.contains("on") && RMB.state && document.getElementById("v3Ar").value === "9:16"),
      "W2: เลือกสัดส่วน 9:16 → ปุ่มเดิมเปลี่ยนตาม");
    await page.selectOption("#v3Ar", "16:9");
    await page.selectOption("#v3Dur", "6");
    ok(await page.evaluate(() => document.querySelector('#durStd button[data-s="6"]').classList.contains("on") && /6 s/.test(document.getElementById("v3DurInfo").textContent)),
      "W2: เลือกความยาว 6 วิ → ชิปเดิม + ข้อความเฟรม");
    await page.click('#durStd button[data-s="5"]', { force: true }).catch(() => page.evaluate(() => document.querySelector('#durStd button[data-s="5"]').click()));
    ok(await page.evaluate(() => document.getElementById("v3Dur").value === "5"), "W2: เปลี่ยนจากที่อื่น → select ตามทัน");
    // แถบบน: VRAM + จุด Live → ไฟสถานะ 5 ดวง
    ok(await page.evaluate(() => /^VRAM /.test(document.getElementById("v3Vram").textContent) && ["good", "busy", "warn", "crit", "off"].includes(document.getElementById("v3Live").dataset.s)
      && document.getElementById("v3Dots").hidden), "แถบบน: VRAM + จุด Live (ไฟ 5 ดวงพับเก็บ)");
    await page.click("#v3Live");
    ok(await page.evaluate(() => !document.getElementById("v3Dots").hidden && document.getElementById("v3Live").getAttribute("aria-expanded") === "true"
      && document.querySelectorAll("#v3Dots .v3-tdot").length === 5), "คลิก Live → popover ไฟสถานะ 5 ดวง");
    await page.keyboard.press("Escape");
    ok(await page.evaluate(() => document.getElementById("v3Dots").hidden), "Esc ปิด popover");
    // ปุ่มเรนเดอร์ซ้ายล่าง = #renderBtn เดิม → เวลาแยกขั้นจาก backend
    page.on("dialog", (d) => d.accept());
    await page.fill("#prompt", "w2 layout timing test, slow dolly-in");
    ok(await page.evaluate(() => document.getElementById("v3Gen").textContent.trim() === document.getElementById("renderBtn").textContent.trim()), "W2: ปุ่มเรนเดอร์ซ้ายล่างข้อความตรงกับปุ่มเดิม");
    const prevJob = await page.evaluate(() => RMB.job?.id || null);
    await page.click("#v3Gen");
    await page.waitForFunction((pj) => RMB.job && RMB.job.id !== pj && RMB.job.status === "done", prevJob, { timeout: 60000 });
    await page.waitForTimeout(600);
    const w2r = await page.evaluate(() => ({ timing: RMB.job.timing, done: RMB.job.stage_done, total: document.querySelector('#v3Timing [data-k="total"] b').textContent,
      pipe: [...document.querySelectorAll("#v3Pipe li")].map((x) => x.dataset.st), meta: document.getElementById("v3MetaTxt").textContent,
      dbg: [RMB.job.id, RMB.job.status, RMB.job.stage, document.documentElement.className, RMB.v3.ws2.job?.id, RMB.v3.ws2.job?.status] }));
    ok(w2r.timing && typeof w2r.timing.sample === "number" && w2r.done.includes("load"), "W2: งานจริงได้ timing + stage_done จาก backend: " + JSON.stringify(w2r.timing));
    ok(/^\d+:\d\d$/.test(w2r.total) && w2r.pipe.slice(0, 3).every((s) => s === "done") && /seed \d+/.test(w2r.meta), `W2: เวลารวม ${w2r.total} · ขั้นติ๊ก ${w2r.pipe.join(",")} · ${w2r.meta} · ${w2r.dbg.join(" ")}`);
    await shot("v3w2_video_1440.png");
    // ---- v2.32 ลบ 2 ทางเลือก + Undo 5 วิ
    const delRel = await page.evaluate(() => [RMB.currentOutput.subfolder, RMB.currentOutput.filename].filter(Boolean).join("/"));
    ok(await page.evaluate(() => !document.getElementById("v3DelBtn").disabled), "ปุ่ม 🗑 ลบ ในแถวปุ่มลัด (มีไฟล์บนจอ)");
    await page.click("#v3DelBtn");
    ok(await page.evaluate(() => !document.getElementById("v3Del").hidden && document.activeElement.id === "v3DelSoft"
      && document.querySelector("#v3DelSoft b").textContent === "ซ่อนจากโปรแกรม (เก็บไฟล์ใน Drive)" && document.querySelector("#v3DelHard b").textContent === "ลบถาวร (ทั้งโปรแกรมและ Drive)"
      && getComputedStyle(document.getElementById("v3DelHard")).backgroundColor === "rgb(220, 38, 38)" && document.getElementById("v3DelCancel").textContent === "ยกเลิก"),
      "คลิก 🗑 ครั้งเดียว → กล่อง 3 ปุ่ม (ซ่อน · ลบถาวรสีแดง · ยกเลิก) โฟกัสที่ปุ่มซ่อน");
    await page.keyboard.press("Escape");
    ok(await page.evaluate(() => document.getElementById("v3Del").hidden && document.getElementById("delModal").hidden), "Esc = ยกเลิก (กล่องเดิมของ Classic ไม่เปิด)");
    await page.click("#v3DelBtn");
    await page.click("#v3DelSoft");
    ok(await page.evaluate(() => document.getElementById("stageVideo").hidden && !document.getElementById("stageEmpty").hidden), "ซ่อน → จอพรีวิวว่างทันที (ก่อนเซิร์ฟเวอร์ตอบ)");
    await page.waitForFunction(() => !document.getElementById("v3UndoToast").hidden, null, { timeout: 5000 });
    ok(await page.evaluate(() => document.getElementById("v3Del").hidden && !document.getElementById("v3UndoToast").hidden
      && !document.getElementById("v3UndoBtn").hidden && document.getElementById("v3UndoBtn").textContent.startsWith("Undo (5")
      && document.getElementById("stageVideo").hidden && !document.getElementById("stageEmpty").hidden), "แถบแจ้ง + ปุ่ม Undo 5 วิ");
    await page.waitForFunction(async (f) => (await (await fetch("api/history/hidden")).json()).files.includes(f), delRel, { timeout: 5000 });
    ok(true, "ไฟล์อยู่ในรายการซ่อน (ไฟล์ใน Drive ยังอยู่)");
    await page.click("#v3UndoBtn");
    await page.waitForFunction(async (f) => !(await (await fetch("api/history/hidden")).json()).files.includes(f), delRel, { timeout: 5000 });
    ok(await page.evaluate(() => document.getElementById("v3UndoTxt").textContent.includes("แสดงกลับมาแล้ว")), "Undo → แสดงกลับมา (ยกเลิกเฉพาะรายการนี้)");
    await page.evaluate((f) => RMB.askDelete({ kind: "output", file: f, name: f }), delRel);
    await page.click("#v3DelHard");
    await page.waitForFunction(() => /ลบถาวรแล้ว \d+ ไฟล์/.test(document.getElementById("v3UndoTxt").textContent) && document.getElementById("v3UndoBtn").hidden, null, { timeout: 10000 });
    ok(await page.evaluate(async (f) => (await fetch("api/outputs/" + f)).status === 404, delRel), "ลบถาวร → ไฟล์หายจาก outputs/ · ไม่มีปุ่ม Undo");
    ok(await page.evaluate(() => document.getElementById("v3DelBtn").disabled), "จอว่าง → ปุ่ม 🗑 กดไม่ได้");
    await goto("#/create/image");
    ok(await page.evaluate(() => document.documentElement.classList.contains("v3-ws2") && getComputedStyle(document.getElementById("v3DurCell")).display === "none"
      && [...document.querySelectorAll("#inModes button")].filter((b) => getComputedStyle(b).display !== "none").length === 1), "W2: หน้า Image = 2 คอลัมน์ · ไม่มีช่องความยาว · โหมดเดียว");
    await goto("#/enhance/upscale");
    ok(await page.evaluate(() => !document.documentElement.classList.contains("v3-ws2") && document.getElementById("v3Ws").parentElement === document.body
      && getComputedStyle(document.getElementById("pipe")).display !== "none"), "W2: ออกจากหน้า Video → แถบ workspace กลับที่เดิม + แถวโปรเจกต์กลับมา");
    await page.setViewportSize({ width: 390, height: 844 });
    await goto("#/create/video");
    ok(await page.evaluate(() => document.getElementById("v3W2Stage").getBoundingClientRect().top < document.getElementById("v3W2Left").getBoundingClientRect().top
      && document.documentElement.scrollWidth <= 391), "W2 390 px: พรีวิวอยู่บน ตัวควบคุมอยู่ล่าง ไม่มีแถบเลื่อนแนวนอน");
    await shot("v3w2_video_390.png");
    await page.setViewportSize({ width: 1440, height: 900 });

    // ---------------- v2.33 Drama / Storyboard Board ----------------
    await goto("#/production/drama");
    await page.waitForTimeout(200);
    ok(await page.evaluate(() => location.hash.startsWith("#/production/drama/board") && document.getElementById("storyView").dataset.sub === "board"
      && document.documentElement.classList.contains("v3-board-on")), "Board: #/production/drama เปิด Board เป็นค่าเริ่มต้น");
    ok(await page.evaluate(() => getComputedStyle(document.getElementById("v3Board")).display === "grid" && getComputedStyle(document.getElementById("storySide")).display === "none"
      && getComputedStyle(document.getElementById("shots")).display === "none" && Math.round(document.querySelector(".v3-bd-left").getBoundingClientRect().width) === 360
      && document.querySelector('#storySeg button[data-k="board"]').classList.contains("on")), "Board: 2 คอลัมน์ (ซ้าย 360 px) · ซ่อนแผงขวาและการ์ดเดิม");
    const bdOld = await page.evaluate(() => JSON.stringify({ shots: S.shots, style: S.style, pics: S.pictures, seconds: S.seconds, prompt: S.prompt }));
    await page.evaluate(() => {
      S.shots = ["<Picture 1> walks into a neon café, wide shot, slow dolly-in", "<Picture 1> orders coffee, medium shot", "Close-up of a coffee cup", "Aerial shot of the rainy street"]
        .map((prompt, i) => ({ prompt, seconds: 6, chain: i === 1 }));
      S.pictures = [{ file: "from_image/hero.png", name: "mali" }];
      RMB.renderShots(); RMB.save(); RMB.v3.board.paint(true);
    });
    ok(await page.evaluate(() => document.querySelectorAll("#v3BdGrid .v3-bd-card").length === 4 && /^4 ช็อต · 24 วิ$/.test(document.getElementById("v3BdSum").textContent)
      && document.querySelectorAll('#v3BdGrid [data-ss="pending"]').length === 4 && document.querySelector(".v3-bd-meta").textContent.includes("Wide shot")
      && document.querySelectorAll("#v3BdCast .v3-bd-actor").length === 1 && document.querySelector("#v3BdCast .v3-bd-actor span").textContent === "<Picture 1>"),
      "Board: การ์ด 4 ช็อต · สรุป 4 ช็อต · 24 วิ · Pending · โน้ตกล้อง · นักแสดง <Picture 1>");
    ok(await page.evaluate(() => [...document.querySelectorAll(".v3-bd-card")].every((c) => c.scrollHeight <= c.getBoundingClientRect().height + 1)), "Board: การ์ดไม่โดนตัด");
    await page.selectOption("#v3BdDur", "4");
    ok(await page.evaluate(() => S.shots.every((s) => s.seconds === 4) && document.getElementById("v3BdSum").textContent.includes("16")), "Board: ความยาวต่อช็อต 4 วิ ใช้กับทุกช็อต");
    await page.click('#v3BdChips button[data-k="noir"]');
    ok(await page.evaluate(() => S.style.startsWith("Film noir") && document.getElementById("style").value === S.style), "Board: สไตล์สำเร็จรูปเขียนลงสไตล์รวมเดิม");
    await page.click('#v3BdAr button[data-ar="9:16"]');
    ok(await page.evaluate(() => S.aspect === "9:16" && document.getElementById("v3BdGrid").dataset.ar === "916"), "Board: 9:16 → การ์ดแนวตั้ง");
    await page.click('#v3BdAr button[data-ar="16:9"]');
    await page.click("#v3BdGen");
    await page.waitForFunction(() => S.shots.every((s) => s.image) && !Object.keys(RMB.v3.board.state().jobs).length, null, { timeout: 30000 });
    await page.waitForTimeout(200);
    ok(await page.evaluate(() => document.querySelectorAll('#v3BdGrid [data-ss="image"]').length === 4 && document.querySelectorAll("#v3BdGrid .v3-bd-th img").length === 4),
      "Board: สร้างภาพ Storyboard ทั้งหมด → 4 ช็อต Image Ready");
    ok(await page.evaluate(() => document.getElementById("v3BdRender").disabled), "Board: ยังไม่ Approve → ปุ่ม Render Video กดไม่ได้");
    await page.click('.v3-bd-card[data-i="0"] [data-a="ok"]');
    ok(await page.evaluate(() => S.shots[0].okImg && document.querySelector('.v3-bd-card[data-i="0"]').dataset.ss === "approved" && !document.getElementById("v3BdRender").disabled),
      "Board: Approve ภาพช็อต 1 → Approved");
    await page.click('.v3-bd-card[data-i="1"] [data-a="edit"]');
    await page.fill('.v3-bd-card[data-i="1"] .v3-bd-edit', "<Picture 1> sips coffee, close-up");
    await page.click('.v3-bd-card[data-i="1"] [data-a="save"]');
    ok(await page.evaluate(() => S.shots[1].prompt === "<Picture 1> sips coffee, close-up" && document.querySelectorAll("#shots .shot .prompt")[1]?.value === S.shots[1].prompt
      && !document.querySelector(".v3-bd-edit")), "Board: Edit Prompt บันทึกลงช็อตเดิม");
    await page.click("#v3BdRender");
    await page.waitForFunction(() => S.shots[0].takes?.length && !S.shots[0]._busy, null, { timeout: 30000 });
    await page.waitForTimeout(200);
    ok(await page.evaluate(() => S.shots[0].first_frame === "outputs/" + S.shots[0].image.split("/").pop() && !S.shots[1].takes?.length
      && document.querySelector('.v3-bd-card[data-i="0"] .v3-bd-th video')), "Board: Render Video for Approved = เฉพาะช็อตที่ Approve · ใช้ภาพ Storyboard เป็นเฟรมแรก");
    await shot("v3bd_board_1440.png");
    await page.click('#v3BdView button[data-v="timeline"]');
    ok(await page.evaluate(() => document.getElementById("storyView").dataset.sub === "timeline" && !document.documentElement.classList.contains("v3-board-on")
      && location.hash.startsWith("#/production/drama/timeline")), "Board: Timeline → เปิด Timeline Editor");
    await page.click('#storySeg button[data-k="board"]');
    await page.click('.v3-bd-card[data-i="2"] [data-a="send"]');
    await page.waitForFunction(() => location.hash.startsWith("#/create/video"));
    await page.waitForTimeout(200);
    ok(await page.evaluate(() => document.getElementById("prompt").value === "Close-up of a coffee cup" && S.seconds === 4 && /^outputs\//.test(S.firstFrame || "")),
      "Board: Send to Video Studio → Prompt + ความยาว + ภาพเป็นเฟรมแรก");
    await page.evaluate((o) => { const x = JSON.parse(o); Object.assign(S, { shots: x.shots, style: x.style, pictures: x.pics, prompt: x.prompt, firstFrame: "" });
      document.getElementById("prompt").value = x.prompt || ""; RMB.renderShots(); RMB.save(); }, bdOld);

    // ---------------- v2.34 🎭 Face Swap ----------------
    await page.evaluate(() => localStorage.removeItem("rmbFaceSwap"));
    await goto("#/create/faceswap");
    await page.waitForFunction(() => RMB.v3.faceswap.state().status);
    ok(await page.evaluate(() => document.documentElement.classList.contains("v3-faceswap-on") && getComputedStyle(document.getElementById("v3FaceSwap")).display === "grid"
      && Math.round(document.querySelector(".v3-fs-left").getBoundingClientRect().width) === 360 && !!document.querySelector('#v3Nav [data-path="create/faceswap"], #v3Nav [href="#/create/faceswap"]')),
      "Face Swap: #/create/faceswap = 2 คอลัมน์ (ซ้าย 360 px) + เมนู Create");
    ok(await page.evaluate(() => /non-commercial/.test(document.getElementById("v3FsLic").textContent) && document.getElementById("v3FsGo").disabled
      && document.querySelectorAll("#v3FsRestore button").length === 3 && document.querySelector('#v3FsRestore [data-k="codeformer"]').classList.contains("on")),
      "Face Swap: แจ้งลิขสิทธิ์ inswapper non-commercial · ซ่อมหน้า 3 แบบ (ตั้งต้น CodeFormer) · ยังไม่เลือก = กดไม่ได้");
    ok(await page.evaluate(() => { const li = [...document.querySelectorAll("#v3FsStatus li")]; return li.length === 3 && li[0].dataset.k === "ok" && li[1].dataset.k === "drive"; }),
      "Face Swap: สถานะโหนด ✓ · inswapper มีบน Drive (ลิงก์ให้ตอนเรนเดอร์)");
    await page.click('#v3FsRestore [data-k="gfpgan"]');
    ok(await page.evaluate(() => document.getElementById("v3FsWRow").hidden && document.querySelectorAll("#v3FsStatus li")[2]?.dataset.k === "dl"),
      "Face Swap: GFPGAN → ซ่อนช่อง CodeFormer weight · GFPGAN ยังไม่มี = โหลดให้อัตโนมัติ");
    await page.click('#v3FsRestore [data-k="codeformer"]');
    await page.click('#v3FsFaces [data-f="from_image/hero.png"]');
    await page.selectOption("#v3FsVideo", "dance.mp4");
    ok(await page.evaluate(() => !document.getElementById("v3FsGo").disabled && document.getElementById("v3FsBefore").getAttribute("src").endsWith("dance.mp4")
      && JSON.parse(localStorage.rmbFaceSwap).face === "from_image/hero.png"), "Face Swap: เลือกภาพหน้า + วิดีโอ → BEFORE แสดงวิดีโอต้นแบบ · จำค่าไว้");
    await page.click("#v3FsGo");
    await page.waitForFunction(() => { const s = RMB.v3.faceswap.state(); return s.out && s.recent >= 1 && s.status?.models?.inswapper === "local"; }, null, { timeout: 30000 });
    ok(await page.evaluate(() => { const s = RMB.v3.faceswap.state(); return s.out.startsWith("faceswap/") && s.job.status === "done"
      && document.getElementById("v3FsAfter").getAttribute("src").includes("faceswap") && document.querySelectorAll("#v3FsRecent .v3-fs-r").length >= 1
      && s.status.models.inswapper === "local"; }), "Face Swap: สลับหน้าเสร็จ → AFTER แสดงผล · ผลงานล่าสุด · โมเดลถูกลิงก์เข้า ComfyUI");
    await shot("v3fs_faceswap_1440.png");
    await goto("#/enhance/compare");
    ok(await page.evaluate(() => !document.documentElement.classList.contains("v3-faceswap-on") && getComputedStyle(document.getElementById("v3FaceSwap")).display === "none"),
      "Face Swap: ออกจากหน้า → ซ่อน");

    // ---------------- จอมือถือ ----------------
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(BASE + "/?ui=v3#/create/video", { waitUntil: "domcontentloaded" });
    await ready();
    ok(await page.evaluate(() => document.documentElement.scrollWidth <= 390 + 1), "390 px: ไม่มีแถบเลื่อนแนวนอน");
    ok(await page.evaluate(() => getComputedStyle(document.getElementById("v3Bottom")).display === "grid" && document.querySelectorAll("#v3Bottom .v3-bi").length === 6),
      "390 px: แถบล่าง 6 หมวด");
    await page.click('#v3Bottom .v3-bi[data-cat="create"]');
    ok(await page.evaluate(() => !document.getElementById("v3Sheet").hidden && document.querySelectorAll("#v3Sheet .v3-ni").length === 6), "แตะ Create → แผ่นรายการ 6 หน้า (+ Clone Mode + Face Swap)");
    await shot("v3p1_mobile_sheet.png");
    await page.click('#v3Sheet .v3-ni[data-path="create/image"]');
    await page.waitForTimeout(150);
    ok(await page.evaluate(() => document.getElementById("v3Sheet").hidden && RMB.curInMode() === "p2i"
      && document.querySelector('#v3Bottom .v3-bi[data-cat="create"]').classList.contains("on")), "เลือก Image Studio → p2i + หมวด Create ไฮไลต์");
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
