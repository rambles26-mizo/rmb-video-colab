// RMB Studio v3 · P5 คลัง Asset (#/create/assets · เฉพาะโหมด v3)
// การ์ดไฟล์อ้างอิงใน refmods/ (ภาพ / วิดีโอ / เสียง) + @tag แบบเดียวกับเมนู @ · ตัวกรองชนิด / ประเภท / ขอบเขต / ค้นหา
// แทรกลง Prompt หลักหรือช็อต = ใส่ภาพในช่อง <Picture N> และแทรก @ชื่อ (RMB.mention.ensurePicture เดียวกับเมนู @)
// ข้อมูลเสริม (ไม่บังคับ) → refmods/<ไฟล์>.meta.json · ลบ = ย้ายไปถังขยะ _System/trash/refmods/ กู้คืนได้
// API: GET /api/assets · POST /api/assets/meta · POST /api/delete_refmod · GET /api/assets/trash · POST /api/assets/restore · POST /api/refs/upload
import { t } from "../i18n.js";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const refUrl = (rel) => "api/refmods/" + String(rel).split("/").map(encodeURIComponent).join("/");
const stem = (f) => String(f || "").split("/").pop().replace(/\.[^.]+$/, "");

export const KINDS = ["character", "location", "prop", "style", "other"];

// ---------------- ฟังก์ชันล้วน (ทดสอบด้วย node) ----------------
// ข้อความที่แทรกลง Prompt: ภาพ = @ชื่อ (ชื่อเดียวกับเมนู @) · เสียง = <Audio N> หลังใส่ช่องเสียง · วิดีโอ = แทรกไม่ได้
export function tagOf(item, mentionOf) {
  if (!item) return "";
  if (item.type === "image") return "@" + (mentionOf ? mentionOf(item.file) : stem(item.file).replace(/[^\wก-๙-]+/g, "_"));
  if (item.type === "audio") return item.title || stem(item.file);
  return stem(item.file);
}

