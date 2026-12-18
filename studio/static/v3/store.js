// RMB Studio v3 · P0 Store: state กลางก้อนเดียวให้ทุกหน้าอ่าน (หน้าไม่ fetch เอง)
// get(path) / set(path, value) / patch(path, obj) / subscribe(path, fn) / select(fn)
// path = "system.vram" แบบจุด · subscribe ได้ยินเมื่อ path นั้น ตัวแม่ หรือตัวลูกเปลี่ยน
// ไม่มี dependency และไม่ต้อง build (ES module ธรรมดา)

const SLICES = () => ({
  session: { ui: "classic", lang: "th", theme: "dark", sideMini: false, route: null, projectId: null },
  system: { ok: null, gpu: null, vram: null, ram: null, disk: null, comfy: null, render: null, at: 0 },
  cu: { rate: null, usedToday: null, balance: null, at: 0 },
  jobs: { byId: {}, order: [], running: null, at: 0 },
  projects: { list: [], at: 0 },
  assets: { items: [], at: 0 },
  studios: { items: [], groups: [], at: 0 },
  logs: { lines: [], max: 500 },
  overview: { pipelines: [], autoflow: null, jobs: null, at: 0 },   // P3 GET /api/overview
});

const split = (path) => (path ? String(path).split(".").filter(Boolean) : []);
const related = (a, b) => a === b || a.startsWith(b + ".") || b.startsWith(a + ".") || a === "" || b === "";

export function createStore(initial) {
  const state = initial || SLICES();
  const subs = new Map(); // path → Set<fn>
  let batch = null;

  function get(path) {
    let o = state;
    for (const k of split(path)) {
      if (o == null) return undefined;
      o = o[k];
    }
    return o;
  }

  function notify(changed) {
    if (batch) { batch.add(changed); return; }
    for (const [p, fns] of subs) {
      if (!related(p, changed)) continue;
      const v = get(p);
      fns.forEach((fn) => { try { fn(v, changed); } catch (e) { console.error("[rmb store]", p, e); } });
    }
  }

  function set(path, value) {
    const keys = split(path);
    if (!keys.length) throw new Error("store.set: ต้องระบุ path");
    let o = state;
    for (const k of keys.slice(0, -1)) {
      if (o[k] == null || typeof o[k] !== "object") o[k] = {};
      o = o[k];
    }
    const last = keys.at(-1);
    if (Object.is(o[last], value)) return false;
    o[last] = value;
    notify(keys.join("."));
    return true;
  }

  // รวมฟิลด์เข้า object เดิม (เปลี่ยนเฉพาะฟิลด์ที่ค่าไม่เท่าเดิม) แจ้งครั้งเดียว
  function patch(path, obj) {
    const cur = get(path);
    const base = cur && typeof cur === "object" ? cur : {};
    let changed = false;
    for (const [k, v] of Object.entries(obj || {})) {
      if (!Object.is(base[k], v)) { base[k] = v; changed = true; }
    }
    if (cur !== base) { set(path, base); return true; }
    if (changed) notify(split(path).join("."));
    return changed;
  }

  function subscribe(path, fn, { now = false } = {}) {
    const p = split(path).join(".");
    if (!subs.has(p)) subs.set(p, new Set());
    subs.get(p).add(fn);
    if (now) fn(get(p), p);
    return () => subs.get(p)?.delete(fn);
  }

  // ค่าที่คำนวณจาก state ทั้งก้อน เรียก fn เฉพาะเมื่อผลลัพธ์เปลี่ยน (เทียบแบบ JSON)
  function select(compute, fn) {
    let last = JSON.stringify(compute(state));
    fn(JSON.parse(last));
    return subscribe("", () => {
      const next = JSON.stringify(compute(state));
      if (next !== last) { last = next; fn(JSON.parse(next)); }
    });
  }

  // เปลี่ยนหลายค่าแล้วแจ้งทีเดียว
  function transaction(work) {
    const outer = batch;
    batch = batch || new Set();
    try { work(); } finally {
      if (!outer) { const list = [...batch]; batch = null; list.forEach(notify); }
    }
  }

  return { state, get, set, patch, subscribe, select, transaction };
}

