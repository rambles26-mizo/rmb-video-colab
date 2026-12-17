/* v2.9 · Inline @ Autocomplete + Visual Chips (ช่อง Prompt ของแต่ละช็อตใน Storyboard และช่อง Prompt หลัก)
   - พิมพ์ @ แล้วเด้งรายการภาพใน WORK_DIR/refmods/ พร้อมรูปย่อ (↑ ↓ เลือก, Enter / Tab แทรก, Esc ปิด) ใส่ได้หลายตัวต่อช็อต
   - เลือกแล้วแทรกเป็น @ชื่อ กลางประโยค และใส่ภาพลงช่อง <Picture N> ให้อัตโนมัติ (ถ้ายังไม่มี)
   - ใต้ช่อง Prompt แสดงประโยคพร้อม Visual Chip (รูปย่อ + ชื่อ + เลข Picture) แทน @ชื่อ / <Picture N> กด ✕ ที่ชิปเพื่อลบออก
   - ตอนส่งเรนเดอร์ เซิร์ฟเวอร์แปลง @ชื่อ → <Picture 1..N> ตามลำดับภาพอ้างอิง (workflow_builder.resolve_mentions)
     ถ้า @ชื่อ ตรงกับภาพใน refmods/ แต่ยังไม่อยู่ในช่องภาพ จะเพิ่มให้ก่อนส่งงาน
   v2.9.2
   - รายการไฟล์สดเสมอ: เปิดเมนู @ / กลับมาที่แท็บ → ดึง api/refs ใหม่ (เว้น 8 วิ) ภาพที่ส่งจาก rmb-image-colab เข้า
     refmods/from_image/ ขึ้นทันทีโดยไม่ต้องรีเฟรชหน้า (แกลเลอรี refmods และช่องภาพ/เสียงอัปเดตตาม)
   - ชื่อซ้ำต่างโฟลเดอร์ไม่ชนกัน: ชื่อที่ซ้ำจะได้ชื่อโฟลเดอร์นำหน้า (from_image/alice.png → @from_image_alice)
     ชื่อที่ไม่ซ้ำยังเป็น @alice เหมือนเดิม · @ชื่อ ที่กำกวมขึ้นชิปเตือนให้เลือกจากเมนู
   - 🎵 เพลงจาก rmb-music-colab (refmods/from_music/) อยู่ในเมนู @ เมื่อโมเดลรับเสียงอ้างอิง เลือกแล้วใส่ลงช่องเสียง
     และแทรกแท็ก <Audio N> (เพลงจาก from_music ขึ้นก่อนเสียงอื่น) */
