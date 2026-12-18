// RMB Video Studio · Workstation UI
// ไม่มี dependency ภายนอก · ทุก URL เป็น relative (ใช้ได้ทั้ง cloudflared และ Colab proxy)
"use strict";
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const RMB = (window.RMB = { state: null, status: null, tickHandlers: [], job: null, lastJobId: null });

// ====================================================================== helpers
async function api(path, body, method) {
  const opt = body === undefined ? { method: method || "GET" }
    : body instanceof FormData ? { method: "POST", body }
    : { method: method || "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
  const r = await fetch(path, opt);
  let data = {};
  try { data = await r.json(); } catch (_) { /* not json */ }
  if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
  return data;
}
let toastTimer;
function toast(msg, ms = 3500) {
  let t = $(".toast");
  if (!t) { t = document.createElement("div"); t.className = "toast"; document.body.appendChild(t); }
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), ms);
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); }
  catch (_) { const ta = document.createElement("textarea"); ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove(); }
}
// อัปเดต DOM เฉพาะเมื่อค่าเปลี่ยน (ลดการ reflow ระหว่างรับข้อมูลสดทุกวินาที)
const _txt = new WeakMap();
function setText(el, v) { if (typeof el === "string") el = $(el); if (el && _txt.get(el) !== v) { _txt.set(el, v); el.textContent = v; } }
const fmtClock = (s) => { s = Math.max(0, Math.floor(s || 0)); const m = Math.floor(s / 60); return `${String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`; };
const outUrl = (f) => f ? "api/outputs/" + [f.subfolder, f.filename].filter(Boolean).join("/").split("/").map(encodeURIComponent).join("/") : "";
const refUrl = (name) => "api/refmods/" + name.split("/").map(encodeURIComponent).join("/");
const stem = (f) => (f || "").split("/").pop().replace(/\.[^.]+$/, "").replace(/[^\wก-๙-]+/g, "_");
Object.assign(RMB, { api, toast, copyText, setText, outUrl, refUrl });

// ====================================================================== settings model
const DEFAULTS = {
  mode: "ref2va", presetByMode: {}, precision: "auto", preview: "on", turbo: true, loras: [],
  pictures: [], videos: [], audios: [], firstFrame: "", lastFrame: "",
  storyboard: false, prompt: "", shots: [{ seconds: 5, chain: false, prompt: "" }], style: "",
  aspect: "16:9", stage: "1", tier: "standard", size: "", upscale: "seedvr2", seconds: 5,
  audioMode: "generate", attention: "off", refSize: "match", steps: "", shift: "", seed: -1, seedLock: false,
  sampler: "", scheduler: "", crf: "", jobName: "", concat: true,
  // v2.7 · โหมดอินพุต 6 แบบ + V2I / V2V + ภาพหลักของสตอรี่บอร์ด
  inMode: "i2v", v2xSub: "v2v", ctrlVideo: "", v2vType: "canny", v2vStrength: 1, v2vRef: "", storyLock: "",
  // v2.9 · โหมดเรนเดอร์ของ Storyboard: normal (ตามค่าที่ตั้ง) / draft (⚡ เร็ว + ประหยัด CU) / final (💎 อัพสเกลเฉพาะ Approved)
  spMode: "normal",
};
let S = structuredClone(DEFAULTS);
let activeTextarea = null;
let undoText = null;

function presets() { return RMB.state?.presets || []; }
function presetsForMode(m) { return presets().filter((p) => p.mode === m); }
function curPreset() { return presets().find((p) => p.key === S.presetByMode[S.mode]) || presetsForMode(S.mode)[0] || {}; }
const caps = () => curPreset().caps || {};
const isImage = () => S.mode === "image";

// ---------------------------------------------------------------- frames (ตรงกับ workflow_builder.frames_for)
function framesFor(sec, fr) {
  fr = fr || { fps: 24, rule: "h3" };
  const fps = Number(fr.fps || 24);
  if (fr.rule === "wan") return Math.floor(sec * fps) + 1;
  let n = Math.max(5, Math.round(sec * fps));
  if (fr.rule === "4k1") return n + ((4 - ((n - 1) % 4)) % 4);
  return n + ((5 - (n % 17)) % 17 + 17) % 17;
}

// ====================================================================== state load
async function loadState() {
  const s = await api("api/state");
  RMB.state = s;
  document.body.classList.toggle("no-ai", !s.ai.enabled);
  $$(".ai").forEach((b) => (b.title = s.ai.enabled ? `ใช้ ${s.ai.model}` : s.ai.hint));
  setText("#stagePath", s.output_dir.replace(s.work_dir, "WORK_DIR") + "/");
  $("#upscale").innerHTML = s.upscalers.filter((u) => u.key !== "off").map((u) => `<option value="${esc(u.key)}">${esc(u.label)}${u.missing.length ? " · ⚠ ขาดไฟล์" : ""}</option>`).join("");
  $("#favList").innerHTML = s.favorites.map((n) => `<option value="${esc(n)}">`).join("");
  setText("#favCount", `${s.favorites.length} รายการ`);
  renderRefmods();
  return s;
}
RMB.loadState = loadState;

// ====================================================================== render settings → UI
function applyUI() {
  // presets ของโหมด (โหมดอินพุตบางแบบกรองเพิ่ม เช่น First-Last ใช้เฉพาะโมเดลที่รับเฟรมแรก/เฟรมจบ)
  let list = presetsForMode(S.mode);
  if (RMB.presetFilter) list = RMB.presetFilter(list) || list;
  if (!list.some((p) => p.key === S.presetByMode[S.mode]) && list[0]) S.presetByMode[S.mode] = list[0].key;
  $("#preset").innerHTML = list.map((p) => `<option value="${esc(p.key)}">${esc(p.label)}${p.missing.length ? " · ⚠ ขาดไฟล์" : ""}</option>`).join("");
  $("#preset").value = S.presetByMode[S.mode] || "";
  setText("#modelCount", `${list.filter((p) => !p.missing.length).length}/${list.length} พร้อม`);
  $("#precision").value = S.precision; $("#previewMode").value = S.preview; $("#turbo").checked = S.turbo;
  $("#style").value = S.style; $("#prompt").value = S.prompt;
  $("#audioMode").value = S.audioMode; $("#refSize").value = S.refSize;
  $("#steps").value = S.steps; $("#shift").value = S.shift; $("#seed").value = S.seed;
  $("#sampler").value = S.sampler; $("#scheduler").value = S.scheduler; $("#crf").value = S.crf;
  $("#jobName").value = S.jobName; $("#concat").checked = S.concat;
  $("#upscale").value = S.upscale; if (!$("#upscale").value && $("#upscale").options[0]) S.upscale = $("#upscale").value = $("#upscale").options[0].value;
  renderLoras(); renderSlots(); renderShots(); applyPreset();
}

function applyPreset() {
  const p = curPreset(), c = caps(), img = isImage();
  const chainable = p.chain && p.chain !== "none";
  setText("#brandSub", `${RMB.inModeLabel?.() || { ref2va: "Ref2VA", fl2va: "FL2VA / T2V", image: "Image", v2v: "V2V" }[S.mode] || S.mode} · ${p.label || "ยังไม่มีโมเดล"}`);
  let warn = p.missing?.length ? `⚠ ยังไม่มีไฟล์ ${p.missing.length} ไฟล์ โหลดในขั้นที่ 3 (ชุด: ${(p.bundles || []).join(", ")})` : "";
  if (p.chain === "variant" && p.chain_missing?.length) warn += ` · การเชื่อมภาพต้องใช้ไฟล์ I2V อีก ${p.chain_missing.length} ไฟล์`;
  setText("#presetWarn", warn);
  $("#turboWrap").hidden = !p.has_turbo;
  $("#precision").disabled = !c.precision;
  // references
  $("#picSlots").closest(".card").classList.toggle("dim", !p.refs);
  setText("#refNote", p.refs ? (c.ref_media ? "อ้างถึงในพรอมต์ด้วยแท็ก <Picture N> / <Video N> / <Audio N> (คลิกแท็กเพื่อแทรก)" : "อ้างถึงภาพในพรอมต์ด้วยแท็ก <Picture N>")
    : "โมเดลนี้ไม่รับภาพอ้างอิง (ใช้ได้แค่ LoRA และข้อความ)");
  $("#picSlots").parentElement.querySelectorAll("#picSlots .slot").forEach((s) => s.classList.toggle("off", !p.refs));
  $("#vidBox").hidden = !c.ref_media; $("#addVideoBtn").hidden = !c.ref_media;
  $("#audBox").hidden = !(c.ref_media || c.audio); $("#addAudioBtn").hidden = !(c.ref_media || c.audio);
  $("#frameBox").hidden = img || !(p.chain === "input" || p.chain === "variant");
  $("#lastFrameWrap").hidden = !p.last_frame;
  // render params
  $("#durCard").hidden = img;
  $("#audioMode").disabled = !c.audio;
  $("#refSizeWrap").hidden = !c.ref_size;
  $("#shift").disabled = !c.shift;
  $("#shift").placeholder = c.shift === "h3" ? "auto · 12/3" : c.shift === "sd3" ? "auto ตามโมเดล" : "ไม่รองรับ";
  const st = S.turbo && p.has_turbo ? p.steps?.turbo : p.steps?.base;
  $("#steps").placeholder = st ? `auto · ${st}` : "auto";
  $("#concat").closest("label").hidden = img;
  $("#stageSeg").hidden = img; $("#upWrap").hidden = img || S.stage !== "2";
  $$("#stageSeg button").forEach((b) => b.classList.toggle("on", b.dataset.stage === S.stage));
  $$("#attnSeg button").forEach((b) => b.classList.toggle("on", b.dataset.attn === S.attention));
  $("#seedLock").textContent = S.seedLock ? "🔒" : "🔓";
  $$("#shots .chainWrap").forEach((w, i) => { w.hidden = img || !chainable; $(".chain", w).disabled = i === 0; });
  $$("#shots .dur").forEach((d) => (d.hidden = img));
  $("#beatBtn").hidden = img;
  $("#singleBox").hidden = S.storyboard;
  const u = (RMB.state?.upscalers || []).find((x) => x.key === S.upscale);
  setText("#upWarn", S.stage === "2" && u?.missing?.length ? `⚠ ยังไม่มีไฟล์: ${u.missing.join(", ")}` : "");
  renderAspect(); renderDuration(); updatePromptInfo(); guardUpdate();
  RMB.afterPreset?.();
}

