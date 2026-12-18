// ทดสอบตรรกะ v3 P0 (store.js + router.js) ด้วย node ล้วน ไม่ต้องมีเบราว์เซอร์
//   node tests/ui_v3_unit.mjs      (tests/test_ui_v3.py เรียกให้อัตโนมัติ)
import { createStore, systemFromStatus, jobsFromList, levelOf, stepOfPipeline, stepOfManual, projectsFrom, stepRoute } from "../studio/static/v3/store.js";
import { DICT, KEYWORDS } from "../studio/static/v3/i18n.js";
import { ROUTES, GROUPS, parse, format, toLegacy, fromLegacy, sameLegacy } from "../studio/static/v3/router.js";

let checks = 0;
function ok(cond, msg) {
  if (!cond) throw new Error("FAIL: " + msg);
  checks++;
  console.log("✓ " + msg);
}

// ---------------- store ----------------
{
  const s = createStore();
  ok(s.get("session.ui") === "classic" && Array.isArray(s.get("jobs.order")), "slice เริ่มต้นครบ (session, jobs …)");
  const heard = [];
  s.subscribe("system", (v, p) => heard.push(["system", p]));
  s.subscribe("system.vram", (v) => heard.push(["vram", v]));
  s.subscribe("cu", () => heard.push(["cu"]));
  s.set("system.vram", "warn");
  ok(heard.length === 2 && heard[0][0] === "system" && heard[1][1] === "warn", "set แจ้งตัวแม่และ path ตรง ไม่แจ้ง slice อื่น");
  heard.length = 0;
  ok(s.set("system.vram", "warn") === false && heard.length === 0, "ค่าเท่าเดิมไม่แจ้งซ้ำ");
  s.set("system", { vram: "good", ram: "good" });
  ok(heard.some((h) => h[0] === "vram" && h[1] === "good"), "แทนทั้ง slice → ตัวลูกได้ยิน");
  heard.length = 0;
  s.transaction(() => { s.patch("cu", { rate: 1.71 }); s.patch("cu", { balance: 90 }); });
  ok(heard.filter((h) => h[0] === "cu").length === 1 && s.get("cu.balance") === 90, "transaction รวมการแจ้งเป็นครั้งเดียว");
  const seen = [];
  const off = s.select((st) => st.jobs.order.length, (n) => seen.push(n));
  s.set("cu.rate", 2);   // ไม่เกี่ยว → select ไม่เรียก
  s.set("jobs.order", ["a", "b"]);
  off();
  s.set("jobs.order", ["a"]);
  ok(seen.join() === "0,2", "select เรียกเฉพาะเมื่อผลลัพธ์เปลี่ยน และเลิกฟังได้");
  let threw = false;
  try { s.set("", 1); } catch (_) { threw = true; }
  ok(threw, "set ไม่มี path = error");
}

// ---------------- adapters (รูปแบบจริงของ server.system_status / /api/jobs) ----------------
{
  ok(levelOf(0.5) === "good" && levelOf(0.75) === "warn" && levelOf(0.95) === "crit" && levelOf(null) === "off", "levelOf: 70% / 90%");
  const st = {
    comfy: { online: true }, busy: { rendering: true, queued: 2 },
    gpu: { available: true, vram_used_gb: 20, vram_total_gb: 22.5 }, system: { ram_percent: 40, disk_free_gb: 80 },
    drive: { free_gb: 12 }, render: { s_per_it: 1.2 },
  };
  const sys = systemFromStatus(st);
  ok(sys.gpu === "busy" && sys.vram === "warn" && sys.ram === "good" && sys.disk === "warn" && sys.queued === 2,
    "systemFromStatus: GPU busy, VRAM 89% = warn, Drive 12 GB = warn");
  ok(systemFromStatus({ ...st, comfy: { online: false } }).gpu === "crit", "ComfyUI ออฟไลน์ = crit");
  ok(systemFromStatus(null).ok === false, "ไม่มีสถานะ (fallback ล้ม) = ok:false");
  const jobs = jobsFromList([{ id: "j1", status: "done" }, { id: "j2", status: "running" }, { name: "no id" }]);
  ok(jobs.order.join() === "j1,j2" && jobs.running === "j2", "jobsFromList: เรียงตามเดิม หา running");
}

