/* v2.8 · จุดสีหน้าหัวข้อการ์ดบอกสถานะจริง
   เขียว = หมวดนี้ถูกใช้งานอยู่ (กะพริบช้า ๆ ระหว่างเรนเดอร์) · ม่วง = พร้อมใช้ แต่ยังไม่ได้เลือก/ใส่อะไร · ส้ม = ไฟล์ไม่ครบหรือตั้งค่าขาด
   คำนวณจากค่าในหน้า (S) + RMB.state ทุก 0.7 วิ (เบามาก เปลี่ยน DOM เฉพาะตอนสถานะเปลี่ยน) */
"use strict";
(() => {
  // หาจุดของแต่ละการ์ดจากข้อความหัวการ์ด (ไม่ต้องแก้ markup หลายที่)
  const MAP = [
    ["model", "โมเดลหลัก"], ["lora", "รายการ LoRA"], ["refmod", "RefMod ตัวละคร"], ["refs", "ไฟล์อ้างอิง"],
    ["output", "แสดงผลลัพธ์ล่าสุด"], ["prompt", "คำสั่งบรรยาย"], ["aspect", "แนวภาพ"], ["dur", "ความยาววิดีโอ"],
    ["audio", "เสียง &"], ["split", "แตกสคริปต์"], ["story", "โปรเจกต์สตอรี่บอร์ด"],
  ];
  const dots = {};
  $$(".card-h").forEach((h) => {
    const t = h.textContent;
    const hit = MAP.find(([, label]) => t.includes(label));
    const d = h.querySelector(".dot");
    if (hit && d && !dots[hit[0]]) { dots[hit[0]] = d; d.classList.add("sdot-card"); }
  });

  const TIP = { on: "กำลังใช้งาน", idle: "พร้อมใช้ (ยังไม่ได้เลือก/ใส่ข้อมูล)", warn: "ไฟล์ไม่ครบหรือตั้งค่าขาด" };
  function set(key, state, why) {
    const d = dots[key];
    if (!d) return;
    const live = state === "on" && rendering();
    const cls = `dot sdot-card st-${state}${live ? " live" : ""}`;
    if (d.className !== cls) d.className = cls;
    const tip = why || TIP[state];
    if (d.title !== tip) d.title = tip;
  }
  const rendering = () => !!(RMB.status?.busy?.rendering || ["running", "queued"].includes(RMB.job?.status));
  const preset = () => { try { return RMB.curPreset?.() || {}; } catch (_) { return {}; } };
  const promptText = () => (S.storyboard ? S.shots.map((x) => x.prompt).join("\n") : S.prompt) || "";

  function refsUsed(text) {   // แท็กที่อ้างถึงใน Prompt แต่ช่องยังว่าง
    const miss = [];
    for (const [tag, arr, get] of [["Picture", S.pictures, (x) => x?.file], ["Video", S.videos, (x) => x], ["Audio", S.audios, (x) => x]]) {
      for (const m of text.matchAll(new RegExp(`<${tag} (\\d+)>`, "g"))) if (!get(arr[+m[1] - 1])) miss.push(`<${tag} ${m[1]}>`);
    }
    return [...new Set(miss)];
  }

  function update() {
    if (!RMB.state || typeof S === "undefined") return;
    const p = preset(), text = promptText(), busy = rendering();
    // โมเดลหลัก
    if (p.missing?.length) set("model", "warn", `ขาดไฟล์โมเดล ${p.missing.length} ไฟล์ (โหลดในขั้นที่ 3)`);
    else if (p.key) set("model", "on", `ใช้ ${p.label}${busy ? " · กำลังเรนเดอร์" : ""}`);
    else set("model", "idle");
    // LoRA + Turbo
    const loraNames = new Set(RMB.state.loras || []);
    const loras = S.loras.filter((l) => l.file);
    const lostLora = loras.filter((l) => loraNames.size && !loraNames.has(l.file));
    const turbo = !!(S.turbo && p.has_turbo);
    if (lostLora.length || S.loras.some((l) => !l.file)) set("lora", "warn", lostLora.length ? `ไม่พบไฟล์ LoRA ${lostLora.length} ไฟล์` : "มีแถว LoRA ที่ยังไม่ได้เลือกไฟล์");
    else if (loras.length || turbo) set("lora", "on", [loras.length ? `LoRA ${loras.length} ไฟล์` : "", turbo ? "Turbo LoRA" : ""].filter(Boolean).join(" + "));
    else set("lora", "idle");
    // RefMod ตัวละคร (คลังภาพใน refmods/)
    const imgs = RMB.state.media?.images || [];
    const names = new Set(imgs.map((f) => f.split("/").pop().replace(/\.[^.]+$/, "").toLowerCase()));
    const ats = [...text.matchAll(/@([\w\-ก-๙]+)/g)].map((m) => m[1]);
    const lostAt = ats.filter((n) => !names.has(n.toLowerCase()));
    const picUsed = S.pictures.some((x) => x.file && imgs.includes(x.file));
    if (lostAt.length) set("refmod", "warn", `ไม่พบตัวละคร @${lostAt.join(", @")} ใน refmods/`);
    else if (picUsed || ats.length) set("refmod", "on", "มีตัวละครจาก refmods/ ถูกใช้งาน");
    else set("refmod", "idle", imgs.length ? `มี ${imgs.length} ภาพใน refmods/ ยังไม่ได้เลือก` : "refmods/ ยังว่าง");
    // ไฟล์อ้างอิง
    const miss = refsUsed(text);
    const any = S.pictures.some((x) => x.file) || S.videos.some(Boolean) || S.audios.some(Boolean) || S.firstFrame || S.lastFrame || (p.mode === "v2v" && S.ctrlVideo);
    if (miss.length) set("refs", "warn", `Prompt อ้างถึง ${miss.join(" ")} แต่ช่องยังว่าง`);
    else if (p.mode === "v2v" && !S.ctrlVideo) set("refs", "warn", "โหมด V2V ต้องเลือกวิดีโอต้นแบบ");
    else if (p.mode === "fl2va" && S.inMode === "fl2v" && !S.firstFrame) set("refs", "warn", "โหมด FL2V ต้องเลือกเฟรมแรก");
    else if (any) set("refs", "on", "มีไฟล์อ้างอิงถูกใช้งาน");
    else set("refs", "idle");
    // Prompt / สตอรี่บอร์ด
    const emptyShots = S.storyboard ? S.shots.filter((x) => !x.prompt.trim()).length : 0;
    if (!text.trim()) set("prompt", "idle", "ยังไม่ได้พิมพ์คำบรรยาย");
    else if (emptyShots) set("prompt", "warn", `มี ${emptyShots} ช็อตที่ยังว่าง`);
    else set("prompt", "on");
    set("story", S.shots.length && S.shots.every((x) => x.prompt.trim()) ? "on" : S.shots.some((x) => x.prompt.trim()) ? "warn" : "idle",
      emptyShots ? `มี ${emptyShots} ช็อตที่ยังว่าง` : undefined);
    set("split", RMB.state.ai?.enabled ? "idle" : "warn", RMB.state.ai?.enabled ? "พร้อมใช้ Gemini" : "ไม่มี GEMINI_API_KEY (ปุ่มนี้ใช้ไม่ได้)");
    // ผลลัพธ์ + การ์ดที่ใช้ตอนเรนเดอร์
    set("output", busy ? "on" : (!$("#stageVideo")?.hidden || !$("#stageImage")?.hidden) ? "on" : "idle", busy ? "กำลังเรนเดอร์" : undefined);
    for (const k of ["aspect", "dur", "audio"]) set(k, busy ? "on" : "idle", busy ? "กำลังใช้กับงานที่เรนเดอร์อยู่" : "ตั้งค่าแล้ว พร้อมเรนเดอร์");
  }
  RMB.cardDots = update;
  setInterval(() => { if (!document.hidden) update(); }, 700);
})();

