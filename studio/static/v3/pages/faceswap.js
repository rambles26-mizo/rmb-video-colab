// RMB Studio v3 · v2.34 🎭 Face Swap (ComfyUI-ReActor) · #/create/faceswap (เฉพาะโหมด v3 · Classic ไม่เปลี่ยน)
// โครง 2 คอลัมน์เหมือนหน้า Video / Board:
//   ซ้าย (~360px): ⚠ ลิขสิทธิ์ inswapper (non-commercial) · 1 ภาพหน้า · 2 วิดีโอต้นแบบ · 3 ซ่อมหน้า None / CodeFormer / GFPGAN
//                  · ▾ ขั้นสูง (ตัวหาหน้า, เพศ, ลำดับหน้า, เก็บเสียงเดิม) · สถานะโหนด / โมเดล · ปุ่ม 🎭 สลับหน้า
//   ขวา: BEFORE (วิดีโอต้นแบบ) | AFTER (ผล) เล่นพร้อมกัน · สถานะงาน · ผลงาน Face Swap ล่าสุด
// API: GET /api/faceswap/status · POST /api/faceswap · ไฟล์ผล outputs/faceswap/ · อัปโหลดเข้า refmods/ ด้วย /api/refs/upload เดิม
import { t } from "../i18n.js";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const refUrl = (rel) => "api/refmods/" + String(rel).split("/").map(encodeURIComponent).join("/");
const outUrl = (rel) => "api/outputs/" + String(rel).split("/").map(encodeURIComponent).join("/");
const relOf = (it) => (it ? [it.subfolder, it.filename].filter(Boolean).join("/") : "");
const LS = "rmbFaceSwap";

// ---------------- ฟังก์ชันล้วน (ทดสอบด้วย node) ----------------
export const RESTORE = ["none", "codeformer", "gfpgan"];
export const PATH = "create/faceswap";
// สถานะโมเดล → ป้าย: local = พร้อม · drive = มีบน Drive (ลิงก์ให้ตอนเรนเดอร์) · missing = โหลดให้อัตโนมัติครั้งแรก
export function modelBadge(st) {
  return st === "local" ? { k: "ok", icon: "✓" } : st === "drive" ? { k: "drive", icon: "☁" } : st === "missing" ? { k: "dl", icon: "⬇" } : { k: "off", icon: "–" };
}
// พร้อมกดสลับหน้าหรือยัง: ต้องมีภาพหน้า + วิดีโอ และไม่มีงานค้าง
export function canRun(sel, busy) {
  return !!(sel && sel.face && sel.video) && !busy;
}
// คำขอที่ส่งไป /api/faceswap
export function requestOf(sel) {
  const restore = RESTORE.includes(sel.restore) ? sel.restore : "codeformer";
  return {
    face: sel.face, video: sel.video, restore,
    visibility: Number(sel.visibility ?? 1), codeformer_weight: Number(sel.weight ?? 0.5),
    detector: sel.detector || "retinaface_resnet50", gender: sel.gender || "no", faces_index: String(sel.index ?? "0"),
    keep_audio: sel.audio !== false, name: sel.name || "faceswap",
  };
}
// ผลงาน Face Swap จาก /api/jobs (ใหม่สุดก่อน)
export function recentSwaps(jobs, n = 8) {
  return (jobs || []).filter((j) => j.mode === "faceswap" && j.status === "done" && j.full)
    .map((j) => ({ id: j.id, file: relOf(j.full), at: j.finished_at || j.created_at || 0 })).slice(0, n);
}

