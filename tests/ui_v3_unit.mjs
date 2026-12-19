// ทดสอบตรรกะ v3 P0 (store.js + router.js) ด้วย node ล้วน ไม่ต้องมีเบราว์เซอร์
//   node tests/ui_v3_unit.mjs      (tests/test_ui_v3.py เรียกให้อัตโนมัติ)
import { createStore, systemFromStatus, jobsFromList, levelOf, stepOfPipeline, stepOfManual, projectsFrom, stepRoute } from "../studio/static/v3/store.js";
import { DICT, KEYWORDS } from "../studio/static/v3/i18n.js";
import { ROUTES, GROUPS, parse, format, toLegacy, fromLegacy, sameLegacy } from "../studio/static/v3/router.js";
import { inboxFrom, stepClass } from "../studio/static/v3/pages/home.js";
import { tagOf, filterAssets, countTypes, appendToken, sizeLabel } from "../studio/static/v3/pages/assets.js";
import { shotState, groupScenes, matchShot, summary, refTags, takeLetter, finalizeFiles, manualProjectId } from "../studio/static/v3/pages/drama.js";
import { clock, spanLabel, letter, chunkState, planCounts, refChoice, refOverride, kindOf } from "../studio/static/v3/pages/clone.js";
import { frameStep, tc, badgeParts, diffHtml, SPEEDS, ZOOMS } from "../studio/static/v3/pages/compare.js";
import { STAGES, stageStates, timingOf, fmtDur, metaLine, MODE_SHORT, W2_PATHS } from "../studio/static/v3/parts/ws2.js";
import { deleteBody, UNDO_MS } from "../studio/static/v3/parts/delete.js";
import { modelBadge, canRun, requestOf, recentSwaps, RESTORE, PATH as FS_PATH } from "../studio/static/v3/pages/faceswap.js";
import { boardStatus, cameraNote, sceneNums, summary as bdSummary, renderTargets, imageRequest, isImg, STATUS_KEYS, DURS, STYLES } from "../studio/static/v3/pages/board.js";
import { WORKSPACES, IN_MODES, outputsFor, countsFor, sourceOf, resOf, structOf } from "../studio/static/v3/parts/outputs.js";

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
  ok(new Set(ROUTES.map((r) => r.path)).size === ROUTES.length && ROUTES.length === 20, "20 route ไม่ซ้ำ ตามแผน (+ Clone Mode P6.5 + MV / Concert P6.6 + Face Swap v2.34)");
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


