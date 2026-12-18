// RMB Studio v3 · P6.5 Clone Mode (Auto-Slice V2V) · #/create/clone (เฉพาะโหมด v3)
// วิดีโอต้นแบบ + ภาพหน้า (@tag = <Picture 1>) → ตัดชิ้นละ ≤ 6 วิ (เก็บชิ้นท้าย) → การ์ดชิ้นเรียงตามเวลา
// Global Style & Override (พับไว้ตั้งต้น): พรอมต์รวม + Prop <Picture 2> + ฉาก <Picture 3>
// การ์ดชิ้น: แก้พรอมต์ / ภาพเฉพาะชิ้น · ⛓ Chain Last Frame · Take A/B · Re-roll เฉพาะชิ้น · ☐ เลือกไป Upscale
// ล่าง: เรนเดอร์ชิ้นที่ยังไม่มี → (ตรวจ) → Upscale ที่เลือก → Export Joined MP4 / Download Chunks (ZIP)
// 🎤 v3 P6.6 MV / Concert (#/production/mv): หน้าเดียวกัน kind="mv" · เพลง + ตัวละคร @tag (≤ 3) + ธีม → ชิ้นเสียง ≤ 6 วิ
// การ์ดมีปุ่ม 🎤 vocal / 🎬 broll · Chain ปิดตั้งต้น · Smart Upscale (vocal → SeedVR2 · broll → FlashVSR) · Export = เสียง master
// API: GET /api/clone/plans · GET|POST /api/clone/plan · POST /api/clone/update|render|upscale|join|zip
import { t } from "../i18n.js";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const refUrl = (rel) => "api/refmods/" + String(rel).split("/").map(encodeURIComponent).join("/");
const outUrl = (rel) => "api/outputs/" + String(rel).split("/").map(encodeURIComponent).join("/");
const PENDING = ["waiting", "queued", "running"];

// ---------------- ฟังก์ชันล้วน (ทดสอบด้วย node) ----------------
export const clock = (s) => { s = Math.max(0, Number(s) || 0); const m = Math.floor(s / 60); return `${m}:${(s - m * 60).toFixed(0).padStart(2, "0")}`; };
export const spanLabel = (ch) => `${clock(ch.start)}–${clock(ch.end)} · ${(Number(ch.end) - Number(ch.start)).toFixed(1)}s`;
export const letter = (k) => (k >= 0 && k < 26 ? String.fromCharCode(65 + k) : String(k + 1));

// สถานะชิ้น: empty | waiting | busy | review (มี Take) | approved | error
export function chunkState(ch) {
  const takes = ch?.takes || [];
  const last = takes[takes.length - 1];
  if (last && last.status === "waiting") return "waiting";
  if (last && PENDING.includes(last.status)) return "busy";
  if (takes.some((x) => x.file)) return ch.approved ? "approved" : "review";
  if (last && last.status === "error") return "error";
  return "empty";
}

export function planCounts(plan) {
  const out = { total: 0, done: 0, busy: 0, waiting: 0, up: 0, approved: 0 };
  for (const ch of plan?.chunks || []) {
    out.total++;
    const st = chunkState(ch);
    if (st === "busy") out.busy++;
    if (st === "waiting") out.waiting++;
    if (st === "review" || st === "approved") out.done++;
    if (st === "approved") out.approved++;
    const k = ch.take ?? null;
    if (k !== null && ch.takes?.[k]?.upscaled) out.up++;
  }
  return out;
}

// ค่า override ภาพของชิ้น → ค่าใน <select>: "" = ตาม Global · "-" = ไม่ใช้ในชิ้นนี้ · ชื่อไฟล์ = ภาพเฉพาะชิ้น
export function refChoice(override, role) {
  if (!override || !(role in override) || override[role] === null) return "";
  return override[role] === "" ? "-" : override[role];
}
export function refOverride(prop, bg) {
  const o = {};
  if (prop) o.prop = prop === "-" ? "" : prop;
  if (bg) o.background = bg === "-" ? "" : bg;
  return Object.keys(o).length ? o : null;
}

