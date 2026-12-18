// RMB Studio v3 · P3 Command Center (หน้า Home · เฉพาะโหมด v3)
// กล่องรออนุมัติ (Approve / วาดใหม่ / อัพสเกลรายช็อต) + การ์ดโปรเจกต์พร้อมขั้น 1–5 + ถาดคิวงาน
// ข้อมูลจาก GET /api/overview ที่ Shell ดึงไว้ใน Store ("overview") · ปุ่มเรียก /api/pipeline/{id}/approve|reject|upscale เดิม
// การสั่งงาน AutoFlow (LINE) ยังตอบผ่าน LINE OA ตามเดิม หน้านี้แสดงสถานะ Gate และพาไปหน้าคิวเท่านั้น
import { stepRoute } from "../store.js";
import { t } from "../i18n.js";

const $ = (s, r = document) => r.querySelector(s);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const outUrl = (rel) => "api/outputs/" + String(rel).split("/").map(encodeURIComponent).join("/");

// ---------------- ฟังก์ชันล้วน (ทดสอบด้วย node) ----------------
// overview → กลุ่มในกล่องรออนุมัติ: Automate Flow ที่มีตัวร่างรอตรวจก่อน แล้ว AutoFlow ที่อยู่ใน Gate
export function inboxFrom(ov) {
  const out = [];
  for (const p of ov?.pipelines || []) {
    if (p.running || !(p.inbox || []).length) continue;
    const review = p.inbox.filter((x) => x.state === "draft_done");
    const approved = p.inbox.filter((x) => x.state === "approved");
    out.push({ kind: "pipeline", ref: p.pipeline_id, title: p.title || p.pipeline_id, shots: p.inbox,
      review: review.length, approved: approved.length, updated: Date.parse(p.updated_at || "") || 0 });
  }
  for (const p of ov?.autoflow?.projects || []) {
    if (p.state !== "wait" || !p.gate) continue;
    if (p.gate.status && !["waiting", "changes_requested"].includes(p.gate.status)) continue;
    out.push({ kind: "autoflow", ref: p.project_id, title: p.title || p.project_id, gate: p.gate.name, round: p.gate.round || 1,
      review: p.shots?.states?.review || 0, total: p.shots?.total || 0, updated: Date.parse(p.updated_at || "") || 0 });
  }
  out.sort((a, b) => (a.kind === b.kind ? b.updated - a.updated : a.kind === "pipeline" ? -1 : 1));
  return out;
}

// สถานะของขั้น n บนการ์ดโปรเจกต์: done (ผ่านแล้ว) · cur-<state> (ขั้นปัจจุบัน) · todo
export function stepClass(project, n) {
  if (!project) return "todo";
  if (n < project.step || (n === project.step && project.state === "done")) return "done";
  if (n === project.step) return "cur-" + (project.state || "idle");
  return "todo";
}

