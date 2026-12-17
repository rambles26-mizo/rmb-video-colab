// RMB Video Studio · v2.7 📁 คลังผลงาน (Gallery เต็มจอ)
// การ์ดประวัติทุกงาน + ไฟล์ทั้งหมดใน outputs/ · กรองชนิด/ค้นหา · ปุ่ม ▶ เปิด ✨ อัพสเกล 🎥 V2V 🎬 Storyboard ♻ ดึงค่าเดิม 🗑 ลบ
"use strict";
(() => {
  const G = { src: localStorage.rmbGalSrc || "jobs", type: "all", q: "", jobs: [], files: [], limit: 60, dirty: true, loading: false };
  const isImg = (f) => /\.(png|jpe?g|webp)$/i.test(f || "");
  const rel = (f) => [f.subfolder, f.filename].filter(Boolean).join("/");
  const fileUrl = (p) => "api/outputs/" + p.split("/").map(encodeURIComponent).join("/");
  const cover = (j) => { const last = j.results?.[j.results.length - 1]; return j.full || last?.upscaled || last?.file || null; };
  // ⇆ ไฟล์อัพสเกลล่าสุดของงาน (ผลที่มีทั้ง file และ upscaled) สำหรับเทียบ Before / After
  const upOf = (j) => { const r = [...(j.results || [])].reverse().find((x) => x.upscaled && x.file); return r ? rel(r.upscaled) : ""; };
  const when = (t) => t ? new Date(t * 1000).toLocaleString("th-TH", { dateStyle: "short", timeStyle: "short" }) : "";
  const ST = { queued: "รอคิว", running: "กำลังทำ", done: "เสร็จ", error: "ผิดพลาด", cancelled: "หยุด", stopped: "หยุด" };
  const MODE = { ref2va: "Ref2VA", fl2va: "FL2VA/T2V", image: "ภาพ", v2v: "V2V", upscale: "อัพสเกล", cpp3d: "C++ 3D" };

  function jobType(j) {
    if (j.mode === "cpp3d") return "cpp3d";
    if (j.mode === "upscale") return "upscale";
    const f = cover(j);
    return f && isImg(f.filename) ? "image" : "video";
  }
  function fileType(p) {
    if (/^cpp3d\//.test(p)) return "cpp3d";
    if (/_UP-/.test(p)) return "upscale";
    return isImg(p) ? "image" : "video";
  }
  const typeOk = (t) => G.type === "all" || G.type === t || (G.type === "video" && (t === "upscale" || t === "cpp3d"));

  async function load() {
    if (G.loading) return;
    G.loading = true; G.dirty = false;
    if (!G.jobs.length && !G.files.length) render();
    try {
      const [jobs, files] = await Promise.all([api("api/jobs").catch(() => []), api("api/outputs?limit=400").catch(() => ({ items: [] }))]);
      G.jobs = jobs; G.files = files.items || [];
    } finally { G.loading = false; }
    render();
  }

  function media(url, img) {
    return img ? `<img loading="lazy" src="${url}" alt="">` : `<video muted loop playsinline preload="none" data-src="${url}#t=0.4"></video>`;
  }
  function acts(o) {
    const b = [];
    if (o.url) b.push(`<button data-a="open" title="เปิดในจอผลลัพธ์ของหน้าสร้างงาน">▶ เปิด</button>`);
    if (o.url && !o.img) b.push(`<button data-a="up" title="✨ อัพสเกลไฟล์นี้ (ไม่เจนใหม่)">✨</button>`, `<button data-a="v2v" title="🎥 ใช้เป็นวิดีโอต้นแบบ (V2V โคลนการเคลื่อนไหว)">🎥</button>`);
    else if (o.url && o.img) b.push(`<button data-a="up" title="🖼 Upscale Image (4x-UltraSharp / SeedVR2)">✨</button>`);
    if (o.url && o.img) b.push(`<button data-a="story" title="🎬 ใช้ภาพนี้ล็อกตัวละคร + สไตล์ แล้วแตกเป็น Storyboard">🎬</button>`);
    if (o.cmp) b.push(`<button data-a="cmp" data-cmp="${esc(o.cmp)}" title="⇆ เทียบ Before / After กับไฟล์ต้นฉบับ">⇆</button>`);
    if (o.reuse) b.push(`<button data-a="reuse" title="♻ ดึง Prompt, Seed, Aspect และภาพอ้างอิงของงานนี้กลับมา">♻</button>`);
    if (o.dl) b.push(`<a class="btnlike" href="${o.url}" download title="ดาวน์โหลด">⬇</a>`);
    b.push(`<button data-a="del" class="gdel" title="🗑 ลบ (เลือกได้ว่าจะซ่อนจากหน้าเว็บ หรือลบไฟล์ใน Drive ด้วย)">🗑</button>`);
    return b.join("");
  }

  function render() {
    if (document.body.dataset.view !== "gallery") return;
    const q = G.q.toLowerCase();
    let html = "", n = 0, total = 0;
    if (G.src === "jobs") {
      const list = G.jobs.filter((j) => typeOk(jobType(j)) && (!q || [j.name, j.preset_label, j.prompt].join(" ").toLowerCase().includes(q)));
      total = list.length;
      html = list.slice(0, G.limit).map((j) => {
        n++;
        const f = cover(j), url = f ? outUrl(f) : "", img = f && isImg(f.filename);
        const shots = j.shots > 1 ? `${j.shots} ${j.mode === "image" ? "ภาพ" : "ช็อต"}` : "";
        return `<article class="gcard st-${j.status}" data-kind="job" data-id="${j.id}" data-rel="${f ? esc(rel(f)) : ""}" data-img="${img ? 1 : ""}">
          <div class="gthumb">${url ? media(url, img) : `<span class="gx">${j.status === "error" ? "❌" : j.status === "running" || j.status === "queued" ? "⏳" : "—"}</span>`}
            <span class="gbadge m-${esc(j.mode)}">${esc(MODE[j.mode] || j.mode)}</span>${j.status !== "done" ? `<span class="gstat">${esc(ST[j.status] || j.status)}</span>` : ""}</div>
          <div class="gbody"><b title="${esc(j.name)}">${esc(j.name.replace(/_\d{8}_\d{6}$/, ""))}</b>
            <small title="${esc(j.preset_label)}">${esc(j.preset_label)}</small>
            ${j.prompt ? `<p title="${esc(j.prompt)}">${esc(j.prompt)}</p>` : ""}
            <small class="muted">${when(j.finished_at || j.created_at)}${shots ? " · " + shots : ""}${j.full ? " · ไฟล์รวม" : ""}</small></div>
          <div class="gacts">${acts({ url, img, reuse: !["upscale", "cpp3d"].includes(j.mode), dl: !!url, cmp: upOf(j) })}</div></article>`;
      }).join("");
    } else {
      const list = G.files.filter((it) => typeOk(fileType(it.path)) && (!q || it.path.toLowerCase().includes(q)));
      total = list.length;
      html = list.slice(0, G.limit).map((it) => {
        n++;
        const url = fileUrl(it.path), img = isImg(it.path), t = fileType(it.path);
        return `<article class="gcard" data-kind="file" data-rel="${esc(it.path)}" data-img="${img ? 1 : ""}">
          <div class="gthumb">${media(url, img)}<span class="gbadge m-${t}">${{ video: "วิดีโอ", image: "ภาพ", upscale: "อัพสเกล", cpp3d: "C++ 3D" }[t]}</span></div>
          <div class="gbody"><b title="${esc(it.path)}">${esc(it.path.split("/").pop())}</b>
            <small class="muted">${esc(it.path.includes("/") ? it.path.slice(0, it.path.lastIndexOf("/") + 1) : "outputs/")} · ${it.size_mb} MB</small>
            <small class="muted">${when(it.mtime)}</small></div>
          <div class="gacts">${acts({ url, img, dl: true, cmp: /_UP[-_]/.test(it.path) ? it.path : "" })}</div></article>`;
      }).join("");
    }
    $("#galGrid").innerHTML = html || `<div class="empty gempty">${G.loading ? "กำลังโหลด..." : q ? `ไม่พบผลงานที่ตรงกับ “${esc(G.q)}”` : "ยังไม่มีผลงาน · เริ่มสร้างได้ที่แท็บ 🎬 สร้างงาน"}</div>`;
    setText("#galCount", `${Math.min(n, total)} / ${total} ${G.src === "jobs" ? "งาน" : "ไฟล์"}`);
    $("#galMore").hidden = total <= G.limit;
    // โหลดวิดีโอเฉพาะการ์ดที่มองเห็น และเล่นตัวอย่างเมื่อชี้
    const io = new IntersectionObserver((es) => es.forEach((e) => {
      if (!e.isIntersecting) return;
      const v = e.target; if (!v.src) { v.preload = "metadata"; v.src = v.dataset.src; }
      io.unobserve(v);
    }), { rootMargin: "200px" });
    $$("#galGrid video").forEach((v) => io.observe(v));
  }

  $("#galGrid").addEventListener("click", (e) => {
    const card = e.target.closest(".gcard"); if (!card) return;
    const b = e.target.closest("[data-a]");
    const relp = card.dataset.rel, img = !!card.dataset.img, url = relp ? fileUrl(relp) : "";
    const a = b?.dataset.a || (e.target.closest(".gthumb") && relp ? "open" : null);
    if (!a) return;
    if (a === "open") {
      const parts = relp.split("/"); const filename = parts.pop();
      RMB.showResult({ filename, subfolder: parts.join("/") }); RMB.setView("studio");
    } else if (a === "up") RMB.openUpscale?.([relp]);
    else if (a === "v2v") RMB.useAsV2V?.(relp);
    else if (a === "cmp") RMB.compare?.(b.dataset.cmp);
    else if (a === "story") RMB.toStoryFromOutput?.(relp, G.jobs.find((j) => j.id === card.dataset.id)?.prompt || "");
    else if (a === "reuse") RMB.reuseJob(card.dataset.id);
    else if (a === "del") {
      const t = card.dataset.kind === "job" ? { job_id: card.dataset.id, name: $("b", card).title, url, img } : { file: relp, name: relp.split("/").pop(), url, img };
      RMB.askDelete?.(t);
    }
  });
  $("#galGrid").addEventListener("mouseover", (e) => { const v = e.target.closest(".gthumb")?.querySelector("video"); if (v && v.src && v.paused) v.play().catch(() => {}); });
  $("#galGrid").addEventListener("mouseout", (e) => { const v = e.target.closest(".gthumb")?.querySelector("video"); if (v && !v.paused && !e.relatedTarget?.closest?.(".gthumb")) v.pause(); });

  $$("#galSrc button").forEach((b) => {
    b.classList.toggle("on", b.dataset.src === G.src);
    b.onclick = () => { G.src = b.dataset.src; localStorage.rmbGalSrc = G.src; G.limit = 60; $$("#galSrc button").forEach((x) => x.classList.toggle("on", x === b)); render(); };
  });
  $$("#galType button").forEach((b) => b.onclick = () => { G.type = b.dataset.t; G.limit = 60; $$("#galType button").forEach((x) => x.classList.toggle("on", x === b)); render(); });
  let qT = 0;
  $("#galSearch").oninput = (e) => { clearTimeout(qT); qT = setTimeout(() => { G.q = e.target.value.trim(); G.limit = 60; render(); }, 200); };
  $("#galRefresh").onclick = load;
  $("#galMoreBtn").onclick = () => { G.limit += 60; render(); };

  RMB.galleryShown = () => { if (G.dirty) load(); else render(); };
  RMB.galleryDirty = () => { G.dirty = true; if (document.body.dataset.view === "gallery") load(); };
})();
