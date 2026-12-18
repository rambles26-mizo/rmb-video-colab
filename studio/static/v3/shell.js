// RMB Studio v3 · P1 Shell (เฉพาะโหมด v3): แถบบน + เมนูซ้าย 6 หมวด + แถบล่างมือถือ + ป้ายเชื่อมต่อ + Command Palette (Ctrl/⌘ K)
// ทุกปุ่มชี้หน้าเดิมผ่าน router (P0) · ไม่มี API ใหม่ · id / ปุ่มเดิมในแถบบนยังอยู่ครบ (ซ่อนด้วย CSS เฉพาะตัวที่มีจุดไฟแทนแล้ว)
import { projectsFrom, stepRoute } from "./store.js";
import { t, KEYWORDS } from "./i18n.js";

const $ = (s, r = document) => r.querySelector(s);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const SLUG = { "create/video": "video", "create/image": "image", "create/edit": "edit", "create/clone": "clone", "create/faceswap": "faceswap", "create/assets": "assets", "enhance/upscale": "upscale",
  "enhance/compare": "compare", "production/drama": "drama", "production/mv": "mv", "production/music": "music", "production/3d": "3d", "production/gallery": "gallery",
  "automate/flow": "flow", "automate/queue": "queue", "system/telemetry": "telemetry", "system/models": "models", "system/logs": "logs",
  "system/settings": "settings" };
const HEX = /^#[0-9a-fA-F]{6}$/;
let itemColors = {};   // studio id → สีจาก studios.yaml (ทับ tokens.css)
const acOf = (r) => (r.studio && HEX.test(itemColors[r.studio] || "") ? itemColors[r.studio]
  : r.path === "home" ? "var(--c-home)" : `var(--c-${r.group}-${SLUG[r.path]}, var(--c-${r.group}))`);
const STEPS = [1, 2, 3, 4, 5];