"use strict";
(() => {
  const AT = /@([\w\-ก-๙]*)$/;
  const TOKEN = /@([\w\-ก-๙]+)|<Picture (\d+)>|<Audio (\d+)>/g;
  const stemOf = (f) => (f || "").split("/").pop().replace(/\.[^.]+$/, "").replace(/[^\wก-๙-]+/g, "_");
  const images = () => RMB.state?.media?.images || [];
  const audios = () => RMB.state?.media?.audios || [];
  const music = () => RMB.state?.media?.music || [];
  const audioOk = () => { const c = RMB.curPreset?.()?.caps || {}; return !!(c.ref_media || c.audio); };   // เหมือนเงื่อนไขช่องเสียง (#audBox)

  // ------------------------------------------------------------------ ชื่อ @ ที่ไม่ซ้ำ (ชื่อซ้ำต่างโฟลเดอร์ → ใส่ชื่อโฟลเดอร์นำหน้า)
  let namesKey = null, namesMap = new Map(), stemFiles = new Map();
  function names() {
    const list = images(), key = list.join("\n");
    if (key === namesKey) return namesMap;
    const byStem = new Map();
    for (const f of list) { const k = stemOf(f).toLowerCase(); byStem.set(k, [...(byStem.get(k) || []), f]); }
    const out = new Map(), used = new Set();
    for (const [k, fs] of byStem) {
      if (fs.length === 1) { out.set(fs[0], stemOf(fs[0])); used.add(k); continue; }
      for (const f of fs) {
        const dir = f.split("/").slice(0, -1).pop() || "root";
        let n = `${stemOf(dir)}_${stemOf(f)}`;
        if (used.has(n.toLowerCase())) n = stemOf(f.replace(/\.[^.]+$/, "").replace(/\//g, "_"));
        let m = n, i = 2; while (used.has(m.toLowerCase())) m = `${n}_${i++}`;
        out.set(f, m); used.add(m.toLowerCase());
      }
    }
    namesKey = key; namesMap = out; stemFiles = byStem;
    return out;
  }
  const mentionOf = (f) => names().get(f) || stemOf(f);
  function fileByName(name) {
    const lc = name.toLowerCase();
    for (const [f, n] of names()) if (n.toLowerCase() === lc) return { file: f };
    const amb = stemFiles.get(lc);
    return amb && amb.length > 1 ? { ambiguous: amb } : null;
  }

  // ------------------------------------------------------------------ รายการไฟล์สด (ไม่ต้องรีเฟรชหน้า)
  let refreshedAt = Date.now(), refreshing = null;
  function refreshMedia(force) {
    if (refreshing || (!force && Date.now() - refreshedAt < 8000) || !RMB.state) return refreshing || Promise.resolve(false);
    refreshing = RMB.api("api/refs").then((m) => {
      refreshedAt = Date.now();
      const before = JSON.stringify(RMB.state.media || {});
      if (!m || JSON.stringify(m) === before) return false;
      RMB.state.media = m; RMB.state.refmods = m.images;
      RMB.renderRefmods?.(); RMB.renderSlots?.();
      return true;
    }).catch(() => false).finally(() => { refreshing = null; });
    return refreshing;
  }
  window.addEventListener("focus", () => refreshMedia());
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshMedia(); });
  const filled = () => S.pictures.filter((p) => p.file);
  const nameOf = (p, i) => p.name || `ref${i + 1}`;   // ชื่อเดียวกับ characters[] ที่ buildRequest ส่งให้เซิร์ฟเวอร์

  // ------------------------------------------------------------------ ช่องภาพ: หา/เพิ่มภาพ แล้วคืนชื่อที่ใช้ใน @
  function ensurePicture(file) {
    const max = RMB.state?.video?.max_refs || 9;
    const taken = new Set(filled().map((p, i) => nameOf(p, i).toLowerCase()));
    let pic = S.pictures.find((p) => p.file === file);
    if (!pic) {
      if (filled().length >= max) { toast(`ใส่ภาพอ้างอิงได้สูงสุด ${max} ภาพ`); return null; }
      pic = S.pictures.find((p) => !p.file) || (S.pictures.push({ file: "", name: "" }), S.pictures[S.pictures.length - 1]);
      pic.file = file; pic.name = "";
    }
    if (!pic.name) {
      let base = mentionOf(file) || "ref", n = base, k = 2;
      while (taken.has(n.toLowerCase())) n = `${base}_${k++}`;
      pic.name = n;
    }
    RMB.renderSlots(); RMB.save();
    return pic.name;
  }
  function lookup(name) {
    const fs = filled(), i = fs.findIndex((p, k) => nameOf(p, k).toLowerCase() === name.toLowerCase());
    if (i >= 0) return { file: fs[i].file, n: i + 1, name: nameOf(fs[i], i) };
    const f = fileByName(name);
    if (f?.ambiguous) return { ambiguous: f.ambiguous, name };
    return f ? { file: f.file, n: 0, name } : null;
  }

  // ------------------------------------------------------------------ ตำแหน่งเคอร์เซอร์ใน textarea (mirror div)
  function caretXY(ta) {
    const cs = getComputedStyle(ta), m = document.createElement("div");
    for (const k of ["boxSizing", "width", "fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing", "paddingTop",
      "paddingRight", "paddingBottom", "paddingLeft", "borderTopWidth", "borderLeftWidth", "whiteSpace", "wordWrap", "tabSize"]) m.style[k] = cs[k];
    Object.assign(m.style, { position: "fixed", visibility: "hidden", top: "0", left: "-9999px", whiteSpace: "pre-wrap", wordWrap: "break-word", overflow: "hidden" });
    m.textContent = ta.value.slice(0, ta.selectionStart);
    const mark = document.createElement("span"); mark.textContent = "\u200b"; m.appendChild(mark);
    document.body.appendChild(m);
    const r = ta.getBoundingClientRect();
    const x = r.left + mark.offsetLeft - ta.scrollLeft, y = r.top + mark.offsetTop - ta.scrollTop + (parseFloat(cs.lineHeight) || 18);
    m.remove();
    return { x: Math.min(x, window.innerWidth - 280), y: Math.min(y, window.innerHeight - 60) };
  }

  // ------------------------------------------------------------------ เมนู @
  const menu = document.createElement("div");
  menu.id = "atMenu"; menu.className = "at-menu glass"; menu.hidden = true; menu.setAttribute("role", "listbox");
  document.body.appendChild(menu);
  const M = { ta: null, q: "", items: [], i: 0 };
  function close() { menu.hidden = true; M.ta = null; }
  const titleOf = (f) => music().find((x) => x.file === f)?.title || "";
  function open(ta, q, fresh) {
    const ql = q.toLowerCase(), inPics = new Set(filled().map((p) => p.file));
    const hit = (f, label) => !ql || f.toLowerCase().includes(ql) || label.toLowerCase().includes(ql);
    const imgs = images().filter((f) => hit(f, mentionOf(f)))
      .sort((a, b) => (inPics.has(b) - inPics.has(a)) || (mentionOf(a).toLowerCase().startsWith(ql) ? -1 : 0) - (mentionOf(b).toLowerCase().startsWith(ql) ? -1 : 0))
      .slice(0, 30).map((f) => ({ kind: "pic", file: f }));
    const fromMusic = (f) => f.startsWith("from_music/");
    const auds = audioOk() ? audios().filter((f) => hit(f, titleOf(f) + " " + stemOf(f)))
      .sort((a, b) => (fromMusic(b) - fromMusic(a)) || (S.audios.includes(b) - S.audios.includes(a)) || a.localeCompare(b))
      .slice(0, 12).map((f) => ({ kind: "aud", file: f })) : [];
    M.items = [...imgs, ...auds];
    M.ta = ta; M.q = q; M.i = Math.min(M.i, Math.max(0, M.items.length - 1));
    let html = "";
    if (!images().length && !auds.length) {
      html = `<div class="at-empty">refmods/ ยังไม่มีภาพ · อัปโหลดภาพตัวละครที่แผง 🧍 ไฟล์อ้างอิงก่อน</div>`;
    } else if (!M.items.length) {
      html = `<div class="at-empty">ไม่พบไฟล์ที่ชื่อมี “${esc(q)}” ใน refmods/</div>`;
    } else {
      if (imgs.length) html += `<div class="at-h">🧍 refmods/ · เลือกภาพเพื่อแทรกเป็นชิป (↑↓ Enter)</div>`;
      html += M.items.map((it, k) => {
        const f = it.file, on = k === M.i ? " on" : "";
        if (it.kind === "aud") {
          const n = S.audios.indexOf(f) + 1, t = titleOf(f);
          return (k === imgs.length ? `<div class="at-h">🎵 เสียง / เพลง (refmods/from_music/ ก่อน) → แทรก &lt;Audio N&gt;</div>` : "")
            + `<button type="button" class="at-it aud${on}" data-k="${k}" role="option" aria-selected="${k === M.i}">
            <em class="at-ico">🎵</em><span><b>${esc(t || stemOf(f))}</b><small>${esc(f)}</small></span>
            ${n ? `<i class="mono">A${n}</i>` : `<i class="add">＋</i>`}</button>`;
        }
        const pic = S.pictures.find((p) => p.file === f), slot = pic ? filled().indexOf(pic) + 1 : 0;
        return `<button type="button" class="at-it${on}" data-k="${k}" role="option" aria-selected="${k === M.i}">
          <img loading="lazy" src="${RMB.refUrl(f)}" alt=""><span><b>@${esc(pic?.name || mentionOf(f))}</b><small>${esc(f)}</small></span>
          ${slot ? `<i class="mono">P${slot}</i>` : `<i class="add">＋</i>`}</button>`;
      }).join("");
    }
    menu.innerHTML = html;
    // ไฟล์ใหม่บน Drive (เช่น from_image/ from_music/) → ดึงรายการใหม่แล้ววาดเมนูซ้ำ ไม่ต้องรีเฟรชหน้า
    if (!fresh) refreshMedia().then((changed) => { if (changed && M.ta === ta && !menu.hidden) open(ta, M.q, true); });
    const { x, y } = caretXY(ta);
    Object.assign(menu.style, { left: `${Math.max(8, x)}px`, top: `${y + 4}px` });
    menu.hidden = false;
    $$(".at-it", menu).forEach((b) => b.onmousedown = (e) => { e.preventDefault(); pick(+b.dataset.k); });
  }
  function ensureAudio(file) {
    let i = S.audios.indexOf(file);
    if (i < 0) {
      if (S.audios.filter(Boolean).length >= 4) { toast("ใส่เสียงอ้างอิงได้สูงสุด 4 ไฟล์"); return 0; }
      S.audios = S.audios.filter(Boolean); S.audios.push(file); i = S.audios.length - 1;
      RMB.renderSlots(); RMB.save();
    }
    return i + 1;
  }
  function pick(k) {
    const it = M.items[k], ta = M.ta;
    if (!it || !ta) return close();
    const token = it.kind === "aud" ? ((n) => n && `<Audio ${n}>`)(ensureAudio(it.file)) : ((n) => n && `@${n}`)(ensurePicture(it.file));
    close();
    if (!token) return;
    const a = ta.selectionStart, before = ta.value.slice(0, a).replace(AT, ""), after = ta.value.slice(a);
    const ins = token + (/^[\s,.)]/.test(after) ? "" : " ");
    ta.value = before + ins + after;
    ta.focus(); ta.selectionStart = ta.selectionEnd = before.length + ins.length;
    ta.dispatchEvent(new Event("input", { bubbles: true }));
  }
  const isPrompt = (el) => el?.matches?.("#prompt, #shots .prompt");
  document.addEventListener("input", (e) => {
    if (!isPrompt(e.target)) return;
    const ta = e.target, m = AT.exec(ta.value.slice(0, ta.selectionStart));
    if (m && (m.index === 0 || /[\s(,"'“]/.test(ta.value[m.index - 1]))) open(ta, m[1]); else if (M.ta === ta) close();
    chips(ta);
  });
  document.addEventListener("keydown", (e) => {
    if (menu.hidden || e.target !== M.ta) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault(); M.i = (M.i + (e.key === "ArrowDown" ? 1 : -1) + M.items.length) % Math.max(1, M.items.length); open(M.ta, M.q);
    } else if ((e.key === "Enter" || e.key === "Tab") && M.items.length) { e.preventDefault(); e.stopPropagation(); pick(M.i); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
  }, true);
  document.addEventListener("mousedown", (e) => { if (!menu.hidden && !menu.contains(e.target) && e.target !== M.ta) close(); });
  document.addEventListener("focusout", (e) => { if (e.target === M.ta) setTimeout(() => { if (document.activeElement !== M.ta) close(); }, 150); });
  window.addEventListener("resize", close);

  // ------------------------------------------------------------------ Visual Chips ใต้ช่อง Prompt
  function chips(ta) {
    let box = ta.nextElementSibling?.classList.contains("at-chips") ? ta.nextElementSibling : null;
    const text = ta.value;
    TOKEN.lastIndex = 0;
    if (!TOKEN.test(text)) { if (box) box.hidden = true; return; }
    if (!box) { box = document.createElement("div"); box.className = "at-chips"; ta.after(box); }
    TOKEN.lastIndex = 0;
    let html = "", last = 0, k = 0;
    const plain = (s) => esc(s.length > 90 ? s.slice(0, 40) + " … " + s.slice(-40) : s);
    const typing = !menu.hidden && M.ta === ta ? ta.selectionStart : -1;   // @ที่กำลังพิมพ์อยู่ยังไม่ต้องขึ้นชิปเตือน
    for (const m of text.matchAll(TOKEN)) {
      if (m.index + m[0].length === typing && m[1]) continue;
      html += plain(text.slice(last, m.index));
      let hit, label;
      let tip;
      if (m[3]) {   // <Audio N> → ไฟล์ในช่องเสียงลำดับ N
        const f = S.audios.filter(Boolean)[+m[3] - 1];
        html += `<span class="at-chip aud${f ? "" : " bad"}" data-s="${m.index}" data-e="${m.index + m[0].length}" title="${f ? esc(f) + ` → ส่งเข้า ComfyUI เป็น <Audio ${m[3]}>` : "ไม่มีไฟล์ในช่องเสียงลำดับนี้"}">`
          + `${f ? "🎵" : "⚠"}<b>${esc(f ? titleOf(f) || stemOf(f) : `Audio ${m[3]}`)}</b><i class="mono">A${m[3]}</i><button type="button" class="x" data-k="${k++}" aria-label="ลบชิป">✕</button></span>`;
        last = m.index + m[0].length;
        continue;
      }
      if (m[1]) { hit = lookup(m[1]); label = `@${m[1]}`; }
      else { const p = filled()[+m[2] - 1]; hit = p ? { file: p.file, n: +m[2], name: nameOf(p, +m[2] - 1) } : null; label = `Picture ${m[2]}`; }
      if (hit?.ambiguous) { tip = `ชื่อ @${m[1]} ซ้ำกันใน ${hit.ambiguous.join(", ")} · พิมพ์ @ แล้วเลือกจากเมนู (ชื่อจะมีโฟลเดอร์นำหน้า)`; hit = null; }
      const bad = !hit;
      html += `<span class="at-chip${bad ? " bad" : ""}" data-s="${m.index}" data-e="${m.index + m[0].length}" title="${esc(tip || "") || (bad ? "ไม่พบภาพนี้ใน refmods/ หรือช่อง Picture" : esc(hit.file) + (hit.n ? ` → ส่งเข้า ComfyUI เป็น <Picture ${hit.n}>` : " → จะเพิ่มลงช่องภาพตอนส่งเรนเดอร์"))}">`
        + (hit ? `<img src="${RMB.refUrl(hit.file)}" alt="">` : "⚠")
        + `<b>${esc(label)}</b>${hit?.n ? `<i class="mono">P${hit.n}</i>` : ""}<button type="button" class="x" data-k="${k++}" aria-label="ลบชิป">✕</button></span>`;
      last = m.index + m[0].length;
    }
    html += plain(text.slice(last));
    box.innerHTML = html; box.hidden = false;
    $$(".at-chip .x", box).forEach((b) => b.onclick = (e) => {
      e.preventDefault();
      const c = b.parentElement, s = +c.dataset.s, en = +c.dataset.e;
      ta.value = (ta.value.slice(0, s) + ta.value.slice(en)).replace(/ {2,}/g, " ");
      ta.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  function chipsAll() { $$("#prompt, #shots .prompt").forEach(chips); }

  // ------------------------------------------------------------------ ก่อนส่งเรนเดอร์: @ชื่อ ที่อยู่ใน refmods/ แต่ยังไม่อยู่ในช่องภาพ → เพิ่มให้
  const prev = RMB.extendRequest;
  RMB.extendRequest = (req) => {
    req = prev ? prev(req) || req : req;
    if (!RMB.curPreset().refs) return req;
    let added = 0;
    for (const s of req.shots || []) {
      for (const m of String(s.prompt || "").matchAll(/@([\w\-ก-๙]+)/g)) {
        const hit = lookup(m[1]);
        if (hit && hit.file && !hit.n) { const pic = S.pictures.find((p) => p.file === hit.file); if (!pic && ensurePicture(hit.file)) { const np = S.pictures.find((p) => p.file === hit.file); np.name = m[1]; added++; } }
      }
    }
    if (added) {
      req.characters = filled().map((x, i) => ({ name: nameOf(x, i), image: x.file, strength: 1 }));
      RMB.renderSlots(); RMB.save();
      toast(`🧍 เพิ่มภาพจาก @ชื่อ ลงช่อง Picture ${added} ภาพ (แปลงเป็น <Picture N> ให้อัตโนมัติ)`, 4500);
    }
    return req;
  };

  const prevShots = RMB.onShots;
  RMB.onShots = () => { prevShots?.(); chipsAll(); };
  RMB.mention = { chipsAll, lookup, ensurePicture, ensureAudio, mentionOf, refreshMedia };
  chipsAll();
})();