export const kindOf = (path) => (path === "production/mv" ? "mv" : "clone");

export function mountClone({ store, RMB }) {
  const L = (k) => t(store.get("session.lang") || "th", k);
  const view = $("#storyView"), main = $("#storyMain");
  if (!view || !main) return null;
  const html = document.documentElement;
  const root = document.createElement("section");
  root.id = "v3Clone";
  root.className = "v3-clone";
  root.dataset.st = "chars";
  root.innerHTML = `
    <div class="v3-cl-tb">
      <b class="v3-cl-title" data-l="cl.title"></b>
      <select id="v3ClPlan"></select>
      <span class="mono v3-cl-n" id="v3ClN"></span><span class="sp"></span>
      <button class="sm" id="v3ClNewBtn"></button>
    </div>
    <div class="v3-cl-new" id="v3ClNew">
      <label data-k="clone"><small data-l="cl.src"></small><select id="v3ClSrc"></select></label>
      <label data-k="clone"><small data-l="cl.face"></small><select id="v3ClFace"></select></label>
      <label data-k="mv"><small data-l="mv.song"></small><select id="v3MvSong"></select></label>
      <label data-k="mv"><small data-l="mv.chars"></small><span class="v3-mv-chars"><select id="v3MvC1"></select><select id="v3MvC2"></select><select id="v3MvC3"></select></span></label>
      <label data-k="mv" class="v3-cl-gp"><small data-l="mv.theme"></small><textarea id="v3MvTheme" rows="2" maxlength="1000"></textarea></label>
      <label data-k="mv"><small data-l="mv.aspect"></small><select id="v3MvAspect"><option value="16:9">16:9 · 864×480</option><option value="9:16">9:16 · 480×864</option></select></label>
      <label data-k="clone"><small data-l="cl.engine"></small><select id="v3ClEngine"><option value="h3"></option><option value="vace"></option></select></label>
      <label data-k="clone"><small data-l="cl.audio"></small><select id="v3ClAudio"><option value="source"></option><option value="ai"></option></select></label>
      <label class="v3-cl-sw" data-k="clone"><input type="checkbox" id="v3ClChainDef" checked> ⛓ <span data-l="cl.chain"></span></label>
      <button class="primary-sm" id="v3ClSlice"></button>
      <small class="v3-cl-hint" id="v3ClHint"></small>
    </div>
    <details class="v3-cl-global" id="v3ClGlobal">
      <summary><b data-l="cl.g.h"></b> <small id="v3ClGSum"></small></summary>
      <div class="v3-cl-gbody">
        <label class="v3-cl-gp"><small data-l="cl.g.prompt"></small><textarea id="v3ClGPrompt" rows="2" maxlength="1000"></textarea></label>
        <label><small data-l="cl.g.prop"></small><select id="v3ClGProp"></select></label>
        <label><small data-l="cl.g.bg"></small><select id="v3ClGBg"></select></label>
        <button class="sm" id="v3ClGSave"></button>
      </div>
    </details>
    <div class="v3-cl-grid" id="v3ClGrid"></div>
    <div class="v3-cl-bar">
      <button class="primary-sm" id="v3ClRender"></button>
      <button class="sm" id="v3ClAll"></button>
      <span class="v3-cl-sep"></span>
      <label class="v3-cl-sw"><input type="checkbox" id="v3ClPickAll"> <span data-l="cl.pickall"></span></label>
      <select id="v3ClUp"></select>
      <button class="sm" id="v3ClUpGo"></button>
      <span class="sp"></span>
      <button class="sm" id="v3ClZip"></button>
      <button class="primary-sm" id="v3ClJoin"></button>
      <span class="v3-cl-out" id="v3ClOut"></span>
    </div>`;
  main.appendChild(root);

  let plans = [], plan = null, media = { images: [], videos: [], audios: [] }, timer = null, pick = new Set(), out = null;
  let kind = "clone";
  const planKey = () => (kind === "mv" ? "rmbMvPlan" : "rmbClonePlan");
  const mentionOf = (f) => (RMB.mention?.mentionOf ? RMB.mention.mentionOf(f) : String(f).split("/").pop().replace(/\.[^.]+$/, ""));
  const imgOpts = (sel, first) => first + media.images.map((f) => `<option value="${esc(f)}"${f === sel ? " selected" : ""}>@${esc(mentionOf(f))}</option>`).join("");
  const busy = async (btn, fn) => { btn.disabled = true; try { await fn(); } catch (e) { RMB.toast?.(e.message, 6000); } finally { btn.disabled = false; paintBar(); } };

  function labels() {
    $$("[data-l]", root).forEach((el) => { el.textContent = L(el.dataset.l); });
    const mv = kind === "mv";
    $(".v3-cl-title", root).textContent = L(mv ? "mv.title" : "cl.title");
    $("#v3ClHint").textContent = L(mv ? "mv.hint" : "cl.slice.hint");
    $(".v3-cl-gp small", $("#v3ClGlobal")).textContent = L(mv ? "mv.theme" : "cl.g.prompt");
    $("#v3MvTheme").placeholder = L("mv.theme.ph");
    $$(".v3-cl-new [data-k]", root).forEach((el) => { el.hidden = el.dataset.k !== kind; });
    $("#v3ClNewBtn").textContent = L("cl.new");
    $("#v3ClSlice").textContent = L(kind === "mv" ? "mv.slice" : "cl.slice");
    $("#v3ClEngine option[value=h3]").textContent = L("cl.eng.h3");
    $("#v3ClEngine option[value=vace]").textContent = L("cl.eng.vace");
    $("#v3ClAudio option[value=source]").textContent = L("cl.au.source");
    $("#v3ClAudio option[value=ai]").textContent = L("cl.au.ai");
    $("#v3ClGPrompt").placeholder = L(kind === "mv" ? "mv.theme.ph" : "cl.g.ph");
    $("#v3ClGSave").textContent = L("cl.save");
    $("#v3ClRender").textContent = L("cl.render");
    $("#v3ClAll").textContent = L("cl.renderall");
    $("#v3ClUpGo").textContent = L("cl.up");
    $("#v3ClZip").textContent = L("cl.zip");
    $("#v3ClJoin").textContent = L("cl.join");
    $("#v3ClJoin").title = L("cl.join.tip");
    $("#v3ClUpGo").title = L("cl.up.tip");
  }

  // ---------------- โหลด
  async function loadMedia() {
    const d = await RMB.api("api/assets");
    const items = d.items || [];
    media = { images: items.filter((x) => x.type === "image").map((x) => x.file), videos: items.filter((x) => x.type === "video").map((x) => x.file),
      audios: items.filter((x) => x.type === "audio").map((x) => x.file) };
    $("#v3MvSong").innerHTML = `<option value="">—</option>` + media.audios.map((f) => `<option value="${esc(f)}">${esc(f)}</option>`).join("");
    for (const id of ["#v3MvC1", "#v3MvC2", "#v3MvC3"]) { const v = $(id).value; $(id).innerHTML = imgOpts(v, `<option value="">—</option>`); }
    $("#v3ClSrc").innerHTML = `<option value="">—</option>` + media.videos.map((f) => `<option value="${esc(f)}">${esc(f)}</option>`).join("");
    const face = $("#v3ClFace").value;
    $("#v3ClFace").innerHTML = imgOpts(face, `<option value="">—</option>`);
  }
  async function loadPlans(want) {
    const d = await RMB.api("api/clone/plans");
    plans = (d.plans || []).filter((p) => (p.kind || "clone") === kind);
    const id = want || (plan && (plan.kind || "clone") === kind ? plan.id : "") || localStorage[planKey()] || plans[0]?.id || "";
    $("#v3ClPlan").innerHTML = (plans.length ? "" : `<option value="">${esc(L("cl.noplan"))}</option>`)
      + plans.map((p) => `<option value="${esc(p.id)}">${esc(p.name)} · ${p.chunks} ${esc(L("cl.chunks"))} · ${p.done}/${p.chunks}</option>`).join("");
    if (id && plans.some((p) => p.id === id)) { $("#v3ClPlan").value = id; await loadPlan(id); }
    else { plan = null; paint(); }
  }
  async function loadPlan(id) {
    if (!id) { plan = null; return paint(); }
    plan = await RMB.api("api/clone/plan?id=" + encodeURIComponent(id));
    localStorage[planKey()] = id;
    paint();
  }
  function poll() {
    clearTimeout(timer);
    const c = planCounts(plan);
    const upBusy = (plan?.chunks || []).some((ch) => (ch.takes || []).some((x) => x.up_job && !["done", "error"].includes(x.up_status)));
    if (!html.classList.contains("v3-clone-on") || !plan || !(c.busy || c.waiting || upBusy)) return;
    timer = setTimeout(() => loadPlan(plan.id).catch(() => {}).finally(poll), 3000);
  }

  // ---------------- วาด
  function card(ch, i) {
    const st = chunkState(ch);
    const k = ch.take ?? null, tk = k !== null ? ch.takes[k] : null;
    const mv = plan?.kind === "mv";
    const src = tk?.file ? outUrl(tk.upscaled || tk.file) : refUrl(ch.file);
    const media_ = tk?.file || !mv ? `<video muted preload="metadata" playsinline src="${esc(src)}#t=0.3"></video>`
      : `<div class="v3-mv-aud" data-shot="${esc(ch.shot)}"><span>${ch.shot === "vocal" ? "🎤" : "🎬"}</span><audio controls preload="none" src="${esc(src)}"></audio></div>`;
    const shotBtn = mv ? `<button class="v3-mv-shot" data-act="shot" data-shot="${esc(ch.shot)}" title="${esc(L("mv.shot.tip"))}${ch.shot_auto ? ` · auto: ${esc(ch.shot_auto)}` : ""}">${ch.shot === "vocal" ? "🎤 vocal" : "🎬 broll"}</button>` : "";
    const ov = ch.refs_override;
    const takes = (ch.takes || []).map((x, j) => x.file
      ? `<button class="v3-cl-tk${j === k ? " on" : ""}" data-take="${j}" title="seed ${esc(x.seed ?? "")}">${letter(j)}${x.upscaled ? "↑" : ""}</button>` : "").join("");
    const chainBtn = i > 0
      ? `<button class="v3-cl-chain${ch.chain_on ? " on" : ""}" data-act="chain" title="${esc(L(ch.chain_on ? "cl.chain.on" : "cl.chain.off"))}">⛓</button>` : "";
    return `<article class="v3-cl-card" data-i="${i}" data-state="${st}">
      <div class="v3-cl-th">${media_}
        <i class="v3-cl-no mono">${String(i + 1).padStart(2, "0")}</i>${chainBtn}
        <i class="v3-cl-st" data-state="${st}">${esc(L("cl.st." + st))}</i>
        <label class="v3-cl-pick" title="${esc(L("cl.pick"))}"><input type="checkbox" data-act="pick"${pick.has(i) ? " checked" : ""}${tk ? "" : " disabled"}></label></div>
      <div class="v3-cl-cb">
        <div class="v3-cl-row">${shotBtn}<small class="mono">${esc(spanLabel(ch))}${tk ? ` · 480p · ${letter(k)}` : ""}</small><span class="sp"></span>${takes}</div>
        <textarea rows="2" data-f="prompt_override" placeholder="${esc(L("cl.ov.ph"))}">${esc(ch.prompt_override || "")}</textarea>
        <details class="v3-cl-ref"${ov ? " open" : ""}><summary>${esc(L("cl.ov.refs"))}</summary>
          <select data-f="prop">${imgOpts(refChoice(ov, "prop"), `<option value="">${esc(L("cl.ov.g"))} · Prop</option><option value="-"${refChoice(ov, "prop") === "-" ? " selected" : ""}>${esc(L("cl.ov.none"))}</option>`)}</select>
          <select data-f="background">${imgOpts(refChoice(ov, "background"), `<option value="">${esc(L("cl.ov.g"))} · BG</option><option value="-"${refChoice(ov, "background") === "-" ? " selected" : ""}>${esc(L("cl.ov.none"))}</option>`)}</select>
        </details>
        <div class="v3-cl-row">
          <button class="primary-sm" data-act="reroll"${PENDING.includes((ch.takes || []).slice(-1)[0]?.status) ? " disabled" : ""}>${esc(L(tk ? "cl.reroll" : "cl.render1"))}</button>
          <button class="sm${ch.approved ? " on" : ""}" data-act="approve"${tk ? "" : " disabled"}>${ch.approved ? "✓" : "☐"} ${esc(L("cl.approve"))}</button>
          <span class="sp"></span><button class="sm v3-cl-info" data-act="info" title="${esc(ch.effective_prompt || "")}">ⓘ</button>
        </div>
      </div></article>`;
  }
  function paintBar() {
    const c = planCounts(plan);
    const has = !!plan;
    $("#v3ClN").textContent = has ? `${c.done}/${c.total} · ⏳${c.busy + c.waiting} · ↑${c.up}` : "";
    $("#v3ClRender").disabled = !has || c.done + c.busy + c.waiting >= c.total;
    $("#v3ClAll").disabled = !has;
    $("#v3ClUpGo").disabled = !has || !pick.size || !$("#v3ClUp").value;
    $("#v3ClUpGo").textContent = `${L("cl.up")}${pick.size ? ` (${pick.size})` : ""}`;
    $("#v3ClZip").disabled = !has || !c.done;
    $("#v3ClJoin").disabled = !has || c.done < c.total;
    $("#v3ClPickAll").checked = has && pick.size > 0 && pick.size === c.done;
    $("#v3ClOut").innerHTML = out ? `<a href="${esc(outUrl(out.file))}" target="_blank" rel="noopener">${esc(out.label)}</a>` : "";
  }
  function paint() {
    if (!html.classList.contains("v3-clone-on")) return;
    const has = !!plan;
    $("#v3ClNew").hidden = has && !$("#v3ClNew").dataset.open;
    $("#v3ClGlobal").hidden = !has;
    const g = plan?.global || {};
    if (has && document.activeElement !== $("#v3ClGPrompt")) $("#v3ClGPrompt").value = g.prompt || "";
    $("#v3ClGProp").innerHTML = imgOpts(g.refs?.prop || "", `<option value="">${esc(L("cl.ov.none"))}</option>`);
    $("#v3ClGBg").innerHTML = imgOpts(g.refs?.background || "", `<option value="">${esc(L("cl.ov.none"))}</option>`);
    const n = (g.prompt ? 1 : 0) + Object.keys(g.refs || {}).length;
    $("#v3ClGSum").textContent = n ? `· ${n} ${L("cl.g.active")}` : `· ${L("cl.g.off")}`;
    const ups = (RMB.state?.upscalers || []).filter((u) => u.key !== "off");
    const old = $("#v3ClUp").value || localStorage.rmbClUp || "smart";
    $("#v3ClUp").innerHTML = ups.map((u) => `<option value="${esc(u.key)}">${esc(u.label)}</option>`).join("") || `<option value="">—</option>`;
    $("#v3ClUp").value = ups.some((u) => u.key === old) ? old : ups[0]?.key || "";
    const grid = $("#v3ClGrid");
    if (document.activeElement && grid.contains(document.activeElement) && document.activeElement.tagName === "TEXTAREA") { paintBar(); return; }
    grid.innerHTML = has ? plan.chunks.map(card).join("") : `<div class="v3-empty">${esc(L(kind === "mv" ? "mv.empty" : "cl.empty"))}</div>`;
    for (const i of [...pick]) if (!plan?.chunks?.[i] || plan.chunks[i].take === null) pick.delete(i);
    paintBar();
    poll();
  }

  // ---------------- การกระทำ
  async function update(body) { plan = await RMB.api("api/clone/update", { id: plan.id, ...body }); paint(); }
  async function render(chunks) {
    const d = await RMB.api("api/clone/render", { id: plan.id, chunks });
    plan = d.plan; paint();
    const w = d.jobs.filter((j) => j.waiting).length;
    RMB.toast?.(`🧬 ${L("cl.sent")} ${d.jobs.length}${w ? ` · ⛓ ${w} ${L("cl.wait")}` : ""}`);
  }
  async function saveChunk(i, cardEl) {
    const ta = $("textarea[data-f=prompt_override]", cardEl);
    const o = refOverride($("select[data-f=prop]", cardEl).value, $("select[data-f=background]", cardEl).value);
    const ch = plan.chunks[i];
    if (ta.value.trim() === (ch.prompt_override || "") && JSON.stringify(o) === JSON.stringify(ch.refs_override || null)) return;
    ta.blur();
    await update({ chunks: [{ i, prompt_override: ta.value, refs_override: o }] });
  }
  $("#v3ClGrid").addEventListener("click", (e) => {
    const cardEl = e.target.closest(".v3-cl-card"); if (!cardEl || !plan) return;
    const i = Number(cardEl.dataset.i), ch = plan.chunks[i];
    const tk = e.target.closest("[data-take]");
    if (tk) return busy(tk, () => update({ chunks: [{ i, selected: Number(tk.dataset.take) }] }));
    const b = e.target.closest("[data-act]"); if (!b) return;
    const act = b.dataset.act;
    if (act === "pick") { b.checked ? pick.add(i) : pick.delete(i); return paintBar(); }
    if (act === "chain") return busy(b, () => update({ chunks: [{ i, chain: !ch.chain_on }] }));
    if (act === "shot") return busy(b, () => update({ chunks: [{ i, shot: ch.shot === "vocal" ? "broll" : "vocal" }] }));
    if (act === "approve") return busy(b, () => update({ chunks: [{ i, approved: !ch.approved }] }));
    if (act === "info") return RMB.toast?.(ch.effective_prompt || "", 9000);
    if (act === "reroll") return busy(b, async () => { await saveChunk(i, cardEl); await render([i]); });
  });
  $("#v3ClGrid").addEventListener("change", (e) => {
    const cardEl = e.target.closest(".v3-cl-card");
    if (cardEl && e.target.matches("select[data-f], textarea[data-f]")) saveChunk(Number(cardEl.dataset.i), cardEl).catch((x) => RMB.toast?.(x.message, 6000));
  });
  $("#v3ClGrid").addEventListener("keydown", (e) => e.stopPropagation());
  $("#v3ClGPrompt").addEventListener("keydown", (e) => e.stopPropagation());
  $("#v3ClPlan").onchange = (e) => { pick.clear(); out = null; loadPlan(e.target.value).catch((x) => RMB.toast?.(x.message, 6000)); };
  $("#v3ClNewBtn").onclick = () => { const n = $("#v3ClNew"); n.dataset.open = n.dataset.open ? "" : "1"; n.hidden = !n.dataset.open && !!plan; if (!n.hidden) loadMedia().catch(() => {}); };
  $("#v3ClSlice").onclick = (e) => busy(e.currentTarget, async () => {
    if (kind === "mv") {
      const mb = { kind: "mv", song: $("#v3MvSong").value, chars: ["#v3MvC1", "#v3MvC2", "#v3MvC3"].map((x) => $(x).value).filter(Boolean),
        theme: $("#v3MvTheme").value, aspect: $("#v3MvAspect").value };
      if (!mb.song) throw new Error(L("mv.need.song"));
      if (!mb.chars.length) throw new Error(L("mv.need.char"));
      RMB.toast?.(`✂️ ${L("mv.slicing")}`, 8000);
      const p = await RMB.api("api/clone/plan", mb);
      $("#v3ClNew").dataset.open = "";
      pick.clear(); out = null;
      await loadPlans(p.id);
      const v = p.chunks.filter((c) => c.shot === "vocal").length;
      RMB.toast?.(`✂️ ${p.chunks.length} ${L("cl.chunks")} · 🎤 ${v} vocal · 🎬 ${p.chunks.length - v} broll`, 6000);
      return;
    }
    const body = { source: $("#v3ClSrc").value, face: $("#v3ClFace").value, engine: $("#v3ClEngine").value,
      audio: $("#v3ClAudio").value, chain: $("#v3ClChainDef").checked };
    if (!body.source) throw new Error(L("cl.need.src"));
    RMB.toast?.(`✂️ ${L("cl.slicing")}`, 8000);
    const p = await RMB.api("api/clone/plan", body);
    if (!body.chain) await RMB.api("api/clone/update", { id: p.id, chain_default: false });
    $("#v3ClNew").dataset.open = "";
    pick.clear(); out = null;
    await loadPlans(p.id);
    RMB.toast?.(`✂️ ${p.chunks.length} ${L("cl.chunks")} · ${p.size.join("×")}`);
  });
  $("#v3ClGSave").onclick = (e) => busy(e.currentTarget, () => update({ global: { prompt: $("#v3ClGPrompt").value,
    refs: { prop: $("#v3ClGProp").value, background: $("#v3ClGBg").value } } }));
  $("#v3ClRender").onclick = (e) => busy(e.currentTarget, () => render("missing"));
  $("#v3ClAll").onclick = (e) => busy(e.currentTarget, () => render("all"));
  $("#v3ClPickAll").onchange = (e) => {
    pick.clear();
    if (e.target.checked) (plan?.chunks || []).forEach((ch, i) => { if (ch.take !== null) pick.add(i); });
    paint();
  };
  $("#v3ClUp").onchange = (e) => { localStorage.rmbClUp = e.target.value; paintBar(); };
  $("#v3ClUpGo").onclick = (e) => busy(e.currentTarget, async () => {
    const d = await RMB.api("api/clone/upscale", { id: plan.id, chunks: [...pick], upscale: $("#v3ClUp").value });
    plan = d.plan; pick.clear(); paint();
    RMB.toast?.(`✨ Upscale ${d.jobs.length} ${L("cl.chunks")}`);
  });
  $("#v3ClZip").onclick = (e) => busy(e.currentTarget, async () => {
    const d = await RMB.api("api/clone/zip", { id: plan.id });
    out = { file: d.file, label: `📦 ${d.file.split("/").pop()}` }; paintBar();
    RMB.toast?.(`📦 ${d.chunks} ${L("cl.chunks")}${d.missing ? ` · ${L("cl.missing")} ${d.missing}` : ""}`);
  });
  $("#v3ClJoin").onclick = (e) => busy(e.currentTarget, async () => {
    const d = await RMB.api("api/clone/join", { id: plan.id });
    plan = d.plan; out = { file: d.file, label: `🎬 ${d.file.split("/").pop()}` }; paint();
    RMB.toast?.(`🎬 ${d.file}${d.warning ? " · ⚠ " + d.warning : ""}`, 6000);
  });

  // เปิด / ปิดตามเส้นทาง #/create/clone (Clone) · #/production/mv (MV / Concert)
  function onRoute() {
    const path = store.get("session.route")?.path;
    const on = html.classList.contains("ui-v3") && (path === "create/clone" || path === "production/mv");
    html.classList.toggle("v3-clone-on", on);
    if (!on) { clearTimeout(timer); return; }
    const k = kindOf(path);
    if (k !== kind) { kind = k; plan = null; pick.clear(); out = null; $("#v3ClNew").dataset.open = ""; }
    root.dataset.kind = kind;
    labels();
    Promise.all([loadMedia(), loadPlans()]).catch((e) => RMB.toast?.(e.message, 5000));
  }
  store.subscribe("session.route", onRoute);
  store.subscribe("session.lang", () => { labels(); paint(); });
  labels();
  onRoute();
  return { el: root, loadPlans, loadPlan, render, state: () => ({ kind, plan: plan?.id || null, chunks: plan?.chunks?.length || 0, pick: [...pick], out }) };
}