// ---------------- P2 แถบผลงานแยกตามหมวด ----------------
{
  const f = (filename, subfolder = "") => ({ filename, subfolder, type: "output" });
  const jobs = jobsFromList([
    { id: "v2", mode: "ref2va", status: "running", progress: 42.4, name: "mv01_run", results: [], aspect_wh: [864, 480] },
    { id: "v1", mode: "ref2va", status: "done", name: "mv01_s03", aspect_wh: [864, 480],
      results: [{ shot: 1, file: f("mv01_s03_864x480.mp4"), upscaled: null, seed: 7 },
                { shot: 2, file: f("mv01_s04_864x480.mp4"), upscaled: f("mv01_s04_864x480_UP-2160p_SeedVR2.mp4"), seed: 8 }] },
    { id: "i1", mode: "image", status: "done", name: "cat", aspect_wh: [1024, 1024], results: [{ shot: 1, file: f("cat_1024x1024.png") }] },
    { id: "u1", mode: "upscale", upscale: "seedvr2_flashvsr", status: "done", name: "up", results: [{ shot: 1, file: "a.mp4", upscaled: f("a_1920x1080_UP.mp4") }] },
    { id: "u2", mode: "upscale", upscale: "seedvr2", status: "error", error: "OOM", name: "up2", results: [] },
    { id: "p1", mode: "ref2va", pipeline_id: "mv02", status: "done", name: "mv02_S01", results: [{ shot: 1, file: f("mv02_S01_864x480.mp4") }] },
    { id: "c1", mode: "cpp3d", status: "done", name: "c3", results: [{ shot: 1, file: f("c3_1280x720.mp4", "cpp3d") }] },
    { id: "old", mode: "t2v", status: "done", name: "empty", results: [] },
  ]);
  const vid = outputsFor("create/video", jobs);
  ok(vid.map((o) => o.status).join() === "running,upscaled,done", "หน้า Video: งานกำลังทำ + ผลงานล่าสุดก่อน ไม่รวมภาพ / อัปสเกล / pipeline / 3D / งานว่าง");
  ok(vid[0].url === "" && vid[0].res === "480p" && Math.round(vid[0].progress) === 42, "การ์ดสถานะงานที่ยังไม่มีไฟล์ + 480p จาก aspect_wh");
  ok(vid[1].rel === "mv01_s04_864x480_UP-2160p_SeedVR2.mp4" && vid[1].src === "i2v+up" && vid[1].url.startsWith("api/outputs/"),
    "มีไฟล์อัปสเกล = ใช้ไฟล์อัปสเกล · source i2v+up");
  ok(vid[2].src === "i2v" && vid[2].res === "480p" && vid[2].img === false && vid[2].shot === 1, "ชิป source / res ของตัวร่าง");
  const img = outputsFor("create/image", jobs);
  ok(img.length === 1 && img[0].img && img[0].res === "1080p" && img[0].src === "img", "หน้า Image: เฉพาะภาพ (1024 → 1080p)");
  const up = outputsFor("enhance/upscale", jobs);
  ok(up.map((o) => o.status).join() === "upscaled,error" && up[0].src === "up-sv2-fvsr" && up[1].error === "OOM",
    "หน้า Upscale: ชิป up-sv2-fvsr + การ์ดงานที่ล้ม");
  ok(outputsFor("automate/flow", jobs).map((o) => o.job).join() === "p1", "หน้า Automate Flow: เฉพาะงานของ pipeline");
  ok(outputsFor("production/3d", jobs)[0].rel === "cpp3d/c3_1280x720.mp4", "หน้า 3D: subfolder อยู่ใน path");
  ok(outputsFor("home", jobs).length === 0 && outputsFor("create/video", null).length === 0, "หน้าที่ไม่มีแถบ / ยังไม่มีข้อมูล = ว่าง");
  ok(outputsFor("create/video", jobs, 2).length === 2, "จำกัดจำนวนการ์ด");
  const c = countsFor("create/video", jobs);
  ok(c.total === 3 && c.running === 1 && countsFor("enhance/upscale", jobs).failed === 1, "นับงาน กำลังทำ / ล้ม ต่อหมวด");
  ok(resOf("x_3840x2160.mp4") === "4K" && resOf("x_2560x1440.mp4") === "2K" && resOf("x_1280x720.mp4") === "720p"
    && resOf("a_864x480_UP_1920x1080.mp4") === "1080p" && resOf("noname.mp4") === null, "resOf: 480p / 720p / 1080p / 2K / 4K (ใช้ขนาดสุดท้ายในชื่อ)");
  ok(sourceOf({ mode: "fl2va" }) === "fl2v" && sourceOf({ mode: "upscale" }) === "up" && sourceOf({ mode: "cpp3d" }) === "3d", "sourceOf");
  ok(Object.keys(WORKSPACES).every((p) => ROUTES.some((r) => r.path === p) && DICT.th["ws." + p] && DICT.en["ws." + p]),
    "ทุก workspace มี route + คำอธิบาย TH / EN");
  const vRoute = ROUTES.find((r) => r.path === "create/video"), iRoute = ROUTES.find((r) => r.path === "create/image");
  ok(IN_MODES["create/video"].every((m) => vRoute.legacy.inModes.includes(m)) && IN_MODES["create/image"].join() === iRoute.legacy.inModes.join(),
    "โหมดอินพุตของหน้า Video / Image ตรงกับ router");
}


