// RMB Video Studio — หน้า Studio + การเชื่อมต่อสด (/ws/live) + แผง Live Log / Models
// ไม่มี dependency ภายนอก ทุก URL เป็นแบบ relative จึงใช้ได้ทั้งผ่าน cloudflared และ Colab proxy
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const RMB = (window.RMB = { state: null, status: null, tickHandlers: [], job: null, lastJobId: null });

async function api(path, body, method) {
  const opt = body === undefined ? { method: method || "GET" } : { method: method || "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
  const r = await fetch(path, opt);
  let data = {};
  try { data = await r.json(); } catch (_) { /* not json */ }
  if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
  return data;
}
RMB.api = api;

let toastTimer;
function toast(msg, ms = 3200) {
  let t = $(".toast");
  if (!t) { t = document.createElement("div"); t.className = "toast"; document.body.appendChild(t); }
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), ms);
}
RMB.toast = toast;

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); }
  catch (_) {
    const ta = document.createElement("textarea"); ta.value = text; document.body.appendChild(ta); ta.select();
    document.execCommand("copy"); ta.remove();
  }
}
RMB.copyText = copyText;
const outUrl = (f) => f ? "api/outputs/" + [f.subfolder, f.filename].filter(Boolean).map(encodeURIComponent).join("/") : "";
const refUrl = (name) => "api/refmods/" + name.split("/").map(encodeURIComponent).join("/");

// ====================================================================== view tabs
$$(".views button").forEach((b) => b.onclick = () => {
  $$(".views button").forEach((x) => x.classList.toggle("on", x === b));
  $$(".view").forEach((v) => v.hidden = v.id !== "view-" + b.dataset.view);
  localStorage.rmbView = b.dataset.view;
});
if (localStorage.rmbView === "dashboard") $('.views button[data-view="dashboard"]').click();

// ====================================================================== state
const ui = { mode: "ref2va", ar: "16:9", q: "standard", up: "off", presetByMode: {} };

function presetsForMode(m) { return (RMB.state?.presets || []).filter((p) => p.mode === m); }
function curPreset() { return (RMB.state?.presets || []).find((p) => p.key === $("#preset").value) || {}; }

async function loadState() {
  const s = await api("api/state");
  RMB.state = s;
  document.body.classList.toggle("no-ai", !s.ai.enabled);
  $$(".ai").forEach((b) => b.title = s.ai.enabled ? `ใช้ ${s.ai.model}` : s.ai.hint);
  $("#outDir").textContent = s.output_dir.replace(s.work_dir, "WORK_DIR") + "/";
  // upscalers
  $("#upscale").innerHTML = s.upscalers.map((u) => `<button data-up="${esc(u.key)}">${esc(u.label)}</button>`).join("");
  $$("#upscale button").forEach((b) => b.onclick = () => { ui.up = b.dataset.up; syncSeg(); saveDraft(); });
  fillPresets();
  refreshRefLists();
  refreshLoraLists();
  syncSeg();
  return s;
}
RMB.loadState = loadState;

function fillPresets() {
  const list = presetsForMode(ui.mode);
  const keep = ui.presetByMode[ui.mode];
  $("#preset").innerHTML = list.map((p) => `<option value="${esc(p.key)}">${esc(p.label)}${p.missing.length ? " · ⚠ ขาดไฟล์" : ""}</option>`).join("");
  if (keep && list.some((p) => p.key === keep)) $("#preset").value = keep;
  applyPreset();
}

