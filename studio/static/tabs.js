// RMB Video Studio · v2.7 แท็บเต็มจอ + Pipeline Stepper + ไฟสถานะเล็กข้าง CU
// แท็บ: 🎬 สร้างงาน / 🎞 สตอรี่บอร์ด / ✨ เครื่องมือเสริม / 📁 คลังผลงาน / 📊 Dashboard (สลับได้ตลอดแม้มีงานรันอยู่)
"use strict";
(() => {
  // ------------------------------------------------------------------ ย้ายแถบเรนเดอร์ + คีย์ลัดตามแท็บ
  // แถบเรนเดอร์ (ปุ่ม 🚀, ความคืบหน้า, VRAM Guard) และคีย์ลัด Prompt ใช้ร่วมกันระหว่าง "สร้างงาน" กับ "สตอรี่บอร์ด"
  const rbar = $(".renderbar"), chips = $("#chips");
  function dock(v) {
    if (v === "story") {
      if (rbar.parentElement !== $("#sbRenderHome")) $("#sbRenderHome").appendChild(rbar);
      if (chips.parentElement !== $("#sbChipsHome")) $("#sbChipsHome").appendChild(chips);
    } else if (v === "studio") {
      if (rbar.previousElementSibling !== $(".stage-card")) $(".stage-card").after(rbar);
      const tb = $(".prompt-card .toolbar");
      if (chips.previousElementSibling !== tb) tb.after(chips);
    }
  }

  // ------------------------------------------------------------------ ✨ เครื่องมือเสริม: Upscale / C++ 3D
  let toolsSub = localStorage.rmbToolsSub || "up";
  function setToolsSub(k) {
    toolsSub = k === "c3" || (k === "pf" && $("#toolsPipe")) ? k : "up";
    localStorage.rmbToolsSub = toolsSub;
    $$("#toolsSeg button").forEach((b) => b.classList.toggle("on", b.dataset.sub === toolsSub));
    $("#toolsUp").hidden = toolsSub !== "up"; $("#cpp3dView").hidden = toolsSub !== "c3";
    if ($("#toolsPipe")) $("#toolsPipe").hidden = toolsSub !== "pf";   // ▶ Automate Flow (pipeline.js)
    document.body.dataset.sub = toolsSub;
    setText("#toolsNote", toolsSub === "up" ? "อัพสเกลไฟล์ที่มีอยู่โดยไม่เจนใหม่ · ใช้คิว GPU เดียวกับ ComfyUI"
      : toolsSub === "pf" ? "รันทั้งเรื่องในคลิกเดียว: ตัวร่าง → อนุมัติ → อัพสเกลรวด → รวม MP4 · ใช้คิว GPU เดียวกับงาน Manual"
      : "เรนเดอร์ฉาก 3 มิติด้วยโค้ด C++ (CPU คิวแยก ไม่แย่ง GPU)");
    if (document.body.dataset.view === "tools") ({ up: RMB.upscaleShown, c3: RMB.cpp3dShown, pf: RMB.pipelineShown }[toolsSub])?.();
  }
  RMB.toolsSub = setToolsSub;
  $$("#toolsSeg button").forEach((b) => b.onclick = () => setToolsSub(b.dataset.sub));

  // ------------------------------------------------------------------ 🎞 สรุปโปรเจกต์สตอรี่บอร์ด (แผงขวา)
  function storyPresets() {
    const all = RMB.state?.presets || [];
    const grp = [["ref2va", "Image Ref → Video (Ref2VA)"], ["fl2va", "Prompt / First-Last → Video"], ["image", "ภาพนิ่ง (หลายภาพ)"]];
    $("#sbPreset").innerHTML = grp.map(([m, label]) => {
      const list = all.filter((p) => p.mode === m);
      return list.length ? `<optgroup label="${esc(label)}">${list.map((p) => `<option value="${esc(p.key)}">${esc(p.label)}${p.missing.length ? " · ⚠ ขาดไฟล์" : ""}</option>`).join("")}</optgroup>` : "";
    }).join("");
    $("#sbPreset").value = RMB.curPreset().key || "";
  }
  $("#sbPreset").onchange = (e) => {
    const p = (RMB.state?.presets || []).find((x) => x.key === e.target.value);
    if (!p) return;
    S.mode = p.mode; S.presetByMode[p.mode] = p.key; S.inMode = "";
    RMB.applyUI(); RMB.save();
  };
  $("#sbToStudio").onclick = () => RMB.setView("studio");
  function storySummary() {
    if (!RMB.state) return;
    const live = S.shots.filter((x) => (x.prompt || "").trim());
    setText("#sbCount", `${live.length} ช็อต`);
    const n = $("#vtStoryN"); n.hidden = live.length < 2; setText(n, String(live.length));
    if (document.body.dataset.view !== "story") return;
    storyPresets();
    const p = RMB.curPreset();
    const wh = $("#resBadge").textContent;
    setText("#sbSize", `${wh} · ${S.aspect}`);
    setText("#sbDur", p.mode === "image" ? `${live.length} ภาพ` : `${live.reduce((a, x) => a + Number(x.seconds || 0), 0)} วิ`);
    const u = (RMB.state.upscalers || []).find((x) => x.key === S.upscale);
    setText("#sbUp", S.stage === "2" && p.mode !== "image" ? (u?.label || S.upscale) : "ปิด");
    const pics = S.pictures.filter((x) => x.file).length;
    setText("#sbRefs", p.refs ? `${pics} ภาพ${S.videos.length ? ` · ${S.videos.length} วิดีโอ` : ""}` : "โมเดลนี้ไม่รับภาพอ้างอิง");
  }
  RMB.onShots = storySummary;
  RMB.afterPresetTabs = storySummary;

  RMB.onView = (v, prev) => {
    dock(v);
    if (v === "story") { storySummary(); RMB.storyShown?.(); }
    if (v === "tools") setToolsSub(toolsSub);
    if (v === "gallery") RMB.galleryShown?.();
    if (v === "studio" && prev === "story") RMB.guardUpdate();
    window.scrollTo(0, 0);
  };

  // ------------------------------------------------------------------ Pipeline Stepper
  const P = { jobs: new Map(), shown: null };
  const PH = ["prepare", "shots", "render", "upscale", "save"];
  const PH_TH = { prepare: "เตรียมระบบ", shots: "สร้างภาพ/ช็อต", render: "เรนเดอร์วิดีโอ", upscale: "อัปสเกล", save: "บันทึก Drive" };
  const MODE_TH = { ref2va: "Ref2VA", fl2va: "FL2VA / T2V", image: "ภาพนิ่ง", v2v: "V2V", upscale: "อัพสเกล", cpp3d: "C++ 3D" };
  const fmt = (s) => s == null ? "--" : s >= 3600 ? `${Math.floor(s / 3600)}:${String(Math.floor(s % 3600 / 60)).padStart(2, "0")}:${String(Math.floor(s % 60)).padStart(2, "0")}` : fmtClock(s);
  const active = (j) => j && (j.status === "running" || j.status === "queued");

  function pick() {
    const list = [...P.jobs.values()];
    return list.filter((j) => j.status === "running").sort((a, b) => (a.mode === "cpp3d") - (b.mode === "cpp3d"))[0]
      || list.filter((j) => j.status === "queued")[0]
      || list.filter((j) => j.finished_at && Date.now() / 1000 - j.finished_at < 120).sort((a, b) => b.finished_at - a.finished_at)[0]
      || null;
  }
  function renderPipe() {
    const j = pick();
    P.shown = j;
    const on = !!j;
    document.body.classList.toggle("pipe-active", on);
    const skip = new Set(j?.phase_skip || []), done = new Set(j?.phase_done || []);
    const cur = j ? (j.status === "done" ? null : j.phase || "prepare") : null;
    $$("#pSteps li").forEach((li) => {
      const k = li.dataset.k;
      li.className = !j ? "" : skip.has(k) ? "skip" : j.status === "done" ? "done" : done.has(k) ? "done" : k === cur ? (j.status === "running" || j.status === "queued" ? "cur" : "fail") : "";
      li.title = skip.has(k) ? `${PH_TH[k]} · งานนี้ไม่มีขั้นนี้` : PH_TH[k];
    });
    const led = $("#pLed");
    if (!j) {
      led.className = "led"; setText("#pLabel", "พร้อม"); setText("#pDetail", "งานถัดไปจะแสดงขั้นตอนที่นี่ (ทุกแท็บ)");
      setText("#pPct", "–"); setText("#pEta", "--"); $("#pBar").style.width = "0"; $("#pOpen").hidden = true; return;
    }
    led.className = "led " + (active(j) ? "run" : j.status === "done" ? "ok" : "bad");
    const n = PH.indexOf(cur) + 1;
    setText("#pLabel", j.status === "queued" ? `รอคิว · ${MODE_TH[j.mode] || j.mode}`
      : j.status === "running" ? `ขั้นที่ ${n}/5 · ${PH_TH[cur] || "กำลังทำ"}`
      : j.status === "done" ? "✅ เสร็จครบทุกขั้น" : `❌ ${j.status === "cancelled" ? "หยุดแล้ว" : "ไม่ผ่าน"}${cur ? ` ที่ขั้น ${PH_TH[cur]}` : ""}`);
    setText("#pDetail", `${j.name.replace(/_\d{8}_\d{6}$/, "")} · ${j.status === "error" ? (j.error || "") : (j.detail || j.preset_label || "")}`);
    const pct = j.status === "done" ? 100 : Math.round(j.progress || 0);
    setText("#pPct", `${pct}%`); $("#pBar").style.width = pct + "%";
    $("#pBar").classList.toggle("err", j.status === "error");
    setText("#pEta", active(j) ? fmt(j.eta_s) : j.started_at && j.finished_at ? `ใช้ ${fmt(j.finished_at - j.started_at)}` : "--");
    $("#pOpen").hidden = false;
  }
  RMB.onJob = (j) => {
    if (!j?.id) return;
    const old = P.jobs.get(j.id);
    if (old && old.status === j.status && old.progress === j.progress && old.phase === j.phase && old.detail === j.detail) return;
    P.jobs.set(j.id, j);
    if (P.jobs.size > 12) P.jobs.delete(P.jobs.keys().next().value);
    renderPipe();
    if (old && active(old) && !active(j)) RMB.galleryDirty?.();
  };
  setInterval(renderPipe, 5000);   // ซ่อนสถานะ "เสร็จ" หลัง 2 นาที
  $("#pOpen").onclick = () => {
    const j = P.shown; if (!j) return;
    if (j.mode === "cpp3d") { RMB.setView("tools"); setToolsSub("c3"); return; }
    if (j.mode === "upscale") { RMB.setView("tools"); setToolsSub("up"); }
    else RMB.setView(RMB.queue && RMB.queue.id === j.id ? "story" : "studio");
    if (RMB.job?.id !== j.id) api(`api/jobs/${j.id}`).then((x) => { watchJob(j.id); RMB._resKey = null; renderJob(x); }).catch(() => {});
  };
  // งานเก่าที่ยังรันอยู่ (เช่น เปิดหน้าใหม่ระหว่างเรนเดอร์ หรือ C++ 3D ในคิว CPU)
  api("api/jobs").then((list) => list.filter(active).forEach((j) => api(`api/jobs/${j.id}`).then(RMB.onJob).catch(() => {}))).catch(() => {});
  RMB.tickHandlers.push((st) => {
    const b = st?.busy;
    if (b?.rendering && st.render?.job_id && !P.jobs.has(st.render.job_id) && !P._f) {
      P._f = 1; api(`api/jobs/${st.render.job_id}`).then(RMB.onJob).catch(() => {}).finally(() => (P._f = 0));
    }
  });
  renderPipe();

  // ------------------------------------------------------------------ มือถือ: header หลายบรรทัด สูงไม่คงที่ → วัดจริงแล้วตั้ง --hdr
  const top = $(".topbar"), mq = matchMedia("(max-width: 860px)");
  const fitHdr = () => {
    if (mq.matches) document.documentElement.style.setProperty("--hdr", `${Math.ceil(top.getBoundingClientRect().height)}px`);
    else document.documentElement.style.removeProperty("--hdr");
  };
  new ResizeObserver(fitHdr).observe(top); mq.addEventListener?.("change", fitHdr); fitHdr();

  // ------------------------------------------------------------------ ไฟสถานะ AutoFlow
  // Studio ↔ Apps Script (State Broker) ↔ n8n ↔ LINE OA · เทา = ยังไม่ได้ตั้งค่า, เขียว = ตรวจผ่าน, ส้ม = กำลังตรวจ/ต้องตั้งสิทธิ์, แดง = error/timeout
  const autoLed = (a) => {
    const el = $("#pillAuto");
    if (!el) return;
    const cls = !a || a.state === "unset" ? "" : a.state === "ok" ? "ok" : a.state === "warn" ? "warn" : "bad";
    $(".led", el).className = "led " + cls;
    el.dataset.tip = `AutoFlow · ${a?.text || "ยังไม่ได้ตั้งค่า"}${a?.configured ? " · คลิกเพื่อตรวจใหม่" : ""}`;
    el.classList.toggle("clickable", !!a?.configured);
  };
  RMB.tickHandlers.push((st) => st && autoLed(st.autoflow));
  $("#pillAuto")?.addEventListener("click", async () => {
    const a = RMB.status?.autoflow;
    if (!a?.configured) { toast("AutoFlow ยังไม่ได้ตั้งค่า: ใส่ RMB_BROKER_URL หรือ RMB_WEBHOOK_URL ใน Colab Secrets แล้วรีสตาร์ท Studio"); return; }
    $(".led", $("#pillAuto")).className = "led warn";
    try {
      const r = await api("api/autoflow/check", {});
      autoLed(r);
      toast(`AutoFlow · ${r.text}`, 5000);
    } catch (e) { toast(`ตรวจ AutoFlow ไม่ได้: ${e.message}`); }
  });
})();
