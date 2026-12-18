// RMB Studio v3 · v2.30 Studio 2 คอลัมน์ (หน้า Video / Image เท่านั้น · Classic ไม่เปลี่ยน)
// ซ้าย: แผงควบคุมแบบเรียบ (โหมด · โมเดล · ไฟล์อ้างอิง · Prompt · สัดส่วน/ความละเอียด/ความยาว · ตั้งค่าขั้นสูง · ปุ่มเรนเดอร์)
// ขวา: จอพรีวิวใหญ่ · สถานะ + แถบขั้น Load → Encode → Sample → Decode → Save · เวลาแต่ละขั้น · ปุ่มลัด · ผลงานล่าสุด
// ย้าย DOM เดิมเข้าที่ใหม่ (id เดิมทุกตัว → app.js / สคริปต์เดิมทำงานต่อได้) ครั้งเดียวตอนเปิดหน้าแบบ v3
import { t } from "../i18n.js";

export const STAGES = ["load", "encode", "sample", "decode", "save"];
export const STAGE_LABEL = { load: "Load", encode: "Encode", sample: "Sample", decode: "Decode", save: "Save" };
export const W2_PATHS = ["create/video", "create/image"];
// ป้ายสั้นของโหมดอินพุต (ปุ่มแบบ segmented) · เรียงตามแบบที่อนุมัติ: T2V / FL2V / Ref→Video / Story / Clone
export const MODE_SHORT = { p2i: "Image", t2v: "T2V", fl2v: "FL2V", i2v: "Ref→Video", i2s: "Story", v2x: "Clone" };

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

/** สถานะของแต่ละขั้นจากงาน: done / active / fail / idle */
export function stageStates(job) {
  const done = new Set(job?.stage_done || []);
  const cur = job?.stage || null;
  const st = job?.status;
  return STAGES.map((k) => {
    if (st === "done") return { k, st: done.has(k) || k === cur || !job?.timing ? "done" : "skip" };
    if (k === cur) return { k, st: st === "error" ? "fail" : st === "running" ? "active" : st === "queued" ? "idle" : "done" };
    return { k, st: done.has(k) ? "done" : "idle" };
  });
}

/** เวลาจากงาน (วินาที): total · enc (Load+Encode) · samp · dec (Decode+Save) · ขั้นที่กำลังทำนับสดจาก stage_at */
export function timingOf(job, now) {
  if (!job || !job.started_at) return null;
  const tm = { ...(job.timing || {}) };
  if (job.status === "running" && job.stage && job.stage_at && now) tm[job.stage] = (tm[job.stage] || 0) + Math.max(0, now - job.stage_at);
  const end = job.finished_at || (job.status === "running" || job.status === "queued" ? now : null) || job.started_at;
  const g = (k) => +tm[k] || 0;
  const has = !!job.timing || !!job.stage;
  return {
    total: Math.max(0, end - job.started_at),
    enc: has ? g("load") + g("encode") : null,
    samp: has ? g("sample") : null,
    dec: has ? g("decode") + g("save") : null,
  };
}

/** 102.4 → "1:42" · 3725 → "1:02:05" · null → "–" */
export function fmtDur(s) {
  if (s == null || !isFinite(s)) return "–";
  s = Math.round(s);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  const p = (n) => String(n).padStart(2, "0");
  return h ? `${h}:${p(m)}:${p(x)}` : `${m}:${p(x)}`;
}

/** แถวข้อมูลใต้พรีวิว: "VRAM 18.4 GB · steps 4 · seed 1901492399" */
export function metaLine(job, sys, ui = {}) {
  const parts = [];
  if (sys?.vramUsed != null) parts.push(`VRAM ${(+sys.vramUsed).toFixed(1)}${sys.vramTotal ? ` / ${Math.round(+sys.vramTotal)}` : ""} GB`);
  const steps = job?.steps || ui.steps;
  if (steps) parts.push(`steps ${steps}`);
  const seed = job?.seed ?? job?.request?.seed ?? (ui.seed != null && +ui.seed !== -1 ? ui.seed : null);
  if (seed != null && seed !== "") parts.push(`seed ${seed}`);
  return parts.join(" · ");
}

