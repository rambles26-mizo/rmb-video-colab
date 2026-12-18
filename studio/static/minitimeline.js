/* v2.15 · Phase 3a · Mini-Timeline (แท็บ ⏱ Timeline)
   4 แทร็ก: 🎞 Video (Take ปัจจุบันของทุกช็อตที่มีวิดีโอ = ชุดเดียวกับ 🎬 รวมเป็น 1 MP4)
            🎙 Voice / 🎵 BGM (ไฟล์เสียงที่ Prompt ของช็อตอ้างถึงด้วย <Audio N>, เพลงจาก refmods/from_music/ = BGM)
            💬 Subtitle (บทพูดในเครื่องหมายคำพูดของ Prompt)
   - Voice / BGM / Subtitle อ่านอย่างเดียว (เสียงในไฟล์รวมมาจากเสียงของแต่ละคลิปเหมือนเดิม)
   - เรียงลำดับ: ลากคลิปในแทร็ก Video หรือ ‹ › = ย้ายช็อตใน Storyboard (เหมือนปุ่ม ↑ ↓ ในการ์ดช็อต)
   - Trim In/Out ต่อคลิป เก็บใน Take (take.trim = [in, out]) แล้วส่ง trims ไปกับ /api/story/concat เดิม
     ไม่มี Trim = ส่งคำขอเหมือนเดิมทุกอย่าง
   ถอดกลับ: ลบ <script src="static/minitimeline.js"> ใน index.html */
