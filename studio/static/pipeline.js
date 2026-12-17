/* ▶ Automate Flow (One-Click Pipeline) · PR C
   แท็บย่อยใน ✨ เครื่องมือเสริม: เลือก job_manifest.json (จาก Drive หรือไฟล์ในเครื่อง) → สลับโหมด local_auto / cross_colab
   → สวิตช์ auto_approve → ▶ Run Full Pipeline แล้วดูแถบความคืบหน้ารายช็อต / อนุมัติตัวร่าง / หยุด
   คุยกับหลังบ้านผ่าน /api/pipeline/* (PR B) เท่านั้น · ไม่แตะ id / ฟังก์ชันเดิมของหน้า Studio */
"use strict";
(() => {
  const root = $("#toolsPipe");
  if (!root) return;
  const STATES = ["pending", "draft_running", "draft_done", "approved", "upscaling", "upscaled", "failed"];
  const ST_TH = { pending: "รอ", draft_running: "กำลังวาดร่าง", draft_done: "รออนุมัติ", approved: "อนุมัติแล้ว",
    upscaling: "กำลังอัพสเกล", upscaled: "เสร็จ", failed: "ล้ม" };
  const PIPE_TH = { queued: "รอเริ่ม", importing: "ตรวจไฟล์อ้างอิง", drafting: "วาดตัวร่าง", awaiting_approval: "รออนุมัติ",
    upscaling: "อัพสเกลรวด", concatenating: "รวม MP4", done: "เสร็จแล้ว", failed: "ล้มเหลว", cancelled: "หยุดแล้ว",
    invalid: "ไฟล์เสีย", draft: "ยังไม่บันทึก" };
  const P = { list: [], sel: null, data: null, local: null, timer: null, busy: false };
  const url = (rel) => "api/outputs/" + String(rel).split("/").map(encodeURIComponent).join("/");

  function msg(text, kind = "ok") {
    const el = $("#pfMsg");
    el.hidden = !text; el.className = `guard ${kind}`; el.innerHTML = text || "";
  }

  // ------------------------------------------------------------------ รายการ pipeline บน Drive
  async function loadList() {
    try {
      const d = await api("api/pipeline");
      P.list = d.pipelines || [];
      paintRoot(d.root ? `${d.root}/_System/pipelines/` : "");
    } catch (e) { P.list = []; paintRoot("", "โหลดรายการไม่ได้: " + e.message); }
    paintList();
  }
  // แถวท้ายการ์ดอัปโหลด: พาธเต็มอยู่ใน title / ปุ่มคัดลอก · ข้อความบนจอย่อเหลือส่วนท้าย
  const REL = "_System/pipelines/<pipeline_id>/";
  function paintRoot(full, err) {
    P.root = full;
    const el = $("#pfRoot");
    el.classList.toggle("err", !!err);
    // พาธเต็มบนจอ: ล้นแล้วตัดด้านซ้าย (.pf-path = rtl + LRM) ส่วนท้าย _System/pipelines/ จึงเห็นเสมอ · เต็มอยู่ใน title + ทูลทิป ⓘ
    el.textContent = err || `\u200E${full || REL}\u200E`;
    el.title = err || (full ? `${full}<pipeline_id>/job_manifest.json` : `${REL}job_manifest.json`);
    $("#pfDrop").closest(".pf-up").querySelector(".pf-info").dataset.tip = "ไฟล์ job_manifest.json ตาม schema 1.0\n"
      + `บันทึกลง ${full || "_System/pipelines/"}<pipeline_id>/\nกด ▶ Run Full Pipeline เพื่อบันทึกลง Drive`;
  }
  function paintList() {
    setText("#pfCount", String(P.list.length));
    const items = P.list.map((p) => {
      const pr = p.progress || {}, n = pr.total || 0, fin = (pr.states || {}).upscaled || 0;
      return `<button class="pf-item${P.sel === p.pipeline_id && !P.local ? " on" : ""}" data-id="${esc(p.pipeline_id)}">
        <b>${esc(p.title || p.pipeline_id)}</b><span class="pf-st" data-st="${esc(p.status)}">${p.running ? "● " : ""}${esc(PIPE_TH[p.status] || p.status)}</span>
        <small class="muted">${esc(p.pipeline_id)} · ${esc(p.mode || "")}${n ? ` · ${fin}/${n} ช็อต` : ""}</small></button>`;
    });
    $("#pfList").innerHTML = items.join("") || '<div class="muted small">ยังไม่มี pipeline · เลือกไฟล์ manifest ด้านล่างเพื่อสร้าง</div>';
    $$("#pfList .pf-item").forEach((b) => b.onclick = () => select(b.dataset.id));
  }

  // ------------------------------------------------------------------ เลือก / แสดงผล
  async function select(pid, keepMsg = false) {
    P.local = null; P.sel = pid;
    if (!keepMsg) { msg(""); $("#pfMsg").dataset.keep = ""; }
    try { P.data = await api(`api/pipeline/${encodeURIComponent(pid)}`); }
    catch (e) { P.data = null; msg(esc(e.message), "warn"); }
    paintList(); paint(); schedule();
  }

  function view() {
    // คืน {m, running, progress} ของสิ่งที่เลือก (manifest ในเครื่องที่ยังไม่บันทึก หรือจาก Drive)
    if (P.local) {
      const m = P.local, ids = (m.shots || []).map((s) => s.shot_id);
      return { m, running: false, local: true,
        states: Object.fromEntries(ids.map((id) => [id, { state: "pending" }])) };
    }
    if (!P.data) return null;
    return { m: P.data.manifest, running: P.data.running, local: false, states: P.data.manifest.checkpoints.shots };
  }

  function paint() {
    const v = view();
    $("#pfRun").disabled = !v || v.running || P.busy;
    $("#pfCancel").hidden = !(v && v.running);
    if (!v) {
      setText("#pfTitle", "ยังไม่ได้เลือก pipeline"); setText("#pfMeta", ""); setText("#pfStatus", "-");
      $("#pfStatus").dataset.st = ""; $("#pfBar").innerHTML = ""; $("#pfShots").innerHTML = "";
      $("#pfApproveAll").hidden = true; $("#pfFinal").hidden = true;
      $$("#pfMode button").forEach((b) => { b.classList.remove("on"); b.disabled = true; });
      $("#pfAuto").disabled = true;
      return;
    }
    const m = v.m, o = m.options || {};
    const st = v.local ? "draft" : m.status;
    setText("#pfTitle", m.title || m.pipeline_id);
    setText("#pfStatus", (v.running ? "● " : "") + (PIPE_TH[st] || st));
    $("#pfStatus").dataset.st = st;
    const shots = [...(m.shots || [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    const secs = shots.reduce((t, s) => t + Number(s.duration_sec || 6), 0);
    setText("#pfMeta", `${m.pipeline_id} · ${shots.length} ช็อต · ${secs} วินาที · ${o.preset || "h3_ref2va_singularity_turbo"} · `
      + `ตัวร่าง ${o.resolution || ({ "9:16": "480x864", "21:9": "960x416" }[o.aspect_ratio] || "864x480")} · อัพสเกล ${o.upscaler || "smart"}`
      + (v.local ? " · ยังไม่บันทึกลง Drive" : ""));
    const mode = m.mode || "local_auto";
    $$("#pfMode button").forEach((b) => {
      b.classList.toggle("on", b.dataset.m === mode); b.setAttribute("aria-checked", String(b.dataset.m === mode));
      b.disabled = v.running;
    });
    $("#pfAuto").checked = !!o.auto_approve; $("#pfAuto").disabled = v.running;

    $("#pfBar").innerHTML = shots.map((s) => {
      const c = v.states[s.shot_id] || { state: "pending" };
      return `<i data-st="${esc(c.state)}" style="flex:${Number(s.duration_sec || 6)}" title="${esc(s.shot_id)} · ${esc(ST_TH[c.state] || c.state)}"></i>`;
    }).join("");
    $("#pfShots").innerHTML = shots.map((s) => {
      const c = v.states[s.shot_id] || { state: "pending" };
      const file = c.upscaled_path || c.draft_path;
      const act = !v.local && !v.running && c.state === "draft_done"
        ? `<button class="sm" data-a="approve" data-s="${esc(s.shot_id)}" title="อนุมัติตัวร่างนี้">✅</button>
           <button class="sm" data-a="reject" data-s="${esc(s.shot_id)}" title="ส่งกลับไปวาดตัวร่างใหม่">🔄</button>` : "";
      return `<div class="pf-shot" data-st="${esc(c.state)}" data-shot="${esc(s.shot_id)}">
        <span class="pf-sid">${esc(s.shot_id)}</span><span class="pf-dot"></span>
        <span class="pf-sst">${esc(ST_TH[c.state] || c.state)}</span>
        <span class="pf-prompt" title="${esc(s.prompt)}">${esc(s.prompt)}</span>
        ${c.error ? `<span class="pf-err" title="${esc(c.error)}">⚠ ${esc(String(c.error).slice(0, 80))}</span>` : ""}
        ${file ? `<a class="sm btnlike" href="${url(file)}" target="_blank" rel="noopener" title="${esc(file)}">▶</a>` : ""}${act}</div>`;
    }).join("");
    $$("#pfShots button[data-a]").forEach((b) => b.onclick = () => review(b.dataset.a, [b.dataset.s], false));
    const waiting = !v.local && !v.running && Object.values(v.states).some((c) => c.state === "draft_done");
    $("#pfApproveAll").hidden = !waiting;
    const fin = !v.local && m.checkpoints && m.checkpoints.concat_done && m.checkpoints.final_path;
    $("#pfFinal").hidden = !fin;
    if (fin) $("#pfFinal").href = url(m.checkpoints.final_path);
    if (!v.local && m.status === "awaiting_approval" && !v.running && !$("#pfMsg").dataset.keep)
      msg("ตัวร่างครบแล้ว ตรวจแล้วกด ✅ ทีละช็อต หรือ ✅ อนุมัติทั้งหมด เพื่ออัพสเกลรวดและรวม MP4", "ok");
    if (fin && !v.running && P.doneShown !== m.pipeline_id + m.updated_at) {
      P.doneShown = m.pipeline_id + m.updated_at;
      msg(`🎬 เสร็จแล้ว · outputs/${esc(m.checkpoints.final_path)}`, "ok");
    }
  }

  // ------------------------------------------------------------------ วนอ่านสถานะ (เฉพาะตอนแท็บนี้เปิดอยู่)
  function shown() { return document.body.dataset.view === "tools" && document.body.dataset.sub === "pf"; }
  function schedule() {
    clearTimeout(P.timer);
    if (!shown()) return;
    const fast = (P.data && P.data.running) || P.list.some((p) => p.running);
    P.timer = setTimeout(tick, fast ? 2000 : 10000);
  }
  async function tick() {
    if (!shown()) return;
    await loadList();
    if (P.sel && !P.local) {
      try { P.data = await api(`api/pipeline/${encodeURIComponent(P.sel)}`); paint(); } catch (_) { /* ชั่วคราว */ }
    }
    schedule();
  }

  // ------------------------------------------------------------------ เลือกไฟล์ manifest ในเครื่อง
  async function loadFile(f) {
    if (!f) return;
    let m;
    try { m = JSON.parse(await f.text()); }
    catch (err) { msg(`อ่าน ${esc(f.name)} ไม่ได้: JSON เสีย (${esc(err.message)})`, "warn"); return; }
    if (!m || typeof m !== "object" || !Array.isArray(m.shots) || !m.pipeline_id) {
      msg(`${esc(f.name)} ไม่ใช่ job_manifest.json (ต้องมี pipeline_id และ shots[])`, "warn"); return;
    }
    if (P.list.some((p) => p.pipeline_id === m.pipeline_id)) {
      msg(`มี pipeline <b>${esc(m.pipeline_id)}</b> บน Drive อยู่แล้ว จึงเปิดตัวเดิมให้ (เปลี่ยน pipeline_id ในไฟล์ถ้าต้องการสร้างใหม่)`, "warn");
      await select(m.pipeline_id, true); return;
    }
    m.mode = m.mode || "local_auto";
    m.options = m.options || {};
    P.local = m; P.sel = null; P.data = null;
    msg(`โหลด <b>${esc(f.name)}</b> แล้ว · ตั้งโหมด / auto_approve แล้วกด ▶ Run Full Pipeline เพื่อบันทึกลง Drive และเริ่มรัน`, "ok");
    paintList(); paint();
  }
  $("#pfFile").onchange = (e) => {
    const f = e.target.files[0];
    e.target.value = "";
    loadFile(f);
  };
  // ลากไฟล์มาวาง (.drag = ขอบเรืองม่วง/น้ำเงิน) · Enter / Space บนการ์ด = เปิดตัวเลือกไฟล์
  const drop = $("#pfDrop");
  const HINT = $("#pfUpHint").textContent;
  function dragOn(on) {
    drop.classList.toggle("drag", on);
    $("#pfUpHint").textContent = on ? "ปล่อยเพื่อโหลดไฟล์" : HINT;
  }
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
  ["dragenter", "dragover"].forEach((t) => drop.addEventListener(t, (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); e.dataTransfer.dropEffect = "copy"; dragOn(true);
  }));
  drop.addEventListener("dragleave", (e) => { if (!drop.contains(e.relatedTarget)) dragOn(false); });
  drop.addEventListener("drop", (e) => {
    e.preventDefault(); dragOn(false);
    const files = [...(e.dataTransfer?.files || [])];
    loadFile(files[0]);
  });
  drop.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); $("#pfFile").click(); }
  });
  $("#pfCopyRoot").onclick = () => {
    const p = P.root ? `${P.root}<pipeline_id>/` : REL;
    RMB.copyText(p).then(() => toast("คัดลอกพาธที่เก็บแล้ว"));
  };

  // ------------------------------------------------------------------ โหมด / auto_approve
  async function setOptions(patch) {
    if (P.local) {
      if (patch.mode) P.local.mode = patch.mode;
      if ("auto_approve" in patch) P.local.options.auto_approve = patch.auto_approve;
      paint(); return;
    }
    if (!P.sel) return;
    try {
      const d = await api(`api/pipeline/${encodeURIComponent(P.sel)}/options`, patch);
      P.data = { ...P.data, manifest: d.manifest };
      toast(patch.mode ? `โหมด: ${patch.mode}` : `auto_approve: ${patch.auto_approve ? "เปิด" : "ปิด"}`);
      loadList();
    } catch (e) { msg(esc(e.message), "warn"); }
    paint();
  }
  $$("#pfMode button").forEach((b) => b.onclick = () => setOptions({ mode: b.dataset.m }));
  $("#pfAuto").onchange = (e) => setOptions({ auto_approve: e.target.checked });

  // ------------------------------------------------------------------ ปุ่มสั่งงาน
  async function busy(fn) {
    P.busy = true; paint();
    try { await fn(); } finally { P.busy = false; }
    await loadList();
    if (P.sel) await select(P.sel, true); else paint();
  }
  $("#pfRun").onclick = () => busy(async () => {
    $("#pfMsg").dataset.keep = "";
    if (P.local) {
      try {
        const d = await api("api/pipeline?run=1", P.local);
        P.sel = d.manifest.pipeline_id; P.local = null;
        msg(`▶ เริ่มรัน <b>${esc(P.sel)}</b> แล้ว (บันทึก job_manifest.json ลง Drive)`, "ok");
      } catch (e) { msg(`บันทึกไม่ได้: ${esc(e.message)}`, "warn"); }
      return;
    }
    try {
      await api(`api/pipeline/${encodeURIComponent(P.sel)}/run`, {});
      msg("▶ เริ่มรัน (ทำต่อจาก checkpoint เดิม ช็อตที่เสร็จแล้วไม่เรนเดอร์ซ้ำ)", "ok");
    } catch (e) { msg(esc(e.message), "warn"); }
  });
  $("#pfCancel").onclick = () => busy(async () => {
    await api(`api/pipeline/${encodeURIComponent(P.sel)}/cancel`, {});
    msg("⏹ สั่งหยุดแล้ว ช็อตที่ค้างจะกลับเป็น รอ (กด ▶ เพื่อทำต่อ)", "ok");
  });
  async function review(action, shots, cont) {
    await busy(async () => {
      try {
        const d = await api(`api/pipeline/${encodeURIComponent(P.sel)}/${action}`, { shots, continue: cont });
        msg(action === "approve" ? `✅ อนุมัติ ${d.shots.length} ช็อต${d.running ? " · กำลังอัพสเกลรวดและรวม MP4" : ""}`
          : `🔄 ส่ง ${d.shots.join(", ")} กลับไปวาดใหม่ · กด ▶ Run Full Pipeline เมื่อพร้อม`, "ok");
        $("#pfMsg").dataset.keep = "1";
      } catch (e) { msg(esc(e.message), "warn"); }
    });
  }
  $("#pfApproveAll").onclick = () => review("approve", undefined, true);
  $("#pfRefresh").onclick = () => tick();

  RMB.pipelineShown = async () => { await loadList(); if (P.sel && !P.local) await select(P.sel); else paint(); schedule(); };
  RMB.pipeline = P;   // ไว้ดีบัก / เทสต์
  paint();
})();
