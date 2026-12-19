// RMB Studio v3 · P0 Boot: สร้าง Store + Router แล้วผูกกับหน้าเดิม
// โหลดเป็น <script type="module"> หลังสคริปต์เดิมทุกตัว (module ทำงานหลังหน้า parse เสร็จ → RMB พร้อมแล้ว)
//
// โหมด v3 (ค่าเริ่มต้นตั้งแต่ v2.35.0): เพิ่ม hash route (#/create/video …) ↔ หน้าเดิม + Shell v3 · สลับกลับ Classic ได้ที่ ⚙ ตั้งค่า > 🎨 หน้าตา หรือ ?ui=classic
// โหมด Classic (?ui=classic): Store ทำงานเงียบ ๆ (อ่านข้อมูลจาก /ws/live ที่เปิดอยู่แล้ว + /api/jobs ทุก 10 วิ) ไม่เปลี่ยนหน้า/URL
import { createStore, systemFromStatus, jobsFromList } from "./store.js";
import { ROUTES, GROUPS, parse, format, toLegacy, fromLegacy, sameLegacy } from "./router.js";
import { mountShell } from "./shell.js";
import { mountWorkspace } from "./workspace.js";
import { mountHome } from "./pages/home.js";
import { mountDrama } from "./pages/drama.js";
import { mountAssets } from "./pages/assets.js";
import { mountClone } from "./pages/clone.js";
import { mountCompare } from "./pages/compare.js";
import { mountWs2 } from "./parts/ws2.js";
import { mountDelete } from "./parts/delete.js";
import { mountBoard } from "./pages/board.js";
import { mountFaceSwap } from "./pages/faceswap.js";

const RMB = window.RMB;
const html = document.documentElement;
const isV3 = html.classList.contains("ui-v3");
const store = createStore();

// ---------------- session ----------------
store.patch("session", {
  ui: isV3 ? "v3" : "classic",
  lang: localStorage.rmbLang === "en" ? "en" : "th",
  theme: html.dataset.theme || "dark",
  sideMini: localStorage.rmbSideMini === "1",
});

// ---------------- system + cu: ใช้ข้อมูลชุดเดียวกับ /ws/live ของ app.js (ไม่เปิดการเชื่อมต่อเพิ่ม) ----------------
function onStatus(st) {
  store.transaction(() => {
    store.set("system", systemFromStatus(st));
    if (st?.cu) store.patch("cu", { balance: st.cu.balance ?? null, rate: st.cu.rate ?? null, sessionCu: st.cu.session_cu ?? null, at: Date.now() });
  });
}
RMB.tickHandlers?.push(onStatus);
if (RMB.status) onStatus(RMB.status);

// ---------------- jobs: แท็บผู้นำแท็บเดียวดึง /api/jobs แล้วแชร์ให้แท็บอื่นผ่าน BroadcastChannel ----------------
const bc = "BroadcastChannel" in window ? new BroadcastChannel("rmb") : null;
let leader = !navigator.locks;   // ไม่มี Web Locks = ทุกแท็บดึงเอง
async function pollJobs() {
  if (!leader || document.hidden) return;
  try {
    const data = await RMB.api("api/jobs");
    const jobs = jobsFromList(data);
    store.set("jobs", jobs);
    bc?.postMessage({ t: "jobs", jobs });
  } catch (_) { /* Studio รีสตาร์ท/ออฟไลน์: รอบหน้าลองใหม่ */ }
}
bc?.addEventListener("message", (e) => { if (!leader && e.data?.t === "jobs") store.set("jobs", e.data.jobs); });
navigator.locks?.request("rmb-store-leader", () => {
  leader = true;
  pollJobs();
  return new Promise(() => {});   // ถือสิทธิ์ผู้นำจนปิดแท็บ
});
pollJobs();
setInterval(pollJobs, 10000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) pollJobs(); });

// ---------------- router (เฉพาะโหมด v3) ----------------
let current = null;
let applying = false;

function legacyState() {
  return {
    view: document.body.dataset.view,
    sub: localStorage.rmbToolsSub || document.body.dataset.sub || "up",
    inMode: RMB.curInMode?.(),
    storyTab: document.querySelector("#storyView")?.dataset.sub || null,
  };
}

function apply(parsed) {
  const lg = toLegacy(parsed);
  applying = true;
  try {
    if (lg.action === "settings") { document.querySelector("#settingsBtn")?.click(); return; }
    if (lg.view && document.body.dataset.view !== lg.view) RMB.setView?.(lg.view);
    if (lg.sub) RMB.toolsSub?.(lg.sub);
    if (lg.inModes && !lg.inModes.includes(RMB.curInMode?.())) RMB.setInMode?.(lg.inModes[0]);
    if (lg.storyTab) RMB.storySub?.(lg.storyTab);
  } finally { applying = false; }
  current = parsed;
  store.transaction(() => {
    store.set("session.route", { path: parsed.path, tab: parsed.tab, group: parsed.route.group });
    if (parsed.query.p) store.set("session.projectId", parsed.query.p);
  });
}

// ผู้ใช้กดแท็บ/เมนู/คีย์ลัดเดิม → hash ตาม (replaceState: ไม่เพิ่มประวัติ Back ทุกคลิก)
function sync() {
  if (applying) return;
  const want = fromLegacy(legacyState());
  const next = parse(format(want.path, { tab: want.tab }));
  if (current && sameLegacy(current, next)) return;
  current = next;
  const query = store.get("session.projectId") ? { p: store.get("session.projectId") } : {};
  history.replaceState(history.state, "", format(next.path, { tab: next.tab, query }));
  store.set("session.route", { path: next.path, tab: next.tab, group: next.route.group });
}

