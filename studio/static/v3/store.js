// RMB Studio v3 · P0 Store: state กลางก้อนเดียวให้ทุกหน้าอ่าน (หน้าไม่ fetch เอง)
// get(path) / set(path, value) / patch(path, obj) / subscribe(path, fn) / select(fn)
// path = "system.vram" แบบจุด · subscribe ได้ยินเมื่อ path นั้น ตัวแม่ หรือตัวลูกเปลี่ยน
// ไม่มี dependency และไม่ต้อง build (ES module ธรรมดา)

const SLICES = () => ({
  session: { ui: "classic", lang: "th", theme: "dark", sideMini: false, route: null, projectId: null },
  system: { ok: null, gpu: null, vram: null, ram: null, disk: null, comfy: null, render: null, at: 0 },
  cu: { rate: null, usedToday: null, balance: null, at: 0 },
  jobs: { byId: {}, order: [], running: null, at: 0 },
  projects: { byId: {}, order: [], at: 0 },
  assets: { items: [], at: 0 },
  studios: { items: [], groups: [], at: 0 },
  logs: { lines: [], max: 500 },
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
