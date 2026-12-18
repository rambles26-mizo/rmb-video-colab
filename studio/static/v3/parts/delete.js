// RMB Studio v3 · v2.32 ลบผลงานแบบ 2 ทางเลือก (เฉพาะโหมด v3 · Classic ใช้กล่องเดิม)
// คลิก 🗑 ครั้งเดียว → กล่อง: [ซ่อนจากโปรแกรม (เก็บไฟล์ใน Drive)] · [ลบถาวร (ทั้งโปรแกรมและ Drive)] สีแดง · [ยกเลิก]
// เลือกแล้วการ์ดหายจากจอทันที (optimistic) · ซ่อน = แถบแจ้งพร้อม Undo 5 วิ · ลบไม่สำเร็จ = การ์ดกลับมา + แจ้งเหตุผล
// ไฟล์ใน refmods/ (ถังขยะ) ยังใช้กล่องเดิม
import { t } from "../i18n.js";

export const UNDO_MS = 5000;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** body ของ /api/history/delete และ /api/history/unhide จากเป้าหมาย */
export function deleteBody(target, mode) {
  const b = target?.job_id ? { job_id: target.job_id } : { file: target?.file || "" };
  return mode ? { mode, ...b } : b;
}

/** การ์ดบนจอที่เป็นของเป้าหมายนี้ (ทุกหน้า: Recent Takes · แถบผลงาน v3 · คลังผลงาน · Dashboard · โฟลเดอร์) */
export function cardsFor(target, root = document) {
  const out = [];
  const id = target?.job_id, f = target?.file;
  if (id) out.push(...$$(`#histStrip .hcard[data-id="${CSS.escape(id)}"], #galGrid .gcard[data-id="${CSS.escape(id)}"]`, root));
  if (f) {
    out.push(...$$("#galGrid .gcard, #v3Ws .v3-oc[data-rel], #recentStrip .ocard, #folderFiles figure", root)
      .filter((c) => (c.dataset.rel || c.dataset.path) === f));
  }
  return out;
}

