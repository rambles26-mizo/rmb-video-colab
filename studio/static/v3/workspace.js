// RMB Studio v3 · P2 Workspace bar (เฉพาะโหมด v3): หัวหน้าของแต่ละหมวด + แถบผลงานแยกตามหมวด
// วางเหนือหน้าเดิม (position fixed ใต้แถว #pipe) แล้วดันหน้าเดิมลงด้วย --wsb · หน้าที่ไม่มีใน WORKSPACES ไม่แสดงแถบ
// หน้า Video / Image ใช้ Workstation เดิมร่วมกัน แต่โชว์เฉพาะโหมดอินพุตของหมวดตัวเอง (body[data-ws] + CSS)
import { WORKSPACES, IN_MODES, outputsFor, countsFor } from "./parts/outputs.js";
import { t } from "./i18n.js";

const $ = (s, r = document) => r.querySelector(s);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export function mountWorkspace({ store, routes, go, RMB }) {
  const L = (k) => t(store.get("session.lang") || "th", k);
  const html = document.documentElement;
  const bar = document.createElement("section");
  bar.id = "v3Ws";
  bar.className = "v3-ws";
  bar.hidden = true;
  bar.setAttribute("aria-label", "workspace");
  document.body.appendChild(bar);
  let path = null;
  let sig = "";

  function head(r) {
    const ac = `var(--c-${r.group})`;
    const c = countsFor(r.path, store.get("jobs"));
    const badge = c.running ? `<span class="v3-ws-badge run">${c.running} ${esc(L("out.running"))}</span>`
      : c.failed ? `<span class="v3-ws-badge bad">${c.failed} ${esc(L("out.error"))}</span>` : "";
    return `<div class="v3-ws-head" style="--ac:${ac}">
      <span class="v3-tile">${RMB.icons?.duo ? RMB.icons.duo(r.icon, ac) : ""}</span>
      <div class="v3-ws-txt"><b>${esc(L("route." + r.path))}</b>${badge}<small>${esc(L("ws." + r.path))}</small></div></div>`;
  }

  function card(o) {
    const chips = [o.src, o.res, o.take ? `take ${o.take}` : null].filter(Boolean)
      .map((x) => `<i class="v3-oc-chip">${esc(x)}</i>`).join("");
    const label = o.shot != null ? `#${o.shot} · ${o.name}` : o.name;
    if (!o.url) {
      const st = o.status === "running" ? `${L("out.running")} ${Math.round(o.progress)}%` : L("out." + o.status);
      return `<div class="v3-oc st" data-st="${esc(o.status)}" title="${esc(o.error || label)}">
        <span class="v3-oc-pill">${esc(st)}</span><span class="v3-oc-n">${esc(label)}</span><span class="v3-oc-chips">${chips}</span></div>`;
    }
    const media = o.img ? `<img src="${esc(o.url)}" alt="" loading="lazy">`
      : `<video src="${esc(o.url)}#t=0.5" preload="metadata" muted playsinline></video>`;
    return `<button class="v3-oc" data-st="${esc(o.status)}" data-rel="${esc(o.rel)}" data-url="${esc(o.url)}" title="${esc(L("out.open") + " · outputs/" + o.rel)}">
      ${media}<span class="v3-oc-chips">${chips}</span><span class="v3-oc-n">${esc(label)}</span></button>`;
  }

  function render() {
    const r = routes.find((x) => x.path === path);
    const on = !!(r && WORKSPACES[path]);
    bar.hidden = !on;
    html.classList.toggle("v3-ws-on", on);
    document.body.dataset.ws = on ? path : "";
    if (!on) { sig = ""; return; }
    const outs = outputsFor(path, store.get("jobs"));
    const nsig = path + "|" + store.get("session.lang") + "|" + outs.map((o) => o.key + o.status + Math.round(o.progress || 0)).join(",");
    if (nsig === sig) return;           // ไม่วาดใหม่ถ้าไม่มีอะไรเปลี่ยน (กันวิดีโอตัวอย่างโหลดซ้ำทุก 10 วิ)
    sig = nsig;
    bar.dataset.path = path;
    bar.innerHTML = `${head(r)}
      <div class="v3-ws-strip" role="list" aria-label="${esc(L("out.title"))}">
        ${outs.length ? outs.map(card).join("") : `<span class="v3-ws-empty">${esc(L("out.empty"))}</span>`}</div>
      <button class="v3-ws-all" title="${esc(L("out.all"))}" aria-label="${esc(L("out.all"))}">${RMB.icons?.duo ? RMB.icons.duo("folder", "var(--c-production)") : "▦"}</button>`;
    bar.querySelectorAll(".v3-oc[data-url]").forEach((b) => b.onclick = () => openOut(b.dataset.rel, b.dataset.url));
    bar.querySelector(".v3-ws-all").onclick = () => go("production/gallery");
  }

  // หน้า Video / Image: เปิดในจอพรีวิวเดิม · หน้าอื่น: เปิดไฟล์ในแท็บใหม่
  function openOut(rel, url) {
    if ((path === "create/video" || path === "create/image") && RMB.showResult) {
      const i = rel.lastIndexOf("/");
      RMB.showResult({ filename: rel.slice(i + 1), subfolder: i < 0 ? "" : rel.slice(0, i), type: "output" });
    } else window.open(url, "_blank", "noopener");
  }

  function onRoute() {
    path = store.get("session.route")?.path || null;
    render();
  }

  store.subscribe("session.route", onRoute);
  store.subscribe("session.lang", () => { sig = ""; render(); });
  store.subscribe("jobs", render);
  onRoute();
  return { render, inModes: IN_MODES, el: bar };
}
