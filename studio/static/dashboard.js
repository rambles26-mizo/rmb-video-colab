// RMB Video Studio — Status Dashboard + แถบสถานะด้านบน
// ข้อมูลทั้งหมดมาจาก /ws/live (ทุก 1 วินาที) หรือ /api/system-status (สำรอง ทุก 2 วินาที) ไม่มีข้อมูลจำลอง
(function () {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const RMB = window.RMB;
  const fmtDur = (s) => {
    if (s == null || isNaN(s)) return "--:--:--";
    s = Math.max(0, Math.floor(s));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(x).padStart(2, "0")}`;
  };
  const fmtEta = (s) => s == null ? "–" : s < 60 ? `${Math.round(s)} วิ` : `${Math.floor(s / 60)} นาที ${Math.round(s % 60)} วิ`;
  const pct = (a, b) => (b ? Math.min(100, (100 * a) / b) : 0);
  const led = (id, cls, title) => { const p = $(id); p.querySelector(".led").className = "led " + cls; if (title) p.title = title; };
  const meter = (id, v) => { const el = $(id); el.style.width = v.toFixed(1) + "%"; el.classList.toggle("hot", v >= 90); };

  // ---------------------------------------------------------------- sparkline (SVG ล้วน)
  function spark(svg, series) {
    const W = 120, H = 32;
    const paths = series.map(({ data, color }) => {
      if (!data.length) return "";
      const n = Math.max(data.length, 2);
      const pts = data.map((v, i) => [(i * W) / (n - 1), H - 1 - (Math.min(100, Math.max(0, v)) / 100) * (H - 2)]);
      const line = pts.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1)).join(" ");
      const area = `${line} L${pts[pts.length - 1][0].toFixed(1)} ${H} L0 ${H} Z`;
      return `<path d="${area}" fill="${color}" opacity=".12"/><path d="${line}" fill="none" stroke="${color}" stroke-width="1.4" vector-effect="non-scaling-stroke"/>`;
    }).join("");
    svg.innerHTML = paths || `<line x1="0" y1="31" x2="120" y2="31" stroke="#8b93a8" stroke-dasharray="2 3" opacity=".5" vector-effect="non-scaling-stroke"/>`;
  }

  // ---------------------------------------------------------------- CU rate (ผู้ใช้ปรับได้ จำใน localStorage)
  function defaultRate(gpuName) {
    const q = RMB.state?.quota?.cu_per_hour || {};
    const n = (gpuName || "").toUpperCase();
    if (n.includes("A100") && n.includes("80")) return q["A100-80GB"];
    for (const k of ["L4", "T4", "A100"]) if (n.includes(k) && q[k] != null) return q[k];
    return q.default ?? 1.71;
  }
  $("#cuRate").onchange = () => { localStorage.rmbCuRate = $("#cuRate").value; };

  // ---------------------------------------------------------------- render one tick
  let lastOk = 0;
  function tick(st) {
    if (!st) {
      if (Date.now() - lastOk > 5000) ["#pillGpu", "#pillComfy", "#pillDrive"].forEach((id) => led(id, "bad", "Studio server ไม่ตอบ"));
      return;
    }
    lastOk = Date.now();
    const g = st.gpu || {}, sys = st.system || {}, d = st.drive || {}, c = st.comfy || {}, r = st.render || {};

    // ---- top bar
    led("#pillGpu", g.available ? "ok" : "bad", g.available ? `${g.name} · ${g.vram_used_gb}/${g.vram_total_gb} GB` : "ไม่พบ GPU (เลือก L4 ใน Runtime → Change runtime type)");
    $("#pillGpu span").textContent = g.available ? (g.name || "GPU").replace(/^NVIDIA\s+/, "").split(" ")[0] : "No GPU";
    led("#pillComfy", c.online ? (c.ws ? "ok" : "warn") : "bad", c.online ? (c.ws ? "ComfyUI API ออนไลน์" : "ComfyUI ออนไลน์ แต่ WebSocket ยังไม่ต่อ") : "ComfyUI API ไม่ตอบ (รันขั้นที่ 4 ใหม่)");
    led("#pillDrive", d.ok ? "ok" : d.mounted ? "warn" : "bad", d.ok ? `Drive ตอบใน ${d.latency_ms} ms` : d.mounted ? "Drive ตอบช้าหรือเขียนไม่ได้" : "ยังไม่ได้ mount Google Drive");
    $("#uptime").textContent = "⏱ " + fmtDur(st.uptime_s);
    const git = st.git || {};
    $("#gitInfo").textContent = git.commit ? `git ${git.commit} · ${(git.subject || "").slice(0, 38)}` : "git –";
    $("#gitInfo").title = git.commit ? `${git.commit} ${git.subject || ""} (${git.date || ""})` : "ไม่พบข้อมูล git";
    let rs = $("#restartBtn");
    if (st.needs_restart && !rs) {
      rs = document.createElement("button");
      rs.id = "restartBtn"; rs.className = "pill btn restart"; rs.textContent = "⚠ รีสตาร์ท Studio";
      rs.title = "โค้ดฝั่งเซิร์ฟเวอร์เปลี่ยนหลัง Sync ต้องรีสตาร์ทเพื่อใช้โค้ดใหม่";
      rs.onclick = restart;
      $("#gitPull").after(rs);
    } else if (!st.needs_restart && rs) rs.remove();

    // ---- GPU card
    $("#gVram").textContent = g.available ? `${g.vram_used_gb} / ${g.vram_total_gb}` : "–";
    $("#gName").textContent = g.available ? g.name : "ไม่พบ GPU";
    meter("#gVramBar", pct(g.vram_used_gb, g.vram_total_gb));
    $("#gLoad").textContent = g.available ? `${g.load}%` : "–";
    $("#gTemp").textContent = g.temp_c != null ? `${g.temp_c}°C` : "–";
    const gh = st.gpu_history || [];
    spark($("#sparkGpu"), [{ data: gh.map((x) => x[1]), color: "#2fd3b0" }, { data: gh.map((x) => x[2]), color: "#8b6cff" }]);

    // ---- RAM / disk card
    $("#rRam").textContent = `${sys.ram_used_gb} / ${sys.ram_total_gb} GB`;
    meter("#rRamBar", sys.ram_percent || 0);
    $("#rDisk").textContent = `ว่าง ${sys.disk_free_gb} / ${sys.disk_total_gb} GB`;
    meter("#rDiskBar", sys.disk_percent || 0);
    spark($("#sparkRam"), [{ data: (st.ram_history || []).map((x) => x[1]), color: "#2fd3b0" }]);

    // ---- Drive card
    $("#dFree").textContent = d.free_gb != null ? d.free_gb : "–";
    $("#dTotal").textContent = d.total_gb != null ? `จากทั้งหมด ${d.total_gb} GB` : (d.mounted ? "กำลังอ่านพื้นที่..." : "ยังไม่ได้ mount Drive");
    meter("#dBar", d.total_gb ? pct(d.total_gb - d.free_gb, d.total_gb) : 0);
    $("#dModels").textContent = d.models_gb != null ? `${d.models_gb} GB` : "…";
    $("#dOutputs").textContent = d.outputs_gb != null ? `${d.outputs_gb} GB` : "…";
    if (d.sizes_at) $("#dAt").firstChild.textContent = `ขนาดโฟลเดอร์อัปเดตเมื่อ ${new Date(d.sizes_at * 1000).toLocaleTimeString()} `;

    // ---- session & CU
    $("#qUptime").textContent = fmtDur(st.uptime_s);
    if (!$("#cuRate").value) $("#cuRate").value = localStorage.rmbCuRate || defaultRate(g.name);
    const rate = Number($("#cuRate").value) || 0;
    $("#qCu").textContent = st.uptime_s != null ? `≈ ${((st.uptime_s / 3600) * rate).toFixed(2)} CU` : "–";

    // ---- render & queue
    $("#qRun").textContent = c.queue?.running ?? 0;
    $("#qPend").textContent = c.queue?.pending ?? 0;
    const active = !!(r.prompt_id || r.job_id);
    $("#renderIdle").hidden = active;
    $("#renderBox").hidden = !active;
    $("#interrupt").disabled = !active && !(c.queue?.running);
    if (active) {
      const modeName = { ref2va: "Ref2VA", fl2va: "FL2VA / T2V", image: "Image" }[r.mode] || (r.mode || "ComfyUI");
      $("#rMode").textContent = modeName;
      $("#rPreset").textContent = r.preset || "งานจาก ComfyUI โดยตรง";
      $("#rPreset").title = r.preset || "";
      $("#rShot").textContent = r.shots ? `${r.shot} / ${r.shots}` : "–";
      $("#rNode").textContent = r.node_title || r.node || "–";
      $("#rNode").title = r.node_title || "";
      $("#rSpeed").textContent = r.s_per_it ? (r.s_per_it >= 1 ? `${r.s_per_it.toFixed(2)} s/it` : `${(1 / r.s_per_it).toFixed(2)} it/s`) : "–";
      $("#rEta").textContent = fmtEta(r.eta_s);
      $("#rStep").textContent = r.steps ? `${r.step} / ${r.steps}` : "–";
      $("#rStepBar").style.width = pct(r.step, r.steps) + "%";
      $("#rJob").textContent = r.job_progress != null ? `${r.job_progress}% ${r.detail ? "· " + r.detail : ""}` : "–";
      $("#rJobBar").style.width = (r.job_progress || 0) + "%";
    }

    // ---- tunnel URL banner (cloudflared เปลี่ยน URL หลัง watchdog รีสตาร์ท)
    if (st.tunnel_url && !location.href.startsWith(st.tunnel_url) && location.hostname.endsWith("trycloudflare.com")) {
      $("#banner").hidden = false;
      $("#banner").innerHTML = `ลิงก์ Studio เปลี่ยนแล้ว: <a href="${esc(st.tunnel_url)}">${esc(st.tunnel_url)}</a>`;
    }
  }
  RMB.tickHandlers.push(tick);

  // ---------------------------------------------------------------- actions
  $("#interrupt").onclick = async () => {
    try { await RMB.api("api/interrupt", {}); RMB.toast("ส่งคำสั่งหยุดแล้ว"); } catch (e) { RMB.toast(e.message, 5000); }
  };
  $("#gitPull").onclick = async (e) => {
    const b = e.currentTarget; b.disabled = true; b.textContent = "⟳ กำลังดึง...";
    try {
      const r = await RMB.api("api/git-pull", {});
      await RMB.loadState();
      RMB.toast(r.changed?.length ? `อัปเดต ${r.changed.length} ไฟล์ (${r.git.commit})${r.needs_restart ? " ต้องรีสตาร์ท Studio" : " โหลด registry/workflow ใหม่แล้ว"}` : "โค้ดล่าสุดอยู่แล้ว", 6000);
    } catch (err) { RMB.toast("Git Pull ไม่สำเร็จ: " + err.message, 7000); }
    b.disabled = false; b.textContent = "⟳ Sync";
  };
  async function restart() {
    try {
      await RMB.api("api/restart", {});
      RMB.toast("กำลังรีสตาร์ท Studio... หน้าเว็บจะต่อใหม่เอง", 6000);
      setTimeout(() => location.reload(), 5000);
    } catch (e) { RMB.toast(e.message, 6000); }
  }
  $("#dRefresh").onclick = () => RMB.api("api/models-check?refresh=1").then(() => RMB.toast("กำลังคำนวณขนาดโฟลเดอร์ใหม่"));

  // ---------------------------------------------------------------- Models & RefMods panel
  async function loadModels(refresh) {
    const box = $("#modelList");
    box.innerHTML = '<div class="muted">กำลังตรวจไฟล์...</div>';
    try {
      const r = await RMB.api("api/models-check" + (refresh ? "?refresh=1" : ""));
      const cats = r.categories || {};
      box.innerHTML = r.bundles.map((b) => `<div class="mb"><div class="row"><b>${esc(b.label)}</b>
          <span class="tag ${b.ready ? "ready" : "missing"}">${b.ready ? "Ready" : "Missing"}</span>
          ${b.ready ? "" : `<button data-copy="${esc(b.key)}" title="คัดลอกชื่อ bundle ไปวางในช่อง EXTRA_BUNDLES ของขั้นที่ 3">📋 ${esc(b.key)}</button>`}</div>
          <div class="muted tiny">${esc(cats[b.category] || b.category || "")}</div>
          <ul>${b.files.map((f) => `<li class="${f.ready ? "ok" : "miss"}">${f.ready ? "✓" : "✗"} ${esc(f.folder)}/${esc(f.file)}${f.size_gb ? ` · ${f.size_gb} GB` : ""}</li>`).join("")}</ul></div>`).join("");
      box.querySelectorAll("[data-copy]").forEach((b) => b.onclick = () => RMB.copyText(b.dataset.copy).then(() => RMB.toast(`คัดลอก "${b.dataset.copy}" แล้ว วางในช่อง EXTRA_BUNDLES ของขั้นที่ 3`, 5000)));
    } catch (e) { box.innerHTML = `<div class="warn">ตรวจไม่สำเร็จ: ${esc(e.message)}</div>`; }
    refCards(RMB.state?.refmods || []);
  }
  function refCards(files) {
    $("#refCards").innerHTML = files.length
      ? files.map((f) => `<figure><img loading="lazy" src="api/refmods/${f.split("/").map(encodeURIComponent).join("/")}" alt=""><figcaption title="${esc(f)}">@${esc(f.split("/").pop().replace(/\.[^.]+$/, ""))}</figcaption></figure>`).join("")
      : '<div class="empty">โฟลเดอร์ refmods/ ยังว่าง วางภาพ Character Sheet ลงใน Google Drive หรืออัปโหลดจากหน้า Studio</div>';
  }
  $("#modelsRefresh").onclick = () => loadModels(true);
  window.RMBDash = { loadModels, refCards };
})();
