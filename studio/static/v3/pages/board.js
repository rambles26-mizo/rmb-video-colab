// RMB Studio v3 · v2.33 Drama / Storyboard Board (#/production/drama/board · เฉพาะโหมด v3)
// โครง 2 คอลัมน์เหมือนหน้า Video / Image:
//   ซ้าย (~360px): บท + ✨ แตกช็อตอัตโนมัติ · นักแสดงที่ล็อก <Picture 1..N> · สัดส่วน / สไตล์ / ความยาวต่อช็อต · CTA สร้างภาพ Storyboard ทั้งหมด
//   ขวา: สรุป (กี่ช็อต · กี่วิ) + Grid / Timeline · การ์ดช็อต (ภาพ · เลข · ความยาว · ฉาก/กล้อง · จุดสถานะ) · แถบล่าง Render Video / Export MP4
// ไม่เขียนระบบใหม่: แตกช็อต = #splitBtn เดิม · วิดีโอ = RMB.storyPro.reroll · รวม MP4 = RMB.storyPro.merge · ข้อมูลอยู่ใน S.shots เดิม
// ภาพ Storyboard: ส่งงาน preset ภาพนิ่ง (โหมด image) 1 งานต่อช็อต → เก็บไฟล์ที่ s.image (outputs/) · Approve ภาพ = s.okImg
// Classic ไม่เปลี่ยน: แท็บ "board" มีเฉพาะเมื่อ html.ui-v3 (storytabs.js) และ CSS ทุกกฎผูกกับ html.ui-v3
import { t } from "../i18n.js";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const refUrl = (rel) => "api/refmods/" + String(rel).split("/").map(encodeURIComponent).join("/");
const outUrl = (rel) => "api/outputs/" + String(rel).split("/").map(encodeURIComponent).join("/");
const relOf = (it) => (it ? [it.subfolder, it.filename].filter(Boolean).join("/") : "");
const LS_JOBS = "rmbBoardJobs";

// ---------------- ฟังก์ชันล้วน (ทดสอบด้วย node) ----------------
export const DURS = [3, 4, 5, 6, 8, 10];
export const STYLES = [
  { k: "cine", label: "Cinematic", text: "Cinematic live-action, soft natural light, 35mm film grain" },
  { k: "anime", label: "Anime", text: "Anime key visual, clean line art, vibrant cel shading" },
  { k: "3d", label: "3D Animation", text: "Stylized 3D animation, soft global illumination, expressive characters" },
  { k: "noir", label: "Noir", text: "Film noir, high-contrast black and white, hard shadows" },
  { k: "water", label: "Watercolor", text: "Watercolor storyboard, loose brush strokes, paper texture" },
];
export const IMG_EXT = /\.(png|jpe?g|webp|gif)$/i;
export const isImg = (f) => IMG_EXT.test(String(f || ""));

// สถานะการ์ด: pending | image (มีภาพ) | video (มีวิดีโอ) | approved · busy = มีงานค้าง
export function boardStatus(s, busy = false) {
  if (!s) return "pending";
  if (busy || s._busy) return "busy";
  const hasVid = (s.takes || []).some((x) => x.file);
  if ((s.okImg && (s.image || hasVid)) || (s.approved && hasVid)) return "approved";
  if (hasVid) return "video";
  if (s.image) return "image";
  return "pending";
}
export const STATUS_KEYS = ["pending", "image", "video", "approved"];