// ---------------- P3 Command Center ----------------
{
  const ov = {
    pipelines: [
      { pipeline_id: "busy", title: "Busy", running: true, inbox: [{ shot_id: "S01", state: "draft_done", draft_path: "a.mp4" }] },
      { pipeline_id: "old", title: "Old", running: false, updated_at: "2026-12-17T10:00:00Z",
        inbox: [{ shot_id: "S01", state: "approved", draft_path: "a.mp4" }] },
      { pipeline_id: "rev", title: "Review", running: false, updated_at: "2026-12-18T10:00:00Z",
        inbox: [{ shot_id: "S01", state: "draft_done", draft_path: "a.mp4" }, { shot_id: "S02", state: "approved", draft_path: "b.mp4" },
                { shot_id: "S03", state: "draft_done", draft_path: "c.mp4" }] },
      { pipeline_id: "none", running: false, inbox: [] },
    ],
    autoflow: { projects: [
      { project_id: "af1", title: "Rainy", stage: "gate3_drafts", step: 3, state: "wait", gate: { name: "gate3_drafts", status: "waiting", round: 2 },
        shots: { total: 20, states: { review: 12, done: 0 } }, updated_at: "2026-12-18T11:00:00Z" },
      { project_id: "af2", stage: "gate1_storyboard", step: 1, state: "wait", gate: { name: "gate1_storyboard", status: "approved" }, shots: { total: 0, states: {} } },
      { project_id: "af3", stage: "drafting", step: 3, state: "active", shots: { total: 5, states: { done: 2 } } },
    ] },
  };
  const ib = inboxFrom(ov);
  ok(ib.map((g) => g.ref).join() === "rev,old,af1", "กล่องรออนุมัติ: Automate Flow ใหม่สุดก่อน แล้ว AutoFlow ที่อยู่ใน Gate (ข้ามที่กำลังรัน / ว่าง / Gate ที่ตอบแล้ว)");
  ok(ib[0].review === 2 && ib[0].approved === 1 && ib[2].review === 12 && ib[2].round === 2 && ib[2].gate === "gate3_drafts", "นับรอตรวจ / อนุมัติแล้ว / รอบของ Gate");
  ok(inboxFrom(null).length === 0, "ยังไม่มีข้อมูล = กล่องว่าง");
  const p = { step: 3, state: "wait" };
  ok([1, 2, 3, 4, 5].map((n) => stepClass(p, n)).join() === "done,done,cur-wait,todo,todo", "ขั้นบนการ์ด: ผ่านแล้ว / ปัจจุบัน / ยังไม่ถึง");
  ok(stepClass({ step: 5, state: "done" }, 5) === "done" && stepClass(null, 1) === "todo", "ขั้น 5 เสร็จ = done");
  const list = projectsFrom({ pipelines: [], autoflow: { current: { project_id: "af3" } }, afProjects: ov.autoflow.projects });
  ok(list.length === 3 && list[0].ref === "af1" && list[0].state === "wait" && list[0].shots.review === 12 && list[0].gate.name === "gate3_drafts",
    "projectsFrom ใช้โปรเจกต์ AutoFlow จาก /api/overview (stage จริง)");
  ok(list.find((x) => x.ref === "af3").running === true && list.find((x) => x.ref === "af3").shots.done === 2, "โปรเจกต์ที่ worker ถืออยู่ = running");
  ok(projectsFrom({ autoflow: { current: { project_id: "x" } }, afProjects: null })[0].step === 3, "ไม่มี /api/overview = ใช้แบบเดิม (current)");
}


// ---------------- P4 Drama Timeline Editor ----------------
{
  const sh = [
    { prompt: "@hero walks @city", seconds: 5, chain: false, takes: [{ file: "a.mp4" }], approved: true },
    { prompt: "rain two", seconds: 6, chain: true, takes: [{ file: "b.mp4" }] },
    { prompt: "", seconds: 4, chain: false },
    { prompt: "busy one", seconds: 5, chain: true, _busy: "running" },
    { prompt: "off shot", seconds: 8, chain: false, off: true },
  ];
  ok(sh.map(shotState).join() === "approved,review,empty,busy,empty", "สถานะช็อต: อนุมัติ / รอตรวจ / ว่าง / กำลังทำ");
  ok(JSON.stringify(groupScenes(sh).map((g) => g.idx)) === "[[0,1],[2,3],[4]]" && groupScenes([]).length === 0, "แบ่งฉากตามการต่อเฟรม (S01 = ช็อต 1–2 …)");
  ok(matchShot(sh[1], 1, "review", "") && !matchShot(sh[0], 0, "review", "") && matchShot(sh[0], 0, "approved", "")
    && matchShot(sh[1], 1, "all", "TWO") && matchShot(sh[1], 1, "all", "#2") && !matchShot(sh[2], 2, "all", "rain"), "ตัวกรอง + ค้นหา (ข้อความ / #เลขช็อต)");
  const sm = summary(sh);
  ok(sm.seconds === 20 && sm.clips === 4 && sm.approved === 1 && sm.missing === 0 && summary([{ prompt: "x" }, { prompt: " " }]).missing === 1, "สรุป: ไม่นับช็อตนอกตอน · Render missing นับเฉพาะช็อตที่มี Prompt");
  ok(refTags("@hero meets @city and @hero again").join() === "@hero,@city" && refTags("").length === 0, "ดึง @tag จาก Prompt (ไม่ซ้ำ)");
  ok(takeLetter(0) === "A" && takeLetter(1) === "B" && takeLetter(26) === "27" && takeLetter(-1) === "" && takeLetter("x") === "", "ตัวอักษร Take: 0 → A, 1 → B");
}


