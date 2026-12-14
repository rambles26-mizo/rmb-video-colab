// RMB Video Studio · ElevenLabs สร้างเสียงพากย์ → <Audio 1> (Lip-Sync)
// ใช้ฟังก์ชัน/ตัวแปรจาก app.js (S, api, toast, renderSlots, save, renderDuration, renderShots, guardUpdate, refUrl)
"use strict";
(() => {
  const EL = { status: null, voices: [], loadedVoices: false, player: null };
  const LS = "rmbEleven";
  const prefs = Object.assign({ voice: "", model: "", stability: 0.5, similarity: 0.75, speed: 1, text: "" },
    JSON.parse(localStorage[LS] || "{}"));
  const keep = () => { localStorage[LS] = JSON.stringify(prefs); };
  const THAI = /[฀-๿]/;

  function model() { return (EL.status?.models || []).find((m) => m.id === $("#elModel").value) || {}; }

  function paint() {
    const s = EL.status || {};
    const led = $("#elLed");
    led.className = "led " + ({ ok: "ok", bad: "bad", off: "off" }[s.state] || "warn");
    $("#elCard > summary").title = s.state === "ok" ? `ตัวอักษรคงเหลือ ${Number(s.remaining).toLocaleString()} / ${Number(s.character_limit).toLocaleString()} (คลิกตัวเลขเพื่อรีเฟรช)` : (s.text || "");
    setText("#elQuota", s.state === "ok" ? `${Number(s.remaining).toLocaleString()} ตัว` : s.state === "off" ? "ยังไม่มีคีย์" : s.state === "bad" ? "คีย์มีปัญหา" : "…");
    setText("#elSrc", !s.enabled ? "ใส่ ELEVENLABS_API_KEY ใน Colab Secrets (รันขั้นที่ 5 ใหม่) หรือกรอกด้านบน คีย์เก็บในไฟล์บน Drive ของคุณ ไม่ถูกส่งกลับมาที่หน้าเว็บ"
      : (s.source === "secrets" ? `คีย์จาก Colab Secrets ${s.masked || ""}` : `คีย์ที่กรอกในหน้าเว็บ ${s.masked || ""} (ลบได้โดยบันทึกช่องว่าง)`)
        + (s.state === "bad" ? ` · ${s.text}` : ""));
    $("#elKeyRow").hidden = s.source === "secrets";
    const sel = $("#elModel");
    if (!sel.options.length && s.models) {
      sel.innerHTML = s.models.map((m) => `<option value="${esc(m.id)}">${esc(m.label)}</option>`).join("");
      sel.value = prefs.model || s.default_model;
    }
    $("#elGo").disabled = !s.enabled;
    count();
  }

  async function loadStatus(fresh) {
    try { EL.status = await api("api/elevenlabs/status" + (fresh ? "?fresh=1" : "")); }
    catch (e) { EL.status = { state: "bad", text: e.message, enabled: false }; }
    paint();
  }

  async function loadVoices(fresh) {
    if (!EL.status?.enabled) return;
    const sel = $("#elVoice");
    sel.innerHTML = '<option value="">⏳ กำลังโหลดรายชื่อเสียง...</option>';
    try {
      EL.voices = (await api("api/elevenlabs/voices" + (fresh ? "?fresh=1" : ""))).voices || [];
      EL.loadedVoices = true;
      const groups = {};
      EL.voices.forEach((v) => (groups[v.category || "อื่น ๆ"] ||= []).push(v));
      sel.innerHTML = '<option value="">— เลือกเสียง —</option>' + Object.entries(groups).map(([g, vs]) =>
        `<optgroup label="${esc(g)}">${vs.map((v) => {
          const l = v.labels || {}, tag = [l.gender, l.accent, l.age].filter(Boolean).join(", ");
          return `<option value="${esc(v.voice_id)}">${esc(v.name)}${tag ? ` · ${esc(tag)}` : ""}</option>`;
        }).join("")}</optgroup>`).join("");
      sel.value = prefs.voice && EL.voices.some((v) => v.voice_id === prefs.voice) ? prefs.voice : "";
    } catch (e) {
      sel.innerHTML = `<option value="">⚠ โหลดรายชื่อเสียงไม่ได้</option>`;
      toast("ElevenLabs: " + e.message, 6000);
    }
  }

  function count() {
    const t = $("#elText").value, m = model(), n = t.length, s = EL.status || {};
    setText("#elCount", `${n.toLocaleString()} / ${(m.max_chars || 0).toLocaleString()} ตัวอักษร`);
    $("#elCount").style.color = m.max_chars && n > m.max_chars ? "var(--danger)" : "";
    let hint = "";
    if (THAI.test(t) && m.id && !m.thai) hint = "บทพูดภาษาไทย แนะนำโมเดล Eleven v3";
    else if (s.remaining != null && n > s.remaining) hint = "ตัวอักษรคงเหลือไม่พอ";
    setText("#elHint", hint);
    $("#elHint").style.color = hint ? "var(--warn)" : "";
  }

  // ปรับความยาวคลิปให้พอดีเสียง (เสียงพูดไม่ถูกตัด)
  function fitDuration(sec) {
    const v = RMB.state?.video || {}, std = v.durations || [3, 4, 5, 6, 8, 10, 12, 15], segMax = Number(v.max_segment || 15);
    const need = sec + 0.3;
    const cur = S.storyboard ? Number(S.shots[0]?.seconds || 5) : Number(S.seconds);
    const box = $("#elFit");
    let msg, cls = "ok";
    if (need <= cur) {
      msg = `✓ เสียงยาว ${sec.toFixed(1)} วินาที พอดีกับคลิป ${cur} วินาที` + (cur - sec > 3 ? ` (ท้ายคลิปเหลือเงียบ ~${(cur - sec).toFixed(0)} วินาที)` : "");
    } else if (need <= segMax) {
      const pick = std.find((d) => d >= need) || segMax;
      if (S.storyboard) { S.shots[0].seconds = pick; renderShots(); } else S.seconds = pick;
      renderDuration(); guardUpdate(); save();
      msg = `↔ ปรับความยาวคลิป${S.storyboard ? "ช็อตแรก" : ""}จาก ${cur} เป็น ${pick} วินาที ให้พอดีเสียง ${sec.toFixed(1)} วินาที`;
    } else {
      cls = "warn";
      msg = `⚠ เสียงยาว ${sec.toFixed(1)} วินาที เกินสูงสุด ${segMax} วินาทีต่อช็อตของ H3 เสียงท้ายจะถูกตัด แบ่งบทพูดเป็นหลายช็อตจะดีกว่า`;
    }
    box.className = "small el-fit " + cls; box.textContent = msg;
    return msg;
  }

  function addAudioTag() {
    const tag = "<Audio 1>";
    if (S.storyboard) {
      const sh = S.shots[0];
      if (sh && !sh.prompt.includes(tag)) { sh.prompt = `${sh.prompt.trim()} The character speaks the line from ${tag} with accurate lip-sync.`.trim(); renderShots(); }
    } else if (!S.prompt.includes(tag)) {
      S.prompt = `${S.prompt.trim()} The character speaks the line from ${tag} with accurate lip-sync.`.trim();
      $("#prompt").value = S.prompt;
    }
  }

  async function generate() {
    const voice = $("#elVoice").value, text = $("#elText").value.trim(), m = model();
    if (!voice) return toast("เลือกเสียงก่อน");
    if (!text) return toast("พิมพ์บทพูดก่อน");
    if (m.max_chars && text.length > m.max_chars) return toast(`บทพูดยาวเกิน ${m.max_chars.toLocaleString()} ตัวอักษร`);
    const btn = $("#elGo"); btn.disabled = true; const label = btn.textContent; btn.textContent = "⏳ กำลังสร้างเสียง...";
    try {
      const vname = EL.voices.find((v) => v.voice_id === voice)?.name || "voice";
      const r = await api("api/elevenlabs/tts", { text, voice_id: voice, voice_name: vname, model_id: m.id,
        stability: +$("#elStab").value, similarity_boost: +$("#elSim").value, speed: +$("#elSpeed").value });
      // ส่งเข้า <Audio 1> + เปิด Lip-Sync
      try { RMB.state.media = await api("api/refs"); } catch (_) { /* ใช้รายการเดิม */ }
      S.audios = [r.file, ...S.audios.filter((a) => a && a !== r.file)];
      renderSlots();
      S.audioMode = "ref"; $("#audioMode").value = "ref";
      addAudioTag();
      const fit = r.seconds ? fitDuration(r.seconds) : "";
      $("#elResult").hidden = false;
      const a = $("#elAudio"); a.src = refUrl(r.file); a.play().catch(() => {});
      save();
      if (EL.status) { EL.status.remaining = r.remaining ?? EL.status.remaining; paint(); }
      const noRef = !curPreset().refs;
      toast(`🎙️ สร้างเสียงแล้ว → <Audio 1> · Lip-Sync${fit ? " · " + fit.replace(/^[^ ]+ /, "") : ""}` +
        (noRef ? " (preset นี้ไม่รับเสียงอ้างอิง เลือก MiniMax H3 Ref2VA เพื่อ Lip-Sync)" : ""), 7000);
    } catch (e) {
      toast("ElevenLabs: " + e.message, 8000);
    } finally {
      btn.disabled = !EL.status?.enabled; btn.textContent = label;
    }
  }

  // ---------------------------------------------------------------- events
  const slider = (id, key, digits = 2) => {
    const el = $(id), out = $(id + "V");
    el.value = prefs[key]; out.textContent = Number(prefs[key]).toFixed(digits);
    el.oninput = () => { prefs[key] = +el.value; out.textContent = (+el.value).toFixed(digits); keep(); };
  };
  slider("#elStab", "stability"); slider("#elSim", "similarity"); slider("#elSpeed", "speed");
  $("#elText").value = prefs.text;
  $("#elText").oninput = () => { prefs.text = $("#elText").value; keep(); count(); };
  $("#elModel").onchange = () => { prefs.model = $("#elModel").value; keep(); count(); };
  $("#elVoice").onchange = () => { prefs.voice = $("#elVoice").value; keep(); };
  $("#elPreview").onclick = (e) => {
    e.preventDefault();
    const v = EL.voices.find((x) => x.voice_id === $("#elVoice").value);
    if (!v?.preview_url) return toast(v ? "เสียงนี้ไม่มีตัวอย่าง" : "เลือกเสียงก่อน");
    if (EL.player) EL.player.pause();
    EL.player = new Audio(v.preview_url); EL.player.play().catch(() => toast("เล่นตัวอย่างไม่ได้"));
  };
  $("#elKeySave").onclick = async (e) => {
    e.preventDefault();
    try {
      EL.status = await api("api/elevenlabs/key", { api_key: $("#elKey").value.trim() });
      $("#elKey").value = ""; paint();
      toast(EL.status.enabled ? (EL.status.state === "ok" ? "บันทึกคีย์ ElevenLabs แล้ว" : "บันทึกแล้ว แต่ตรวจคีย์ไม่ผ่าน: " + EL.status.text) : "ลบคีย์แล้ว", 5000);
      EL.loadedVoices = false; if ($("#elCard").open) loadVoices(true);
    } catch (err) { toast("บันทึกคีย์ไม่ได้: " + err.message, 6000); }
  };
  $("#elGo").onclick = (e) => { e.preventDefault(); generate(); };
  $("#elCard").addEventListener("toggle", () => { if ($("#elCard").open && !EL.loadedVoices) loadVoices(); });
  $("#elQuota").onclick = (e) => { e.preventDefault(); loadStatus(true); };

  loadStatus(false).then(() => { if ($("#elCard").open) loadVoices(); });
  setInterval(() => { if (!document.hidden && EL.status?.enabled) loadStatus(false); }, 120000);
  RMB.eleven = EL;
})();