function applyPreset() {
  const p = curPreset();
  ui.presetByMode[ui.mode] = p.key;
  const isImg = ui.mode === "image";
  const chainable = p.chain && p.chain !== "none";
  $("#presetWarn").textContent = p.missing?.length
    ? `⚠ ยังไม่มีไฟล์ ${p.missing.length} ไฟล์ ดาวน์โหลดในขั้นที่ 3 (bundle: ${(p.bundles || []).join(", ")})` : "";
  $("#turboWrap").hidden = !p.has_turbo;
  $("#upWrap").hidden = isImg;
  $("#concat").closest("label").hidden = isImg;
  $("#storyTitle").textContent = isImg ? "🖼️ รายการภาพ" : "🎬 Multi-Shot Storyboard";
  $("#refHint").innerHTML = p.refs
    ? "เลือกภาพ Character Sheet แล้วเรียกใน Prompt ด้วย <code>@ชื่อ</code>"
    : "Preset นี้ไม่รับภาพอ้างอิง จะใช้เฉพาะ LoRA ตัวละคร (ถ้าเลือก) และชื่อใน prompt";
  $$("#chars .cimg").forEach((el) => el.disabled = !p.refs);
  $$("#shots .shot").forEach((el, i) => {
    $(".dur", el).hidden = isImg;
    $(".chainWrap", el).hidden = isImg || !chainable;
    $(".chain", el).disabled = i === 0;
    $(".frames", el).hidden = isImg || !chainable;
    $(".lfWrap", el).hidden = !p.last_frame;
  });
  let note = "";
  if (p.chain === "variant" && p.chain_missing?.length) note = ` · การเชื่อมภาพต้องใช้ไฟล์ I2V เพิ่ม ${p.chain_missing.length} ไฟล์`;
  if (note) $("#presetWarn").textContent += note;
  updateSize();
}
$("#preset").onchange = () => { applyPreset(); saveDraft(); };

$$("#modes button").forEach((b) => b.onclick = () => { ui.mode = b.dataset.mode; syncSeg(); fillPresets(); saveDraft(); });
$$("#aspect button").forEach((b) => b.onclick = () => { ui.ar = b.dataset.ar; syncSeg(); saveDraft(); });
$$("#quality button").forEach((b) => b.onclick = () => { ui.q = b.dataset.q; syncSeg(); saveDraft(); });

function syncSeg() {
  $$("#modes button").forEach((b) => b.classList.toggle("on", b.dataset.mode === ui.mode));
  $$("#aspect button").forEach((b) => b.classList.toggle("on", b.dataset.ar === ui.ar));
  $$("#quality button").forEach((b) => b.classList.toggle("on", b.dataset.q === ui.q));
  $$("#upscale button").forEach((b) => b.classList.toggle("on", b.dataset.up === ui.up));
  const u = (RMB.state?.upscalers || []).find((x) => x.key === ui.up);
  $("#upWarn").textContent = u?.missing?.length ? `⚠ ยังไม่มีไฟล์: ${u.missing.join(", ")}` : (ui.up !== "off" ? "อัพสเกลหลังเรนเดอร์ทุกช็อต (ไฟล์ต้นฉบับเก็บไว้ด้วย)" : "");
  $("#quality").hidden = ui.mode === "image";
  updateSize();
}

function size() {
  const a = RMB.state?.aspect_ratios?.[ui.ar];
  if (!a) return [864, 480];
  return ui.mode === "image" ? a.image : a.video[ui.q];
}
function updateSize() { const [w, h] = size(); $("#sizeText").textContent = `${w} × ${h}`; }

// ====================================================================== refmods + characters
function refOptions(sel, placeholder) {
  const files = RMB.state?.refmods || [];
  const v = sel.value;
  sel.innerHTML = (placeholder ? `<option value="">${placeholder}</option>` : "") + files.map((f) => `<option>${esc(f)}</option>`).join("");
  if (v && files.includes(v)) sel.value = v;
}
function refreshRefLists() {
  const files = RMB.state?.refmods || [];
  $("#refCount").textContent = files.length;
  $("#refEmpty").hidden = files.length > 0;
  $("#addChar").disabled = files.length === 0;
  $("#refGallery").innerHTML = files.map((f) => `<img loading="lazy" src="${refUrl(f)}" title="${esc(f)}" data-f="${esc(f)}">`).join("");
  $$("#refGallery img").forEach((img) => img.onclick = () => addChar({ image: img.dataset.f }));
  $$("#chars .char").forEach((el) => { refOptions($(".cimg", el), "— เลือกภาพ —"); updateThumb(el); });
  $$("#shots .ff, #shots .lf").forEach((s) => refOptions(s, "— ไม่ใช้ —"));
  if (window.RMBDash) window.RMBDash.refCards(files);
}
function refreshLoraLists() {
  const loras = RMB.state?.loras || [];
  const opts = (first) => `<option value="">${first}</option>` + loras.map((l) => `<option>${esc(l)}</option>`).join("");
  $$("#chars .clora").forEach((s) => { const v = s.value; s.innerHTML = opts("— LoRA ตัวละคร (ไม่บังคับ) —"); s.value = v; });
  $$("#loras .lname").forEach((s) => { const v = s.value; s.innerHTML = opts(loras.length ? "— เลือก LoRA —" : "— ยังไม่มีไฟล์ใน models/loras —"); s.value = v; });
}
function stem(f) { return (f || "").split("/").pop().replace(/\.[^.]+$/, "").replace(/[^\wก-๙-]+/g, "_"); }
function updateThumb(el) {
  const f = $(".cimg", el).value;
  $(".thumb", el).src = f ? refUrl(f) : "data:image/gif;base64,R0lGODlhAQABAAAAACw=";
}
function bindSlider(el, cls) { const r = $(cls, el), b = r.nextElementSibling; const f = () => b.textContent = Number(r.value).toFixed(2); r.oninput = () => { f(); saveDraft(); }; f(); }