// ---------------------------------------------------------------- aspect & size
function tiers() {
  const a = RMB.state?.aspect_ratios?.[S.aspect];
  if (!a) return [];
  if (isImage()) return [{ key: "image", wh: a.image, label: "ภาพนิ่ง" }];
  const names = { standard: "มาตรฐาน", high: "สูง", max: "สูงสุด (VRAM มาก)" };
  return Object.entries(a.video).map(([k, wh]) => ({ key: k, wh, label: names[k] || k }));
}
function size() {
  const m = /^(\d{2,5})\s*[x×*]\s*(\d{2,5})$/i.exec(S.size || "");
  if (m) return [Math.max(64, Math.round(+m[1] / 32) * 32), Math.max(64, Math.round(+m[2] / 32) * 32)];
  const t = tiers(); const pick = t.find((x) => x.key === S.tier) || t[0];
  return pick ? pick.wh : [864, 480];
}
function renderAspect() {
  $$("#aspect button").forEach((b) => b.classList.toggle("on", b.dataset.ar === S.aspect));
  const t = tiers();
  $("#sizeTier").innerHTML = t.map((x) => `<option value="${x.key}">${x.wh[0]} × ${x.wh[1]} · ${x.label} (${(x.wh[0] * x.wh[1] / 1e6).toFixed(2)} MP)</option>`).join("");
  if (t.some((x) => x.key === S.tier)) $("#sizeTier").value = S.tier; else if (t[0]) S.tier = t[0].key;
  const [w, h] = size();
  $("#sizeWH").placeholder = `${w}x${h}`; $("#sizeWH").value = S.size;
  setText("#resBadge", `${w} × ${h}`);
  guardUpdate();
  $("#stage").style.aspectRatio = `${w} / ${h}`;
}

// ---------------------------------------------------------------- duration
// ช่วงแนะนำของ H3 (17k+5 ที่ 24 fps) จาก registry video.recommended_seconds / max_recommended_seconds
// คืน "" = อยู่ในช่วง, "soft" = เกินช่วงแนะนำแต่ไม่เกินสูงสุด, "out" = นอกช่วง (เตือนอย่างเดียว ไม่ล็อก)
function durLevel(sec) {
  const v = RMB.state?.video || {}, fr = curPreset().frames || {};
  if (fr.rule && fr.rule !== "h3") return "";
  const [lo, hi] = v.recommended_seconds || [5, 8], mx = Number(v.max_recommended_seconds || 10);
  sec = Number(sec);
  if (sec >= lo && sec <= hi) return "";
  return sec > hi && sec <= mx ? "soft" : "out";
}
function durWarn(sec) {
  const v = RMB.state?.video || {}, lvl = durLevel(sec);
  const [lo, hi] = v.recommended_seconds || [5, 8], mx = v.max_recommended_seconds || 10;
  if (!lvl) return "";
  return lvl === "soft" ? ` · ℹ️ เกินช่วงแนะนำ ${lo}–${hi} วิ (สูงสุด ${mx} วิ)`
    : ` · ⚠️ นอกช่วงแนะนำของ H3 ${lo}–${hi} วิ (สูงสุด ${mx} วิ) ภาพ/ลิปซิงก์อาจเพี้ยน`;
}
function renderDuration() {
  const v = RMB.state?.video || {};
  const std = v.durations || [3, 4, 5, 6, 8, 10, 12, 15], long = v.long_takes || [20, 30, 45, 60];
  const btn = (s) => `<button data-s="${s}" class="${+S.seconds === s ? "on" : ""}${durLevel(s) === "out" && s <= Number(v.max_segment || 15) ? " warn" : ""}"`
    + `${durLevel(s) === "out" && s <= Number(v.max_segment || 15) ? ' title="นอกช่วงแนะนำของ H3"' : ""}>${s}s</button>`;
  $("#durStd").innerHTML = std.map(btn).join(""); $("#durLong").innerHTML = long.map(btn).join("");
  $("#durStd").style.gridTemplateColumns = `repeat(${Math.min(std.length, 8)}, 1fr)`;
  const fr = curPreset().frames || { fps: 24, rule: "h3" };
  const seg = Number(v.max_segment || 15), sec = Number(S.seconds);
  const beats = Math.max(1, (S.prompt.match(/\|\|/g) || []).length + 1);
  const k = Math.max(1, Math.ceil(sec / beats / seg - 1e-9)), parts = S.storyboard ? 1 : beats * k;
  const per = sec / parts, f = framesFor(per, fr);
  $("#durCard").classList.toggle("story", S.storyboard);
  if (S.storyboard) return setText("#durInfo", "ตั้งความยาวในแต่ละช็อต");
  setText("#durInfo", (parts > 1 ? `${sec} s → ${parts} ช่วง × ${f} frames` : `${sec} s → ${f} frames (${(f / fr.fps).toFixed(2)}s)`)
    + durWarn(per));
}

// ---------------------------------------------------------------- LoRA
function loraOptions(sel, val) {
  const l = RMB.state?.loras || [];
  sel.innerHTML = `<option value="">${l.length ? "— เลือก LoRA —" : "— ยังไม่มีไฟล์ใน models/loras —"}</option>` + l.map((x) => `<option>${esc(x)}</option>`).join("");
  sel.value = val || "";
}
function renderLoras() {
  const box = $("#loras"); box.innerHTML = "";
  S.loras.forEach((l, i) => {
    const el = $("#tplLora").content.firstElementChild.cloneNode(true);
    loraOptions($(".lname", el), l.file);
    $(".lstr", el).value = l.strength; $("b", el).textContent = Number(l.strength).toFixed(2);
    $(".lname", el).onchange = (e) => { l.file = e.target.value; save(); };
    $(".lstr", el).oninput = (e) => { l.strength = +e.target.value; $("b", el).textContent = l.strength.toFixed(2); save(); };
    $(".x", el).onclick = () => { S.loras.splice(i, 1); renderLoras(); save(); };
    box.appendChild(el);
  });
  setText("#loraCount", `${S.loras.filter((l) => l.file).length} ไฟล์`);
}
$("#addLora").onclick = () => { S.loras.push({ file: "", strength: 1 }); renderLoras(); save(); };

// ---------------------------------------------------------------- RefMod gallery
function renderRefmods() {
  const files = RMB.state?.media?.images || [];
  setText("#refmodCount", String(files.length));
  $("#refmodEmpty").hidden = files.length > 0;
  $("#refmodGrid").innerHTML = files.map((f) => `<span class="rm-cell"><img loading="lazy" draggable="true" src="${refUrl(f)}" title="${esc(f)}" data-f="${esc(f)}"><button class="rmx" data-f="${esc(f)}" title="🗑 ลบภาพนี้ออกจาก refmods/" aria-label="ลบภาพ">✕</button></span>`).join("");
  $$("#refmodGrid img").forEach((img) => {
    img.onclick = () => addPicture(img.dataset.f);
    img.ondragstart = (e) => e.dataTransfer.setData("text/rmb-ref", img.dataset.f);
  });
  $$("#refmodGrid .rmx").forEach((b) => b.onclick = (e) => { e.stopPropagation(); askRefDelete(b.dataset.f); });
  const opts = `<option value="">— ไม่ใช้ —</option>` + files.map((f) => `<option>${esc(f)}</option>`).join("");
  $("#firstFrame").innerHTML = opts; $("#lastFrame").innerHTML = opts;
  $("#firstFrame").value = S.firstFrame; $("#lastFrame").value = S.lastFrame;
  window.RMBDash?.refCards(files);
}
function askRefDelete(f) {
  RMB.askDelete?.({ kind: "refmod", file: f, name: f.split("/").pop(), url: refUrl(f), img: true });
}
RMB.askRefDelete = askRefDelete;
function addPicture(file) {
  const max = RMB.state?.video?.max_refs || 9;
  const empty = S.pictures.findIndex((p) => !p.file);
  if (empty >= 0) S.pictures[empty].file = file;
  else if (S.pictures.length < max) S.pictures.push({ file, name: "" });
  else return toast(`ใส่ภาพอ้างอิงได้สูงสุด ${max} ภาพ`);
  renderSlots(); save();
}