// ---------------- P5 คลัง Asset ----------------
{
  const mo = (f) => (f === "from_image/hero.png" ? "from_image_hero" : f.split("/").pop().replace(/\.[^.]+$/, ""));
  const it = [
    { file: "from_image/hero.png", type: "image", mtime: 5, meta: { kind: "character", tags: ["hero", "rain"], scope: "mv01" }, chars: ["Tine"] },
    { file: "city.png", type: "image", mtime: 9, meta: {} },
    { file: "from_music/song.mp3", type: "audio", mtime: 7, title: "Rain Song", meta: { fav: true } },
    { file: "clip.mp4", type: "video", mtime: 8, meta: { kind: "location" } },
  ];
  ok(tagOf(it[0], mo) === "@from_image_hero" && tagOf(it[1]) === "@city" && tagOf(it[2]) === "Rain Song" && tagOf(it[3]) === "clip",
    "@tag ของการ์ด = ชื่อเดียวกับเมนู @ (mentionOf) · เสียงใช้ชื่อเพลง");
  ok(filterAssets(it, {}).map((x) => x.file).join() === "from_music/song.mp3,city.png,clip.mp4,from_image/hero.png", "เรียง: ติดดาวก่อน แล้วใหม่สุด");
  ok(filterAssets(it, { type: "image" }).length === 2 && filterAssets(it, { kind: "character" }).length === 1, "กรองชนิดไฟล์ / ประเภท");
  ok(filterAssets(it, { scope: "global" }).length === 3 && filterAssets(it, { scope: "project", project: "mv01" }).length === 1
    && filterAssets(it, { scope: "project", project: null }).length === 0, "ขอบเขต: ทุกโปรเจกต์ / เฉพาะโปรเจกต์นี้");
  ok(filterAssets(it, { q: "#rain" }).length === 2 && filterAssets(it, { q: "tine" }).length === 1 && filterAssets(it, { q: "@from_image_hero" }, mo).length === 1
    && filterAssets(it, { fav: true }).length === 1, "ค้นหา: แท็ก / ชื่อเพลง / ตัวละคร / @tag · เฉพาะติดดาว");
  ok(JSON.stringify(countTypes(it)) === '{"all":4,"image":2,"video":1,"audio":1}', "นับตามชนิดไฟล์");
  ok(appendToken("hero walks", "@hero") === "hero walks @hero" && appendToken("@hero walks", "@hero") === "@hero walks"
    && appendToken("", "<Audio 1>") === "<Audio 1>" && appendToken("x <Audio 1>.", "<Audio 1>") === "x <Audio 1>." && appendToken("a @hero2", "@hero") === "a @hero2 @hero",
    "แทรกท้าย Prompt ไม่ซ้ำ (@hero ≠ @hero2)");
  ok(sizeLabel(512) === "512 B" && sizeLabel(2048) === "2 KB" && sizeLabel(3 << 20) === "3.0 MB", "ขนาดไฟล์");
}


