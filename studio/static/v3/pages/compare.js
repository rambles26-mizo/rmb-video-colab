// RMB Studio v3 · P6.7 Before / After Pro · #/enhance/compare (เฉพาะโหมด v3 · Classic ยังใช้หน้าต่าง compare.js เดิม)
// เลือก Clip A / Clip B จาก outputs/ → ซ้าย-ขวา หรือ รูดเทียบ · ป้ายสูตร steps | sampler | model | resolution | seed
// เล่นพร้อมกัน / เริ่ม 0:00 / ทีละเฟรม / ความเร็ว / เสียงจาก A หรือ B / ซูม · ตารางเทียบค่า
// Export วิดีโอเทียบ (FFmpeg บน CPU) · ใช้สูตร A/B (seed เดิม / seed ใหม่) → Video Studio
// API: GET /api/upscale/sources · GET /api/recipe?file=&b= · GET /api/compare · POST /api/compare/export
import { t } from "../i18n.js";
import { parse } from "../router.js";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const outUrl = (rel) => "api/outputs/" + String(rel).split("/").map(encodeURIComponent).join("/");

// ---------------- ฟังก์ชันล้วน (ทดสอบด้วย node) ----------------
export const SPEEDS = [0.25, 0.5, 1];
export const ZOOMS = [1, 2, 4];
export function frameStep(time, fps, dir, duration) {
  const f = 1 / (Number(fps) > 0 ? Number(fps) : 24);
  const n = Math.round((Number(time) || 0) / f) + (dir < 0 ? -1 : 1);
  return Math.max(0, Math.min(Number(duration) > 0 ? Number(duration) : Infinity, +(n * f).toFixed(4)));
}
export function tc(s, fps = 24) {
  s = Math.max(0, Number(s) || 0);
  const m = Math.floor(s / 60), sec = Math.floor(s % 60), fr = Math.floor((s - Math.floor(s)) * (fps || 24) + 1e-6);
  return `${m}:${String(sec).padStart(2, "0")}.${String(fr).padStart(2, "0")}`;
}
export function badgeParts(r) {
  if (!r) return [];
  const v = (x, f = (y) => y) => (x === null || x === undefined || x === "" ? "—" : f(x));
  return [v(r.steps, (x) => `steps ${x}`), v(r.sampler), v(r.model), v(r.resolution), v(r.seed, (x) => `seed ${x}`)];
}
export function diffHtml(rows, L) {
  return (rows || []).map((d) => `<tr class="${d.same ? "" : "diff"}"><th>${esc(L ? L("cp.k." + d.key) : d.key)}</th>`
    + `<td>${esc(d.a ?? "—")}</td><td>${esc(d.b ?? "—")}</td></tr>`).join("");
}