// ---------------------------------------------------------------- reference slots
function slotHTML(kind, i, item) {
  const n = i + 1, tag = { pic: "Picture", vid: "Video", aud: "Audio" }[kind];
  const label = { pic: "ภาพเรฟ", vid: "วิดีโอเรฟ", aud: "เสียงเรฟ" }[kind];
  const file = kind === "pic" ? item.file : item;
  let media = `<span>${kind === "pic" ? "🖼" : kind === "vid" ? "🎬" : "🎵"}<br>${kind === "aud" ? "ไฟล์เสียง (.wav / .mp3)" : kind === "vid" ? "ไฟล์วิดีโอ (.mp4 / .mov)" : "ลากภาพมาวาง หรือคลิก"}</span>`;
  if (file && kind === "pic") media = `<img loading="lazy" src="${refUrl(file)}" alt="">`;
  if (file && kind === "vid") media = `<video src="${refUrl(file)}" muted preload="metadata"></video>`;
  if (file && kind === "aud") media = `<audio src="${refUrl(file)}" controls preload="none"></audio>`;
  const list = RMB.state?.media?.[{ pic: "images", vid: "videos", aud: "audios" }[kind]] || [];
  return `<div class="slot ${file ? "filled" : ""}" data-kind="${kind}" data-i="${i}">
    <div class="slot-top">${label} ${n}<span class="sp"></span><span class="tag" data-tag="<${tag} ${n}>" title="คลิกเพื่อแทรกในพรอมต์">&lt;${tag} ${n}&gt;</span><button class="x" data-del title="ลบช่องนี้">✕</button></div>
    <div class="drop">${media}</div>
    <select data-pick><option value="">${list.length ? "— เลือกไฟล์ที่มี —" : "— ยังไม่มีไฟล์ —"}</option>${list.map((f) => `<option ${f === file ? "selected" : ""}>${esc(f)}</option>`).join("")}</select>
    ${kind === "pic" ? `<input class="alias" data-alias placeholder="@ชื่อเรียก (ไม่บังคับ)" value="${esc(item.name || "")}">` : ""}
  </div>`;
}
function renderSlots() {
  const max = RMB.state?.video?.max_refs || 9;
  const pics = S.pictures.length ? [...S.pictures] : [];
  if (pics.length < max && (!pics.length || pics[pics.length - 1].file)) pics.push({ file: "", name: "" });
  if (pics.length < 2) pics.push({ file: "", name: "" });
  S.pictures = pics;
  $("#picSlots").innerHTML = pics.map((p, i) => slotHTML("pic", i, p)).join("");
  const vids = [...S.videos]; if (!vids.length || vids[vids.length - 1]) vids.push("");
  const auds = [...S.audios]; if (!auds.length || auds[auds.length - 1]) auds.push("");
  $("#vidSlots").innerHTML = vids.map((v, i) => slotHTML("vid", i, v)).join("");
  $("#audSlots").innerHTML = auds.map((a, i) => slotHTML("aud", i, a)).join("");
  setText("#picCount", `${S.pictures.filter((p) => p.file).length} ภาพ`);
  setText("#audCount", `${S.audios.filter(Boolean).length} ไฟล์`);
  $$(".slot").forEach(bindSlot);
  $$("#picSlots .slot").forEach((s) => s.classList.toggle("off", !curPreset().refs));
}
function setSlot(kind, i, file) {
  if (kind === "pic") { while (S.pictures.length <= i) S.pictures.push({ file: "", name: "" }); S.pictures[i].file = file; }
  else { const arr = kind === "vid" ? S.videos : S.audios; arr[i] = file; }
  tidySlots(); renderSlots(); save();
}
function tidySlots() {
  S.videos = S.videos.filter(Boolean); S.audios = S.audios.filter(Boolean);
  while (S.pictures.length > 2 && !S.pictures[S.pictures.length - 1].file && !S.pictures[S.pictures.length - 2].file) S.pictures.pop();
}
function bindSlot(el) {
  const kind = el.dataset.kind, i = +el.dataset.i;
  $("[data-del]", el).onclick = () => {
    if (kind === "pic") S.pictures.splice(i, 1); else (kind === "vid" ? S.videos : S.audios).splice(i, 1);
    tidySlots(); renderSlots(); save();
  };
  $(".tag", el).onclick = () => insertAtCursor($(".tag", el).dataset.tag + " ");
  $("[data-pick]", el).onchange = (e) => setSlot(kind, i, e.target.value);
  const alias = $("[data-alias]", el);
  if (alias) alias.onchange = () => { S.pictures[i].name = alias.value.replace(/^@/, "").trim(); save(); };
  const drop = $(".drop", el);
  drop.onclick = (e) => {
    if (e.target.tagName === "AUDIO" || e.target.tagName === "VIDEO") return;
    const inp = document.createElement("input"); inp.type = "file";
    inp.accept = kind === "pic" ? "image/*" : kind === "vid" ? "video/*" : "audio/*,.wav,.mp3,.flac,.m4a";
    inp.onchange = () => inp.files[0] && uploadTo(kind, i, inp.files[0]);
    inp.click();
  };
  el.ondragover = (e) => { e.preventDefault(); el.classList.add("drag"); };
  el.ondragleave = () => el.classList.remove("drag");
  el.ondrop = (e) => {
    e.preventDefault(); el.classList.remove("drag");
    const ref = e.dataTransfer.getData("text/rmb-ref");
    if (ref && kind === "pic") return setSlot(kind, i, ref);
    const f = e.dataTransfer.files[0];
    if (f) uploadTo(kind, i, f);
  };
}
async function uploadFile(file) {
  const fd = new FormData(); fd.append("file", file, file.name);
  toast(`⏳ กำลังอัปโหลด ${file.name}${file.type.startsWith("video") ? " (แปลงเป็น 24 fps)" : ""}...`, 60000);
  const r = await api("api/refs/upload", fd);
  RMB.state.media = r.media; RMB.state.refmods = r.media.images;
  renderRefmods();
  toast(`อัปโหลด ${r.name} ลง refmods/ แล้ว`);
  return r;
}
async function uploadTo(kind, i, file) {
  try { const r = await uploadFile(file); setSlot(kind, i, r.name); }
  catch (e) { toast("อัปโหลดไม่สำเร็จ: " + e.message, 6000); }
}
$$(".upl input").forEach((inp) => inp.onchange = async () => {
  const kind = inp.dataset.kind;
  for (const f of inp.files) {
    try {
      const r = await uploadFile(f);
      if (kind === "image") addPicture(r.name);
      else if (kind === "video") { S.videos.push(r.name); $("#vidBox").open = true; renderSlots(); save(); }
      else { S.audios.push(r.name); renderSlots(); save(); }
    } catch (e) { toast("อัปโหลดไม่สำเร็จ: " + e.message, 6000); }
  }
  inp.value = "";
});
$("#firstFrame").onchange = (e) => { S.firstFrame = e.target.value; save(); };
$("#lastFrame").onchange = (e) => { S.lastFrame = e.target.value; save(); };

// ---------------------------------------------------------------- prompt editor
function insertAtCursor(text) {
  const ta = activeTextarea && document.body.contains(activeTextarea) && !activeTextarea.closest("[hidden]") ? activeTextarea
    : S.storyboard ? $$("#shots .prompt").pop() : $("#prompt");
  if (!ta) return;
  const a = ta.selectionStart ?? ta.value.length, b = ta.selectionEnd ?? a;
  ta.value = ta.value.slice(0, a) + text + ta.value.slice(b);
  ta.focus(); ta.selectionStart = ta.selectionEnd = a + text.length;
  ta.dispatchEvent(new Event("input"));
}
document.addEventListener("focusin", (e) => { if (e.target.matches("#prompt, #shots .prompt")) activeTextarea = e.target; });
$("#prompt").oninput = (e) => { S.prompt = e.target.value; renderDuration(); updatePromptInfo(); guardUpdate(); save(); };
$("#style").oninput = (e) => { S.style = e.target.value; save(); };
$("#beatBtn").onclick = () => insertAtCursor(" || ");
$("#clearBtn").onclick = () => {
  undoText = S.storyboard ? JSON.stringify(S.shots) : S.prompt; $("#undoBtn").disabled = false;
  if (S.storyboard) { S.shots = [{ seconds: 5, chain: false, prompt: "" }]; renderShots(); } else { S.prompt = ""; $("#prompt").value = ""; }
  updatePromptInfo(); save();
};
$("#undoBtn").onclick = () => {
  if (undoText == null) return;
  if (S.storyboard && undoText.startsWith("[")) { S.shots = JSON.parse(undoText); renderShots(); } else { S.prompt = undoText; $("#prompt").value = undoText; }
  undoText = null; $("#undoBtn").disabled = true; updatePromptInfo(); save();
};
$("#storyBtn").onclick = () => {
  if (S.prompt.trim() && !S.shots.some((s) => s.prompt.trim())) {
    const beats = S.prompt.split("||").map((x) => x.trim()).filter(Boolean);
    S.shots = beats.map((b, i) => ({ seconds: 5, chain: i > 0, prompt: b }));
    renderShots();
  }
  setView("story");
};
function updatePromptInfo() {
  const p = curPreset();
  const text = S.storyboard ? S.shots.map((s) => s.prompt).join(" ") : S.prompt;
  const tags = (text.match(/<(Picture|Video|Audio) \d+>/g) || []).length;
  const thai = /[ก-๙]/.test(text);
  setText("#promptInfo", `${text.length} ตัวอักษร${tags ? ` · ${tags} แท็ก` : ""}${thai ? " · มีภาษาไทย (กด ✨ แปลง)" : ""}${p.refs ? "" : " · โมเดลนี้ไม่ใช้แท็กภาพ"}`);
}

// shots (storyboard)
function renderShots() {
  const box = $("#shots"); box.innerHTML = "";
  const durs = [...(RMB.state?.video?.durations || [3, 4, 5, 6, 8, 10, 12, 15])];
  S.shots.forEach((s, i) => {
    const el = $("#tplShot").content.firstElementChild.cloneNode(true);
    $(".num", el).textContent = `${isImage() ? "ภาพ" : "ช็อต"} ${i + 1}`;
    $(".dur", el).innerHTML = durs.map((d) => `<option value="${d}">${d} วิ${durLevel(d) === "out" ? " ⚠️" : ""}</option>`).join("");
    $(".dur", el).title = durWarn(s.seconds).replace(/^ · /, "") || "อยู่ในช่วงแนะนำของ H3";
    $(".dur", el).value = s.seconds; $(".chain", el).checked = !!s.chain && i > 0; $(".prompt", el).value = s.prompt;
    const imgs = RMB.state?.media?.images || [];
    $(".ff", el).innerHTML = `<option value="">🖼 ภาพเริ่มช็อต: ไม่ใช้</option>` + imgs.map((f) => `<option ${f === s.first_frame ? "selected" : ""}>${esc(f)}</option>`).join("");
    if (s.first_frame && !imgs.includes(s.first_frame)) s.first_frame = "";
    const ffShow = () => { $(".ffthumb", el).innerHTML = s.first_frame ? `<img loading="lazy" src="${refUrl(s.first_frame)}" alt="">` : ""; };
    ffShow();
    $(".ff", el).onchange = (e) => { s.first_frame = e.target.value; ffShow(); save(); };
    $(".dur", el).onchange = (e) => { s.seconds = +e.target.value; e.target.title = durWarn(s.seconds).replace(/^ · /, "") || "อยู่ในช่วงแนะนำของ H3"; queueInfo(); save(); };
    $(".chain", el).onchange = (e) => { s.chain = e.target.checked; applyPresetLight(); save(); };
    $(".prompt", el).oninput = (e) => { s.prompt = e.target.value; updatePromptInfo(); queueInfo(); save(); };
    $(".del", el).onclick = () => { if (S.shots.length > 1) { S.shots.splice(i, 1); RMB.queue = null; renderShots(); save(); } };
    $(".tr", el).onclick = (e) => {
      if (!s.prompt.trim()) return toast("ช็อตนี้ยังไม่มีข้อความ");
      busy(e.currentTarget, async () => {
        undoText = JSON.stringify(S.shots); $("#undoBtn").disabled = false;
        const r = await api("api/translate", { text: s.prompt, preset: curPreset().key, characters: refNames(), seconds: s.seconds });
        s.prompt = r.prompt; $(".prompt", el).value = r.prompt; updatePromptInfo(); save();
        toast(`แปลงช็อต ${i + 1} แล้ว`);
      });
    };
    $(".one", el).onclick = () => {
      if (!s.prompt.trim()) return toast("ช็อตนี้ยังไม่มีข้อความ");
      const req = buildRequestFull();
      req.shots = [{ prompt: s.prompt, seconds: isImage() ? 5 : s.seconds, chain: false, first_frame: s.first_frame || undefined }];
      req.name = (S.jobName || "shot") + `_${i + 1}`;
      render({ req, map: [i] });
    };
    $(".up", el).onclick = () => { RMB.queue = null; if (i > 0) { [S.shots[i - 1], S.shots[i]] = [S.shots[i], S.shots[i - 1]]; renderShots(); save(); } };
    $(".down", el).onclick = () => { RMB.queue = null; if (i < S.shots.length - 1) { [S.shots[i + 1], S.shots[i]] = [S.shots[i], S.shots[i + 1]]; renderShots(); save(); } };
    box.appendChild(el);
  });
  applyPresetLight();
  if (RMB.queue && RMB.job && RMB.job.id === RMB.queue.id) applyShotStates(RMB.job);
  queueInfo();
}
function queueInfo() {
  const live = S.shots.filter((x) => x.prompt.trim());
  setText("#queueInfo", `${live.length} ช็อต · รวม ${live.reduce((a, x) => a + Number(x.seconds || 0), 0)} วิ`);
  guardUpdate();
}
const SST_TH = { queued: "รอคิว", running: "กำลังทำ", upscale: "รออัพสเกล", done: "เสร็จแล้ว", error: "ผิดพลาด" };
function applyShotStates(j) {
  const cards = $$("#shots .shot");
  cards.forEach((c) => { const b = $(".sst", c); b.hidden = true; c.classList.remove("st-running", "st-done"); });
  const states = j.shot_states || (j.status === "queued" ? Array(RMB.queue.map.length).fill("queued") : []);
  RMB.queue.map.forEach((ci, k) => {
    const c = cards[ci]; if (!c) return;
    let st = states[k] || (j.status === "queued" || j.status === "running" ? "queued" : null);
    if (!st) return;
    if (st === "queued" && ["error", "cancelled", "stopped"].includes(j.status)) st = "error";
    const b = $(".sst", c); b.hidden = false; b.className = "sst " + st; b.textContent = SST_TH[st] || st;
    c.classList.toggle("st-running", st === "running"); c.classList.toggle("st-done", st === "done");
  });
}
$("#queueBtn").onclick = () => render();
function applyPresetLight() {
  const p = curPreset(), chainable = p.chain && p.chain !== "none";
  $$("#shots .chainWrap").forEach((w, i) => { w.hidden = isImage() || !chainable; $(".chain", w).disabled = i === 0; });
  $$("#shots .dur").forEach((d) => (d.hidden = isImage()));
  // ภาพเริ่มช็อต: ใช้ได้กับโมเดลที่รับเฟรมแรก และเฉพาะช็อตที่ไม่ได้เชื่อมภาพจากช็อตก่อน
  $$("#shots .shot").forEach((c, i) => { $(".shot-ff", c).hidden = isImage() || !chainable || (i > 0 && S.shots[i]?.chain); });
  RMB.onShots?.();
}
$("#addShot").onclick = () => { const p = curPreset(); S.shots.push({ seconds: 5, chain: !!(p.chain && p.chain !== "none"), prompt: "" }); renderShots(); save(); };

