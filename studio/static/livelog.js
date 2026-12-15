/* 📜 Live Log drawer (ปุ่มบนแถบด้านบน): log สดของ ComfyUI + Backend API + งานปัจจุบัน
   ใช้ข้อมูลเดียวกับ /ws/live (comfyLog จาก app.js และ slog ของ Studio) ไม่เปิดการเชื่อมต่อเพิ่ม */
(function () {
  const drawer = $("#logDrawer"), bg = $("#logDrawerBg"), pre = $("#ldLog"), btn = $("#logDrawerBtn");
  const studio = { lines: [], seq: 0 };
  const cleared = { comfy: 0, studio: 0, job: 0 };
  let src = localStorage.rmbLdSrc || "comfy", level = "all", follow = true, raf = 0, fetched = false;

  RMB.studioLogSeq = () => studio.seq;
  RMB.addStudioLog = (lines) => {
    const fresh = (lines || []).filter((l) => l[0] > studio.seq);
    if (!fresh.length) return;
    studio.seq = fresh[fresh.length - 1][0];
    studio.lines = studio.lines.concat(fresh).slice(-1500);
    flagErrors(fresh);
    if (src === "studio") draw();
  };
  RMB.onComfyLog = (fresh) => { flagErrors(fresh); if (src === "comfy") draw(); };

  function flagErrors(fresh) {   // มี error ใหม่ตอนปิดหน้าต่างอยู่ → จุดแดงบนปุ่ม
    if (drawer.hidden && fresh.some((l) => l[1] === "error")) $("#logDot").hidden = false;
  }

  function lines() {
    let out;
    if (src === "job") {
      out = (RMB.job?.log || []).slice(cleared.job).map((t) => [0, /❌|error/i.test(t) ? "error" : /⚠️/.test(t) ? "warn" : /✅|💾/.test(t) ? "good" : "info", t]);
    } else {
      out = (src === "comfy" ? comfyLog.lines : studio.lines).filter((l) => l[0] > cleared[src]);
    }
    return out.filter((l) => level === "all" || l[1] === "error" || (level === "warn" && l[1] === "warn"));
  }

  function draw() {
    if (drawer.hidden || raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      const list = lines().slice(-800);
      pre.innerHTML = list.length ? list.map((l) => `<span class="${l[1] === "error" ? "e" : l[1] === "warn" ? "w" : l[1] === "good" ? "g" : ""}">${esc(l[2])}</span>`).join("\n")
        : `&gt; ยังไม่มีบันทึก${src === "job" ? " (เลือกงานหรือกดเรนเดอร์ก่อน)" : ""}`;
      $("#ldCount").textContent = `${list.length.toLocaleString()} บรรทัด`;
      if (follow) pre.scrollTop = pre.scrollHeight;
    });
  }
  RMB.drawLogDrawer = draw;

  function setFollow(on) {
    follow = on;
    $("#ldFollow").classList.toggle("on", on);
    $("#ldFollow").textContent = on ? "⤓ ตามล่าสุด" : "⤓ ไปล่าสุด";
    if (on) pre.scrollTop = pre.scrollHeight;
  }

  async function open() {
    drawer.hidden = false; bg.hidden = false; $("#logDot").hidden = true;
    btn.classList.add("on");
    if (!fetched) {
      fetched = true;
      try {
        const [s, c] = await Promise.all([api("api/logs?src=studio&since=0&limit=600"), comfyLog.lines.length ? null : api("api/logs?since=0&limit=600")]);
        RMB.addStudioLog(s.lines);
        if (c) addComfyLog(c.lines);
      } catch (_) { fetched = false; }
    }
    setFollow(true); draw();
  }
  function close() { drawer.hidden = true; bg.hidden = true; btn.classList.remove("on"); }

  btn.onclick = () => (drawer.hidden ? open() : close());
  $("#ldClose").onclick = close;
  bg.onclick = close;
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !drawer.hidden) close(); });

  function pickSrc(v) {
    src = v; localStorage.rmbLdSrc = v;
    $$("#ldSrc button").forEach((x) => x.classList.toggle("on", x.dataset.src === v));
    setFollow(true); draw();
  }
  $$("#ldSrc button").forEach((b) => b.onclick = () => pickSrc(b.dataset.src));
  pickSrc(["comfy", "studio", "job"].includes(src) ? src : "comfy");
  $$("#ldLevel button").forEach((b) => b.onclick = () => {
    level = b.dataset.lv; $$("#ldLevel button").forEach((x) => x.classList.toggle("on", x === b)); draw();
  });
  pre.addEventListener("scroll", () => {   // เลื่อนขึ้นไปอ่าน = หยุดตาม, เลื่อนกลับล่างสุด = ตามต่อ
    const atEnd = pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 24;
    if (atEnd !== follow) setFollow(atEnd);
  }, { passive: true });
  $("#ldFollow").onclick = () => setFollow(true);
  $("#ldCopy").onclick = () => copyText(lines().map((l) => l[2]).join("\n")).then(() => toast("📋 คัดลอก Log แล้ว"));
  $("#ldClear").onclick = () => {
    cleared[src] = src === "job" ? (RMB.job?.log || []).length : src === "comfy" ? comfyLog.seq : studio.seq;
    draw(); toast("ล้างหน้าจอ Log แล้ว (log ใหม่จะขึ้นต่อตามปกติ)");
  };
  // log ของงานปัจจุบันอัปเดตตาม renderJob
  const _rj = window.renderJob;
  if (typeof _rj === "function") window.renderJob = function (j) { const r = _rj.apply(this, arguments); if (src === "job") draw(); return r; };
})();