export function mountShell({ store, routes, groups, go, format, RMB }) {
  const lang = () => store.get("session.lang") || "th";
  const L = (k) => t(lang(), k);
  const icon = (name, ac) => RMB.icons?.duo ? RMB.icons.duo(name, ac) : "";
  const studios = () => store.get("studios.items") || [];
  const studioOf = (r) => (r.studio ? studios().find((x) => x.id === r.studio) : null);
  const isSoon = (r) => r.soon || studioOf(r)?.status === "soon";
  const wide = matchMedia("(min-width: 1181px)");

  // ---------------------------------------------------------------- เปิดหน้า (รวมสตูดิโอภายนอกจาก studios.yaml เช่น Music)
  function open(r, opts = {}) {
    const st = studioOf(r);
    if (isSoon(r)) { RMB.toast?.(`${L("route." + r.path)}: ${L("soon")}${st?.desc ? " · " + st.desc : ""}`, 5000); return; }
    if (st?.kind === "external" && RMB.studios?.go) { RMB.studios.go(st.id); return; }
    const p = store.get("session.projectId");
    go(r.path, { tab: opts.tab || null, query: p ? { p } : {} });
  }

  // ================================================================ เมนูซ้าย (จอกว้าง) + แถบล่าง (จอแคบ)
  const side = $("#sideNav");
  const nav = document.createElement("div");
  nav.id = "v3Nav";
  nav.className = "v3-nav";
  side?.prepend(nav);

  const bottom = document.createElement("nav");
  bottom.id = "v3Bottom";
  bottom.className = "v3-bottom";
  bottom.setAttribute("aria-label", "RMB Studio");
  document.body.append(bottom);
  const sheet = document.createElement("div");
  sheet.id = "v3Sheet";
  sheet.className = "v3-sheet";
  sheet.hidden = true;
  document.body.append(sheet);

  function tag(r) {
    const st = studioOf(r);
    if (isSoon(r)) return `<em class="v3-tag">${esc(L("soon"))}</em>`;
    if (st?.kind === "external" && st.live) return `<em class="v3-tag"><i class="v3-dot" data-s="${st.live === "on" ? "good" : st.live === "stale" ? "warn" : "off"}"></i></em>`;
    if (st?.kind === "external") return `<em class="v3-tag">↗</em>`;
    return "";
  }
  function renderNav() {
    const cur = store.get("session.route")?.path;
    nav.innerHTML = groups.map((g) => {
      const rows = routes.filter((r) => r.group === g);
      return `<div class="v3-ng" data-cat="${g}"><small class="v3-ngl">${esc(L("group." + g))}</small>${rows.map((r) =>
        `<button class="v3-ni${r.path === cur ? " on" : ""}${isSoon(r) ? " soon" : ""}" data-path="${r.path}" style="--ac:${acOf(r)}" title="${esc(L("route." + r.path))}"${r.path === cur ? ' aria-current="page"' : ""}>`
        + `<span class="v3-tile">${icon(r.icon, acOf(r))}</span><span class="v3-nl">${esc(L("route." + r.path))}</span>${tag(r)}</button>`).join("")}</div>`;
    }).join("");
    nav.querySelectorAll(".v3-ni").forEach((b) => (b.onclick = () => open(routes.find((r) => r.path === b.dataset.path))));
    const curGroup = store.get("session.route")?.group;
    bottom.innerHTML = groups.map((g) => {
      const first = routes.find((r) => r.group === g);
      return `<button class="v3-bi${g === curGroup ? " on" : ""}" data-cat="${g}" style="--ac:var(--c-${g})"${g === curGroup ? ' aria-current="page"' : ""}>`
        + `${icon(RMB.icons?.cat?.[g] || first.icon, `var(--c-${g})`)}<small>${esc(L("group." + g))}</small></button>`;
    }).join("");
    bottom.querySelectorAll(".v3-bi").forEach((b) => (b.onclick = () => openSheet(b.dataset.cat)));
  }
  function openSheet(g) {
    const rows = routes.filter((r) => r.group === g);
    if (rows.length === 1) { closeSheet(); open(rows[0]); return; }
    if (!sheet.hidden && sheet.dataset.cat === g) { closeSheet(); return; }
    sheet.dataset.cat = g;
    sheet.innerHTML = `<div class="v3-sheet-h">${esc(L("group." + g))}</div>` + rows.map((r) =>
      `<button class="v3-ni${isSoon(r) ? " soon" : ""}" data-path="${r.path}" style="--ac:${acOf(r)}"><span class="v3-tile">${icon(r.icon, acOf(r))}</span>`
      + `<span class="v3-nl">${esc(L("route." + r.path))}</span>${tag(r)}</button>`).join("");
    sheet.querySelectorAll(".v3-ni").forEach((b) => (b.onclick = () => { closeSheet(); open(routes.find((r) => r.path === b.dataset.path)); }));
    sheet.hidden = false;
  }
  function closeSheet() { sheet.hidden = true; }
  document.addEventListener("click", (e) => { if (!sheet.hidden && !e.target.closest("#v3Sheet, #v3Bottom")) closeSheet(); });

  // เมนูซ้ายเปิดเสมอบนจอกว้างในโหมด v3 (ไม่สนค่า "แท็บแบบเดิม" ของ Classic)
  function forceSide() {
    if (wide.matches && !document.body.classList.contains("shell-side")) document.body.classList.add("shell-side");
  }
  new MutationObserver(forceSide).observe(document.body, { attributes: true, attributeFilter: ["class"] });
  wide.addEventListener?.("change", forceSide);
  forceSide();

  // ================================================================ แถบบน
  const header = $("header.topbar");
  const top = document.createElement("div");
  top.id = "v3Top";
  top.className = "v3-top";
  top.innerHTML = `
    <button class="v3-chip sm" id="v3Lang" title="TH / EN"></button>
    <button class="v3-chip sm" id="v3PalBtn" title="Command Palette · Ctrl K"><kbd>${navigator.platform?.startsWith("Mac") ? "⌘" : "Ctrl"} K</kbd></button>
    <button class="v3-vram mono" id="v3Vram" type="button">VRAM –</button>
    <div class="v3-livebox">
      <button class="v3-live" id="v3Live" type="button" aria-haspopup="true" aria-expanded="false" aria-controls="v3Dots"><i class="v3-live-dot"></i><span></span></button>
      <div class="v3-dots" id="v3Dots" hidden>${["gpu", "vram", "ram", "disk", "af"].map((k) => `<button class="v3-tdot" data-k="${k}"><i class="v3-dot"></i><small></small></button>`).join("")}</div>
    </div>`;
  ($(".brand", header) || header.firstChild).after(top);
  // แถวที่ 2 (แถบขั้นตอนเดิม #pipe): โปรเจกต์ + ขั้น 1–5 ของโปรเจกต์ แทนขั้นของงานเรนเดอร์เดิม (ความคืบหน้า / ETA ทางขวายังอยู่)
  const ctx = document.createElement("div");
  ctx.id = "v3Ctx";
  ctx.className = "v3-ctx";
  ctx.innerHTML = `
    <div class="v3-proj">
      <button class="v3-chip" id="v3ProjBtn" aria-haspopup="listbox" aria-expanded="false"><i class="v3-dot" id="v3ProjDot"></i><span id="v3ProjName"></span><span class="v3-caret" aria-hidden="true">▾</span></button>
      <div class="v3-pop" id="v3ProjPop" role="listbox" hidden></div>
    </div>
    <ol class="v3-steps" id="v3Steps">${STEPS.map((n) => `<li><button class="v3-step" data-n="${n}"><b>${n}</b><span></span></button></li>`).join("")}</ol>`;
  const pipe = $("#pipe");
  if (pipe) pipe.prepend(ctx); else top.prepend(ctx);

  // ---------------------------------------------------------------- โปรเจกต์
  const projBtn = $("#v3ProjBtn"), projPop = $("#v3ProjPop");
  function manualSnapshot() {
    let shots;
    try { shots = typeof S !== "undefined" ? S.shots : null; } catch (_) { shots = null; }   // eslint-disable-line no-undef
    const info = RMB.storyInfo;
    let name = "story";
    try { name = (typeof S !== "undefined" && S.jobName) || "story"; } catch (_) { /* ไม่มี S */ }   // eslint-disable-line no-undef
    return {
      name,
      shots: (shots || []).map((s) => {
        const c = info?.cur?.(s) || null;
        return { hasPrompt: !!(s.prompt || "").trim(), hasDraft: !!c?.file, hasUp: !!c?.up, approved: info?.status?.(s) === "approved" || !!s.approved };
      }),
    };
  }
  let pipeCache = [], afCache = null, afProjects = null;
  // P3: GET /api/overview ครั้งเดียว (Automate Flow + โปรเจกต์ AutoFlow จาก Drive + คิว) · Studio รุ่นเก่า = ใช้ 2 API เดิม
  async function loadProjects(force) {
    if (document.hidden && !force) return;
    try {
      const ov = await RMB.api("api/overview");
      pipeCache = ov.pipelines || []; afCache = ov.autoflow || null; afProjects = ov.autoflow?.projects || [];
      store.set("overview", { ...ov, at: Date.now() });
    } catch (_) {
      afProjects = null;
      try { pipeCache = (await RMB.api("api/pipeline")).pipelines || []; } catch (_) { /* Automate Flow ยังไม่พร้อม */ }
      try { afCache = await RMB.api("api/autoflow"); } catch (_) { afCache = null; }
    }
    refreshProjects();
  }
  function refreshProjects() {
    const list = projectsFrom({ pipelines: pipeCache, autoflow: afCache, manual: manualSnapshot(), afProjects });
    store.set("projects", { list, at: Date.now() });
  }
  const selected = () => {
    const list = store.get("projects.list") || [];
    const want = store.get("session.projectId");
    return list.find((p) => p.ref === want || p.id === want) || (want ? null : list[0] || null);
  };
  function setProject(ref) {
    store.set("session.projectId", ref || null);
    const r = store.get("session.route");
    if (r) history.replaceState(history.state, "", format(r.path, { tab: r.tab, query: ref ? { p: ref } : {} }));
  }
  const stDot = (p) => (!p ? "off" : p.state === "wait" ? "warn" : p.state === "fail" ? "crit" : p.state === "active" ? "busy" : p.state === "done" ? "good" : "off");
  const srcLabel = (p) => L(p.source === "pipeline" ? "proj.pipeline" : p.source === "autoflow" ? "proj.autoflow" : "proj.manual");
  function renderProject() {
    const p = selected();
    $("#v3ProjName").textContent = p ? p.title : L("proj.pick");
    $("#v3ProjDot").dataset.s = stDot(p);
    projBtn.title = p ? `${srcLabel(p)} · ${p.title}` : L("proj.none");
    renderSteps(p);
    if (!projPop.hidden) renderProjPop();
  }
  function renderProjPop() {
    const list = store.get("projects.list") || [];
    const cur = selected();
    projPop.innerHTML = list.length ? list.map((p) => `<button role="option" class="v3-opt${cur?.id === p.id ? " on" : ""}" data-ref="${esc(p.ref)}" aria-selected="${cur?.id === p.id}">`
      + `<i class="v3-dot" data-s="${stDot(p)}"></i><span><b>${esc(p.title)}</b><small>${esc(srcLabel(p))} · ${esc(L("step." + p.step))}${p.state === "wait" ? " · " + esc(L("step.wait")) : ""}`
      + `${p.shots?.total ? ` · ${p.shots.done}/${p.shots.total}` : ""}</small></span></button>`).join("")
      : `<div class="v3-empty">${esc(L("proj.empty"))}</div>`;
    projPop.querySelectorAll(".v3-opt").forEach((b) => (b.onclick = () => { setProject(b.dataset.ref); closeProj(); }));
  }
  function closeProj() { projPop.hidden = true; projBtn.setAttribute("aria-expanded", "false"); }
  projBtn.onclick = () => {
    if (!projPop.hidden) { closeProj(); return; }
    projPop.hidden = false; projBtn.setAttribute("aria-expanded", "true");
    renderProjPop(); loadProjects(true);
  };
  document.addEventListener("click", (e) => { if (!projPop.hidden && !e.target.closest(".v3-proj")) closeProj(); });

  // ---------------------------------------------------------------- ขั้น 1–5
  function renderSteps(p) {
    ctx.querySelectorAll(".v3-step").forEach((b) => {
      const n = +b.dataset.n;
      const st = !p ? "todo" : n < p.step ? "done" : n > p.step ? "todo" : p.state === "idle" ? "todo" : p.state;
      b.dataset.st = st;
      b.querySelector("span").textContent = L("step." + n);
      b.title = `${n} · ${L("step." + n)} · ${L("step." + (st === "todo" ? "todo" : st))}`;
      b.setAttribute("aria-current", n === p?.step ? "step" : "false");
    });
  }
  ctx.querySelectorAll(".v3-step").forEach((b) => (b.onclick = () => {
    const p = selected();
    const to = stepRoute(p, +b.dataset.n);
    go(to.path, { tab: to.tab || null, query: p ? { p: p.ref } : {} });
  }));

  // ---------------------------------------------------------------- ท้ายแถบข้าง: เวอร์ชัน UI + เปิด/ปิดแถบสถานะล่าง
  // จุดไฟ GPU/VRAM/RAM อยู่บนแถบบนแล้ว → แถบ telemetry ล่างซ่อนไว้เป็นค่าเริ่มต้น (คืนพื้นที่ให้ Preview / Inspector)
  const html = document.documentElement;
  const sfoot = document.querySelector("#sideNav .sn-foot");
  let tmBtn = null, verEl = null;
  if (sfoot) {
    tmBtn = document.createElement("button");
    tmBtn.className = "sn-btn v3-tm-btn"; tmBtn.id = "v3TmToggle";
    verEl = document.createElement("small");
    verEl.className = "v3-ver mono"; verEl.id = "v3Ver";
    sfoot.append(tmBtn, verEl);
    tmBtn.onclick = () => { localStorage.rmbTmBar = html.classList.toggle("v3-tm-on") ? "1" : "0"; paintFoot(); };
    const tVer = $("#tVer");
    const syncVer = () => { verEl.textContent = (tVer?.textContent || "").replace(/^UI\s*/, "UI "); verEl.title = tVer?.title || ""; };
    if (tVer) new MutationObserver(syncVer).observe(tVer, { childList: true, characterData: true, subtree: true, attributes: true });
    syncVer();
  }
  html.classList.toggle("v3-tm-on", localStorage.rmbTmBar === "1");
  function paintFoot() {
    if (!tmBtn) return;
    const on = html.classList.contains("v3-tm-on");
    tmBtn.innerHTML = `<i>▭</i><span>${esc(L(on ? "foot.tm.hide" : "foot.tm.show"))}</span>`;
    tmBtn.title = L("foot.tm.tip");
    tmBtn.setAttribute("aria-pressed", String(on));
  }
  paintFoot();
  store.subscribe("session.lang", paintFoot);

  // ---------------------------------------------------------------- จุดไฟ telemetry
  const pct = (r) => (r == null ? "–" : `${Math.round(r * 100)}%`);
  function renderDots() {
    const s = store.get("system") || {};
    const jobs = store.get("jobs") || {};
    const run = jobs.running ? 1 : 0;
    const vals = {
      gpu: [s.gpu, `${L("dot.gpu")} · ${s.gpuName || "–"} · ${L("s." + (s.gpu || "off"))}${s.queued ? ` · คิว ${s.queued}` : ""}${run ? " · 1 งาน" : ""}`, "GPU"],
      vram: [s.vram, `${L("dot.vram")} ${s.vramUsed != null ? `${(+s.vramUsed).toFixed(1)} / ${(+s.vramTotal).toFixed(0)} GB` : "–"} (${pct(s.vramRatio)}) · ${L("s." + (s.vram || "off"))} · คลิก = เคลียร์ VRAM`, "VRAM"],
      ram: [s.ram, `${L("dot.ram")} ${pct(s.ramRatio)} · ${L("s." + (s.ram || "off"))}`, "RAM"],
      disk: [s.disk, `${L("dot.disk")} ${s.freeGb != null ? `ว่าง ${s.freeGb} GB` : "–"} · ${L("s." + (s.disk || "off"))}`, "Drive"],
      af: [s.af, `${L("dot.af")} · ${s.afText || L("s." + (s.af || "off"))}`, "Flow"],
    };
    // v2.30 แถบบนแถวเดียว: VRAM เป็นตัวเลข + จุด Live กะพริบ (คลิก = ดูไฟสถานะ 5 ดวงเดิม)
    const vb = $("#v3Vram");
    vb.textContent = `VRAM ${s.vramUsed != null ? `${(+s.vramUsed).toFixed(1)} / ${Math.round(+s.vramTotal || 0)} GB` : "–"}`;
    vb.title = vals.vram[1];
    vb.dataset.s = s.vram || "off";
    const worst = ["crit", "warn"].find((x) => ["gpu", "vram", "ram", "disk"].some((k) => s[k] === x));
    const live = s.ok === false || s.gpu === "crit" ? "off" : run ? "busy" : worst || "good";
    const lb = $("#v3Live");
    lb.dataset.s = live;
    lb.querySelector("span").textContent = L(live === "off" ? "top.offline" : live === "busy" ? "top.busy" : "top.live");
    lb.title = Object.values(vals).map((v) => v[1]).join("\n");
    top.querySelectorAll(".v3-tdot").forEach((b) => {
      const [st, tip, short] = vals[b.dataset.k];
      b.querySelector(".v3-dot").dataset.s = st || "off";
      b.querySelector("small").textContent = short;
      b.title = tip;
      b.setAttribute("aria-label", tip);
    });
  }
  const liveBtn = $("#v3Live"), dotsPop = $("#v3Dots");
  const closeDots = () => { dotsPop.hidden = true; liveBtn.setAttribute("aria-expanded", "false"); };
  liveBtn.onclick = (e) => { e.stopPropagation(); dotsPop.hidden = !dotsPop.hidden; liveBtn.setAttribute("aria-expanded", String(!dotsPop.hidden)); };
  document.addEventListener("click", (e) => { if (!dotsPop.hidden && !e.target.closest(".v3-livebox")) closeDots(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !dotsPop.hidden) { closeDots(); liveBtn.focus(); } });
  $("#v3Vram").onclick = () => { if (!$("#mhFree")?.disabled) $("#mhFree")?.click(); };
  top.querySelectorAll(".v3-tdot").forEach((b) => (b.onclick = () => {
    closeDots();
    const k = b.dataset.k;
    if (k === "vram" && !$("#mhFree")?.disabled) { $("#mhFree").click(); return; }
    go(k === "af" ? "automate/queue" : "system/telemetry");
  }));

  // ---------------------------------------------------------------- ภาษา
  $("#v3Lang").onclick = () => setLang(lang() === "th" ? "en" : "th");
  function setLang(v) {
    localStorage.rmbLang = v;
    store.set("session.lang", v);
  }

  // ================================================================ ป้ายเชื่อมต่อ Colab / ComfyUI
  const banner = document.createElement("div");
  banner.id = "v3Banner";
  banner.className = "v3-banner";
  banner.setAttribute("role", "status");
  banner.hidden = true;
  document.body.append(banner);
  let wasDown = false, backTimer = 0;
  function renderBanner() {
    const s = store.get("system") || {};
    if (!s.at) return;
    let msg = "", kind = "";
    if (s.ok === false) { msg = L("banner.offline"); kind = "crit"; }
    else if (s.comfy === "crit") { msg = L("banner.comfy"); kind = "warn"; }
    if (msg) {
      wasDown = wasDown || s.ok === false;
      clearTimeout(backTimer);
      banner.dataset.kind = kind; banner.textContent = msg; banner.hidden = false;
    } else if (wasDown) {
      wasDown = false;
      banner.dataset.kind = "good"; banner.textContent = L("banner.back"); banner.hidden = false;
      backTimer = setTimeout(() => { banner.hidden = true; }, 3000);
    } else if (banner.dataset.kind !== "good") banner.hidden = true;
  }

  // ================================================================ Command Palette (Ctrl/⌘ K)
  const pal = document.createElement("div");
  pal.id = "v3Pal";
  pal.className = "v3-pal";
  pal.hidden = true;
  pal.innerHTML = `<div class="v3-pal-box" role="dialog" aria-modal="true" aria-label="Command Palette"><input id="v3PalQ" type="text" autocomplete="off" spellcheck="false"><ul id="v3PalList" role="listbox"></ul></div>`;
  document.body.append(pal);
  const palQ = $("#v3PalQ"), palList = $("#v3PalList");
  let palItems = [], palSel = 0;
  function actions() {
    return [
      { k: "theme", label: L("act.theme"), run: () => $("#themeBtn")?.click() },
      { k: "log", label: L("act.log"), run: () => $("#logDrawerBtn")?.click() },
      { k: "free", label: L("act.free"), run: () => $("#mhFree")?.click() },
      { k: "sync", label: L("act.sync"), run: () => $("#gitPull")?.click() },
      { k: "side", label: L("act.side"), run: () => $("#snMini")?.click() },
      { k: "lang", label: L("act.lang"), run: () => setLang(lang() === "th" ? "en" : "th") },
      { k: "classic", label: L("act.classic"), run: () => $("#uiToggle")?.click() },
    ];
  }
  function palAll() {
    const r = routes.map((x) => ({ type: "go", label: L("route." + x.path), hint: L("group." + x.group), terms: `${x.path} ${t("th", "route." + x.path)} ${t("en", "route." + x.path)} ${t("th", "group." + x.group)} ${t("en", "group." + x.group)} ${KEYWORDS[x.path] || ""}`,
      ac: acOf(x), icon: x.icon, run: () => open(x), soon: isSoon(x) }));
    const p = (store.get("projects.list") || []).map((x) => ({ type: "proj", label: x.title, hint: srcLabel(x), terms: `${x.ref} project โปรเจกต์`,
      icon: "folder", run: () => setProject(x.ref) }));
    const a = actions().map((x) => ({ type: "act", label: x.label, hint: L("pal.act"), terms: x.k, icon: "bolt", run: x.run }));
    return [...r, ...p, ...a];
  }
  function palRender() {
    const q = palQ.value.trim().toLowerCase();
    const words = q.split(/\s+/).filter(Boolean);
    palItems = palAll().filter((x) => words.every((w) => `${x.label} ${x.hint} ${x.terms}`.toLowerCase().includes(w))).slice(0, 12);
    palSel = Math.min(palSel, Math.max(0, palItems.length - 1));
    palList.innerHTML = palItems.length ? palItems.map((x, i) => `<li role="option" class="${i === palSel ? "sel" : ""}${x.soon ? " soon" : ""}" data-i="${i}" aria-selected="${i === palSel}"${x.ac ? ` style="--ac:${x.ac}"` : ""}>`
      + `${icon(x.icon, x.ac || "var(--c-system)")}<span>${esc(x.label)}</span><small>${esc(x.hint)}</small></li>`).join("")
      : `<li class="v3-empty">${esc(L("pal.none"))}</li>`;
    palList.querySelectorAll("li[data-i]").forEach((li) => {
      li.onmousemove = () => { if (palSel !== +li.dataset.i) { palSel = +li.dataset.i; palRender(); } };
      li.onclick = () => palRun(+li.dataset.i);
    });
    palList.querySelector("li.sel")?.scrollIntoView({ block: "nearest" });
  }
  function palRun(i) {
    const x = palItems[i];
    if (!x) return;
    palClose();
    x.run();
  }
  function palOpen() {
    pal.hidden = false; palQ.placeholder = L("pal.placeholder"); palQ.value = ""; palSel = 0; palRender(); palQ.focus();
  }
  function palClose() { pal.hidden = true; }
  palQ.oninput = () => { palSel = 0; palRender(); };
  palQ.onkeydown = (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); palSel = (palSel + 1) % Math.max(1, palItems.length); palRender(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); palSel = (palSel - 1 + palItems.length) % Math.max(1, palItems.length); palRender(); }
    else if (e.key === "Enter") { e.preventDefault(); palRun(palSel); }
    else if (e.key === "Escape") { e.preventDefault(); palClose(); }
  };
  pal.addEventListener("mousedown", (e) => { if (e.target === pal) palClose(); });
  $("#v3PalBtn").onclick = palOpen;
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
      e.preventDefault(); e.stopPropagation();
      pal.hidden ? palOpen() : palClose();
    }
  }, true);

  // ================================================================ ผูกกับ Store
  function renderAll() {
    $("#v3Lang").textContent = L("lang");
    document.documentElement.lang = lang();
    renderNav(); renderProject(); renderDots();
  }
  store.subscribe("session.lang", renderAll);
  store.subscribe("session.route", () => { renderNav(); closeSheet(); });
  store.subscribe("session.projectId", renderProject);
  store.subscribe("projects", renderProject);
  store.subscribe("studios", renderNav);
  store.subscribe("system", () => { renderDots(); renderBanner(); });
  store.subscribe("jobs", renderDots);

  async function loadStudios() {
    try {
      const d = await RMB.api("api/studios");
      itemColors = Object.fromEntries((d.items || []).filter((x) => x.color).map((x) => [x.id, x.color]));
      // สีหมวดจาก studios.yaml (categories) → ตัวแปร --c-<หมวด> (ไม่มี / ผิด = ใช้ค่าใน tokens.css)
      for (const c of d.categories || []) {
        if (HEX.test(c.color || "") && groups.includes(c.id)) document.documentElement.style.setProperty(`--c-${c.id}`, c.color);
      }
      store.set("studios", { items: d.items || [], groups: d.groups || [], categories: d.categories || [], at: Date.now() });
    } catch (_) { /* เมนูยังใช้ได้จาก ROUTES */ }
  }
  renderAll();
  loadStudios();
  loadProjects(true);
  setInterval(loadStudios, 60000);
  setInterval(() => loadProjects(false), 30000);
  setInterval(() => { if (store.get("session.route")?.path === "home") loadProjects(false); }, 10000);   // หน้า Home รีเฟรชถี่ขึ้น
  // Storyboard ในหน้าเปลี่ยน (เรนเดอร์/อนุมัติ) → คำนวณขั้นใหม่จากข้อมูลในเครื่อง ไม่เรียก API
  setInterval(() => { if (!document.hidden) refreshProjects(); }, 5000);

  return { palOpen, palClose, setProject, loadProjects, renderAll };
}