function addChar(c = {}) {
  const el = $("#tplChar").content.firstElementChild.cloneNode(true);
  $("#chars").appendChild(el);
  refOptions($(".cimg", el), "— เลือกภาพ —");
  refreshLoraLists();
  if (c.image) $(".cimg", el).value = c.image;
  $(".cname", el).value = c.name || stem(c.image);
  if (c.lora) $(".clora", el).value = c.lora;
  $(".cstr", el).value = c.strength ?? 1;
  bindSlider(el, ".cstr");
  updateThumb(el);
  $(".cimg", el).onchange = () => { if (!$(".cname", el).value) $(".cname", el).value = stem($(".cimg", el).value); updateThumb(el); saveDraft(); };
  $(".x", el).onclick = () => { el.remove(); saveDraft(); };
  $(".vision", el).onclick = (e) => visionPrompt(el, e.target);
  $(".cimg", el).disabled = curPreset().refs === false;
  saveDraft();
  return el;
}
$("#addChar").onclick = () => addChar({ image: (RMB.state?.refmods || [])[$$("#chars .char").length] || (RMB.state?.refmods || [])[0] });

function characters() {
  return $$("#chars .char").map((el) => ({ name: $(".cname", el).value.trim(), image: $(".cimg", el).value, lora: $(".clora", el).value, strength: Number($(".cstr", el).value) }))
    .filter((c) => c.name || c.image);
}

$("#upload").onchange = async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  const data = await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(f); });
  try {
    const r = await api("api/refmods/upload", { name: f.name, data });
    await loadState();
    addChar({ image: r.name });
    toast(`อัปโหลด ${r.name} ลง refmods/ แล้ว`);
  } catch (err) { toast("อัปโหลดไม่สำเร็จ: " + err.message); }
  e.target.value = "";
};

// ====================================================================== LoRA stacker
function addLora(l = {}) {
  const el = $("#tplLora").content.firstElementChild.cloneNode(true);
  $("#loras").appendChild(el);
  refreshLoraLists();
  if (l.file) $(".lname", el).value = l.file;
  $(".lstr", el).value = l.strength ?? 1;
  bindSlider(el, ".lstr");
  $(".lname", el).onchange = saveDraft;
  $(".x", el).onclick = () => { el.remove(); saveDraft(); };
  return el;
}
$("#addLora").onclick = () => { addLora(); saveDraft(); };
const loras = () => $$("#loras .lora").map((el) => ({ file: $(".lname", el).value, strength: Number($(".lstr", el).value) })).filter((l) => l.file);

