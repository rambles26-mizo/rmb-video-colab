// RMB Studio v3 · P0 Router: hash route (#/create/video?p=<project_id>) ↔ หน้าเดิม (setView / toolsSub / setInMode / storySub)
// P0 ยังไม่มีหน้าใหม่: ทุก route ชี้ไปหน้าเดิม เพื่อให้ลิงก์/ปุ่มของ v3 ใช้ได้ทันที และ Alt+Q/W/E/R/D/H เดิมยังทำงาน
// ฟังก์ชันในไฟล์นี้ไม่แตะ DOM (ทดสอบได้ด้วย node) · ผูกกับหน้าเว็บใน boot.js

// group = หมวดของเมนูซ้าย v3 (สีจาก --c-<group>) · legacy = หน้าที่เปิดจริง · icon = ชื่อไอคอนใน icons.js
// studio = id ใน config/studios.yaml (ใช้สถานะ soon / ลิงก์ภายนอก / ไฟ Colab แยก จากไฟล์ YAML เดิม)
export const ROUTES = [
  { path: "home", icon: "house", studio: "home", group: "home", label: "Command Center", legacy: { view: "home" } },
  { path: "create/video", icon: "video", studio: "video", group: "create", label: "Video Studio", legacy: { view: "studio", inModes: ["i2v", "t2v", "fl2v", "v2x", "i2s"] } },
  { path: "create/image", icon: "photo", studio: "image", group: "create", label: "Image Studio", legacy: { view: "studio", inModes: ["p2i"] } },
  { path: "create/edit", icon: "pencil", studio: "image_edit", group: "create", label: "Image Edit", soon: true, legacy: { view: "home" } },
  { path: "create/clone", icon: "scissors", group: "create", label: "Clone Mode", legacy: { view: "story", storyTab: "chars" } },
  { path: "create/faceswap", icon: "person", group: "create", label: "Face Swap", legacy: { view: "tools", sub: "up" } },
  { path: "create/assets", icon: "person", group: "create", label: "Clone & Assets", legacy: { view: "story", storyTab: "chars" } },
  { path: "enhance/upscale", icon: "diamond", studio: "enhance", group: "enhance", label: "Upscale", legacy: { view: "tools", sub: "up" } },
  { path: "enhance/compare", icon: "arrows", group: "enhance", label: "Before / After", legacy: { view: "tools", sub: "up" } },
  { path: "production/drama", icon: "film", studio: "drama", group: "production", label: "Drama / Storyboard", param: "tab",
    tabs: ["board", "script", "chars", "scenes", "shots", "timeline", "all"], legacy: { view: "story" } },
  { path: "production/mv", icon: "mic", group: "production", label: "MV / Concert", legacy: { view: "story", storyTab: "chars" } },
  { path: "production/music", icon: "music", studio: "music", group: "production", label: "Music Studio", legacy: { view: "home", studio: "music" } },
  { path: "production/3d", icon: "cube", studio: "cpp3d", group: "production", label: "3D Scene", legacy: { view: "tools", sub: "c3" } },
  { path: "production/gallery", icon: "folder", studio: "gallery", group: "production", label: "Gallery", legacy: { view: "gallery" } },
  { path: "automate/flow", icon: "play", group: "automate", label: "Automate Flow", legacy: { view: "tools", sub: "pf" } },
  { path: "automate/queue", icon: "cycle", group: "automate", label: "AutoFlow Queue", legacy: { view: "dashboard" } },
  { path: "system/telemetry", icon: "chart", group: "system", label: "Telemetry & CU", legacy: { view: "dashboard" } },
  { path: "system/models", icon: "grid", studio: "flow", group: "system", label: "Models", legacy: { view: "dashboard" } },
  { path: "system/logs", icon: "doc", group: "system", label: "Live Log", legacy: { view: "dashboard" } },
  { path: "system/settings", icon: "gear", group: "system", label: "Settings", legacy: { action: "settings" } },
];

export const GROUPS = ["home", "create", "enhance", "production", "automate", "system"];
export const DEFAULT_PATH = "home";

// "#/production/drama/shots?p=20261218_mv01" → { path, route, tab, query }
export function parse(hash) {
  const raw = String(hash || "").replace(/^#?\/?/, "");
  const [pathPart, qs = ""] = raw.split("?");
  const parts = pathPart.split("/").filter(Boolean).map((s) => decodeURIComponent(s));
  const query = {};
  for (const kv of qs.split("&").filter(Boolean)) {
    const i = kv.indexOf("=");
    const k = decodeURIComponent(i < 0 ? kv : kv.slice(0, i));
    query[k] = i < 0 ? "" : decodeURIComponent(kv.slice(i + 1).replace(/\+/g, " "));
  }
  // จับ route ที่ยาวที่สุดที่ตรง (production/drama/shots → production/drama + tab shots)
  for (let n = parts.length; n > 0; n--) {
    const p = parts.slice(0, n).join("/");
    const route = ROUTES.find((r) => r.path === p);
    if (!route) continue;
    const rest = parts.slice(n);
    const tab = route.param && rest[0] && route.tabs?.includes(rest[0]) ? rest[0] : null;
    return { path: p, route, tab, query, known: rest.length === 0 || !!tab };
  }
  const route = ROUTES.find((r) => r.path === DEFAULT_PATH);
  return { path: DEFAULT_PATH, route, tab: null, query, known: parts.length === 0 };
}

export function format(path, { tab = null, query = {} } = {}) {
  const segs = [path, tab].filter(Boolean).map((s) => s.split("/").map(encodeURIComponent).join("/"));
  const qs = Object.entries(query).filter(([, v]) => v != null && v !== "")
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");
  return `#/${segs.join("/")}${qs ? "?" + qs : ""}`;
}

// route → สิ่งที่ต้องทำกับหน้าเดิม
export function toLegacy(parsed) {
  const lg = { ...parsed.route.legacy };
  if (parsed.route.path === "production/drama" && parsed.tab) lg.storyTab = parsed.tab;
  return lg;
}

// สถานะหน้าเดิม → path ของ v3 (ใช้ตอนผู้ใช้กดแท็บเดิม/คีย์ลัด ให้ hash ตามทัน)
export function fromLegacy({ view, sub, inMode, storyTab } = {}) {
  switch (view) {
    case "home": return { path: "home" };
    case "studio": return { path: inMode === "p2i" ? "create/image" : "create/video" };
    case "story": return { path: "production/drama", tab: storyTab || null };
    case "tools": return { path: sub === "c3" ? "production/3d" : sub === "pf" ? "automate/flow" : "enhance/upscale" };
    case "gallery": return { path: "production/gallery" };
    case "dashboard": return { path: "system/telemetry" };
    default: return { path: DEFAULT_PATH };
  }
}

// สอง route เปิดหน้าเดิมหน้าเดียวกันหรือไม่ (กัน hash เด้งกลับ เช่น system/models กับ system/telemetry = dashboard ทั้งคู่)
export function sameLegacy(a, b) {
  const x = toLegacy(a), y = toLegacy(b);
  return x.view === y.view && (x.sub || null) === (y.sub || null) && (x.storyTab || null) === (y.storyTab || null)
    && (x.action || null) === (y.action || null)
    && (x.view !== "studio" || (x.inModes || []).join() === (y.inModes || []).join());
}
