/* v2.8 · Pro Storyboard
   - สถานะช็อต Empty / Draft / Approved + Take หลายรอบ (สลับดูได้) + ✅ Approve + 🔄 New Take + 🪄 AI Fix Shot
   - ⚡ Render Missing (เฉพาะช็อตที่ยังไม่มีวิดีโอ) · ✨ Upscale Approved (เฉพาะช็อตที่ Approve แล้ว) → ประหยัด CU
   - แถบ Timeline แบ่งฉาก S01, S02 … สลับ 🔗 ต่อเฟรม / ✂ ตัดคัตใหม่ ระหว่างช็อต · ▶ Play All · 🎬 รวมเป็น 1 MP4
   ข้อมูล Take เก็บในช็อตเอง (S.shots[i].takes) ไปกับค่าที่บันทึกในเบราว์เซอร์และ Preset ค่าที่ชอบ
   v2.9: สำเนาบน Drive ที่ WORK_DIR/story_takes/{ชื่องาน}.json ในรูปแบบ takes[] ของ AutoFlow (ย้ายเครื่องแล้ว Take ไม่หาย)
   v2.22 (v3 P4 Drama Timeline Editor): ปุ่มทุกตัวเรียกผ่าน RMB.storyPro.* (reroll / fix / renderMissing / upscale / merge / playAll)
   + In episode (s.off = ไม่รวมใน Export / Play all / Render missing แต่ไม่ลบช็อต) + 1 Take | 2 Takes (A/B) ต่อช็อต (s.ab) หรือทั้งโปรเจกต์ (S.abDefault) */