// ====================================================================== shots
function durations() { return RMB.state?.video?.durations || [3, 4, 5, 8, 10]; }
function addShot(s = {}, after) {
  const el = $("#tplShot").content.firstElementChild.cloneNode(true);
  if (after) after.after(el); else $("#shots").appendChild(el);
  $(".dur", el).innerHTML = durations().map((d) => `<option value="${d}">${d} วิ</option>`).join("");
  $(".dur", el).value = s.seconds || 5;
  $(".chain", el).checked = !!s.chain;
  $(".th", el).value = s.th || "";
  $(".prompt", el).value = s.prompt || "";
  refOptions($(".ff", el), "— ไม่ใช้ —"); refOptions($(".lf", el), "— ไม่ใช้ —");
  if (s.first_frame) $(".ff", el).value = s.first_frame;
  if (s.last_frame) $(".lf", el).value = s.last_frame;
  $(".x", el).onclick = () => { if ($$("#shots .shot").length > 1) { el.remove(); renumber(); } };
  $(".up", el).onclick = () => { el.previousElementSibling?.before(el); renumber(); };
  $(".down", el).onclick = () => { el.nextElementSibling?.after(el); renumber(); };
  $(".tr", el).onclick = (e) => translate(el, e.target);
  $(".chain", el).onchange = () => { $(".ff", el).disabled = $(".chain", el).checked; saveDraft(); };
  $$("textarea, select", el).forEach((x) => x.addEventListener("change", saveDraft));
  renumber();
  return el;
}
function renumber() {
  const img = ui.mode === "image";
  $$("#shots .shot").forEach((el, i) => {
    $(".num", el).textContent = `${img ? "ภาพ" : "ช็อต"} ${i + 1}`;
    if (i === 0) $(".chain", el).checked = false;
    $(".ff", el).disabled = $(".chain", el).checked;
  });
  applyPreset();
  saveDraft();
}
$("#addShot").onclick = () => addShot({ chain: curPreset().chain && curPreset().chain !== "none" });

function shots() {
  return $$("#shots .shot").map((el) => ({
    seconds: Number($(".dur", el).value), chain: $(".chain", el).checked, th: $(".th", el).value,
    prompt: $(".prompt", el).value, first_frame: $(".ff", el).value, last_frame: $(".lf", el).value,
  }));
}

async function busy(btn, fn) {
  const old = btn.textContent; btn.disabled = true; btn.textContent = "⏳ กำลังทำ...";
  try { return await fn(); } catch (e) { toast(e.message, 6000); } finally { btn.disabled = false; btn.textContent = old; }
}

async function translate(el, btn) {
  const text = $(".th", el).value.trim();
  if (!text) return toast("พิมพ์ข้อความภาษาไทยก่อน");
  await busy(btn, async () => {
    const r = await api("api/translate", { text, preset: $("#preset").value, characters: characters().map((c) => c.name), seconds: Number($(".dur", el).value) });
    $(".prompt", el).value = r.prompt;
    toast(r.engine === "gemini" ? "✨ เขียน Video Prompt ด้วย Gemini แล้ว" : (r.note || "แปลแบบธรรมดาแล้ว (ใส่ GEMINI_API_KEY เพื่อให้เรียบเรียงตามโมเดล)"), 5000);
    saveDraft();
  });
}

$("#splitBtn").onclick = (e) => {
  if (!RMB.state.ai.enabled) return toast(RMB.state.ai.hint, 6000);
  const script = $("#script").value.trim();
  if (!script) return toast("ใส่สคริปต์ภาษาไทยก่อน");
  busy(e.target, async () => {
    const r = await api("api/ai/split", { script, preset: $("#preset").value, characters: characters().map((c) => c.name), shots: Number($("#splitN").value) || null });
    $("#shots").innerHTML = "";
    r.shots.forEach((s) => addShot(s));
    toast(`แตกเป็น ${r.shots.length} ช็อตแล้ว ตรวจและแก้ได้ก่อนกดสร้าง`);
  });
};

async function visionPrompt(charEl, btn) {
  if (!RMB.state.ai.enabled) return toast(RMB.state.ai.hint, 6000);
  const image = $(".cimg", charEl).value;
  if (!image) return toast("เลือกภาพก่อน");
  await busy(btn, async () => {
    const r = await api("api/ai/image-prompt", { image, name: $(".cname", charEl).value, preset: $("#preset").value });
    let target = $$("#shots .shot").find((s) => !$(".prompt", s).value.trim());
    if (!target) target = addShot({});
    $(".prompt", target).value = r.prompt;
    if (r.description_th && !$(".th", target).value) $(".th", target).value = r.description_th;
    target.scrollIntoView({ behavior: "smooth", block: "center" });
    toast("✨ ใส่ Prompt จากภาพลงช็อตที่ว่างแล้ว");
    saveDraft();
  });
}

