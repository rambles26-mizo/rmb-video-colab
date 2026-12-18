// RMB Studio v3 · P4 Drama Timeline Editor (#/production/drama/timeline · เฉพาะโหมด v3)
// 3 คอลัมน์ (Shot Editor / Preview + Take / Review) เหนือแถบ Timeline แนวนอนแยกตามฉาก · ทั้งหมดพอดีจอ ไม่ต้องเลื่อนหน้า
// ใช้ข้อมูลช็อตเดิม (S.shots + takes ของ storypro.js) และคำสั่งเดิมผ่าน RMB.storyPro.* → การ์ดเดิม / Mini-Timeline / Drive ซิงก์ตรงกัน
// ไม่มีอะไรอัพสเกลเองโดยไม่กด: อัพสเกลได้จากคอลัมน์ขวา (ช็อตนี้) หรือปุ่ม "ส่งที่อนุมัติไปอัพสเกล" เท่านั้น
import { resOf, sourceOf } from "../parts/outputs.js";
import { t } from "../i18n.js";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const ourl = (r) => "api/outputs/" + String(r).split("/").map(encodeURIComponent).join("/");
const pad = (n) => String(n).padStart(2, "0");

// ---------------- ฟังก์ชันล้วน (ทดสอบด้วย node) ----------------
// สถานะของช็อตในหน้านี้: empty · busy · review (มี Take แต่ยังไม่อนุมัติ) · approved
export function shotState(s) {
  if (s?._busy) return "busy";
  if (!s?.takes?.length) return "empty";
  return s.approved ? "approved" : "review";
}

// แบ่งช็อตเป็นฉาก (ช็อตที่ไม่ได้ "ต่อเฟรม" เริ่มฉากใหม่ · เหมือน storypro.scenes) → [{ n, idx: [i...] }]
export function groupScenes(shots) {
  const out = [];
  (shots || []).forEach((s, i) => {
    if (i === 0 || !s.chain || !out.length) out.push({ n: out.length + 1, idx: [i] });
    else out[out.length - 1].idx.push(i);
  });
  return out;
}