const CAMS = [
  [/extreme close[- ]?up|ecu\b/i, "Extreme close-up"], [/close[- ]?up|ใกล้/i, "Close-up"], [/medium shot|mid shot|ครึ่งตัว/i, "Medium shot"],
  [/wide shot|establishing|long shot|มุมกว้าง/i, "Wide shot"], [/over[- ]the[- ]shoulder|ots\b/i, "Over-the-shoulder"],
  [/aerial|drone|มุมสูง/i, "Aerial"], [/tracking|follow/i, "Tracking"], [/dolly|push[- ]in|ดันเข้า/i, "Dolly-in"],
  [/pan\b|panning|แพน/i, "Pan"], [/tilt/i, "Tilt"], [/zoom/i, "Zoom"], [/handheld/i, "Handheld"], [/orbit|360/i, "Orbit"],
];
// โน้ตกล้องจาก Prompt (ไม่เจอ = "")
export function cameraNote(prompt) {
  const out = [];
  for (const [re, name] of CAMS) if (re.test(prompt || "") && !out.includes(name)) out.push(name);
  return out.slice(0, 2).join(" · ");
}
// ฉาก S01, S02 … : ช็อตที่ไม่ได้ต่อเฟรมเริ่มฉากใหม่ (เหมือน storypro.scenes)
export function sceneNums(shots) {
  let n = 0;
  return (shots || []).map((s, i) => (i === 0 || !s.chain ? ++n : n));
}
export function summary(shots) {
  const live = (shots || []).filter((s) => (s.prompt || "").trim());
  const sec = live.reduce((a, s) => a + (Number(s.seconds) || 0), 0);
  const cnt = { pending: 0, image: 0, video: 0, approved: 0, busy: 0 };
  live.forEach((s) => cnt[boardStatus(s)]++);
  return { shots: live.length, seconds: Math.round(sec * 10) / 10, ...cnt };
}
// ช็อตที่จะเรนเดอร์วิดีโอด้วยปุ่ม Render Video for Approved Shots: Approve แล้ว + ยังไม่มีวิดีโอ + ไม่ติดงาน
export function renderTargets(shots) {
  return (shots || []).map((s, i) => (s.okImg && (s.prompt || "").trim() && !(s.takes || []).some((x) => x.file) && !s._busy && !s.off ? i : -1)).filter((i) => i >= 0);
}
// คำขอสร้างภาพ Storyboard ของ 1 ช็อต (ต่อยอดจาก buildRequestFull ของหน้าเดิม)
export function imageRequest(base, shot, idx, presetKey, style) {
  const req = { ...(base || {}) };
  req.preset = presetKey;
  req.style = style ?? req.style ?? "";
  req.upscale = "off";
  req.concat = false;
  req.ref_videos = []; req.ref_audios = [];
  req.shots = [{ prompt: shot.prompt, seconds: 5, chain: false }];
  req.seed = -1;
  req.name = `${(base && base.name) || "story"}_sb${String(idx + 1).padStart(2, "0")}`;
  return req;
}