// ====================================================================== draft (จำค่าที่กรอกไว้ในเบราว์เซอร์)
let draftTimer;
function saveDraft() {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => {
    localStorage.rmbDraft = JSON.stringify({ ui, style: $("#style").value, name: $("#jobName").value, turbo: $("#turbo").checked, concat: $("#concat").checked,
      chars: characters(), loras: loras(), shots: shots(), script: $("#script").value });
  }, 300);
}
["#style", "#jobName", "#turbo", "#concat", "#script"].forEach((s) => $(s).addEventListener("change", saveDraft));
function loadDraft() {
  let d = {};
  try { d = JSON.parse(localStorage.rmbDraft || "{}"); } catch (_) { /* ignore */ }
  Object.assign(ui, d.ui || {});
  $("#style").value = d.style || "";
  $("#jobName").value = d.name || "";
  $("#script").value = d.script || "";
  if (d.turbo === false) $("#turbo").checked = false;
  if (d.concat === false) $("#concat").checked = false;
  const files = RMB.state.refmods;
  (d.chars || []).filter((c) => !c.image || files.includes(c.image)).forEach(addChar);
  if (!d.chars && files.length) addChar({ image: files[0] });
  (d.loras || []).forEach(addLora);
  (d.shots?.length ? d.shots : [{ seconds: 5 }]).forEach((s) => addShot(s));
  syncSeg(); fillPresets();
}

// ====================================================================== jobs
$("#go").onclick = async () => {
  const p = curPreset();
  const list = shots().filter((s) => s.prompt.trim());
  if (!list.length) return toast("ใส่ Prompt อย่างน้อย 1 ช็อต (กดแปลไทยก่อนได้)");
  if (p.missing?.length && !confirm(`Preset นี้ยังขาดไฟล์ ${p.missing.length} ไฟล์ ComfyUI จะแจ้ง error ส่งงานต่อหรือไม่?`)) return;
  const [width, height] = size();
  const body = { preset: p.key, name: $("#jobName").value.trim(), seed: $("#seed").value ? Number($("#seed").value) : null,
    width, height, style: $("#style").value, turbo: $("#turbo").checked, upscale: ui.mode === "image" ? "off" : ui.up,
    concat: $("#concat").checked, characters: characters(), loras: loras(), shots: list };
  try {
    const job = await api("api/jobs", body);
    watchJob(job.id);
    renderJob(job);
    toast("ส่งงานแล้ว ดูความคืบหน้าได้ที่นี่หรือแท็บ Dashboard");
  } catch (e) { toast("ส่งงานไม่สำเร็จ: " + e.message, 6000); }
};
$("#cancel").onclick = () => RMB.job && api(`api/jobs/${RMB.job.id}/cancel`, {}).then(() => toast("ส่งคำสั่งยกเลิกแล้ว"));

function watchJob(id) {
  RMB.lastJobId = id;
  localStorage.rmbJob = id;
  Live.send({ job: id });
}

