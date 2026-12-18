/* 🗑 ลบการ์ดประวัติ (ซ่อนจากหน้าเว็บ / ลบถาวรจาก Drive) + ⌨ คีย์ลัด Prompt (2 บรรทัด, เรียงตามความถี่, เพิ่ม/ลบพรีเซต) */
(function () {
  // ==================================================================== 🗑 ลบการ์ดประวัติ
  let target = null;
  // t.kind: (ไม่ระบุ) = การ์ดประวัติ 2 ตัวเลือก · "output" = ไฟล์ใน outputs/ · "refmod" = ไฟล์ใน refmods/
  // ไฟล์: สเตป 1 = กดลบที่การ์ด → เปิดกล่องนี้ (ชื่อไฟล์ + คำเตือน) · สเตป 2 = กด "ยืนยันลบถาวร"
  RMB.askDelete = (t) => {
    target = t;
    const file = !!t.kind;
    const base = t.kind === "refmod" ? "refmods" : "outputs";
    $("#delTitle").firstChild.textContent = file ? `🗑 ลบไฟล์ใน ${base}/` : "🗑 ลบการ์ดประวัติ";
    $("#delName").textContent = t.name || t.file || "";
    $("#delFiles").textContent = t.file ? `${base}/${t.file}` : "ไฟล์ทุกช็อต + ไฟล์อัพสเกล + ไฟล์รวมของงานนี้";
    $("#delThumb").innerHTML = t.url ? (t.img ? `<img src="${t.url}" alt="">` : `<video muted preload="metadata" src="${t.url}#t=0.4"></video>`) : "";
    $("#delNote").textContent = "";
    $("#delUi").hidden = file;
    $("#delWarn").hidden = !file;
    $("#delWarn").textContent = !file ? "" : t.kind === "refmod"
      ? "♻ ไฟล์นี้จะถูกย้ายไปถังขยะ _System/trash/refmods/ บน Google Drive (กู้คืนได้ที่ Clone & Assets โหมด v3)"
      : `⚠️ ไฟล์นี้จะถูกลบออกจาก WORK_DIR/${base}/ บน Google Drive ถาวร กู้คืนจาก Studio ไม่ได้` +
      (t.kind === "output" ? " (ภาพปกและไฟล์ .json ที่ชื่อเดียวกันจะถูกลบด้วย)" : "");
    $("#delUi").disabled = $("#delBoth").disabled = false;
    $("#delBoth").classList.remove("armed");
    $("#delBoth b").textContent = t.kind === "refmod" ? "🗑 ย้ายไปถังขยะ" : file ? "🔥 ยืนยันลบถาวร" : "🔥 ลบออกทั้งสองที่ (ลบถาวรจาก Drive)";
    $("#delBothS").textContent = t.kind === "refmod" ? `ย้าย ${base}/${t.file} ไป _System/trash/` : file ? `ลบ ${base}/${t.file} ทันที` : "ลบไฟล์วิดีโอ .mp4, ภาพปก .png/.jpg และไฟล์เมตา .json ของงานนี้ออกจาก outputs/ ทันที กู้คืนจาก Studio ไม่ได้";
    openModal("#delModal");
  };

  async function doDelete(mode) {
    if (!target) return;
    const body = { mode, ...(target.job_id ? { job_id: target.job_id } : { file: target.file }) };
    $("#delUi").disabled = $("#delBoth").disabled = true;
    $("#delNote").textContent = mode === "both" ? "กำลังลบไฟล์จาก Drive..." : "กำลังซ่อน...";
    try {
      if (target.kind === "refmod") {
        const r = await api("api/delete_refmod", { file: target.file });
        $("#delModal").hidden = true;
        toast(`🗑 ย้าย refmods/${target.file} ไปถังขยะแล้ว (กู้คืนได้)`, 4500);
        if (RMB.state) RMB.state.media = r.media;
        RMB.renderRefmods?.(); RMB.renderSlots?.();
        return;
      }
      const r = await api("api/history/delete", body);
      $("#delModal").hidden = true;
      if (mode === "ui_only") toast("🙈 ซ่อนการ์ดแล้ว ไฟล์ใน Drive ยังอยู่ (คืนได้ที่ ⚙ ตั้งค่า → 👁 แสดงการ์ดที่ซ่อนไว้)", 5500);
      else toast(`🔥 ลบถาวรแล้ว ${r.deleted.length} ไฟล์${r.refused?.length ? ` · ลบไม่ได้ ${r.refused.length}` : ""}`, 5500);
      afterChange(target);
    } catch (e) {
      $("#delNote").textContent = "❌ " + e.message;
      $("#delUi").disabled = $("#delBoth").disabled = false;
    }
  }
  $("#delUi").onclick = () => doDelete("ui_only");
  $("#delBoth").onclick = () => {   // กดสองครั้งเพื่อยืนยันการลบถาวร
    const b = $("#delBoth");
    if (target?.kind) return doDelete("both");   // ไฟล์: กล่องนี้คือสเตปยืนยันแล้ว
    if (!b.classList.contains("armed")) { b.classList.add("armed"); $("#delBoth b").textContent = "⚠ กดอีกครั้งเพื่อยืนยันลบถาวร"; return; }
    doDelete("both");
  };

  function afterChange(t) {
    // เอาการ์ดออกจากจอทันที แล้วโหลดรายการใหม่
    if (t.job_id) $$(`#histStrip .hcard[data-id="${CSS.escape(t.job_id)}"]`).forEach((c) => c.remove());
    if (t.file) $$("#recentStrip .ocard").forEach((c) => { if (c.dataset.path === t.file) c.remove(); });
    loadHistoryStrip();
    const rs = $("#recentStrip"); if (rs) rs.dataset.key = "";
    if (document.body.classList.contains("view-dashboard")) window.RMBDash?.dashShown();
    if (t.file) $$("#folderFiles figure").forEach((f) => { if (f.dataset.path === t.file) f.remove(); });
    if (t.kind === "output" && !$("#folderModal").hidden) RMB.loadFolder?.();
    $$("#galGrid .gcard").forEach((c) => { if ((t.job_id && c.dataset.id === t.job_id) || (t.file && c.dataset.rel === t.file)) c.hidden = true; });
    RMB.galleryDirty?.();
    RMB.refreshHiddenCount();
  }

  RMB.afterDelete = afterChange;   // v3 v2.32: กล่องลบใหม่ใช้ตัวเอาการ์ดออก / โหลดรายการใหม่ชุดเดียวกัน

  RMB.refreshHiddenCount = () => api("api/history/hidden").then((r) => {
    $("#hiddenCount").textContent = r.count; $("#unhideBtn").disabled = !r.count;
  }).catch(() => {});
  $("#unhideBtn").onclick = async () => {
    const r = await api("api/history/unhide", {});
    toast(`👁 แสดงการ์ดที่ซ่อนไว้กลับมา ${r.restored} รายการ`);
    afterChange({});
  };

  // ปุ่ม ✕ บนการ์ด "ผลงานล่าสุด" ในหน้า Dashboard (การ์ดสร้างใหม่ทุกครั้งที่รีเฟรช จึงผูกแบบ delegate)
  const rs = $("#recentStrip");
  if (rs) {
    new MutationObserver(() => {
      rs.querySelectorAll(".ocard:not([data-path])").forEach((c) => {
        const a = c.querySelector(".meta b[title]");
        if (!a) return;
        c.dataset.path = a.title;
        const thumb = c.querySelector(".thumb");
        const x = document.createElement("button");
        x.className = "odel"; x.title = "🗑 ลบการ์ดนี้"; x.setAttribute("aria-label", "ลบการ์ด"); x.textContent = "✕";
        x.onclick = (e) => {
          e.stopPropagation();
          const url = "api/outputs/" + a.title.split("/").map(encodeURIComponent).join("/");
          RMB.askDelete({ file: a.title, name: a.title.split("/").pop(), url, img: !/\.(mp4|webm|mov|mkv)$/i.test(a.title) });
        };
        thumb.appendChild(x);
      });
    }).observe(rs, { childList: true });
  }

  // ==================================================================== ⌨ คีย์ลัด Prompt
  const box = $("#chips");
  const LS = "rmbChipUsage";
  let chips = [], expanded = localStorage.rmbChipsOpen === "1", editing = false, hiddenN = 0, dirty = false, resortT = 0;
  const local = () => { try { return JSON.parse(localStorage[LS] || "{}"); } catch (_) { return {}; } };

  function sorted() {
    return chips.filter((c) => editing || !c.hidden).slice().sort((a, b) =>
      (b.usageCount - a.usageCount) || (b.lastUsed - a.lastUsed) || (a.order - b.order));
  }

  function adopt(state) {
    chips = state.chips || [];
    hiddenN = state.hidden || 0;
    const u = local();   // localStorage ← ค่ารวมจาก Drive
    chips.forEach((c) => { const l = u[c.id] || {}; c.usageCount = Math.max(c.usageCount, l.usageCount || 0); c.lastUsed = Math.max(c.lastUsed, l.lastUsed || 0); u[c.id] = { usageCount: c.usageCount, lastUsed: c.lastUsed }; });
    localStorage[LS] = JSON.stringify(u);
    render();
  }

  async function load() {
    try { adopt(await api("api/chips/sync", { usage: local() })); }
    catch (_) {   // เซิร์ฟเวอร์ยังไม่พร้อม: ใช้ชุดเริ่มต้นจาก registry
      chips = (RMB.state?.chips || []).map((c, i) => ({ id: "d:" + c.label.trim().toLowerCase().replace(/\s+/g, " "), label: c.label, text: c.text, custom: false, order: i, usageCount: 0, lastUsed: 0 }));
      adopt({ chips });
    }
  }

  function chipHTML(c) {
    const cls = [/dialogue|speak/i.test(c.text) ? "dlg" : "", c.custom ? "mine" : "", c.hidden ? "off" : ""].filter(Boolean).join(" ");
    const tip = `${c.text}${c.usageCount ? `\nใช้ไป ${c.usageCount} ครั้ง` : ""}${c.custom ? "\n(พรีเซตของฉัน)" : ""}`;
    const x = editing ? (c.hidden ? `<i class="cx" data-restore title="คืนปุ่มนี้">↺</i>` : `<i class="cx" title="${c.custom ? "ลบพรีเซตนี้" : "ซ่อนปุ่มเริ่มต้นนี้"}">✕</i>`) : "";
    return `<button class="chip ${cls}" data-id="${esc(c.id)}" title="${esc(tip)}">${esc(c.label)}${x}</button>`;
  }

  function render() {
    if (!box) return;
    const list = sorted();
    box.classList.toggle("open", expanded);
    box.classList.toggle("editing", editing);
    box.innerHTML = list.map(chipHTML).join("") +
      `<span class="chip-ctl"><button class="ctl more" data-act="toggle"></button>` +
      `<button class="ctl add" data-act="add" title="เพิ่มคีย์ลัดของคุณเอง">＋ พรีเซต</button>` +
      (expanded ? `<button class="ctl" data-act="edit" title="ลบพรีเซตของฉัน / ซ่อนปุ่มเริ่มต้น">${editing ? "✓ เสร็จ" : "✎ จัดการ"}</button>` : "") +
      (expanded && editing && hiddenN ? `<button class="ctl" data-act="restore">↺ คืนปุ่มที่ซ่อน (${hiddenN})</button>` : "") + `</span>`;
    layout();
  }
  RMB.Chips = { render: () => render(), load,
    // v2.13 Shot Editor (🎥 Camera Templates): อ่านรายการเดียวกัน + แทรกแบบเดียวกับคลิกปุ่มคีย์ลัด (นับสถิติการใช้)
    list: () => sorted().filter((c) => !c.hidden),
    pick: (id) => { const c = chips.find((x) => x.id === id); if (c) { insertChip(c.text); use(c); } } };

  function layout() {   // ย่อ = แสดง 2 บรรทัดแรก ปุ่ม ▾ ทั้งหมด อยู่ท้ายบรรทัดที่ 2
    const btns = $$(".chip", box), ctl = $(".chip-ctl", box), more = $(".more", box);
    if (!more) return;
    btns.forEach((b) => (b.hidden = false));
    more.hidden = false;
    if (expanded) { more.textContent = "▴ ย่อเก็บ"; return; }
    more.textContent = "▾ ทั้งหมด";
    if (!btns.length || !box.offsetParent) return;
    const tops = [...new Set(btns.map((b) => b.offsetTop))].sort((a, b) => a - b);
    const row2 = tops[1] ?? tops[0];
    if (tops.length <= 2 && ctl.offsetTop <= row2) { more.hidden = true; return; }
    let hidden = 0;
    more.textContent = "▾ ทั้งหมด (+99)";   // วัดด้วยความกว้างสูงสุดของป้าย
    btns.forEach((b) => { if (b.offsetTop > row2) { b.hidden = true; hidden++; } });
    for (let i = btns.length - 1; i >= 0 && ctl.offsetTop > row2; i--) if (!btns[i].hidden) { btns[i].hidden = true; hidden++; }
    more.textContent = `▾ ทั้งหมด (+${hidden})`;
    if (!hidden && ctl.offsetTop <= row2) more.hidden = true;
  }
  let lastW = 0;
  if (box && "ResizeObserver" in window) new ResizeObserver(() => { if (box.clientWidth !== lastW) { lastW = box.clientWidth; if (!expanded) layout(); } }).observe(box);

  function use(c) {
    c.usageCount += 1; c.lastUsed = Date.now() / 1000;
    const u = local(); u[c.id] = { usageCount: c.usageCount, lastUsed: c.lastUsed }; localStorage[LS] = JSON.stringify(u);
    api("api/chips/use", { id: c.id }).catch(() => {});   // ออฟไลน์: ค่าใน localStorage จะซิงก์ตอนโหลดครั้งถัดไป
    // จัดเรียงใหม่หลังเลิกใช้งานแถบนี้ (ไม่ให้ปุ่มกระโดดใต้นิ้วระหว่างกดต่อเนื่อง)
    dirty = true; clearTimeout(resortT); resortT = setTimeout(resort, 6000);
  }
  function resort() { if (dirty) { dirty = false; render(); } }
  box?.addEventListener("pointerleave", () => { clearTimeout(resortT); resortT = setTimeout(resort, 800); });

  box?.addEventListener("click", async (e) => {
    const act = e.target.closest(".ctl")?.dataset.act;
    if (act === "toggle") { expanded = !expanded; localStorage.rmbChipsOpen = expanded ? "1" : "0"; if (!expanded) editing = false; return render(); }
    if (act === "add") { $("#chipLabel").value = ""; $("#chipText").value = ""; openModal("#chipModal"); return setTimeout(() => $("#chipLabel").focus(), 30); }
    if (act === "edit") { editing = !editing; return render(); }
    if (act === "restore") { return adopt(await api("api/chips/restore", {})); }
    const b = e.target.closest(".chip");
    if (!b) return;
    const c = chips.find((x) => x.id === b.dataset.id);
    if (!c) return;
    if (editing) {
      if (e.target.closest("[data-restore]")) return adopt(await api("api/chips/restore", {}));
      if (!e.target.closest(".cx")) return;
      if (c.custom && !confirmOnce(b)) return;
      try { adopt(await api("api/chips/remove", { id: c.id })); toast(c.custom ? `ลบพรีเซต “${c.label}” แล้ว` : `ซ่อน “${c.label}” แล้ว (กด ↺ เพื่อคืน)`); } catch (err) { toast(err.message); }
      return;
    }
    insertChip(c.text); use(c);
  });
  function confirmOnce(b) {   // ลบพรีเซตของฉัน: กด ✕ สองครั้ง
    if (b.classList.contains("armed")) return true;
    b.classList.add("armed"); setTimeout(() => b.classList.remove("armed"), 2500);
    toast("กด ✕ อีกครั้งเพื่อลบพรีเซตนี้", 2500); return false;
  }

  $("#chipSave").onclick = async () => {
    const label = $("#chipLabel").value.trim(), text = $("#chipText").value.trim();
    if (!label || !text) return toast("ใส่ชื่อปุ่มและข้อความ Prompt ก่อน");
    try {
      adopt(await api("api/chips/custom", { label, text }));
      $("#chipModal").hidden = true; toast(`＋ เพิ่มพรีเซต “${label}” แล้ว`);
    } catch (err) { toast(err.message, 5000); }
  };
  $("#chipText").addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.stopPropagation(); $("#chipSave").click(); } });

  load();
})();