function go(path, opts = {}) {
  const hash = format(path, opts);
  if (location.hash === hash) apply(parse(hash));
  else location.hash = hash;
}

if (isV3) {
  window.addEventListener("hashchange", () => apply(parse(location.hash)));
  const prevView = RMB.onView;
  RMB.onView = (v, prev) => { prevView?.(v, prev); queueMicrotask(sync); };
  const prevIn = RMB.setInMode;
  if (prevIn) RMB.setInMode = (k) => { prevIn(k); queueMicrotask(sync); };
  const story = document.querySelector("#storyView");
  const mo = new MutationObserver(() => queueMicrotask(sync));
  mo.observe(document.body, { attributes: true, attributeFilter: ["data-view", "data-sub"] });
  if (story) mo.observe(story, { attributes: true, attributeFilter: ["data-sub"] });
  if (location.hash.startsWith("#/")) apply(parse(location.hash));
  else sync();
}

// ---------------- สวิตช์ v3 / Classic ใน ⚙ ตั้งค่า ----------------
const uiBtn = document.querySelector("#uiToggle");
if (uiBtn) {
  const label = document.querySelector("#uiState");
  if (label) label.textContent = isV3 ? "v3" : "Classic";
  uiBtn.onclick = () => {
    localStorage.rmbUi = isV3 ? "classic" : "v3";
    const u = new URL(location.href);
    u.searchParams.delete("ui");
    if (isV3) u.hash = "";
    if (u.toString() === location.href) location.reload();
    else location.replace(u.toString());
  };
}

// ---------------- P1 Shell: แถบบน + เมนูซ้าย 6 หมวด + แถบล่างมือถือ + ป้ายเชื่อมต่อ + Ctrl/⌘ K (เฉพาะโหมด v3) ----------------
let shell = null;
if (isV3) {
  try { shell = mountShell({ store, routes: ROUTES, groups: GROUPS, go, format, RMB }); }
  catch (e) { console.error("[rmb v3] shell", e); }
}
// ---------------- P2 Workspace: หัวหน้าแต่ละหมวด + แถบผลงานแยกตามหมวด (เฉพาะโหมด v3) ----------------
let workspace = null;
if (isV3) {
  try { workspace = mountWorkspace({ store, routes: ROUTES, go, RMB }); }
  catch (e) { console.error("[rmb v3] workspace", e); }
}
// ---------------- P3 Command Center: กล่องรออนุมัติ + การ์ดโปรเจกต์ + คิวงาน บนหน้า Home (เฉพาะโหมด v3) ----------------
let home = null;
if (isV3) {
  try { home = mountHome({ store, go, RMB, shell }); }
  catch (e) { console.error("[rmb v3] home", e); }
}
// ---------------- P4 Drama Timeline Editor: #/production/drama/timeline (เฉพาะโหมด v3) ----------------
let drama = null;
if (isV3) {
  try { drama = mountDrama({ store, RMB }); }
  catch (e) { console.error("[rmb v3] drama", e); }
}

// ---------------- P5 คลัง Asset: #/create/assets (เฉพาะโหมด v3) ----------------
let assets = null;
if (isV3) {
  try { assets = mountAssets({ store, RMB }); }
  catch (e) { console.error("[rmb v3] assets", e); }
}

// ---------------- P6.5 Clone Mode (Auto-Slice V2V): #/create/clone (เฉพาะโหมด v3) ----------------
let clone = null;
if (isV3) {
  try { clone = mountClone({ store, RMB }); }
  catch (e) { console.error("[rmb v3] clone", e); }
}

// ---------------- P6.7 Before / After Pro: #/enhance/compare (เฉพาะโหมด v3) ----------------
let compare = null;
if (isV3) {
  try { compare = mountCompare({ store, RMB }); }
  catch (e) { console.error("[rmb v3] compare", e); }
}

// ---------------- v2.30 Studio 2 คอลัมน์: หน้า Video / Image (เฉพาะโหมด v3) ----------------
let ws2 = null;
if (isV3) {
  try { ws2 = mountWs2({ store, RMB }); }
  catch (e) { console.error("[rmb v3] ws2", e); }
}
// ---------------- v2.32 ลบ 2 ทางเลือก + Undo 5 วิ (เฉพาะโหมด v3) ----------------
let del = null;
if (isV3) {
  try { del = mountDelete({ store, RMB }); }
  catch (e) { console.error("[rmb v3] delete", e); }
}

// ---------------- v2.33 Drama / Storyboard Board 2 คอลัมน์: #/production/drama/board (เฉพาะโหมด v3) ----------------
let board = null;
if (isV3) {
  try { board = mountBoard({ store, RMB }); }
  catch (e) { console.error("[rmb v3] board", e); }
}
// ---------------- v2.34 🎭 Face Swap (ComfyUI-ReActor): #/create/faceswap (เฉพาะโหมด v3) ----------------
let faceswap = null;
if (isV3) {
  try { faceswap = mountFaceSwap({ store, RMB }); }
  catch (e) { console.error("[rmb v3] faceswap", e); }
}

RMB.v3 = { store, routes: ROUTES, groups: GROUPS, parse, format, go, shell, workspace, home, drama, assets, clone, compare, ws2, del, board, faceswap, active: isV3, isLeader: () => leader, ready: true };
html.dataset.v3Ready = "1";