function renderJob(j) {
  RMB.job = j;
  const active = j.status === "running" || j.status === "queued";
  $("#go").disabled = false;
  $("#cancel").hidden = !active;
  $("#bar").style.width = (j.progress || 0) + "%";
  const st = { queued: "รอคิว", running: "กำลังสร้าง", done: "✅ เสร็จ", error: "❌ ผิดพลาด", cancelled: "ยกเลิกแล้ว", stopped: "หยุด (Studio รีสตาร์ท)" }[j.status] || j.status;
  $("#detail").textContent = `${st} · ${j.progress || 0}% ${j.detail ? "· " + j.detail : ""}${j.error && j.status !== "done" ? " · " + j.error : ""}`;
  const log = $("#jobLog"), stick = log.scrollTop + log.clientHeight >= log.scrollHeight - 20;
  log.textContent = (j.log || []).join("\n");
  if (stick) log.scrollTop = log.scrollHeight;
  const key = JSON.stringify([j.id, j.results?.length, j.results?.map((r) => !!r.upscaled), !!j.full]);
  if ($("#results").dataset.key !== key) {
    $("#results").dataset.key = key;
    const media = (f) => /\.(png|jpe?g|webp)$/i.test(f.filename) ? `<img loading="lazy" src="${outUrl(f)}">` : `<video controls preload="metadata" src="${outUrl(f)}"></video>`;
    let html = j.full ? `<div class="res"><b>🎬 ไฟล์รวม</b> · <a href="${outUrl(j.full)}" download>${esc(j.full.filename)}</a>${media(j.full)}</div>` : "";
    html += (j.results || []).slice().reverse().map((r) => {
      const f = r.upscaled || r.file;
      return `<div class="res"><b>${j.mode === "image" ? "ภาพ" : "ช็อต"} ${r.shot}</b> · seed ${r.seed} · <a href="${outUrl(f)}" download>${esc(f.filename)}</a>${r.upscaled ? ` · <a href="${outUrl(r.file)}" download>ต้นฉบับ</a>` : ""}${media(f)}</div>`;
    }).join("");
    $("#results").innerHTML = html;
  }
  if (!active && RMB._wasActive === j.id) loadHistory();
  RMB._wasActive = active ? j.id : null;
}

async function loadHistory() {
  try {
    const list = await api("api/jobs");
    $("#history").innerHTML = list.length ? list.map((j) => {
      const opts = Array.from({ length: j.shots }, (_, i) => `<option value="${i + 1}">${i + 1}</option>`).join("");
      return `<div class="hist" data-id="${j.id}"><span class="badge ${j.status}">${esc(j.status)}</span><b>${esc(j.name)}</b>
        <span class="muted">${esc(j.preset_label)}</span>
        <button data-act="open">ดู</button><button data-act="same">↻ Seed เดิม</button><button data-act="new">🎲 Seed ใหม่</button>
        ${j.shots > 1 ? `<span class="row">ต่อจากช็อต <select class="w80 from">${opts}</select><button data-act="from">▶</button></span>` : ""}</div>`;
    }).join("") : '<div class="muted">ยังไม่มีงาน</div>';
  } catch (_) { /* offline */ }
}
$("#history").onclick = async (e) => {
  const b = e.target.closest("button"), row = e.target.closest(".hist");
  if (!b || !row) return;
  const id = row.dataset.id;
  try {
    if (b.dataset.act === "open") { watchJob(id); renderJob(await api(`api/jobs/${id}`)); return; }
    const from_shot = b.dataset.act === "from" ? Number($(".from", row).value) : 1;
    const job = await api(`api/jobs/${id}/rerun`, { from_shot, same_seed: b.dataset.act !== "new" });
    watchJob(job.id); renderJob(job); loadHistory();
    toast(from_shot > 1 ? `เริ่มใหม่จากช็อต ${from_shot} (ใช้เฟรมสุดท้ายของช็อตก่อนหน้าเดิม)` : "ส่งงานซ้ำแล้ว");
  } catch (err) { toast(err.message, 6000); }
};

// ====================================================================== live connection
const Live = {
  ws: null, retry: 0, polling: null, seq: 0, pending: null,
  connect() {
    const url = new URL("ws/live", location.href);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    let ws;
    try { ws = new WebSocket(url); } catch (_) { return this.fallback(); }
    this.ws = ws;
    ws.onopen = () => { this.retry = 0; this.stopPolling(); if (RMB.lastJobId) this.send({ job: RMB.lastJobId }); };
    ws.onmessage = (e) => { try { this.handle(JSON.parse(e.data)); } catch (err) { console.error(err); } };
    ws.onclose = () => {
      this.ws = null;
      this.fallback();
      const wait = Math.min(15000, 1000 * 2 ** this.retry++);
      setTimeout(() => this.connect(), wait);
    };
  },
  send(obj) { this.pending = obj; if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(obj)); },
  handle(m) {
    if (m.status) { RMB.status = m.status; RMB.tickHandlers.forEach((f) => f(m.status)); }
    if (m.log) LogPanel.add(m.log);
    if (m.job) renderJob(m.job);
  },
  fallback() {
    if (this.polling) return;
    const tick = async () => {
      try {
        const st = await api("api/system-status");
        const lg = await api(`api/logs?since=${LogPanel.seq}`);
        const m = { status: st, log: lg.lines };
        if (RMB.lastJobId) m.job = await api(`api/jobs/${RMB.lastJobId}`).catch(() => null);
        this.handle(m);
      } catch (_) { RMB.tickHandlers.forEach((f) => f(null)); }
    };
    tick();
    this.polling = setInterval(tick, 2000);
  },
  stopPolling() { clearInterval(this.polling); this.polling = null; },
};
RMB.Live = Live;