// Gemini: translate / split
function refNames() { return S.pictures.filter((p) => p.file).map((p) => p.name || stem(p.file)); }
async function busy(btn, fn) {
  const old = btn.innerHTML; btn.disabled = true; btn.textContent = "⏳ กำลังทำ...";
  try { return await fn(); } catch (e) { toast(e.message, 7000); } finally { btn.disabled = false; btn.innerHTML = old; }
}
$("#translateBtn").onclick = (ev) => { const e = { currentTarget: ev.currentTarget }; return busy(ev.currentTarget, async () => {
  const preset = curPreset().key;
  if (S.storyboard) {
    undoText = JSON.stringify(S.shots);
    let n = 0, last = null;
    const todo = S.shots.filter((x) => x.prompt.trim());
    if (!todo.length) return toast("ยังไม่มีข้อความในช็อตไหนเลย พิมพ์คำบรรยายก่อน");
    for (const s of todo) {
      e.currentTarget && (e.currentTarget.textContent = `⏳ กำลังแปลง ${n + 1}/${todo.length}...`);
      last = await api("api/translate", { text: s.prompt, preset, characters: refNames(), seconds: s.seconds });
      s.prompt = last.prompt; n++;
    }
    renderShots();
    toast(last.engine === "gemini" ? `✨ เขียน Prompt ${n} ช็อตด้วย Gemini (${last.model}) แล้ว` : `🌐 แปล ${n} ช็อตแล้ว · ${last.note || "Google Translate"}`, 6000);
  } else {
    if (!S.prompt.trim()) return toast("พิมพ์คำบรรยายก่อน");
    undoText = S.prompt;
    const r = await api("api/translate", { text: S.prompt, preset, characters: refNames(), seconds: +S.seconds });
    S.prompt = r.prompt; $("#prompt").value = r.prompt;
    toast(r.engine === "gemini" ? `✨ เขียน Prompt ด้วย Gemini (${r.model}) แล้ว (กด ↶ เพื่อคืนค่า)` : `🌐 ${r.note || "แปลด้วย Google Translate แล้ว"}`, 6500);
  }
  $("#undoBtn").disabled = false; updatePromptInfo(); save();
}); };
$("#splitBtn").onclick = (e) => {
  if (!RMB.state.ai.enabled) return toast(RMB.state.ai.hint, 6000);
  const script = $("#script").value.trim();
  if (!script) return toast("ใส่สคริปต์ภาษาไทยก่อน");
  busy(e.currentTarget, async () => {
    const lock = S.storyLock && (RMB.state?.media?.images || []).includes(S.storyLock) ? S.storyLock : "";
    if (lock && curPreset().refs) {   // ภาพหลักต้องอยู่ช่อง <Picture 1> ให้ Prompt ทุกช็อตอ้างถึงได้
      const at = S.pictures.findIndex((x) => x.file === lock);
      if (at !== 0) { const rest = S.pictures.filter((x, k) => k !== at && x.file); S.pictures = [{ file: lock, name: "" }, ...rest]; renderSlots(); }
    }
    const r = await api("api/ai/split", { script, preset: curPreset().key, characters: refNames(), shots: Number($("#splitN").value) || null,
      lock_image: lock || undefined });
    undoText = JSON.stringify(S.shots); $("#undoBtn").disabled = false;
    S.shots = r.shots.map((s) => ({ seconds: s.seconds, chain: s.chain, prompt: s.prompt }));
    if (r.lock) {
      if (!S.style.trim() && r.lock.style) { S.style = r.lock.style; $("#style").value = S.style; }
      setText("#lockInfo", `🔒 ${r.lock.th || r.lock.character}`);
    }
    renderShots(); save(); RMB.storySub?.("shots"); toast(`แตกเป็น ${r.shots.length} ช็อตแล้ว${r.lock ? " (ล็อกตัวละคร + สไตล์จากภาพหลัก)" : ""} ตรวจและแก้ได้ก่อนเรนเดอร์`, 5000);
  });
};

// ====================================================================== right column bindings
$$("#aspect button").forEach((b) => b.onclick = () => { S.aspect = b.dataset.ar; S.size = ""; renderAspect(); save(); });
$$("#stageSeg button").forEach((b) => b.onclick = () => { S.stage = b.dataset.stage; applyPreset(); save(); });
$("#sizeTier").onchange = (e) => { S.tier = e.target.value; S.size = ""; renderAspect(); save(); };
$("#sizeWH").onchange = (e) => { S.size = e.target.value.trim(); renderAspect(); save(); };
$("#upscale").onchange = (e) => { S.upscale = e.target.value; applyPreset(); save(); };
document.addEventListener("click", (e) => {
  const b = e.target.closest("#durStd button, #durLong button");
  if (b) { S.seconds = +b.dataset.s; renderDuration(); save(); }
});
$$("#attnSeg button").forEach((b) => b.onclick = () => { S.attention = b.dataset.attn; applyPreset(); save(); });
const bindVal = (sel, key, num) => $(sel).addEventListener("change", (e) => { S[key] = e.target.type === "checkbox" ? e.target.checked : num ? (e.target.value === "" ? "" : +e.target.value) : e.target.value; applyPreset(); save(); });
bindVal("#precision", "precision"); bindVal("#previewMode", "preview"); bindVal("#turbo", "turbo");
bindVal("#audioMode", "audioMode"); bindVal("#refSize", "refSize"); bindVal("#steps", "steps"); bindVal("#shift", "shift");
bindVal("#seed", "seed", true); bindVal("#sampler", "sampler"); bindVal("#scheduler", "scheduler"); bindVal("#crf", "crf");
bindVal("#jobName", "jobName"); bindVal("#concat", "concat");
$("#preset").onchange = (e) => { S.presetByMode[S.mode] = e.target.value; applyPreset(); renderSlots(); save(); };
$$("#modes button").forEach((b) => b.onclick = () => setMode(b.dataset.mode));
function setMode(m) { S.mode = m; applyUI(); save(); }
$("#seedDice").onclick = () => { S.seed = Math.floor(Math.random() * 2 ** 31); $("#seed").value = S.seed; save(); };
$("#seedLock").onclick = () => { S.seedLock = !S.seedLock; if (S.seedLock && (S.seed === -1 || S.seed === "")) $("#seedDice").click(); applyPreset(); save(); toast(S.seedLock ? "🔒 ล็อก seed แล้ว ทุกครั้งใช้ค่าเดิม" : "🔓 ปลดล็อก seed"); };
$("#freeBtn").onclick = () => api("api/free", {}).then(() => toast("ล้าง VRAM / RAM ของ ComfyUI แล้ว")).catch((e) => toast(e.message, 5000));

// sampler / scheduler จาก ComfyUI จริง (ผ่าน proxy /comfy)
async function loadSamplers() {
  try {
    const [ks, bs] = await Promise.all([api("comfy/object_info/KSamplerSelect"), api("comfy/object_info/BasicScheduler")]);
    const samplers = ks.KSamplerSelect.input.required.sampler_name[0], scheds = bs.BasicScheduler.input.required.scheduler[0];
    $("#sampler").innerHTML = `<option value="">auto (ตามโมเดล)</option>` + samplers.map((x) => `<option>${esc(x)}</option>`).join("");
    $("#scheduler").innerHTML = `<option value="">auto (ตามโมเดล)</option>` + scheds.map((x) => `<option>${esc(x)}</option>`).join("");
    $("#sampler").value = S.sampler; $("#scheduler").value = S.scheduler;
  } catch (_) { /* ComfyUI ยังไม่พร้อม ลองใหม่ตอน tick ถัดไป */ setTimeout(loadSamplers, 15000); }
}

