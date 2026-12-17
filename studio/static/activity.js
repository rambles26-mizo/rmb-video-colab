// RMB Studio · แจ้ง Studio ว่าผู้ใช้ยังทำงานอยู่ (กัน AutoFlow Auto-Unassign ปิด Colab ระหว่างทำงาน Manual ที่ไม่ใช้ GPU)
// นับเฉพาะการพิมพ์/คลิก/ลากจริงในหน้าเว็บที่เปิดอยู่ (เปิดแท็บทิ้งไว้เฉย ๆ ไม่นับ) ส่ง POST api/activity ไม่เกินนาทีละครั้งต่อที่มา
// ที่มา: storyboard (แท็บสตอรี่บอร์ด), cpp3d (🧊 C++ 3D Scene), ui (ส่วนอื่น) ไม่ส่งข้อความที่พิมพ์ ส่งแค่ชื่อที่มา
"use strict";
(() => {
  const EVERY_MS = 60000;
  const last = {};
  function sourceOf(el) {
    if (!el || !el.closest) return "ui";
    if (el.closest("#storyView")) return "storyboard";
    if (el.closest("#cpp3dView")) return "cpp3d";
    return "ui";
  }
  function beat(ev) {
    if (document.hidden) return;
    const src = sourceOf(ev.target);
    const now = Date.now();
    if (now - (last[src] || 0) < EVERY_MS) return;
    last[src] = now;
    fetch("api/activity", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source: src }), keepalive: true }).catch(() => { last[src] = 0; });
  }
  for (const t of ["input", "change", "keydown", "pointerdown", "dragstart", "drop"]) {
    document.addEventListener(t, beat, { capture: true, passive: true });
  }
})();