// ตัวกรอง: type all|image|video|audio · kind all|<KINDS> · scope all|global|project (+ project id) · fav · q (ไฟล์ แท็ก โน้ต ตัวละคร @ชื่อ)
export function filterAssets(items, f = {}, mentionOf) {
  const q = String(f.q || "").trim().toLowerCase().replace(/^[@#]/, "");
  return (items || []).filter((it) => {
    const m = it.meta || {};
    if (f.type && f.type !== "all" && it.type !== f.type) return false;
    if (f.kind && f.kind !== "all" && m.kind !== f.kind) return false;
    if (f.scope === "global" && m.scope) return false;
    if (f.scope === "project" && (!f.project || m.scope !== f.project)) return false;
    if (f.fav && !m.fav) return false;
    if (!q) return true;
    const hay = [it.file, it.title, m.note, ...(m.tags || []), ...(it.chars || []), tagOf(it, mentionOf)].join(" ").toLowerCase();
    return hay.includes(q);
  }).sort((a, b) => (!!(b.meta || {}).fav - !!(a.meta || {}).fav) || (b.mtime || 0) - (a.mtime || 0));
}

export function countTypes(items) {
  const out = { all: 0, image: 0, video: 0, audio: 0 };
  for (const it of items || []) { out.all++; if (it.type in out) out[it.type]++; }
  return out;
}

// ต่อข้อความท้าย Prompt (ไม่ซ้ำถ้ามีอยู่แล้ว · คั่นด้วยช่องว่าง 1 ตัว)
export function appendToken(text, token) {
  const s = String(text || "");
  if (!token) return s;
  const re = new RegExp(`(^|\\s)${token.replace(/[.*+?^${}()|[\]\\<>]/g, "\\$&")}(?=$|[\\s,.!?])`);
  if (re.test(s)) return s;
  return (s.replace(/\s+$/, "") + (s.trim() ? " " : "") + token).trimStart();
}

export function sizeLabel(n) {
  const b = Number(n) || 0;
  return b >= 1 << 20 ? `${(b / (1 << 20)).toFixed(1)} MB` : b >= 1024 ? `${Math.round(b / 1024)} KB` : `${b} B`;
}

// ---------------- หน้า ----------------
export function mountAssets({ store, RMB }) {
  const L = (k) => t(store.get("session.lang") || "th", k);
  const view = $("#storyView"), main = $("#storyMain");
  if (!view || !main) return null;
  const html = document.documentElement;
  const mention = () => RMB.mention?.mentionOf;
  const root = document.createElement("section");
  root.id = "v3Assets";
  root.className = "v3-assets";
  root.dataset.st = "chars";
  root.innerHTML = `
    <div class="v3-as-main">
      <div class="v3-as-tb">
        <b class="v3-as-title" data-l="as.title"></b><span class="v3-as-n mono" id="v3AsN"></span>
        <input id="v3AsQ" type="search" autocomplete="off">
        <button class="sm" id="v3AsTrash"></button>
        <button class="sm" id="v3AsReload" title="">⟳</button>
        <button class="primary-sm" id="v3AsUp"></button><input type="file" id="v3AsFile" multiple hidden accept="image/*,video/*,audio/*">
      </div>
      <div class="v3-as-tb v3-as-fl">
        <div class="v3-seg v3-as-type" id="v3AsType">${["all", "image", "video", "audio"].map((x) => `<button data-v="${x}"></button>`).join("")}</div>
        <select id="v3AsKind"><option value="all"></option>${KINDS.map((k) => `<option value="${k}"></option>`).join("")}</select>
        <select id="v3AsScope"><option value="all"></option><option value="global"></option><option value="project"></option></select>
        <button class="sm v3-as-fav" id="v3AsFav" aria-pressed="false">★</button>
      </div>
      <div class="v3-as-grid" id="v3AsGrid"></div>
    </div>
    <aside class="v3-as-side" id="v3AsSide">
      <div class="v3-as-pv" id="v3AsPv"></div>
      <div class="v3-as-id"><b id="v3AsTag" class="mono"></b><small id="v3AsPath" class="mono"></small><small id="v3AsInfo"></small></div>
      <div class="v3-as-ins">
        <select id="v3AsTarget"></select>
        <button class="primary-sm" id="v3AsInsert"></button>
        <button class="sm" id="v3AsCopy" title=""></button>
      </div>
      <label class="v3-as-f"><small data-l="as.kind"></small><select id="v3AsMKind"><option value=""></option>${KINDS.map((k) => `<option value="${k}"></option>`).join("")}</select></label>
      <label class="v3-as-f"><small data-l="as.scope"></small><select id="v3AsMScope"></select></label>
      <label class="v3-as-f"><small data-l="as.tags"></small><input id="v3AsMTags" type="text" autocomplete="off"></label>
      <label class="v3-as-f"><small data-l="as.note"></small><textarea id="v3AsMNote" rows="2" maxlength="300"></textarea></label>
      <div class="v3-as-acts">
        <label class="v3-as-favsw"><input type="checkbox" id="v3AsMFav"> ★ <span data-l="as.fav"></span></label><span class="sp"></span>
        <button class="sm" id="v3AsSave"></button>
      </div>
      <button class="sm v3-as-del" id="v3AsDel"></button>
      <div class="v3-as-empty" id="v3AsNone"></div>
    </aside>
    <div class="v3-as-trashbox" id="v3AsTrashBox" hidden>
      <div class="v3-as-trh"><b data-l="as.trash.h"></b><span class="sp"></span><button class="sm" id="v3AsTrashClose">✕</button></div>
      <div id="v3AsTrashList"></div>
    </div>`;
  main.appendChild(root);

  const F = { q: "", type: "all", kind: "all", scope: "all", fav: false };
  let items = [], trashN = 0, sel = null, loading = null, loadedAt = 0;
  const project = () => {
    const want = store.get("session.projectId");
    const list = store.get("projects.list") || [];
    const p = list.find((x) => x.ref === want || x.id === want) || (want ? null : list[0] || null);
    return p ? p.ref : null;
  };
  const cur = () => items.find((x) => x.file === sel) || null;

  async function load(force) {
    if (loading) return loading;
    if (!force && Date.now() - loadedAt < 5000) return paint();
    loading = RMB.api("api/assets").then((d) => {
      items = d.items || []; trashN = d.trash || 0; loadedAt = Date.now();
      if (d.media && RMB.state) { RMB.state.media = d.media; RMB.state.refmods = d.media.images; RMB.renderRefmods?.(); RMB.renderSlots?.(); }
      if (sel && !cur()) sel = null;
      paint();
    }).catch((e) => RMB.toast?.(e.message, 5000)).finally(() => { loading = null; });
    return loading;
  }

  // ---------------- วาด ----------------
  function card(it) {
    const m = it.meta || {};
    const th = it.type === "image" ? `<img loading="lazy" src="${esc(refUrl(it.file))}" alt="">`
      : it.type === "video" ? `<video muted preload="metadata" src="${esc(refUrl(it.file))}#t=0.4"></video>`
      : `<span class="v3-as-aud">♪</span>`;
    const chips = [m.kind ? `<i class="v3-as-k" data-k="${esc(m.kind)}">${esc(L("as.k." + m.kind))}</i>` : "",
      m.scope ? `<i class="v3-as-sc">${esc(m.scope)}</i>` : "",
      ...(m.tags || []).slice(0, 3).map((x) => `<i class="v3-as-t">#${esc(x)}</i>`)].join("");
    return `<button class="v3-as-card${it.file === sel ? " sel" : ""}" data-file="${esc(it.file)}" data-type="${it.type}" title="${esc(it.file)}">
      <span class="v3-as-th">${th}${m.fav ? '<i class="v3-as-star">★</i>' : ""}<i class="v3-as-ty">${esc(L("as.t." + it.type))}</i></span>
      <span class="v3-as-cb"><b class="mono">${esc(tagOf(it, mention()))}</b>
        <small>${esc(it.folder ? it.folder + "/" : "")}${it.chars?.length ? " · 👤 " + esc(it.chars.join(", ")) : ""}</small>
        <span class="v3-as-chips">${chips}</span></span></button>`;
  }
  function paint() {
    if (!html.classList.contains("v3-assets-on")) return;
    $$("[data-l]", root).forEach((el) => { el.textContent = L(el.dataset.l); });
    const pj = project();
    const list = filterAssets(items, { ...F, project: pj }, mention());
    const c = countTypes(items);
    $("#v3AsN").textContent = `${list.length}/${items.length}`;
    $$("#v3AsType button").forEach((b) => { b.textContent = `${L("as.t." + b.dataset.v)} ${c[b.dataset.v]}`; b.classList.toggle("on", b.dataset.v === F.type); });
    $("#v3AsScope option[value=project]").textContent = pj ? `${L("as.sc.project")}: ${pj}` : L("as.sc.project");
    $("#v3AsScope option[value=project]").disabled = !pj;
    $("#v3AsFav").classList.toggle("on", F.fav); $("#v3AsFav").setAttribute("aria-pressed", String(F.fav));
    $("#v3AsTrash").textContent = `🗑 ${L("as.trash")}${trashN ? ` (${trashN})` : ""}`;
    const g = $("#v3AsGrid");
    g.innerHTML = list.length ? list.map(card).join("")
      : `<div class="v3-empty">${esc(items.length ? L("as.nomatch") : L("as.empty"))}</div>`;
    $$(".v3-as-card", g).forEach((b) => {
      b.onclick = () => { sel = b.dataset.file; paint(); };
      b.ondblclick = () => { sel = b.dataset.file; insert(); };
    });
    side();
  }
  function targets() {
    const sh = typeof S !== "undefined" ? S.shots || [] : [];
    const dSel = RMB.v3?.drama?.state?.().sel;
    const want = $("#v3AsTarget").value || localStorage.rmbAsTarget || (sh.length ? `shot:${dSel ?? 0}` : "prompt");
    $("#v3AsTarget").innerHTML = `<option value="prompt">${esc(L("as.to.prompt"))}</option>`
      + sh.map((s, i) => `<option value="shot:${i}">${esc(L("as.to.shot"))} ${i + 1} · ${esc(String(s.prompt || "—").slice(0, 28))}</option>`).join("");
    $("#v3AsTarget").value = [...$("#v3AsTarget").options].some((o) => o.value === want) ? want : "prompt";
  }
  function side() {
    const it = cur(), has = !!it;
    $$("#v3AsSide > :not(#v3AsNone)").forEach((el) => { el.hidden = !has; });
    $("#v3AsNone").hidden = has;
    $("#v3AsNone").textContent = L("as.pick");
    if (!it) return;
    const m = it.meta || {};
    $("#v3AsPv").innerHTML = it.type === "image" ? `<img src="${esc(refUrl(it.file))}" alt="">`
      : it.type === "video" ? `<video src="${esc(refUrl(it.file))}" controls muted playsinline preload="metadata"></video>`
      : `<div class="v3-as-audpv"><span>♪</span><b>${esc(it.title || stem(it.file))}</b><audio src="${esc(refUrl(it.file))}" controls preload="none"></audio></div>`;
    $("#v3AsTag").textContent = tagOf(it, mention());
    $("#v3AsPath").textContent = "refmods/" + it.file;
    $("#v3AsInfo").textContent = [L("as.t." + it.type), sizeLabel(it.size), it.chars?.length ? `👤 ${it.chars.join(", ")}` : ""].filter(Boolean).join(" · ");
    targets();
    const canIns = it.type !== "video";
    $("#v3AsInsert").disabled = !canIns;
    $("#v3AsInsert").title = canIns ? "" : L("as.novideo");
    $("#v3AsMKind").value = m.kind || "";
    const pj = project(), sc = $("#v3AsMScope");
    const opts = [["global", L("as.sc.global")], ...(pj ? [[pj, `${L("as.sc.project")}: ${pj}`]] : [])];
    if (m.scope && !opts.some((o) => o[0] === m.scope)) opts.push([m.scope, m.scope]);
    sc.innerHTML = opts.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join("");
    sc.value = m.scope || "global";
    $("#v3AsMTags").value = (m.tags || []).join(", ");
    $("#v3AsMNote").value = m.note || "";
    $("#v3AsMFav").checked = !!m.fav;
  }

  // ---------------- คำสั่ง ----------------
  function insert() {
    const it = cur(); if (!it || it.type === "video") return;
    const M = RMB.mention;
    let token = "";
    if (it.type === "image") { const n = M?.ensurePicture?.(it.file); if (n) token = "@" + n; }
    else { const n = M?.ensureAudio?.(it.file); if (n) token = `<Audio ${n}>`; }
    if (!token) return;
    const to = $("#v3AsTarget").value;
    localStorage.rmbAsTarget = to;
    if (to.startsWith("shot:")) {
      const i = +to.slice(5), s = S.shots?.[i]; if (!s) return;
      s.prompt = appendToken(s.prompt, token);
      RMB.renderShots?.(); RMB.save?.();
      RMB.toast?.(`${L("as.inserted")} ${token} → ${L("as.to.shot")} ${i + 1}`);
    } else {
      const ta = $("#prompt"); if (!ta) return;
      ta.value = appendToken(ta.value, token);
      ta.dispatchEvent(new Event("input", { bubbles: true }));
      RMB.save?.();
      RMB.toast?.(`${L("as.inserted")} ${token} → ${L("as.to.prompt")}`);
    }
    targets();
  }
  async function saveMeta() {
    const it = cur(); if (!it) return;
    const body = { file: it.file, kind: $("#v3AsMKind").value, scope: $("#v3AsMScope").value, tags: $("#v3AsMTags").value,
      note: $("#v3AsMNote").value, fav: $("#v3AsMFav").checked };
    const r = await RMB.api("api/assets/meta", body);
    it.meta = r.meta || {};
    RMB.toast?.(`💾 ${tagOf(it, mention())}: ${L("as.saved")}`);
    paint();
  }
  async function del() {
    const it = cur(); if (!it) return;
    const b = $("#v3AsDel");
    if (!b.classList.contains("armed")) { b.classList.add("armed"); b.textContent = L("as.del.confirm"); setTimeout(() => { b.classList.remove("armed"); b.textContent = `🗑 ${L("as.del")}`; }, 4000); return; }
    b.classList.remove("armed");
    const r = await RMB.api("api/delete_refmod", { file: it.file });
    sel = null;
    RMB.toast?.(`🗑 ${it.file} → _System/trash/ · ${L("as.undo.hint")}`, 6000);
    lastTrash = r.trashed || null;
    await load(true);
  }
  let lastTrash = null;
  async function restore(name) {
    const r = await RMB.api("api/assets/restore", { name });
    RMB.toast?.(`♻ ${L("as.restored")} refmods/${r.file}`);
    sel = r.file;
    await load(true);
    if (!$("#v3AsTrashBox").hidden) await trashList();
  }
  async function trashList() {
    const d = await RMB.api("api/assets/trash");
    const box = $("#v3AsTrashList");
    box.innerHTML = (d.items || []).length ? d.items.map((x) => `<div class="v3-as-tri"><span><b class="mono">${esc(x.file)}</b>
        <small>${esc(new Date((x.trashed_at || 0) * 1000).toLocaleString())}</small></span><button class="sm" data-name="${esc(x.name)}">♻ ${esc(L("as.restore"))}</button></div>`).join("")
      : `<div class="v3-empty">${esc(L("as.trash.empty"))}</div>`;
    $$("button[data-name]", box).forEach((b) => b.onclick = () => busy(b, () => restore(b.dataset.name)));
  }
  async function upload(files) {
    let n = 0;
    for (const f of files) {
      const fd = new FormData(); fd.append("file", f, f.name);
      try { await RMB.api("api/refs/upload", fd); n++; } catch (e) { RMB.toast?.(`${f.name}: ${e.message}`, 6000); }
    }
    if (n) RMB.toast?.(`⬆ ${L("as.uploaded")} ${n}`);
    await load(true);
  }
  const busy = async (btn, fn) => { btn.disabled = true; try { await fn(); } catch (e) { RMB.toast?.(e.message, 6000); } finally { btn.disabled = false; } };

  // ---------------- ป้าย ----------------
  function labels() {
    const set = (s, k, attr = "textContent") => { const el = $(s, root); if (el) el[attr] = L(k); };
    set("#v3AsQ", "as.search", "placeholder"); set("#v3AsReload", "as.reload", "title"); set("#v3AsUp", "as.upload");
    set("#v3AsFav", "as.favonly", "title"); set("#v3AsInsert", "as.insert"); set("#v3AsCopy", "as.copy"); set("#v3AsCopy", "as.copy.tip", "title");
    set("#v3AsSave", "as.save"); set("#v3AsMTags", "as.tags.ph", "placeholder"); set("#v3AsMNote", "as.note.ph", "placeholder");
    $("#v3AsDel").textContent = `🗑 ${L("as.del")}`;
    $$("#v3AsKind option").forEach((o) => { o.textContent = o.value === "all" ? L("as.k.all") : L("as.k." + o.value); });
    $$("#v3AsMKind option").forEach((o) => { o.textContent = o.value ? L("as.k." + o.value) : "—"; });
    $$("#v3AsScope option").forEach((o) => { o.textContent = L("as.sc." + o.value); });
  }

  $("#v3AsQ").addEventListener("input", (e) => { F.q = e.target.value; paint(); });
  $("#v3AsQ").addEventListener("keydown", (e) => e.stopPropagation());
  $$("#v3AsType button").forEach((b) => b.onclick = () => { F.type = b.dataset.v; paint(); });
  $("#v3AsKind").onchange = (e) => { F.kind = e.target.value; paint(); };
  $("#v3AsScope").onchange = (e) => { F.scope = e.target.value; paint(); };
  $("#v3AsFav").onclick = () => { F.fav = !F.fav; paint(); };
  $("#v3AsReload").onclick = (e) => busy(e.currentTarget, () => load(true));
  $("#v3AsUp").onclick = () => $("#v3AsFile").click();
  $("#v3AsFile").onchange = (e) => { const fs = [...e.target.files]; e.target.value = ""; if (fs.length) busy($("#v3AsUp"), () => upload(fs)); };
  $("#v3AsInsert").onclick = () => insert();
  $("#v3AsCopy").onclick = async () => {
    const it = cur(); if (!it) return;
    const text = it.type === "image" ? tagOf(it, mention()) : "refmods/" + it.file;
    try { await navigator.clipboard.writeText(text); RMB.toast?.(`📋 ${text}`); } catch (_) { RMB.toast?.(text); }
  };
  $("#v3AsTarget").onchange = (e) => { localStorage.rmbAsTarget = e.target.value; };
  $("#v3AsSave").onclick = (e) => busy(e.currentTarget, saveMeta);
  $("#v3AsMTags").addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Enter") { e.preventDefault(); $("#v3AsSave").click(); } });
  $("#v3AsMNote").addEventListener("keydown", (e) => e.stopPropagation());
  $("#v3AsDel").onclick = (e) => busy(e.currentTarget, del);
  $("#v3AsTrash").onclick = (e) => busy(e.currentTarget, async () => { $("#v3AsTrashBox").hidden = false; await trashList(); });
  $("#v3AsTrashClose").onclick = () => { $("#v3AsTrashBox").hidden = true; };
  // ลากไฟล์มาวางบนตาราง = อัปโหลดเข้า refmods/
  const grid = $("#v3AsGrid");
  grid.addEventListener("dragover", (e) => { if (e.dataTransfer?.types?.includes("Files")) { e.preventDefault(); grid.classList.add("drop"); } });
  grid.addEventListener("dragleave", () => grid.classList.remove("drop"));
  grid.addEventListener("drop", (e) => { e.preventDefault(); grid.classList.remove("drop"); const fs = [...(e.dataTransfer?.files || [])]; if (fs.length) busy($("#v3AsUp"), () => upload(fs)); });

  // เปิด / ปิดตามเส้นทาง #/create/assets
  function onRoute() {
    const on = html.classList.contains("ui-v3") && store.get("session.route")?.path === "create/assets";
    html.classList.toggle("v3-assets-on", on);
    if (on) { labels(); load(); }
  }
  store.subscribe("session.route", onRoute);
  store.subscribe("session.lang", () => { labels(); paint(); });
  store.subscribe("session.projectId", () => paint());
  window.addEventListener("focus", () => { if (html.classList.contains("v3-assets-on")) load(); });
  labels();
  onRoute();
  return { el: root, load, paint, select: (f) => { sel = f; paint(); }, insert, restore, state: () => ({ sel, F: { ...F }, items: items.length, trash: trashN, lastTrash }) };
}
