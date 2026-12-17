/* v2.13 · Phase 2c · Shot Editor (การ์ดช็อตในแท็บ 🎞 Storyboard & VDO)
   - การ์ดช็อตแบบ 2 คอลัมน์: ซ้าย = Prompt / ภาพเริ่ม / Take / Approve เดิม · ขวา = Preview วิดีโอของ Take ปัจจุบัน + ปุ่มเรนเดอร์ใหญ่
   - แถวภาพเล็กใต้ Prompt: ภาพตัวละครที่ Prompt อ้างถึง (<Picture N> = ช่องภาพอ้างอิงเดิม) + ภาพเริ่มช็อต
   - 🎥 ท่ากล้อง: หน้าต่าง Camera Templates ค้นหาได้ ใช้คีย์ลัด Prompt ชุดเดิม (manage.js: สถิติการใช้, พรีเซตของฉัน)
   ไม่สร้างปุ่มทำงานใหม่: ปุ่มเรนเดอร์ใหญ่กดปุ่ม .sp-new ของ storypro.js · Approve / Take / AI Fix ใช้ของเดิมทั้งหมด
   ถอดกลับ: ปุ่ม "▦ ตาราง (เดิม)" หรือลบ <script src="static/shoteditor.js"> ใน index.html */
"use strict";
(() => {
  const box = $("#shots");
  if (!box) return;
  const LS = "rmbShotView";
  const info = () => RMB.storyInfo || {};
  let mode = localStorage[LS] === "grid" ? "grid" : "editor";

  // ------------------------------------------------------------------ มุมมอง Shot Editor ↔ ตาราง (เดิม)
  function setMode(m) {
    mode = m === "grid" ? "grid" : "editor";
    localStorage[LS] = mode;
    box.classList.toggle("se-on", mode === "editor");
    $$("#seViewSeg button").forEach((b) => b.classList.toggle("on", b.dataset.v === mode));
    paint();
  }
  $$("#seViewSeg button").forEach((b) => b.onclick = () => setMode(b.dataset.v));

  // ------------------------------------------------------------------ ภาพอ้างอิงที่ Prompt ใช้
  function refsOf(s) {
    const used = new Set([...(s.prompt || "").matchAll(/<Picture (\d+)>/g)].map((m) => +m[1]));
    const out = [];
    [...used].sort((a, b) => a - b).forEach((n) => {
      const p = S.pictures[n - 1];
      if (p?.file) out.push({ n, file: p.file, name: p.name || `Picture ${n}` });
    });
    return out;
  }
  function paintRefs(c, s, i) {
    let row = $(".se-refs", c);
    if (!row) { row = document.createElement("div"); row.className = "se-refs"; $(".prompt", c).after(row); }
    const refs = refsOf(s);   // ฉาก (S01 …) แสดงอยู่แล้วที่แถบ Take ด้านล่างของการ์ด
    row.innerHTML = refs.map((r) => `<span class="se-ref" title="&lt;Picture ${r.n}&gt; · ${esc(r.file)}"><img loading="lazy" src="${refUrl(r.file)}" alt=""><small>${esc(r.name)}</small></span>`).join("")
      + (s.first_frame ? `<span class="se-ref ff" title="ภาพเริ่มช็อต · ${esc(s.first_frame)}"><img loading="lazy" src="${refUrl(s.first_frame)}" alt=""><small>เฟรมแรก</small></span>` : "")
      + (refs.length || s.first_frame ? "" : `<small class="muted tiny">ยังไม่อ้างถึงตัวละคร · พิมพ์ @ หรือคลิกตัวละครในแท็บ 👤</small>`);
  }

  // ------------------------------------------------------------------ คอลัมน์ Preview ขวา
  function paintSide(c, s, i) {
    let side = $(".se-side", c);
    if (!side) {
      side = document.createElement("div"); side.className = "se-side";
      side.innerHTML = `<div class="se-scr"></div><div class="se-cap tiny mono"></div>
        <div class="se-acts"><button class="primary-sm se-go"></button>
          <button class="sm se-cam" title="Camera Templates: เลือกท่ากล้อง / มุมภาพ / แสง ใส่ในช็อตนี้">🎥 ท่ากล้อง</button>
          <button class="sm se-cmp" hidden title="เทียบไฟล์อัพสเกลกับต้นฉบับ">⇆</button></div>`;
      c.appendChild(side);
      $(".se-cam", side).onclick = () => openCam(+c.dataset.i);
    }
    c.dataset.i = i;
    const t = info().cur?.(s), n = s.takes?.length || 0, k = (s.take ?? n - 1) + 1;
    const scr = $(".se-scr", side);
    if (t?.file) {
      const src = info().url(t.up || t.file);
      let v = $("video", scr);
      if (!v) { scr.innerHTML = `<video controls playsinline preload="metadata"></video>`; v = $("video", scr); }
      if (v.getAttribute("src") !== src) v.src = src;
    } else {
      const still = s.first_frame || refsOf(s)[0]?.file || "";
      const busy = s._busy;
      scr.innerHTML = `<div class="se-empty">${still ? `<img loading="lazy" src="${refUrl(still)}" alt="">` : ""}
        <span>${busy ? "⏳ กำลังเรนเดอร์…" : s.prompt.trim() ? "ยังไม่เรนเดอร์" : "ช็อตว่าง · พิมพ์ Prompt ก่อน"}</span></div>`;
    }
    setText($(".se-cap", side), t ? `Take #${k}/${n} · ${s.approved ? "Approved" : "Draft"}${t.up ? " · UP" : ""} · ${s.seconds}s` : `${s.seconds}s · ยังไม่มี Take`);
    const go = $(".se-go", side), src = $(".sp-new", c);
    setText(go, s._busy ? "⏳ รอคิว / กำลังทำ" : n ? "🔄 New Take" : "▶ Render ช็อตนี้");
    go.disabled = !!s._busy || !src || src.disabled;
    go.onclick = () => $(".sp-new", c)?.click();
    const cmp = $(".se-cmp", side);
    cmp.hidden = !(t?.up && RMB.compare);
    cmp.onclick = () => RMB.compare?.(t.up);
  }

  function paint() {
    if (mode !== "editor") return;
    $$(".shot", box).forEach((c, i) => {
      const s = S.shots[i]; if (!s) return;
      paintRefs(c, s, i); paintSide(c, s, i);
    });
  }
  RMB.shotEditorPaint = paint;
  // พิมพ์ / เปลี่ยนภาพเริ่ม → อัปเดตแถวภาพเล็กของการ์ดนั้นอย่างเดียว
  let refT = 0;
  box.addEventListener("input", (e) => {
    if (mode !== "editor" || !e.target.matches(".prompt")) return;
    const c = e.target.closest(".shot"), i = $$(".shot", box).indexOf(c);
    clearTimeout(refT); refT = setTimeout(() => S.shots[i] && paintRefs(c, S.shots[i], i), 250);
  });
  box.addEventListener("change", (e) => {
    if (mode !== "editor" || !e.target.matches(".ff")) return;
    const c = e.target.closest(".shot"), i = $$(".shot", box).indexOf(c);
    if (S.shots[i]) { paintRefs(c, S.shots[i], i); paintSide(c, S.shots[i], i); }
  });

  // ------------------------------------------------------------------ 🎥 Camera Templates
  const GROUPS = [
    ["move", "การเคลื่อนกล้อง", /pan|zoom|dolly|orbit|crane|drone|tilt|tracking|handheld|shake|static|push|pull/i],
    ["frame", "มุมภาพ / ขนาดภาพ", /shot|angle|pov|close-up|macro|shoulder|wide/i],
    ["light", "แสง / บรรยากาศ", /light|golden|neon|shadow|rim|bokeh|depth of field/i],
    ["sound", "เสียง / บทพูด", /sound|music|dialogue|speak|audio/i],
  ];
  const groupOf = (c) => (GROUPS.find(([, , re]) => re.test(`${c.label} ${c.text}`)) || ["etc"])[0];
  let camShot = -1, camGroup = "all";
  function openCam(i) {
    camShot = i;
    setText("#camFor", `ช็อต ${i + 1}`);
    $("#camQ").value = "";
    paintCam();
    openModal("#camModal");
    setTimeout(() => $("#camQ").focus(), 30);
  }
  function paintCam() {
    const list = RMB.Chips?.list?.() || [];
    const q = $("#camQ").value.trim().toLowerCase();
    const hit = list.filter((c) => (camGroup === "all" || groupOf(c) === camGroup)
      && (!q || `${c.label} ${c.text}`.toLowerCase().includes(q)));
    $$("#camGroups button").forEach((b) => b.classList.toggle("on", b.dataset.g === camGroup));
    $("#camList").innerHTML = hit.length ? hit.map((c) => `<button class="cam-item" data-id="${esc(c.id)}" title="ใส่ใน Prompt ของช็อตนี้">
        <b>${esc(c.label)}</b><small class="mono">${esc(c.text)}</small>${c.usageCount ? `<i class="tiny muted">${c.usageCount}×</i>` : ""}</button>`).join("")
      : `<div class="empty">ไม่พบท่ากล้องที่ตรงกับ “${esc(q)}” · เพิ่มเองได้ที่ ＋ พรีเซต ในคีย์ลัด Prompt</div>`;
    setText("#camN", `${hit.length} / ${list.length}`);
  }
  $("#camQ").oninput = paintCam;
  $("#camQ").onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); $("#camList .cam-item")?.click(); } };
  $$("#camGroups button").forEach((b) => b.onclick = () => { camGroup = b.dataset.g; paintCam(); });
  $("#camList").onclick = (e) => {
    const b = e.target.closest(".cam-item"); if (!b) return;
    const ta = $$(".shot .prompt", box)[camShot];
    if (!ta) return toast("ไม่พบช็อตนี้แล้ว");
    ta.focus(); ta.selectionStart = ta.selectionEnd = ta.value.length;   // ให้คีย์ลัดเดิมแทรกท้าย Prompt ของช็อตนี้
    RMB.Chips?.pick?.(b.dataset.id);
    b.classList.add("used"); setTimeout(() => b.classList.remove("used"), 700);
    toast(`🎥 ใส่ “${b.querySelector("b").textContent}” ในช็อต ${camShot + 1} แล้ว`, 2500);
  };

  setMode(mode);
})();
