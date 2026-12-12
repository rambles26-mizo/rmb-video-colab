// RMB Video Studio — หน้าเว็บ (ไม่มี dependency) คุยกับ studio/server.py ซึ่งคุม ComfyUI ต่ออีกที
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const api = (p, opt) => fetch("api/" + p, opt).then(async r => {
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
});
const post = (p, body) => api(p, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const KEY = "rmb-studio-v1";

let S = null;                 // /api/state
let mode = "ref2va", aspect = "16:9", quality = "standard", upscale = "off";
let currentJob = null, pollTimer = null;

// ------------------------------------------------------------------ state load
async function loadState() {
  try {
    S = await api("state");
  } catch (e) {
    $("#comfyText").textContent = "ติดต่อ Studio server ไม่ได้: " + e.message;
    $("#comfyDot").className = "dot bad";
    return;
  }
  $("#comfyDot").className = "dot " + (S.comfy_online ? "ok" : "bad");
  $("#comfyText").textContent = S.comfy_online ? "ComfyUI พร้อม" : "ยังไม่เจอ ComfyUI ที่ 127.0.0.1:8188 (รันขั้นที่ 5 ก่อน)";
  $("#outDir").textContent = S.output_dir;
  renderPresets(); renderUpscalers(); refreshImageSelects(); refreshLoraSelects(); renderGallery(); updateSize();
}

function renderPresets() {
  const sel = $("#preset"), keep = sel.value;
  sel.innerHTML = "";
  for (const p of S.presets.filter(p => p.mode === mode)) {
    const o = new Option(p.label + (p.has_workflow ? "" : "  (ไม่มี workflow ใน Studio)"), p.key);
    o.disabled = !p.has_workflow;
    sel.add(o);
  }
  if ([...sel.options].some(o => o.value === keep && !o.disabled)) sel.value = keep;
  else { const first = [...sel.options].find(o => !o.disabled); if (first) sel.value = first.value; }
  presetChanged();
}
function preset() { return S && S.presets.find(p => p.key === $("#preset").value); }
function presetChanged() {
  const p = preset();
  const w = $("#presetWarn");
  if (!p) { w.textContent = ""; return; }
  w.textContent = p.missing.length ? `⚠️ ยังไม่มีไฟล์ ${p.missing.length} ไฟล์ (ไปติ๊กชุดนี้ในขั้นที่ 3): ${p.missing.join(", ")}` : "";
  $("#turboWrap").style.display = p.has_turbo ? "" : "none";
}

function renderUpscalers() {
  const box = $("#upscale"); box.innerHTML = "";
  for (const u of S.upscalers) {
    const b = document.createElement("button");
    b.textContent = u.label.split(" (")[0]; b.title = u.label; b.dataset.up = u.key;
    if (u.key === upscale) b.classList.add("on");
    b.onclick = () => { upscale = u.key; $$("#upscale button").forEach(x => x.classList.toggle("on", x === b)); upWarn(); save(); };
    box.appendChild(b);
  }
  upWarn();
}
function upWarn() {
  const u = S && S.upscalers.find(u => u.key === upscale);
  $("#upWarn").textContent = !u ? "" : u.missing.length ? `⚠️ ยังไม่มี: ${u.missing.join(", ")}` : (u.key === "off" ? "" : u.label);
}

function updateSize() {
  const ar = (S && S.aspect_ratios[aspect]) || {};
  let wh = mode === "image" ? ar.image : (ar.video || {})[quality];
  if (!wh) wh = [864, 480];
  $("#sizeText").textContent = `${wh[0]} × ${wh[1]}`;
  $("#quality").style.display = mode === "image" ? "none" : "";
  return wh;
}

// ------------------------------------------------------------------ characters
function imgOptions(sel, withNone) {
  const keep = sel.value;
  sel.innerHTML = withNone ? '<option value="">— ไม่ใช้ —</option>' : "";
  for (const f of (S ? S.refmods : [])) sel.add(new Option(f, f));
  if (keep && [...sel.options].some(o => o.value === keep)) sel.value = keep;
}
function refreshImageSelects() {
  $$(".cimg").forEach(s => { imgOptions(s, false); s.dispatchEvent(new Event("change")); });
  $$(".ff, .lf").forEach(s => imgOptions(s, true));
}
function addChar(data = {}) {
  const el = $("#tplChar").content.firstElementChild.cloneNode(true);
  const img = $(".cimg", el), name = $(".cname", el), str = $(".cstr", el), lora = $(".clora", el);
  imgOptions(img, false);
  loraOptions(lora, true);
  if (data.image) img.value = data.image;
  name.value = data.name || stem(img.value);
  lora.value = data.lora || "";
  str.value = data.strength ?? 1;
  const upd = () => {
    $("img", el).src = img.value ? "api/refmods/" + encodeURIComponent(img.value).replace(/%2F/g, "/") : "";
    $("b", $(".slider", el)).textContent = (+str.value).toFixed(2);
    str.title = lora.value ? "ความแรงของ LoRA ตัวละคร (0 = ไม่ใช้ตัวละครนี้)" : "0 = ไม่ใช้ตัวละครนี้ (MiniMax H3 ไม่มีค่าน้ำหนักต่อภาพ ค่านี้จะมีผลกับ LoRA ตัวละครถ้าเลือกไว้)";
  };
  img.onchange = () => { if (!name.dataset.touched) name.value = stem(img.value); upd(); save(); };
  name.oninput = () => { name.dataset.touched = 1; save(); };
  str.oninput = () => { upd(); save(); };
  lora.onchange = () => { upd(); save(); };
  $(".x", el).onclick = () => { el.remove(); save(); };
  if (data.name) name.dataset.touched = 1;
  upd();
  $("#chars").appendChild(el);
}
const stem = f => (f || "").split("/").pop().replace(/\.[^.]+$/, "").replace(/[^\wก-๙-]/g, "_");
function getChars() {
  return $$("#chars .char").map(el => ({
    name: $(".cname", el).value.trim() || stem($(".cimg", el).value),
    image: $(".cimg", el).value, lora: $(".clora", el).value, strength: +$(".cstr", el).value,
  })).filter(c => c.image);
}
function renderGallery() {
  const g = $("#refGallery"); g.innerHTML = "";
  $("#refCount").textContent = S.refmods.length;
  for (const f of S.refmods) {
    const im = document.createElement("img");
    im.src = "api/refmods/" + encodeURIComponent(f).replace(/%2F/g, "/"); im.title = f; im.loading = "lazy";
    im.onclick = () => { addChar({ image: f }); save(); };
    g.appendChild(im);
  }
}

// ------------------------------------------------------------------ LoRA stacker
function loraOptions(sel, withNone) {
  const keep = sel.value;
  sel.innerHTML = withNone ? '<option value="">— LoRA ตัวละคร (ไม่บังคับ) —</option>' : "";
  for (const f of (S ? S.loras : [])) sel.add(new Option(f, f));
  if (keep) { if (![...sel.options].some(o => o.value === keep)) sel.add(new Option(keep + " (ไม่พบ)", keep)); sel.value = keep; }
}
function refreshLoraSelects() { $$(".clora").forEach(s => loraOptions(s, true)); $$(".lname").forEach(s => loraOptions(s, false)); }
function addLora(data = {}) {
  const el = $("#tplLora").content.firstElementChild.cloneNode(true);
  const sel = $(".lname", el), str = $(".lstr", el);
  loraOptions(sel, false);
  if (data.file) { sel.value = data.file; loraOptions(sel, false); sel.value = data.file; }
  str.value = data.strength ?? 1;
  const upd = () => { $("b", el).textContent = (+str.value).toFixed(2); };
  str.oninput = () => { upd(); save(); }; sel.onchange = save;
  $(".x", el).onclick = () => { el.remove(); save(); };
  upd(); $("#loras").appendChild(el);
}
const getLoras = () => $$("#loras .lora").map(el => ({ file: $(".lname", el).value, strength: +$(".lstr", el).value })).filter(l => l.file);

// ------------------------------------------------------------------ storyboard
function addShot(data = {}) {
  const el = $("#tplShot").content.firstElementChild.cloneNode(true);
  const dur = $(".dur", el);
  for (const d of ((S && S.video.durations) || [3, 4, 5, 8, 10])) dur.add(new Option(d + "s", d));
  dur.value = data.seconds || 5;
  $(".prompt", el).value = data.prompt || "";
  $(".th", el).value = data.th || "";
  $(".chain", el).checked = data.chain ?? true;
  imgOptions($(".ff", el), true); imgOptions($(".lf", el), true);
  $(".ff", el).value = data.first_frame || ""; $(".lf", el).value = data.last_frame || "";
  $(".x", el).onclick = () => { if ($$("#shots .shot").length > 1) { el.remove(); renumber(); save(); } };
  $(".up", el).onclick = () => { if (el.previousElementSibling) el.parentNode.insertBefore(el, el.previousElementSibling); renumber(); save(); };
  $(".down", el).onclick = () => { if (el.nextElementSibling) el.parentNode.insertBefore(el.nextElementSibling, el); renumber(); save(); };
  $(".tr", el).onclick = async () => {
    const b = $(".tr", el), th = $(".th", el).value.trim();
    if (!th) return;
    b.disabled = true; b.textContent = "กำลังแปล…";
    try { $(".prompt", el).value = (await post("translate", { text: th })).prompt; save(); }
    catch (e) { alertLog("แปลไม่สำเร็จ: " + e.message); }
    b.disabled = false; b.textContent = "แปลไทย → Video Prompt";
  };
  el.addEventListener("input", save); el.addEventListener("change", save);
  $("#shots").appendChild(el); renumber();
}
function renumber() {
  $$("#shots .shot").forEach((el, i) => {
    $(".num", el).textContent = (mode === "image" ? "ภาพ " : "ช็อต ") + (i + 1);
    $(".chainWrap", el).style.display = i === 0 || mode === "image" ? "none" : "";
    $(".dur", el).style.display = mode === "image" ? "none" : "";
    $(".frames", el).style.display = mode === "fl2va" ? "" : "none";
  });
}
const getShots = () => $$("#shots .shot").map(el => ({
  prompt: $(".prompt", el).value, th: $(".th", el).value, seconds: +$(".dur", el).value,
  chain: $(".chain", el).checked, first_frame: $(".ff", el).value, last_frame: $(".lf", el).value,
}));

// ------------------------------------------------------------------ persist
function save() {
  if (!S) return;
  localStorage.setItem(KEY, JSON.stringify({
    mode, aspect, quality, upscale, preset: $("#preset").value, turbo: $("#turbo").checked,
    style: $("#style").value, jobName: $("#jobName").value, seed: $("#seed").value, concat: $("#concat").checked,
    chars: getChars(), loras: getLoras(), shots: getShots(),
  }));
}
function restore() {
  let d = {};
  try { d = JSON.parse(localStorage.getItem(KEY) || "{}"); } catch { }
  mode = d.mode || mode; aspect = d.aspect || aspect; quality = d.quality || quality; upscale = d.upscale || upscale;
  $("#turbo").checked = d.turbo ?? true; $("#style").value = d.style || ""; $("#jobName").value = d.jobName || "";
  $("#seed").value = d.seed || ""; $("#concat").checked = d.concat ?? true;
  (d.chars || []).forEach(addChar); (d.loras || []).forEach(addLora);
  (d.shots && d.shots.length ? d.shots : [{}]).forEach(addShot);
  setMode(mode, false); setSeg("#aspect", "ar", aspect); setSeg("#quality", "q", quality);
  if (d.preset) $("#preset").value = d.preset;
}
function setSeg(box, attr, val) { $$(box + " button").forEach(b => b.classList.toggle("on", b.dataset[attr] === val)); }
function setMode(m, doSave = true) {
  mode = m; setSeg("#modes", "mode", m);
  $("#storyTitle").textContent = m === "image" ? "🖼️ รายการภาพ (Image / Turnaround)" : "🎬 Multi-Shot Storyboard";
  if (S) renderPresets();
  renumber(); updateSize(); if (doSave) save();
}

// ------------------------------------------------------------------ run
function alertLog(msg) { $("#log").textContent += msg + "\n"; $("#log").scrollTop = 1e9; }
async function go() {
  const p = preset();
  if (!p) return alertLog("❌ ยังไม่ได้เลือก Preset");
  if (!S.comfy_online) return alertLog("❌ ComfyUI ยังไม่ทำงาน (รันขั้นที่ 5 ของ notebook)");
  if (p.missing.length && !confirm(`Preset นี้ยังขาดไฟล์ ${p.missing.length} ไฟล์ ComfyUI จะ error ตอนโหลดโมเดล\nจะลองต่อไหม?`)) return;
  const [w, h] = updateSize();
  const body = {
    preset: p.key, name: $("#jobName").value, style: $("#style").value, width: w, height: h,
    upscale: mode === "image" ? "off" : upscale, turbo: $("#turbo").checked, seed: $("#seed").value || null,
    concat: $("#concat").checked, characters: getChars(), loras: getLoras(), shots: getShots(),
  };
  if (mode === "ref2va" && !body.characters.length) alertLog("ℹ️ ไม่มีภาพตัวละคร: จะสร้างจาก prompt อย่างเดียว");
  $("#go").disabled = true; $("#cancel").hidden = false; $("#log").textContent = ""; $("#results").innerHTML = "";
  try { currentJob = await post("jobs", body); poll(); }
  catch (e) { alertLog("❌ " + e.message); $("#go").disabled = false; $("#cancel").hidden = true; }
}
async function poll() {
  clearTimeout(pollTimer);
  if (!currentJob) return;
  try {
    const j = await api("jobs/" + currentJob.id);
    $("#bar").style.width = j.progress + "%";
    $("#detail").textContent = `${j.status} · ${j.progress}% ${j.detail ? "· " + j.detail : ""}`;
    $("#log").textContent = j.log.join("\n"); $("#log").scrollTop = 1e9;
    renderResults(j);
    if (["done", "error", "cancelled"].includes(j.status)) {
      $("#go").disabled = false; $("#cancel").hidden = true;
      if (j.status === "error") $("#detail").textContent = "❌ " + j.error;
      return;
    }
  } catch (e) { $("#detail").textContent = "ขาดการติดต่อชั่วคราว: " + e.message; }
  pollTimer = setTimeout(poll, 1200);
}
function fileUrl(f) { return "api/outputs/" + encodeURIComponent((f.subfolder ? f.subfolder + "/" : "") + f.filename).replace(/%2F/g, "/"); }
function renderResults(j) {
  const box = $("#results");
  const items = j.results.flatMap(r => [[`ช็อต ${r.shot}`, r.file], ...(r.upscaled ? [[`ช็อต ${r.shot} · upscaled`, r.upscaled]] : [])]);
  if (j.full) items.unshift(["รวมทุกช็อต", j.full]);
  if (box.dataset.n == items.length) return;
  box.dataset.n = items.length; box.innerHTML = "";
  for (const [label, f] of items) {
    const d = document.createElement("div"); d.className = "res";
    const url = fileUrl(f), isImg = /\.(png|jpe?g|webp)$/i.test(f.filename);
    d.innerHTML = `<b>${label}</b> · <a href="${url}" download>${f.filename}</a>` + (isImg ? `<img src="${url}">` : `<video src="${url}" controls preload="metadata"></video>`);
    box.appendChild(d);
  }
}
async function comfyLog() {
  if (!$("#comfyLog").closest("details").open) return;
  try { $("#comfyLog").textContent = (await api("comfy_log")).lines.join(""); $("#comfyLog").scrollTop = 1e9; } catch { }
}

// ------------------------------------------------------------------ wire up
$$("#modes button").forEach(b => b.onclick = () => setMode(b.dataset.mode));
$$("#aspect button").forEach(b => b.onclick = () => { aspect = b.dataset.ar; setSeg("#aspect", "ar", aspect); updateSize(); save(); });
$$("#quality button").forEach(b => b.onclick = () => { quality = b.dataset.q; setSeg("#quality", "q", quality); updateSize(); save(); });
$("#preset").onchange = () => { presetChanged(); save(); };
$("#addChar").onclick = () => { addChar(); save(); };
$("#addLora").onclick = () => { addLora(); save(); };
$("#addShot").onclick = () => {
  const shots = getShots(); addShot({ seconds: shots.length ? shots[shots.length - 1].seconds : 5, chain: true }); save();
};
["#turbo", "#style", "#jobName", "#seed", "#concat"].forEach(s => $(s).addEventListener("change", save));
$("#go").onclick = go;
$("#cancel").onclick = () => currentJob && post(`jobs/${currentJob.id}/cancel`, {});
$("#upload").onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  const data = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(f); });
  try { await post("refmods/upload", { name: f.name, data }); await loadState(); addChar({ image: f.name }); save(); }
  catch (err) { alertLog("อัปโหลดไม่สำเร็จ: " + err.message); }
  e.target.value = "";
};