export function mountDelete({ store, RMB }) {
  const legacy = RMB.askDelete;
  if (!legacy) return null;
  const L = (k) => t(store.get("session.lang") || "th", k);
  const modal = document.createElement("div");
  modal.id = "v3Del";
  modal.className = "v3-del";
  modal.hidden = true;
  modal.innerHTML = `<div class="v3-del-box" role="dialog" aria-modal="true" aria-labelledby="v3DelT">
      <div class="v3-del-th" id="v3DelThumb"></div>
      <b id="v3DelT"></b><span class="v3-del-name mono" id="v3DelName"></span>
      <button class="v3-del-soft" id="v3DelSoft"><b></b><small></small></button>
      <button class="v3-del-hard" id="v3DelHard"><b></b><small></small></button>
      <button class="v3-del-cancel" id="v3DelCancel"></button>
    </div>`;
  const toast = document.createElement("div");
  toast.id = "v3UndoToast";
  toast.className = "v3-undo";
  toast.setAttribute("role", "status");
  toast.hidden = true;
  toast.innerHTML = `<span id="v3UndoTxt"></span><button id="v3UndoBtn"></button><i class="v3-undo-bar"></i>`;
  document.body.append(modal, toast);

  let target = null, lastFocus = null, undoTimer = null;
  function labels() {
    $("#v3DelT").textContent = L("del.title");
    $("#v3DelSoft b").textContent = L("del.soft");
    $("#v3DelSoft small").textContent = L("del.soft.sub");
    $("#v3DelHard b").textContent = L("del.hard");
    $("#v3DelHard small").textContent = L("del.hard.sub");
    $("#v3DelCancel").textContent = L("del.cancel");
  }
  function open(tg) {
    target = tg;
    lastFocus = document.activeElement;
    $("#v3DelName").textContent = tg.name || tg.file || "";
    $("#v3DelThumb").innerHTML = tg.url ? (tg.img ? `<img src="${esc(tg.url)}" alt="">` : `<video muted preload="metadata" src="${esc(tg.url)}#t=0.4"></video>`) : "";
    $("#v3DelSoft").disabled = $("#v3DelHard").disabled = false;
    labels();
    modal.hidden = false;
    $("#v3DelSoft").focus();
  }
  function close() {
    modal.hidden = true;
    lastFocus?.focus?.();
  }
  function stageShows(tg) {
    const cur = RMB.currentOutput;
    if (!cur) return false;
    const rel = [cur.subfolder, cur.filename].filter(Boolean).join("/");
    if (tg.file) return tg.file === rel;
    const j = (store.get("jobs.byId") || {})[tg.job_id] || (RMB.job?.id === tg.job_id ? RMB.job : null);
    return !!j && JSON.stringify(j.results || []).includes(cur.filename);
  }
  function clearStage() {
    const v = $("#stageVideo");
    if (v) { v.pause?.(); v.hidden = true; v.removeAttribute("src"); delete v.dataset.src; }
    if ($("#stageImage")) $("#stageImage").hidden = true;
    if ($("#stageEmpty")) $("#stageEmpty").hidden = false;
    if ($("#downloadBtn")) $("#downloadBtn").hidden = true;
    RMB.currentOutput = null;
  }
  function showToast(text, undo) {
    clearTimeout(undoTimer);
    $("#v3UndoTxt").textContent = text;
    const b = $("#v3UndoBtn");
    b.hidden = !undo;
    b.textContent = `${L("del.undo")} (${UNDO_MS / 1000} ${L("del.sec")})`;
    b.onclick = undo ? async () => { clearTimeout(undoTimer); toast.hidden = true; await undo(); } : null;
    toast.dataset.undo = undo ? "1" : "";
    toast.hidden = false;
    toast.classList.remove("run"); void toast.offsetWidth; toast.classList.add("run");
    undoTimer = setTimeout(() => { toast.hidden = true; }, undo ? UNDO_MS : 3500);
  }
  function refresh() {
    RMB.afterDelete?.({});
    RMB.v3?.store && RMB.api("api/jobs").then(async (d) => RMB.v3.store.set("jobs", (await import("../store.js")).jobsFromList(d))).catch(() => {});
  }
  async function act(mode) {
    const tg = target;
    if (!tg) return;
    $("#v3DelSoft").disabled = $("#v3DelHard").disabled = true;
    close();
    // optimistic: การ์ดหายทันที
    const cards = cardsFor(tg);
    cards.forEach((c) => { c.dataset.v3Gone = "1"; c.hidden = true; });
    const onStage = stageShows(tg);
    if (onStage) clearStage();
    try {
      const r = await RMB.api("api/history/delete", deleteBody(tg, mode));
      if (mode === "ui_only") {
        showToast(L("del.done.soft"), async () => {
          try {
            await RMB.api("api/history/unhide", deleteBody(tg));
            cards.forEach((c) => { c.hidden = false; delete c.dataset.v3Gone; });
            showToast(L("del.undone"));
          } catch (e) { showToast("❌ " + e.message); }
          refresh();
        });
      } else {
        showToast(`${L("del.done.hard")} ${r.deleted?.length ?? 0} ${L("del.files")}${r.refused?.length ? ` · ${L("del.refused")} ${r.refused.length}` : ""}`);
      }
      RMB.afterDelete?.(tg);
      refresh();
    } catch (e) {
      cards.forEach((c) => { c.hidden = false; delete c.dataset.v3Gone; });
      showToast("❌ " + e.message);
    }
  }
  $("#v3DelSoft").onclick = () => act("ui_only");
  $("#v3DelHard").onclick = () => act("both");
  $("#v3DelCancel").onclick = close;
  modal.addEventListener("click", (e) => { if (e.target === modal) close(); });
  modal.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.stopPropagation(); close(); }
    if (e.key === "Tab") {      // วนโฟกัสในกล่อง
      const f = $$("button:not(:disabled)", modal), i = f.indexOf(document.activeElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
    }
  });

  RMB.askDelete = (tg) => (tg?.kind === "refmod" ? legacy(tg) : open(tg));

  // ปุ่ม 🗑 ลบ ในแถวปุ่มลัดของหน้า Video / Image (ไฟล์ที่แสดงบนจอพรีวิว)
  const qa = $("#v3Qa");
  if (qa) {
    const b = document.createElement("button");
    b.id = "v3DelBtn";
    b.className = "sm v3-w2-del";
    b.type = "button";
    qa.append(b);
    const paintBtn = () => { b.textContent = `🗑 ${L("del.btn")}`; b.disabled = !RMB.currentOutput; };
    b.onclick = () => {
      const f = RMB.currentOutput;
      if (!f) return;
      const rel = [f.subfolder, f.filename].filter(Boolean).join("/");
      RMB.askDelete({ kind: "output", file: rel, name: f.filename, url: $("#downloadBtn")?.href || "", img: /\.(png|jpe?g|webp)$/i.test(f.filename) });
    };
    const d = $("#downloadBtn");
    if (d) new MutationObserver(paintBtn).observe(d, { attributes: true });
    store.subscribe("session.lang", paintBtn);
    paintBtn();
  }
  store.subscribe("session.lang", labels);
  return { open, close, act, el: modal, toast };
}