export function mountBoard({ store, RMB }) {
  const L = (k) => t(store.get("session.lang") || "th", k);
  const view = $("#storyView"), main = $("#storyMain"), seg = $("#storySeg");
  if (!view || !main) return null;
  const html = document.documentElement;
  const shots = () => (typeof S !== "undefined" && Array.isArray(S.shots) ? S.shots : []);
  const st = () => (typeof S !== "undefined" ? S : {});

  // ปุ่มแท็บ "Board" หน้าแรกในแถบแท็บเดิม
  if (seg && !$('button[data-k="board"]', seg)) {
    const b = document.createElement("button");
    b.dataset.k = "board"; b.setAttribute("role", "tab"); b.id = "v3BdTab";
    seg.prepend(b);
    b.onclick = () => RMB.storySub?.("board");
  }

  const root = document.createElement("section");
  root.id = "v3Board";
  root.className = "v3-board";
  root.dataset.st = "board new";
  root.innerHTML = `
    <aside class="v3-bd-left" aria-label="Storyboard setup">
      <section class="v3-bd-sec">
        <div class="v3-bd-h"><b data-l="bd.script"></b><span class="sp"></span><label class="v3-bd-n"><small data-l="bd.count"></small><input id="v3BdN" type="number" min="1" max="12"></label></div>
        <textarea id="v3BdScript" rows="7" spellcheck="false"></textarea>
        <button class="v3-bd-split" id="v3BdSplit"></button>
      </section>
      <section class="v3-bd-sec">
        <div class="v3-bd-h"><b data-l="bd.cast"></b><span class="v3-bd-badge" id="v3BdCastN">0</span><span class="sp"></span><button class="sm" id="v3BdCastAdd"></button></div>
        <div class="v3-bd-cast" id="v3BdCast"></div>
        <div class="tiny muted" id="v3BdLock"></div>
      </section>
      <section class="v3-bd-sec">
        <div class="v3-bd-h"><b data-l="bd.global"></b></div>
        <div class="v3-bd-fmt">
          <div class="v3-bd-f"><small data-l="bd.aspect"></small><div class="v3-seg" id="v3BdAr"><button data-ar="9:16">9:16</button><button data-ar="16:9">16:9</button></div></div>
          <div class="v3-bd-f"><small data-l="bd.dur"></small><select id="v3BdDur">${DURS.map((n) => `<option value="${n}">${n}s</option>`).join("")}</select></div>
        </div>
        <small class="v3-bd-lbl" data-l="bd.style"></small>
        <div class="v3-bd-chips" id="v3BdChips">${STYLES.map((x) => `<button class="v3-bd-chip" data-k="${x.k}" title="${esc(x.text)}">${esc(x.label)}</button>`).join("")}</div>
        <textarea id="v3BdStyle" rows="2" spellcheck="false"></textarea>
        <div class="tiny muted" id="v3BdImgModel"></div>
      </section>
      <div class="v3-bd-gen"><button class="v3-bd-cta" id="v3BdGen"></button><div class="tiny muted" id="v3BdGenNote"></div></div>
    </aside>
    <section class="v3-bd-right" aria-label="Storyboard">
      <header class="v3-bd-top">
        <div class="v3-bd-sum"><b id="v3BdSum">—</b><small class="muted" id="v3BdCounts"></small></div>
        <span class="sp"></span>
        <div class="v3-seg" id="v3BdView" role="radiogroup"><button data-v="grid" class="on" aria-checked="true"></button><button data-v="timeline" aria-checked="false"></button></div>
      </header>
      <div class="v3-bd-grid" id="v3BdGrid"></div>
      <footer class="v3-bd-batch">
        <span class="v3-bd-legend" id="v3BdLegend"></span><span class="sp"></span>
        <button class="sm" id="v3BdRender"></button>
        <button class="primary-sm" id="v3BdExport"></button>
      </footer>
    </section>`;
  const after = seg && seg.parentNode === main ? seg.nextSibling : main.firstChild;
  main.insertBefore(root, after);

  // ---------------- ป้ายข้อความ (TH / EN) ----------------
  function labels() {
    $$("[data-l]", root).forEach((el) => { el.textContent = L(el.dataset.l); });
    const tab = $("#v3BdTab"); if (tab) { tab.textContent = "🧩 " + L("bd.tab"); tab.title = L("bd.tab.t"); }
    $("#v3BdScript").placeholder = L("bd.script.ph");
    $("#v3BdN").placeholder = L("bd.auto");
    $("#v3BdSplit").textContent = L("bd.split");
    $("#v3BdCastAdd").textContent = "＋ " + L("bd.cast.add");
    $("#v3BdStyle").placeholder = L("bd.style.ph");
    $("#v3BdGen").textContent = L("bd.gen");
    $('#v3BdView [data-v="grid"]').textContent = "▦ " + L("bd.grid");
    $('#v3BdView [data-v="timeline"]').textContent = "⏱ " + L("bd.timeline");
    $("#v3BdRender").textContent = "▶ " + L("bd.render");
    $("#v3BdExport").textContent = "🎬 " + L("bd.export");
  }

  // ---------------- งานสร้างภาพ (เก็บใน localStorage กันรีเฟรชหน้าแล้วหาย) ----------------
  let jobs = {};
  try { jobs = JSON.parse(localStorage[LS_JOBS] || "{}") || {}; } catch (_) { jobs = {}; }
  const keep = () => { localStorage[LS_JOBS] = JSON.stringify(jobs); };
  const busySids = () => new Set(Object.values(jobs));
  const sidOf = (s) => (RMB.storyPro?.sid ? RMB.storyPro.sid(s) : (s.sid ||= Math.random().toString(36).slice(2, 10)));

  function imagePreset() {
    const ps = RMB.state?.presets || [];
    const want = st().presetByMode?.image;
    return ps.find((p) => p.key === want && p.mode === "image") || ps.find((p) => p.mode === "image") || null;
  }

  let polling = 0;
  async function poll() {
    clearTimeout(polling);
    const ids = Object.keys(jobs);
    if (!ids.length) return;
    let changed = false;
    for (const id of ids) {
      let j;
      try { j = await RMB.api(`api/jobs/${id}`); } catch (e) { if (/404|ไม่พบ/.test(e.message)) { delete jobs[id]; changed = true; } continue; }
      if (["running", "queued", "waiting"].includes(j.status)) continue;
      const s = shots().find((x) => x.sid === jobs[id]);
      delete jobs[id]; changed = true;
      if (j.status !== "done") { RMB.toast?.(`${L("bd.imgfail")}: ${j.error || j.status}`, 6000); continue; }
      const r = (j.results || [])[0];
      const file = r ? relOf(r.file) : relOf(j.full);
      if (s && file) { s.image = file; s.okImg = false; if (s.ffFrom && s.ffFrom !== file) { delete s.first_frame; delete s.ffFrom; } }
    }
    if (changed) { keep(); RMB.save?.(); paint(true); }
    if (Object.keys(jobs).length) polling = setTimeout(poll, 3000);
  }

  async function genImages(idx) {
    const p = imagePreset();
    if (!p) throw new Error(L("bd.noimg"));
    const list = idx.filter((i) => (shots()[i]?.prompt || "").trim() && !busySids().has(sidOf(shots()[i])));
    if (!list.length) throw new Error(L("bd.nothing"));
    const base = RMB.buildRequestFull ? RMB.buildRequestFull() : {};
    for (const i of list) {
      const s = shots()[i];
      const job = await RMB.api("api/jobs", imageRequest(base, s, i, p.key, st().style));
      jobs[job.id] = sidOf(s);
    }
    keep(); paint(true); poll();
    RMB.toast?.(`🖼 ${L("bd.sent")} ${list.length} ${L("bd.shots")} (${p.label || p.key})`, 4500);
    return list.length;
  }

  // วิดีโอของช็อต: ภาพ Storyboard (ถ้ามี) เป็นเฟรมแรก → RMB.storyPro.reroll
  async function renderVideo(i) {
    const s = shots()[i];
    if (!s) return;
    if (s.image && isImg(s.image) && s.ffFrom !== s.image) {
      try { const r = await RMB.api("api/outputs/to-ref", { file: s.image }); s.first_frame = r.name; s.ffFrom = s.image; if (RMB.state && r.media) RMB.state.media = r.media; }
      catch (_) { /* ไม่มีภาพ → เรนเดอร์จาก Prompt อย่างเดียว */ }
    }
    await RMB.storyPro.reroll(i);
  }

  // ---------------- ซ้าย: ผูกกับช่องเดิม ----------------
  const script = $("#script"), splitN = $("#splitN"), lockSel = $("#lockImg");
  $("#v3BdScript").addEventListener("input", (e) => { if (script) script.value = e.target.value; });
  $("#v3BdN").addEventListener("input", (e) => { if (splitN) splitN.value = e.target.value; });
  // แตกช็อต: ใช้ปุ่มเดิม แต่ไม่ให้เด้งไปแท็บ Storyboard & VDO (คงอยู่บน Board)
  let hold = false;
  const prevSub = RMB.storySub;
  if (prevSub) RMB.storySub = (k, q) => (hold && k === "shots" ? prevSub("board", true) : prevSub(k, q));
  $("#v3BdSplit").onclick = () => {
    const b = $("#splitBtn"); if (!b) return;
    if (script) script.value = $("#v3BdScript").value;
    if (splitN) splitN.value = $("#v3BdN").value;
    hold = true; b.click();
    const me = $("#v3BdSplit"); me.disabled = true;
    const tick = setInterval(() => { if (!b.disabled) { clearInterval(tick); hold = false; me.disabled = false; paint(true); } }, 200);
  };
  $("#v3BdCastAdd").onclick = () => RMB.storySub?.("chars");
  $$("#v3BdAr button").forEach((b) => b.onclick = () => { $(`#aspect button[data-ar="${b.dataset.ar}"]`)?.click(); paint(true); });
  $("#v3BdDur").onchange = (e) => {
    const n = Number(e.target.value) || 6;
    shots().forEach((s) => { s.seconds = n; });
    localStorage.rmbBoardDur = String(n);
    RMB.renderShots?.(); RMB.save?.(); RMB.storyPro?.render?.(); paint(true);
  };
  const styleIn = $("#v3BdStyle");
  const setStyle = (v) => { const el = $("#style"); if (el) { el.value = v; el.dispatchEvent(new Event("input")); el.dispatchEvent(new Event("change")); } if (typeof S !== "undefined") S.style = v; RMB.save?.(); paint(true); };
  styleIn.addEventListener("change", () => setStyle(styleIn.value));
  $$("#v3BdChips button").forEach((b) => b.onclick = () => { const x = STYLES.find((y) => y.k === b.dataset.k); styleIn.value = x.text; setStyle(x.text); });
  const run = (btn, fn) => async () => {
    if (btn.disabled) return;
    btn.disabled = true;
    try { await fn(); } catch (e) { RMB.toast?.(e.message, 6000); } finally { btn.disabled = false; paint(true); }
  };
  // ช็อตที่ยังไม่มีภาพก่อน · มีครบแล้ว = สร้างใหม่ทั้งหมด
  $("#v3BdGen").onclick = run($("#v3BdGen"), () => {
    const all = shots().map((_, i) => i), miss = all.filter((i) => !shots()[i].image);
    return genImages(miss.length ? miss : all);
  });

  // ---------------- ขวา: การ์ดช็อต ----------------
  $$("#v3BdView button").forEach((b) => b.onclick = () => { if (b.dataset.v === "timeline") RMB.storySub?.("timeline"); });
  $("#v3BdRender").onclick = run($("#v3BdRender"), async () => {
    const idx = renderTargets(shots());
    if (!idx.length) throw new Error(L("bd.noappr"));
    for (const i of idx) await renderVideo(i);
    RMB.toast?.(`▶ ${L("bd.rendering")} ${idx.length} ${L("bd.shots")}`, 4500);
  });
  $("#v3BdExport").onclick = run($("#v3BdExport"), () => RMB.storyPro.merge());

  const editing = new Set();
  function card(s, i, sc, busy) {
    const ss = boardStatus(s, busy);
    const tk = RMB.storyPro?.cur?.(s);
    const vid = tk?.file ? (tk.up || tk.file) : "";
    const thumb = vid ? `<video muted loop playsinline preload="metadata" src="${outUrl(vid)}#t=0.4"></video>`
      : s.image ? (isImg(s.image) ? `<img loading="lazy" src="${outUrl(s.image)}" alt="">` : `<video muted playsinline preload="metadata" src="${outUrl(s.image)}#t=0.4"></video>`)
        : `<span class="v3-bd-ph">${ss === "busy" ? "⏳" : "🖼"}</span>`;
    const cam = cameraNote(s.prompt);
    const okLabel = ss === "approved" ? "✓ " + L("bd.approved") : L("bd.approve");
    const ed = editing.has(s.sid);
    return `<article class="v3-bd-card" data-i="${i}" data-ss="${ss}">
      <div class="v3-bd-th">${thumb}<span class="v3-bd-no mono">${String(i + 1).padStart(2, "0")}</span><span class="v3-bd-dur mono">${Number(s.seconds) || 0}s</span>
        <span class="v3-bd-dot" title="${esc(L("bd.st." + ss))}"></span></div>
      <div class="v3-bd-body">
        <div class="v3-bd-meta"><b class="mono">S${String(sc).padStart(2, "0")}</b>${cam ? `<span>· ${esc(cam)}</span>` : ""}<span class="sp"></span><em class="v3-bd-stl">${esc(L("bd.st." + ss))}</em></div>
        ${ed ? `<textarea class="v3-bd-edit" rows="4">${esc(s.prompt)}</textarea>` : `<p class="v3-bd-note" title="${esc(s.prompt)}">${esc((s.prompt || "").trim() || L("bd.noprompt"))}</p>`}
        <div class="v3-bd-acts">
          ${ed ? `<button class="sm primary-sm" data-a="save">${L("bd.save")}</button><button class="sm" data-a="cancel">${L("bd.cancel")}</button>`
            : `<button class="sm" data-a="reroll" title="${esc(L(s.image && !vid ? "bd.reroll.img" : vid ? "bd.reroll.vid" : "bd.reroll.img"))}">↻ ${L("bd.reroll")}</button>
          <button class="sm" data-a="edit">✎ ${L("bd.edit")}</button>
          <button class="sm v3-bd-ok${ss === "approved" ? " on" : ""}" data-a="ok" ${s.image || vid ? "" : "disabled"}>${okLabel}</button>
          <button class="sm" data-a="send" title="${esc(L("bd.send.t"))}">→ ${L("bd.send")}</button>`}
        </div>
      </div></article>`;
  }

  let sig = "";
  function paint(force) {
    if (!view || view.dataset.sub !== "board") return;
    const list = shots(), busy = busySids(), sc = sceneNums(list);
    const lang = store.get("session.lang") || "th";
    const key = JSON.stringify([lang, [...editing], [...busy], st().aspect, st().style, list.map((s) => [s.prompt, s.seconds, s.image, s.okImg, s.approved, s._busy, s.chain, s.take, (s.takes || []).length, s.sid]),
      (st().pictures || []).map((p) => p.file), st().storyLock]);
    if (!force && key === sig) return;
    sig = key;
    // ซ้าย
    if (document.activeElement !== $("#v3BdScript") && script) $("#v3BdScript").value = script.value;
    if (document.activeElement !== $("#v3BdN") && splitN) $("#v3BdN").value = splitN.value;
    if (document.activeElement !== styleIn) styleIn.value = st().style || "";
    $$("#v3BdAr button").forEach((b) => b.classList.toggle("on", b.dataset.ar === st().aspect));
    const durs = list.map((s) => Number(s.seconds) || 0);
    const d0 = durs.length && durs.every((x) => x === durs[0]) ? durs[0] : Number(localStorage.rmbBoardDur) || 6;
    const dsel = $("#v3BdDur");
    if (![...dsel.options].some((o) => +o.value === d0)) dsel.insertAdjacentHTML("beforeend", `<option value="${d0}">${d0}s</option>`);
    dsel.value = String(d0);
    $$("#v3BdChips button").forEach((b) => b.classList.toggle("on", STYLES.find((x) => x.k === b.dataset.k)?.text === (st().style || "")));
    const pics = (st().pictures || []).filter((p) => p.file);
    const lock = st().storyLock || "";
    setTxt("#v3BdCastN", String(pics.length));
    $("#v3BdCast").innerHTML = pics.length ? pics.map((p, k) => `<button class="v3-bd-actor${p.file === lock ? " locked" : ""}" data-f="${esc(p.file)}" title="${esc(p.file)}">
        <img loading="lazy" src="${refUrl(p.file)}" alt=""><span class="mono">&lt;Picture ${k + 1}&gt;</span>${p.name ? `<small>@${esc(p.name)}</small>` : ""}</button>`).join("")
      : `<div class="v3-bd-empty small">${esc(L("bd.cast.empty"))}</div>`;
    $$("#v3BdCast [data-f]").forEach((b) => b.onclick = () => {
      if (!lockSel || ![...lockSel.options].some((o) => o.value === b.dataset.f)) return RMB.toast?.(L("bd.cast.nolock"));
      lockSel.value = b.dataset.f; lockSel.dispatchEvent(new Event("change")); paint(true);
    });
    setTxt("#v3BdLock", lock ? `🔒 ${L("bd.lock")}: ${lock}` : L("bd.lock.hint"));
    const ip = imagePreset();
    setTxt("#v3BdImgModel", ip ? `🖼 ${L("bd.imgmodel")}: ${ip.label || ip.key}` : L("bd.noimg"));
    const live = list.filter((s) => (s.prompt || "").trim());
    $("#v3BdGen").disabled = !live.length || !ip;
    const missing = live.filter((s) => !s.image).length;
    setTxt("#v3BdGenNote", live.length ? (missing ? `${missing} ${L("bd.needimg")}` : L("bd.allimg")) : L("bd.nolive"));
    // ขวา
    const sm = summary(list);
    setTxt("#v3BdSum", `${sm.shots} ${L("bd.shots")} · ${sm.seconds} ${L("bd.sec")}`);
    setTxt("#v3BdCounts", sm.shots ? STATUS_KEYS.map((k) => `${sm[k]} ${L("bd.st." + k)}`).join(" · ") : "");
    $("#v3BdLegend").innerHTML = STATUS_KEYS.map((k) => `<span><i data-ss="${k}"></i>${esc(L("bd.st." + k))}</span>`).join("");
    const grid = $("#v3BdGrid");
    grid.dataset.ar = st().aspect === "9:16" ? "916" : "169";
    grid.innerHTML = list.length ? list.map((s, i) => card(s, i, sc[i], busy.has(s.sid))).join("")
      : `<div class="v3-bd-none"><b>${esc(L("bd.none"))}</b><small>${esc(L("bd.none.t"))}</small></div>`;
    $("#v3BdRender").disabled = !renderTargets(list).length;
    $("#v3BdExport").disabled = list.filter((s) => RMB.storyPro?.cur?.(s)?.file).length < 2;
  }
  const setTxt = (sel, v) => { const el = $(sel); if (el && el.textContent !== v) el.textContent = v; };

  $("#v3BdGrid").addEventListener("click", async (e) => {
    const b = e.target.closest("button[data-a]"); if (!b) return;
    const c = b.closest(".v3-bd-card"), i = +c.dataset.i, s = shots()[i]; if (!s) return;
    const a = b.dataset.a;
    try {
      if (a === "edit") { editing.add(sidOf(s)); paint(true); $(".v3-bd-card[data-i=\"" + i + "\"] .v3-bd-edit")?.focus(); }
      else if (a === "cancel") { editing.delete(s.sid); paint(true); }
      else if (a === "save") {
        s.prompt = $(".v3-bd-edit", c).value; editing.delete(s.sid);
        RMB.renderShots?.(); RMB.save?.(); RMB.storyPro?.render?.(); paint(true);
      } else if (a === "ok") { s.okImg = !(boardStatus(s) === "approved"); if (!s.okImg) s.approved = false; RMB.save?.(); RMB.storyPro?.render?.(); paint(true); }
      else if (a === "reroll") {
        b.disabled = true;
        if ((s.takes || []).some((x) => x.file)) await renderVideo(i); else await genImages([i]);
      } else if (a === "send") sendToVideo(s);
    } catch (err) { RMB.toast?.(err.message, 6000); paint(true); }
  });
  $("#v3BdGrid").addEventListener("keydown", (e) => {
    if (!e.target.classList.contains("v3-bd-edit")) return;
    e.stopPropagation();
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) $(".v3-bd-acts [data-a=\"save\"]", e.target.closest(".v3-bd-card"))?.click();
    if (e.key === "Escape") $(".v3-bd-acts [data-a=\"cancel\"]", e.target.closest(".v3-bd-card"))?.click();
  });
  $("#v3BdGrid").addEventListener("mouseover", (e) => { const v = e.target.closest(".v3-bd-th video"); if (v && v.paused) v.play().catch(() => {}); });
  $("#v3BdGrid").addEventListener("mouseout", (e) => { const v = e.target.closest(".v3-bd-th video"); if (v && !v.paused) v.pause(); });

  // → Video Studio: Prompt + ความยาว (+ ภาพ Storyboard เป็นเฟรมแรก ถ้ามี) แล้วเปิดหน้า Video
  async function sendToVideo(s) {
    if (typeof S === "undefined") return;
    S.prompt = s.prompt || "";
    const p = $("#prompt"); if (p) { p.value = S.prompt; p.dispatchEvent(new Event("input")); }
    const db = $(`#durStd button[data-s="${s.seconds}"], #durLong button[data-s="${s.seconds}"]`);
    if (db) db.click(); else S.seconds = Number(s.seconds) || S.seconds;
    if (s.image && isImg(s.image)) {
      try { const r = await RMB.api("api/outputs/to-ref", { file: s.image }); if (RMB.state && r.media) RMB.state.media = r.media; S.firstFrame = r.name; } catch (_) { /* ไม่มีภาพ = ส่ง Prompt อย่างเดียว */ }
    }
    RMB.save?.();
    RMB.v3?.go ? RMB.v3.go("create/video") : (location.hash = "#/create/video");
    RMB.toast?.(`→ ${L("bd.sent.video")}`, 3500);
  }

  // ---------------- อัปเดตเมื่อข้อมูลเปลี่ยน ----------------
  const prevShots = RMB.onShots;
  RMB.onShots = (...a) => { prevShots?.(...a); paint(); };
  const prevTabs = RMB.storyTabsPaint;
  if (prevTabs) RMB.storyTabsPaint = (...a) => { prevTabs(...a); paint(); };
  setInterval(() => { if (html.classList.contains("v3-board-on")) paint(); }, 1500);

  function onSub() {
    const on = html.classList.contains("ui-v3") && view.dataset.sub === "board" && document.body.dataset.view === "story";
    html.classList.toggle("v3-board-on", on);
    if (on) { paint(true); poll(); }
  }
  new MutationObserver(onSub).observe(view, { attributes: true, attributeFilter: ["data-sub"] });
  new MutationObserver(onSub).observe(document.body, { attributes: true, attributeFilter: ["data-view"] });
  // เปิด #/production/drama (ไม่มีแท็บ) = Board
  store.subscribe("session.route", () => {
    const r = store.get("session.route");
    if (r?.path === "production/drama" && !r.tab && html.classList.contains("ui-v3")) RMB.storySub?.("board");
  });
  store.subscribe("session.lang", () => { labels(); paint(true); });
  labels();
  const r0 = store.get("session.route");
  if (r0?.path === "production/drama" && !r0.tab) RMB.storySub?.("board");
  onSub();
  if (Object.keys(jobs).length) poll();
  return { el: root, paint, genImages, renderVideo, sendToVideo, state: () => ({ on: html.classList.contains("v3-board-on"), jobs: { ...jobs }, editing: [...editing], sum: summary(shots()) }) };
}