// ====================================================================== save / favorites / import-export
let saveTimer;
function save() { clearTimeout(saveTimer); saveTimer = setTimeout(() => { localStorage.rmbWS = JSON.stringify(S); }, 250); }
function loadSettings(obj) {
  S = Object.assign(structuredClone(DEFAULTS), obj || {});
  S.presetByMode = Object.assign({}, obj?.presetByMode || {});
  applyUI(); save();
}
$("#favSave").onclick = async () => {
  const name = $("#favName").value.trim();
  if (!name) { $("#favName").focus(); return toast("ตั้งชื่อ Preset ก่อน แล้วกดเซฟ"); }
  try { const r = await api("api/favorites", { name, settings: S }); RMB.state.favorites = r.names; await loadState(); toast(`💾 เซฟ "${name}" ลง Drive แล้ว`); }
  catch (e) { toast(e.message, 5000); }
};
$("#favName").onchange = async (e) => {
  const name = e.target.value.trim();
  if (!RMB.state.favorites.includes(name)) return;
  const all = await api("api/favorites");
  if (all[name]) { loadSettings(all[name].settings); toast(`โหลด Preset "${name}" แล้ว`); }
};
$("#favDel").onclick = async () => {
  const name = $("#favName").value.trim();
  if (!name || !RMB.state.favorites.includes(name)) return toast("เลือก Preset ที่จะลบก่อน");
  await api(`api/favorites/${encodeURIComponent(name)}`, undefined, "DELETE");
  $("#favName").value = ""; await loadState(); toast(`ลบ "${name}" แล้ว`);
};
$("#importFile").onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return;
  try { const obj = JSON.parse(await f.text()); loadSettings(obj.settings || obj); toast(`โหลดค่าจาก ${f.name} แล้ว`); }
  catch (err) { toast("ไฟล์ไม่ถูกต้อง: " + err.message, 6000); }
  e.target.value = "";
};
$("#exportBtn").onclick = () => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify({ app: "rmb-video-studio", settings: S }, null, 1)], { type: "application/json" }));
  a.download = `rmb_settings_${new Date().toISOString().slice(0, 10)}.json`; a.click();
};

// ====================================================================== render (jobs)
function buildRequest() {
  const p = curPreset();
  const [width, height] = size();
  const pics = S.pictures.filter((x) => x.file);
  const characters = pics.map((x, i) => ({ name: x.name || `ref${i + 1}`, image: x.file, strength: 1 }));
  let shots;
  if (S.storyboard) shots = S.shots.filter((s) => s.prompt.trim()).map((s, i) => ({ ...s, chain: i > 0 && s.chain }));
  else shots = [{ prompt: S.prompt, seconds: isImage() ? 5 : +S.seconds, chain: false, first_frame: S.firstFrame || undefined, last_frame: S.lastFrame || undefined }];
  if (!S.storyboard && S.firstFrame && shots[0]) shots[0].first_frame = S.firstFrame;
  let seed = S.seed === "" ? -1 : +S.seed;
  return {
    preset: p.key, name: S.jobName, seed, width, height, style: S.style, turbo: S.turbo,
    upscale: !isImage() && S.stage === "2" ? S.upscale : "off", concat: S.concat || (!S.storyboard && shots.length === 1),
    characters, loras: S.loras.filter((l) => l.file), ref_videos: S.videos.filter(Boolean), ref_audios: S.audios.filter(Boolean),
    shots, render: { precision: S.precision, steps: S.steps, shift: S.shift, attention: S.attention, ref_size: S.refSize,
      audio_mode: S.audioMode, sampler: S.sampler, scheduler: S.scheduler, crf: S.crf },
  };
}
function buildRequestFull() { const r = buildRequest(); return RMB.extendRequest ? RMB.extendRequest(r) || r : r; }
async function render(override) {
  if (!override && RMB.inModeRender?.()) return;   // เช่น Image Ref → Storyboard: ปุ่มหลัก = แตกเป็นช็อต
  const p = curPreset();
  const req = override?.req || buildRequestFull();
  const qmap = override?.map || (S.storyboard ? S.shots.map((s, i) => (s.prompt.trim() ? i : -1)).filter((i) => i >= 0) : null);
  if (!req.shots.length || !req.shots.some((s) => s.prompt.trim())) return toast("ใส่ Prompt ก่อนเรนเดอร์");
  if (/[ก-๙]/.test(req.shots.map((s) => s.prompt).join("")) && !confirm("พรอมต์ยังเป็นภาษาไทย โมเดลเข้าใจภาษาอังกฤษดีกว่า กด ✨ แปลงไทย → Prompt ก่อนไหม?\n\nตกลง = เรนเดอร์ต่อเลย · ยกเลิก = กลับไปแก้")) return;
  if (p.missing?.length && !confirm(`โมเดลนี้ยังขาดไฟล์ ${p.missing.length} ไฟล์ ComfyUI จะแจ้ง error ส่งงานต่อหรือไม่?`)) return;
  try {
    const job = await api("api/jobs", req);
    if (!S.seedLock) { S.seed = -1; $("#seed").value = -1; }
    else { S.seed = job.request.seed; $("#seed").value = S.seed; }
    RMB.queue = qmap ? { id: job.id, map: qmap } : null;
    RMB.sessionJobs = (RMB.sessionJobs || 0) + 1;
    watchJob(job.id); renderJob(job); save();
    toast(`ส่งงานแล้ว (${job.shots} ${isImage() ? "ภาพ" : "ช่วง"}) · seed ${job.request.seed}`);
  } catch (e) { toast("ส่งงานไม่สำเร็จ: " + e.message, 7000); }
}
$("#renderBtn").onclick = () => render();
$("#stopBtn").onclick = () => RMB.job && api(`api/jobs/${RMB.job.id}/cancel`, {}).then(() => toast("ส่งคำสั่งหยุดแล้ว"));
function watchJob(id) { RMB.lastJobId = id; localStorage.rmbJob = id; Live.send({ job: id }); }

const STATUS_TH = { queued: "รอคิว", running: "กำลังเรนเดอร์", done: "✅ เสร็จแล้ว", error: "❌ ผิดพลาด", cancelled: "หยุดแล้ว", stopped: "หยุด (Studio รีสตาร์ท)" };
function renderJob(j) {
  const prev = RMB.job;
  if (RMB.queue && RMB.queue.id === j.id) applyShotStates(j);
  RMB.job = j;
  const active = j.status === "running" || j.status === "queued";
  $("#renderBtn").classList.toggle("busy", active);
  setText($("#renderBtn"), active ? "⏳ กำลังเรนเดอร์" : (RMB.idleLabel?.() || "🚀 เรนเดอร์"));
  $("#stopBtn").disabled = !active;
  $("#rLed").className = "led " + (active ? "run" : j.status === "done" ? "ok" : j.status === "error" ? "bad" : "");
  setText("#rStatus", STATUS_TH[j.status] || j.status);
  setText("#rDetail", j.status === "error" ? (j.error || "") : (j.detail || ""));
  setText("#rPct", `${Math.round(j.progress || 0)}%`);
  $("#rBar").style.width = (j.progress || 0) + "%";
  setText("#stagePct", `${Math.round(j.progress || 0)}%`);
  $("#stagePct").hidden = !active;
  const end = j.finished_at || (RMB.status?.time ?? Date.now() / 1000);
  if (j.started_at) setText("#rElapsed", fmtClock(end - j.started_at));
  if (logSrc === "job") renderLog();
  // ผลลัพธ์
  const key = JSON.stringify([j.id, j.results?.length, j.results?.map((r) => !!r.upscaled), !!j.full]);
  if (key !== RMB._resKey) {
    RMB._resKey = key;
    const last = j.full || (j.results?.length ? (j.results[j.results.length - 1].upscaled || j.results[j.results.length - 1].file) : null);
    if (last && (!active || !previewOn())) showResult(last);
  }
  if (prev && prev.id === j.id && (prev.status === "running" || prev.status === "queued") && !active) {
    loadHistoryStrip();
    loadState().then(guardUpdate).catch(() => {});   // สถิติเวลาเรนเดอร์ใหม่
    if (j.status === "done") toast("✅ เรนเดอร์เสร็จ บันทึกลง outputs/ แล้ว");
    if (j.status === "error") toast("❌ " + (j.error || "เรนเดอร์ไม่ผ่าน") + " · ลองกด 🩺 ใน Live Log", 9000);
  }
  RMB.onJob?.(j);
}
function previewOn() { return S.preview === "on"; }

// ---------------------------------------------------------------- output stage
function showStage(which) {
  $("#stageEmpty").hidden = which !== "empty";
  $("#stagePreview").hidden = which !== "preview";
  $("#stageImage").hidden = which !== "image";
  const v = $("#stageVideo");
  if (which !== "video") { v.hidden = true; if (!v.paused) v.pause(); } else v.hidden = false;
}
function showResult(f) {
  const url = outUrl(f);
  const isImg = /\.(png|jpe?g|webp)$/i.test(f.filename);
  if (isImg) { $("#stageImage").src = url; showStage("image"); }
  else { const v = $("#stageVideo"); if (v.dataset.src !== url) { v.dataset.src = url; v.src = url; } showStage("video"); }
  setText("#stagePath", "outputs/" + [f.subfolder, f.filename].filter(Boolean).join("/"));
  const d = $("#downloadBtn"); d.href = url; d.download = f.filename; d.hidden = false;
  RMB.currentOutput = f;
  $("#lastFrameBtn").disabled = isImg;
  $("#toStoryBtn").hidden = !isImg;
  setText("#lastFrameNote", isImg ? "" : `จาก ${f.filename}`);
  $$("#histStrip .hcard").forEach((c) => c.classList.toggle("on", c.dataset.url === url));
}
RMB.showResult = showResult;   // v3 แถบผลงาน: เปิดไฟล์ในจอพรีวิวเดิม
let previewSeq = 0;
function updatePreview(st) {
  const r = st.render || {}, pv = st.preview || {};
  const active = RMB.job && (RMB.job.status === "running");
  if (!active || !previewOn() || !pv.seq || pv.seq === previewSeq || document.hidden) return;
  if (r.prompt_id && pv.prompt_id && pv.prompt_id !== r.prompt_id) return;
  previewSeq = pv.seq;
  const img = $("#stagePreview");
  const tmp = new Image();
  tmp.onload = () => { img.src = tmp.src; showStage("preview"); };
  tmp.src = `api/preview?s=${pv.seq}`;
}
$("#fullBtn").onclick = () => {
  const el = $("#stageVideo").hidden ? $("#stage") : $("#stageVideo");
  (el.requestFullscreen || el.webkitRequestFullscreen || (() => {})).call(el);
};

