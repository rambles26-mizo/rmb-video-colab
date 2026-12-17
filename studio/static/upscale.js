// RMB Video Studio · ✨ Upscale Video Only (อัพสเกลไฟล์ .mp4 ที่มีอยู่ โดยไม่เจนใหม่)
// ทางเข้า: ปุ่ม ✨ บน Recent Takes, ปุ่ม "✨ Upscale Video Only" ใต้จอผลลัพธ์ (อัปโหลดจากเครื่อง / เลือกจาก outputs/)
"use strict";
(() => {
  const ORDER = ["seedvr2", "flashvsr", "seedvr2_flashvsr", "ultrasharp", "relayvsr"];
  const NOTE = { seedvr2: "≈1080p · ผิว/เส้นผมสมจริง", flashvsr: "≈1080p · คมชัดเร็ว", seedvr2_flashvsr: "2K · 2 ต่อ ล้าง VRAM ทุกขั้น",
    ultrasharp: "×2 · เร็วมาก", relayvsr: "×2 · เร็ว (LightX2V)" };
  const U = { files: [], sel: [], probes: {}, key: localStorage.rmbUpKey || "seedvr2", search: "", kind: "video" };
  const IMG = /\.(png|jpe?g|webp)$/i;
  const isImg = () => U.kind === "image";

  const ups = () => (RMB.state?.upscalers || []).filter((u) => u.key !== "off" && u.tools?.length && (!isImg() || u.image))
    .sort((a, b) => (ORDER.indexOf(a.key) + 99) % 99 - (ORDER.indexOf(b.key) + 99) % 99);
  const vurl = (rel) => "api/outputs/" + rel.split("/").map(encodeURIComponent).join("/");
  const fmtS = (s) => s == null ? "" : `${Number(s).toFixed(1)}s`;

  function renderOpts() {
    const list = ups();
    if (!list.some((u) => u.key === U.key) && list[0]) U.key = list[0].key;
    $("#upOpts").innerHTML = list.map((u) => `<button class="up-opt ${u.key === U.key ? "on" : ""}" data-k="${esc(u.key)}">
      <b>${esc(u.label)}</b><small>${esc(isImg() ? `ภาพนิ่ง ×${u.image_factor}` : (NOTE[u.key] || `×${u.factor}`))}${u.missing?.length ? ` · <span class="miss">⚠ ขาดไฟล์ ${u.missing.length}</span>` : ""}</small></button>`).join("");
    $$("#upOpts .up-opt").forEach((b) => b.onclick = () => { U.key = b.dataset.k; localStorage.rmbUpKey = U.key; renderOpts(); renderSel(); });
  }

  function renderList() {
    const q = U.search.toLowerCase();
    const items = U.files.filter((f) => !q || f.file.toLowerCase().includes(q)).slice(0, 120);
    $("#upList").innerHTML = items.length ? items.map((f) => `<div class="up-item ${U.sel.includes(f.file) ? "on" : ""}" data-f="${esc(f.file)}">
        <input type="checkbox" ${U.sel.includes(f.file) ? "checked" : ""} tabindex="-1">
        ${IMG.test(f.file) ? `<img loading="lazy" src="${vurl(f.file)}" alt="">` : `<video preload="none" muted src="${vurl(f.file)}#t=0.3"></video>`}
        <div class="nm" title="${esc(f.file)}">${esc(f.file)}<br><small>${f.size_mb} MB · ${new Date(f.mtime * 1000).toLocaleString("th-TH", { dateStyle: "short", timeStyle: "short" })}</small></div>
        ${/_UP[-_]/.test(f.file) ? `<button class="sm up-cmp" data-cmp="${esc(f.file)}" title="⇆ เทียบ Before / After กับไฟล์ต้นฉบับ">⇆ เทียบ</button>` : "<small></small>"}</div>`).join("")
      : `<div class="muted small">${U.files.length ? "ไม่พบไฟล์ที่ตรงกับคำค้น" : (isImg() ? "ยังไม่มีภาพใน outputs/" : "ยังไม่มีวิดีโอใน outputs/")}</div>`;
    // โหลดภาพตัวอย่างเฉพาะที่มองเห็น
    const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.preload = "metadata"; io.unobserve(e.target); } }));
    $$("#upList video").forEach((v) => io.observe(v));
    $$("#upList .up-item").forEach((el) => el.onclick = (e) => {
      const c = e.target.closest("[data-cmp]");
      if (c) { e.stopPropagation(); RMB.compare?.(c.dataset.cmp); return; }
      toggle(el.dataset.f);
    });
  }

  async function probe(rel) {
    if (U.probes[rel]) return U.probes[rel];
    try { U.probes[rel] = await api("api/upscale/probe?file=" + encodeURIComponent(rel)); }
    catch (e) { U.probes[rel] = { error: e.message }; }
    return U.probes[rel];
  }

  function toggle(rel) {
    U.sel = U.sel.includes(rel) ? U.sel.filter((x) => x !== rel) : [...U.sel, rel];
    renderList(); renderSel();
  }

  async function renderSel() {
    setText("#upCount", String(U.sel.length));
    $("#upGo").disabled = !U.sel.length;
    if (!U.sel.length) { $("#upSel").innerHTML = '<div class="muted small">ยังไม่ได้เลือกไฟล์ (คลิกไฟล์ทางซ้าย หรืออัปโหลด)</div>'; $("#upWarn").hidden = true; setText("#upEta", ""); return; }
    const rows = await Promise.all(U.sel.map(probe));
    if (U.sel.length !== rows.length) return;
    const g = RMB.state?.guard || {}, gu = (g.upscalers || {})[U.key] || {};
    let warn = [], eta = 0;
    $("#upSel").innerHTML = U.sel.map((rel, i) => {
      const p = rows[i];
      if (p.error) return `<div class="up-row"><div class="nm">${esc(rel)}</div><button class="x" data-rm="${esc(rel)}">✕</button><div class="out" style="color:var(--danger)">${esc(p.error)}</div></div>`;
      const t = p.targets?.[U.key];
      if (gu.warn_px && p.size[0] * p.size[1] >= gu.warn_px) warn.push(gu.warn);
      eta += p.image ? 20 : (p.size[0] * p.size[1] / 1e6) * (p.seconds || 5) * (gu.s_per_unit || 20);
      return `<div class="up-row"><div class="nm" title="${esc(rel)}">${esc(rel.split("/").pop())}</div><button class="x" data-rm="${esc(rel)}" title="เอาออก">✕</button>
        <div class="res">${p.size[0]}×${p.size[1]} (${p.level}) → ${t ? `${t.size[0]}×${t.size[1]} (${t.level})` : "?"} · ${fmtS(p.seconds)}</div>
        <div class="out" title="${esc(t?.name || "")}">💾 ${esc(t?.name || "")}</div></div>`;
    }).join("");
    $$("#upSel [data-rm]").forEach((b) => b.onclick = () => toggle(b.dataset.rm));
    const u = ups().find((x) => x.key === U.key);
    if (u?.missing?.length) warn.push(`สูตรนี้ยังขาดไฟล์โมเดล ${u.missing.length} ไฟล์ (โหลดในขั้นที่ 3 ของ notebook)`);
    warn = [...new Set(warn)];
    $("#upWarn").hidden = !warn.length;
    $("#upWarn").className = "guard warn up-warn";
    $("#upWarn").textContent = "⚠️ " + warn.join(" · ");
    setText("#upEta", `⏳ ประมาณ ~${Math.max(1, Math.round((eta + 60) / 60))} นาที · ${U.sel.length} ไฟล์ · ล้าง VRAM ก่อนและหลังทุกขั้น`);
  }

  async function loadFiles() {
    try { U.files = (await api("api/upscale/sources" + (isImg() ? "?kind=image" : ""))).files || []; } catch (e) { U.files = []; toast("โหลดรายการไฟล์ไม่ได้: " + e.message); }
    renderList();
  }

  function upload(file) {
    return new Promise((resolve, reject) => {
      const fd = new FormData(); fd.append("file", file, file.name);
      const xhr = new XMLHttpRequest();
      xhr.open("POST", "api/upscale/upload");
      const bar = $("#upProg"); bar.hidden = false;
      xhr.upload.onprogress = (e) => { if (e.lengthComputable) $("#upProg i").style.width = (100 * e.loaded / e.total).toFixed(1) + "%"; };
      xhr.onload = () => {
        bar.hidden = true; $("#upProg i").style.width = "0";
        let d = {}; try { d = JSON.parse(xhr.responseText); } catch (_) { /* ignore */ }
        xhr.status < 300 ? resolve(d) : reject(new Error(d.error || `HTTP ${xhr.status}`));
      };
      xhr.onerror = () => { bar.hidden = true; reject(new Error("อัปโหลดไม่สำเร็จ")); };
      xhr.send(fd);
    });
  }
  async function uploadMany(files) {
    for (const f of files) {
      try {
        toast(`⏳ กำลังอัปโหลด ${f.name}...`, 60000);
        const r = await upload(f);
        if (!U.sel.includes(r.file)) U.sel.push(r.file);
        toast(`อัปโหลด ${f.name} แล้ว → outputs/${r.file}`);
      } catch (e) { toast(`อัปโหลด ${f.name} ไม่สำเร็จ: ${e.message}`, 6000); }
    }
    await loadFiles(); renderSel();
  }

  async function start() {
    if (!U.sel.length) return;
    const u = ups().find((x) => x.key === U.key);
    if (u?.missing?.length && !confirm(`สูตร ${u.label} ยังขาดไฟล์โมเดล ${u.missing.length} ไฟล์ งานจะข้ามการอัพสเกล ส่งงานต่อหรือไม่?`)) return;
    try {
      const job = await api("api/upscale", { files: U.sel, upscale: U.key, name: isImg() ? "upscale_img" : "upscale" });
      RMB.queue = null; watchJob(job.id); renderJob(job);
      toast(`✨ ส่งงานอัพสเกลแล้ว ${job.shots} ไฟล์ · ${u?.label || U.key} · ดูความคืบหน้าที่แถบขั้นตอนด้านบน`, 5000);
      U.sel = []; renderList(); renderSel();
    } catch (e) { toast("ส่งงานไม่สำเร็จ: " + e.message, 7000); }
  }

  // v2.7: แผงอัพสเกลอยู่ในแท็บ ✨ เครื่องมือเสริม (ไม่ใช่หน้าต่างลอยแล้ว)
  function setKind(k) {
    if (U.kind !== k) { U.kind = k; U.sel = U.sel.filter((f) => IMG.test(f) === (k === "image")); }
    $$("#upKind button").forEach((b) => b.classList.toggle("on", b.dataset.k === k));
    $("#upFile").accept = k === "image" ? "image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp" : "video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm,.mkv";
    setText("#upDropT", k === "image" ? "⬆ ลากไฟล์ภาพ .png / .jpg / .webp มาวาง หรือคลิกเลือกจากเครื่อง" : "⬆ ลากไฟล์ .mp4 มาวาง หรือคลิกเลือกจากเครื่อง");
    setText("#upGo", k === "image" ? "🖼 เริ่มอัพสเกลภาพ" : "✨ เริ่มอัพสเกล");
  }
  $$("#upKind button").forEach((b) => b.onclick = async () => { setKind(b.dataset.k); renderOpts(); renderSel(); await loadFiles(); });
  RMB.upscaleShown = async () => { setKind(U.kind); renderOpts(); renderSel(); await loadFiles(); };
  RMB.openUpscale = (preselect) => {
    if (Array.isArray(preselect)) { U.sel = [...new Set(preselect)]; if (U.sel.length) setKind(IMG.test(U.sel[0]) ? "image" : "video"); }
    RMB.setView("tools"); RMB.toolsSub("up");
  };
  $("#upOnlyBtn").onclick = () => RMB.openUpscale();
  $("#upSearch").oninput = (e) => { U.search = e.target.value; renderList(); };
  $("#upClear").onclick = () => { U.sel = []; renderList(); renderSel(); };
  $("#upGo").onclick = start;
  $("#upFile").onchange = (e) => { uploadMany([...e.target.files]); e.target.value = ""; };
  const drop = $("#upDrop");
  ["dragenter", "dragover"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add("over"); }));
  ["dragleave", "drop"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
  drop.addEventListener("drop", (e) => {
    const fs = [...(e.dataTransfer?.files || [])].filter((f) => (isImg() ? IMG : /\.(mp4|mov|webm|mkv)$/i).test(f.name));
    if (fs.length) uploadMany(fs); else toast(isImg() ? "รองรับไฟล์ภาพ .png .jpg .webp" : "รองรับเฉพาะไฟล์วิดีโอ .mp4 .mov .webm .mkv");
  });
})();