// ---------------- P6 ชื่อไฟล์แบบมีโครงสร้าง + Finalize ----------------
{
  const st = structOf("story/20261218_20261215_RainyBangkok_up-sv2-fvsr_2K_B_3f9c2a.mp4");
  ok(st && st.project === "20261215_RainyBangkok" && st.source === "up-sv2-fvsr" && st.res === "2K" && st.take === "B" && st.id === "3f9c2a",
    "structOf อ่านชื่อแบบมีโครงสร้าง (ตรงกับ naming.parse_structured)");
  ok(structOf("H3_Ref2VA_20261214_150002_864x480.mp4") === null, "ชื่อแบบเดิม → null");
  const jobs = { order: ["j1"], byId: { j1: { id: "j1", mode: "ref2va", status: "done", results: [{ shot: 1, file: { filename: "20261218_mv_i2v_1080p_B_abcdef.mp4" } }] } } };
  const c = outputsFor("create/video", jobs)[0];
  ok(c.src === "i2v" && c.res === "1080p" && c.take === "B", "การ์ดผลงาน: ชิป source / res / take จากชื่อไฟล์");
  const cur = (s) => s.takes?.[s.take ?? s.takes.length - 1];
  const sh = [{ approved: true, takes: [{ file: "a.mp4" }, { file: "a2.mp4", up: "a2_UP.mp4" }] }, { approved: true, take: 0, takes: [{ file: "b.mp4" }] },
    { approved: false, takes: [{ file: "c.mp4" }] }, { approved: true, off: true, takes: [{ file: "d.mp4" }] }, { approved: true }];
  ok(JSON.stringify(finalizeFiles(sh, cur, "i2v")) === '[{"file":"a2_UP.mp4","take":1},{"file":"b.mp4","take":0,"source":"i2v"}]',
    "Finalize: เฉพาะ Take ที่อนุมัติในตอน (ไฟล์อัพสเกลถ้ามี)");
  ok(manualProjectId("Rainy drama!", new Date(2026, 11, 18)) === "20261218_Rainy_drama" && manualProjectId("", new Date(2026, 0, 2)) === "20260102_story",
    "รหัสโปรเจกต์ Manual = YYYYMMDD_ชื่องาน");
}

// ---------------- P6.5 Clone Mode ----------------
{
  ok(clock(65) === "1:05" && spanLabel({ start: 30, end: 33 }) === "0:30–0:33 · 3.0s", "Clone: ป้ายเวลาชิ้น 0:30–0:33 · 3.0s");
  ok(letter(0) === "A" && letter(1) === "B", "Clone: Take A / B");
  ok(chunkState({ takes: [] }) === "empty" && chunkState({ takes: [{ status: "waiting" }] }) === "waiting"
    && chunkState({ takes: [{ status: "done", file: "a.mp4" }, { status: "running" }] }) === "busy"
    && chunkState({ takes: [{ status: "done", file: "a.mp4" }] }) === "review"
    && chunkState({ approved: true, takes: [{ status: "done", file: "a.mp4" }] }) === "approved"
    && chunkState({ takes: [{ status: "error" }] }) === "error", "Clone: สถานะชิ้น ว่าง / รอชิ้นก่อน / เรนเดอร์ / รอตรวจ / ผ่าน / ล้มเหลว");
  const c = planCounts({ chunks: [{ take: 0, takes: [{ status: "done", file: "a", upscaled: "a_UP" }] }, { takes: [{ status: "waiting" }] },
    { takes: [{ status: "queued" }] }, { take: 0, approved: true, takes: [{ status: "done", file: "b" }] }] });
  ok(c.total === 4 && c.done === 2 && c.waiting === 1 && c.busy === 1 && c.up === 1 && c.approved === 1, "Clone: นับชิ้น เสร็จ / รอ / Upscale");
  ok(refChoice(null, "prop") === "" && refChoice({ prop: "" }, "prop") === "-" && refChoice({ prop: "s.png" }, "prop") === "s.png"
    && refChoice({ background: "" }, "prop") === "", "Clone: ค่า select ภาพเฉพาะชิ้น (ตาม Global / ไม่ใช้ / ภาพ)");
  ok(kindOf("production/mv") === "mv" && kindOf("create/clone") === "clone", "MV / Concert ใช้หน้าเดียวกับ Clone (kind = mv)");
  ok(refOverride("", "") === null && JSON.stringify(refOverride("-", "f.png")) === '{"prop":"","background":"f.png"}',
    "Clone: select → refs_override ของ API");
}

