/* 🧊 C++ 3D Scene: เลือกสไตล์จากคลัง cpp-3d-styles (MIT) → บรรยายฉาก → Gemini ดัดแปลงโค้ด → คอมไพล์ C++20 + เรนเดอร์ด้วย CPU
   แยกจากโหมด ComfyUI (ไม่แตะ S.mode / preset / คิว GPU) ผลงานเข้า outputs/cpp3d/ และการ์ดประวัติเหมือนงานอื่น */
(function () {
  const view = $("#cpp3dView"), tab = $("#modes .c3-tab");
  if (!view || !tab) return;
  const C = { styles: [], sel: null, sec: 6, aspect: "16:9", job: null, timer: 0, status: null, loaded: false };
  try { Object.assign(C, JSON.parse(localStorage.rmbC3 || "{}"), { styles: [], job: null, timer: 0, status: null, loaded: false }); } catch (_) { /* ignore */ }
  const save = () => { localStorage.rmbC3 = JSON.stringify({ sel: C.sel, sec: C.sec, aspect: C.aspect, brief: $("#c3Brief").value, ai: $("#c3Ai").checked, name: $("#c3Name2").value }); };
  const still = (n) => `api/cpp3d/still/${n}`;
  const rel = (f) => [f.subfolder, f.filename].filter(Boolean).join("/");

  // ------------------------------------------------------------ เปิด/ปิดโหมด
  function open() {
    document.body.classList.add("view-cpp3d");
    $$("#modes button").forEach((b) => b.classList.toggle("on", b === tab));
    localStorage.rmbC3Open = "1";
    if (!C.loaded) init();
  }
  function close() {
    if (!document.body.classList.contains("view-cpp3d")) return;
    document.body.classList.remove("view-cpp3d");
    localStorage.rmbC3Open = "";
    $$("#modes button").forEach((b) => b.classList.toggle("on", b.dataset.mode === S.mode));
  }
  RMB.openCpp3d = open; RMB.closeCpp3d = close;
  tab.onclick = (e) => { e.stopImmediatePropagation(); open(); };
  $$("#modes button:not(.c3-tab)").forEach((b) => b.addEventListener("click", close));
  $$("#viewTabs button").forEach((b) => b.addEventListener("click", () => { if (b.dataset.view === "dashboard") return; if (localStorage.rmbC3Open) open(); }));

  // ------------------------------------------------------------ คลังสไตล์
  async function init() {
    C.loaded = true;
    $("#c3Brief").value = C.brief || ""; $("#c3Ai").checked = C.ai !== false; $("#c3Name2").value = C.name || "";
    seg("#c3Sec", String(C.sec)); seg("#c3Aspect", C.aspect);
    try { C.status = await api("api/cpp3d/status"); } catch (e) { C.status = { available: false, hint: e.message }; }
    const st = C.status, ai = RMB.state?.ai || {};
    const off = !st.available ? `🧊 ยังไม่ได้ติดตั้งคลังสไตล์: ${st.hint || ""}` : !st.compiler_ok ? "⚠ ไม่พบคอมไพเลอร์ C++20 (g++/clang++) รันขั้นที่ 2 ของ notebook ใหม่" : !st.ffmpeg ? "⚠ ไม่พบ ffmpeg" : "";
    $("#c3Off").hidden = !off; $("#c3Off").textContent = off;
    $("#c3Go").disabled = !!off;
    $("#c3Ai").disabled = !ai.enabled;
    $("#c3AiHint").textContent = ai.enabled ? `${ai.model} อ่านสูตร + โค้ดของสไตล์ แล้วแก้เฉพาะส่วนที่ต้องเปลี่ยน (ตรวจความปลอดภัยและคอมไพล์ก่อนรันเสมอ)`
      : "ปิดอยู่: ไม่มี GEMINI_API_KEY ระบบจะเรนเดอร์ฉากต้นฉบับของสไตล์ (ช่วงที่ครอบเฟรมเด่น)";
    setText("#c3Total", String(st.styles || 0));
    await search();
    if (C.sel) pick(C.sel, false);
    loadRecent();
  }
  let qTimer = 0;
  $("#c3Search").addEventListener("input", () => { clearTimeout(qTimer); qTimer = setTimeout(search, 250); });
  $("#c3Col").onchange = search;
  async function search() {
    if (!C.status?.available) { $("#c3Grid").innerHTML = ""; return; }
    const q = $("#c3Search").value.trim(), col = $("#c3Col").value;
    const r = await api(`api/cpp3d/styles?limit=120&q=${encodeURIComponent(q)}&collection=${encodeURIComponent(col)}`).catch(() => ({ items: [], collections: [] }));
    if ($("#c3Col").options.length <= 1 && r.collections) $("#c3Col").innerHTML = `<option value="">ทุกหมวด</option>` + r.collections.map((c) => `<option>${esc(c)}</option>`).join("");
    C.styles = r.items;
    $("#c3Grid").innerHTML = r.items.map((s) => `<button class="c3-card${s.n === C.sel ? " on" : ""}" data-n="${s.n}" title="${esc(s.signature)}">
      <span class="c3-img">${s.still ? `<img loading="lazy" src="${still(s.n)}" alt="">` : ""}<i>#${s.n}</i></span>
      <b>${esc(s.style)}</b><small>${esc(s.collection)}${s.mood ? " · " + esc(s.mood) : ""}</small></button>`).join("");
    $("#c3Empty").hidden = !!r.items.length; $("#c3Empty").textContent = q ? `ไม่พบสไตล์ที่ตรงกับ “${q}”` : "";
    $$("#c3Grid .c3-card").forEach((b) => b.onclick = () => pick(+b.dataset.n));
  }
  async function pick(n, scroll = true) {
    C.sel = n; save();
    $$("#c3Grid .c3-card").forEach((b) => b.classList.toggle("on", +b.dataset.n === n));
    try {
      const d = await api(`api/cpp3d/styles/${n}`);
      $("#c3Still").innerHTML = `<img src="${still(n)}" alt="" onerror="this.remove()">`;
      setText("#c3Num", `#${d.n}`); setText("#c3Name", d.style);
      setText("#c3Sig", d.mechanism || d.action || "");
      $("#c3Tags").innerHTML = [d.collection, d.recipe.mood, d.recipe.camera, d.recipe.light].concat(d.recipe.tags || []).filter(Boolean).slice(0, 10).map((t) => `<span class="badge">${esc(t)}</span>`).join("");
      $("#c3Recipe").innerHTML = [["ฉากต้นฉบับ", d.action], ["วิธีย้ายไปเรื่องใหม่", d.transfer], ["รูปทรง", d.recipe.form], ["พื้นผิว", d.recipe.surface],
        ["แสง/เลนส์", d.recipe.optics], ["จังหวะ", d.recipe.timing], ["จุดที่ต้องเช็ก", d.risk]].filter((x) => x[1]).map((x) => `<p><b>${x[0]}:</b> ${esc(x[1])}</p>`).join("");
      if (scroll && innerWidth < 1100) $("#c3Pick").scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (e) { toast(e.message); }
  }

  // ------------------------------------------------------------ ตัวเลือก + เริ่มงาน
  function seg(id, v) { $$(`${id} button`).forEach((b) => b.classList.toggle("on", b.dataset.v === v)); }
  $$("#c3Sec button").forEach((b) => b.onclick = () => { C.sec = +b.dataset.v; seg("#c3Sec", b.dataset.v); save(); });
  $$("#c3Aspect button").forEach((b) => b.onclick = () => { C.aspect = b.dataset.v; seg("#c3Aspect", b.dataset.v); save(); });
  ["#c3Brief", "#c3Name2"].forEach((id) => $(id).addEventListener("input", save));
  $("#c3Ai").onchange = save;

  async function go() {
    if (!C.sel) return toast("เลือกสไตล์จากคลังก่อน");
    save();
    const body = { style: C.sel, seconds: C.sec, aspect: C.aspect, brief: $("#c3Brief").value.trim(), use_ai: $("#c3Ai").checked,
                   name: $("#c3Name2").value.trim() || "C3D" };
    try {
      const j = await api("api/render_cpp_3d", body);
      toast(`🧊 รับงานแล้ว #${C.sel} · ${C.sec} วิ · ${C.aspect} (คิว CPU)`);
      watch(j);
    } catch (e) { toast(e.message, 6000); }
  }
  $("#c3Go").onclick = (e) => busy(e.currentTarget, go);
  $("#c3Again").onclick = () => go();

  function watch(j) {
    C.job = j; show(j);
    clearInterval(C.timer);
    C.timer = setInterval(async () => {
      try { const n = await api(`api/jobs/${C.job.id}`); C.job = n; show(n); if (!["queued", "running"].includes(n.status)) { clearInterval(C.timer); loadRecent(); loadHistoryStrip(); } }
      catch (_) { clearInterval(C.timer); }
    }, 1000);
  }
  function show(j) {
    const run = ["queued", "running"].includes(j.status);
    setText("#c3Status", j.status === "queued" ? "รอคิว CPU" : run ? (j.detail || "กำลังทำงาน") : j.status === "done" ? `✅ เสร็จ · ${j.preset_label}` : `❌ ${j.error || j.status}`);
    $("#c3Bar").style.width = `${j.status === "done" ? 100 : j.progress || 0}%`;
    $("#c3Bar").classList.toggle("err", j.status === "error");
    const el = $("#c3Log"), stick = el.scrollTop + el.clientHeight >= el.scrollHeight - 24;
    el.innerHTML = (j.log || []).map((t) => `<span class="${/❌/.test(t) ? "e" : /⚠️/.test(t) ? "w" : /✅|💾|🎬/.test(t) ? "g" : ""}">${esc(t)}</span>`).join("\n");
    if (stick) el.scrollTop = el.scrollHeight;
    const r = j.results?.[0];
    $("#c3Acts").hidden = !r;
    $("#c3Go").disabled = run || !!$("#c3Off").textContent && !$("#c3Off").hidden;
    if (!r) return;
    const url = outUrl(r.file), v = $("#c3Stage video");
    if (!v || v.dataset.src !== url) $("#c3Stage").innerHTML = `<video controls loop playsinline preload="metadata" data-src="${url}" src="${url}"></video>`;
    $("#c3Dl").href = url; $("#c3Dl").download = r.file.filename;
    const zip = r.cpp3d?.zip; $("#c3Zip").hidden = !zip;
    if (zip) { $("#c3Zip").href = "api/outputs/" + zip.split("/").map(encodeURIComponent).join("/"); $("#c3Zip").download = zip.split("/").pop(); }
    $("#c3Up").onclick = () => RMB.openUpscale?.([rel(r.file)]);
    $("#c3Ref").onclick = (e) => busy(e.currentTarget, () => RMB.cpp3dToRef(rel(r.file)));
  }

  // ส่งคลิปไปเป็นวิดีโออ้างอิงของ Ref2VA (V2V) แล้วสลับไปหน้า ComfyUI
  RMB.cpp3dToRef = async (file) => {
    try {
      const r = await api("api/cpp3d/to-ref", { file });
      RMB.state.media = r.media;
      close(); setMode("ref2va");
      S.videos = [r.name, ...S.videos.filter((x) => x && x !== r.name)];
      renderSlots(); window.save(); if ($("#vidBox")) $("#vidBox").open = true;
      toast(`🎞 ใส่ ${r.name} เป็น Video 1 ในโหมด Ref2VA แล้ว ใช้แท็ก <Video 1> ใน Prompt ได้เลย`, 6000);
    } catch (e) { toast(e.message, 6000); }
  };

  async function loadRecent() {
    const list = (await api("api/jobs").catch(() => [])).filter((j) => j.mode === "cpp3d").slice(0, 6);
    $("#c3Recent").innerHTML = list.length ? `<div class="tiny muted">งาน C++ 3D ล่าสุด</div>` + list.map((j) => `<button class="c3-rj ${j.status}" data-id="${j.id}" title="${esc(j.name)}">
      ${j.results?.[0] ? `<video muted preload="metadata" src="${outUrl(j.results[0].file)}#t=0.5"></video>` : `<span class="c3-rx">${j.status === "error" ? "❌" : "⏳"}</span>`}
      <small>${esc(j.preset_label.replace("C++ 3D · ", ""))}</small></button>`).join("") : "";
    $$("#c3Recent .c3-rj").forEach((b) => b.onclick = async () => watch(await api(`api/jobs/${b.dataset.id}`)));
    if (!C.job && list[0]) { const j = await api(`api/jobs/${list[0].id}`).catch(() => null); if (j) { C.job = j; show(j); if (["queued", "running"].includes(j.status)) watch(j); } }
  }

  if (localStorage.rmbC3Open && localStorage.rmbView !== "dashboard") open();
})();