// folder / history modal
function openModal(id) { $(id).hidden = false; }
$$(".modal").forEach((m) => { m.onclick = (e) => { if (e.target === m || e.target.closest("[data-close]")) m.hidden = true; }; });
$("#openFolder").onclick = () => { openModal("#folderModal"); loadFolder(); };
$$("#folderTab button").forEach((b) => b.onclick = () => {
  $$("#folderTab button").forEach((x) => x.classList.toggle("on", x === b));
  $("#folderFiles").hidden = b.dataset.tab !== "files"; $("#folderJobs").hidden = b.dataset.tab !== "jobs";
  if (b.dataset.tab === "jobs") loadHistory();
});
async function loadFolder() {
  try {
    const r = await api("api/outputs?limit=80");
    setText("#folderPath", r.dir.replace(RMB.state.work_dir, "WORK_DIR") + "/");
    $("#folderFiles").innerHTML = r.items.length ? r.items.map((it) => {
      const url = "api/outputs/" + it.path.split("/").map(encodeURIComponent).join("/");
      const media = /\.(png|jpe?g|webp)$/i.test(it.path) ? `<img loading="lazy" src="${url}">` : `<video preload="metadata" muted src="${url}#t=0.5"></video>`;
      return `<figure data-path="${esc(it.path)}">${media}<button class="fdel" title="🗑 ลบไฟล์นี้ออกจาก outputs/ (ยืนยัน 2 สเตป)" aria-label="ลบไฟล์">🗑</button><figcaption>${esc(it.path)} · ${it.size_mb} MB</figcaption></figure>`;
    }).join("") : '<div class="empty">ยังไม่มีไฟล์ใน outputs/</div>';
    $$("#folderFiles figure").forEach((fg) => fg.onclick = (e) => {
      if (e.target.closest(".fdel")) {
        e.stopPropagation();
        const rel = fg.dataset.path, url = "api/outputs/" + rel.split("/").map(encodeURIComponent).join("/");
        return RMB.askDelete({ kind: "output", file: rel, name: rel.split("/").pop(), url, img: /\.(png|jpe?g|webp)$/i.test(rel) });
      }
      const parts = fg.dataset.path.split("/"); const filename = parts.pop();
      showResult({ filename, subfolder: parts.join("/") }); $("#folderModal").hidden = true;
    });
  } catch (e) { $("#folderFiles").innerHTML = `<div class="warn">${esc(e.message)}</div>`; }
}
async function loadHistory() {
  const list = await api("api/jobs").catch(() => []);
  $("#folderJobs").innerHTML = list.length ? list.map((j) => {
    const opts = Array.from({ length: j.shots }, (_, i) => `<option value="${i + 1}">${i + 1}</option>`).join("");
    return `<div class="hist" data-id="${j.id}"><span class="st ${j.status}">${esc(STATUS_TH[j.status] || j.status)}</span><b>${esc(j.name)}</b>
      <span class="muted">${esc(j.preset_label)}</span>
      <button data-act="open">ดู</button><button data-act="same">↻ Seed เดิม</button><button data-act="new">🎲 Seed ใหม่</button>
      ${j.shots > 1 ? `<span class="row tight">ต่อจากช่วง <select class="w80 from">${opts}</select><button data-act="from">▶</button></span>` : ""}</div>`;
  }).join("") : '<div class="muted">ยังไม่มีงาน</div>';
}
$("#folderJobs").onclick = async (e) => {
  const b = e.target.closest("button"), row = e.target.closest(".hist");
  if (!b || !row) return;
  const id = row.dataset.id;
  try {
    if (b.dataset.act === "open") { const j = await api(`api/jobs/${id}`); watchJob(id); RMB._resKey = null; renderJob(j); $("#folderModal").hidden = true; return; }
    const from_shot = b.dataset.act === "from" ? Number($(".from", row).value) : 1;
    const job = await api(`api/jobs/${id}/rerun`, { from_shot, same_seed: b.dataset.act !== "new" });
    watchJob(job.id); renderJob(job); $("#folderModal").hidden = true;
    toast(from_shot > 1 ? `เริ่มใหม่จากช่วง ${from_shot}` : "ส่งงานซ้ำแล้ว");
  } catch (err) { toast(err.message, 6000); }
};

// ====================================================================== Live Log (right column)
let logSrc = "job", logLevel = "all";
const comfyLog = { lines: [], seq: 0 };
function addComfyLog(lines) {
  if (!lines?.length) return;
  const fresh = lines.filter((l) => l[0] > comfyLog.seq);
  if (!fresh.length) return;
  comfyLog.seq = fresh[fresh.length - 1][0];
  comfyLog.lines = comfyLog.lines.concat(fresh).slice(-1500);
  if (logSrc === "comfy") renderLog();
  window.RMBDash?.renderLog(comfyLog.lines);
  RMB.onComfyLog?.(fresh);
}
let logCleared = 0;
function logLines() {
  if (logSrc === "job") return (RMB.job?.log || []).slice(logCleared).map((t) => [0, /❌|error/i.test(t) ? "error" : /⚠️/.test(t) ? "warn" : /✅|💾/.test(t) ? "good" : "info", t]);
  return comfyLog.lines.filter((l) => l[0] > logCleared && (logLevel === "all" || l[1] === "error" || (logLevel === "warn" && l[1] === "warn")));
}
let logRaf = 0;
function renderLog() {
  if (logRaf) return;
  logRaf = requestAnimationFrame(() => {
    logRaf = 0;
    const el = $("#liveLog"), stick = el.scrollTop + el.clientHeight >= el.scrollHeight - 24;
    const lines = logLines().slice(-500);
    el.innerHTML = lines.length ? lines.map((l) => `<span class="${l[1] === "error" ? "e" : l[1] === "warn" ? "w" : l[1] === "good" ? "g" : ""}">${esc(l[2])}</span>`).join("\n") : "&gt; ยังไม่มีบันทึก";
    if (stick) el.scrollTop = el.scrollHeight;
  });
}
$$("#logSrc button").forEach((b) => b.onclick = () => {
  logSrc = b.dataset.src; logCleared = 0;
  $$("#logSrc button").forEach((x) => x.classList.toggle("on", x === b));
  $("#logLevel").hidden = logSrc !== "comfy"; renderLog();
});
$$("#logLevel button").forEach((b) => b.onclick = () => { logLevel = b.dataset.lv; $$("#logLevel button").forEach((x) => x.classList.toggle("on", x === b)); renderLog(); });
$("#copyLog").onclick = () => copyText(logLines().map((l) => l[2]).join("\n")).then(() => toast("คัดลอก Log แล้ว"));
$("#clearLog").onclick = () => { logCleared = logSrc === "job" ? (RMB.job?.log || []).length : comfyLog.seq; $("#diagBox").hidden = true; renderLog(); };
$("#diagnose").onclick = (e) => {
  if (!RMB.state.ai.enabled) return toast(RMB.state.ai.hint, 6000);
  busy(e.currentTarget, async () => {
    const box = $("#diagBox"); box.hidden = false; box.textContent = "🩺 กำลังให้ Gemini อ่าน Log (ตัด path และ token ออกก่อนส่ง)...";
    const r = await api("api/ai/diagnose", { job_id: RMB.job?.id });
    box.textContent = r.answer + `\n\n— ส่ง Log ไป ${r.lines_sent} บรรทัด`;
  });
};

// ====================================================================== live connection (/ws/live + fallback)
const Live = {
  ws: null, retry: 0, polling: null, pending: null,
  connect() {
    const url = new URL("ws/live", location.href); url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    let ws; try { ws = new WebSocket(url); } catch (_) { return this.fallback(); }
    this.ws = ws;
    ws.onopen = () => { this.retry = 0; this.stopPolling(); if (RMB.lastJobId) this.send({ job: RMB.lastJobId }); };
    ws.onmessage = (e) => { try { this.queue(JSON.parse(e.data)); } catch (err) { console.error(err); } };
    ws.onclose = () => { this.ws = null; this.fallback(); setTimeout(() => this.connect(), Math.min(15000, 1000 * 2 ** this.retry++)); };
  },
  send(obj) { this.pending = obj; if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(obj)); },
  _msg: null, _raf: 0,
  queue(m) { // รวมข้อความเป็นเฟรมเดียว (requestAnimationFrame) ลดงานวาดหน้าจอ
    if (m.log) addComfyLog(m.log);
    if (m.slog) RMB.addStudioLog?.(m.slog);
    this._msg = m;
    if (!this._raf) this._raf = requestAnimationFrame(() => { this._raf = 0; this.handle(this._msg); });
  },
  handle(m) {
    if (m.status) {
      RMB.status = m.status; RMB.tickHandlers.forEach((f) => f(m.status)); updatePreview(m.status); tickRender(m.status);
      if (!RMB._gAt || Date.now() - RMB._gAt > 10000) { RMB._gAt = Date.now(); guardUpdate(); }   // ดิสก์/Drive เปลี่ยน
    }
    if (m.job) renderJob(m.job);
  },
  fallback() {
    if (this.polling) return;
    const tick = async () => {
      if (document.hidden) return;
      try {
        const st = await api("api/system-status");
        const lg = await api(`api/logs?since=${comfyLog.seq}`);
        const m = { status: st, log: lg.lines };
        if (RMB.studioLogSeq) m.slog = (await api(`api/logs?src=studio&since=${RMB.studioLogSeq()}`).catch(() => ({ lines: [] }))).lines;
        if (RMB.lastJobId) m.job = await api(`api/jobs/${RMB.lastJobId}`).catch(() => null);
        this.queue(m);
      } catch (_) { RMB.tickHandlers.forEach((f) => f(null)); }
    };
    tick(); this.polling = setInterval(tick, 2000);
  },
  stopPolling() { clearInterval(this.polling); this.polling = null; },
};
RMB.Live = Live;
function tickRender(st) {
  const r = st.render || {};
  setText("#rSpeed", r.s_per_it ? r.s_per_it.toFixed(2) : "--");
  setText("#rEta", r.eta_s != null ? fmtClock(r.eta_s) : "--");
  if (RMB.job?.started_at && (RMB.job.status === "running")) setText("#rElapsed", fmtClock(st.time - RMB.job.started_at));
}

// ====================================================================== header actions
function setTheme(t) { document.documentElement.dataset.theme = t;
  if (document.documentElement.classList.contains("ui-v3")) localStorage.rmbV3Theme = t; else localStorage.rmbTheme = t;   // v3 จำธีมแยกจาก Classic (ค่าเริ่มต้น v3 = Neo สว่าง)
  setText("#themeBtn", t === "dark" ? "🌙" : "☀️"); $("meta[name=theme-color]").content = t === "dark" ? "#08080e" : "#eef1f7"; }