export function mountWs2({ store, RMB }) {
  const ws = $("#workstation");
  if (!ws || !$(".stage-card") || !$(".inmode-card")) return null;
  const html = document.documentElement;
  const L = (k) => t(store.get("session.lang") || "th", k);
  const el = (tag, cls, attrs = {}) => Object.assign(document.createElement(tag), { className: cls }, attrs);
  const cardOf = (sel) => $(sel)?.closest(".card");

  // ---------------------------------------------------------------- โครงใหม่ 2 คอลัมน์
  const left = el("section", "v3-w2-left", { id: "v3W2Left" });
  left.setAttribute("aria-label", "ตัวควบคุม");
  const right = el("section", "v3-w2-stage", { id: "v3W2Stage" });
  right.setAttribute("aria-label", "ผลลัพธ์");
  ws.prepend(left, right);
  ws.classList.add("w2");

  // ---- ซ้าย
  const inCard = $(".inmode-card");
  $$("#inModes button").forEach((b) => { b.dataset.short = MODE_SHORT[b.dataset.in] || b.querySelector("b")?.textContent || ""; });
  const modelCard = cardOf("#preset");
  const fmt = el("div", "v3-w2-fmt", { id: "v3Fmt" });
  fmt.innerHTML = `
    <label class="v3-w2-f"><span class="v3-w2-fl" data-k="w2.ar"></span><select id="v3Ar"></select></label>
    <label class="v3-w2-f" id="v3ResCell"><span class="v3-w2-fl" data-k="w2.res"></span></label>
    <label class="v3-w2-f" id="v3DurCell"><span class="v3-w2-fl" data-k="w2.dur"></span><select id="v3Dur"></select></label>
    <div class="v3-w2-hint tiny muted" id="v3DurInfo"></div>`;
  const tier = $("#sizeTier");
  if (tier) { tier.closest("label")?.classList.add("v3-w2-gone"); $("#v3ResCell", fmt).append(tier); }
  const adv = el("details", "v3-w2-adv", { id: "v3Adv" });
  adv.innerHTML = `<summary><b data-k="w2.adv"></b><small class="muted" data-k="w2.advSub"></small><span class="v3-caret" aria-hidden="true">▾</span></summary><div class="v3-w2-advbody"></div>`;
  const advBody = $(".v3-w2-advbody", adv);
  [cardOf("#aspect"), $("#durCard"), cardOf("#audioMode"), cardOf("#addLora"), cardOf("#favName")].forEach((c) => c && advBody.append(c));
  const gen = el("div", "v3-w2-gen", { id: "v3GenBox" });
  const genBtn = el("button", "v3-w2-genbtn", { id: "v3Gen", type: "button" });
  if ($("#guard")) gen.append($("#guard"));
  gen.append(genBtn);
  left.append(...[inCard, modelCard, $("#refCard"), $("#refmodBox"), $(".prompt-card"), fmt, adv, gen].filter(Boolean));

  // ---- ขวา
  const stageCard = $(".stage-card");
  const stageBox = $("#stage");
  if ($("#resBadge")) { $("#resBadge").classList.add("v3-w2-res"); stageBox.append($("#resBadge")); }
  if ($("#fullBtn")) { $("#fullBtn").classList.add("v3-w2-full"); $("#fullBtn").setAttribute("aria-label", "เต็มจอ"); $("#fullBtn").title = "เต็มจอ"; $("#fullBtn").textContent = "⤢"; stageBox.append($("#fullBtn")); }
  const meta = el("div", "v3-w2-meta", { id: "v3Meta" });
  meta.innerHTML = `<ol class="v3-w2-pipe" id="v3Pipe" aria-label="ขั้นตอนเรนเดอร์">${STAGES.map((k, i) =>
    `<li data-k="${k}" data-st="idle"><i aria-hidden="true">${i + 1}</i><span>${STAGE_LABEL[k]}</span></li>`).join("")}</ol>
    <span class="v3-w2-metatxt mono" id="v3MetaTxt"></span>`;
  const timing = el("div", "v3-w2-timing", { id: "v3Timing" });
  timing.innerHTML = [["total", "w2.total"], ["enc", "w2.enc"], ["samp", "w2.samp"], ["dec", "w2.dec"]]
    .map(([k, l]) => `<div data-k="${k}"><small data-k="${l}"></small><b class="mono">–</b></div>`).join("");
  const qa = el("div", "v3-w2-qa", { id: "v3Qa" });
  const short = { lastFrameBtn: "⟲ ใช้เฟรมสุดท้ายต่อ", upOnlyBtn: "⇧ Upscale", openDrive: "☁ Drive" };
  ["downloadBtn", "openDrive", "cmpStageBtn", "lastFrameBtn", "upOnlyBtn", "toStoryBtn", "openFolder"].forEach((id) => {
    const b = document.getElementById(id);
    if (!b) return;
    if (short[id]) b.textContent = short[id];
    if (id === "openDrive") b.title = "ไฟล์ทุกงานบันทึกลง Google Drive อัตโนมัติ · คลิกเพื่อเปิดโฟลเดอร์บน Drive";
    qa.append(b);
  });
  if ($("#lastFrameNote")) qa.append($("#lastFrameNote"));
  const outs = el("div", "v3-w2-outs", { id: "v3Outs" });
  outs.innerHTML = `<div class="v3-w2-outs-h"><b class="tiny" data-k="w2.outs"></b><span class="sp"></span></div>`;
  if ($("#toGallery")) $(".v3-w2-outs-h", outs).append($("#toGallery"));
  right.append(...[stageCard, $(".renderbar"), meta, timing, qa, outs, $(".log-card")].filter(Boolean));
  // คอลัมน์เดิม 3 อันว่างแล้ว: ซ่อนไว้ (ยังอยู่ใน DOM)
  $$(".col", ws).forEach((c) => c.classList.add("v3-w2-old"));

  // ---------------------------------------------------------------- ปุ่มเรนเดอร์ (ซ้ายล่าง) = ตัวแทนของ #renderBtn เดิม
  const rb = $("#renderBtn");
  function syncGen() {
    if (!rb) return;
    genBtn.textContent = rb.textContent.trim() || "🚀 เรนเดอร์";
    genBtn.disabled = rb.disabled;
    genBtn.classList.toggle("busy", rb.classList.contains("busy"));
    genBtn.title = (rb.title || "") + " (Ctrl + Enter)";
  }
  genBtn.onclick = () => rb?.click();
  if (rb) new MutationObserver(syncGen).observe(rb, { childList: true, characterData: true, subtree: true, attributes: true });
  syncGen();

  // ---------------------------------------------------------------- สัดส่วน / ความยาว: select ตัวแทนปุ่มเดิม (#aspect / #durStd / #durLong)
  const arSel = $("#v3Ar"), durSel = $("#v3Dur");
  function syncAr() {
    const bs = $$("#aspect button");
    const sig = bs.map((b) => b.dataset.ar).join();
    if (arSel.dataset.sig !== sig) {
      arSel.innerHTML = bs.map((b) => `<option value="${b.dataset.ar}">${b.dataset.ar}</option>`).join("");
      arSel.dataset.sig = sig;
    }
    const on = bs.find((b) => b.classList.contains("on"));
    if (on) arSel.value = on.dataset.ar;
  }
  function syncDur() {
    const bs = $$("#durStd button, #durLong button");
    const sig = bs.map((b) => b.dataset.s + (b.classList.contains("warn") ? "!" : "")).join();
    if (durSel.dataset.sig !== sig) {
      durSel.innerHTML = bs.map((b) => `<option value="${b.dataset.s}">${b.dataset.s} วิ${b.classList.contains("warn") ? " ⚠" : ""}${+b.dataset.s > 15 ? " · ลองเทค" : ""}</option>`).join("");
      durSel.dataset.sig = sig;
    }
    const on = bs.find((b) => b.classList.contains("on"));
    if (on) durSel.value = on.dataset.s;
    const dc = $("#durCard");
    $("#v3DurCell").hidden = !dc || dc.hidden || getComputedStyle(dc).display === "none";
    $("#v3DurInfo").textContent = $("#v3DurCell").hidden ? "" : $("#durInfo")?.textContent || "";
  }
  arSel.onchange = () => $(`#aspect button[data-ar="${CSS.escape(arSel.value)}"]`)?.click();
  durSel.onchange = () => $(`#durStd button[data-s="${CSS.escape(durSel.value)}"], #durLong button[data-s="${CSS.escape(durSel.value)}"]`)?.click();
  const moFmt = new MutationObserver(() => { syncAr(); syncDur(); });
  ["#aspect", "#durStd", "#durLong", "#durInfo", "#durCard"].forEach((s) => $(s) && moFmt.observe($(s), { childList: true, subtree: true, attributes: true, characterData: true }));
  syncAr(); syncDur();

  // ---------------------------------------------------------------- สถานะ · ขั้น · เวลา · ข้อมูล
  let job = RMB.job || null;
  const now = () => RMB.status?.time ?? Date.now() / 1000;
  function paint() {
    const st = stageStates(job);
    $$("#v3Pipe li").forEach((li, i) => {
      li.dataset.st = job ? st[i].st : "idle";
      li.setAttribute("aria-current", st[i].st === "active" ? "step" : "false");
    });
    const tm = timingOf(job, now());
    $$("#v3Timing > div").forEach((d) => { d.querySelector("b").textContent = tm ? fmtDur(tm[d.dataset.k]) : "–"; });
    $("#v3MetaTxt").textContent = metaLine(job, store.get("system"), { steps: $("#steps")?.value, seed: $("#seed")?.value });
  }
  const prevOnJob = RMB.onJob;
  // ใช้ RMB.job (งานของหน้า Studio) เสมอ: RMB.onJob ถูกเรียกกับงานอื่นด้วย (แถบ Pipeline / งานที่รันค้าง)
  RMB.onJob = (j) => {
    try { prevOnJob?.(j); } finally { job = RMB.job || j; if (html.classList.contains("v3-ws2")) paint(); }
  };
  store.subscribe("system", () => { if (html.classList.contains("v3-ws2")) paint(); });

  // ---------------------------------------------------------------- ข้อความ TH / EN
  function texts() {
    $$("[data-k]", left).concat($$("[data-k]", right)).forEach((n) => { if (n.dataset.k.startsWith("w2.")) n.textContent = L(n.dataset.k); });
    $$("#v3Timing > div").forEach((d) => { d.title = L("w2.tip." + d.dataset.k); });
  }

  // ---------------------------------------------------------------- เปิด / ปิดตามหน้า (ย้ายแถบผลงานของหมวดเข้าคอลัมน์ขวา)
  function onRoute() {
    const path = store.get("session.route")?.path;
    const on = W2_PATHS.includes(path);
    html.classList.toggle("v3-ws2", on);
    const bar = $("#v3Ws");
    if (bar) {
      if (on && bar.parentElement !== outs) outs.append(bar);
      else if (!on && bar.parentElement !== document.body) document.body.append(bar);
    }
    if (on) { syncAr(); syncDur(); syncGen(); paint(); }
  }
  store.subscribe("session.route", onRoute);
  store.subscribe("session.lang", texts);
  texts();
  onRoute();
  let lastSig = "";
  setInterval(() => {         // กันพลาด: งานเปลี่ยนสถานะโดยไม่ผ่าน RMB.onJob · งานกำลังรัน = นับเวลาสด
    job = RMB.job || job;
    const sig = job ? `${job.id}|${job.status}|${job.stage}|${(job.stage_done || []).length}` : "";
    if (!html.classList.contains("v3-ws2") || document.hidden) return;
    if (sig !== lastSig || job?.status === "running" || job?.status === "queued") { lastSig = sig; paint(); }
  }, 1000);
  return { left, right, paint, onRoute, get job() { return job; } };
}