// ---------------- P6.7 Before / After Pro ----------------
{
  ok(frameStep(1, 24, 1, 10) === +(25 / 24).toFixed(4) && frameStep(1, 24, -1, 10) === +(23 / 24).toFixed(4), "Compare: 1f › / ‹ 1f = 1/fps");
  ok(frameStep(0, 24, -1, 5) === 0 && frameStep(5, 24, 1, 5) === 5 && frameStep(0, 0, 1) === +(1 / 24).toFixed(4), "Compare: เฟรมไม่เกินขอบ 0 / ความยาว · fps ไม่รู้ = 24");
  ok(tc(65.5, 24) === "1:05.12" && tc(0) === "0:00.00", "Compare: เวลา m:ss.ff");
  ok(badgeParts({ steps: 4, sampler: "res_multistep", model: "MiniMax H3 Ref2VA", resolution: "864x480", seed: 5 }).join(" | ")
    === "steps 4 | res_multistep | MiniMax H3 Ref2VA | 864x480 | seed 5" && badgeParts({}).every((x) => x === "—"), "Compare: ป้าย steps | sampler | model | resolution | seed");
  const dh = diffHtml([{ key: "seed", a: 1, b: 2, same: false }, { key: "steps", a: 4, b: 4, same: true }]);
  ok(dh.includes('<tr class="diff"><th>seed') && dh.includes('<tr class=""><th>steps'), "Compare: ตารางเทียบไฮไลต์ค่าที่ต่าง");
  ok(SPEEDS.join() === "0.25,0.5,1" && ZOOMS.join() === "1,2,4", "Compare: ความเร็ว 0.25/0.5/1 · ซูม 100%/2x/4x");
}

// ---------------- v2.30 Studio 2 คอลัมน์ ----------------
{
  ok(STAGES.join() === "load,encode,sample,decode,save" && W2_PATHS.join() === "create/video,create/image", "W2: 5 ขั้น Load → Save · ใช้กับหน้า Video / Image");
  ok(["t2v", "fl2v", "i2v", "i2s", "v2x"].map((k) => MODE_SHORT[k]).join(" / ") === "T2V / FL2V / Ref→Video / Story / Clone", "W2: ป้ายโหมดแบบ segmented");
  const run = { status: "running", stage: "sample", stage_at: 100, stage_done: ["load", "encode"], started_at: 90, timing: { load: 3, encode: 2, sample: 1, decode: 0, save: 0 } };
  ok(stageStates(run).map((x) => x.st).join() === "done,done,active,idle,idle", "W2: กำลัง Sample → Load/Encode เสร็จ · Sample กำลังทำ");
  ok(stageStates({ ...run, status: "error" }).map((x) => x.st).join() === "done,done,fail,idle,idle", "W2: ล้มที่ Sample → ขั้นนั้นเป็นสีแดง");
  ok(stageStates({ ...run, status: "done", stage: "save", stage_done: STAGES }).every((x) => x.st === "done"), "W2: งานเสร็จ → ครบ 5 ขั้น");
  ok(stageStates({ status: "done", started_at: 1 }).every((x) => x.st === "done"), "W2: งานเก่า (ไม่มีข้อมูลขั้น) เสร็จ = ติ๊กครบ");
  ok(stageStates(null).every((x) => x.st === "idle"), "W2: ยังไม่มีงาน = ว่างทุกขั้น");
  const tm = timingOf(run, 130);
  ok(tm.total === 40 && tm.enc === 5 && tm.samp === 31 && tm.dec === 0, "W2: เวลา: รวม 40 วิ · Encoding = Load+Encode · Sampling นับสดจาก stage_at");
  const fin = timingOf({ status: "done", started_at: 10, finished_at: 112, timing: { load: 4, encode: 5, sample: 81, decode: 10, save: 2 } }, 999);
  ok(fin.total === 102 && fin.dec === 12 && fmtDur(fin.total) === "1:42", "W2: งานเสร็จใช้ finished_at · Decoding = Decode+Save · 1:42");
  ok(timingOf({ status: "done", started_at: 1, finished_at: 9 }, 50).samp === null && timingOf({}, 1) === null, "W2: ไม่มีข้อมูลขั้น = – · ยังไม่เริ่ม = null");
  ok(fmtDur(3725) === "1:02:05" && fmtDur(null) === "–" && fmtDur(9.6) === "0:10", "W2: รูปแบบเวลา h:mm:ss / m:ss");
  ok(metaLine({ steps: 4, seed: 1901492399 }, { vramUsed: 18.43, vramTotal: 23.9 }) === "VRAM 18.4 / 24 GB · steps 4 · seed 1901492399", "W2: แถวข้อมูล VRAM · steps · seed");
  ok(metaLine(null, {}, { steps: "8", seed: "-1" }) === "steps 8" && metaLine({ request: { seed: 7 } }, null) === "seed 7", "W2: ไม่มีงาน = ใช้ค่าจากฟอร์ม (seed -1 ไม่แสดง)");
}