// filter: all / review / approved + ค้นจาก prompt หรือเลขช็อต
export function matchShot(s, i, filter, q) {
  const st = shotState(s);
  if (filter === "review" && st !== "review") return false;
  if (filter === "approved" && st !== "approved") return false;
  q = String(q || "").trim().toLowerCase();
  if (!q) return true;
  return String(i + 1) === q.replace(/^#/, "") || String(s.prompt || "").toLowerCase().includes(q);
}

// สรุปแถบเครื่องมือ: ความยาวรวม (เฉพาะช็อตในตอน) · จำนวนคลิป · อนุมัติ X/Y · ช็อตที่ยังไม่เรนเดอร์
export function summary(shots) {
  const ep = (shots || []).filter((s) => !s.off);
  return {
    seconds: ep.reduce((n, s) => n + (Number(s.seconds) || 0), 0), clips: ep.length,
    approved: ep.filter((s) => shotState(s) === "approved").length,
    missing: ep.filter((s) => shotState(s) === "empty" && String(s.prompt || "").trim()).length,
  };
}

export const refTags = (prompt) => [...new Set(String(prompt || "").match(/@[\p{L}\p{N}_]{1,32}/gu) || [])];

// Take ที่เลือก → ตัวอักษร A, B, C … (แสดงบนชิปความละเอียดของคลิป เช่น "480p · A")
export function takeLetter(k) {
  const n = Number(k);
  return Number.isInteger(n) && n >= 0 ? (n < 26 ? String.fromCharCode(65 + n) : String(n + 1)) : "";
}

// P6 Finalize: Take ที่อนุมัติของช็อตในตอน → [{file, source?, take}] (ไฟล์อัพสเกลถ้ามี · source ของไฟล์อัพสเกลให้เซิร์ฟเวอร์อ่านจากชื่อ)
export function finalizeFiles(list, curOf, source) {
  const out = [];
  (list || []).forEach((s) => {
    if (!s || s.off || !s.approved) return;
    const c = curOf(s);
    if (!c?.file) return;
    const n = s.takes?.length || 0;
    out.push({ file: c.up || c.file, take: s.take ?? n - 1, ...(c.up ? {} : source ? { source } : {}) });
  });
  return out;
}

// รหัสโปรเจกต์ Manual บน Drive: YYYYMMDD_<ชื่องาน> (ตามแบบ Projects/ ของ AutoFlow) · ชื่อที่ใช้ไม่ได้ → story
export function manualProjectId(jobName, date = new Date()) {
  const d = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
  const n = String(jobName || "").replace(/[^\w\-ก-๙]+/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "").slice(0, 60) || "story";
  return `${d}_${n}`;
}

export function mountDrama({ store, RMB }) {
  const L = (k) => t(store.get("session.lang") || "th", k);
  const view = $("#storyView"), main = $("#storyMain");
  if (!view || !main) return null;
  const SP = () => RMB.storyPro;
  const shots = () => (typeof S !== "undefined" ? S.shots : []);
  const root = document.createElement("section");
  root.id = "v3Drama";
  root.className = "v3-drama";
  root.dataset.st = "timeline new";
  root.innerHTML = `
    <div class="v3-dr-back"><button class="sm" id="v3DrBack"></button></div>
    <div class="v3-dr-cols">
      <section class="v3-dr-ed v3-dr-col" aria-label="Shot Editor">
        <div class="v3-dr-h"><b id="v3DrTitle">—</b><span class="v3-dr-badge" id="v3DrBadge"></span><span class="sp"></span>
          <button class="sm" id="v3DrLegacy" title=""></button></div>
        <textarea id="v3DrPrompt" rows="6" spellcheck="false"></textarea>
        <div class="v3-dr-row">
          <label><small data-l="dr.model"></small><b class="v3-dr-ro" id="v3DrModel">—</b></label>
          <label><small data-l="dr.res"></small><b class="v3-dr-ro" id="v3DrRes">480p</b></label>
          <label><small data-l="dr.dur"></small><select id="v3DrDur">${[3, 4, 5, 6, 8, 10, 12, 15].map((n) => `<option value="${n}">${n}s</option>`).join("")}</select></label>
          <label><small data-l="dr.seed"></small><input id="v3DrSeed" type="number" min="-1" placeholder="-1"></label>
        </div>
        <div class="v3-dr-sub v3-dr-abrow"><small data-l="dr.takes"></small>
          <div class="v3-seg" id="v3DrAB"><button data-ab="0"></button><button data-ab="1"></button><button data-ab="d"></button></div></div>
        <div class="v3-dr-refs"><small data-l="dr.refs"></small><span id="v3DrRefs"></span>
          <label class="v3-dr-chain"><input type="checkbox" id="v3DrChain"> <span data-l="dr.chain"></span></label></div>
        <div class="v3-dr-acts"><button class="primary-sm" id="v3DrReroll"></button><span class="sp"></span><button class="sm" id="v3DrSave"></button></div>
      </section>
      <section class="v3-dr-pv v3-dr-col" aria-label="Preview">
        <div class="v3-dr-stage" id="v3DrStage">
          <video id="v3DrVid" playsinline controls preload="metadata"></video>
          <video id="v3DrVidB" playsinline muted preload="metadata" hidden></video>
          <div class="v3-dr-empty" id="v3DrEmpty"></div>
          <div class="v3-dr-float"><button class="v3-dr-fb" id="v3DrExpand" title=""></button><button class="v3-dr-fb" id="v3DrFull" title=""></button></div>
        </div>
        <div class="v3-dr-takes" id="v3DrTakes"></div>
      </section>
      <section class="v3-dr-rv v3-dr-col" aria-label="Review">
        <label class="v3-dr-sw"><input type="checkbox" id="v3DrEp"> <span data-l="dr.ep"></span></label>
        <button class="v3-dr-ok" id="v3DrApprove"></button>
        <div class="v3-dr-sub"><small data-l="dr.post"></small>
          <select id="v3DrUp"></select>
          <button class="sm" id="v3DrUpGo"></button></div>
        <div class="v3-dr-sub"><small data-l="dr.fps"></small>
          <select id="v3DrFps"><option value="24">24 fps</option><option value="25">25 fps</option><option value="30">30 fps</option></select></div>
        <div class="v3-dr-sub v3-dr-fix"><small data-l="dr.fix"></small>
          <textarea id="v3DrFix" rows="2" maxlength="300"></textarea>
          <button class="sm ai" id="v3DrFixGo"></button></div>
      </section>
    </div>
    <section class="v3-dr-tl" aria-label="Timeline">
      <div class="v3-dr-tb">
        <b class="mono" id="v3DrSum"></b>
        <button class="sm" id="v3DrPlay"></button><button class="sm" id="v3DrExport"></button><button class="sm" id="v3DrFinal"></button>
        <span class="v3-dr-appr mono" id="v3DrAppr"></span>
        <select id="v3DrFilter"><option value="all"></option><option value="review"></option><option value="approved"></option></select>
        <input id="v3DrQ" type="search">
        <span class="sp"></span>
        <select id="v3DrDefault" title=""><option value="0"></option><option value="1"></option></select>
        <button class="sm" id="v3DrScene"></button><button class="sm" id="v3DrMissing"></button><button class="sm" id="v3DrUpAppr"></button>
      </div>
      <div class="v3-dr-strip" id="v3DrStrip"></div>
      <div class="v3-dr-fin" id="v3DrFin" hidden role="dialog" aria-label="Finalize">
        <div class="v3-dr-finh"><b data-l="dr.fin.h"></b><span class="sp"></span><button class="sm" id="v3DrFinX">✕</button></div>
        <label><small data-l="dr.fin.proj"></small><select id="v3DrFinProj"></select></label>
        <label class="v3-dr-chk"><input type="checkbox" id="v3DrFinFull"> <span id="v3DrFinFullL"></span></label>
        <label class="v3-dr-chk"><input type="checkbox" id="v3DrFinTakes"> <span id="v3DrFinTakesL"></span></label>
        <small class="v3-dr-finnote" data-l="dr.fin.note"></small>
        <div class="v3-dr-acts"><span class="sp"></span><button class="primary-sm" id="v3DrFinGo"></button></div>
        <div class="v3-dr-finout mono" id="v3DrFinOut"></div>
      </div>
    </section>`;
  main.appendChild(root);

  let sel = 0, compare = false, sig = "", dirty = false;
  const selKey = () => localStorage.rmbDramaSel || "";
  const curShot = () => shots()[sel];
  const busyBtn = async (btn, fn) => {
    btn.disabled = true;
    try { await fn(); } catch (e) { RMB.toast?.(e.message, 6000); } finally { btn.disabled = false; }
  };
  const persist = () => { RMB.save?.(); RMB.renderShots?.(); };   // renderShots → storypro.render → paint (ซิงก์การ์ดเดิม + Drive)
  function select(i) {
    if (!shots()[i]) return;
    if (dirty) saveEdits(true);
    sel = i; compare = false;
    localStorage.rmbDramaSel = SP()?.sid(shots()[i]) || "";
    sig = ""; paint();
  }

  // ---------------- ซ้าย: Shot Editor ----------------
  function saveEdits(quiet) {
    const s = curShot(); if (!s) return;
    s.prompt = $("#v3DrPrompt").value;
    s.seconds = Number($("#v3DrDur").value) || s.seconds;
    s.chain = sel > 0 && $("#v3DrChain").checked;
    dirty = false;
    persist();
    if (!quiet) RMB.toast?.(`${L("dr.shot")} ${sel + 1}: ${L("dr.saved")}`);
  }
  function seedVal() { const n = parseInt($("#v3DrSeed").value, 10); return Number.isInteger(n) && n >= 0 ? n : null; }

  // ---------------- กลาง: Preview + Take ----------------
  function takeLabel(tk, k) {
    const r = resOf(tk.up || tk.file) || "480p";
    return `Take ${k + 1} (${r})`;
  }
  function showVideo(s) {
    const v = $("#v3DrVid"), b = $("#v3DrVidB"), cur = s && SP()?.cur(s);
    const src = cur ? ourl(cur.up || cur.file) : "";
    if (v.dataset.src !== src) { v.dataset.src = src; if (src) v.src = src; else v.removeAttribute("src"); }
    v.hidden = !src;
    $("#v3DrEmpty").hidden = !!src;
    $("#v3DrEmpty").textContent = !s ? "" : s._busy ? L("dr.rendering") : s.prompt?.trim() ? L("dr.notyet") : L("dr.noprompt");
    // A/B: Take ที่เลือก (A) เทียบกับ Take ก่อนหน้า (B) เล่นพร้อมกัน
    const n = s?.takes?.length || 0, k = s ? (s.take ?? n - 1) : -1;
    const other = compare && n > 1 ? s.takes[k > 0 ? k - 1 : 1] : null;
    $("#v3DrStage").classList.toggle("ab", !!other);
    b.hidden = !other;
    if (other) { const bs = ourl(other.up || other.file); if (b.dataset.src !== bs) { b.dataset.src = bs; b.src = bs; } }
  }
  function takes(s) {
    const box = $("#v3DrTakes");
    if (!s) { box.innerHTML = ""; return; }
    const n = s.takes?.length || 0, k = s.take ?? n - 1;
    box.innerHTML = (s.takes || []).map((tk, j) => `<button class="v3-tp${j === k ? " on" : ""}" data-k="${j}" title="seed ${esc(tk.seed ?? "?")}${tk.up ? " · upscaled" : ""}">
        ${esc(takeLabel(tk, j))}${j === k && s.approved ? " ✓" : ""}${tk.up ? ' <i class="v3-up">UP</i>' : ""}</button>`).join("")
      + `<button class="v3-tp new" data-a="new">↻ ${esc(L("dr.newtake"))}</button>`
      + (n > 1 ? `<button class="v3-tp ab${compare ? " on" : ""}" data-a="ab">A/B</button>` : "");
    $$("button[data-k]", box).forEach((b) => b.onclick = () => {
      s.take = +b.dataset.k;                 // Pin = selected_take_id ของช็อตนี้ (ซิงก์ลง Drive ผ่าน storypro)
      if (s.take !== k) s.approved = false;
      persist();
    });
    $('button[data-a="new"]', box).onclick = (e) => busyBtn(e.currentTarget, () => SP().reroll(sel, { seed: seedVal() }));
    const ab = $('button[data-a="ab"]', box);
    if (ab) ab.onclick = () => { compare = !compare; sig = ""; paint(); };
  }

  // ---------------- ขวา: Review ----------------
  function review(s) {
    const st = s ? shotState(s) : "empty";
    $("#v3DrEp").checked = !!s && !s.off;
    $("#v3DrEp").disabled = !s;
    const ap = $("#v3DrApprove");
    ap.disabled = !s?.takes?.length;
    ap.classList.toggle("on", st === "approved");
    ap.textContent = st === "approved" ? `✓ ${L("dr.approved")}` : L("dr.approve");
    const mode = s?.ab === undefined || s?.ab === null ? "d" : s.ab ? "1" : "0";
    $$("#v3DrAB button").forEach((b) => b.classList.toggle("on", b.dataset.ab === mode));
    const keys = SP()?.upKeys?.() || [];
    const upSel = $("#v3DrUp"), old = upSel.value || localStorage.rmbSpUp || "seedvr2";
    const want = keys.map((u) => u.key).join();
    if (upSel.dataset.k !== want) {
      upSel.dataset.k = want;
      upSel.innerHTML = keys.map((u) => `<option value="${esc(u.key)}">${esc(u.label)}${u.missing?.length ? " · ⚠" : ""}</option>`).join("")
        || `<option value="">—</option>`;
    }
    upSel.value = keys.some((u) => u.key === old) ? old : keys[0]?.key || "";
    const cur = s && SP()?.cur(s);
    $("#v3DrUpGo").disabled = !cur || !!cur.up || !!s._busy || !keys.length;
    $("#v3DrUpGo").textContent = cur?.up ? `✓ ${L("dr.upscaled")}` : `⬆ ${L("dr.upthis")}`;
    $("#v3DrFixGo").disabled = !s?.prompt?.trim();
  }

  // ---------------- ล่าง: Timeline ----------------
  function clip(s, i) {
    const st = shotState(s), cur = SP()?.cur(s), r = cur ? resOf(cur.up || cur.file) || "480p" : null;
    const n = s.takes?.length || 0, letter = cur && n ? takeLetter(s.take ?? n - 1) : "";
    const go = st === "empty" && String(s.prompt || "").trim()
      ? `<i class="v3-clip-go" role="button" tabindex="0" data-go="${i}" title="${esc(L("dr.quick"))}">⚡ ${esc(L("dr.quick.s"))}</i>` : "";
    return `<button class="v3-clip${i === sel ? " sel" : ""}${s.off ? " off" : ""}" data-i="${i}" data-state="${st}" title="${esc(String(s.prompt || "").slice(0, 160))}">
      <span class="v3-clip-th">${cur ? `<video muted preload="metadata" src="${esc(ourl(cur.up || cur.file))}#t=0.4"></video>` : `<i>${esc(L(st === "busy" ? "dr.rendering" : "dr.notyet"))}</i>`}
        <i class="v3-clip-st">${esc(L("dr.st." + st))}</i>${r ? `<i class="v3-clip-res">${esc(letter ? `${r} · ${letter}` : r)}</i>` : ""}${go}</span>
      <span class="v3-clip-m"><b>${i + 1}</b><span>${esc(String(s.prompt || "").slice(0, 40) || "—")}</span></span>
      <span class="v3-clip-f mono"><span>${esc(s.seconds)}s</span><span>${s.takes?.length || 0} take</span></span></button>`;
  }
  function strip() {
    const list = shots(), f = $("#v3DrFilter").value, q = $("#v3DrQ").value;
    const parts = groupScenes(list).map((g, gi) => {
      const items = g.idx.filter((i) => matchShot(list[i], i, f, q));
      if (!items.length) return "";
      let h = gi > 0 ? `<button class="v3-tr cut" data-join="${g.idx[0]}" title="${esc(L("dr.tr.join"))}">✂</button>` : "";
      h += `<div class="v3-scene"><span class="v3-scene-h mono">S${pad(g.n)}</span><div class="v3-scene-c">`;
      items.forEach((i, k) => {
        if (k > 0) h += `<button class="v3-tr" data-i="${i}" title="${esc(L("dr.tr.chain"))}">🔗</button>`;
        h += clip(list[i], i);
      });
      h += `<button class="v3-add" data-after="${g.idx[g.idx.length - 1]}" title="${esc(L("dr.addshot"))}">+</button></div></div>`;
      return h;
    });
    const html = parts.join("").replace(/^<button class="v3-tr cut"[^>]*>✂<\/button>/, "");
    $("#v3DrStrip").innerHTML = html || `<span class="v3-empty">${esc(L("dr.nomatch"))}</span>`;
    $$("#v3DrStrip .v3-tr[data-join]").forEach((b) => b.onclick = () => {      // ✂ → 🔗: รวมกับฉากก่อนหน้า (ต่อเฟรม)
      const s = list[+b.dataset.join]; s.chain = true; persist();
      RMB.toast?.(`🔗 ${L("dr.shot")} ${+b.dataset.join + 1}: ${L("dr.tr.chain")}`);
    });
    $$("#v3DrStrip .v3-clip").forEach((b) => b.onclick = () => select(+b.dataset.i));
    $$("#v3DrStrip .v3-clip-go").forEach((g) => {                                // ⚡ เรนเดอร์ช็อตว่างนี้ทันที (ไม่ต้องเลือกก่อน)
      const fire = (e) => {
        e.stopPropagation(); e.preventDefault();
        if (g.dataset.busy) return;
        g.dataset.busy = "1";
        Promise.resolve(SP().reroll(+g.dataset.go, {})).catch((err) => RMB.toast?.(err.message, 6000)).finally(() => { delete g.dataset.busy; });
      };
      g.onclick = fire;
      g.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") fire(e); };
    });
    $$("#v3DrStrip .v3-tr[data-i]").forEach((b) => b.onclick = () => {          // 🔗 → ✂: แยกเป็นฉากใหม่
      const s = list[+b.dataset.i]; s.chain = false; persist();
      RMB.toast?.(`✂ ${L("dr.shot")} ${+b.dataset.i + 1}: ${L("dr.tr.cut")}`);
    });
    $$("#v3DrStrip .v3-add").forEach((b) => b.onclick = () => {                 // + ต่อท้ายฉากนี้ (ต่อเฟรม)
      const at = +b.dataset.after + 1;
      list.splice(at, 0, { seconds: 6, chain: true, prompt: "" });
      sel = at; persist(); setTimeout(() => $("#v3DrPrompt")?.focus(), 50);
    });
    $("#v3DrStrip .v3-clip.sel")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  // ---------------- วาดทั้งหน้า ----------------
  function paint() {
    if (!root.isConnected || view.dataset.sub !== "timeline" || !document.documentElement.classList.contains("ui-v3")) return;
    const list = shots();
    if (!list.length) return;
    if (sig === "") {                       // เลือกช็อตเดิมตาม sid ที่จำไว้
      const k = list.findIndex((s) => s.sid && s.sid === selKey());
      if (k >= 0 && k !== sel && !dirty) sel = k;
    }
    if (sel >= list.length) sel = list.length - 1;
    const s = curShot();
    const nsig = JSON.stringify([store.get("session.lang"), sel, compare, $("#v3DrFilter").value, $("#v3DrQ").value, S.abDefault,
      list.map((x) => [x.prompt, x.seconds, x.chain, x.off, x.ab, x.approved, x.take, x._busy, (x.takes || []).map((y) => [y.file, y.up])])]);
    if (nsig === sig) return;
    sig = nsig;
    $$("[data-l]", root).forEach((el) => { el.textContent = L(el.dataset.l); });
    const sc = SP()?.scenes?.() || [];
    $("#v3DrTitle").textContent = s ? `${L("dr.shot")} ${sel + 1} · S${pad(sc[sel] || 1)}` : "—";
    const st = s ? shotState(s) : "empty";
    $("#v3DrBadge").textContent = L("dr.st." + st);
    $("#v3DrBadge").dataset.state = st;
    if (!dirty) {
      $("#v3DrPrompt").value = s?.prompt || "";
      const d = $("#v3DrDur");
      if (s && ![...d.options].some((o) => +o.value === +s.seconds)) d.insertAdjacentHTML("beforeend", `<option value="${+s.seconds}">${+s.seconds}s</option>`);
      d.value = String(s?.seconds ?? 5);
      $("#v3DrChain").checked = !!s?.chain && sel > 0;
    }
    $("#v3DrChain").disabled = sel === 0;
    $("#v3DrModel").textContent = RMB.curPreset?.()?.label || "—";
    const cur = s && SP()?.cur(s);
    $("#v3DrRes").textContent = cur ? resOf(cur.up || cur.file) || "480p" : S.spMode === "draft" ? "480p" : (S.size || "—");
    $("#v3DrSeed").placeholder = cur?.seed != null ? `${L("dr.last")} ${cur.seed}` : "-1";
    const tags = refTags(s?.prompt);
    $("#v3DrRefs").innerHTML = tags.length ? tags.map((x) => `<i class="v3-oc-chip">${esc(x)}</i>`).join("") : `<small class="muted">—</small>`;
    showVideo(s); takes(s); review(s);
    const sm = summary(list);
    $("#v3DrSum").textContent = `${Math.floor(sm.seconds / 60)}:${pad(Math.round(sm.seconds % 60))} · ${sm.clips} ${L("dr.clips")}`;
    $("#v3DrAppr").textContent = `${L("dr.approved")} ${sm.approved}/${sm.clips}`;
    $("#v3DrMissing").textContent = `⚡ ${L("dr.missing")}${sm.missing ? ` (${sm.missing})` : ""}`;
    $("#v3DrMissing").disabled = !sm.missing;
    const nUp = list.filter((x) => !x.off && x.approved && SP()?.cur(x) && !SP().cur(x).up && !x._busy).length;
    $("#v3DrUpAppr").textContent = `⬆ ${L("dr.upappr")}${nUp ? ` (${nUp})` : ""}`;
    $("#v3DrUpAppr").disabled = !nUp;
    $("#v3DrDefault").value = S.abDefault ? "1" : "0";
    strip();
  }

  // ---------------- ป้ายข้อความคงที่ (เปลี่ยนตามภาษา) ----------------
  function labels() {
    const set = (sel2, k, attr) => { const el = $(sel2, root); if (el) el[attr || "textContent"] = L(k); };
    set("#v3DrBack", "dr.back");
    set("#v3DrReroll", "dr.reroll"); set("#v3DrSave", "dr.save"); set("#v3DrLegacy", "dr.legacy"); set("#v3DrLegacy", "dr.legacy.tip", "title");
    set("#v3DrExpand", "dr.expand", "title"); set("#v3DrFull", "dr.full", "title");
    $("#v3DrExpand").textContent = "⤢"; $("#v3DrFull").textContent = "⛶";
    set("#v3DrFixGo", "dr.fixgo"); set("#v3DrFix", "dr.fix.ph", "placeholder");
    set("#v3DrPlay", "dr.play"); set("#v3DrExport", "dr.export"); set("#v3DrFinal", "dr.fin"); set("#v3DrFinal", "dr.fin.tip", "title"); set("#v3DrFinGo", "dr.fin.go"); set("#v3DrScene", "dr.scene"); set("#v3DrQ", "dr.search", "placeholder");
    const fo = $$("#v3DrFilter option"); ["dr.f.all", "dr.f.review", "dr.f.approved"].forEach((k, i) => { fo[i].textContent = L(k); });
    const ab = $$("#v3DrAB button"); ["dr.ab1", "dr.ab2", "dr.abdef"].forEach((k, i) => { ab[i].textContent = L(k); });
    const df = $$("#v3DrDefault option"); ["dr.def1", "dr.def2"].forEach((k, i) => { df[i].textContent = L(k); });
    set("#v3DrDefault", "dr.def.tip", "title"); set("#v3DrUpAppr", "dr.upappr.tip", "title");
    set("#v3DrPrompt", "dr.prompt.ph", "placeholder");
  }

  // ---------------- ปุ่ม ----------------
  $("#v3DrPrompt").addEventListener("input", () => { dirty = true; });
  $("#v3DrPrompt").addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && e.key === "s") { e.preventDefault(); e.stopPropagation(); saveEdits(); } });
  $("#v3DrDur").onchange = () => { dirty = true; saveEdits(true); };
  $("#v3DrChain").onchange = () => saveEdits(true);
  $("#v3DrSave").onclick = () => saveEdits();
  $("#v3DrReroll").onclick = (e) => busyBtn(e.currentTarget, async () => { if (dirty) saveEdits(true); await SP().reroll(sel, { seed: seedVal() }); });
  $("#v3DrLegacy").onclick = () => { document.documentElement.classList.add("v3-drama-legacy"); };
  $("#v3DrBack").onclick = () => { document.documentElement.classList.remove("v3-drama-legacy"); sig = ""; paint(); };
  $("#v3DrExpand").onclick = () => { root.classList.toggle("expand"); };
  $("#v3DrFull").onclick = () => { const st = $("#v3DrStage"); (document.fullscreenElement ? document.exitFullscreen() : st.requestFullscreen?.())?.catch?.(() => {}); };
  const vA = $("#v3DrVid"), vB = $("#v3DrVidB");
  vA.addEventListener("play", () => { if (!vB.hidden) { vB.currentTime = vA.currentTime; vB.play().catch(() => {}); } });
  vA.addEventListener("pause", () => vB.pause());
  vA.addEventListener("seeked", () => { if (!vB.hidden) vB.currentTime = vA.currentTime; });
  $("#v3DrEp").onchange = (e) => { const s = curShot(); if (!s) return; s.off = !e.target.checked; if (!s.off) delete s.off; persist(); };
  $("#v3DrApprove").onclick = () => { const s = curShot(); if (!s?.takes?.length) return; s.approved = !s.approved; persist(); };
  $$("#v3DrAB button").forEach((b) => b.onclick = () => {
    const s = curShot(); if (!s) return;
    if (b.dataset.ab === "d") delete s.ab; else s.ab = b.dataset.ab === "1";
    persist();
  });
  $("#v3DrDefault").onchange = (e) => { S.abDefault = e.target.value === "1"; persist(); };
  $("#v3DrUp").onchange = (e) => { localStorage.rmbSpUp = e.target.value; };
  $("#v3DrUpGo").onclick = (e) => busyBtn(e.currentTarget, () => SP().upscaleShots([sel], $("#v3DrUp").value));
  $("#v3DrUpAppr").onclick = (e) => busyBtn(e.currentTarget, () => {
    const idx = shots().map((x, i) => (!x.off && x.approved && SP().cur(x) && !SP().cur(x).up && !x._busy ? i : -1)).filter((i) => i >= 0);
    return SP().upscaleShots(idx, $("#v3DrUp").value);
  });
  $("#v3DrFixGo").onclick = (e) => busyBtn(e.currentTarget, async () => {
    if (dirty) saveEdits(true);
    await SP().fixShot(sel, $("#v3DrFix").value, true);
    $("#v3DrFix").value = "";
    dirty = false; sig = ""; paint();
  });
  $("#v3DrFix").addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("#v3DrFixGo").click(); } });
  $("#v3DrPlay").onclick = () => SP().playAll();
  const expKey = () => "rmbLastExport:" + (S.jobName || "story");
  $("#v3DrExport").onclick = (e) => busyBtn(e.currentTarget, async () => {
    const r = await SP().merge({ fps: Number($("#v3DrFps").value) || null });
    if (r?.file) localStorage[expKey()] = r.file;           // ไฟล์รวมล่าสุด → ใช้ตอน Finalize
  });

  // ---------------- P6 Finalize → Projects/<id>/06_Final/ (ชื่อไฟล์แบบมีโครงสร้าง) ----------------
  const fin = $("#v3DrFin");
  const finTakes = () => finalizeFiles(shots(), (x) => SP()?.cur(x), sourceOf({ mode: RMB.curPreset?.()?.mode || "" }));
  function finOpen() {
    const af = (store.get("overview")?.autoflow?.projects || []).map((p) => ({ id: p.project_id, label: `${p.title || p.project_id} · AutoFlow`, create: false }));
    const mk = "rmbFinalPid:" + (S.jobName || "story");
    const manual = localStorage[mk] || manualProjectId(S.jobName);
    const opts = [{ id: manual, label: `${manual} · ${L("dr.fin.manual")}`, create: true }, ...af.filter((p) => p.id !== manual)];
    const want = localStorage["rmbFinalSel:" + (S.jobName || "story")];   // ค่าเริ่มต้น = โปรเจกต์ Manual ของงานนี้ (จำที่เลือกล่าสุด)
    const sel = $("#v3DrFinProj");
    sel.innerHTML = opts.map((o) => `<option value="${esc(o.id)}" data-create="${o.create ? 1 : 0}">${esc(o.label)}</option>`).join("");
    sel.value = opts.some((o) => o.id === want) ? want : manual;
    const full = localStorage[expKey()] || "";
    $("#v3DrFinFull").checked = !!full; $("#v3DrFinFull").disabled = !full;
    $("#v3DrFinFullL").textContent = full ? `${L("dr.fin.full")}: ${full.split("/").pop()}` : L("dr.fin.nofull");
    const tk = finTakes();
    $("#v3DrFinTakes").checked = tk.length > 0; $("#v3DrFinTakes").disabled = !tk.length;
    $("#v3DrFinTakesL").textContent = `${L("dr.fin.takes")} (${tk.length})`;
    $("#v3DrFinOut").textContent = "";
    fin.hidden = false;
  }
  $("#v3DrFinal").onclick = () => (fin.hidden ? finOpen() : (fin.hidden = true));
  $("#v3DrFinX").onclick = () => { fin.hidden = true; };
  $("#v3DrFinGo").onclick = (e) => busyBtn(e.currentTarget, async () => {
    const files = [...($("#v3DrFinFull").checked && localStorage[expKey()] ? [{ file: localStorage[expKey()], take: "full" }] : []),
      ...($("#v3DrFinTakes").checked ? finTakes() : [])];
    if (!files.length) throw new Error(L("dr.fin.none"));
    const sel = $("#v3DrFinProj"), opt = sel.selectedOptions[0];
    const r = await RMB.api("api/finalize", { project: sel.value, files, create: opt?.dataset.create === "1" });
    if (opt?.dataset.create === "1") localStorage["rmbFinalPid:" + (S.jobName || "story")] = sel.value;
    localStorage["rmbFinalSel:" + (S.jobName || "story")] = sel.value;
    const n = r.files.filter((x) => !x.skipped).length, skip = r.files.length - n;
    $("#v3DrFinOut").textContent = `✓ ${r.rel_dir}/ · ${n} ${L("dr.fin.copied")}${skip ? ` · ${L("dr.fin.skipped")} ${skip}` : ""}\n` + r.files.map((x) => x.name).join("\n");
    RMB.toast?.(`🏁 Finalize ${n} → ${r.rel_dir}/`, 6000);
  });
  $("#v3DrMissing").onclick = (e) => busyBtn(e.currentTarget, () => SP().renderMissing());
  $("#v3DrScene").onclick = () => {
    if (dirty) saveEdits(true);
    shots().push({ seconds: 6, chain: false, prompt: "" });
    sel = shots().length - 1; persist(); setTimeout(() => $("#v3DrPrompt")?.focus(), 50);
  };
  $("#v3DrFilter").onchange = () => paint();
  $("#v3DrQ").addEventListener("input", () => paint());
  // ← / → เลือกช็อตก่อนหน้า / ถัดไป (เมื่อไม่ได้พิมพ์อยู่)
  root.addEventListener("keydown", (e) => {
    if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
    if (e.key === "ArrowRight") { e.preventDefault(); select(Math.min(shots().length - 1, sel + 1)); }
    if (e.key === "ArrowLeft") { e.preventDefault(); select(Math.max(0, sel - 1)); }
  });

  // storypro.render() เรียก RMB.storyTabsPaint ทุกครั้งที่ช็อต / Take / สถานะงานเปลี่ยน → วาดหน้านี้ตาม
  const prevPaint = RMB.storyTabsPaint;
  RMB.storyTabsPaint = (...a) => { prevPaint?.(...a); paint(); };
  new MutationObserver(() => { sig = ""; paint(); }).observe(view, { attributes: true, attributeFilter: ["data-sub", "hidden"] });
  store.subscribe("session.lang", () => { labels(); sig = ""; paint(); });
  labels();
  paint();
  return { paint, select, el: root, state: () => ({ sel, compare, dirty }) };
}
