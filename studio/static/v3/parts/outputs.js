// RMB Studio v3 · P2 แถบผลงานแยกตามหมวด (Category-scoped output strip)
// ฟังก์ชันในไฟล์นี้ไม่แตะ DOM (ทดสอบด้วย node ได้) · ผูกกับหน้าเว็บใน ../workspace.js
// ข้อมูลมาจาก slice jobs ของ Store (/api/jobs ที่ดึงอยู่แล้วทุก 10 วิ ไม่ยิงเพิ่ม)

// โหมดของงาน (job.mode จาก preset ใน models_registry.yaml / "upscale" / "cpp3d") → หมวดผลงาน
const NON_VIDEO = new Set(["image", "upscale", "cpp3d"]);

// หมวดของแต่ละหน้า: test(job) เลือกงานที่เกี่ยวข้อง · route ที่ไม่มีในนี้ไม่แสดงแถบ
export const WORKSPACES = {
  "create/video": { cat: "create", kind: "video", test: (j) => !NON_VIDEO.has(j.mode) && !j.pipeline_id },
  "create/image": { cat: "create", kind: "image", test: (j) => j.mode === "image" },
  "enhance/upscale": { cat: "enhance", kind: "upscale", test: (j) => j.mode === "upscale" },
  "enhance/compare": { cat: "enhance", kind: "upscale", test: (j) => j.mode === "upscale" },
  "production/3d": { cat: "production", kind: "3d", test: (j) => j.mode === "cpp3d" },
  "automate/flow": { cat: "automate", kind: "flow", test: (j) => !!j.pipeline_id },
};

// โหมดอินพุตเดิมของ Workstation ที่แต่ละหน้าใช้ (หน้า Video ไม่โชว์ Prompt → Image · หน้า Image โชว์แค่ p2i)
export const IN_MODES = {
  "create/video": ["t2v", "i2v", "i2s", "v2x", "fl2v"],
  "create/image": ["p2i"],
};

// ชื่อสั้นของ source (ตรงกับส่วน {source} ของชื่อไฟล์ใหม่ใน P6)
const SOURCE = { ref2va: "i2v", ref2v: "i2v", i2v: "i2v", i2va: "i2v", t2v: "t2v", t2va: "t2v", fl2v: "fl2v", fl2va: "fl2v",
  v2v: "v2v", image: "img", cpp3d: "3d" };
const UP_SHORT = { seedvr2: "sv2", flashvsr: "fvsr", seedvr2_flashvsr: "sv2-fvsr", ultrasharp: "usharp", relayvsr: "rvsr", smart: "smart" };

export function sourceOf(job) {
  if (job.mode === "upscale") return "up" + (job.upscale ? "-" + (UP_SHORT[job.upscale] || job.upscale) : "");
  return SOURCE[job.mode] || String(job.mode || "?").toLowerCase();
}

// 480p / 720p / 1080p / 2K / 4K จากขนาดในชื่อไฟล์ (…_864x480.mp4) หรือ aspect_wh ของงาน
export function resOf(name, wh) {
  const m = /(\d{3,4})x(\d{3,4})(?!.*\d{3,4}x\d{3,4})/.exec(String(name || ""));
  const [w, h] = m ? [+m[1], +m[2]] : Array.isArray(wh) && wh[0] ? wh : [0, 0];
  const s = Math.min(w, h);
  if (!s) return null;
  if (s <= 540) return "480p";
  if (s <= 800) return "720p";
  if (s <= 1200) return "1080p";
  if (s <= 1600) return "2K";
  return "4K";
}

// P6 ชื่อไฟล์แบบมีโครงสร้าง {YYYYMMDD}_{project}_{source}_{res}_{take}_{id}.ext (ตรงกับ naming.parse_structured)
const STRUCT = /^(\d{8})_(.+)_([a-z0-9][a-z0-9-]*)_(\d{3,4}p|\d[Kk]|na)_([A-Z]{1,2}|full|\d{1,3})_([0-9a-f]{6})(\.[A-Za-z0-9]+)$/;
export function structOf(name) {
  const m = STRUCT.exec(String(name || "").split("/").pop());
  return m ? { date: m[1], project: m[2], source: m[3], res: m[4], take: m[5], id: m[6], ext: m[7] } : null;
}

const relOf = (f) => (!f ? null : typeof f === "string" ? f : [f.subfolder, f.filename].filter(Boolean).join("/"));
export const urlOf = (rel) => (rel ? "api/outputs/" + rel.split("/").map(encodeURIComponent).join("/") : "");
export const isImage = (rel) => /\.(png|jpe?g|webp)$/i.test(rel || "");

// งานทั้งหมดใน Store → การ์ดของหน้า path (ใหม่สุดก่อน, ไม่เกิน limit)
// การ์ด = ผลงานหนึ่งไฟล์ (ใช้ไฟล์อัปสเกลถ้ามี) หรือการ์ดสถานะของงานที่ยังไม่มีไฟล์ (รอคิว / กำลังทำ / ล้ม)
export function outputsFor(path, jobs, limit = 18) {
  const ws = WORKSPACES[path];
  if (!ws || !jobs) return [];
  const out = [];
  for (const id of jobs.order || []) {
    const j = jobs.byId?.[id];
    if (!j || !ws.test(j)) continue;
    const src = sourceOf(j);
    const results = (j.results || []).filter((r) => r && (r.file || r.upscaled));
    if (!results.length) {
      if (["queued", "running", "error", "stopped"].includes(j.status)) {
        out.push({ key: `${id}:job`, job: id, status: j.status, progress: j.progress || 0, name: j.name, src,
          res: resOf(null, j.aspect_wh), rel: null, url: "", img: false, error: j.error || null });
      }
    } else {
      for (const r of results.slice().reverse()) {
        const rel = relOf(r.upscaled) || relOf(r.file), st = structOf(rel);
        out.push({ key: `${id}:${r.shot}:${rel}`, job: id, status: r.upscaled ? "upscaled" : "done", name: j.name,
          src: st ? st.source : r.upscaled && j.mode !== "upscale" ? `${src}+up` : src,
          res: st && st.res !== "na" ? st.res : resOf(rel, r.upscaled ? null : j.aspect_wh),
          take: (st ? st.take : null) || r.take || null, shot: r.shot ?? null, rel, url: urlOf(rel), img: isImage(rel), seed: r.seed ?? null });
      }
    }
    if (out.length >= limit) break;
  }
  return out.slice(0, limit);
}

// ป้ายนับสั้น ๆ สำหรับหัวแถบ: { total, running, failed }
export function countsFor(path, jobs) {
  const ws = WORKSPACES[path];
  const c = { total: 0, running: 0, failed: 0 };
  if (!ws || !jobs) return c;
  for (const id of jobs.order || []) {
    const j = jobs.byId?.[id];
    if (!j || !ws.test(j)) continue;
    c.total++;
    if (j.status === "running" || j.status === "queued") c.running++;
    if (j.status === "error") c.failed++;
  }
  return c;
}
