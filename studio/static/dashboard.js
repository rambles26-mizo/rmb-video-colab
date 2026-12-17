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
  function pill(id, cls, tip) { const p = $(id); setLed(p.querySelector(".led"), cls); if (tip && p.dataset.tip !== tip) p.dataset.tip = tip; }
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
  const fmtHours = (h) => h >= 48 ? `${(h / 24).toFixed(1)} วัน` : h >= 1 ? `${Math.floor(h)} ชม. ${Math.round((h % 1) * 60)} น.` : `${Math.round(h * 60)} นาที`;

  let lastOk = 0, lastSpark = 0, lastSizesAt = 0, wasBusy = false;
  function tick(st) {
    if (!st) {
      if (Date.now() - lastOk > 5000) ["#pillGpu", "#pillComfy", "#pillDrive", "#pillGemini"].forEach((id) => pill(id, "bad", "Studio server ไม่ตอบ"));
      return;
    }
    lastOk = Date.now();
    const g = st.gpu || {}, sys = st.system || {}, d = st.drive || {}, c = st.comfy || {}, r = st.render || {};

    // ---- header pills
    pill("#pillGpu", g.available ? ledCls(pct(g.vram_used_gb, g.vram_total_gb)) : "bad", g.available ? `${g.name} · VRAM ${g.vram_used_gb}/${g.vram_total_gb} GB` : "ไม่พบ GPU (เลือก L4 ใน Runtime → Change runtime type)");
    T($("#pillGpu span"), g.available ? (st.cu?.gpu_key && st.cu.gpu_key !== "default" ? st.cu.gpu_key : (g.name || "GPU").replace(/^(NVIDIA|Tesla)\s+/, "").split(" ")[0]) : "No GPU");
    const gm = st.gemini || {};
    // ไม่มีคีย์ = ไฟเทา (ปิดไว้ ไม่ใช่ error) · มีคีย์แต่ยังไม่ได้ตรวจ = ส้ม · ตรวจผ่าน = เขียว · คีย์ผิด/รุ่นใช้ไม่ได้ = แดง
    pill("#pillGemini", { ok: "ok", warn: "warn", off: "", bad: "bad" }[gm.state] ?? "warn",
      `Gemini API · ${gm.state === "off" ? "ปิด: ไม่มี GEMINI_API_KEY ใน Colab Secrets (ปุ่มแปลไทยใช้ Google Translate แทน)" : gm.text || "–"}`);
    pill("#pillComfy", c.online ? (c.ws ? (r.prompt_id ? "run" : "ok") : "warn") : "bad", c.online ? (c.ws ? "ComfyUI API ออนไลน์" : "ComfyUI ออนไลน์ แต่ WebSocket ยังไม่ต่อ") : "ComfyUI API ไม่ตอบ (รันขั้นที่ 4 ใหม่)");
    pill("#pillDrive", d.ok ? "ok" : d.mounted ? "warn" : "bad", d.ok ? `Google Drive · /content/drive/MyDrive\nตอบใน ${d.latency_ms} ms · ว่าง ${d.free_gb ?? "?"} GB` : d.mounted ? "Drive ตอบช้าหรือเขียนไม่ได้" : "ยังไม่ได้ mount Google Drive");
    hud.status = st; hud.at = performance.now();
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

    T("#gName", g.available ? g.name.replace(/^NVIDIA\s+/, "") : "ไม่พบ GPU");
    T("#gLoad", g.available ? `${g.load}%` : "–");
    T("#gVram", g.available ? `${g.vram_used_gb} / ${g.vram_total_gb} GB` : "– / – GB");
    T("#gTemp", g.temp_c != null ? `GPU ${g.temp_c}°C` : "");
    gauge(vram);
    T("#rRam", `${sys.ram_used_gb} / ${sys.ram_total_gb} GB`); meter("#rRamBar", ram);
    T("#rDisk", `ว่าง ${sys.disk_free_gb} / ${sys.disk_total_gb} GB`); meter("#rDiskBar", sys.disk_percent || 0);
    if (Date.now() - lastSpark >= 3000) {      // sparkline อัปเดตทุก 3 วินาที
      lastSpark = Date.now();
      const gh = st.gpu_history || [];
      spark($("#sparkGpu"), [{ data: gh.map((x) => x[1]), color: "var(--accent2)" }, { data: gh.map((x) => x[2]), color: "var(--accent)" }]);
    }
    T("#dFree", d.free_gb != null ? String(d.free_gb) : "–"); T("#dTotal", d.total_gb != null ? String(d.total_gb) : "–");
    meter("#dBar", d.total_gb ? pct(d.total_gb - d.free_gb, d.total_gb) : 0);
    T("#qUptime", fmtDur(st.uptime_s));
    const cu = st.cu || {};
    T("#burnCu", cu.session_cu != null ? cu.session_cu.toFixed(2) : "–");
    T("#burnRate", cu.rate != null ? `${cu.rate} CU/ชม.` : "–"); T("#burnGpu", cu.gpu_key || "–");
    T("#burnLeft", cu.rate ? fmtHours(Math.max(0, cu.balance) / cu.rate) : "–");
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



  // ================================================================ HUD: ตัวเลขวิ่ง (150ms) + ป้าย CU
  const hud = { status: null, at: 0, shown: 0, target: 0, cuShown: null };
  const fmtBytes = (bps) => bps >= 1024 ** 3 ? [bps / 1024 ** 3, "GB/s"] : bps >= 1024 ** 2 ? [bps / 1024 ** 2, "MB/s"] : [bps / 1024, "KB/s"];
  function hudFrame() {
    const st = hud.status;
    if (!st || document.hidden) return;
    const el = $("#ticker"), io = st.io || {}, r = st.render || {}, busy = st.busy || {};
    const sinceTick = (performance.now() - hud.at) / 1000;            // เวลาจริงตั้งแต่ข้อมูลล่าสุด
    const rendering = busy.rendering && r.s_per_it;
    let cls, val, unit, extra = "";
    if (rendering) {
      hud.target = r.s_per_it >= 1 ? r.s_per_it : 1 / r.s_per_it;
      unit = r.s_per_it >= 1 ? "s/it" : "it/s";
      const el0 = busy.started_at ? st.time - busy.started_at + sinceTick : 0;
      const m = Math.floor(el0 / 60), sec = el0 - m * 60;
      extra = `· ${String(m).padStart(2, "0")}:${sec.toFixed(1).padStart(4, "0")}`;
      cls = "render both";
    } else {
      const down = (io.read_bps || 0) + (io.net_rx_bps || 0), up = (io.write_bps || 0) + (io.net_tx_bps || 0);
      hud.target = down + up;
      const active = hud.target > 50 * 1024;
      cls = !active ? "idle" : down > up * 3 ? "down" : up > down * 3 ? "up" : "both";
      if (busy.rendering) extra = "· เรนเดอร์";
    }
    hud.shown += (hud.target - hud.shown) * 0.35;                        // ไล่ค่าลื่น ๆ ไปหาค่าจริง
    if (Math.abs(hud.target - hud.shown) < 1e-3) hud.shown = hud.target;
    if (rendering) val = hud.shown.toFixed(2);
    else { const [v, u] = fmtBytes(hud.shown); val = v.toFixed(1); unit = u; }
    if (el.className !== "ticker " + cls) el.className = "ticker " + cls;
    T("#tkVal", val); T("#tkUnit", unit); T("#tkExtra", extra);
    // CU นับถอยหลังสดตามเรต
    const cu = st.cu;
    const b = st.busy || {}, q = $("#qDot");
    if (q && q.hidden === !!(b.rendering || b.queued)) { q.hidden = !(b.rendering || b.queued); q.parentElement.title = q.hidden ? "" : `กำลังเรนเดอร์${b.queued ? ` · รอคิวอีก ${b.queued} งาน` : ""}`; }
    if (cu && cu.balance != null) {
      T("#cuRate", cu.rate ? `~${Number(cu.rate).toFixed(1)}/hr` : "");
      const live = cu.balance - (cu.rate || 0) * sinceTick / 3600;
      T("#cuVal", live.toFixed(2));
      $("#cuBadge").classList.toggle("low", live < 20);
      if (dashVisible()) T("#heroCu", live.toFixed(2));
    }
  }
  setInterval(hudFrame, 150);

  const pop = $("#cuPop");
  function openPop() { pop.hidden = false; const c = hud.status?.cu; if (c) $("#cpSet").value = Number(c.balance).toFixed(2); loadCu(); }
  $("#cuBadge").onclick = (e) => { e.stopPropagation(); pop.hidden ? openPop() : (pop.hidden = true); };
  $("#heroAdjust").onclick = (e) => { e.stopPropagation(); openPop(); };
  pop.onclick = (e) => { e.stopPropagation(); if (e.target.closest("[data-close-pop]")) pop.hidden = true; };
  document.addEventListener("click", () => { pop.hidden = true; });
  async function cuAction(body, msg) {
    try { const r = await RMB.api("api/cu", body); applyCu(r); if (hud.status?.cu) Object.assign(hud.status.cu, { balance: r.balance }); hud.at = performance.now(); RMB.toast(msg(r)); }
    catch (e) { RMB.toast(e.message, 6000); }
  }
  $("#cpSetBtn").onclick = () => cuAction({ action: "set", balance: Number($("#cpSet").value) }, (r) => `ตั้งยอดเป็น ${r.balance.toFixed(2)} CU แล้ว`);
  $("#cpAdd").onclick = () => cuAction({ action: "add", amount: 200 }, (r) => `เติม +200 CU แล้ว คงเหลือ ${r.balance.toFixed(2)} CU`);

  // ================================================================ Infographic: hero / flow / CU charts
  const PROJ = [{ key: "ComfyUI", label: "ComfyUI", sub: "Video", color: "var(--s1)" }, { key: "Ace Music Flash", label: "Ace Music Flash", sub: "Music", color: "var(--s3)" }];
  function runway(cu) {
    const rows = ["L4", "T4"].filter((k) => cu.runway_h[k] != null);
    const max = Math.max(...rows.map((k) => cu.runway_h[k]), 1);
    $("#runway").innerHTML = rows.map((k) => `<div class="rw" title="${k} ${cu.rates[k]} CU/ชม."><b>${k}</b><span class="track"><i style="width:${(100 * cu.runway_h[k] / max).toFixed(1)}%;background:${k === "L4" ? "var(--s1)" : "var(--s3)"}"></i></span><span class="mono">${fmtHours(cu.runway_h[k])}</span></div>`).join("");
  }
  function flow(cu) {
    const tot = PROJ.map((p) => cu.projects[p.key]?.total_cu || 0), max = Math.max(...tot, 0.001);
    const ys = [58, 152], pool = [322, 105];
    let h = "";
    PROJ.forEach((p, i) => {
      const live = cu.projects[p.key]?.active, w = 2 + 8 * (tot[i] / max);
      const d = `M156 ${ys[i]} C226 ${ys[i]} 236 ${pool[1]} ${pool[0] - 40} ${pool[1]}`;
      h += `<path d="${d}" class="flowline" style="stroke:${p.color};opacity:.22" stroke-width="${w.toFixed(1)}"/>`;
      if (live) h += `<path d="${d}" class="flowline live" style="stroke:${p.color}" stroke-width="2.5"/>`;
      h += `<rect x="8" y="${ys[i] - 26}" width="148" height="52" rx="12" style="fill:var(--field);stroke:${live ? p.color : "var(--line2)"}"/>
        <circle cx="24" cy="${ys[i] - 8}" r="4" style="fill:${live ? "var(--ok)" : "#555c70"}"><title>${live ? "กำลังใช้งาน" : "ไม่ได้ใช้งาน"}</title></circle>
        <text x="34" y="${ys[i] - 4}">${esc(p.label)}</text><text class="m" x="20" y="${ys[i] + 14}">${p.sub} · ${tot[i].toFixed(2)} CU</text>`;
    });
    h += `<circle cx="${pool[0]}" cy="${pool[1]}" r="40" style="fill:var(--field);stroke:var(--warm);stroke-width:1.5"/>
      <text x="${pool[0]}" y="${pool[1] - 4}" text-anchor="middle" style="font-size:16px;font-weight:600">${cu.balance.toFixed(0)}</text>
      <text class="m" x="${pool[0]}" y="${pool[1] + 13}" text-anchor="middle">CU Pool</text>`;
    $("#flow").innerHTML = h;
  }
  function cuDonut(cu) {
    const items = PROJ.map((p, i) => ({ ...p, v: cu.projects[p.key]?.total_cu || 0, slot: i === 0 ? "--s1" : "--s3" }));
    const total = items.reduce((a, x) => a + x.v, 0);
    T("#cuDonutTotal", total.toFixed(total >= 100 ? 0 : 2));
    const R = 74, SW = 20, cap = (SW / 2) / R, gap = 0.06;
    let h = `<circle cx="100" cy="100" r="${R}" fill="none" style="stroke:var(--gridl)" stroke-width="${SW}"/>`, a = 0;
    const shown = items.filter((x) => x.v > 0);
    shown.forEach((x) => {
      const span = (x.v / total) * Math.PI * 2;
      if (shown.length === 1) { h += `<circle cx="100" cy="100" r="${R}" fill="none" style="stroke:var(${x.slot})" stroke-width="${SW}"><title>${esc(x.label)} ${x.v.toFixed(2)} CU</title></circle>`; return; }
      const a0 = a + cap + gap / 2, a1 = a + span - cap - gap / 2;
      if (a1 > a0) h += `<path d="${arc(100, 100, R, a0, a1)}" fill="none" style="stroke:var(${x.slot})" stroke-width="${SW}" stroke-linecap="round"><title>${esc(x.label)} ${x.v.toFixed(2)} CU</title></path>`;
      a += span;
    });
    $("#cuDonut").innerHTML = h;
    $("#cuDonutLegend").innerHTML = items.map((x) => `<tr><td><i style="background:var(${x.slot})"></i>${esc(x.label)} <span class="muted">(${x.sub})</span></td><td class="n">${x.v.toFixed(2)} CU</td><td class="n muted">${total ? Math.round((100 * x.v) / total) : 0}%</td></tr>`).join("")
      + `<tr><td class="muted">ชั่วโมงรวม</td><td class="n" colspan="2">${PROJ.map((p) => `${(cu.projects[p.key]?.hours || 0).toFixed(1)} ชม.`).join(" / ")}</td></tr>`;
  }
  function cuBars(cu) {
    const W = 560, H = 200, L = 8, B = 30, TOP = 22, days = cu.daily;
    const tot = days.map((d) => PROJ.reduce((a, p) => a + (d[p.key] || 0), 0));
    const max = Math.max(...tot, 0.5), h0 = H - B, step = (W - L) / days.length, bw = Math.min(40, step * 0.5);
    let h = "";
    for (let k = 1; k <= 3; k++) { const y = h0 - ((h0 - TOP) * k) / 3; h += `<line x1="${L}" x2="${W}" y1="${y}" y2="${y}" style="stroke:var(--gridl)"/>`; }
    days.forEach((d, i) => {
      const x = L + step * i + (step - bw) / 2;
      let y = h0;
      const segs = PROJ.map((p, k) => ({ v: d[p.key] || 0, c: k === 0 ? "var(--s1)" : "var(--s3)", label: p.label })).filter((s) => s.v > 0);
      segs.forEach((sg, k) => {
        const hh = Math.max(3, ((h0 - TOP) * sg.v) / max), top = k === segs.length - 1;
        const yTop = y - hh + (k > 0 ? 2 : 0), r = top ? Math.min(5, bw / 2, hh) : 0;
        h += `<path d="M${x} ${y} V${yTop + r} Q${x} ${yTop} ${x + r} ${yTop} H${x + bw - r} Q${x + bw} ${yTop} ${x + bw} ${yTop + r} V${y} Z" style="fill:${sg.c}"><title>${d.date} · ${esc(sg.label)} ${sg.v.toFixed(2)} CU</title></path>`;
        y = yTop;
      });
      h += `<text class="v" x="${x + bw / 2}" y="${y - 6}" text-anchor="middle">${tot[i] ? tot[i].toFixed(1) : ""}</text>`;
      const dt = new Date(d.date + "T00:00:00");
      h += `<text x="${x + bw / 2}" y="${h0 + 18}" text-anchor="middle">${i === days.length - 1 ? "วันนี้" : dt.toLocaleDateString("th-TH", { weekday: "short", day: "numeric" })}</text>`;
    });
    h += `<line x1="${L}" x2="${W}" y1="${h0}" y2="${h0}" style="stroke:var(--line2)"/>`;
    $("#cuBars").innerHTML = h;
    $("#cuBarLegend").innerHTML = PROJ.map((p, k) => `<i class="sw" style="background:${k === 0 ? "var(--s1)" : "var(--s3)"}"></i>${esc(p.label)}`).join("");
  }
  function applyCu(cu) {
    T("#cpRate", `${cu.rate} CU/ชม. (${cu.gpu_key})`); T("#cpSession", `${cu.session.cu.toFixed(2)} CU`);
    T("#cpPath", cu.path + (cu.error ? `\n⚠ ${cu.error}` : ""));
    T("#heroSub", cu.error ? `⚠ ${cu.error}` : `บัญชีกลาง ${cu.path.split("/").slice(-2).join("/")} · อัปเดต ${cu.updated_at ? new Date(cu.updated_at * 1000).toLocaleTimeString([], { timeStyle: "short" }) : "–"} · ค่าประมาณ`);
    runway(cu); flow(cu); cuDonut(cu); cuBars(cu);
  }
  async function loadCu() { try { applyCu(await RMB.api("api/cu")); } catch (_) { /* ลองใหม่รอบหน้า */ } }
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
  function donut(folders, sto = {}) {
    // สัดส่วนพื้นที่ทั้ง Drive: โฟลเดอร์ของ RMB (สีตามลำดับ) + ไฟล์อื่นใน Drive + พื้นที่ว่าง (สีเทา) ตรงกลาง = ขนาด Drive ทั้งหมด
    const R = 78, SW = 22, cap = (SW / 2) / R, gap = 0.035;
    const used = folders.reduce((a, f) => a + f.gb, 0);
    const items = folders.map((f, i) => ({ label: FOLDER_LABEL[f.key] || f.key, gb: f.gb, paint: `var(${SLOT[i % SLOT.length]})`, detail: f.detail }));
    const tot = Number(sto.total_gb) || 0, free = Number(sto.free_gb);
    if (tot && Number.isFinite(free) && used > 0) {
      const other = Math.max(0, tot - free - used);
      if (other > 0.05) items.push({ label: "ไฟล์อื่นใน Drive", gb: other, paint: "var(--muted)", dim: 0.45 });
      items.push({ label: "พื้นที่ว่าง", gb: Math.max(0, free), paint: "var(--muted)", dim: 0.18 });
    }
    const total = items.reduce((a, f) => a + f.gb, 0);
    const whole = tot && items.length > folders.length;
    T("#donutTotal", total ? (total >= 100 ? total.toFixed(0) : total.toFixed(1)) : "0");
    T("#donutSub", whole ? `GB ทั้ง Drive\nRMB ใช้ ${used >= 100 ? used.toFixed(0) : used.toFixed(1)}` : "GB ที่ RMB ใช้");
    let html = `<circle cx="100" cy="100" r="${R}" fill="none" style="stroke:var(--gridl)" stroke-width="${SW}"/>`;
    let a = 0;
    items.forEach((f) => {
      if (!total || f.gb <= 0) return;
      const span = (f.gb / total) * Math.PI * 2;
      const a0 = a + cap + gap / 2, a1 = a + span - cap - gap / 2;
      const op = f.dim ? `;opacity:${f.dim}` : "";
      const title = `<title>${esc(f.label)}: ${f.gb.toFixed(2)} GB (${((100 * f.gb) / total).toFixed(1)}%)</title>`;
      if (a1 > a0) html += `<path d="${arc(100, 100, R, a0, a1)}" fill="none" style="stroke:${f.paint}${op}" stroke-width="${SW}" stroke-linecap="round">${title}</path>`;
      else { const m = a + span / 2; html += `<circle cx="${(100 + R * Math.sin(m)).toFixed(2)}" cy="${(100 - R * Math.cos(m)).toFixed(2)}" r="${Math.max(2, SW / 2 - 4)}" style="fill:${f.paint}${op}">${title}</circle>`; }
      a += span;
    });
    $("#donut").innerHTML = html;
    $("#donutLegend").innerHTML = folders.length ? items.map((f) => {
      const extra = f.detail && Object.keys(f.detail).length ? ` title="${esc(Object.entries(f.detail).map(([k, v]) => `${k}: ${v} GB`).join(" · "))}"` : "";
      return `<tr${extra}><td><i style="background:${f.paint}${f.dim ? `;opacity:${f.dim + 0.2}` : ""}"></i>${esc(f.label)}</td><td class="n">${f.gb.toFixed(2)} GB</td><td class="n muted">${total ? ((100 * f.gb) / total).toFixed(0) : 0}%</td></tr>`;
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
      donut(d.storage.folders || [], d.storage);
      if (d.storage.sizes_at) T("#dAt", `อัปเดต ${new Date(d.storage.sizes_at * 1000).toLocaleTimeString([], { timeStyle: "short" })}`);
      const groups = d.stats.groups.filter((g, i) => i < 5 || g.jobs || g.errors).slice(0, 8);
      bars($("#barJobs"), groups, "jobs", "var(--s1)", (v) => String(v));
      bars($("#barTime"), groups, "avg_render_s", "var(--s3)", fmtSec);
      T("#statTotals", `${d.stats.total_jobs} งานสำเร็จ · ผิดพลาด ${d.stats.total_errors} · รวม ${fmtSec(d.stats.total_render_s)}`);
      gallery(d.recent);
    } catch (e) { T("#statTotals", "โหลดข้อมูลไม่สำเร็จ: " + e.message); }
    dashBusy = false;
  }
  function dashShown() { loadDash(); loadCu(); clearInterval(dashTimer); dashTimer = setInterval(() => { loadDash(); loadCu(); }, 15000); }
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
      ? files.map((f) => `<figure><img loading="lazy" src="api/refmods/${f.split("/").map(encodeURIComponent).join("/")}" alt=""><button class="rmx" data-f="${esc(f)}" title="🗑 ลบภาพนี้ออกจาก refmods/" aria-label="ลบภาพ">✕</button><figcaption title="${esc(f)}">@${esc(RMB.mention?.mentionOf?.(f) || f.split("/").pop().replace(/\.[^.]+$/, ""))}</figcaption></figure>`).join("")
      : '<div class="empty">โฟลเดอร์ refmods/ ยังว่าง วางภาพ Character Sheet ลงใน Google Drive หรืออัปโหลดจากหน้า Studio</div>';
  }
  $("#refCards").addEventListener("click", (e) => { const b = e.target.closest(".rmx"); if (b) RMB.askRefDelete?.(b.dataset.f); });
  $("#modelsRefresh").onclick = () => loadModels(true);
  window.RMBDash = { loadModels, refCards, renderLog, dashShown };
})();