export function mountFaceSwap({ store, RMB }) {
  const L = (k) => t(store.get("session.lang") || "th", k);
  const host = $("#toolsView");
  if (!host) return null;
  const html = document.documentElement;
  let sel = { face: "", video: "", restore: "codeformer", visibility: 1, weight: 0.5, detector: "retinaface_resnet50", gender: "no", index: "0", audio: true };
  try { sel = { ...sel, ...JSON.parse(localStorage[LS] || "{}") }; } catch (_) { /* ค่าตั้งต้น */ }
  const keep = () => { localStorage[LS] = JSON.stringify(sel); };
  let status = null, job = null, out = "", recent = [], timer = 0;

  const root = document.createElement("section");
  root.id = "v3FaceSwap";
  root.className = "v3-faceswap";
  root.innerHTML = `
    <aside class="v3-fs-left" aria-label="Face Swap setup">
      <div class="v3-fs-head"><b data-l="fs.title"></b><span class="v3-fs-tag">ReActor · inswapper_128</span></div>
      <div class="v3-fs-lic" id="v3FsLic" role="note"></div>
      <section class="v3-fs-sec">
        <div class="v3-fs-h"><i>1</i><b data-l="fs.face"></b><span class="sp"></span><label class="sm v3-fs-up"><input type="file" accept="image/*" id="v3FsFaceUp" hidden><span data-l="fs.upload"></span></label></div>
        <div class="v3-fs-faces" id="v3FsFaces"></div>
      </section>
      <section class="v3-fs-sec">
        <div class="v3-fs-h"><i>2</i><b data-l="fs.video"></b><span class="sp"></span><label class="sm v3-fs-up"><input type="file" accept="video/*" id="v3FsVidUp" hidden><span data-l="fs.upload"></span></label></div>
        <select id="v3FsVideo"></select>
        <small class="muted" id="v3FsVidInfo"></small>
      </section>
      <section class="v3-fs-sec">
        <div class="v3-fs-h"><i>3</i><b data-l="fs.restore"></b></div>
        <div class="v3-seg" id="v3FsRestore">${RESTORE.map((k) => `<button data-k="${k}"></button>`).join("")}</div>
        <label class="v3-fs-rng"><small data-l="fs.vis"></small><input type="range" id="v3FsVis" min="0.1" max="1" step="0.05"><b class="mono" id="v3FsVisV"></b></label>
        <label class="v3-fs-rng" id="v3FsWRow"><small data-l="fs.weight"></small><input type="range" id="v3FsW" min="0" max="1" step="0.05"><b class="mono" id="v3FsWV"></b></label>
      </section>
      <details class="v3-fs-sec v3-fs-adv">
        <summary><b data-l="fs.adv"></b></summary>
        <div class="v3-fs-grid">
          <label><small data-l="fs.det"></small><select id="v3FsDet"></select></label>
          <label><small data-l="fs.gender"></small><select id="v3FsGender"><option value="no"></option><option value="female"></option><option value="male"></option></select></label>
          <label><small data-l="fs.index"></small><input id="v3FsIndex" placeholder="0"></label>
          <label class="v3-fs-chk"><input type="checkbox" id="v3FsAudio"> <span data-l="fs.audio"></span></label>
        </div>
      </details>
      <section class="v3-fs-sec">
        <div class="v3-fs-h"><b data-l="fs.status"></b><span class="sp"></span><button class="sm" id="v3FsRefresh">⟳</button></div>
        <ul class="v3-fs-st" id="v3FsStatus"></ul>
      </section>
      <div class="v3-fs-gen"><button class="v3-fs-cta" id="v3FsGo"></button><small class="muted" id="v3FsNote"></small></div>
    </aside>
    <section class="v3-fs-right" aria-label="Before / After">
      <div class="v3-fs-pair">
        <figure><figcaption>BEFORE <small class="muted" data-l="fs.before"></small></figcaption><div class="v3-fs-v"><video id="v3FsBefore" muted playsinline loop preload="metadata"></video><span class="v3-fs-empty" id="v3FsBeforeE"></span></div></figure>
        <figure><figcaption>AFTER <small class="muted" data-l="fs.after"></small></figcaption><div class="v3-fs-v"><video id="v3FsAfter" playsinline loop preload="metadata"></video><span class="v3-fs-empty" id="v3FsAfterE"></span></div></figure>
      </div>
      <div class="v3-fs-bar"><button class="sm" id="v3FsPlay">▶</button><span class="v3-fs-job" id="v3FsJob"></span><span class="sp"></span>
        <div class="v3-fs-prog"><i id="v3FsProg"></i></div><button class="sm" id="v3FsOpen" disabled></button></div>
      <div class="v3-fs-recent"><b data-l="fs.recent"></b><div class="v3-fs-rlist" id="v3FsRecent"></div></div>
    </section>`;
  host.appendChild(root);
  const vB = $("#v3FsBefore"), vA = $("#v3FsAfter");

  function labels() {
    $$("[data-l]", root).forEach((el) => { el.textContent = L(el.dataset.l); });
    $("#v3FsLic").textContent = "⚠ " + L("fs.license");
    $$("#v3FsRestore button").forEach((b) => { b.textContent = L("fs.r." + b.dataset.k); });
    $$("#v3FsGender option").forEach((o) => { o.textContent = L("fs.g." + o.value); });
    $("#v3FsGo").textContent = "🎭 " + L("fs.go");
    $("#v3FsOpen").textContent = "📁 " + L("fs.open");
    $("#v3FsRefresh").title = L("fs.refresh");
  }

  // ---------------- ซ้าย ----------------
  const media = () => RMB.state?.media || { images: [], videos: [] };
  function paintLeft() {
    const imgs = (media().images || []).slice(-60).reverse();
    $("#v3FsFaces").innerHTML = imgs.length ? imgs.map((f) => `<button class="v3-fs-face${f === sel.face ? " on" : ""}" data-f="${esc(f)}" title="${esc(f)}"><img loading="lazy" src="${refUrl(f)}" alt=""></button>`).join("")
      : `<div class="v3-fs-none small">${esc(L("fs.noface"))}</div>`;
    const vids = media().videos || [];
    $("#v3FsVideo").innerHTML = `<option value="">— ${esc(L("fs.pickvid"))} —</option>` + vids.map((f) => `<option value="${esc(f)}"${f === sel.video ? " selected" : ""}>${esc(f)}</option>`).join("");
    $$("#v3FsRestore button").forEach((b) => b.classList.toggle("on", b.dataset.k === sel.restore));
    $("#v3FsVis").value = sel.visibility; $("#v3FsVisV").textContent = Number(sel.visibility).toFixed(2);
    $("#v3FsW").value = sel.weight; $("#v3FsWV").textContent = Number(sel.weight).toFixed(2);
    $("#v3FsWRow").hidden = sel.restore !== "codeformer";
    $("#v3FsVis").disabled = sel.restore === "none";
    const dets = status?.detectors || ["retinaface_resnet50", "retinaface_mobile0.25", "YOLOv5l", "YOLOv5n"];
    $("#v3FsDet").innerHTML = dets.map((d) => `<option${d === sel.detector ? " selected" : ""}>${esc(d)}</option>`).join("");
    $("#v3FsGender").value = sel.gender; $("#v3FsIndex").value = sel.index; $("#v3FsAudio").checked = sel.audio !== false;
    paintStatus(); paintStage();
  }
  function paintStatus() {
    const s = status;
    const row = (label, st, note) => { const b = modelBadge(st); return `<li data-k="${b.k}"><i>${b.icon}</i><span>${esc(label)}</span><small class="muted">${esc(note)}</small></li>`; };
    if (!s) { $("#v3FsStatus").innerHTML = `<li data-k="off"><i>…</i><span>${esc(L("fs.checking"))}</span></li>`; return; }
    const node = s.node === true ? "local" : s.node === false ? "missing" : null;
    const rest = sel.restore === "none" ? null : s.models?.[sel.restore];
    $("#v3FsStatus").innerHTML = row("ComfyUI-ReActor", node, s.node === true ? L("fs.st.ready") : s.node === false ? L(s.node_dir ? "fs.st.restart" : "fs.st.nodeauto") : L("fs.st.offline"))
      + row("inswapper_128.onnx", s.models?.inswapper, L("fs.st." + (s.models?.inswapper || "missing")))
      + (rest ? row(sel.restore === "codeformer" ? "codeformer-v0.1.0.pth" : "GFPGANv1.4.pth", rest, L("fs.st." + rest)) : "");
  }
  const save = () => { keep(); paintLeft(); };
  $("#v3FsFaces").addEventListener("click", (e) => { const b = e.target.closest("[data-f]"); if (b) { sel.face = b.dataset.f; save(); } });
  $("#v3FsVideo").onchange = (e) => { sel.video = e.target.value; save(); };
  $$("#v3FsRestore button").forEach((b) => b.onclick = () => { sel.restore = b.dataset.k; save(); });
  $("#v3FsVis").oninput = (e) => { sel.visibility = +e.target.value; $("#v3FsVisV").textContent = sel.visibility.toFixed(2); keep(); };
  $("#v3FsW").oninput = (e) => { sel.weight = +e.target.value; $("#v3FsWV").textContent = sel.weight.toFixed(2); keep(); };
  $("#v3FsDet").onchange = (e) => { sel.detector = e.target.value; keep(); };
  $("#v3FsGender").onchange = (e) => { sel.gender = e.target.value; keep(); };
  $("#v3FsIndex").onchange = (e) => { sel.index = e.target.value.trim() || "0"; keep(); };
  $("#v3FsAudio").onchange = (e) => { sel.audio = e.target.checked; keep(); };
  async function upload(file, key) {
    const fd = new FormData(); fd.append("file", file, file.name);
    RMB.toast?.(`⏳ ${L("fs.uploading")} ${file.name}`, 60000);
    try {
      const r = await RMB.api("api/refs/upload", fd);
      if (RMB.state) { RMB.state.media = r.media; RMB.state.refmods = r.media.images; }
      sel[key] = r.name; save();
      RMB.toast?.(`✓ refmods/${r.name}`);
    } catch (e) { RMB.toast?.(e.message, 6000); }
  }
  $("#v3FsFaceUp").onchange = (e) => { const f = e.target.files[0]; if (f) upload(f, "face"); e.target.value = ""; };
  $("#v3FsVidUp").onchange = (e) => { const f = e.target.files[0]; if (f) upload(f, "video"); e.target.value = ""; };
  async function loadStatus() {
    try { status = await RMB.api("api/faceswap/status"); } catch (_) { status = null; }
    paintStatus();
  }
  $("#v3FsRefresh").onclick = () => loadStatus();

  // ---------------- ขวา ----------------
  function paintStage() {
    const src = sel.video ? refUrl(sel.video) : "";
    if (vB.getAttribute("src") !== src) { if (src) vB.src = src; else vB.removeAttribute("src"); }
    $("#v3FsBeforeE").hidden = !!src; $("#v3FsBeforeE").textContent = L("fs.nobefore");
    const o = out ? outUrl(out) : "";
    if (vA.getAttribute("src") !== o) { if (o) vA.src = o; else vA.removeAttribute("src"); }
    $("#v3FsAfterE").hidden = !!o; $("#v3FsAfterE").textContent = L("fs.noafter");
    $("#v3FsOpen").disabled = !out;
    const busy = job && ["queued", "running"].includes(job.status);
    $("#v3FsGo").disabled = !canRun(sel, busy);
    $("#v3FsNote").textContent = !sel.face ? L("fs.need.face") : !sel.video ? L("fs.need.video") : busy ? L("fs.busy") : L("fs.ready");
    $("#v3FsProg").style.width = `${job ? (job.status === "done" ? 100 : Number(job.progress) || 0) : 0}%`;
    $("#v3FsJob").textContent = job ? `${L("fs.job." + (["queued", "running", "done", "error"].includes(job.status) ? job.status : "error"))}${job.detail ? " · " + job.detail : ""}${job.error ? " · " + job.error : ""}` : "";
    $("#v3FsJob").dataset.s = job?.status || "";
    $("#v3FsRecent").innerHTML = recent.length ? recent.map((r) => `<button class="v3-fs-r${r.file === out ? " on" : ""}" data-f="${esc(r.file)}" title="${esc(r.file)}"><video muted preload="metadata" src="${outUrl(r.file)}#t=0.5"></video></button>`).join("")
      : `<small class="muted">${esc(L("fs.norecent"))}</small>`;
  }
  $("#v3FsRecent").addEventListener("click", (e) => { const b = e.target.closest("[data-f]"); if (b) { out = b.dataset.f; paintStage(); play(); } });
  function play() {
    const vids = [vB, vA].filter((v) => v.getAttribute("src"));
    vids.forEach((v) => { v.currentTime = 0; v.play().catch(() => {}); });
  }
  $("#v3FsPlay").onclick = () => { if ([vB, vA].some((v) => v.getAttribute("src") && !v.paused)) [vB, vA].forEach((v) => v.pause()); else play(); };
  vA.addEventListener("seeked", () => { if (Math.abs(vB.currentTime - vA.currentTime) > 0.15) vB.currentTime = vA.currentTime; });
  $("#v3FsOpen").onclick = () => { if (!out) return; const p = out.split("/"), filename = p.pop(); RMB.showResult?.({ filename, subfolder: p.join("/") }); RMB.v3?.go?.("create/video"); };

  async function loadRecent() {
    try { recent = recentSwaps(await RMB.api("api/jobs")); } catch (_) { /* ไม่มีรายการ */ }
    paintStage();
  }
  async function poll() {
    clearTimeout(timer);
    if (!job) return;
    try { job = await RMB.api(`api/jobs/${job.id}`); } catch (_) { /* ลองรอบหน้า */ }
    if (job.status === "done" && job.full) { out = relOf(job.full); loadRecent(); loadStatus(); paintStage(); play(); RMB.toast?.("🎭 " + L("fs.done"), 5000); return; }
    if (["error", "cancelled", "stopped"].includes(job.status)) { paintStage(); loadStatus(); RMB.toast?.(`${L("fs.failed")}: ${job.error || job.status}`, 8000); return; }
    paintStage();
    timer = setTimeout(poll, 1500);
  }
  $("#v3FsGo").onclick = async () => {
    const btn = $("#v3FsGo");
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      job = await RMB.api("api/faceswap", requestOf(sel));
      RMB.toast?.("🎭 " + L("fs.sent"), 4000);
      paintStage(); poll();
    } catch (e) { RMB.toast?.(e.message, 7000); paintStage(); }
  };

  function onRoute() {
    const on = html.classList.contains("ui-v3") && store.get("session.route")?.path === PATH;
    html.classList.toggle("v3-faceswap-on", on);
    if (!on) { vB.pause(); vA.pause(); return; }
    labels(); paintLeft(); loadStatus(); loadRecent();
  }
  store.subscribe("session.route", onRoute);
  store.subscribe("session.lang", () => { labels(); paintLeft(); });
  labels();
  onRoute();
  return { el: root, paint: paintLeft, loadStatus, state: () => ({ on: html.classList.contains("v3-faceswap-on"), sel: { ...sel }, job: job ? { id: job.id, status: job.status } : null, out, status, recent: recent.length }) };
}