(async () => {
  await loadState();
  restore();
  if (S) { refreshImageSelects(); refreshLoraSelects(); presetChanged(); }
  // ถ้ามีงานค้างอยู่ (เช่นรีเฟรชหน้า) ให้ติดตามต่อ
  try {
    const jobs = await api("jobs");
    const running = jobs.find(j => j.status === "running" || j.status === "queued");
    if (running) { currentJob = running; $("#go").disabled = true; $("#cancel").hidden = false; poll(); }
  } catch { }
  setInterval(loadStateQuiet, 15000);
  setInterval(comfyLog, 3000);
})();
async function loadStateQuiet() {
  try {
    const s = await api("state"); const changed = JSON.stringify(s.refmods) !== JSON.stringify(S && S.refmods) || JSON.stringify(s.loras) !== JSON.stringify(S && S.loras);
    const keep = $("#preset").value; S = s;
    $("#comfyDot").className = "dot " + (S.comfy_online ? "ok" : "bad");
    $("#comfyText").textContent = S.comfy_online ? "ComfyUI พร้อม" : "ยังไม่เจอ ComfyUI ที่ 127.0.0.1:8188";
    if (changed) { refreshImageSelects(); refreshLoraSelects(); renderGallery(); }
    renderPresets(); $("#preset").value = keep; presetChanged(); renderUpscalers();
  } catch { }
}