// ---------------- router ----------------
{
  ok(GROUPS.length === 6 && ROUTES.every((r) => GROUPS.includes(r.group)), "ทุก route อยู่ใน 6 หมวด");
  ok(new Set(ROUTES.map((r) => r.path)).size === ROUTES.length && ROUTES.length === 17, "17 route ไม่ซ้ำ ตามแผน");
  const p = parse("#/production/drama/shots?p=20261218_mv01&x=a%20b");
  ok(p.path === "production/drama" && p.tab === "shots" && p.query.p === "20261218_mv01" && p.query.x === "a b", "parse: path + tab + query");
  ok(toLegacy(p).view === "story" && toLegacy(p).storyTab === "shots", "drama/shots → setView(story) + storySub(shots)");
  ok(parse("#/nope/zzz").path === "home" && parse("#/nope").known === false, "route ไม่รู้จัก → home");
  ok(parse("").path === "home" && parse("#/").known === true, "hash ว่าง → home");
  ok(format("production/drama", { tab: "timeline", query: { p: "mv 01" } }) === "#/production/drama/timeline?p=mv%2001", "format เข้ารหัส query");
  for (const r of ROUTES) {
    const back = parse(format(r.path));
    ok(back.path === r.path, `format/parse ไป-กลับ: ${r.path}`);
  }
  ok(toLegacy(parse("#/automate/flow")).sub === "pf" && toLegacy(parse("#/production/3d")).sub === "c3", "Automate Flow / 3D → toolsSub เดิม");
  ok(toLegacy(parse("#/create/image")).inModes.join() === "p2i", "Image Studio → โหมดอินพุต p2i");
  ok(fromLegacy({ view: "studio", inMode: "p2i" }).path === "create/image" && fromLegacy({ view: "studio", inMode: "t2v" }).path === "create/video",
    "fromLegacy แยก Image / Video ตามโหมดอินพุต");
  ok(fromLegacy({ view: "tools", sub: "pf" }).path === "automate/flow", "fromLegacy: tools/pf → automate/flow");
  ok(sameLegacy(parse("#/system/models"), parse("#/system/telemetry")), "system/models กับ telemetry = หน้าเดิมเดียวกัน (ไม่เด้ง hash)");
  ok(!sameLegacy(parse("#/create/image"), parse("#/create/video")), "Image กับ Video ต่างกัน");
  // ทุก view เดิมกลับมาเป็น route ที่เปิดหน้าเดิมเดียวกัน
  for (const v of ["home", "studio", "story", "tools", "gallery", "dashboard"]) {
    const r = fromLegacy({ view: v, sub: "up", inMode: "t2v" });
    ok(toLegacy(parse(format(r.path))).view === v, `view เดิม ${v} ↔ route ${r.path}`);
  }
}

// ---------------- P1: โปรเจกต์ + ขั้น 1–5 + ป้ายข้อความ ----------------
{
  const pf = (status, states = {}) => ({ pipeline_id: "p", title: "P", status, progress: { total: 3, states } });
  ok(stepOfPipeline(pf("queued")).step === 1 && stepOfPipeline(pf("importing")).step === 2, "pipeline: queued = 1, importing = 2");
  ok(JSON.stringify(stepOfPipeline(pf("awaiting_approval"))) === '{"step":3,"state":"wait"}', "pipeline: awaiting_approval = ขั้น 3 รอคุณตรวจ");
  ok(stepOfPipeline(pf("upscaling")).step === 4 && stepOfPipeline(pf("concatenating")).step === 5 && stepOfPipeline(pf("done")).state === "done",
    "pipeline: upscaling 4 · concatenating 5 · done");
  ok(JSON.stringify(stepOfPipeline(pf("failed", { upscaled: 1 }))) === '{"step":4,"state":"fail"}'
    && stepOfPipeline(pf("failed", { draft_done: 2 })).step === 3 && stepOfPipeline(pf("failed")).step === 2, "pipeline ล้ม: ขั้นตามช็อตที่ไปถึง");
  ok(stepOfManual([]).step === 1 && stepOfManual([{ hasPrompt: true }]).step === 2, "Manual: ไม่มีช็อต = 1 · มี Prompt = 2");
  ok(JSON.stringify(stepOfManual([{ hasPrompt: true, hasDraft: true }, { hasPrompt: true, hasDraft: true }])) === '{"step":3,"state":"wait"}',
    "Manual: ตัวร่างครบแต่ยังไม่อนุมัติ = ขั้น 3 รอคุณตรวจ");
  ok(stepOfManual([{ hasPrompt: true, hasDraft: true, hasUp: true }, { hasPrompt: true, hasDraft: true }]).step === 4, "Manual: มีไฟล์อัพสเกล = 4");
  const list = projectsFrom({
    pipelines: [{ ...pf("done"), pipeline_id: "old", updated_at: "2026-12-01T00:00:00Z" }, { ...pf("awaiting_approval"), pipeline_id: "rev", updated_at: "2026-11-01T00:00:00Z" }],
    autoflow: { state: "running", current: { project_id: "20261215_RainyBangkok" } },
    manual: { name: "mv01", shots: [{ hasPrompt: true }, { hasPrompt: false }] },
  });
  ok(list.map((p) => p.id).join() === "pf:rev,af:20261215_RainyBangkok,mn:mv01,pf:old", "รายการโปรเจกต์: รอคุณก่อน → กำลังทำ → เสร็จ");
  ok(list.find((p) => p.source === "manual").shots.total === 1, "Manual นับเฉพาะช็อตที่มี Prompt");
  ok(projectsFrom({ manual: { name: "x", shots: [{ hasPrompt: false }] } }).length === 0, "Storyboard ว่าง = ไม่แสดงเป็นโปรเจกต์");
  ok(stepRoute(list[0], 3).path === "automate/flow" && stepRoute(list[1], 2).path === "automate/queue", "ขั้นของ pipeline / AutoFlow → หน้า Automate");
  ok(stepRoute(list[2], 1).tab === "script" && stepRoute(list[2], 4).path === "enhance/upscale" && stepRoute(null, 5).tab === "timeline",
    "ขั้นของ Manual → แท็บ Drama / Upscale");
  const keys = (o) => Object.keys(o).sort().join();
  ok(keys(DICT.th) === keys(DICT.en), "i18n: TH / EN มีคีย์ครบเท่ากัน");
  ok(ROUTES.every((r) => DICT.th["route." + r.path] && DICT.en["route." + r.path] && KEYWORDS[r.path]), "i18n: ทุก route มีชื่อ TH / EN + คำค้น");
  ok(ROUTES.every((r) => typeof r.icon === "string"), "ทุก route มีไอคอน");
}

console.log(`ALL OK (${checks} checks)`);