/* v2.8 · RAM / VRAM สดข้างยอด CU + 🧹 เคลียร์ VRAM (เรียก /free ของ ComfyUI) */
(() => {
  const hot = (p) => (p >= 90 ? "hot" : p >= 75 ? "warm" : "");
  RMB.tickHandlers.push((st) => {
    if (!st) return;
    const g = st.gpu || {}, sy = st.system || {};
    const rp = sy.ram_total_gb ? (100 * sy.ram_used_gb) / sy.ram_total_gb : 0;
    const vp = g.vram_total_gb ? (100 * g.vram_used_gb) / g.vram_total_gb : 0;
    setText("#mhRam", sy.ram_total_gb ? `${(+sy.ram_used_gb).toFixed(1)}/${Math.round(sy.ram_total_gb)}G` : "–");
    setText("#mhVram", g.available ? `${(+g.vram_used_gb).toFixed(1)}/${Math.round(g.vram_total_gb)}G` : "ไม่มี GPU");
    $("#mhRamBar").style.width = rp.toFixed(1) + "%"; $("#mhRamBar").className = hot(rp);
    $("#mhVramBar").style.width = vp.toFixed(1) + "%"; $("#mhVramBar").className = hot(vp);
    $("#memHud").dataset.tip = `System RAM ${sy.ram_used_gb ?? "?"} / ${sy.ram_total_gb ?? "?"} GB (${rp.toFixed(0)}%)\n` +
      (g.available ? `GPU VRAM ${g.vram_used_gb} / ${g.vram_total_gb} GB (${vp.toFixed(0)}%) · ${g.name}` : "ไม่พบ GPU");
    $("#mhFree").disabled = !!st.busy?.rendering;
    $("#mhFree").title = st.busy?.rendering ? "เคลียร์ VRAM ไม่ได้ระหว่างเรนเดอร์" : "🧹 เคลียร์ VRAM: เอาโมเดลออกจากหน่วยความจำ ComfyUI (เรียก /free)";
  });
  $("#mhFree").onclick = async (e) => {
    const b = e.currentTarget, before = RMB.status?.gpu?.vram_used_gb;
    b.disabled = true; b.classList.add("spin");
    try {
      await api("api/free", {});
      setTimeout(() => {
        const after = RMB.status?.gpu?.vram_used_gb;
        toast(before != null && after != null ? `🧹 เคลียร์ VRAM แล้ว ${(+before).toFixed(1)} → ${(+after).toFixed(1)} GB` : "🧹 สั่งเคลียร์ VRAM แล้ว", 4500);
      }, 2500);
    } catch (err) { toast("เคลียร์ VRAM ไม่ได้: " + err.message, 5000); }
    finally { setTimeout(() => { b.disabled = false; b.classList.remove("spin"); }, 2500); }
  };
})();
