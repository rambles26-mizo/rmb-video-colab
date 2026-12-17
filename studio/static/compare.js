// RMB Studio · v2.10.1 ⇆ Before / After (Unified Shell เฟส 2d · อ่านอย่างเดียว ไม่แตะงานอัพสเกล)
// RMB.compare("<ไฟล์อัพสเกลใน outputs/>") → GET /api/compare หาไฟล์ต้นฉบับ แล้วซ้อนสองไฟล์ เลื่อนเส้นแบ่งเทียบ
// วิดีโอ: เล่น/หยุด/กรอพร้อมกัน (After เป็นตัวหลัก) · ทางเข้า: คลังผลงาน, รายการไฟล์หน้า Upscale, ปุ่มใต้จอผลลัพธ์
"use strict";
(() => {
  const C = { vids: [], raf: 0 };
  const isUp = (rel) => /_UP[-_]/.test(rel || "");
  const furl = (p) => "api/outputs/" + p.split("/").map(encodeURIComponent).join("/");
  const sz = (s) => s ? `${s[0]}×${s[1]}` : "?";

  function setPos(v) {
    const p = Math.max(0, Math.min(100, Number(v)));
    $("#cmpBefore").style.clipPath = `inset(0 ${100 - p}% 0 0)`;
    $("#cmpLine").style.left = p + "%";
    $("#cmpPos").value = p;
  }

  function stop() {
    cancelAnimationFrame(C.raf);
    C.vids.forEach((v) => { v.pause(); v.removeAttribute("src"); v.load(); });
    C.vids = [];
  }

  // After = ตัวหลัก · Before ตามเวลาเดียวกัน (คลาดเกิน 0.08 วิ → กรอให้ตรง)
  function sync() {
    const [a, b] = C.vids;
    if (a && b && !a.paused && Math.abs(b.currentTime - a.currentTime) > 0.08) b.currentTime = a.currentTime;
    C.raf = requestAnimationFrame(sync);
  }
  function togglePlay() {
    const [a, b] = C.vids;
    if (!a) return;
    if (a.paused) { b.currentTime = a.currentTime; Promise.all([a.play(), b.play()]).catch(() => {}); }
    else { a.pause(); b.pause(); b.currentTime = a.currentTime; }
  }

  async function open(rel) {
    let d;
    try { d = await api("api/compare?file=" + encodeURIComponent(rel)); }
    catch (e) { toast(`เทียบ Before/After ไม่ได้: ${e.message}`, 6000); return; }
    stop();
    const video = d.kind === "video";
    const el = (p) => video
      ? `<video muted playsinline loop preload="auto" src="${furl(p)}"></video>`
      : `<img alt="" src="${furl(p)}">`;
    $("#cmpBefore").innerHTML = el(d.before);
    $("#cmpAfter").innerHTML = el(d.after);
    $("#cmpStage").style.aspectRatio = d.after_size ? `${d.after_size[0]} / ${d.after_size[1]}` : "16 / 9";
    setText("#cmpInfo", `${sz(d.before_size)} → ${sz(d.after_size)}`);
    $("#cmpNames").innerHTML = `Before: <code>${esc(d.before.split("/").pop())}</code> · After: <code>${esc(d.after.split("/").pop())}</code>`;
    const dl = $("#cmpDlA"); dl.href = furl(d.after); dl.download = d.after.split("/").pop();
    $("#cmpPlay").hidden = !video;
    setText("#cmpPlay", "▶ เล่น");
    if (video) {
      C.vids = [$("#cmpAfter video"), $("#cmpBefore video")];
      const a = C.vids[0];
      a.onplay = () => setText("#cmpPlay", "⏸ หยุด");
      a.onpause = () => setText("#cmpPlay", "▶ เล่น");
      a.onseeked = () => { C.vids[1] && (C.vids[1].currentTime = a.currentTime); };
      sync();
    }
    setPos(50);
    openModal("#cmpModal");
  }

  // ลากบนภาพได้เลย (ไม่ต้องจับตัวเลื่อน)
  const stage = $("#cmpStage");
  let drag = false;
  const fromEvent = (e) => { const r = stage.getBoundingClientRect(); setPos(((e.clientX - r.left) / r.width) * 100); };
  stage.addEventListener("pointerdown", (e) => { drag = true; stage.setPointerCapture(e.pointerId); fromEvent(e); });
  stage.addEventListener("pointermove", (e) => { if (drag) fromEvent(e); });
  stage.addEventListener("pointerup", () => { drag = false; });
  $("#cmpPos").oninput = (e) => setPos(e.target.value);
  $("#cmpPlay").onclick = togglePlay;
  document.addEventListener("keydown", (e) => {
    if ($("#cmpModal").hidden) return;
    if (e.key === " " && !/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) { e.preventDefault(); togglePlay(); }
    else if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); setPos(Number($("#cmpPos").value) + (e.key === "ArrowLeft" ? -5 : 5)); }
  });
  // ปิดหน้าต่าง (✕ / คลิกนอกกรอบ / Esc) → หยุดและปล่อยไฟล์วิดีโอ
  new MutationObserver(() => { if ($("#cmpModal").hidden) stop(); }).observe($("#cmpModal"), { attributes: true, attributeFilter: ["hidden"] });

  // ---------------------------------------------------------------- ทางเข้า
  // ปุ่มใต้จอผลลัพธ์: แสดงเมื่อไฟล์บนจอเป็นผลอัพสเกล
  const stageBtn = $("#cmpStageBtn");
  const cur = () => { const f = RMB.currentOutput; return f ? [f.subfolder, f.filename].filter(Boolean).join("/") : ""; };
  new MutationObserver(() => { stageBtn.hidden = !isUp(cur()); }).observe($("#stagePath"), { childList: true, characterData: true, subtree: true });
  stageBtn.onclick = () => open(cur());

  RMB.compare = open;
  RMB.isUpscaled = isUp;
})();