$("#themeBtn").onclick = () => setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
setTheme(document.documentElement.dataset.theme || "dark");
// แท็บเต็มจอ: สร้างงาน / สตอรี่บอร์ด / เครื่องมือเสริม / คลังผลงาน / Dashboard (งานที่รันอยู่ไม่สะดุดเมื่อสลับแท็บ)
const VIEWS = { home: "#homeView", studio: "#workstation", story: "#storyView", tools: "#toolsView", gallery: "#galleryView", dashboard: "#dashboard" };
$$("#viewTabs button").forEach((b) => b.onclick = () => setView(b.dataset.view));
function setView(v) {
  if (!VIEWS[v]) v = "studio";
  const prev = document.body.dataset.view;
  Object.entries(VIEWS).forEach(([k, sel]) => { const el = $(sel); if (el) el.hidden = k !== v; });
  $$("#viewTabs button").forEach((b) => b.classList.toggle("on", b.dataset.view === v));
  document.body.dataset.view = v;
  document.body.classList.toggle("view-dashboard", v === "dashboard"); localStorage.rmbView = v;
  if ((v === "story" || v === "studio") && S.storyboard !== (v === "story")) { S.storyboard = v === "story"; applyPreset(); renderDuration(); save(); }
  RMB.onView?.(v, prev);
  if (v === "dashboard") window.RMBDash?.dashShown();
}
$("#settingsBtn").onclick = () => {
  const s = RMB.state, st = RMB.status;
  setText("#setAi", s.ai.enabled ? `เปิด · ${s.ai.model}` : "ปิด (ไม่มี GEMINI_API_KEY)");
  setText("#setHook", s.webhook === "off" ? "ปิด" : s.webhook);
  setText("#setTunnel", st?.tunnel_url || location.origin);
  setText("#setWork", s.work_dir);
  RMB.refreshHiddenCount?.();
  openModal("#settingsModal");
};
$("#copyTunnel").onclick = () => copyText($("#setTunnel").textContent).then(() => toast("คัดลอกลิงก์แล้ว"));
document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); render(); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); $("#favSave").click(); }
  else if (e.altKey && /^[1-6]$/.test(e.key)) { e.preventDefault(); RMB.setInMode?.(["p2i", "t2v", "i2v", "i2s", "v2x", "fl2v"][+e.key - 1]); }
  else if (e.altKey && ({ q: 1, w: 1, e: 1, r: 1, d: 1, h: 1 })[e.key.toLowerCase()]) {
    e.preventDefault(); const k = e.key.toLowerCase();
    setView(k === "d" ? ($("#dashboard").hidden ? "dashboard" : "studio") : { q: "studio", w: "story", e: "tools", r: "gallery", h: "home" }[k]);
  }
  else if (e.key === "Escape") $$(".modal").forEach((m) => (m.hidden = true));
});


// ====================================================================== Smart VRAM & Time Guard
function famOf(key) {
  let best = null;
  for (const [k, f] of Object.entries(RMB.state?.guard?.families || {}))
    if (key && key.startsWith(f.match) && (!best || f.match.length > best.match.length)) best = { ...f, key: k };
  return best;
}
const fmtLong = (s) => s >= 3600 ? `${Math.floor(s / 3600)} ชม. ${Math.round((s % 3600) / 60)} นาที` : s >= 60 ? `${Math.floor(s / 60)} นาที ${Math.round(s % 60)} วิ` : `${Math.round(s)} วิ`;
function clipsForGuard() {
  const v = RMB.state?.video || {}, seg = Number(v.max_segment || 15);
  if (isImage()) return (S.storyboard ? S.shots.filter((x) => x.prompt.trim()) : [1]).map(() => 0);
  const list = S.storyboard ? S.shots.filter((x) => x.prompt.trim()).map((x) => Number(x.seconds || 5)) : (() => {
    const sec = Number(S.seconds), beats = Math.max(1, (S.prompt.match(/\|\|/g) || []).length + 1);
    const k = Math.max(1, Math.ceil(sec / beats / seg - 1e-9));
    return Array(beats * k).fill(sec / (beats * k));
  })();
  return list.length ? list : [5];
}
let guardRaf = 0;
function guardUpdate() {
  if (guardRaf || !RMB.state) return;
  guardRaf = requestAnimationFrame(() => { guardRaf = 0; guardNow(); });
}
function guardNow() {
  const g = RMB.state.guard || {}, p = curPreset(), fam = famOf(p.key || "");
  const [w, h] = size(), mpx = (w * h) / 1e6, clips = clipsForGuard();
  const fr = p.frames || { fps: 24, rule: "h3" };
  const reasons = [];
  let level = "ok", load = 0;
  if (fam) {
    load = fam.image ? mpx : Math.max(...clips.map((sec) => (w * h * framesFor(sec, fr)) / 1e6));
    if (load > fam.yellow) { level = "bad"; reasons.push(`load ${load.toFixed(0)} เกิน ${fam.yellow}`); }
    else if (load > fam.green) { level = "warn"; reasons.push(`load ${load.toFixed(fam.image ? 1 : 0)} / ${fam.green}`); }
  }
  const upKey = !isImage() && S.stage === "2" ? S.upscale : null, up = upKey ? (g.upscalers || {})[upKey] : null;
  if (up?.warn_px && w * h >= up.warn_px) { if (level === "ok") level = "warn"; reasons.push(up.warn); }
  const upInfo = upKey ? (RMB.state.upscalers || []).find((u) => u.key === upKey) : null;
  if (upInfo?.missing?.length) { if (level === "ok") level = "warn"; reasons.push(`ตัวอัพสเกลขาดไฟล์ ${upInfo.missing.length} ไฟล์ (ขั้นที่ 3) จะข้ามการอัพสเกล`); }
  if (p.missing?.length) { level = "bad"; reasons.push(`ขาดไฟล์โมเดล ${p.missing.length} ไฟล์`); }
  const sys = RMB.status?.system, drv = RMB.status?.drive;
  if (sys && sys.disk_free_gb < (g.disk_min_gb || 5)) { if (level === "ok") level = "warn"; reasons.push(`ดิสก์ Colab เหลือ ${sys.disk_free_gb} GB`); }
  if (drv && drv.free_gb != null && drv.free_gb < (g.drive_min_gb || 3)) { if (level === "ok") level = "warn"; reasons.push(`Drive เหลือ ${drv.free_gb} GB`); }
  // เวลา: ใช้สถิติจริงของ preset นี้ก่อน ไม่มีก็ใช้ค่าตั้งต้นใน registry
  const hist = (RMB.state.timing || {})[p.key];
  let spu = hist?.s_per_unit ?? fam?.s_per_unit ?? 60;
  if (!hist) {
    const turboSteps = p.steps?.turbo, baseSteps = p.steps?.base, useTurbo = S.turbo && p.has_turbo;
    const want = Number(S.steps) || (useTurbo ? turboSteps : baseSteps);
    const ref = turboSteps || baseSteps;
    if (want && ref) spu *= want / ref;
  }
  let t = fam?.image ? clips.length * mpx * spu : clips.reduce((a, sec) => a + mpx * sec * spu, 0);
  if (up) t += clips.reduce((a, sec) => a + mpx * sec * (up.s_per_unit || 20), 0);
  if (!RMB.sessionJobs && !hist) t += g.load_overhead_s || 60;
  const box = $("#guard");
  box.className = "guard " + level;
  $("#gdLed").className = "led " + level;
  setText("#gdText", { ok: "✅ VRAM ปลอดภัยบน L4", warn: "⚠️ VRAM ค่อนข้างสูง", bad: "⛔ เสี่ยง VRAM/ไฟล์ไม่พอ" }[level]);
  let rec = "";
  if (level !== "ok" && !fam?.image && (w * h > 864 * 480 * 1.05) && !reasons.some((x) => x.includes("864"))) rec = " · แนะนำ 864×480";
  setText("#gdDetail", (reasons.join(" · ") || `load ${load.toFixed(fam?.image ? 1 : 0)}${fam ? " / " + fam.green : ""}`) + rec);
  setText("#gdTime", "~" + fmtLong(t) + (hist ? ` (สถิติจริง ${hist.n} งาน)` : ""));
}

// ====================================================================== Last frame → next shot
$("#lastFrameBtn").onclick = (e) => {
  const f = RMB.currentOutput;
  if (!f || /\.(png|jpe?g|webp)$/i.test(f.filename)) return toast("เลือกวิดีโอที่จะต่อก่อน");
  busy(e.currentTarget, async () => {
    const r = await api("api/last-frame", { path: [f.subfolder, f.filename].filter(Boolean).join("/") });
    RMB.state.media = r.media; renderRefmods();
    const p = curPreset();
    const useFirstFrame = S.mode === "fl2va" && (p.chain === "input" || p.chain === "variant" || p.chain === "slot");
    if (useFirstFrame) {
      S.firstFrame = r.name; $("#firstFrame").value = r.name;
      toast("📸 ใส่เฟรมสุดท้ายเป็นภาพตั้งต้นของช็อตถัดไปแล้ว");
    } else {
      const old = S.pictures[0]?.file;
      S.pictures[0] = { file: r.name, name: "" };
      if (old && old !== r.name) {
        const empty = S.pictures.findIndex((x, i) => i > 0 && !x.file);
        if (empty > 0) S.pictures[empty] = { file: old, name: "" }; else S.pictures.push({ file: old, name: "" });
      }
      renderSlots();
      toast(`📸 ใส่เฟรมสุดท้ายใน <Picture 1> แล้ว${old && old !== r.name ? " (ภาพเดิมย้ายไปช่องถัดไป ตรวจเลขแท็กในพรอมต์ด้วย)" : ""}`, 6000);
    }
    save(); guardUpdate();
  });
};

