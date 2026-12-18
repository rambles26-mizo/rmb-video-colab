// RMB Studio · v2.11 ไอคอนเส้นบาง (Line Icons สไตล์ Modern iOS) แทน emoji ที่อยู่คู่กับปุ่ม/ฟังก์ชัน/คำอธิบาย
// วาดเองทั้งหมด (viewBox 24, stroke 1.6, ปลายมน) ไม่ใช้ไฟล์ของ Apple · ไม่แก้ HTML/id เดิม:
// แทนอักขระ emoji ในข้อความของปุ่ม หัวการ์ด เมนู ป้าย ตอนโหลด และทุกครั้งที่ข้อความเปลี่ยน (MutationObserver)
// ไม่แตะช่องพิมพ์ (textarea/input/select), log, code · ปิดได้: localStorage.rmbIcons = "emoji" แล้วรีโหลด
// v3 P0: เมื่อเปิดโหมด v3 (<html class="ui-v3">) ไอคอนเป็นแบบ 2 โทน (duotone) · Classic เหมือนเดิม
"use strict";
(() => {
  if (localStorage.rmbIcons === "emoji") return;
  const P = (d) => `<path d="${d}"/>`;
  const C = (cx, cy, r) => `<circle cx="${cx}" cy="${cy}" r="${r}"/>`;
  const R = (x, y, w, h, rx = 2) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}"/>`;
  const I = {
    sparkles: P("M11 3.5l1.5 4.2 4.2 1.5-4.2 1.5L11 14.9l-1.5-4.2-4.2-1.5 4.2-1.5z") + P("M18 13.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z") + P("M5.5 15.5l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6z"),
    warning: P("M10.3 4.4L2.8 17.4A2 2 0 0 0 4.5 20.4h15a2 2 0 0 0 1.7-3L13.7 4.4a2 2 0 0 0-3.4 0z") + P("M12 9.5v4.2") + P("M12 17.1v.1"),
    xmark: P("M6.5 6.5l11 11M17.5 6.5l-11 11"),
    xcircle: C(12, 12, 8.8) + P("M9.2 9.2l5.6 5.6M14.8 9.2l-5.6 5.6"),
    check: P("M5 12.5l4.5 4.5L19 7.5"),
    checkcircle: C(12, 12, 8.8) + P("M8.2 12.4l2.6 2.6 5-5.2"),
    clapper: P("M3.8 10h16.4v8.3a1.7 1.7 0 0 1-1.7 1.7H5.5a1.7 1.7 0 0 1-1.7-1.7z") + P("M3.8 10l-.5-2.7a1.6 1.6 0 0 1 1.3-1.9l13.5-2.5a1.6 1.6 0 0 1 1.9 1.3l.5 2.8z") + P("M8.3 4.9l1.9 3.6M13.4 4l1.9 3.6"),
    video: R(2.8, 7, 12.6, 10, 2) + P("M15.4 10.4l5.3-3v9.2l-5.3-3"),
    play: P("M8 5.6v12.8a.8.8 0 0 0 1.2.7l10-6.4a.8.8 0 0 0 0-1.4l-10-6.4A.8.8 0 0 0 8 5.6z"),
    pause: P("M8.5 6v12M15.5 6v12"),
    stop: R(6.5, 6.5, 11, 11, 2.2),
    trash: P("M4.5 7h15M9.5 7V4.8h5V7") + P("M6.5 7l.9 12.2A1.6 1.6 0 0 0 9 20.7h6a1.6 1.6 0 0 0 1.6-1.5L17.5 7") + P("M10.2 11v5.6M13.8 11v5.6"),
    photo: R(3, 4.5, 18, 15, 2.4) + C(15.5, 9, 1.6) + P("M3 16.5l5-5 4.2 4.2 2.6-2.6 6.2 6.2"),
    film: R(4, 3, 16, 18, 2.2) + P("M8 3v18M16 3v18M4 8h4M4 12h4M4 16h4M16 8h4M16 12h4M16 16h4"),
    bolt: P("M13.2 2.8L5.5 13.4h5.8l-1 7.8 7.7-10.6h-5.8z"),
    cube: P("M12 2.9l7.9 4.5v9.2L12 21.1l-7.9-4.5V7.4z") + P("M4.1 7.4L12 12l7.9-4.6M12 12v9.1"),
    hourglass: P("M6.5 3.2h11M6.5 20.8h11") + P("M7.6 3.2c0 4.6 4.4 5.9 4.4 8.8s-4.4 4.2-4.4 8.8M16.4 3.2c0 4.6-4.4 5.9-4.4 8.8s4.4 4.2 4.4 8.8"),
    arrows: P("M4 8.5h15M15.5 5l3.5 3.5-3.5 3.5") + P("M20 15.5H5M8.5 12L5 15.5 8.5 19"),
    folder: P("M3 7.4A1.6 1.6 0 0 1 4.6 5.8h4.3l2.1 2.1h8.4A1.6 1.6 0 0 1 21 9.5v8.1a1.6 1.6 0 0 1-1.6 1.6H4.6A1.6 1.6 0 0 1 3 17.6z"),
    disk: P("M5.2 3.8h10.9l4.1 4.1v11.1a1.2 1.2 0 0 1-1.2 1.2H5.2A1.2 1.2 0 0 1 4 19V5a1.2 1.2 0 0 1 1.2-1.2z") + P("M8 3.8v4.7h7V3.8M7.6 20.2v-6h8.8v6"),
    plus: P("M12 5v14M5 12h14"),
    gear: C(12, 12, 3) + P("M12 2.8l1.5 2.3 2.7-.6.6 2.7 2.3 1.5-1.3 2.4 1.3 2.4-2.3 1.5-.6 2.7-2.7-.6L12 21.2l-1.5-2.3-2.7.6-.6-2.7-2.3-1.5L6.2 12 4.9 9.6l2.3-1.5.6-2.7 2.7.6z"),
    refresh: P("M19.6 12.5a7.7 7.7 0 1 1-2.2-6.2") + P("M19.8 3.8v4.6h-4.6"),
    cycle: P("M4.2 11.4a7.9 7.9 0 0 1 13.5-5L20 8.6") + P("M20 3.9v4.7h-4.7") + P("M19.8 12.6a7.9 7.9 0 0 1-13.5 5L4 15.4") + P("M4 20.1v-4.7h4.7"),
    broom: P("M19.5 4.5l-7 7") + P("M12.5 11.5c-2.6-.8-5.3.5-6.4 3l-2.6 5.9 5.9-2.6c2.5-1.1 3.8-3.8 3.1-6.3z") + P("M7.5 15.3l1.2 1.2"),
    send: P("M20.8 3.2L3.4 10.4l6.9 2.7 2.7 6.9z") + P("M10.3 13.1l4.5-4.5"),
    doc: P("M7 3h6.8l5.2 5.2v11.6a1.2 1.2 0 0 1-1.2 1.2H7a1.2 1.2 0 0 1-1.2-1.2V4.2A1.2 1.2 0 0 1 7 3z") + P("M13.6 3v5.4H19M9 13h6M9 16.8h6"),
    person: C(12, 7.8, 3.6) + P("M4.8 20.2c.8-3.7 3.6-5.7 7.2-5.7s6.4 2 7.2 5.7"),
    diamond: P("M6.6 4h10.8l3.6 5-9 11-9-11z") + P("M3 9h18M9.6 4L12 9l2.4-5M12 9v11"),
    download: P("M12 4v11.5M7 10.8l5 4.7 5-4.7M5 20h14"),
    upload: P("M12 20V8.5M7 13.2l5-4.7 5 4.7M5 4h14"),
    flame: P("M12 21c-3.8 0-6.4-2.6-6.4-6 0-3.4 2.5-5.1 3.6-7.6.5 1.6 1.4 2.6 2.4 3 0-3 1.5-5.4 3.5-7 .4 3 4.5 5.3 4.5 11.1 0 3.9-3 6.5-7.6 6.5z"),
    copy: R(8.5, 8.5, 12, 12, 2.2) + P("M15.5 8.5V5.7a1.7 1.7 0 0 0-1.7-1.7H5.7A1.7 1.7 0 0 0 4 5.7v8.1a1.7 1.7 0 0 0 1.7 1.7h2.8"),
    music: P("M9 18V5.6l11-2.1v12.4M9 9.2l11-2.1") + C(6.5, 18, 2.5) + C(17.5, 15.9, 2.5),
    link: P("M10 14a4.2 4.2 0 0 0 6 0l3-3a4.2 4.2 0 0 0-6-6l-1 1") + P("M14 10a4.2 4.2 0 0 0-6 0l-3 3a4.2 4.2 0 0 0 6 6l1-1"),
    chart: P("M4 20h16M7.5 16.5v-5M12 16.5V6.5M16.5 16.5v-8"),
    scissors: C(6.2, 6.5, 2.6) + C(6.2, 17.5, 2.6) + P("M8.4 8L20 18.2M8.4 16L20 5.8"),
    timer: C(12, 13.2, 7.6) + P("M12 9.5v3.9l2.6 1.6M9.8 2.8h4.4"),
    forward: P("M4.5 6.2v11.6a.7.7 0 0 0 1.1.6l7.9-5.8a.7.7 0 0 0 0-1.2L5.6 5.6a.7.7 0 0 0-1.1.6z") + P("M19.5 5.5v13"),
    lock: R(5, 10.5, 14, 10, 2.4) + P("M8.2 10.5V7.8a3.8 3.8 0 0 1 7.6 0v2.7"),
    unlock: R(5, 10.5, 14, 10, 2.4) + P("M8.2 10.5V7.8a3.8 3.8 0 0 1 7.3-1.5"),
    camera: P("M4.2 7.8h3l1.6-2.6h6.4l1.6 2.6h3a1.2 1.2 0 0 1 1.2 1.2v9.2a1.2 1.2 0 0 1-1.2 1.2H4.2A1.2 1.2 0 0 1 3 18.2V9a1.2 1.2 0 0 1 1.2-1.2z") + C(12, 13.4, 3.4),
    eye: P("M2.6 12S6 5.6 12 5.6 21.4 12 21.4 12 18 18.4 12 18.4 2.6 12 2.6 12z") + C(12, 12, 3),
    house: P("M3.5 11.2L12 4l8.5 7.2") + P("M6 9.6V19a1 1 0 0 0 1 1h3.4v-5h3.2v5H17a1 1 0 0 0 1-1V9.6"),
    mic: R(9, 3, 6, 11.5, 3) + P("M5.6 11.2a6.4 6.4 0 0 0 12.8 0M12 17.6V21"),
    bubble: P("M4.5 5.5h15a1.5 1.5 0 0 1 1.5 1.5v8.5a1.5 1.5 0 0 1-1.5 1.5H10l-4.5 3.5V17h-1A1.5 1.5 0 0 1 3 15.5V7a1.5 1.5 0 0 1 1.5-1.5z") + P("M7.5 10h9M7.5 13h5.5"),
    cloud: P("M7.2 18.5a4.4 4.4 0 0 1-.5-8.8 5.9 5.9 0 0 1 11.4 1.5 3.7 3.7 0 0 1-.5 7.3z"),
    keyboard: R(2.6, 6, 18.8, 12, 2.4) + P("M6.5 10h.01M10 10h.01M14 10h.01M17.5 10h.01M7.5 14h9"),
    grid: R(4, 4, 7, 7, 1.8) + R(13, 4, 7, 7, 1.8) + R(4, 13, 7, 7, 1.8) + R(13, 13, 7, 7, 1.8),
    cpu: R(6, 6, 12, 12, 2.2) + R(9.5, 9.5, 5, 5, 1) + P("M9.5 3v3M14.5 3v3M9.5 18v3M14.5 18v3M3 9.5h3M3 14.5h3M18 9.5h3M18 14.5h3"),
    dice: R(4, 4, 16, 16, 3.2) + P("M8.5 8.5h.01M15.5 8.5h.01M12 12h.01M8.5 15.5h.01M15.5 15.5h.01"),
    palette: P("M12 3.2a8.8 8.8 0 1 0 0 17.6c1.1 0 1.8-.8 1.8-1.7 0-1.1-1-1.5-1-2.5 0-.9.8-1.7 1.7-1.7h2.3a4 4 0 0 0 4-4c0-4.3-3.9-7.7-8.8-7.7z") + P("M7.5 11.5h.01M10 7.5h.01M14.5 7.5h.01"),
    moon: P("M19.8 14.6A8 8 0 1 1 9.4 4.2a6.4 6.4 0 0 0 10.4 10.4z"),
    sun: C(12, 12, 4) + P("M12 2.8v1.8M12 19.4v1.8M2.8 12h1.8M19.4 12h1.8M5.5 5.5l1.3 1.3M17.2 17.2l1.3 1.3M5.5 18.5l1.3-1.3M17.2 6.8l1.3-1.3"),
    globe: C(12, 12, 8.8) + P("M3.2 12h17.6M12 3.2c2.4 2.5 3.6 5.4 3.6 8.8s-1.2 6.3-3.6 8.8c-2.4-2.5-3.6-5.4-3.6-8.8S9.6 5.7 12 3.2z"),
    pencil: P("M4.2 19.8l1-4.3L16.1 4.6a1.9 1.9 0 0 1 2.7 0l.6.6a1.9 1.9 0 0 1 0 2.7L8.5 18.8z") + P("M14.3 6.4l3.3 3.3"),
    compass: C(12, 12, 8.8) + P("M15.6 8.4l-2 5.2-5.2 2 2-5.2z"),
    speaker: P("M4 9.4h3.4L12 5.5v13L7.4 14.6H4z") + P("M15.5 9a4.2 4.2 0 0 1 0 6M18.2 6.4a7.8 7.8 0 0 1 0 11.2"),
    star: P("M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z"),
    expand: P("M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"),
    stethoscope: P("M6 3.5V9a4 4 0 0 0 8 0V3.5") + P("M10 13v1.5a5 5 0 0 0 10 0V13") + C(20, 11, 2),
    box: P("M3.5 7.5L12 3.5l8.5 4v9L12 20.5l-8.5-4z") + P("M3.5 7.5L12 11.5l8.5-4M12 11.5v9"),
    eyeoff: P("M3 3l18 18") + P("M10.6 5.7A9.6 9.6 0 0 1 12 5.6c6 0 9.4 6.4 9.4 6.4a16 16 0 0 1-2.6 3.4M6.5 7.2A15.4 15.4 0 0 0 2.6 12s3.4 6.4 9.4 6.4a9 9 0 0 0 4.2-1") + P("M9.9 9.9a3 3 0 0 0 4.2 4.2"),
    stopcircle: C(12, 12, 8.8) + P("M7.5 7.5l9 9"),
    list: P("M4.5 7h15M4.5 12h15M4.5 17h15"),
    sidebar: R(3, 4.5, 18, 15, 2.4) + P("M9 4.5v15"),
  };
  // emoji → ไอคอน (ตัวที่ไม่อยู่ในรายการคงเป็น emoji เดิม)
  const MAP = {
    "✨": "sparkles", "🪄": "sparkles", "⚠": "warning", "✕": "xmark", "✗": "xmark", "❌": "xcircle", "✅": "checkcircle", "✓": "check",
    "🎬": "clapper", "🎥": "video", "▶": "play", "⏸": "pause", "■": "stop", "🗑": "trash", "🖼": "photo", "🎞": "film", "⚡": "bolt",
    "🧊": "cube", "⏳": "hourglass", "⇆": "arrows", "↔": "arrows", "📁": "folder", "📂": "folder", "🗂": "folder", "💾": "disk",
    "＋": "plus", "⚙": "gear", "⟳": "refresh", "🔄": "refresh", "↻": "refresh", "↺": "refresh", "♻": "cycle", "🧹": "broom",
    "🚀": "send", "📜": "doc", "📄": "doc", "📝": "doc", "🧍": "person", "👤": "person", "💎": "diamond", "⬇": "download", "⤓": "download",
    "⬆": "upload", "🔥": "flame", "📋": "copy", "🎵": "music", "🔗": "link", "📊": "chart", "✂": "scissors", "⏱": "timer",
    "⏭": "forward", "🔒": "lock", "🔓": "unlock", "📸": "camera", "👁": "eye", "🙈": "eyeoff", "🏠": "house", "🎙": "mic", "💬": "bubble",
    "☁": "cloud", "⌨": "keyboard", "🧩": "grid", "🤖": "cpu", "🎲": "dice", "🎨": "palette", "🌙": "moon", "☀": "sun",
    "🌐": "globe", "✎": "pencil", "✏": "pencil", "🖌": "pencil", "🧭": "compass", "🔊": "speaker", "⭐": "star", "★": "star",
    "⛶": "expand", "🩺": "stethoscope", "📦": "box", "⛔": "stopcircle", "☰": "list", "⇤": "sidebar", "⇥": "sidebar",
  };
  const keys = Object.keys(MAP).sort((a, b) => b.length - a.length).map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const RE = new RegExp(`(${keys.join("|")})\uFE0F?`, "g");
  // v3 (P0): ไอคอน 2 โทน = ชั้นพื้น .i-fill (เฉพาะรูปปิด: rect / circle / path ที่ปิดด้วย z) สีจาง --ac + ชั้นเส้น .i-line เดิม
  // โหมด Classic ได้ SVG เส้นเดียวแบบเดิมทุกไบต์ · สีพื้นมาจากตัวแปร --ac ของตัวแม่ (ดู static/v3/tokens.css)
  const V3 = document.documentElement.classList.contains("ui-v3");
  const solid = (m) => (m.match(/<(?:rect|circle)\b[^>]*\/>|<path d="[^"]*[zZ]"\/>/g) || []).join("");
  const svg = (name) => (V3
    ? `<svg class="ico duo" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><g class="i-fill">${solid(I[name])}</g><g class="i-line">${I[name]}</g></svg>`
    : `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${I[name]}</svg>`);
  // ไอคอนประจำหมวดของเมนู v3 (ใช้ใน P1) · duo(name, ac) = SVG 2 โทนพร้อมสีที่กำหนด (เช่น "var(--c-create)")
  const CAT = { home: "house", create: "sparkles", enhance: "diamond", production: "clapper", automate: "cycle", system: "gear" };
  const duo = (name, ac) => {
    const m = I[name] || I[CAT[name]] || "";
    const st = ac ? ` style="--ac:${String(ac).replace(/["<>]/g, "")}"` : "";
    return `<svg class="ico duo" viewBox="0 0 24 24" aria-hidden="true" focusable="false"${st}><g class="i-fill">${solid(m)}</g><g class="i-line">${m}</g></svg>`;
  };
  // ที่ที่แปลง: ข้อความของปุ่ม/ลิงก์ปุ่ม หัวการ์ด/หัวข้อย่อย เมนู ป้าย สถานะ ตัวเลือกแบบปุ่ม · ไม่แตะช่องพิมพ์ log code option
  const SCOPE = "button, .btnlike, label.upl, .card-h, .sub-h, summary, .sn-item, .sn-btn, .hm-ico, .viewtabs, .pill, .loglink, .freegb, .cu-badge, "
    + ".badge, .gbadge, .drop, #brandSub, .gstat, .tiny, .small, .hint, .note, h2, h3, h4, .psteps, .pinfo, .guard, .rstatus, .stage-empty, .cmp-box .card-h, .toast, .empty, .inhint, .tm, .kv2 span, .lbl, .check, .mtl-lbl";
  const SKIP = "textarea, input, select, option, pre, code, script, style, svg, .log, #liveLog, [contenteditable], .no-ico";

  function convertText(node) {
    const t = node.nodeValue;
    RE.lastIndex = 0;
    if (!t || !RE.test(t)) return;
    const el = node.parentElement;
    if (!el || el.closest(SKIP) || !el.closest(SCOPE)) return;
    RE.lastIndex = 0;
    const frag = document.createDocumentFragment();
    let last = 0, m;
    while ((m = RE.exec(t))) {
      if (m.index > last) frag.append(t.slice(last, m.index));
      const tpl = document.createElement("template");
      tpl.innerHTML = svg(MAP[m[1]]);
      const s = tpl.content.firstChild;
      s.dataset.emoji = m[1];
      frag.append(s);
      last = m.index + m[0].length;
    }
    if (last < t.length) frag.append(t.slice(last));
    node.replaceWith(frag);
  }
  function walk(root) {
    if (root.nodeType === 3) { convertText(root); return; }
    if (root.nodeType !== 1 || root.closest?.(SKIP)) return;
    const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const list = [];
    while (tw.nextNode()) list.push(tw.currentNode);
    list.forEach(convertText);
  }

  // ข้อความที่ JS เปลี่ยนภายหลัง (ปุ่มเรนเดอร์, ธีม, สถานะ ฯลฯ) → แปลงในเฟรมถัดไปรวดเดียว
  const pending = new Set();
  let raf = 0;
  const flush = () => { raf = 0; pending.forEach(walk); pending.clear(); };
  new MutationObserver((ms) => {
    for (const m of ms) {
      if (m.type === "characterData") pending.add(m.target);
      else m.addedNodes.forEach((n) => { if (!(n.nodeType === 1 && n.classList?.contains("ico"))) pending.add(n); });
    }
    if (pending.size && !raf) raf = requestAnimationFrame(flush);
  }).observe(document.body, { childList: true, subtree: true, characterData: true });
  document.documentElement.classList.add("line-icons");
  walk(document.body);
  RMB.icons = { svg, walk, duo, cat: CAT, duotone: V3, names: () => Object.keys(I) };
})();