// ====================================================================== bottom panel: logs + models
const LogPanel = {
  lines: [], seq: 0, level: "all",
  add(lines) {
    if (!lines?.length) return;
    const fresh = lines.filter((l) => l[0] > this.seq);
    if (!fresh.length) return;
    this.seq = fresh[fresh.length - 1][0];
    this.lines = this.lines.concat(fresh).slice(-1500);
    this.render();
  },
  visible() {
    return this.lines.filter((l) => this.level === "all" || l[1] === "error" || (this.level === "warn" && l[1] === "warn"));
  },
  render() {
    const el = $("#liveLog"), stick = el.scrollTop + el.clientHeight >= el.scrollHeight - 20;
    el.innerHTML = this.visible().slice(-600).map((l) => `<span class="${l[1] === "error" ? "e" : l[1] === "warn" ? "w" : ""}">${esc(l[2])}</span>`).join("\n");
    if (stick) el.scrollTop = el.scrollHeight;
  },
};
$$("#logFilter button").forEach((b) => b.onclick = () => {
  LogPanel.level = b.dataset.lv;
  $$("#logFilter button").forEach((x) => x.classList.toggle("on", x === b));
  LogPanel.render();
});
$("#copyLog").onclick = () => copyText(LogPanel.visible().map((l) => l[2]).join("\n")).then(() => toast("คัดลอก Log แล้ว"));
$("#diagnose").onclick = (e) => {
  if (!RMB.state.ai.enabled) return toast(RMB.state.ai.hint, 6000);
  busy(e.target, async () => {
    const box = $("#diagBox");
    box.hidden = false; box.textContent = "🩺 กำลังให้ Gemini อ่าน Log (ตัด path และ token ออกก่อนส่ง)...";
    const r = await api("api/ai/diagnose", { job_id: RMB.job?.id });
    box.textContent = r.answer + `\n\n— ส่ง Log ไป ${r.lines_sent} บรรทัด`;
  }).catch(() => {});
};

function setPanel(open) {
  $("#panel").classList.toggle("collapsed", !open);
  document.body.classList.toggle("panel-open", open);
  $("#panelToggle").textContent = open ? "▼" : "▲";
  localStorage.rmbPanel = open ? "1" : "";
  if (open) LogPanel.render();
}
$("#panelToggle").onclick = () => setPanel($("#panel").classList.contains("collapsed"));
$$(".ptab").forEach((b) => b.onclick = () => {
  $$(".ptab").forEach((x) => x.classList.toggle("on", x === b));
  $$("[data-pbody]").forEach((x) => x.hidden = x.dataset.pbody !== b.dataset.ptab);
  setPanel(true);
  if (b.dataset.ptab === "models") window.RMBDash?.loadModels();
});
setPanel(!!localStorage.rmbPanel);

// ====================================================================== boot
(async function boot() {
  try {
    await loadState();
    loadDraft();
  } catch (e) {
    $("#banner").hidden = false;
    $("#banner").textContent = "เชื่อมต่อ Studio server ไม่ได้: " + e.message;
  }
  loadHistory();
  RMB.lastJobId = localStorage.rmbJob || null;
  if (RMB.lastJobId) api(`api/jobs/${RMB.lastJobId}`).then(renderJob).catch(() => { RMB.lastJobId = null; });
  Live.connect();
  setInterval(() => loadState().catch(() => {}), 60000);   // รีเฟรชรายชื่อไฟล์ใน refmods / loras ทุก 1 นาที
})();
