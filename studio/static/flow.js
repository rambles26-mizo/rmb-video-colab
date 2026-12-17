// RMB Video Studio · v2.7 โหมดอินพุต 6 แบบ (หน้า 🎬 สร้างงาน)
//   🖼 Prompt → Image → Storyboard · 📝 Prompt → Video (T2V) · 🧍 Image Ref → Video (I2V/Ref2V)
//   🎞 Image Ref → Storyboard · 🎥 Ref Video → Image / Clone (V2I / V2V) · ⏭ First-Last Frame → Video (FL2V)
// ทุกโหมดใช้ preset เดิมใน registry (ref2va / fl2va / image) + โหมดใหม่ v2v (Wan VACE)
"use strict";
(() => {
  const IN = {
    p2i: { mode: "image", label: "Prompt → Image",
      hint: "🖼 สร้างภาพหลักจากข้อความ (Flux / H3 Image) เสร็จแล้วกด <b>🎬 แตกเป็น Storyboard</b> ใต้จอผลลัพธ์ ระบบจะล็อกตัวละครและสไตล์จากภาพนี้ให้ทุกช็อต" },
    t2v: { mode: "fl2va", label: "Prompt → Video",
      hint: "📝 วิดีโอจากข้อความล้วน (MiniMax H3 T2V, Wan, Hunyuan) ไม่ใช้ภาพเริ่ม/ภาพจบ" },
    i2v: { mode: "ref2va", label: "Image Ref → Video",
      hint: "🧍 ใส่ภาพตัวละคร/ภาพอ้างอิงในช่อง &lt;Picture N&gt; ทางซ้าย แล้วอ้างถึงในพรอมต์ (MiniMax H3 Ref2VA · รับวิดีโอ/เสียงอ้างอิงได้ด้วย)" },
    i2s: { mode: "ref2va", label: "Image Ref → Storyboard",
      hint: "🎞 ภาพใน &lt;Picture 1&gt; = ภาพหลักที่ล็อกตัวละคร + สไตล์ พิมพ์เรื่องทั้งฉากเป็นภาษาไทยในกล่อง Prompt แล้วกด <b>🎬 แตกเป็น Storyboard</b>" },
    v2x: { mode: null, label: "Ref Video → Clone", hint: "" },
    fl2v: { mode: "fl2va", label: "First-Last → Video",
      hint: "⏭ เลือกภาพเฟรมแรกและเฟรมสุดท้ายทางซ้าย (MiniMax H3 FL2VA) โมเดลสร้างการเคลื่อนไหวระหว่างสองภาพ" },
  };
  const V2X_HINT = {
    v2i: "🖼 V2I: ดึงคีย์เฟรมจากวิดีโอต้นแบบไปเป็นภาพอ้างอิง/เฟรมแรก หรือให้ Gemini อ่านสไตล์ภาพแล้วเขียน Prompt ให้ (ปุ่มหลัก = สร้างภาพนิ่ง)",
    v2v: "🎥 V2V: โคลนท่าทาง/การเคลื่อนกล้องจากวิดีโอต้นแบบด้วย Wan VACE แล้วเปลี่ยนหน้าตาตาม Prompt (16 fps, ไม่มีเสียง)",
  };
  const modeFor = (k) => k === "v2x" ? (S.v2xSub === "v2i" ? "image" : "v2v") : IN[k]?.mode;
  const media = () => RMB.state?.media || { images: [], videos: [] };
  const V = { frames: [] };

  function inferIn() {
    if (S.inMode && IN[S.inMode] && modeFor(S.inMode) === S.mode) return S.inMode;
    return { image: "p2i", fl2va: S.lastFrame ? "fl2v" : "t2v", ref2va: "i2v", v2v: "v2x" }[S.mode] || "i2v";
  }
  RMB.curInMode = inferIn;   // Unified Shell (shell.js) ใช้ไฮไลต์ Image Studio / Video Studio ในเมนูซ้าย
  RMB.inModeLabel = () => { const k = inferIn(); return k === "v2x" ? (S.v2xSub === "v2i" ? "V2I" : "V2V") : IN[k]?.label; };

  RMB.setInMode = (k) => {
    if (!IN[k]) return;
    S.inMode = k; S.mode = modeFor(k);
    if (S.mode === "v2v" && !RMB.presetsForMode("v2v").length) toast("ยังไม่มี preset V2V ใน registry กด ⟳ Sync เพื่อดึงโค้ดล่าสุด", 6000);
    if (document.body.dataset.view !== "studio") RMB.setView("studio");
    RMB.applyUI(); RMB.save();
  };
  $$("#inModes button").forEach((b) => b.onclick = () => RMB.setInMode(b.dataset.in));

  // First-Last ใช้เฉพาะโมเดลที่รับเฟรมแรก/เฟรมจบได้
  RMB.presetFilter = (list) => {
    if (inferIn() === "fl2v") { const f = list.filter((p) => p.last_frame || p.chain === "input" || p.chain === "variant"); return f.length ? f : list; }
    return list;
  };

  RMB.idleLabel = () => {
    if (S.storyboard) return "🚀 เรนเดอร์ทั้งโปรเจกต์";
    const k = inferIn();
    return k === "i2s" ? "🎬 แตกเป็น Storyboard" : k === "p2i" ? "🖼 สร้างภาพหลัก" : k === "v2x" ? (S.v2xSub === "v2i" ? "🖼 สร้างภาพ" : "🎥 โคลนวิดีโอ") : "🚀 เรนเดอร์";
  };
  function refreshBtn() {
    const busy = RMB.job && (RMB.job.status === "running" || RMB.job.status === "queued");
    if (!busy) setText("#renderBtn", RMB.idleLabel());
  }

  // ------------------------------------------------------------------ หลัง applyPreset: ซ่อน/แสดงตามโหมดอินพุต
  RMB.afterPreset = () => {
    const k = inferIn();
    if (S.inMode !== k) S.inMode = k;
    $$("#inModes button").forEach((b) => b.classList.toggle("on", b.dataset.in === k));
    document.body.dataset.inmode = k;
    $("#inHint").innerHTML = k === "v2x" ? V2X_HINT[S.v2xSub] : IN[k].hint;
    const p = RMB.curPreset();
    if (k === "t2v") $("#frameBox").hidden = true;
    if (k === "fl2v") { $("#frameBox").hidden = !(p.chain === "input" || p.chain === "variant" || p.last_frame); $("#lastFrameWrap").hidden = !p.last_frame; }
    $("#v2xPanel").hidden = k !== "v2x";
    if (k === "v2x") renderV2X();
    renderLock();
    refreshBtn();
    RMB.afterPresetTabs?.();
  };

  // ------------------------------------------------------------------ 🎥 Ref Video → Image / Clone
  function opts(list, val, none) {
    return `<option value="">${none}</option>` + list.map((f) => `<option ${f === val ? "selected" : ""}>${esc(f)}</option>`).join("");
  }
  function renderV2X() {
    $$("#v2xSeg button").forEach((b) => b.classList.toggle("on", b.dataset.v === S.v2xSub));
    $("#v2iBox").hidden = S.v2xSub !== "v2i"; $("#v2vBox").hidden = S.v2xSub !== "v2v";
    const vids = media().videos || [];
    if (S.ctrlVideo && !vids.includes(S.ctrlVideo)) S.ctrlVideo = "";
    $("#v2xFile").innerHTML = opts(vids, S.ctrlVideo, vids.length ? "— เลือกวิดีโอ —" : "— ยังไม่มีวิดีโอใน refmods/ —");
    const box = $("#v2xVid"), url = S.ctrlVideo ? RMB.refUrl(S.ctrlVideo) : "";
    if (box.dataset.src !== url) {
      box.dataset.src = url;
      box.innerHTML = url ? `<video src="${url}" muted loop playsinline controls preload="metadata"></video>` : `<span class="muted small">🎥 ยังไม่ได้เลือกวิดีโอต้นแบบ<br>อัปโหลด หรือส่งมาจาก 📁 คลังผลงาน / 🧊 C++ 3D</span>`;
    }
    $$("#v2vType button").forEach((b) => b.classList.toggle("on", b.dataset.v === S.v2vType));
    $("#v2vStr").value = S.v2vStrength; setText("#v2vStrV", Number(S.v2vStrength).toFixed(2));
    const imgs = media().images || [];
    if (S.v2vRef && !imgs.includes(S.v2vRef)) S.v2vRef = "";
    $("#v2vRef").innerHTML = opts(imgs, S.v2vRef, "— ไม่ใช้ —");
    const p = RMB.curPreset(), max = p.v2v?.max_seconds || 10;
    setText("#v2vNote", S.v2xSub === "v2v" ? `ใช้ช่วง ${Math.min(+S.seconds || 5, max)} วิแรกของวิดีโอ (สูงสุด ${max} วิ · ${p.fps || 16} fps) · ปรับความยาวที่การ์ดขวา` : "");
    renderFrames();
  }
  $$("#v2xSeg button").forEach((b) => b.onclick = () => { S.v2xSub = b.dataset.v; S.mode = modeFor("v2x"); RMB.applyUI(); RMB.save(); });
  $("#v2xFile").onchange = (e) => { S.ctrlVideo = e.target.value; V.frames = []; $("#v2iOut").hidden = true; renderV2X(); RMB.save(); };
  $("#v2xUp").onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = "";
    if (!f) return;
    try { const r = await uploadFile(f); S.ctrlVideo = r.name; V.frames = []; renderV2X(); RMB.save(); }
    catch (err) { toast("อัปโหลดไม่สำเร็จ: " + err.message, 6000); }
  };
  $$("#v2vType button").forEach((b) => b.onclick = () => { S.v2vType = b.dataset.v; renderV2X(); RMB.save(); });
  $("#v2vStr").oninput = (e) => { S.v2vStrength = +e.target.value; setText("#v2vStrV", S.v2vStrength.toFixed(2)); RMB.save(); };
  $("#v2vRef").onchange = (e) => { S.v2vRef = e.target.value; RMB.save(); };

  function renderFrames() {
    $("#v2iFrames").innerHTML = V.frames.map((f) => `<button class="kf" data-n="${esc(f.name)}" title="${esc(f.name)} · ${f.t}s · คลิก = ใส่เป็นภาพอ้างอิง · ดับเบิลคลิก = เฟรมแรก">
      <img loading="lazy" src="${RMB.refUrl(f.name)}?v=${f.v || 0}" alt=""><small>${f.t}s</small></button>`).join("");
    $$("#v2iFrames .kf").forEach((b) => {
      b.onclick = () => { addPicture(b.dataset.n); toast(`🖼 ใส่ ${b.dataset.n.split("/").pop()} เป็นภาพอ้างอิงแล้ว`); };
      b.ondblclick = () => { S.firstFrame = b.dataset.n; RMB.renderRefmods(); RMB.save(); toast("⏭ ตั้งเป็นเฟรมแรกแล้ว (ใช้ในโหมด First-Last → Video)"); };
    });
  }
  $("#v2iGo").onclick = (e) => {
    if (!S.ctrlVideo) return toast("เลือกหรืออัปโหลดวิดีโอต้นแบบก่อน");
    RMB.busy(e.currentTarget, async () => {
      const r = await api("api/v2i/keyframes", { video: S.ctrlVideo, n: Number($("#v2iN").value) || 6 });
      RMB.state.media = r.media; RMB.renderRefmods();
      const v = Date.now();
      V.frames = r.frames.map((f) => ({ ...f, v }));
      renderFrames();
      toast(`🖼 ดึง ${r.frames.length} คีย์เฟรมลง refmods/keyframes/ แล้ว`);
    });
  };
  $("#v2iStyle").onclick = (e) => {
    if (!RMB.state.ai.enabled) return toast(RMB.state.ai.hint, 6000);
    if (!V.frames.length) return toast("กด 🖼 ดึงคีย์เฟรม ก่อน");
    RMB.busy(e.currentTarget, async () => {
      const r = await api("api/ai/video-style", { images: V.frames.map((f) => f.name), preset: RMB.curPreset().key });
      const box = $("#v2iOut"); box.hidden = false;
      box.innerHTML = `<div><b>🎨 สไตล์:</b> ${esc(r.style)}</div>${r.motion ? `<div><b>🎥 การเคลื่อนไหว:</b> ${esc(r.motion)}</div>` : ""}
        ${r.th ? `<div class="muted">${esc(r.th)}</div>` : ""}<div class="row wrap gap"><button class="sm" data-a="style">ใช้เป็นสไตล์รวม</button>
        <button class="sm" data-a="prompt">ใส่ Prompt ตั้งต้น</button><button class="sm" data-a="both">ใช้ทั้งสองอย่าง</button></div>`;
      $$("#v2iOut button").forEach((b) => b.onclick = () => {
        if (b.dataset.a !== "prompt") { S.style = r.style; $("#style").value = r.style; }
        if (b.dataset.a !== "style") { S.prompt = r.prompt; $("#prompt").value = r.prompt; $("#prompt").dispatchEvent(new Event("input")); }
        RMB.save(); toast(b.dataset.a === "style" ? "🎨 ใส่สไตล์รวมแล้ว (ใช้กับทุกช็อต)" : "✨ ใส่ Prompt แล้ว แก้ต่อแล้วกดสร้างได้เลย");
      });
    });
  };

  // ส่งวิดีโอ (จาก outputs/) ไปเป็นวิดีโอต้นแบบของ V2V
  RMB.useAsV2V = async (file) => {
    try {
      const r = await api("api/outputs/to-ref", { file });
      RMB.state.media = r.media; RMB.renderRefmods();
      S.ctrlVideo = r.name; S.v2xSub = "v2v"; V.frames = [];
      RMB.setInMode("v2x");
      toast(`🎥 ใช้ ${r.name.split("/").pop()} เป็นวิดีโอต้นแบบ (V2V) แล้ว เขียน Prompt หน้าตาใหม่แล้วกด 🎥 โคลนวิดีโอ`, 6000);
    } catch (e) { toast(e.message, 6000); }
  };

  // ------------------------------------------------------------------ คำขอเรนเดอร์ตามโหมด
  RMB.extendRequest = (req) => {
    const k = inferIn();
    if (S.mode === "v2v") {
      req.control = { video: S.ctrlVideo, type: S.v2vType, strength: Number(S.v2vStrength), reference: S.v2vRef || undefined };
      if (!S.ctrlVideo) toast("เลือกวิดีโอต้นแบบในแผง 🎥 ก่อน", 5000);
    }
    if (k === "t2v" && !S.storyboard) req.shots.forEach((x) => { delete x.first_frame; delete x.last_frame; });
    return req;
  };

  // ------------------------------------------------------------------ 🎬 แตกเป็น Storyboard (ล็อกตัวละคร + สไตล์จากภาพหลัก)
  function renderLock() {
    const imgs = media().images || [];
    if (S.storyLock && !imgs.includes(S.storyLock)) S.storyLock = "";
    $("#lockImg").innerHTML = opts(imgs, S.storyLock, "— ไม่ล็อก (ใช้เฉพาะสคริปต์) —");
    $("#lockThumb").innerHTML = S.storyLock ? `<img src="${RMB.refUrl(S.storyLock)}" alt="">` : `<span class="muted tiny">ภาพหลัก<br>(ไม่บังคับ)</span>`;
  }
  $("#lockImg").onchange = (e) => { S.storyLock = e.target.value; setText("#lockInfo", ""); renderLock(); RMB.save(); };

  async function toStory({ image, output, script }) {
    let name = image;
    if (output) {
      const r = await api("api/outputs/to-ref", { file: output });
      RMB.state.media = r.media; RMB.renderRefmods(); name = r.name;
    }
    if (!name) return toast("ยังไม่มีภาพหลัก: ใส่ภาพใน <Picture 1> ก่อน");
    S.storyLock = name;
    if (S.mode !== "ref2va" && RMB.presetsForMode("ref2va").length) S.mode = "ref2va";
    S.inMode = "i2s";
    if (RMB.curPreset().refs && S.pictures[0]?.file !== name) {
      S.pictures = [{ file: name, name: "" }, ...S.pictures.filter((x) => x.file && x.file !== name)];
    }
    const text = (script || "").trim();
    if (text && !$("#script").value.trim()) $("#script").value = text;
    RMB.applyUI(); RMB.save();
    RMB.setView("story");
    RMB.storySub?.("script");
    $("#splitBox").open = true;
    if (!$("#script").value.trim()) { $("#script").focus(); return toast("เล่าเรื่องในกล่องสคริปต์ แล้วกด 🎬 แตกเป็น Storyboard", 6000); }
    if (!RMB.state.ai.enabled) return toast("ล็อกภาพหลักแล้ว · ใส่ GEMINI_API_KEY เพื่อให้แตกช็อตอัตโนมัติ (หรือเพิ่มช็อตเอง)", 7000);
    $("#splitBtn").click();
  }
  RMB.toStoryFromOutput = (rel, script) => toStory({ output: rel, script }).catch((e) => toast(e.message, 6000));
  $("#toStoryBtn").onclick = (e) => {
    const f = RMB.currentOutput; if (!f) return;
    RMB.busy(e.currentTarget, () => toStory({ output: [f.subfolder, f.filename].filter(Boolean).join("/"), script: S.prompt }));
  };
  RMB.inModeRender = () => {
    if (S.storyboard || inferIn() !== "i2s") return false;
    const first = S.pictures.find((x) => x.file)?.file;
    toStory({ image: first, script: S.prompt }).catch((e) => toast(e.message, 6000));
    return true;
  };
  RMB.storyShown = () => {
    // สตอรี่บอร์ด = หลายช็อตวิดีโอ: ถ้ามาจากโหมด V2V (ช็อตเดียว) หรือภาพนิ่งของ Prompt → Image / V2I ให้สลับไปโมเดลวิดีโอที่รับภาพอ้างอิง
    const k = inferIn();
    if ((S.mode === "v2v" || (S.mode === "image" && (k === "p2i" || k === "v2x"))) && RMB.presetsForMode("ref2va").length) {
      S.mode = "ref2va"; S.inMode = "i2s"; RMB.applyUI(); RMB.save();
      toast("🎞 สตอรี่บอร์ดใช้โมเดลวิดีโอ: สลับเป็น Image Ref → Video (Ref2VA) ให้แล้ว เปลี่ยนได้ที่ช่องโมเดลด้านขวา", 5000);
    }
    renderLock(); refreshBtn();
  };
  $("#toGallery").onclick = () => RMB.setView("gallery");
})();