// ====================================================================== History strip + reuse settings
async function loadHistoryStrip() {
  const list = await api("api/jobs").catch(() => []);
  const cover = (j) => { const last = j.results?.[j.results.length - 1]; return j.full || last?.upscaled || last?.file; };
  const items = list.filter((j) => cover(j)?.filename).slice(0, 5);
  $("#histStrip").innerHTML = items.map((j) => {
    const f = cover(j);
    const url = outUrl(f), img = /\.(png|jpe?g|webp)$/i.test(f.filename);
    const media = img ? `<img loading="lazy" src="${url}" alt="">` : `<video preload="metadata" muted src="${url}#t=0.4"></video>`;
    return `<div class="hcard" data-id="${j.id}" data-url="${url}" data-name="${esc(j.name)}" data-img="${img ? 1 : ""}" data-f="${esc(JSON.stringify(f))}" title="${esc(j.name)} · ${esc(j.preset_label)}">${media}
      <button class="hdel" title="🗑 ลบการ์ดนี้ (เลือกได้ว่าจะซ่อนจากหน้าเว็บ หรือลบไฟล์ใน Drive ด้วย)" aria-label="ลบการ์ด">✕</button>
      <div class="hb"><span class="${j.status === "done" ? "" : "st-err"}">${esc(j.name.replace(/_\d{8}_\d{6}$/, ""))}</span><button class="upx" title="${img ? "🖼 Upscale Image (4x-UltraSharp / SeedVR2)" : "✨ อัพสเกลวิดีโอนี้ (เลือกสูตรได้ ไม่ต้องเจนใหม่)"}">✨</button>${j.mode === "cpp3d" ? `<button class="c3ref" title="🎥 ใช้เป็นวิดีโอต้นแบบ (V2V โคลนการเคลื่อนไหว)">🎥</button>` : ""}${j.mode === "upscale" || j.mode === "cpp3d" ? "" : `<button class="reuse" title="♻ ดึง Prompt, Seed, Aspect และภาพอ้างอิงของงานนี้กลับมา">${img ? "♻ ดึงค่าเดิม" : "♻"}</button>`}</div></div>`;
  }).join("");
  $$("#histStrip .hcard").forEach((c) => {
    c.onclick = (e) => {
      if (e.target.closest(".reuse")) return reuseJob(c.dataset.id);
      if (e.target.closest(".hdel")) return RMB.askDelete?.({ job_id: c.dataset.id, name: c.dataset.name, url: c.dataset.url, img: !!c.dataset.img });
      if (e.target.closest(".c3ref")) { const f = JSON.parse(c.dataset.f); return RMB.cpp3dToRef?.([f.subfolder, f.filename].filter(Boolean).join("/")); }
      if (e.target.closest(".upx")) { const f = JSON.parse(c.dataset.f); return RMB.openUpscale?.([[f.subfolder, f.filename].filter(Boolean).join("/")]); }
      showResult(JSON.parse(c.dataset.f));
    };
  });
  if (RMB.currentOutput) $$("#histStrip .hcard").forEach((c) => c.classList.toggle("on", c.dataset.url === outUrl(RMB.currentOutput)));
}
async function reuseJob(id, opts = {}) {
  try {
    const j = await api(`api/jobs/${id}`), req = j.request;
    const p = presets().find((x) => x.key === req.preset);
    if (!p) return toast("ไม่พบ preset ของงานนี้แล้ว");
    S.mode = p.mode; S.presetByMode[p.mode] = p.key; S.inMode = "";
    if (p.mode === "v2v" && req.control) Object.assign(S, { v2xSub: "v2v", ctrlVideo: req.control.video || "", v2vType: req.control.type || "canny",
      v2vStrength: Number(req.control.strength ?? 1), v2vRef: req.control.reference || "" });
    const shots = (req.shots_input || req.shots || []).filter((x) => (x.prompt || "").trim());
    if (shots.length <= 1) {
      S.storyboard = false; S.prompt = shots[0]?.prompt || ""; S.seconds = Number(shots[0]?.seconds || S.seconds);
      S.firstFrame = shots[0]?.first_frame && !/\[(temp|output)\]$/.test(shots[0].first_frame) ? shots[0].first_frame : "";
      S.lastFrame = shots[0]?.last_frame || "";
    } else {
      S.storyboard = true; S.shots = shots.map((x, i) => ({ seconds: Number(x.seconds || 5), chain: i > 0 && !!x.chain, prompt: x.prompt,
        first_frame: x.first_frame && !/\[(temp|output)\]$/.test(x.first_frame) ? x.first_frame : "" }));
    }
    // v3 P6.7 ใช้สูตร A/B: newSeed = seed ใหม่ (ปลดล็อก) · ไม่ส่ง = seed เดิมล็อกไว้เหมือนเดิม
    if (opts.newSeed) { S.seed = Math.floor(Math.random() * 2 ** 31) + 1; S.seedLock = false; }
    else { S.seed = Number(opts.seed ?? req.seed); S.seedLock = true; }
    const w = Number(req.width), h = Number(req.height), r = w / h;
    S.aspect = Object.entries({ "16:9": 16 / 9, "9:16": 9 / 16, "21:9": 21 / 9 }).sort((a, b) => Math.abs(a[1] - r) - Math.abs(b[1] - r))[0][0];
    S.size = `${w}x${h}`;
    S.pictures = (req.characters || []).map((c) => ({ file: c.image, name: /^ref\d+$/.test(c.name) ? "" : c.name }));
    S.videos = [...(req.ref_videos || [])]; S.audios = [...(req.ref_audios || [])];
    S.loras = (req.loras || []).map((l) => ({ file: l.file, strength: Number(l.strength ?? 1) }));
    S.style = req.style || ""; S.turbo = req.turbo !== false;
    if (req.upscale && req.upscale !== "off") { S.stage = "2"; S.upscale = req.upscale; } else S.stage = "1";
    const ro = req.render || {};
    Object.assign(S, { precision: ro.precision || "auto", steps: ro.steps || "", shift: ro.shift || "", attention: ro.attention || "off",
      refSize: ro.ref_size || "match", audioMode: ro.audio_mode || "generate", sampler: ro.sampler || "", scheduler: ro.scheduler || "", crf: ro.crf || "" });
    RMB.queue = null;
    applyUI(); save();
    setView(S.storyboard ? "story" : "studio");
    toast(`♻ ดึงค่าของ ${j.name} แล้ว (${opts.newSeed ? `seed ใหม่ ${S.seed}` : `seed ${S.seed} ล็อกไว้`}) แก้แล้วกดเรนเดอร์ได้เลย`, 6000);
    return true;
  } catch (e) { toast("ดึงค่าไม่สำเร็จ: " + e.message, 6000); return false; }
}
RMB.reuseJob = reuseJob;

// ====================================================================== Character profiles + quick chips
let chars = [];
async function loadChars() { chars = await api("api/characters").catch(() => []); renderChars(); }
function renderChars() {
  setText("#charCount", String(chars.length));
  $("#charList").innerHTML = chars.length ? chars.map((c, i) => `<div class="chr" data-i="${i}" title="คลิกเพื่อใส่ ${esc(c.name)} ในช่องภาพและพรอมต์">
      <img loading="lazy" src="${refUrl(c.image)}" alt=""><div><b>${esc(c.name)}</b><small>${esc(c.desc || "ไม่มีคำบรรยาย")}</small></div>
      <button class="x" data-del title="ลบโปรไฟล์">✕</button></div>`).join("")
    : '<div class="muted small">ยังไม่มีโปรไฟล์ กด + บันทึกตัวละคร</div>';
  $$("#charList .chr").forEach((el) => el.onclick = async (e) => {
    const c = chars[+el.dataset.i];
    if (e.target.closest("[data-del]")) {
      chars = await api(`api/characters/${encodeURIComponent(c.name)}`, undefined, "DELETE"); renderChars(); return;
    }
    useCharacter(c);
  });
}
function useCharacter(c) {
  const max = RMB.state?.video?.max_refs || 9;
  let idx = S.pictures.findIndex((x) => x.file === c.image);
  if (idx < 0) {
    idx = S.pictures.findIndex((x) => !x.file);
    if (idx < 0) { if (S.pictures.length >= max) return toast(`ใส่ภาพอ้างอิงได้สูงสุด ${max} ภาพ`); S.pictures.push({ file: "", name: "" }); idx = S.pictures.length - 1; }
    S.pictures[idx] = { file: c.image, name: c.name };
  }
  renderSlots();
  insertAtCursor(`<Picture ${idx + 1}>${c.desc ? ` (${c.desc})` : ""} `);
  save();
  toast(`👤 ${c.name} อยู่ในช่อง <Picture ${idx + 1}> แล้ว`);
}
$("#charNew").onclick = () => {
  const imgs = RMB.state?.media?.images || [];
  $("#charImage").innerHTML = imgs.map((f) => `<option>${esc(f)}</option>`).join("") || '<option value="">— ยังไม่มีภาพใน refmods —</option>';
  const pick = S.pictures.find((x) => x.file)?.file; if (pick) $("#charImage").value = pick;
  $("#charForm").hidden = false; $("#charName").focus();
};
$("#charCancel").onclick = () => ($("#charForm").hidden = true);
$("#charAuto").onclick = (e) => {
  if (!RMB.state.ai.enabled) return toast(RMB.state.ai.hint, 6000);
  if (!$("#charImage").value) return toast("เลือกภาพก่อน");
  busy(e.currentTarget, async () => {
    const r = await api("api/ai/describe-character", { image: $("#charImage").value, name: $("#charName").value.trim() });
    $("#charDesc").value = r.desc;
  });
};
$("#charSave").onclick = async () => {
  try {
    chars = await api("api/characters", { name: $("#charName").value.trim(), image: $("#charImage").value, desc: $("#charDesc").value.trim() });
    renderChars(); $("#charForm").hidden = true; $("#charName").value = ""; $("#charDesc").value = "";
    toast("💾 บันทึกโปรไฟล์ตัวละครลง Drive แล้ว");
  } catch (err) { toast(err.message, 5000); }
};
function renderChips() {   // คีย์ลัด Prompt: วาดโดย static/manage.js (2 บรรทัด, เรียงตามความถี่, เพิ่ม/ลบพรีเซต)
  if (RMB.Chips) return RMB.Chips.render();
  const list = RMB.state?.chips || [];
  $("#chips").innerHTML = list.map((c, i) => `<button data-i="${i}" class="${/dialogue|speak/i.test(c.text) ? "dlg" : ""}" title="${esc(c.text)}">${esc(c.label)}</button>`).join("");
  $$("#chips button").forEach((b) => b.onclick = () => insertChip(list[+b.dataset.i].text));
}
function insertChip(text) {
  {
    const ta = activeTextarea && document.body.contains(activeTextarea) && !activeTextarea.closest("[hidden]") ? activeTextarea : (S.storyboard ? $$("#shots .prompt").pop() : $("#prompt"));
    const before = ta ? ta.value.slice(0, ta.selectionStart ?? ta.value.length).trimEnd() : "";
    const sep = !before || /[,(:]$/.test(before) ? (before ? " " : "") : ", ";
    if (ta) { const cur = ta.selectionStart ?? ta.value.length; const trimmed = ta.value.slice(0, cur).trimEnd().length; ta.selectionStart = trimmed; ta.selectionEnd = cur; activeTextarea = ta; }
    insertAtCursor(sep + text + (text.endsWith(":") ? " " : ""));
  }
}

Object.assign(RMB, { loadFolder, setView, showResult, reuseJob, applyUI, applyPreset, renderShots, renderSlots, renderRefmods, curPreset,
  presetsForMode, buildRequestFull, render, guardUpdate, save: () => save(), busy, insertAtCursor });

// ====================================================================== boot
(async function boot() {
  try {
    await loadState();
    let saved = {}; try { saved = JSON.parse(localStorage.rmbWS || "{}"); } catch (_) { /* ignore */ }
    S = Object.assign(structuredClone(DEFAULTS), saved);
    applyUI(); renderChips(); loadChars(); loadHistoryStrip();
  } catch (e) {
    $("#banner").hidden = false; $("#banner").textContent = "เชื่อมต่อ Studio server ไม่ได้: " + e.message;
  }
  RMB.booted = true;
  setView(localStorage.rmbView || "studio");
  RMB.lastJobId = localStorage.rmbJob || null;
  if (RMB.lastJobId) api(`api/jobs/${RMB.lastJobId}`).then(renderJob).catch(() => { RMB.lastJobId = null; });
  else api("api/outputs?limit=1").then((r) => { if (r.items[0]) { const p = r.items[0].path.split("/"); const filename = p.pop(); showResult({ filename, subfolder: p.join("/") }); } }).catch(() => {});
  Live.connect();
  loadSamplers();
  setInterval(() => { if (!document.hidden) loadState().then(() => renderSlots()).catch(() => {}); }, 60000);
})();