"use strict";
(() => {
  const root = $("#mtl");
  if (!root) return;
  const info = () => RMB.storyInfo || {};
  const dur = new Map();   // ไฟล์ → ความยาวจริง (วินาที) จาก metadata ของวิดีโอ
  let sel = -1;            // index ของช็อตที่เลือก (ใน S.shots)

  const take = (s) => info().cur?.(s);
  const fileOf = (s) => { const t = take(s); return t ? t.up || t.file : ""; };
  const full = (s) => dur.get(fileOf(s)) || Number(s.seconds) || 5;
  const trimOf = (s) => { const t = take(s), d = full(s); const [a, b] = t?.trim || [0, d]; return [Math.max(0, a), Math.min(d, b ?? d)]; };
  const kept = (s) => { const [a, b] = trimOf(s); return Math.max(0, b - a); };
  const fmt = (x) => `${(Math.round(x * 10) / 10).toFixed(1)}s`;

  function probe(f) {
    if (!f || dur.has(f)) return;
    dur.set(f, 0);
    const v = document.createElement("video");
    v.preload = "metadata"; v.muted = true;
    v.onloadedmetadata = () => { dur.set(f, v.duration || 0); v.removeAttribute("src"); v.load(); paint(); };
    v.onerror = () => dur.delete(f);
    v.src = info().url(f);
  }

  // ------------------------------------------------------------------ เสียง / บทพูดที่ Prompt อ้างถึง
  const musicMeta = (f) => (RMB.state?.media?.music || []).find((m) => m.file === f);
  function audiosOf(s) {
    const ns = [...new Set([...(s.prompt || "").matchAll(/<Audio (\d+)>/g)].map((m) => +m[1]))];
    return ns.map((n) => ({ n, file: S.audios[n - 1] || "" })).filter((x) => x.file);
  }
  function lines(s) {
    const p = s.prompt || "", out = [];
    for (const m of p.matchAll(/[“"]([^”"]{2,160})[”"]/g)) out.push(m[1].trim());
    if (!out.length) { const m = p.match(/(?:speaks?|says?)[^:]{0,40}:\s*([^.\n]{2,160})/i); if (m) out.push(m[1].trim()); }
    return out;
  }

  // ------------------------------------------------------------------ วาด
  function paint() {
    if ($("#storyView")?.dataset.sub !== "timeline" || document.body.dataset.view !== "story") return;
    const clips = S.shots.map((s, i) => ({ s, i })).filter(({ s }) => take(s));
    clips.forEach(({ s }) => probe(fileOf(s)));
    const total = clips.reduce((a, { s }) => a + kept(s), 0), raw = clips.reduce((a, { s }) => a + full(s), 0);
    const skipped = S.shots.filter((s) => !take(s) && (s.prompt || "").trim()).length;
    setText("#mtlSum", clips.length ? `${clips.length} คลิป · ${fmt(total)}${total < raw - 0.05 ? ` (ตัดออก ${fmt(raw - total)})` : ""}${skipped ? ` · ข้าม ${skipped} ช็อตที่ยังไม่มีวิดีโอ` : ""}` : "");
    const lane = $("#mtlLanes");
    if (!clips.length) {
      lane.innerHTML = '<div class="empty">ยังไม่มีช็อตที่มีวิดีโอ · เรนเดอร์ในแท็บ 🎞 Storyboard &amp; VDO ก่อน</div>';
      $("#mtlTrim").hidden = true; return;
    }
    const W = Math.max(320, lane.clientWidth - 92), px = Math.max(18, Math.min(90, W / Math.max(total, 1)));
    let x = 0;
    const pos = clips.map(({ s, i }) => { const w = kept(s) * px, o = { s, i, x, w }; x += w; return o; });
    const ruler = Array.from({ length: Math.floor(total) + 1 }, (_, k) => k).filter((k) => px >= 30 || k % 5 === 0)
      .map((k) => `<i style="left:${k * px}px">${k}</i>`).join("");
    const sc = info().scenes?.() || [];
    const video = pos.map(({ s, i, x, w }) => {
      const [a, b] = trimOf(s), t = take(s), st = info().status?.(s);
      return `<button class="mtl-clip ${st}${i === sel ? " sel" : ""}${t.trim ? " cut" : ""}" draggable="true" data-i="${i}" style="left:${x}px;width:${Math.max(w - 2, 14)}px"
        title="ช็อต ${i + 1} · S${String(sc[i] || 1).padStart(2, "0")} · ${fmt(b - a)}${t.trim ? ` (Trim ${a.toFixed(1)}–${b.toFixed(1)} จาก ${fmt(full(s))})` : ""}\n${esc((s.prompt || "").slice(0, 120))}">
        <video muted preload="metadata" src="${info().url(fileOf(s))}#t=${(a + 0.3).toFixed(1)}"></video><b class="mono">${i + 1}</b><small class="mono">${fmt(b - a)}</small>${t.trim ? "<em>✂</em>" : ""}</button>`;
    }).join("");
    const block = (cls, x, w, text, tip) => `<span class="mtl-blk ${cls}" style="left:${x}px;width:${Math.max(w - 2, 10)}px" title="${esc(tip)}">${esc(text)}</span>`;
    let voice = "", sub = "";
    const bgm = [];
    pos.forEach(({ s, i, x, w }) => {
      const au = audiosOf(s);
      const v = au.filter((a) => !a.file.startsWith("from_music/")), m = au.filter((a) => a.file.startsWith("from_music/"));
      if (v.length) voice += block("voice", x, w, v.map((a) => a.file.split("/").pop()).join(", "), `ช็อต ${i + 1} · ${v.map((a) => `<Audio ${a.n}> ${a.file}`).join(" · ")}`);
      m.forEach((a) => {
        const last = bgm[bgm.length - 1];
        if (last && last.file === a.file && Math.abs(last.x + last.w - x) < 1) last.w += w;
        else bgm.push({ file: a.file, x, w, n: a.n });
      });
      const l = lines(s);
      if (l.length) sub += block("sub", x, w, l.join(" / "), `ช็อต ${i + 1} · ${l.join(" / ")}`);
    });
    const bgmHtml = bgm.map((b) => { const m = musicMeta(b.file); return block("bgm", b.x, b.w, m?.title || b.file.split("/").pop(), `${b.file}${m?.bpm ? ` · ${m.bpm} BPM` : ""}`); }).join("");
    const row = (k, label, html, empty) => `<div class="mtl-row ${k}"><span class="mtl-lbl">${label}</span><div class="mtl-lane" style="width:${x}px">${html || `<small class="muted tiny mtl-none">${empty}</small>`}</div></div>`;
    lane.innerHTML = `<div class="mtl-row ruler"><span class="mtl-lbl"></span><div class="mtl-lane mtl-ruler" style="width:${x}px">${ruler}</div></div>`
      + row("video", "🎞 Video", video, "")
      + row("voice", "🎙 Voice", voice, "ไม่มี <Audio N> ที่เป็นเสียงพูดใน Prompt")
      + row("bgm", "🎵 BGM", bgmHtml, "ไม่มีเพลงจาก from_music/ ใน Prompt")
      + row("sub", "💬 Subtitle", sub, "ไม่มีบทพูดในเครื่องหมายคำพูด");
    bindClips();
    paintTrim();
  }
  RMB.miniTimelinePaint = paint;

  // ------------------------------------------------------------------ เลือก / ลากเรียง
  function move(from, to) {
    if (from === to || from < 0 || to < 0 || to >= S.shots.length) return;
    const [x] = S.shots.splice(from, 1);
    S.shots.splice(to, 0, x);
    if (sel === from) sel = to;
    RMB.queue = null; RMB.renderShots(); RMB.save();
    toast(`↔ ย้ายช็อต ${from + 1} ไปตำแหน่ง ${to + 1} แล้ว (ลำดับเดียวกับ Storyboard)`, 2500);
  }
  function bindClips() {
    $$("#mtlLanes .mtl-clip").forEach((b) => {
      b.onclick = () => { sel = +b.dataset.i; RMB.storyClip?.(sel); paint(); };
      b.ondragstart = (e) => { e.dataTransfer.setData("text/plain", b.dataset.i); e.dataTransfer.effectAllowed = "move"; b.classList.add("drag"); };
      b.ondragend = () => b.classList.remove("drag");
      b.ondragover = (e) => { e.preventDefault(); b.classList.add("over"); };
      b.ondragleave = () => b.classList.remove("over");
      b.ondrop = (e) => { e.preventDefault(); b.classList.remove("over"); move(+e.dataTransfer.getData("text/plain"), +b.dataset.i); };
    });
  }

  // ------------------------------------------------------------------ Trim In/Out
  const vid = () => $("#stPrevVid");
  function paintTrim() {
    const s = S.shots[sel], t = s && take(s);
    $("#mtlTrim").hidden = !t;
    if (!t) return;
    const d = full(s), [a, b] = trimOf(s);
    setText("#mtlTrimFor", `ช็อต ${sel + 1} · ${fmt(d)}`);
    const fin = $("#mtlIn"), fout = $("#mtlOut");
    if (document.activeElement !== fin) fin.value = a.toFixed(1);
    if (document.activeElement !== fout) fout.value = b.toFixed(1);
    fin.max = fout.max = d.toFixed(2);
    $("#mtlBar").style.setProperty("--a", `${(a / d) * 100}%`);
    $("#mtlBar").style.setProperty("--b", `${(b / d) * 100}%`);
    setText("#mtlKeep", `ใช้ ${fmt(b - a)} จาก ${fmt(d)}`);
    const idx = S.shots.map((x, i) => ({ x, i })).filter(({ x }) => take(x)).map(({ i }) => i), k = idx.indexOf(sel);
    $("#mtlLeft").disabled = k <= 0; $("#mtlRight").disabled = k < 0 || k >= idx.length - 1;
    $("#mtlReset").disabled = !t.trim;
  }
  function setTrim(a, b) {
    const s = S.shots[sel], t = s && take(s); if (!t) return;
    const d = full(s);
    a = Math.max(0, Math.min(+a || 0, d)); b = Math.max(0, Math.min(b === "" || b == null ? d : +b, d));
    if (b - a < 0.2) return toast("ช่วง Trim ต้องยาวอย่างน้อย 0.2 วิ");
    if (a < 0.05 && b > d - 0.05) delete t.trim; else t.trim = [Math.round(a * 100) / 100, Math.round(b * 100) / 100];
    RMB.save(); paint();
  }
  $("#mtlIn").onchange = () => setTrim($("#mtlIn").value, trimOf(S.shots[sel])[1]);
  $("#mtlOut").onchange = () => setTrim(trimOf(S.shots[sel])[0], $("#mtlOut").value);
  $("#mtlSetIn").onclick = () => setTrim(vid()?.currentTime || 0, trimOf(S.shots[sel])[1]);
  $("#mtlSetOut").onclick = () => setTrim(trimOf(S.shots[sel])[0], vid()?.currentTime || full(S.shots[sel]));
  $("#mtlReset").onclick = () => { const t = take(S.shots[sel]); if (t) { delete t.trim; RMB.save(); paint(); } };
  $("#mtlPlayCut").onclick = () => {
    const s = S.shots[sel]; if (!s) return;
    RMB.storyClip?.(sel);
    const v = vid(), [a] = trimOf(s);
    const go = () => { v.currentTime = a; v.play().catch(() => {}); };
    v.readyState >= 1 ? go() : v.addEventListener("loadedmetadata", go, { once: true });
  };
  const neighbor = (dir) => {
    const idx = S.shots.map((x, i) => ({ x, i })).filter(({ x }) => take(x)).map(({ i }) => i), k = idx.indexOf(sel);
    return idx[k + dir];
  };
  $("#mtlLeft").onclick = () => { const j = neighbor(-1); if (j != null) move(sel, j); };
  $("#mtlRight").onclick = () => { const j = neighbor(1); if (j != null) move(sel, j); };
  // เล่นในช่องดูคลิป: หยุดที่ Out ของช่วงที่เลือก
  vid()?.addEventListener("timeupdate", () => {
    const s = S.shots[sel], v = vid();
    if (!s || !take(s)?.trim || v.paused) return;
    const [, b] = trimOf(s);
    if (v.currentTime >= b) v.pause();
  });

  // ------------------------------------------------------------------ ส่ง trims ไปกับ 🎬 รวมเป็น 1 MP4 (storypro.js เรียก)
  RMB.storyTrims = () => {
    const list = S.shots.filter((s) => take(s) && !s.off).map((s) => take(s).trim || null);   // v2.22: ไม่รวมช็อตที่ปิด In episode
    return list.some(Boolean) ? list : null;
  };

  let lastW = 0;
  new ResizeObserver(() => { if (root.clientWidth !== lastW) { lastW = root.clientWidth; paint(); } }).observe(root);
})();
