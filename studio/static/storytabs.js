/* v2.12 · Phase 2a · แท็บย่อยของ Drama / Storyboard
   📜 บท > 👤 ตัวละคร > 🎬 ฉาก > 🎞 Storyboard & VDO > ⏱ Timeline  (+ ☰ ทั้งหมด = หน้าเดียวแบบเดิม v2.11)
   - ไม่เขียนการ์ดใหม่: การ์ดเดิมใน #storyView ติด data-st="<แท็บ>" แล้ว CSS ซ่อนการ์ดที่ไม่ใช่แท็บที่เลือก
     (id ของปุ่ม / ช่องทั้งหมดเหมือนเดิม งานที่รันอยู่ไม่สะดุดเมื่อสลับแท็บ)
   - แผงขวา (โมเดล, แถบเรนเดอร์ 🚀, คีย์ลัด Prompt) แสดงทุกแท็บ tabs.js ย้ายแถบเรนเดอร์เหมือนเดิม
   - 👤 ตัวละคร: อ่านโปรไฟล์จาก /api/characters + ภาพใน refmods/from_image/ (จาก rmb-image-colab) ไม่มี API ใหม่
   - 🎬 ฉาก: สรุปช็อตที่ต่อเฟรมกันเป็นฉาก S01, S02 … (ข้อมูลเดียวกับแถบ Timeline)
   - ⏱ Timeline: คลิกคลิปแล้วเล่นในช่องดูคลิป (แท็บอื่นยังพาไปที่การ์ดช็อตเหมือนเดิม)
   ถอดกลับ: ลบ <script src="static/storytabs.js"> ใน index.html → ทุกส่วนแสดงหน้าเดียวแบบเดิม */