"use strict";
(() => {
  const LS = "rmbStoryTrack";
  const T = (() => { try { return JSON.parse(localStorage[LS] || "{}"); } catch (_) { return {}; } })();   // job id → {kind, map, ids}
  const keep = () => { localStorage[LS] = JSON.stringify(T); };
  const rel = (it) => it ? [it.subfolder, it.filename].filter(Boolean).join("/") : "";
  const ourl = (r) => "api/outputs/" + r.split("/").map(encodeURIComponent).join("/");
  const uid = () => Math.random().toString(36).slice(2, 10);
  const shots = () => S.shots;
  const sid = (s) => (s.sid ||= uid());   // id คงที่ของช็อต (ย้ายลำดับแล้ว Take ยังตามช็อตเดิม)
  const cur = (s) => (s.takes || [])[s.take ?? (s.takes?.length || 1) - 1];
  const status = (s) => !s.takes?.length ? "empty" : s.approved ? "approved" : "draft";
  const ST = { empty: "Empty", draft: "Draft", approved: "Approved" };
  const inEp = (s) => !s.off;                                          // v2.22 In episode
  const takesFor = (s) => ((s.ab ?? S.abDefault) ? 2 : 1);              // v2.22 1 Take | 2 Takes (A/B) ต่อการเรนเดอร์หนึ่งครั้ง

  // ------------------------------------------------------------------ ฉาก (S01, S02 …): ช็อตที่ไม่ได้ "ต่อเฟรม" เริ่มฉากใหม่
  function scenes() {
    let n = 0;
    return shots().map((s, i) => (i === 0 || !s.chain ? ++n : n));
  }

  // ------------------------------------------------------------------ ส่งงาน (ไม่ผ่าน confirm ของปุ่มหลัก ให้กดหลายช็อตต่อกันได้)
  async function lastFrameOf(s) {
    const t = cur(s);
    if (!t?.file) return "";
    try { const r = await api("api/last-frame", { path: t.file }); if (RMB.state) RMB.state.media = r.media; return r.name; } catch (_) { return ""; }
  }
  async function submitShots(idx, { newSeed = true, label = "", seed = null } = {}) {
    const p = RMB.curPreset();
    if (p.mode === "image") throw new Error("Preset ปัจจุบันเป็นโหมดภาพนิ่ง เลือกโมเดลวิดีโอก่อน");
    const req = RMB.buildRequestFull();
    const first = shots()[idx[0]];
    req.shots = idx.map((i, k) => {
      const s = shots()[i];
      return { prompt: s.prompt, seconds: s.seconds, chain: k > 0 && !!s.chain, first_frame: s.first_frame || undefined };
    });
    // ช็อตแรกของชุด "ต่อเฟรม" จากช็อตก่อนหน้าที่มี Take แล้ว → ใช้เฟรมสุดท้ายของ Take นั้นเป็นภาพเริ่ม
    const prev = shots()[idx[0] - 1];
    if (first.chain && prev && cur(prev)?.file && !first.first_frame) {
      const ff = await lastFrameOf(prev);
      if (ff) req.shots[0].first_frame = ff;
    }
    if (Number.isInteger(seed) && seed >= 0) req.seed = seed; else if (newSeed) req.seed = -1;
    req.name = (S.jobName || "story") + (idx.length === 1 ? `_s${String(idx[0] + 1).padStart(2, "0")}` : "");
    const job = await api("api/jobs", req);
    T[job.id] = { kind: "shots", ids: idx.map((i) => sid(shots()[i])), prompts: idx.map((i) => shots()[i].prompt), label, at: Date.now() };
    keep(); RMB.save();
    watchJob(job.id); renderJob(job);
    poll();
    return job;
  }

  // ------------------------------------------------------------------ ติดตามงาน → เก็บ Take
  let polling = 0;
  async function poll() {
    clearTimeout(polling);
    const ids = Object.keys(T);
    if (!ids.length) return;
    for (const id of ids) {
      let j;
      try { j = await api(`api/jobs/${id}`); } catch (e) { if (/404|ไม่พบ/.test(e.message)) { delete T[id]; keep(); } continue; }
      if (["running", "queued"].includes(j.status)) { mark(id, j); continue; }
      adopt(id, j);
    }
    render();
    if (Object.keys(T).length) polling = setTimeout(poll, 3000);
  }
  function mark(id, j) {
    const t = T[id];
    (t.ids || []).forEach((x, k) => { const s = shots().find((y) => y.sid === x); if (s) s._busy = (j.shot_states?.[k] || j.status); });
  }
  function adopt(id, j) {
    const t = T[id];
    delete T[id]; keep();
    shots().forEach((s) => { if ((t.ids || []).includes(s.sid)) delete s._busy; });
    if (j.status !== "done") { if (j.status === "error") toast(`งาน ${t.label || ""} ไม่สำเร็จ: ${j.error || ""}`.trim(), 6000); return; }
    if (t.kind === "shots") {
      const res = j.results || [];
      t.ids.forEach((x, k) => {
        const s = shots().find((y) => y.sid === x);
        // long take (ช็อตเดียวถูกแบ่งเป็นหลายช่วง) → ใช้ไฟล์รวม
        const r = t.ids.length === 1 && res.length > 1 ? null : res[k];
        const file = r ? rel(r.file) : rel(j.full);
        if (!s || !file) return;
        s.takes ||= [];
        if (s.takes.some((tk) => tk.file === file)) return;
        s.takes.push({ file, up: r?.upscaled ? rel(r.upscaled) : "", job: j.id, seed: r?.seed ?? j.request?.seed, at: Date.now(), prompt: t.prompts?.[k] || s.prompt });
        s.take = s.takes.length - 1; s.approved = false;
      });
      RMB.save();
    } else if (t.kind === "upscale") {
      (j.results || []).forEach((r, k) => {
        const s = shots().find((y) => y.sid === t.ids[k]);
        const tk = s && s.takes?.find((x) => x.file === t.files[k]);
        if (tk && r.upscaled) tk.up = rel(r.upscaled);
      });
      RMB.save(); toast("✨ อัพสเกลช็อตที่ Approve แล้วเสร็จ", 4500);
    }
  }
  // งานที่ส่งจากปุ่มหลัก (🚀 เรนเดอร์ทั้งโปรเจกต์ / ▶ เฉพาะช็อต) → ผูกกับช็อตด้วย map ของคิว
  const prevOnJob = RMB.onJob;
  RMB.onJob = (j) => {
    prevOnJob?.(j);
    if (RMB.queue?.id === j.id && !T[j.id] && j.mode !== "image" && j.mode !== "upscale") {
      T[j.id] = { kind: "shots", ids: RMB.queue.map.map((i) => sid(shots()[i] || {})), prompts: RMB.queue.map.map((i) => shots()[i]?.prompt || ""), at: Date.now() };
      keep(); RMB.save();
    }
    if (T[j.id] && !["running", "queued"].includes(j.status)) { adopt(j.id, j); render(); }
  };

  // ------------------------------------------------------------------ การ์ดช็อต: สถานะ + Take + Approve / New Take / AI Fix
  function decorate() {
    const cards = $$("#shots .shot"), sc = scenes();
    cards.forEach((c, i) => {
      const s = shots()[i]; if (!s) return;
      sid(s);
      let bar = $(".sp-bar", c);
      if (!bar) { bar = document.createElement("div"); bar.className = "sp-bar"; c.appendChild(bar); }
      const st = status(s), t = cur(s), n = s.takes?.length || 0, k = (s.take ?? n - 1) + 1;
      c.dataset.sp = st;
      bar.innerHTML = `
        <span class="sp-scene mono">S${String(sc[i]).padStart(2, "0")}</span>
        <span class="sp-st ${st}">${s._busy ? "⏳ " + ({ running: "กำลังเรนเดอร์", queued: "รอคิว", upscale: "รออัพสเกล" }[s._busy] || s._busy) : ST[st]}</span>
        ${n ? `<span class="sp-take"><button class="x tp" title="Take ก่อนหน้า" ${k <= 1 ? "disabled" : ""}>‹</button><b class="mono">Take #${k}/${n}</b><button class="x tn" title="Take ถัดไป" ${k >= n ? "disabled" : ""}>›</button></span>` : ""}
        ${t ? `<button class="sp-thumb" title="ดู Take นี้ในจอผลลัพธ์${t.up ? " (อัพสเกลแล้ว)" : ""}"><video muted preload="metadata" src="${ourl(t.up || t.file)}#t=0.4"></video>${t.up ? "<i>UP</i>" : ""}</button>` : ""}
        <span class="sp"></span>
        ${n ? `<button class="sm sp-ok ${s.approved ? "on" : ""}" title="${s.approved ? "ยกเลิก Approve" : "Approve Take นี้ (ใช้ใน Upscale Approved / รวม MP4)"}">${s.approved ? "✅ Approved" : "✅ Approve"}</button>` : ""}
        <button class="sm sp-new" title="เรนเดอร์ช็อตนี้ใหม่เป็น Take ถัดไป (seed ใหม่ เก็บ Take เดิมไว้)">${n ? "🔄 New Take" : "▶ Render"}</button>
        <button class="sm sp-fixb ai" title="พิมพ์สั่งแก้ แล้วให้ Gemini ปรับ Prompt + เรนเดอร์เป็น Take ใหม่">🪄 AI Fix</button>
        <div class="sp-fix" hidden><input class="sp-fixin" placeholder="เช่น ให้กล้องหมุนรอบตัวช้าลง, เปลี่ยนเป็นตอนกลางคืน, ใส่ฝนตก…" maxlength="300">
          <button class="sm ai sp-fixgo">🪄 แก้ + เรนเดอร์</button><button class="sm sp-fixonly" title="แก้ Prompt อย่างเดียว ไม่เรนเดอร์">แก้อย่างเดียว</button></div>`;
      const go = (fn) => async (e) => { e.stopPropagation(); try { await fn(e); } catch (err) { toast(err.message, 6000); } };
      $(".tp", bar) && ($(".tp", bar).onclick = go(() => { s.take = Math.max(0, k - 2); s.approved = false; RMB.save(); render(); }));
      $(".tn", bar) && ($(".tn", bar).onclick = go(() => { s.take = Math.min(n - 1, k); s.approved = false; RMB.save(); render(); }));
      $(".sp-thumb", bar) && ($(".sp-thumb", bar).onclick = go(() => {
        const f = t.up || t.file, parts = f.split("/"), filename = parts.pop();
        RMB.showResult({ filename, subfolder: parts.join("/") });
        toast(`ช็อต ${i + 1} · Take #${k} แสดงในจอผลลัพธ์ (หน้าสร้างงาน)`);
      }));
      $(".sp-ok", bar) && ($(".sp-ok", bar).onclick = go(() => { s.approved = !s.approved; RMB.save(); render(); }));
      $(".sp-new", bar).onclick = go(async (e) => {
        e.currentTarget.disabled = true;
        await reroll(i);
      });
      $(".sp-fixb", bar).onclick = go(() => { const f = $(".sp-fix", bar); f.hidden = !f.hidden; if (!f.hidden) $(".sp-fixin", bar).focus(); });
      const fix = (renderToo, btn) => RMB.busy(btn, () => fixShot(i, $(".sp-fixin", bar).value, renderToo));
      $(".sp-fixgo", bar).onclick = go((e) => fix(true, e.currentTarget));
      $(".sp-fixonly", bar).onclick = go((e) => fix(false, e.currentTarget));
      $(".sp-fixin", bar).onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); $(".sp-fixgo", bar).click(); } e.stopPropagation(); };
    });
  }

  // ------------------------------------------------------------------ v2.22 · คำสั่งที่ทั้งการ์ดเดิมและ Drama Timeline Editor (v3) ใช้ร่วมกัน
  // ↻ New take: เรนเดอร์ช็อตนี้ใหม่ (seed ใหม่ หรือ seed ที่ระบุ) เก็บ Take เดิมไว้ทั้งหมด · โหมด A/B = ส่ง 2 งาน (2 Take)
  async function reroll(i, { seed = null, label = "" } = {}) {
    const s = shots()[i];
    if (!s) throw new Error("ไม่พบช็อต");
    if (!s.prompt.trim()) throw new Error("ช็อตนี้ยังไม่มีข้อความ");
    const n = takesFor(s);
    for (let k = 0; k < n; k++) {
      await submitShots([i], { label: label || `ช็อต ${i + 1}${n > 1 ? ` (Take ${"AB"[k]})` : ""}`, seed: k === 0 ? seed : null });
    }
    s._busy = "queued"; render();
    toast(`🔄 ส่งช็อต ${i + 1} เป็น Take ใหม่${n > 1 ? " 2 Take (A/B)" : ""}แล้ว`);
  }
  // 🪄 Ask for a fix: Gemini ปรับ Prompt ตามคำสั่ง แล้ว (ถ้า renderToo) เรนเดอร์เฉพาะช็อตนี้เป็น Take ใหม่ ไม่ลบ Take เดิม
  async function fixShot(i, instruction, renderToo = true) {
    const s = shots()[i];
    const ins = String(instruction || "").trim();
    if (!ins) throw new Error("พิมพ์สิ่งที่ต้องการแก้ก่อน");
    if (!RMB.state.ai?.enabled) throw new Error("🪄 AI Fix ต้องใช้ GEMINI_API_KEY ใน Colab Secrets");
    if (!s?.prompt.trim()) throw new Error("ช็อตนี้ยังไม่มี Prompt ให้แก้");
    const r = await api("api/ai/fix-shot", { prompt: s.prompt, instruction: ins, preset: RMB.curPreset().key, seconds: s.seconds });
    s.prompt = r.prompt; RMB.save();
    const ta = $$("#shots .shot")[i]?.querySelector(".prompt");
    if (ta) ta.value = r.prompt;
    if (renderToo) await reroll(i, { label: `ช็อต ${i + 1} (AI Fix)` });
    toast(renderToo ? `🪄 แก้ Prompt ช็อต ${i + 1} แล้ว ส่งเรนเดอร์เป็น Take ใหม่` : `🪄 แก้ Prompt ช็อต ${i + 1} แล้ว`, 5000);
    render();
    return r.prompt;
  }
  // ⬆ อัพสเกลเฉพาะ Take ที่เลือกของช็อตที่ส่งมา (ไม่มีอะไรอัพสเกลเองโดยไม่กด)
  async function upscaleShots(idx, key) {
    const pick = idx.map((i) => ({ s: shots()[i], t: cur(shots()[i]) })).filter(({ s, t }) => s && t && !t.up && !s._busy);
    if (!pick.length) throw new Error("ไม่มี Take ที่ต้องอัพสเกล (อัพสเกลแล้ว หรือยังไม่มีวิดีโอ)");
    key = key || $("#spUpKey").value;
    const job = await api("api/upscale", { files: pick.map((x) => x.t.file), upscale: key, name: (S.jobName || "story") + "_approved" });
    T[job.id] = { kind: "upscale", ids: pick.map((x) => sid(x.s)), files: pick.map((x) => x.t.file), at: Date.now() };
    keep(); pick.forEach((x) => (x.s._busy = "upscale"));
    watchJob(job.id); renderJob(job); poll(); render();
    toast(`✨ ส่งอัพสเกล ${pick.length} ช็อต (${key})`, 4500);
    return job;
  }
  // ⚡ Render Missing: เฉพาะช็อตที่อยู่ในตอน + ยังไม่มีวิดีโอ (ตัวร่างเท่านั้น ไม่อัพสเกล) · ช็อตที่ "ต่อเฟรม" กันรวมเป็นงานเดียว
  async function renderMissing({ confirmThai = true } = {}) {
    const list = shots(), groups = [];
    list.forEach((s, i) => {
      if (status(s) !== "empty" || !s.prompt.trim() || s._busy || !inEp(s)) return;
      const g = groups[groups.length - 1];
      if (g && g[g.length - 1] === i - 1 && s.chain) g.push(i); else groups.push([i]);
    });
    if (!groups.length) { toast("ทุกช็อตมีวิดีโอแล้ว"); return 0; }
    if (confirmThai && /[ก-๙]/.test(groups.flat().map((i) => list[i].prompt).join(""))
      && !confirm("บางช็อตยังเป็นภาษาไทย โมเดลเข้าใจภาษาอังกฤษดีกว่า ส่งเรนเดอร์ต่อเลยไหม?")) return 0;
    for (const g of groups) {
      await submitShots(g, { label: `ช็อต ${g.map((i) => i + 1).join(", ")}` });
      for (const i of g) if (takesFor(list[i]) > 1) await submitShots([i], { label: `ช็อต ${i + 1} (Take B)` });
      g.forEach((i) => (list[i]._busy = "queued"));
    }
    toast(`⚡ ส่งเรนเดอร์เฉพาะช็อตที่ยังไม่มีวิดีโอ ${groups.flat().length} ช็อต (${groups.length} งาน)`, 5000);
    render();
    return groups.flat().length;
  }
  // 🎬 Export MP4: Take ที่เลือกของทุกช็อตที่อยู่ในตอน (fps ไม่บังคับ: 24 / 25 / 30)
  async function merge({ fps = null } = {}) {
    const inShots = shots().filter((s) => cur(s) && inEp(s));
    const files = inShots.map((s) => cur(s).up || cur(s).file);
    const skipped = shots().filter((s) => !cur(s) && s.prompt.trim() && inEp(s)).length;
    if (files.length < 2) throw new Error("ต้องมีอย่างน้อย 2 ช็อตที่มีวิดีโอแล้ว");
    const trims = RMB.storyTrims?.();   // v2.15 Mini-Timeline: ส่งเฉพาะเมื่อมี Trim (ไม่มี = คำขอเหมือนเดิม)
    const body = { files, name: S.jobName || "story" };
    if (trims) body.trims = trims;
    if (fps) body.fps = fps;
    const r = await api("api/story/concat", body);
    const parts = r.file.split("/"), filename = parts.pop();
    RMB.showResult({ filename, subfolder: parts.join("/") });
    RMB.galleryDirty?.();
    toast(`🎬 รวม ${r.shots} ช็อตเป็น outputs/${r.file} (${r.size[0]}×${r.size[1]}${r.seconds ? `, ${r.seconds.toFixed(1)} วิ` : ""})${skipped ? ` · ข้าม ${skipped} ช็อตที่ยังไม่มีวิดีโอ` : ""}`, 8000);
    return r;
  }

  // ------------------------------------------------------------------ Timeline + เครื่องมือรวม
  function timeline() {
    const box = $("#spTimeline"); if (!box) return;
    const sc = scenes(), list = shots();
    const cnt = { empty: 0, draft: 0, approved: 0 };
    list.forEach((s) => cnt[status(s)]++);
    setText("#spCounts", `Approved ${cnt.approved} · Draft ${cnt.draft} · Empty ${cnt.empty}`);
    const missing = list.filter((s) => status(s) === "empty" && s.prompt.trim() && !s._busy && inEp(s)).length;
    $("#spMissing").disabled = !missing; setText("#spMissing", `⚡ Render Missing${missing ? ` (${missing})` : ""}`);
    const appr = list.filter((s) => s.approved && cur(s) && !cur(s).up && !s._busy).length;
    $("#spUpAppr").disabled = !appr; setText("#spUpAppr", `✨ Upscale Approved${appr ? ` (${appr})` : ""}`);
    const playable = list.filter((s) => cur(s) && inEp(s)).length;
    $("#spPlay").disabled = !playable; $("#spMerge").disabled = playable < 2;
    let html = "", lastScene = 0;
    list.forEach((s, i) => {
      if (sc[i] !== lastScene) {
        if (lastScene) html += `</div><button class="tl-link cut" data-i="${i}" title="ตัดคัตใหม่ (คลิกเพื่อต่อเฟรมจากช็อตก่อนหน้า)">✂</button>`;
        html += `<div class="tl-scene"><span class="tl-sh mono">S${String(sc[i]).padStart(2, "0")}</span>`;
        lastScene = sc[i];
      }
      if (i > 0 && sc[i] === sc[i - 1]) html += `<button class="tl-link on" data-i="${i}" title="ต่อเฟรมจากช็อตก่อนหน้า (คลิกเพื่อตัดคัตใหม่)">🔗</button>`;
      const t = cur(s), st = status(s);
      html += `<button class="tl-clip ${st}${s._busy ? " busy" : ""}" data-i="${i}" title="ช็อต ${i + 1} · ${ST[st]}${t ? ` · Take #${(s.take ?? s.takes.length - 1) + 1}` : ""}\n${esc(s.prompt.slice(0, 140))}" style="width:${Math.round(40 + 11 * Math.min(15, +s.seconds || 5))}px">
        ${t ? `<video muted preload="metadata" src="${ourl(t.up || t.file)}#t=0.4"></video>` : `<span class="tl-empty">${s.prompt.trim() ? "ยังไม่เรนเดอร์" : "ว่าง"}</span>`}
        <b class="mono">${i + 1}</b><small class="mono">${s.seconds}s</small><i class="tl-st"></i></button>`;
    });
    if (lastScene) html += `</div>`;
    box.innerHTML = html;
    $$(".tl-link", box).forEach((b) => b.onclick = () => {
      const s = shots()[+b.dataset.i]; s.chain = !s.chain; RMB.save(); RMB.renderShots();
      toast(s.chain ? `🔗 ช็อต ${+b.dataset.i + 1} ต่อเฟรมจากช็อตก่อนหน้า` : `✂ ช็อต ${+b.dataset.i + 1} เริ่มฉากใหม่`);
    });
    $$(".tl-clip", box).forEach((b) => b.onclick = () => {
      if (RMB.storyClip?.(+b.dataset.i)) return;   // v2.12: แท็บ Timeline → เล่นในช่องดูคลิป
      RMB.storySub?.("shots", true);
      const c = $$("#shots .shot")[+b.dataset.i];
      c?.scrollIntoView({ behavior: "smooth", block: "center" }); c?.classList.add("flash"); setTimeout(() => c?.classList.remove("flash"), 900);
    });
  }

  function render() { if (!$("#shots")) return; decorate(); timeline(); syncTakes(); RMB.storyTabsPaint?.(); RMB.shotEditorPaint?.(); RMB.miniTimelinePaint?.(); }
  // v2.12: ให้แท็บย่อย (storytabs.js) อ่านฉาก / สถานะ / Take ปัจจุบันได้โดยไม่ต้องคำนวณซ้ำ
  RMB.storyInfo = { scenes, status, cur, url: ourl, inEp };

  // ------------------------------------------------------------------ v2.9 · บันทึก Take ลง Drive (WORK_DIR/story_takes/{project}.json)
  // ใช้ชื่อฟิลด์เดียวกับ takes[] ของ AutoFlow manifest: take_id = {shot}_a{attempt}, file_path, qc_status (pass = Approved), selected_take_id
  const project = () => S.jobName || "story";
  function toDoc(s) {
    const id = sid(s), sel = s.take ?? (s.takes?.length || 1) - 1;
    return {
      sid: id, prompt: s.prompt, approved: !!s.approved, in_episode: inEp(s), ab: s.ab ?? null,
      selected_take_id: s.takes?.length ? `${id}_a${sel + 1}` : null,
      takes: (s.takes || []).map((t, k) => ({
        take_id: `${id}_a${k + 1}`, attempt: k + 1, file_path: t.file, upscaled_path: t.up || null,
        seed: Number.isInteger(t.seed) ? t.seed : null, qc_status: s.approved && k === sel ? "pass" : "pending",
        created_at: new Date(t.at || Date.now()).toISOString(), job_id: t.job || null, prompt: t.prompt || "" })),
    };
  }
  let syncT = 0, lastSync = "", restored = "", restoring = false;
  function syncTakes() {
    if (restored !== project()) {   // ยังไม่ได้ดึงของเดิมจาก Drive (หรือเปลี่ยนชื่องาน) ห้ามเขียนทับ: ดึงก่อน
      if (!restoring) { restoring = true; restoreTakes().finally(() => { restoring = false; }); }
      return;
    }
    clearTimeout(syncT);
    syncT = setTimeout(async () => {
      const body = { project: project(), shots: shots().map(toDoc) };
      if (!body.shots.some((x) => x.takes.length)) return;
      const key = JSON.stringify(body);
      if (key === lastSync) return;
      try { await api("api/story/takes", body); lastSync = key; } catch (_) { /* Drive ช้า: รอบหน้าลองใหม่ */ }
    }, 1500);
  }
  async function restoreTakes() {
    const name = project();
    let doc;
    try { doc = await api(`api/story/takes?project=${encodeURIComponent(name)}`); } catch (_) { restored = name; return; }
    let n = 0;
    (doc.shots || []).forEach((d) => {
      const s = shots().find((x) => x.sid === d.sid);
      if (!s || (s.takes?.length || 0) >= d.takes.length) return;
      s.takes = d.takes.map((t) => ({ file: t.file_path, up: t.upscaled_path || "", job: t.job_id, seed: t.seed,
        at: Date.parse(t.created_at) || Date.now(), prompt: t.prompt }));
      const k = d.takes.findIndex((t) => t.take_id === d.selected_take_id);
      s.take = k >= 0 ? k : s.takes.length - 1; s.approved = !!d.approved; n++;
      if (d.in_episode === false) s.off = true;
      if (typeof d.ab === "boolean") s.ab = d.ab;
    });
    restored = name;
    if (n) { RMB.save(); toast(`☁ ดึง Take ของ ${n} ช็อตจาก Drive (story_takes/${doc.project}.json)`, 4500); render(); } else syncTakes();
  }

  // ⚡ Render Missing: รวมช็อตว่างที่ "ต่อเฟรม" กันเป็นงานเดียว (เชื่อมกันได้จริง) ช็อตอื่นแยกงาน
  $("#spMissing").onclick = async () => {
    try { await renderMissing(); } catch (e) { toast("ส่งงานไม่สำเร็จ: " + e.message, 6000); }
  };

  // ✨ Upscale Approved: ส่งเฉพาะ Take ที่ Approve แล้วเข้า FlashVSR / SeedVR2
  function upOpts() {
    const ups = (RMB.state?.upscalers || []).filter((u) => u.key !== "off" && u.tools?.length);
    const sel = $("#spUpKey"), old = sel.value || localStorage.rmbSpUp || "flashvsr";
    sel.innerHTML = ups.map((u) => `<option value="${esc(u.key)}">${esc(u.label)}${u.missing?.length ? " · ⚠ ขาดไฟล์" : ""}</option>`).join("");
    sel.value = ups.some((u) => u.key === old) ? old : ups[0]?.key || "";
  }
  $("#spUpKey").onchange = (e) => { localStorage.rmbSpUp = e.target.value; };
  const approvedIdx = () => shots().map((s, i) => (s.approved && inEp(s) && cur(s) && !cur(s).up && !s._busy ? i : -1)).filter((i) => i >= 0);
  $("#spUpAppr").onclick = async () => {
    if (!approvedIdx().length) return toast("ยังไม่มีช็อตที่ Approve และยังไม่ได้อัพสเกล");
    try { await upscaleShots(approvedIdx()); } catch (e) { toast("ส่งงานอัพสเกลไม่สำเร็จ: " + e.message, 6000); }
  };

  // ▶ Play All: เล่น Take ปัจจุบันของทุกช็อตต่อกัน (ใช้ไฟล์อัพสเกลถ้ามี)
  const pl = { list: [], i: 0 };
  function playAt(i) {
    pl.i = i;
    const it = pl.list[i];
    if (!it) { $("#spPlayer").hidden = true; return; }
    const v = $("#spPV");
    v.src = ourl(it.f); v.play().catch(() => {});
    setText("#spPLabel", `ช็อต ${it.n} · S${String(it.sc).padStart(2, "0")} · ${i + 1}/${pl.list.length}`);
    $$("#spPList button").forEach((b, k) => b.classList.toggle("on", k === i));
  }
  function playAll() {
    const sc = scenes();
    pl.list = shots().map((s, i) => ({ s, i })).filter(({ s }) => cur(s) && inEp(s)).map(({ s, i }) => ({ f: cur(s).up || cur(s).file, n: i + 1, sc: sc[i] }));
    if (!pl.list.length) return toast("ยังไม่มีช็อตที่มีวิดีโอ");
    $("#spPList").innerHTML = pl.list.map((x, k) => `<button data-k="${k}" class="mono">${x.n}</button>`).join("");
    $$("#spPList button").forEach((b) => b.onclick = () => playAt(+b.dataset.k));
    openModal("#spPlayer"); playAt(0);
  }
  $("#spPlay").onclick = playAll;
  $("#spPV").onended = () => playAt(pl.i + 1);
  $("#spPlayer").addEventListener("click", (e) => { if (e.target.closest("[data-close]") || e.target.id === "spPlayer") $("#spPV").pause(); });

  // 🎬 รวมเป็น 1 MP4 (ffmpeg บนเซิร์ฟเวอร์ บันทึกลง outputs/story/ บน Drive)
  $("#spMerge").onclick = (e) => RMB.busy(e.currentTarget, async () => {
    try { await merge(); } catch (err) { toast(err.message); }
  });

  // ------------------------------------------------------------------ ต่อเข้ากับ renderShots / สลับแท็บ
  const prevShots = RMB.onShots;
  RMB.onShots = () => { prevShots?.(); render(); };
  const prevView = RMB.onView;
  RMB.onView = (v) => { prevView?.(v); if (v === "story") { upOpts(); render(); poll(); } };
  RMB.storyPro = { render, scenes, status, cur, toDoc, sid, inEp, takesFor, reroll, fixShot, upscaleShots, renderMissing, merge, playAll,
    upKeys: () => (RMB.state?.upscalers || []).filter((u) => u.key !== "off" && u.tools?.length) };
  upOpts(); render(); poll();
})();