export function mountCompare({ store, RMB }) {
  const L = (k) => t(store.get("session.lang") || "th", k);
  const host = $("#toolsView");
  if (!host) return null;
  const html = document.documentElement;
  const root = document.createElement("section");
  root.id = "v3Compare";
  root.className = "v3-compare";
  root.innerHTML = `
    <div class="v3-cp-tb">
      <b class="v3-cp-title" data-l="cp.title"></b>
      <label class="v3-cp-pick"><i class="v3-cp-ab a">A</i><select id="v3CpA"></select></label>
      <button class="sm" id="v3CpSwap" title="">⇄</button>
      <label class="v3-cp-pick"><i class="v3-cp-ab b">B</i><select id="v3CpB"></select></label>
      <span class="sp"></span>
      <div class="v3-seg" id="v3CpMode"><button data-v="sbs"></button><button data-v="slider"></button></div>
      <button class="sm" id="v3CpDiffBtn" aria-pressed="false"></button>
    </div>
    <div class="v3-cp-stage" id="v3CpStage" data-mode="sbs">
      <div class="v3-cp-pane" data-k="b"><div class="v3-cp-badge" id="v3CpBadgeB"></div><div class="v3-cp-vw"><video id="v3CpVB" playsinline preload="auto" loop></video></div></div>
      <div class="v3-cp-pane" data-k="a"><div class="v3-cp-badge" id="v3CpBadgeA"></div><div class="v3-cp-vw"><video id="v3CpVA" playsinline preload="auto" loop></video></div></div>
      <div class="v3-cp-line" id="v3CpLine"><i>⇆</i></div>
      <div class="v3-seg v3-cp-zoom" id="v3CpZoom">${ZOOMS.map((z) => `<button data-v="${z}">${z === 1 ? "100%" : z + "x"}</button>`).join("")}</div>
      <div class="v3-empty v3-cp-none" id="v3CpNone"></div>
    </div>
    <div class="v3-cp-tr">
      <button class="primary-sm" id="v3CpPlay"></button>
      <button class="sm" id="v3CpRestart" title="">⏮ 0:00</button>
      <button class="sm" id="v3CpPrev" title="">‹ 1f</button>
      <button class="sm" id="v3CpNext" title="">1f ›</button>
      <span class="mono v3-cp-tc" id="v3CpTc">0:00.00</span>
      <span class="sp"></span>
      <small data-l="cp.speed"></small><div class="v3-seg" id="v3CpSpeed">${SPEEDS.map((s) => `<button data-v="${s}">${s}x</button>`).join("")}</div>
      <small data-l="cp.audio"></small><div class="v3-seg" id="v3CpAudio"><button data-v="a">Clip A</button><button data-v="b">Clip B</button><button data-v="off">🔇</button></div>
    </div>
    <table class="v3-cp-diff" id="v3CpDiff" hidden><thead><tr><th></th><th>Clip A</th><th>Clip B</th></tr></thead><tbody></tbody></table>
    <div class="v3-cp-bar">
      <select id="v3CpExMode"><option value="sbs"></option><option value="slider"></option></select>
      <label class="v3-cp-sw"><input type="checkbox" id="v3CpBurn" checked> <span data-l="cp.burn"></span></label>
      <button class="primary-sm" id="v3CpExport"></button>
      <span class="v3-cp-out" id="v3CpOut"></span>
      <span class="sp"></span>
      <button class="sm" data-use="a" data-seed="same"></button><button class="sm" data-use="a" data-seed="new"></button>
      <button class="sm" data-use="b" data-seed="same"></button><button class="sm" data-use="b" data-seed="new"></button>
    </div>`;
  host.appendChild(root);

  const vA = $("#v3CpVA", root), vB = $("#v3CpVB", root);
  const st = { a: "", b: "", ra: null, rb: null, diff: [], mode: localStorage.rmbCpMode || "sbs", zoom: 1, speed: 1,
    audio: localStorage.rmbCpAudio || "a", pos: 50, showDiff: localStorage.rmbCpDiff === "1", files: [], raf: 0, out: null };
  const fps = () => st.ra?.fps || st.rb?.fps || 24;
  const busy = async (btn, fn) => { btn.disabled = true; try { await fn(); } catch (e) { RMB.toast?.(e.message, 6000); } finally { btn.disabled = false; } };

  function labels() {
    $$("[data-l]", root).forEach((el) => { el.textContent = L(el.dataset.l); });
    $('#v3CpMode [data-v="sbs"]').textContent = L("cp.sbs");
    $('#v3CpMode [data-v="slider"]').textContent = L("cp.slider");
    $('#v3CpExMode option[value="sbs"]').textContent = "Side-by-Side";
    $('#v3CpExMode option[value="slider"]').textContent = "Slider";
    $("#v3CpDiffBtn").textContent = L("cp.diff");
    $("#v3CpSwap").title = L("cp.swap");
    $("#v3CpRestart").title = L("cp.restart");
    $("#v3CpPrev").title = L("cp.prev");
    $("#v3CpNext").title = L("cp.next");
    $("#v3CpExport").textContent = L("cp.export");
    $("#v3CpNone").textContent = L("cp.none");
    $$("[data-use]", root).forEach((b) => {
      b.textContent = b.dataset.seed === "same" ? L("cp.use").replace("{k}", b.dataset.use.toUpperCase()) : L("cp.usenew").replace("{k}", b.dataset.use.toUpperCase());
    });
    playLabel();
  }
  const playLabel = () => { $("#v3CpPlay").textContent = vA.paused ? L("cp.play") : L("cp.pause"); };

  // ---------------- โหลด
  async function loadFiles() {
    const d = await RMB.api("api/upscale/sources");
    st.files = (d.files || []).map((x) => x.file);
    const opts = (cur) => `<option value="">—</option>` + [...new Set([cur, ...st.files].filter(Boolean))]
      .map((f) => `<option value="${esc(f)}"${f === cur ? " selected" : ""}>${esc(f)}</option>`).join("");
    $("#v3CpA").innerHTML = opts(st.a);
    $("#v3CpB").innerHTML = opts(st.b);
  }
  async function loadPair() {
    stopSync();
    st.out = null;
    vA.pause(); vB.pause();
    for (const [v, f] of [[vA, st.a], [vB, st.b]]) {
      if (f) { if (v.dataset.f !== f) { v.src = outUrl(f); v.dataset.f = f; } } else { v.removeAttribute("src"); v.dataset.f = ""; v.load(); }
    }
    st.ra = st.rb = null; st.diff = [];
    if (st.a && st.b) {
      const d = await RMB.api(`api/recipe?file=${encodeURIComponent(st.a)}&b=${encodeURIComponent(st.b)}`);
      st.ra = d.a; st.rb = d.b; st.diff = d.diff || [];
    } else if (st.a || st.b) {
      const r = await RMB.api("api/recipe?file=" + encodeURIComponent(st.a || st.b));
      if (st.a) st.ra = r; else st.rb = r;
    }
    const ar = st.ra?.width ? `${st.ra.width} / ${st.ra.height}` : st.rb?.width ? `${st.rb.width} / ${st.rb.height}` : "16 / 9";
    root.style.setProperty("--cp-ar", ar);
    paint();
    startSync();
  }

  // ---------------- วาด
  function paint() {
    const stage = $("#v3CpStage");
    stage.dataset.mode = st.mode;
    stage.dataset.has = st.a && st.b ? "1" : "";
    $$("#v3CpMode button").forEach((b) => b.classList.toggle("on", b.dataset.v === st.mode));
    $$("#v3CpZoom button").forEach((b) => b.classList.toggle("on", Number(b.dataset.v) === st.zoom));
    $$("#v3CpSpeed button").forEach((b) => b.classList.toggle("on", Number(b.dataset.v) === st.speed));
    $$("#v3CpAudio button").forEach((b) => b.classList.toggle("on", b.dataset.v === st.audio));
    root.style.setProperty("--cp-zoom", st.zoom);
    root.style.setProperty("--cp-pos", st.pos + "%");
    for (const [k, r] of [["A", st.ra], ["B", st.rb]]) {
      $("#v3CpBadge" + k).innerHTML = r ? `<b>${k}</b>${badgeParts(r).map((x) => `<span>${esc(x)}</span>`).join("")}${r.upscale ? `<span class="up">↑ ${esc(r.upscale)}</span>` : ""}` : "";
    }
    $("#v3CpDiffBtn").classList.toggle("on", st.showDiff);
    $("#v3CpDiffBtn").setAttribute("aria-pressed", String(st.showDiff));
    $("#v3CpDiff").hidden = !st.showDiff || !st.diff.length;
    $("#v3CpDiff tbody").innerHTML = diffHtml(st.diff, L);
    $("#v3CpExMode").value = st.mode;
    $("#v3CpExport").disabled = !(st.a && st.b);
    $$("[data-use]", root).forEach((b) => { const r = b.dataset.use === "a" ? st.ra : st.rb; b.disabled = !r?.job || !r.rerunnable; b.title = r?.job ? `${r.name || r.job} · ${r.preset}` : L("cp.nojob"); });
    $("#v3CpOut").innerHTML = st.out ? `<a href="${esc(outUrl(st.out))}" target="_blank" rel="noopener">⬇ ${esc(st.out.split("/").pop())}</a>` : "";
    applyAudio();
    for (const v of [vA, vB]) v.playbackRate = st.speed;
    playLabel();
  }
  function applyAudio() { vA.muted = st.audio !== "a"; vB.muted = st.audio !== "b"; }

  // ---------------- เล่นพร้อมกัน (A = ตัวหลัก · B ตาม ±1 เฟรม)
  function sync() {
    if (st.a && st.b && !vA.paused && Math.abs(vB.currentTime - vA.currentTime) > 1 / fps()) vB.currentTime = vA.currentTime;
    $("#v3CpTc").textContent = tc(vA.currentTime, fps());
    st.raf = requestAnimationFrame(sync);
  }
  const startSync = () => { cancelAnimationFrame(st.raf); st.raf = requestAnimationFrame(sync); };
  const stopSync = () => cancelAnimationFrame(st.raf);
  function play() {
    if (!st.a) return;
    if (vA.paused) { vB.currentTime = vA.currentTime; Promise.all([vA.play(), st.b ? vB.play() : null]).catch(() => {}); }
    else { vA.pause(); vB.pause(); vB.currentTime = vA.currentTime; }
  }
  function seek(time) { vA.pause(); vB.pause(); vA.currentTime = time; vB.currentTime = time; $("#v3CpTc").textContent = tc(time, fps()); }
  vA.addEventListener("play", playLabel);
  vA.addEventListener("pause", playLabel);

  // ---------------- รูดเทียบ: ลากบนภาพ
  const stage = $("#v3CpStage");
  let drag = false;
  const fromEvent = (e) => { const r = stage.getBoundingClientRect(); st.pos = Math.max(0, Math.min(100, ((e.clientX - r.left) / r.width) * 100)); root.style.setProperty("--cp-pos", st.pos + "%"); };
  stage.addEventListener("pointerdown", (e) => { if (st.mode !== "slider" || e.target.closest(".v3-cp-zoom")) return; drag = true; stage.setPointerCapture(e.pointerId); fromEvent(e); });
  stage.addEventListener("pointermove", (e) => { if (drag) fromEvent(e); });
  stage.addEventListener("pointerup", () => { drag = false; });

  // ---------------- ปุ่ม
  $("#v3CpA").onchange = (e) => { st.a = e.target.value; loadPair().catch((x) => RMB.toast?.(x.message, 6000)); };
  $("#v3CpB").onchange = (e) => { st.b = e.target.value; loadPair().catch((x) => RMB.toast?.(x.message, 6000)); };
  $("#v3CpSwap").onclick = () => { [st.a, st.b] = [st.b, st.a]; $("#v3CpA").value = st.a; $("#v3CpB").value = st.b; loadPair().catch(() => {}); };
  $$("#v3CpMode button").forEach((b) => b.onclick = () => { st.mode = b.dataset.v; localStorage.rmbCpMode = st.mode; paint(); });
  $$("#v3CpZoom button").forEach((b) => b.onclick = (e) => { e.stopPropagation(); st.zoom = Number(b.dataset.v); paint(); });
  $$("#v3CpSpeed button").forEach((b) => b.onclick = () => { st.speed = Number(b.dataset.v); paint(); });
  $$("#v3CpAudio button").forEach((b) => b.onclick = () => { st.audio = b.dataset.v; localStorage.rmbCpAudio = st.audio; paint(); });
  $("#v3CpDiffBtn").onclick = () => { st.showDiff = !st.showDiff; localStorage.rmbCpDiff = st.showDiff ? "1" : "0"; paint(); };
  $("#v3CpPlay").onclick = play;
  $("#v3CpRestart").onclick = () => { seek(0); };
  $("#v3CpPrev").onclick = () => seek(frameStep(vA.currentTime, fps(), -1, vA.duration));
  $("#v3CpNext").onclick = () => seek(frameStep(vA.currentTime, fps(), 1, vA.duration));
  $("#v3CpExport").onclick = (e) => busy(e.currentTarget, async () => {
    RMB.toast?.(`⏳ ${L("cp.exporting")}`, 8000);
    const d = await RMB.api("api/compare/export", { a: st.a, b: st.b, mode: $("#v3CpExMode").value, pos: st.pos,
      badges: $("#v3CpBurn").checked, audio: st.audio === "b" ? "b" : "a" });
    st.out = d.file; paint();
    RMB.toast?.(`✅ ${d.file}`, 5000);
  });
  $$("[data-use]", root).forEach((b) => b.onclick = () => busy(b, async () => {
    const r = b.dataset.use === "a" ? st.ra : st.rb;
    if (!r?.job || !RMB.reuseJob) throw new Error(L("cp.nojob"));
    vA.pause(); vB.pause();
    await RMB.reuseJob(r.job, b.dataset.seed === "new" ? { newSeed: true } : { seed: r.seed });
  }));
  root.addEventListener("keydown", (e) => {
    if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
    if (e.key === " ") { e.preventDefault(); play(); }
    else if (e.key === "," || e.key === ".") { e.preventDefault(); (e.key === "," ? $("#v3CpPrev") : $("#v3CpNext")).click(); }
  });

  // เปิดจาก ⇆ Before/After เดิม (คลัง / Upscale / ใต้จอ) → หน้านี้พร้อมคู่ไฟล์
  const legacyCompare = RMB.compare;
  RMB.compare = async (rel) => {
    if (!html.classList.contains("ui-v3")) return legacyCompare?.(rel);
    try {
      const d = await RMB.api("api/compare?file=" + encodeURIComponent(rel));
      if (d.kind !== "video") return legacyCompare?.(rel);
      RMB.v3?.go?.("enhance/compare", { query: { a: d.before, b: d.after } });
    } catch (e) { RMB.toast?.(e.message, 6000); }
  };

  function onRoute() {
    const on = html.classList.contains("ui-v3") && store.get("session.route")?.path === "enhance/compare";
    html.classList.toggle("v3-compare-on", on);
    if (!on) { vA.pause(); vB.pause(); stopSync(); return; }
    labels();
    const q = parse(location.hash).query || {};
    const changed = (q.a && q.a !== st.a) || (q.b && q.b !== st.b);
    if (q.a) st.a = q.a;
    if (q.b) st.b = q.b;
    loadFiles().then(() => (changed || !st.ra ? loadPair() : (paint(), startSync()))).catch((e) => RMB.toast?.(e.message, 6000));
  }
  store.subscribe("session.route", onRoute);
  window.addEventListener("hashchange", () => { if (html.classList.contains("v3-compare-on")) onRoute(); });
  store.subscribe("session.lang", () => { labels(); paint(); });
  labels();
  onRoute();
  return { el: root, load: loadPair, state: () => ({ a: st.a, b: st.b, mode: st.mode, zoom: st.zoom, speed: st.speed, audio: st.audio,
    pos: st.pos, diff: st.diff.length, out: st.out, ra: st.ra, rb: st.rb, t: vA.currentTime }) };
}