"use strict";
(() => {
  const view = $("#storyView"), seg = $("#storySeg");
  if (!view || !seg) return;
  // v2.33: แท็บ "board" (Drama / Storyboard Board) มีเฉพาะโหมด v3 · Classic = 6 แท็บเดิม
  const KEYS = [...(document.documentElement.classList.contains("ui-v3") ? ["board"] : []), "script", "chars", "scenes", "shots", "timeline", "all"];
  const LS = "rmbStorySub";
  const info = () => RMB.storyInfo || {};
  const live = () => S.shots.filter((x) => (x.prompt || "").trim());
  // ยังไม่เคยเลือกแท็บ → มีช็อตแล้วเปิด Storyboard & VDO, ยังไม่มีเปิด บท (ตัดสินตอนเปิดหน้าสตอรี่บอร์ด เพราะ S โหลดทีหลัง)
  const picked = () => KEYS.includes(localStorage[LS]);
  const guess = () => (live().length ? "shots" : "script");
  let sub = picked() ? localStorage[LS] : "script";

  // ------------------------------------------------------------------ สลับแท็บ
  function setSub(k, quiet, auto) {
    if (!KEYS.includes(k)) return;
    sub = k;
    if (!auto) localStorage[LS] = k;
    view.dataset.sub = k;
    $$("button", seg).forEach((b) => {
      const on = b.dataset.k === k;
      b.classList.toggle("on", on); b.setAttribute("aria-selected", String(on));
    });
    if (k === "chars") loadChars();
    if (k !== "timeline") stopPrev(); else setTimeout(() => RMB.miniTimelinePaint?.(), 0);
    paint();
    if (!quiet && document.body.dataset.view === "story") window.scrollTo(0, 0);
  }
  RMB.storySub = (k, quiet) => setSub(k, quiet);
  $$("button", seg).forEach((b) => b.onclick = () => setSub(b.dataset.k));
  seg.addEventListener("keydown", (e) => {   // ← → เลื่อนแท็บเมื่อโฟกัสอยู่ที่แถบแท็บ
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    const i = KEYS.indexOf(sub), n = KEYS.length;
    const k = KEYS[(i + (e.key === "ArrowRight" ? 1 : n - 1)) % n];
    setSub(k); $(`button[data-k="${k}"]`, seg)?.focus(); e.preventDefault();
  });

  // ------------------------------------------------------------------ ตัวเลขบนแท็บ + แท็บฉาก
  function paint() {
    const n = live().length, sc = info().scenes?.() || [];
    const scenes = n ? new Set(sc.filter((_, i) => (S.shots[i]?.prompt || "").trim())).size : 0;
    setText("#stShotN", n ? String(n) : "");
    setText("#stSceneN", scenes ? String(scenes) : "");
    const appr = S.shots.filter((s) => s.approved && s.takes?.length).length;
    setText("#stTlN", appr ? `${appr}✓` : "");
    setText("#stCharN", chars.length ? String(chars.length) : "");
    if (sub === "scenes") paintScenes();
  }
  RMB.storyTabsPaint = paint;
  const prevShots = RMB.onShots;
  RMB.onShots = () => { prevShots?.(); paint(); };

  const fmtS = (x) => `${Math.round(x * 10) / 10} วิ`;
  function paintScenes() {
    const box = $("#stSceneList"); if (!box) return;
    const { scenes, status } = info();
    if (!scenes || !S.shots.length) { box.innerHTML = '<div class="empty">ยังไม่มีช็อต · ไปที่แท็บ 📜 บท แล้วกด 🎬 แตกเป็น Storyboard</div>'; return; }
    const sc = scenes(), groups = [];
    S.shots.forEach((s, i) => {
      const g = groups[sc[i] - 1] ||= { n: sc[i], idx: [] };
      g.idx.push(i);
    });
    box.innerHTML = groups.map((g) => {
      const list = g.idx.map((i) => S.shots[i]);
      const dur = list.reduce((a, s) => a + Number(s.seconds || 0), 0);
      const cnt = { empty: 0, draft: 0, approved: 0 };
      list.forEach((s) => cnt[status ? status(s) : "empty"]++);
      const first = (list.find((s) => (s.prompt || "").trim())?.prompt || "").trim();
      const range = g.idx.length > 1 ? `ช็อต ${g.idx[0] + 1}–${g.idx.at(-1) + 1}` : `ช็อต ${g.idx[0] + 1}`;
      return `<div class="st-scene">
        <div class="st-sh"><b class="mono">S${String(g.n).padStart(2, "0")}</b><small class="muted">${range} · ${fmtS(dur)}</small></div>
        <p class="small">${first ? esc(first.slice(0, 220)) + (first.length > 220 ? "…" : "") : '<span class="muted">ยังไม่มี Prompt</span>'}</p>
        <div class="row wrap gap tiny">
          <span class="st-dot" data-s="approved">${cnt.approved} Approved</span><span class="st-dot" data-s="draft">${cnt.draft} Draft</span><span class="st-dot" data-s="empty">${cnt.empty} Empty</span>
          <span class="sp"></span>
          <button class="sm" data-go="${g.idx[0]}" title="ไปที่ช็อตแรกของฉากนี้">🎞 แก้ช็อตในฉาก</button>
        </div></div>`;
    }).join("");
    $$("[data-go]", box).forEach((b) => b.onclick = () => goShot(+b.dataset.go));
  }
  function goShot(i) {
    setSub("shots", true);
    const c = $$("#shots .shot")[i];
    c?.scrollIntoView({ behavior: "smooth", block: "center" }); c?.classList.add("flash"); setTimeout(() => c?.classList.remove("flash"), 900);
  }

  // ------------------------------------------------------------------ 👤 ตัวละคร
  let chars = [], charsAt = 0;
  async function loadChars(force) {
    if (!force && Date.now() - charsAt < 15000) return paintChars();
    charsAt = Date.now();
    chars = await api("api/characters").catch(() => chars);
    if (force) { try { const m = await api("api/refs"); if (RMB.state) { RMB.state.media = m; RMB.state.refmods = m.images; } } catch (_) { /* ใช้รายการเดิม */ } }
    paintChars(); paint();
  }
  const lockable = (img) => [...($("#lockImg")?.options || [])].some((o) => o.value === img);
  function setLock(img) {
    if (!lockable(img)) return toast("ภาพนี้ใช้เป็นภาพหลักไม่ได้");
    $("#lockImg").value = img; $("#lockImg").dispatchEvent(new Event("change"));
    toast("🔒 ตั้งเป็นภาพหลักแล้ว · ไปที่แท็บ 📜 บท เพื่อแตกช็อต", 4500);
    paintChars();
  }
  function paintChars() {
    setText("#stCharCount", String(chars.length));
    const lock = S.storyLock || "";
    $("#stCharList").innerHTML = chars.length ? chars.map((c, i) => `<div class="st-char${c.image === lock ? " locked" : ""}">
        <img loading="lazy" src="${refUrl(c.image)}" alt="">
        <div class="st-cbody"><b>${esc(c.name)}</b><small>${esc(c.desc || "ไม่มีคำบรรยาย")}</small>
          ${c.sheet ? `<div class="st-views" title="Character Sheet: Front / Back / Side / Face">${["front", "back", "side", "face"].map((v) => c.sheet[v]
            ? `<img loading="lazy" src="${refUrl(c.sheet[v])}" alt="${v}" title="${v}">` : `<i title="${v}: ยังไม่มีภาพ">${v[0].toUpperCase()}</i>`).join("")}</div>` : ""}
          <div class="row wrap gap">${RMB.charSheet ? `<button class="sm" data-sheet="${i}" title="Character Sheet: ภาพโปรไฟล์ + 4 มุม (Front / Back / Side / Face)">📋 Sheet</button>` : ""}<button class="sm" data-use="${i}" title="ใส่ภาพในช่อง <Picture N> และแทรกแท็กในช็อตที่คลิกล่าสุด">＋ ใส่ในช็อต</button>
            <button class="sm" data-lock="${i}" title="ใช้เป็นภาพหลักตอนแตกบท (ล็อกตัวละคร + สไตล์)">🔒 ภาพหลัก</button></div></div></div>`).join("")
      : '<div class="empty">ยังไม่มีโปรไฟล์ตัวละคร · กด ⚙ จัดการโปรไฟล์ แล้วกด + บันทึกตัวละคร ในหน้าสร้างงาน</div>';
    $$("[data-use]", $("#stCharList")).forEach((b) => b.onclick = () => useCharacter(chars[+b.dataset.use]));
    $$("[data-sheet]", $("#stCharList")).forEach((b) => b.onclick = () => RMB.charSheet?.(chars[+b.dataset.sheet].name));
    $$("[data-lock]", $("#stCharList")).forEach((b) => b.onclick = () => setLock(chars[+b.dataset.lock].image));
    const imgs = (RMB.state?.media?.images || []).filter((f) => f.startsWith("from_image/"));
    setText("#stFromImgN", String(imgs.length));
    $("#stFromImg").innerHTML = imgs.length ? imgs.slice(-48).reverse().map((f) => `<figure class="${f === lock ? "locked" : ""}" title="${esc(f)}">
        <img loading="lazy" src="${refUrl(f)}" alt=""><figcaption class="tiny mono">${esc(f.slice(11))}</figcaption>
        <button class="sm" data-img="${esc(f)}" title="ใช้เป็นภาพหลักตอนแตกบท">🔒 ภาพหลัก</button></figure>`).join("")
      : '<div class="empty">ยังไม่มีภาพจาก Image Studio · ภาพที่ rmb-image-colab ส่งเข้า <code>refmods/from_image/</code> บน Drive จะแสดงที่นี่ (กด ⟳ รีเฟรช)</div>';
    $$("[data-img]", $("#stFromImg")).forEach((b) => b.onclick = () => setLock(b.dataset.img));
  }
  RMB.storyCharsReload = () => { charsAt = 0; return loadChars(); };   // v2.14: Character Sheet แก้แล้วให้การ์ดอัปเดต
  $("#stCharRefresh").onclick = (e) => RMB.busy ? RMB.busy(e.currentTarget, () => loadChars(true)) : loadChars(true);
  $("#stCharManage").onclick = () => {
    RMB.setView("studio");
    setTimeout(() => { const el = $("#charList"); el?.scrollIntoView({ behavior: "smooth", block: "center" }); el?.closest("details")?.setAttribute("open", ""); }, 60);
  };

  // ------------------------------------------------------------------ ⏱ Timeline: ช่องดูคลิป
  const vid = $("#stPrevVid");
  let prevIdx = -1;
  function stopPrev() { if (vid && !vid.paused) vid.pause(); }
  RMB.storyClip = (i) => {
    if (sub !== "timeline") return false;
    const s = S.shots[i], t = s && info().cur?.(s);
    if (!t?.file) return false;   // ยังไม่เรนเดอร์ → ให้ storypro พาไปที่การ์ดช็อต
    prevIdx = i;
    const src = info().url(t.up || t.file);
    if (vid.getAttribute("src") !== src) vid.src = src;
    vid.hidden = false; $("#stPrevEmpty").hidden = true; $("#stPrevOpen").disabled = false;
    const st = info().status?.(s);
    setText("#stPrevCap", `ช็อต ${i + 1} · ${s.seconds}s · ${st === "approved" ? "Approved" : "Draft"} · Take #${(s.take ?? s.takes.length - 1) + 1}${t.up ? " · UP" : ""}`);
    $$("#spTimeline .tl-clip").forEach((b) => b.classList.toggle("sel", +b.dataset.i === i));
    vid.play().catch(() => {});
    return true;
  };
  $("#stPrevOpen").onclick = () => prevIdx >= 0 && goShot(prevIdx);

  // ------------------------------------------------------------------ เปิดแท็บสตอรี่บอร์ด
  const prevView = RMB.onView;
  RMB.onView = (v, p) => { prevView?.(v, p); if (v === "story") setSub(picked() ? sub : guess(), true, !picked()); else stopPrev(); };
  setSub(sub, true, !picked());
})();
