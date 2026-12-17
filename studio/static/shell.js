// RMB Studio · v2.10 Unified Shell เฟส 1: แถบเมนูซ้าย + หน้า Home จาก config/studios.yaml (GET /api/studios)
// ทุกรายการชี้ไปที่หน้าเดิม (setView / toolsSub / setInMode) หรือเปิดลิงก์ภายนอกในแท็บใหม่ · ไม่แตะหลังบ้าน
// จอแคบ (≤ 1180px) หรือผู้ใช้เลือก "แท็บแบบเดิม" → ซ่อนเมนูซ้าย ใช้แท็บด้านบนเหมือน v2.9
"use strict";
(() => {
  const wide = matchMedia("(min-width: 1181px)");
  const R = { items: [], groups: [], errors: [] };
  const classic = () => localStorage.rmbShell === "classic";

  function applyShell() {
    const on = !classic() && wide.matches && R.items.length > 0;
    document.body.classList.toggle("shell-side", on);
    document.body.classList.toggle("side-mini", localStorage.rmbSideMini === "1");
    setText("#shellState", classic() ? "ปิด (แท็บแบบเดิม)" : "เปิด");
    setText($("#snMini i"), localStorage.rmbSideMini === "1" ? "⇥" : "⇤");
  }

  // รายการที่ตรงกับหน้าที่เปิดอยู่ (studio แยก Image / Video ตามโหมดอินพุต, tools แยกตาม sub)
  function activeId() {
    const v = document.body.dataset.view;
    const inMode = RMB.curInMode?.();
    const sub = localStorage.rmbToolsSub || "up";
    const list = R.items.filter((it) => it.kind === "view" && it.view === v && it.status === "ready");
    const hit = list.find((it) => (v === "tools" ? it.sub === sub : v === "studio" ? it.in_modes.includes(inMode) : true));
    return (hit || list[0])?.id || null;
  }
  function mark() {
    const id = activeId();
    $$("#snList .sn-item").forEach((b) => b.classList.toggle("on", b.dataset.id === id));
  }

  function go(id) {
    const it = R.items.find((x) => x.id === id);
    if (!it) return;
    if (it.status === "soon") { toast(`${it.label}: ยังไม่เปิดใช้ ${it.desc ? `· ${it.desc}` : ""}`, 5000); return; }
    if (it.kind === "external") {
      if (it.url) window.open(it.url, "_blank", "noopener");
      else toast(`${it.label}: ${it.hint || "ยังไม่ได้ตั้งลิงก์"}`, 6000);
      return;
    }
    RMB.setView(it.view);
    if (it.view === "tools" && it.sub) RMB.toolsSub?.(it.sub);
    if (it.view === "studio" && it.in_modes.length && !it.in_modes.includes(RMB.curInMode?.())) RMB.setInMode?.(it.in_modes[0]);
    mark();
  }

  // v2.16 เฟส 3b: ไฟสถานะ Colab แยก จากไฟล์แจ้งลิงก์ _System/studios/<id>.json (on = เปิดอยู่, stale = เงียบ, off = ปิด)
  const LIVE = { on: ["เปิดอยู่", "Colab เปิดอยู่"], stale: ["เงียบ", "ไม่มีสัญญาณจาก Colab"], off: ["ปิด", "Colab ปิดอยู่"] };
  const ago = (s) => s == null ? "" : s < 90 ? ` · ${s} วินาทีที่แล้ว` : ` · ${Math.round(s / 60)} นาทีที่แล้ว`;
  const tag = (it) => it.status === "soon" ? `<em class="sn-tag">เร็ว ๆ นี้</em>`
    : it.kind === "external" && it.live ? `<em class="sn-tag ext live-${it.live}" title="${LIVE[it.live][1]}${ago(it.live_age_s)}${it.source === "env" ? " · ใช้ลิงก์จาก Secret" : ""}"><i></i>${LIVE[it.live][0]}</em>`
    : it.kind === "external" ? `<em class="sn-tag ext">${it.url ? "↗" : "ตั้งค่า"}</em>`
    : it.badge ? `<em class="sn-tag">${esc(it.badge)}</em>` : "";

  function renderNav() {
    $("#snList").innerHTML = R.groups.map((g) => {
      const rows = R.items.filter((it) => it.group === g.id);
      if (!rows.length) return "";
      return `<div class="sn-group"><small class="sn-gl">${esc(g.label)}</small>${rows.map((it) =>
        `<button class="sn-item${it.status === "soon" ? " soon" : ""}" data-id="${esc(it.id)}" title="${esc(it.label)}${it.desc ? ` · ${esc(it.desc)}` : ""}">`
        + `<i>${esc(it.icon)}</i><span>${esc(it.label)}</span>${tag(it)}</button>`).join("")}</div>`;
    }).join("");
    $$("#snList .sn-item").forEach((b) => b.onclick = () => go(b.dataset.id));
    mark();
  }

  function renderHome() {
    const cards = R.items.filter((it) => it.view !== "home");
    $("#homeGrid").innerHTML = cards.length ? cards.map((it) => {
      const link = it.kind === "view" && it.url
        ? `<a class="hm-link small" href="${esc(it.url)}" target="_blank" rel="noopener" data-stop>เปิดหน้า Colab แยก ↗</a>` : "";
      return `<button class="hm-card${it.status === "soon" ? " soon" : ""}" data-id="${esc(it.id)}">`
        + `<span class="hm-ico">${esc(it.icon)}</span><b>${esc(it.label)}</b>${tag(it)}`
        + `<small class="muted">${esc(it.desc)}</small>${it.hint ? `<small class="warn tiny">${esc(it.hint)}</small>` : ""}${link}</button>`;
    }).join("") : `<div class="muted">ยังไม่มีสตูดิโอใน config/studios.yaml</div>`;
    $$("#homeGrid .hm-card").forEach((c) => c.onclick = (e) => { if (!e.target.closest("[data-stop]")) go(c.dataset.id); });
    const err = $("#homeErr");
    err.hidden = !R.errors.length;
    err.textContent = R.errors.length ? `⚠ config/studios.yaml: ${R.errors.join(" · ")}` : "";
  }

  async function load(force) {
    try {
      const d = await api(`api/studios${force ? "?force=1" : ""}`);
      Object.assign(R, { items: d.items || [], groups: d.groups || [], errors: d.errors || [] });
      setText("#brandVer", d.ui_version ? `v${d.ui_version}` : "");
      if (R.errors.length) console.warn("studios.yaml:", R.errors);
    } catch (e) {
      Object.assign(R, { items: [], groups: [], errors: [`โหลดเมนูไม่ได้: ${e.message}`] });
    }
    renderNav(); renderHome(); applyShell();
  }

  // ---------------------------------------------------------------- ปุ่ม / เหตุการณ์
  $("#snMini").onclick = () => { localStorage.rmbSideMini = localStorage.rmbSideMini === "1" ? "0" : "1"; applyShell(); };
  $("#snClassic").onclick = () => { localStorage.rmbShell = "classic"; applyShell(); toast("ใช้แท็บด้านบนแบบเดิมแล้ว · เปิดเมนูซ้ายคืนได้ที่ ⚙ ตั้งค่า", 5000); };
  $("#shellToggle").onclick = () => { localStorage.rmbShell = classic() ? "side" : "classic"; applyShell(); };
  $("#modelsBtn").onclick = () => {
    RMB.setView("dashboard");
    setTimeout(() => $("#modelsRefresh")?.closest("section")?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
  };
  wide.addEventListener?.("change", applyShell);

  const prevView = RMB.onView;
  RMB.onView = (v, prev) => { prevView?.(v, prev); mark(); };
  const prevIn = RMB.setInMode;
  if (prevIn) RMB.setInMode = (k) => { prevIn(k); mark(); };
  RMB.studios = { reload: () => load(true), go, items: () => R.items };

  // 💾 free_gb บนแถบสถานะบน (Drive จาก Monitor · ไม่มี Drive → ซ่อน)
  RMB.tickHandlers.push((st) => {
    const g = st?.drive?.free_gb;
    $("#freeGb").hidden = g == null;
    if (g == null) return;
    setText("#freeGbV", String(g));
    $("#freeGb").classList.toggle("low", g < (RMB.state?.guard?.drive_min_gb || 3));
  });

  load(false);
  setInterval(() => { if (!document.hidden) load(false); }, 60000);   // ไฟสถานะ Colab แยก อัปเดตทุก 1 นาที (เซิร์ฟเวอร์แคช 30 วิ)
})();