{
  ok(JSON.stringify(deleteBody({ job_id: "j1", file: "x.mp4" }, "ui_only")) === '{"mode":"ui_only","job_id":"j1"}'
    && JSON.stringify(deleteBody({ file: "a/b.mp4" })) === '{"file":"a/b.mp4"}' && UNDO_MS === 5000, "Delete: body ของงาน / ไฟล์ · Undo 5 วิ");
}

// ---------------- v2.33 Drama / Storyboard Board ----------------
{
  ok(parse("#/production/drama/board").tab === "board" && parse("#/production/drama/shots").tab === "shots", "Board: route #/production/drama/board");
  ok(STATUS_KEYS.join() === "pending,image,video,approved" && DURS.includes(6) && STYLES.length >= 4, "Board: 4 สถานะ · มี 6 วิ (ตัวร่าง L4) · สไตล์สำเร็จรูป");
  const v = [{ file: "a.mp4" }];
  ok(boardStatus({ prompt: "x" }) === "pending" && boardStatus({ image: "i.png" }) === "image" && boardStatus({ image: "i.png", takes: v }) === "video"
    && boardStatus({ image: "i.png", okImg: true }) === "approved" && boardStatus({ takes: v, approved: true }) === "approved"
    && boardStatus({ okImg: true }) === "pending" && boardStatus({ image: "i.png" }, true) === "busy" && boardStatus({ _busy: "queued" }) === "busy",
    "Board: สถานะ Pending → Image Ready → Video Ready → Approved (+ กำลังทำ)");
  ok(cameraNote("Wide shot, slow dolly-in") === "Wide shot · Dolly-in" && cameraNote("ภาพใกล้ใบหน้า") === "Close-up" && cameraNote("a cat") === "", "Board: โน้ตกล้องจาก Prompt");
  ok(sceneNums([{}, { chain: true }, { chain: false }, { chain: true }]).join() === "1,1,2,2", "Board: ฉาก S01/S02 ตามการต่อเฟรม");
  const sh = [{ prompt: "a", seconds: 6, image: "1.png", okImg: true }, { prompt: "b", seconds: 6, takes: v }, { prompt: " ", seconds: 6 }, { prompt: "c", seconds: 4.5 }];
  const sm = bdSummary(sh);
  ok(sm.shots === 3 && sm.seconds === 16.5 && sm.approved === 1 && sm.video === 1 && sm.pending === 1, "Board: สรุป 3 ช็อต · 16.5 วิ (ไม่นับช็อตว่าง)");
  ok(renderTargets([...sh, { prompt: "d", okImg: true, image: "x.png", takes: v }, { prompt: "e", okImg: true, image: "y.png", off: true }]).join() === "0",
    "Board: Render Video = เฉพาะช็อตที่ Approve + ยังไม่มีวิดีโอ + อยู่ในตอน");
  const rq = imageRequest({ name: "rain", preset: "wan", upscale: "x", style: "", shots: [], ref_videos: ["v.mp4"], width: 864, height: 480 }, { prompt: "hello" }, 2, "flux_schnell", "Noir");
  ok(rq.preset === "flux_schnell" && rq.name === "rain_sb03" && rq.upscale === "off" && rq.shots.length === 1 && rq.shots[0].prompt === "hello"
    && rq.style === "Noir" && rq.ref_videos.length === 0 && rq.width === 864 && rq.seed === -1, "Board: คำขอสร้างภาพ 1 ช็อต = preset ภาพ · ไม่อัพสเกล · seed ใหม่");
  ok(isImg("a/b.PNG") && isImg("x.webp") && !isImg("c.mp4") && !isImg(null), "Board: แยกไฟล์ภาพ / วิดีโอ");
}

