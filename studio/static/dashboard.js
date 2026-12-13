// RMB Video Studio · ไฟสถานะบน header, แถบ Telemetry ด้านล่าง และหน้า Dashboard
// ข้อมูลจริงทั้งหมดจาก /ws/live (ทุก 1 วินาที) หรือ /api/system-status (สำรอง) ไม่มีข้อมูลจำลอง
(function () {
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const RMB = window.RMB, T = (id, v) => RMB.setText(id, v);
  const fmtDur = (s) => {
    if (s == null || isNaN(s)) return "--:--:--";
    s = Math.max(0, Math.floor(s));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(x).padStart(2, "0")}`;
  };
  const fmtEta = (s) => s == null ? "–" : s < 60 ? `${Math.round(s)} วิ` : `${Math.floor(s / 60)} นาที ${Math.round(s % 60)} วิ`;
  const pct = (a, b) => (b ? Math.min(100, (100 * a) / b) : 0);
  const ledCls = (v) => (v >= 92 ? "bad" : v >= 75 ? "warn" : "ok");
  function setLed(el, cls) { if (typeof el === "string") el = $(el); const c = "led " + cls; if (el && el.className !== c) el.className = c; }
  function pill(id, cls, title) { const p = $(id); setLed(p.querySelector(".led"), cls); if (title && p.title !== title) p.title = title; }
  function meter(id, v) { const el = $(id); const w = v.toFixed(1) + "%"; if (el.style.width !== w) el.style.width = w; el.classList.toggle("hot", v >= 90); }
  const dashVisible = () => !$("#dashboard").hidden;

  // sparkline (SVG ล้วน)
  function spark(svg, series) {
    const W = 120, H = 32;
    const paths = series.map(({ data, color }) => {
      if (!data.length) return "";
      const n = Math.max(data.length, 2);
      const pts = data.map((v, i) => [(i * W) / (n - 1), H - 1 - (Math.min(100, Math.max(0, v)) / 100) * (H - 2)]);
      const line = pts.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1)).join(" ");
      return `<path d="${line} L${W} ${H} L0 ${H} Z" style="fill:${color}" opacity=".12"/><path d="${line}" fill="none" style="stroke:${color}" stroke-width="1.4" vector-effect="non-scaling-stroke"/>`;
    }).join("");
    svg.innerHTML = paths || `<line x1="0" y1="31" x2="120" y2="31" stroke="#8b93a8" stroke-dasharray="2 3" opacity=".5" vector-effect="non-scaling-stroke"/>`;
  }
  function defaultRate(gpuName) {
    const q = RMB.state?.quota?.cu_per_hour || {};
    const n = (gpuName || "").toUpperCase();
    if (n.includes("A100") && n.includes("80")) return q["A100-80GB"];
    for (const k of ["L4", "T4", "A100"]) if (n.includes(k) && q[k] != null) return q[k];
    return q.default ?? 1.71;
  }
  $("#cuRate").onchange = () => { localStorage.rmbCuRate = $("#cuRate").value; };

  let lastOk = 0, lastSpark = 0, lastSizesAt = 0, wasBusy = false;
  function tick(st) {
    if (!st) {
      if (Date.now() - lastOk > 5000) ["#pillGpu", "#pillComfy", "#pillDrive"].forEach((id) => pill(id, "bad", "Studio server ไม่ตอบ"));
      return;
    }
    lastOk = Date.now();
    const g = st.gpu || {}, sys = st.system || {}, d = st.drive || {}, c = st.comfy || {}, r = st.render || {};

    // ---- header pills
    pill("#pillGpu", g.available ? ledCls(pct(g.vram_used_gb, g.vram_total_gb)) : "bad", g.available ? `${g.name} · VRAM ${g.vram_used_gb}/${g.vram_total_gb} GB` : "ไม่พบ GPU (เลือก L4 ใน Runtime → Change runtime type)");
    T($("#pillGpu span"), g.available ? (g.name || "GPU").replace(/^NVIDIA\s+/, "").split(" ")[0] + " GPU" : "No GPU");
    pill("#pillComfy", c.online ? (c.ws ? (r.prompt_id ? "run" : "ok") : "warn") : "bad", c.online ? (c.ws ? "ComfyUI API ออนไลน์" : "ComfyUI ออนไลน์ แต่ WebSocket ยังไม่ต่อ") : "ComfyUI API ไม่ตอบ (รันขั้นที่ 4 ใหม่)");
    pill("#pillDrive", d.ok ? "ok" : d.mounted ? "warn" : "bad", d.ok ? `Drive ตอบใน ${d.latency_ms} ms` : d.mounted ? "Drive ตอบช้าหรือเขียนไม่ได้" : "ยังไม่ได้ mount Google Drive");
    let rs = $("#restartBtn");
    if (st.needs_restart && !rs) {
      rs = document.createElement("button");
      rs.id = "restartBtn"; rs.className = "pill btn restart"; rs.textContent = "⚠ รีสตาร์ท";
      rs.title = "โค้ดฝั่งเซิร์ฟเวอร์เปลี่ยนหลัง Sync ต้องรีสตาร์ท Studio เพื่อใช้โค้ดใหม่";
      rs.onclick = restart; $("#gitPull").after(rs);
    } else if (!st.needs_restart && rs) rs.remove();

    // ---- footer telemetry
    const cpu = sys.cpu_percent ?? 0, ram = sys.ram_percent ?? 0, vram = pct(g.vram_used_gb, g.vram_total_gb);
    setLed("#tCpuLed", ledCls(cpu)); meter("#tCpuBar", cpu); T("#tCpu", `${Math.round(cpu)}%`);
    setLed("#tRamLed", ledCls(ram)); meter("#tRamBar", ram); T("#tRam", `${sys.ram_used_gb ?? 0} / ${sys.ram_total_gb ?? 0} GB`);
    setLed("#tVramLed", g.available ? ledCls(vram) : "bad"); meter("#tVramBar", vram);
    T("#tVram", g.available ? `${g.vram_used_gb} / ${g.vram_total_gb} GB` : "ไม่มี GPU");
    T("#tGpu", g.available ? `${g.load}%` : "–"); T("#tTemp", g.temp_c != null ? `${g.temp_c}°C` : "--°C");
    const git = st.git || {};
    T("#tVer", `UI v${st.ui_version || "?"} · git ${git.commit || "–"}`);
    $("#tVer").title = git.commit ? `${git.commit} ${git.subject || ""} (${git.date || ""})` : "";
    T("#tUptime", "⏱ " + fmtDur(st.uptime_s));

    // ---- tunnel URL เปลี่ยน (cloudflared watchdog)
    if (st.tunnel_url && !location.href.startsWith(st.tunnel_url) && location.hostname.endsWith("trycloudflare.com")) {
      $("#banner").hidden = false;
      $("#banner").innerHTML = `ลิงก์ Studio เปลี่ยนแล้ว: <a href="${esc(st.tunnel_url)}">${esc(st.tunnel_url)}</a>`;
    }
    if (!dashVisible()) return;   // ไม่วาดการ์ด Dashboard ที่มองไม่เห็น

    T("#gName", g.available ? g.name : "ไม่พบ GPU");
    T("#gLoad", g.available ? `${g.load}%` : "–");
    T("#gVram", g.available ? `${g.vram_used_gb} / ${g.vram_total_gb} GB` : "– / – GB");
    T("#gTemp", g.temp_c != null ? `${g.temp_c}°C` : "–");
    gauge(vram);
    T("#rRam", `${sys.ram_used_gb} / ${sys.ram_total_gb} GB (${Math.round(ram)}%)`); meter("#rRamBar", ram);
    T("#rDisk", `ว่าง ${sys.disk_free_gb} / ${sys.disk_total_gb} GB`); meter("#rDiskBar", sys.disk_percent || 0);
    if (Date.now() - lastSpark >= 3000) {      // sparkline อัปเดตทุก 3 วินาที
      lastSpark = Date.now();
      const gh = st.gpu_history || [];
      spark($("#sparkGpu"), [{ data: gh.map((x) => x[1]), color: "var(--accent2)" }, { data: gh.map((x) => x[2]), color: "var(--accent)" }]);
      spark($("#sparkRam"), [{ data: (st.ram_history || []).map((x) => x[1]), color: "var(--accent2)" }]);
    }
    T("#dFree", d.free_gb != null ? String(d.free_gb) : "–"); T("#dTotal", d.total_gb != null ? String(d.total_gb) : "–");
    meter("#dBar", d.total_gb ? pct(d.total_gb - d.free_gb, d.total_gb) : 0);
    T("#qUptime", fmtDur(st.uptime_s));
    if (!$("#cuRate").value) $("#cuRate").value = localStorage.rmbCuRate || defaultRate(g.name);
    T("#qCu", st.uptime_s != null ? `≈ ${((st.uptime_s / 3600) * (Number($("#cuRate").value) || 0)).toFixed(2)} CU` : "–");
    if (d.sizes_at && d.sizes_at !== lastSizesAt) { lastSizesAt = d.sizes_at; loadDash(); }
    const busyNow = !!(r.prompt_id || r.job_id);
    if (wasBusy && !busyNow) setTimeout(loadDash, 1500);   // งานเพิ่งจบ: อัปเดตสถิติ + ผลงานล่าสุด
    wasBusy = busyNow;
    T("#qRun", String(c.queue?.running ?? 0)); T("#qPend", String(c.queue?.pending ?? 0));
    const active = !!(r.prompt_id || r.job_id);
    $("#renderIdle").hidden = active; $("#renderBox").hidden = !active;
    $("#interrupt").disabled = !active && !(c.queue?.running);
    if (active) {
      T("#dMode", { ref2va: "Ref2VA", fl2va: "FL2VA / T2V", image: "Image" }[r.mode] || (r.mode || "ComfyUI"));
      T("#dPreset", r.preset || "งานจาก ComfyUI โดยตรง");
      T("#dShot", r.shots ? `${r.shot} / ${r.shots}` : "–");
      T("#dNode", r.node_title || r.node || "–");
      T("#dSpeed", r.s_per_it ? (r.s_per_it >= 1 ? `${r.s_per_it.toFixed(2)} s/it` : `${(1 / r.s_per_it).toFixed(2)} it/s`) : "–");
      T("#dEta", fmtEta(r.eta_s)); T("#dStep", r.steps ? `${r.step} / ${r.steps}` : "–");
      $("#dStepBar").style.width = pct(r.step, r.steps) + "%";
      T("#dJob", r.job_progress != null ? `${r.job_progress}% ${r.detail ? "· " + r.detail : ""}` : "–");
      $("#dJobBar").style.width = (r.job_progress || 0) + "%";
    }
  }
  RMB.tickHandlers.push(tick);

  // ---- ComfyUI log บน Dashboard
  let dashLv = "all", lastLines = [];
  function renderLog(lines) {
    lastLines = lines || lastLines;
    if (!dashVisible()) return;
    const el = $("#dashLog"), stick = el.scrollTop + el.clientHeight >= el.scrollHeight - 24;
    const show = lastLines.filter((l) => dashLv === "all" || l[1] === "error" || (dashLv === "warn" && l[1] === "warn")).slice(-600);
    el.innerHTML = show.map((l) => `<span class="${l[1] === "error" ? "e" : l[1] === "warn" ? "w" : ""}">${esc(l[2])}</span>`).join("\n") || "&gt; ยังไม่มีบันทึก";
    if (stick) el.scrollTop = el.scrollHeight;
  }
  $$("#dashLogLevel button").forEach((b) => b.onclick = () => { dashLv = b.dataset.lv; $$("#dashLogLevel button").forEach((x) => x.classList.toggle("on", x === b)); renderLog(); });

  // ---- actions
  $("#interrupt").onclick = () => RMB.api("api/interrupt", {}).then(() => RMB.toast("ส่งคำสั่งหยุดแล้ว")).catch((e) => RMB.toast(e.message, 5000));
  $("#gitPull").onclick = async (e) => {
    const b = e.currentTarget; b.disabled = true; b.textContent = "⟳ กำลังดึง...";
    try {
      const r = await RMB.api("api/git-pull", {});
      await RMB.loadState();
      RMB.toast(r.changed?.length ? `อัปเดต ${r.changed.length} ไฟล์ (${r.git.commit})${r.needs_restart ? " · ต้องรีสตาร์ท Studio" : " · โหลด registry/workflow ใหม่แล้ว"}` : "โค้ดล่าสุดอยู่แล้ว", 6000);
    } catch (err) { RMB.toast("Sync ไม่สำเร็จ: " + err.message, 7000); }
    b.disabled = false; b.textContent = "⟳ Sync";
  };
  async function restart() {
    try {
      await RMB.api("api/restart", {});
      RMB.toast("กำลังรีสตาร์ท Studio... หน้าเว็บจะต่อใหม่เอง", 6000);
      setTimeout(() => location.reload(), 5000);
    } catch (e) { RMB.toast(e.message, 6000); }
  }
  $("#restartBtn2").onclick = restart;


  // ================================================================ Dashboard v2: gauge / donut / bars / gallery
  const SEGS = 24;
  $("#gGauge").innerHTML = Array.from({ length: SEGS }, (_, i) => `<i class="${i < SEGS * 0.6 ? "g" : i < SEGS * 0.85 ? "y" : "r"}"></i>`).join("");
  let lastLit = -1;
  function gauge(v) {
    const lit = Math.round((v / 100) * SEGS);
    if (lit === lastLit) return;
    lastLit = lit;
    $$("#gGauge i").forEach((el, i) => el.classList.toggle("on", i < lit));
    $("#gGauge").setAttribute("aria-valuenow", Math.round(v));
  }

  const FOLDER_LABEL = { "models/diffusion_models": "models/diffusion_models", "models/text_encoders": "models/text_encoders",
    "models/checkpoints": "models/checkpoints", "models (อื่น ๆ)": "models อื่น ๆ (LoRA, VAE, อัพสเกล)", outputs: "outputs", refmods: "refmods" };
  const SLOT = ["--s1", "--s2", "--s3", "--s4", "--s5", "--s6"];
  function arc(cx, cy, r, a0, a1) {
    const p = (a) => [cx + r * Math.sin(a), cy - r * Math.cos(a)];
    const [x0, y0] = p(a0), [x1, y1] = p(a1);
    return `M${x0.toFixed(2)} ${y0.toFixed(2)} A${r} ${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
  }
  function donut(folders) {
    const R = 78, SW = 22, cap = (SW / 2) / R, gap = 0.035;
    const total = folders.reduce((a, f) => a + f.gb, 0);
    T("#donutTotal", total ? (total >= 100 ? total.toFixed(0) : total.toFixed(1)) : "0");
    let html = `<circle cx="100" cy="100" r="${R}" fill="none" style="stroke:var(--gridl)" stroke-width="${SW}"/>`;
    let a = 0;
    folders.forEach((f, i) => {
      if (!total || f.gb <= 0) return;
      const span = (f.gb / total) * Math.PI * 2;
      const a0 = a + cap + gap / 2, a1 = a + span - cap - gap / 2;
      const title = `<title>${esc(FOLDER_LABEL[f.key] || f.key)}: ${f.gb.toFixed(2)} GB (${((100 * f.gb) / total).toFixed(1)}%)</title>`;
      if (a1 > a0) html += `<path d="${arc(100, 100, R, a0, a1)}" fill="none" style="stroke:var(${SLOT[i % SLOT.length]})" stroke-width="${SW}" stroke-linecap="round">${title}</path>`;
      else { const m = a + span / 2; html += `<circle cx="${(100 + R * Math.sin(m)).toFixed(2)}" cy="${(100 - R * Math.cos(m)).toFixed(2)}" r="${Math.max(2, SW / 2 - 4)}" style="fill:var(${SLOT[i % SLOT.length]})">${title}</circle>`; }
      a += span;
    });
    $("#donut").innerHTML = html;
    $("#donutLegend").innerHTML = folders.length ? folders.map((f, i) => {
      const extra = f.detail && Object.keys(f.detail).length ? ` title="${esc(Object.entries(f.detail).map(([k, v]) => `${k}: ${v} GB`).join(" · "))}"` : "";
      return `<tr${extra}><td><i style="background:var(${SLOT[i % SLOT.length]})"></i>${esc(FOLDER_LABEL[f.key] || f.key)}</td><td class="n">${f.gb.toFixed(2)} GB</td><td class="n muted">${total ? ((100 * f.gb) / total).toFixed(0) : 0}%</td></tr>`;
    }).join("") : '<tr><td class="muted">กำลังคำนวณขนาดโฟลเดอร์ (ครั้งแรกอาจใช้ 1–2 นาที)</td></tr>';
  }

  const fmtSec = (s) => s >= 3600 ? `${(s / 3600).toFixed(1)} ชม.` : s >= 60 ? `${Math.floor(s / 60)}m ${Math.round(s % 60)}s` : `${Math.round(s)}s`;
  function bars(svg, groups, key, color, fmt) {
    const W = 320, H = 190, L = 6, B = 34, TOP = 18, n = groups.length || 1;
    const max = Math.max(1, ...groups.map((g) => g[key]));
    const step = (W - L) / n, bw = Math.min(34, step * 0.56), h0 = H - B;
    let html = "";
    for (let k = 1; k <= 3; k++) { const y = h0 - ((h0 - TOP) * k) / 3; html += `<line x1="${L}" x2="${W}" y1="${y}" y2="${y}" style="stroke:var(--gridl)"/>`; }
    html += `<line x1="${L}" x2="${W}" y1="${h0}" y2="${h0}" style="stroke:var(--line2)"/>`;
    groups.forEach((g, i) => {
      const v = g[key], h = v > 0 ? Math.max(4, ((h0 - TOP) * v) / max) : 0;
      const x = L + step * i + (step - bw) / 2, y = h0 - h, r = Math.min(5, bw / 2, h);
      const tip = `<title>${esc(g.group)} · ${g.jobs} งานสำเร็จ${g.errors ? ` · ผิดพลาด ${g.errors}` : ""} · เฉลี่ย ${g.avg_render_s ? fmtSec(g.avg_render_s) : "–"}</title>`;
      if (h > 0) html += `<path class="bar" d="M${x} ${h0} V${y + r} Q${x} ${y} ${x + r} ${y} H${x + bw - r} Q${x + bw} ${y} ${x + bw} ${y + r} V${h0} Z" style="fill:${color}">${tip}</path>`;
      html += `<rect x="${L + step * i}" y="${TOP - 14}" width="${step}" height="${h0 - TOP + 14}" fill="transparent">${tip}</rect>`;
      html += `<text class="v" x="${x + bw / 2}" y="${y - 5}" text-anchor="middle">${v > 0 ? fmt(v) : "0"}</text>`;
      const [l1, ...rest] = g.group.split(" ");
      html += `<text x="${x + bw / 2}" y="${h0 + 14}" text-anchor="middle">${esc(l1)}</text><text x="${x + bw / 2}" y="${h0 + 26}" text-anchor="middle">${esc(rest.join(" "))}</text>`;
    });
    svg.innerHTML = html;
  }

  function gallery(items) {
    const box = $("#recentStrip");
    if (!items.length) { box.innerHTML = '<div class="empty" style="grid-column:1/-1">ยังไม่มีผลงานใน outputs/ กด 🚀 เรนเดอร์ ที่หน้า Studio</div>'; return; }
    const key = JSON.stringify(items.map((x) => [x.path, x.mtime, x.render_s]));
    if (box.dataset.key === key) return;
    box.dataset.key = key;
    box.innerHTML = items.map((it) => {
      const url = "api/outputs/" + it.path.split("/").map(encodeURIComponent).join("/");
      const name = it.path.split("/").pop();
      const media = it.kind === "video" ? `<video preload="metadata" muted playsinline src="${url}#t=0.5"></video><button class="play" title="เล่นพรีวิว">▶</button>`
        : `<img loading="lazy" src="${url}" alt="">`;
      const modeName = { ref2va: "Ref2VA", fl2va: "FL2VA", image: "Image" }[it.mode] || "";
      const badges = [it.group || modeName || (it.kind === "video" ? "วิดีโอ" : "ภาพนิ่ง"), it.full ? "FULL" : "", it.upscaled ? "UP" : ""].filter(Boolean)
        .map((b) => `<span class="badge">${esc(b)}</span>`).join("") + `<span class="badge dur">${it.kind === "video" ? (it.duration_s != null ? it.duration_s.toFixed(1) + "s" : "–") : name.split(".").pop().toUpperCase()}</span>`;
      return `<div class="ocard"><div class="thumb">${media}<div class="badges">${badges}</div></div>
        <div class="meta"><b title="${esc(it.path)}">${esc(name)}</b>
        <div class="row"><span class="muted">⏱ ${it.render_s ? "เรนเดอร์ " + fmtSec(it.render_s) : "ไม่มีข้อมูลเวลา"}</span></div>
        <div class="row"><span class="muted">${it.size_mb} MB · ${new Date(it.mtime * 1000).toLocaleString([], { dateStyle: "short", timeStyle: "short" })}</span><a href="${url}" download="${esc(name)}" title="ดาวน์โหลด">⬇</a></div></div></div>`;
    }).join("");
    box.querySelectorAll(".play").forEach((b) => b.onclick = () => {
      const v = b.parentElement.querySelector("video");
      box.querySelectorAll("video").forEach((o) => { if (o !== v && !o.paused) o.pause(); });
      v.muted = false; v.controls = true; v.play(); b.remove();
    });
  }

  function services(list) {
    $("#svcList").innerHTML = list.map((s) => `<li title="${esc(s.text)}"><i class="led ${s.state}"></i><b>${esc(s.name)}</b><small>${esc(s.text)}</small></li>`).join("");
  }

  let dashBusy = false, dashTimer = null;
  async function loadDash() {
    if (dashBusy || !dashVisible() || document.hidden) return;
    dashBusy = true;
    try {
      const d = await RMB.api("api/dashboard");
      services(d.services);
      donut(d.storage.folders || []);
      if (d.storage.sizes_at) T("#dAt", `อัปเดต ${new Date(d.storage.sizes_at * 1000).toLocaleTimeString([], { timeStyle: "short" })}`);
      const groups = d.stats.groups.filter((g, i) => i < 5 || g.jobs || g.errors).slice(0, 8);
      bars($("#barJobs"), groups, "jobs", "var(--s1)", (v) => String(v));
      bars($("#barTime"), groups, "avg_render_s", "var(--s3)", fmtSec);
      T("#statTotals", `${d.stats.total_jobs} งานสำเร็จ · ผิดพลาด ${d.stats.total_errors} · รวม ${fmtSec(d.stats.total_render_s)}`);
      gallery(d.recent);
    } catch (e) { T("#statTotals", "โหลดข้อมูลไม่สำเร็จ: " + e.message); }
    dashBusy = false;
  }
  function dashShown() { loadDash(); clearInterval(dashTimer); dashTimer = setInterval(loadDash, 15000); }
  $("#dRefresh").onclick = () => RMB.api("api/models-check?refresh=1").then(() => RMB.toast("กำลังคำนวณขนาดโฟลเดอร์ใหม่ (สักครู่)"));
  $("#recentRefresh").onclick = () => { $("#recentStrip").dataset.key = ""; loadDash(); };
  $$("details.fold").forEach((d) => d.addEventListener("toggle", () => { if (d.open && d.querySelector("#modelList") && !$("#modelList").children.length) loadModels(); if (d.open) renderLog(); }));

  async function loadModels(refresh) {
    const box = $("#modelList");
    box.innerHTML = '<div class="muted">กำลังตรวจไฟล์...</div>';
    try {
      const r = await RMB.api("api/models-check" + (refresh ? "?refresh=1" : ""));
      const cats = r.categories || {};
      box.innerHTML = r.bundles.map((b) => `<div class="mb"><div class="row"><b>${esc(b.label)}</b>
          <span class="tagr ${b.ready ? "ready" : "missing"}">${b.ready ? "Ready" : "Missing"}</span>
          ${b.ready ? "" : `<button class="sm" data-copy="${esc(b.key)}" title="คัดลอกชื่อ bundle ไปวางในช่อง EXTRA_BUNDLES ของขั้นที่ 3">📋 ${esc(b.key)}</button>`}</div>
          <div class="muted tiny">${esc(cats[b.category] || b.category || "")}</div>
          <ul>${b.files.map((f) => `<li class="${f.ready ? "ok" : "miss"}">${f.ready ? "✓" : "✗"} ${esc(f.folder)}/${esc(f.file)}${f.size_gb ? ` · ${f.size_gb} GB` : ""}</li>`).join("")}</ul></div>`).join("");
      box.querySelectorAll("[data-copy]").forEach((b) => b.onclick = () => RMB.copyText(b.dataset.copy).then(() => RMB.toast(`คัดลอก "${b.dataset.copy}" แล้ว วางในช่อง EXTRA_BUNDLES ของขั้นที่ 3`, 5000)));
    } catch (e) { box.innerHTML = `<div class="warn">ตรวจไม่สำเร็จ: ${esc(e.message)}</div>`; }
    refCards(RMB.state?.media?.images || []);
    renderLog();
  }
  function refCards(files) {
    $("#refCards").innerHTML = files.length
      ? files.map((f) => `<figure><img loading="lazy" src="api/refmods/${f.split("/").map(encodeURIComponent).join("/")}" alt=""><figcaption title="${esc(f)}">@${esc(f.split("/").pop().replace(/\.[^.]+$/, ""))}</figcaption></figure>`).join("")
      : '<div class="empty">โฟลเดอร์ refmods/ ยังว่าง วางภาพ Character Sheet ลงใน Google Drive หรืออัปโหลดจากหน้า Studio</div>';
  }
  $("#modelsRefresh").onclick = () => loadModels(true);
  window.RMBDash = { loadModels, refCards, renderLog, dashShown };
})();