// ---------------- ตัวช่วยแปลงข้อมูลจาก API เดิม (ไม่มี endpoint ใหม่ใน P0) ----------------

// ระดับสถานะของจุดไฟ: VRAM/RAM > 90% = crit, > 70% = warn
export function levelOf(ratio) {
  if (ratio == null || Number.isNaN(ratio)) return "off";
  return ratio > 0.9 ? "crit" : ratio > 0.7 ? "warn" : "good";
}

// /api/system-status หรือ m.status จาก /ws/live (server.system_status) → slice system
//   gpu: {available, vram_used_gb, vram_total_gb} · system: {ram_percent, disk_free_gb} · drive: {free_gb}
//   comfy: {online} · busy: {rendering, queued} · cu: cu_brief
export function systemFromStatus(st) {
  if (!st) return { ok: false, gpu: "crit", comfy: "crit", vram: "off", ram: "off", disk: "off", at: Date.now() };
  const g = st.gpu || {};
  const sys = st.system || {};
  const vramRatio = g.vram_total_gb ? g.vram_used_gb / g.vram_total_gb : null;
  const ramRatio = sys.ram_percent != null ? sys.ram_percent / 100 : null;
  const freeGb = st.drive?.free_gb ?? sys.disk_free_gb ?? null;
  const online = st.comfy?.online;
  const busy = !!st.busy?.rendering;
  return {
    ok: true,
    gpu: online === false ? "crit" : busy ? "busy" : g.available === false ? "off" : online ? "good" : "off",
    vram: levelOf(vramRatio), vramRatio,
    ram: levelOf(ramRatio), ramRatio,
    disk: freeGb == null ? "off" : freeGb < 5 ? "crit" : freeGb < 15 ? "warn" : "good", freeGb,
    comfy: online === false ? "crit" : online ? "good" : "off",
    queued: st.busy?.queued ?? 0,
    af: ({ ok: "good", warn: "warn", bad: "crit", unset: "off" })[st.autoflow?.state] || "off",
    afText: st.autoflow?.text || "",
    gpuName: g.name || null, vramUsed: g.vram_used_gb ?? null, vramTotal: g.vram_total_gb ?? null,
    ramPct: sys.ram_percent ?? null,
    render: st.render || null,
    at: Date.now(),
  };
}

// /api/jobs → slice jobs (รับได้ทั้ง {jobs:[…]} และ […])
export function jobsFromList(data) {
  const list = Array.isArray(data) ? data : data?.jobs || [];
  const byId = {};
  const order = [];
  let running = null;
  for (const j of list) {
    const id = j.id || j.job_id;
    if (!id) continue;
    byId[id] = j;
    order.push(id);
    if (!running && (j.status === "running" || j.status === "rendering")) running = id;
  }
  return { byId, order, running, at: Date.now() };
}

// ---------------- โปรเจกต์ + ขั้นที่ 1–5 (P1: จาก /api/pipeline, /api/autoflow และ Storyboard ในหน้า · P3 ย้ายไป /api/overview) ----------------
// step: 1 วางแผน · 2 ภาพ/เสียงอ้างอิง · 3 ตัวร่าง · 4 อัพสเกล · 5 ไฟล์จบ
// state: active (กำลังทำ) · wait (รอคุณตรวจ) · fail · done · idle

// Automate Flow (job_manifest.json): status + จำนวนช็อตตามสถานะ (pipeline_manifest.progress)
export function stepOfPipeline(p) {
  const s = p?.progress?.states || {};
  const n = (k) => s[k] || 0;
  const byShots = n("upscaled") + n("upscaling") > 0 ? 4 : n("draft_done") + n("approved") + n("draft_running") > 0 ? 3 : 2;
  switch (p?.status) {
    case "queued": return { step: 1, state: "idle" };
    case "importing": return { step: 2, state: "active" };
    case "drafting": return { step: 3, state: "active" };
    case "awaiting_approval": return { step: 3, state: "wait" };
    case "upscaling": return { step: 4, state: "active" };
    case "concatenating": return { step: 5, state: "active" };
    case "done": return { step: 5, state: "done" };
    case "failed": case "cancelled": case "invalid": return { step: byShots, state: "fail" };
    default: return { step: 1, state: "idle" };
  }
}