// ---------------- v2.34 Face Swap ----------------
{
  ok(FS_PATH === "create/faceswap" && parse("#/create/faceswap").path === "create/faceswap" && ROUTES.find((r) => r.path === FS_PATH)?.group === "create",
    "Face Swap: route #/create/faceswap อยู่หมวด Create");
  ok(RESTORE.join() === "none,codeformer,gfpgan", "Face Swap: ซ่อมหน้า None / CodeFormer / GFPGAN");
  ok(modelBadge("local").k === "ok" && modelBadge("drive").k === "drive" && modelBadge("missing").k === "dl" && modelBadge(null).k === "off", "Face Swap: ป้ายสถานะโมเดล");
  ok(canRun({ face: "a.png", video: "v.mp4" }, false) && !canRun({ face: "a.png" }, false) && !canRun({ face: "a", video: "v" }, true), "Face Swap: ต้องมีภาพหน้า + วิดีโอ + ไม่มีงานค้าง");
  const rq = requestOf({ face: "a.png", video: "v.mp4", restore: "x", visibility: "0.8", weight: 0.3, audio: false, index: 1 });
  ok(rq.restore === "codeformer" && rq.visibility === 0.8 && rq.codeformer_weight === 0.3 && rq.keep_audio === false && rq.faces_index === "1"
    && rq.detector === "retinaface_resnet50" && rq.gender === "no", "Face Swap: คำขอ /api/faceswap (ค่าผิด = ค่าตั้งต้น)");
  const rs = recentSwaps([{ id: "a", mode: "faceswap", status: "done", full: { subfolder: "faceswap", filename: "x.mp4" } },
    { id: "b", mode: "faceswap", status: "error" }, { id: "c", mode: "render", status: "done", full: { filename: "y.mp4" } }]);
  ok(rs.length === 1 && rs[0].file === "faceswap/x.mp4", "Face Swap: ผลงานล่าสุด = งาน faceswap ที่เสร็จ");
}

// ---------------- v2.35 Default v3 UI + Classic fallback ----------------
{
  const fs = await import("node:fs");
  const vm = await import("node:vm");
  const html = fs.readFileSync(new URL("../studio/static/index.html", import.meta.url), "utf8");
  const m = html.match(/<script>([\s\S]*?)<\/script>/);
  ok(!!m && /localStorage\.rmbUi !== "classic"/.test(m[1]), "index.html: สคริปต์เริ่มหน้าเปิด v3 เป็นค่าเริ่มต้น");
  const runBoot = (search = "", storage = {}) => {
    const classes = new Set();
    const dataset = {};
    const ls = { ...storage };
    const ctx = vm.createContext({
      localStorage: ls,
      location: { search },
      URLSearchParams,
      document: { documentElement: { dataset, classList: { add: (c) => classes.add(c), contains: (c) => classes.has(c) } } },
    });
    vm.runInContext(m[1], ctx);
    return { v3: classes.has("ui-v3"), theme: dataset.theme, ls };
  };
  const d0 = runBoot("", {});
  ok(d0.v3 && d0.theme === "light" && d0.ls.rmbUi === undefined, "เปิดครั้งแรก (localStorage ว่าง) = v3 + ธีม Neo สว่าง");
  const d1 = runBoot("?ui=classic", { rmbTheme: "dark" });
  ok(!d1.v3 && d1.theme === "dark" && d1.ls.rmbUi === "classic", "?ui=classic = กลับหน้า Classic + คงธีม rmbTheme");
  const d2 = runBoot("", { rmbUi: "classic", rmbTheme: "light" });
  ok(!d2.v3 && d2.theme === "light", "จำค่า localStorage.rmbUi='classic' ไว้เมื่อรีโหลด");
  const d3 = runBoot("?ui=v3", { rmbUi: "classic", rmbV3Theme: "dark", rmbTheme: "light" });
  ok(d3.v3 && d3.theme === "dark" && d3.ls.rmbUi === "v3" && d3.ls.rmbTheme === "light", "?ui=v3 = กลับ v3 + ใช้ rmbV3Theme โดยไม่แตะ rmbTheme");
  ok(/id="uiState">v3<\/b>/.test(html), "ปุ่ม ⚙ ตั้งค่า แสดงค่าเริ่มต้น หน้าตา: v3");
}

console.log(`ALL OK (${checks} checks)`);