export function mountHome({ store, go, RMB, shell }) {
  const L = (k) => t(store.get("session.lang") || "th", k);
  const icon = (n, ac) => (RMB.icons?.duo ? RMB.icons.duo(n, ac) : "");
  const host = $("#homeView");
  if (!host) return null;
  const root = document.createElement("section");
  root.id = "v3Home";
  root.className = "v3-home";
  root.innerHTML = `<div class="v3-h-top">
      <div class="v3-hc v3-inbox"><div class="v3-hc-h">${icon("check", "var(--s-warn)")}<b data-l="home.inbox"></b><span class="v3-count" id="v3InboxN">0</span></div>
        <div class="v3-inbox-list" id="v3Inbox"></div></div>
      <div class="v3-hc v3-tray"><div class="v3-hc-h">${icon("cycle", "var(--c-automate)")}<b data-l="home.tray"></b></div>
        <div class="v3-tray-sum" id="v3TraySum"></div><div class="v3-tray-list" id="v3Tray"></div></div>
    </div>
    <div class="v3-hc v3-projs"><div class="v3-hc-h">${icon("folder", "var(--c-production)")}<b data-l="home.projects"></b><span class="v3-count" id="v3ProjN">0</span></div>
      <div class="v3-proj-grid" id="v3Projs"></div></div>`;
  host.prepend(root);
  let sig = "";

  // ---------------- กล่องรออนุมัติ ----------------
  function shotCard(g, s) {
    const btn = (a, ic, k, cls = "") => `<button class="sm ${cls}" data-a="${a}" data-p="${esc(g.ref)}" data-s="${esc(s.shot_id)}" title="${esc(L(k))}">${ic} <span>${esc(L(k))}</span></button>`;
    const acts = s.state === "draft_done"
      ? btn("approve", "✅", "home.approve") + btn("reroll", "↻", "home.reroll") + btn("upscale", "⬆", "home.upscale", "primary-sm")
      : btn("upscale", "⬆", "home.upscale", "primary-sm");
    return `<div class="v3-ib-shot" data-st="${esc(s.state)}" data-shot="${esc(s.shot_id)}">
      <video src="${esc(outUrl(s.draft_path))}#t=0.5" preload="metadata" muted playsinline controls></video>
      <div class="v3-ib-meta"><b>${esc(s.shot_id)}</b><i class="v3-oc-chip">${esc(s.state === "approved" ? L("home.approved") : L("home.review"))}</i>
        <small title="${esc(s.prompt)}">${esc(s.prompt)}</small></div>
      <div class="v3-ib-acts">${acts}</div></div>`;
  }
  function group(g) {
    if (g.kind === "autoflow") {
      return `<div class="v3-ib-g af" data-ref="${esc(g.ref)}"><div class="v3-ib-gh"><b>${esc(g.title)}</b>
        <i class="v3-oc-chip">${esc(L("gate." + g.gate))}${g.round > 1 ? " · r" + g.round : ""}</i>
        ${g.review ? `<small>${g.review}/${g.total} ${esc(L("home.shots"))} ${esc(L("home.review"))}</small>` : ""}
        <span class="sp"></span><button class="sm" data-a="queue" data-p="${esc(g.ref)}">${esc(L("home.line"))} →</button></div></div>`;
    }
    const all = g.shots.filter((s) => s.state === "draft_done").map((s) => s.shot_id);
    return `<div class="v3-ib-g" data-ref="${esc(g.ref)}"><div class="v3-ib-gh"><b>${esc(g.title)}</b>
        <small>${g.review} ${esc(L("home.review"))}${g.approved ? ` · ${g.approved} ${esc(L("home.approved"))}` : ""}</small><span class="sp"></span>
        ${g.approved ? `<button class="sm" data-a="upApproved" data-p="${esc(g.ref)}">⬆ ${esc(L("home.upApproved"))} (${g.approved})</button>` : ""}
        ${all.length ? `<button class="sm" data-a="upAll" data-p="${esc(g.ref)}" data-s="${esc(all.join(","))}">⬆ ${esc(L("home.upAll"))}</button>` : ""}</div>
      <div class="v3-ib-shots">${g.shots.map((s) => shotCard(g, s)).join("")}</div></div>`;
  }

  async function act(a, pid, sid) {
    const base = `api/pipeline/${encodeURIComponent(pid)}/`;
    const shots = sid ? sid.split(",") : undefined;
    try {
      if (a === "approve") await RMB.api(base + "approve", { shots, continue: false });
      else if (a === "reroll") await RMB.api(base + "reject", { shots, continue: true });
      else if (a === "upscale" || a === "upAll") await RMB.api(base + "upscale", { shots });
      else if (a === "upApproved") await RMB.api(base + "upscale", {});
      RMB.toast?.(`${pid}${sid ? " · " + sid : ""}: ${L(a === "approve" ? "home.done.approve" : a === "reroll" ? "home.done.reroll" : "home.done.upscale")}`);
    } catch (e) { RMB.toast?.(`${pid}: ${e.message}`, 6000); }
    await shell?.loadProjects?.(true);
  }

  // ---------------- โปรเจกต์ ----------------
  function projCard(p) {
    const pct = p.shots?.total ? Math.round(100 * (p.shots.done || 0) / p.shots.total) : p.state === "done" ? 100 : 0;
    const src = L(p.source === "pipeline" ? "proj.pipeline" : p.source === "autoflow" ? "proj.autoflow" : "proj.manual");
    const pills = [1, 2, 3, 4, 5].map((n) => `<i class="v3-pp ${stepClass(p, n)}" title="${n} · ${esc(L("step." + n))}">${n}</i>`).join("");
    const stTxt = p.state === "wait" ? L("step.wait") : p.state === "fail" ? L("step.fail") : p.state === "active" ? L("step.active")
      : p.state === "done" ? L("step.done") : L("step.todo");
    return `<div class="v3-pc" data-ref="${esc(p.ref)}" data-state="${esc(p.state)}">
      <div class="v3-pc-h"><b title="${esc(p.title)}">${esc(p.title)}</b><small>${esc(src)}</small></div>
      <div class="v3-pc-steps">${pills}</div>
      <div class="v3-pc-st"><span>${esc(L("step." + p.step))} · ${esc(stTxt)}</span>
        ${p.shots?.total ? `<small>${p.shots.done || 0}/${p.shots.total} ${esc(L("home.shots"))}</small>` : ""}</div>
      <div class="v3-pc-bar"><i style="width:${pct}%"></i></div>
      <button class="sm v3-pc-go" data-ref="${esc(p.ref)}">${esc(L("home.jump"))} →</button></div>`;
  }

  // ---------------- ถาดคิวงาน ----------------
  function tray(ov) {
    const j = ov?.jobs;
    if (!j) return { sum: "", list: `<span class="v3-empty">${esc(L("home.tray.empty"))}</span>` };
    const sum = `<span class="v3-ts run">${j.running} ${esc(L("home.running"))}</span><span class="v3-ts">${j.queued} ${esc(L("home.queued"))}</span>`
      + (j.failed ? `<span class="v3-ts bad">${j.failed} ${esc(L("home.failed"))}</span>` : "");
    const list = (j.recent || []).map((x) => `<div class="v3-tj" data-st="${esc(x.status)}"><span class="v3-dot" data-s="${
      x.status === "running" ? "busy" : x.status === "error" ? "crit" : x.status === "done" ? "good" : "off"}"></span>
      <span class="v3-tj-n" title="${esc(x.name)}">${esc(x.name)}</span><small>${esc(x.preset_label || x.mode || "")}</small>
      <small class="v3-tj-p">${x.status === "running" ? Math.round(x.progress || 0) + "%" : esc(x.status)}</small></div>`).join("");
    return { sum, list: list || `<span class="v3-empty">${esc(L("home.tray.empty"))}</span>` };
  }

  function render() {
    if (store.get("session.route")?.path !== "home") return;
    const ov = store.get("overview");
    const projects = store.get("projects.list") || [];
    const groups = inboxFrom(ov);
    const nsig = JSON.stringify([store.get("session.lang"), groups, projects.map((p) => [p.ref, p.step, p.state, p.shots]),
      ov?.jobs && [ov.jobs.running, ov.jobs.queued, ov.jobs.failed, (ov.jobs.recent || []).map((x) => [x.id, x.status, Math.round(x.progress || 0)])]]);
    if (nsig === sig) return;          // วาดใหม่เมื่อข้อมูลเปลี่ยนเท่านั้น (วิดีโอตัวร่างไม่โหลดซ้ำทุก 10 วิ)
    sig = nsig;
    root.querySelectorAll("[data-l]").forEach((el) => { el.textContent = L(el.dataset.l); });
    const nIn = groups.reduce((n, g) => n + (g.kind === "pipeline" ? g.review + g.approved : 1), 0);
    $("#v3InboxN").textContent = nIn;
    $("#v3InboxN").hidden = !nIn;
    $("#v3Inbox").innerHTML = groups.length ? groups.map(group).join("") : `<span class="v3-empty">${esc(L("home.inbox.empty"))}</span>`;
    $("#v3ProjN").textContent = projects.length;
    $("#v3Projs").innerHTML = projects.length ? projects.map(projCard).join("") : `<span class="v3-empty">${esc(L("proj.empty"))}</span>`;
    const tr = tray(ov);
    $("#v3TraySum").innerHTML = tr.sum;
    $("#v3Tray").innerHTML = tr.list;
    root.querySelectorAll("#v3Inbox button[data-a]").forEach((b) => b.onclick = () => {
      if (b.dataset.a === "queue") { shell?.setProject?.(b.dataset.p); go("automate/queue", { query: { p: b.dataset.p } }); return; }
      b.disabled = true;
      act(b.dataset.a, b.dataset.p, b.dataset.s);
    });
    root.querySelectorAll(".v3-pc-go").forEach((b) => b.onclick = () => {
      const p = projects.find((x) => x.ref === b.dataset.ref);
      shell?.setProject?.(p.ref);
      const r = stepRoute(p, p.step);
      go(r.path, { tab: r.tab || null, query: { p: p.ref } });
    });
  }

  store.subscribe("overview", render);
  store.subscribe("projects", render);
  store.subscribe("session.lang", () => { sig = ""; render(); });
  store.subscribe("session.route", (r) => { if (r?.path === "home") { sig = ""; render(); shell?.loadProjects?.(true); } });
  render();
  return { render, el: root };
}