// Storyboard ในหน้า (Manual): shots = [{hasPrompt, hasDraft, hasUp, approved}]
export function stepOfManual(shots) {
  const live = (shots || []).filter((x) => x.hasPrompt);
  if (!live.length) return { step: 1, state: "active" };
  if (live.some((x) => x.hasUp)) return { step: 4, state: live.every((x) => x.hasUp) ? "done" : "active" };
  if (live.some((x) => x.hasDraft)) return { step: 3, state: live.every((x) => x.hasDraft) && !live.every((x) => x.approved) ? "wait" : "active" };
  return { step: 2, state: "active" };
}

// รวมทุกแหล่งเป็นรายการเดียว เรียงที่กำลังทำ/รอคุณก่อน แล้วตามเวลาล่าสุด
// afProjects (P3) = โปรเจกต์ AutoFlow จาก GET /api/overview (stage จริงจาก manifest.json บน Drive → step / state จากหลังบ้าน)
export function projectsFrom({ pipelines = [], autoflow = null, manual = null, afProjects = null } = {}) {
  const out = [];
  for (const p of pipelines) {
    if (!p?.pipeline_id) continue;
    const tot = p.progress?.total || 0;
    const st = p.progress?.states || {};
    out.push({ id: `pf:${p.pipeline_id}`, ref: p.pipeline_id, source: "pipeline", title: p.title || p.pipeline_id, status: p.status,
      ...stepOfPipeline(p), shots: { total: tot, done: (st.upscaled || 0) + (st.approved || 0), failed: st.failed || 0 },
      running: !!p.running, updated: Date.parse(p.updated_at || "") || 0 });
  }
  const cur = autoflow?.current?.project_id;
  if (Array.isArray(afProjects) && afProjects.length) {
    for (const p of afProjects) {
      if (!p?.project_id) continue;
      const st = p.shots?.states || {};
      out.push({ id: `af:${p.project_id}`, ref: p.project_id, source: "autoflow", title: p.title || p.project_id, status: p.stage,
        step: p.step || 1, state: p.state || "idle", gate: p.gate || null,
        shots: { total: p.shots?.total || 0, done: st.done || 0, failed: st.failed || 0, review: st.review || 0 },
        running: p.project_id === cur, updated: Date.parse(p.updated_at || "") || 0 });
    }
  } else if (cur) {
    out.push({ id: `af:${cur}`, ref: cur, source: "autoflow", title: cur, status: autoflow.state, step: 3,
      state: "active", shots: null, running: true, updated: Date.now() });
  }
  if (manual && manual.shots?.some((x) => x.hasPrompt)) {
    const live = manual.shots.filter((x) => x.hasPrompt);
    out.push({ id: `mn:${manual.name || "story"}`, ref: manual.name || "story", source: "manual", title: manual.name || "story",
      status: "manual", ...stepOfManual(manual.shots),
      shots: { total: live.length, done: live.filter((x) => x.approved).length, failed: 0 }, running: false, updated: 0 });
  }
  const rank = (p) => (p.state === "wait" ? 0 : p.state === "active" || p.running ? 1 : p.state === "fail" ? 2 : 3);
  out.sort((a, b) => rank(a) - rank(b) || b.updated - a.updated);
  return out;
}

// ปุ่มขั้นในแถบบน → หน้าที่ควรเปิด
export function stepRoute(project, step) {
  if (!project) return { path: ["production/drama", "production/drama", "production/drama", "enhance/upscale", "production/drama"].at(step - 1),
    tab: ["script", "chars", "shots", null, "timeline"].at(step - 1) };
  if (project.source === "pipeline") return { path: "automate/flow" };
  if (project.source === "autoflow") return { path: "automate/queue" };
  return stepRoute(null, step);
}
