/* v2.14 · Phase 2b · Character Sheet (หน้าต่างต่อ 1 ตัวละคร)
   ซ้าย = ชื่อ + คำบรรยาย · กลาง = ภาพโปรไฟล์ · ขวา = Front / Back / Side / Face + Sheet (แผ่นรวม)
   - ภาพมุมหาให้อัตโนมัติจากชื่อไฟล์ใน refmods/ (หลัก: rmb-image-colab ส่ง <ชื่อ>_front.png ฯลฯ เข้า refmods/from_image/)
   - เลือกเอง / อัปโหลด / ล้าง ต่อมุม → POST /api/characters/{name}/views (เก็บใน studio_characters.json ฟิลด์ views ไม่บังคับ)
   - 🎨 เจน 4 มุม = ทางเลือก: เปิดหน้าสร้างงานด้วย preset h3_image_turnaround + ภาพโปรไฟล์ใน <Picture 1> (ไม่เรนเดอร์เอง)
   - ＋ ใส่ในช็อต ใช้ useCharacter เดิม (ช่องภาพอ้างอิง + แท็ก <Picture N>)
   เปิดจากปุ่ม 📋 Sheet ในแท็บ 👤 ตัวละคร · ถอดกลับ: ลบ <script src="static/charsheet.js"> */
"use strict";
(() => {
  const modal = $("#chsModal");
  if (!modal) return;
  const SLOTS = [["front", "Front", "ด้านหน้า เต็มตัว"], ["back", "Back", "ด้านหลัง"], ["side", "Side", "ด้านข้าง"],
    ["face", "Face", "ใบหน้าใกล้"], ["sheet", "Sheet", "แผ่นรวมหลายมุม (turnaround)"]];
  const TURN = "h3_image_turnaround";
  let c = null;   // ตัวละครที่เปิดอยู่ (ข้อมูลจาก /api/characters ที่มี sheet / views_auto แล้ว)

  const images = () => {
    const all = RMB.state?.media?.images || [];
    return [...all.filter((f) => f.startsWith("from_image/")), ...all.filter((f) => !f.startsWith("from_image/"))];
  };
  const slug = (s) => (s || "").trim().toLowerCase().replace(/[\s-]+/g, "_").replace(/[^\wก-๙]+/g, "") || "char";

  async function open(name) {
    const list = await api("api/characters").catch((e) => { toast(e.message); return null; });
    c = list?.find((x) => x.name === name);
    if (!c) return toast("ไม่พบโปรไฟล์ตัวละครนี้");
    paint();
    openModal("#chsModal");
  }
  RMB.charSheet = (name) => open(name);

  function adopt(list) {
    c = list.find((x) => x.name === c.name) || c;
    paint();
    RMB.storyCharsReload?.();
  }

  function paint() {
    setText("#chsName", c.name);
    $("#chsDesc").value = c.desc || "";
    $("#chsProfile").innerHTML = `<img src="${refUrl(c.image)}" alt=""><small class="tiny mono muted">${esc(c.image)}</small>`;
    const mine = c.views || {}, auto = c.views_auto || {}, sheet = c.sheet || {};
    const opts = images();
    const filled = SLOTS.filter(([k]) => sheet[k]).length;
    setText("#chsCount", `${filled} / ${SLOTS.length}`);
    $("#chsViews").innerHTML = SLOTS.map(([k, label, hint]) => {
      const f = sheet[k] || "", src = mine[k] ? "เลือกเอง" : auto[k] ? "จากชื่อไฟล์" : "";
      return `<div class="chs-slot${f ? "" : " empty"}${k === "sheet" ? " wide" : ""}" data-v="${k}">
        <div class="chs-img">${f ? `<img loading="lazy" src="${refUrl(f)}" alt="">` : `<span>${esc(hint)}<br><small>ยังไม่มีภาพ</small></span>`}</div>
        <div class="chs-meta"><b>${label}</b>${src ? `<small class="chs-src ${mine[k] ? "mine" : ""}">${src}</small>` : ""}</div>
        <div class="chs-acts"><select data-act="pick" title="เลือกภาพใน refmods/"><option value="">— เลือกจาก refmods/ —</option>${opts.map((o) => `<option ${o === f ? "selected" : ""}>${esc(o)}</option>`).join("")}</select>
          ${f ? `<button class="x" data-act="use" title="ใส่ภาพมุมนี้ในช็อต (ช่องภาพอ้างอิง + แท็ก)">＋</button>` : ""}
          <label class="x btnlike" title="อัปโหลดภาพมุมนี้ (บันทึกเป็น ${esc(slug(c.name))}_${k}.png ใน refmods/)">⬆<input type="file" accept="image/png,image/jpeg,image/webp" hidden data-act="up"></label>
          ${mine[k] ? `<button class="x" data-act="clear" title="ล้างค่าที่เลือกเอง (กลับไปใช้ภาพจากชื่อไฟล์)">✕</button>` : ""}</div>
      </div>`;
    }).join("");
    const turn = (RMB.state?.presets || []).find((p) => p.key === TURN);
    $("#chsGen").disabled = !turn;
    $("#chsGen").title = turn ? `เปิดหน้าสร้างงานด้วย ${turn.label} + ภาพโปรไฟล์ใน <Picture 1>${turn.missing?.length ? " · ⚠ ยังขาดไฟล์โมเดล" : ""}`
      : "ไม่พบ preset h3_image_turnaround ใน models_registry.yaml";
  }

  async function setView(view, image) {
    try { adopt(await api(`api/characters/${encodeURIComponent(c.name)}/views`, { view, image })); }
    catch (e) { toast(e.message, 5000); }
  }
  $("#chsViews").addEventListener("change", async (e) => {
    const slot = e.target.closest(".chs-slot"); if (!slot) return;
    const v = slot.dataset.v;
    if (e.target.dataset.act === "pick") return setView(v, e.target.value);
    if (e.target.dataset.act === "up") {
      const f = e.target.files[0]; if (!f) return;
      const ext = (f.name.match(/\.\w+$/) || [".png"])[0].toLowerCase();
      try {
        const r = await uploadFile(new File([f], `${slug(c.name)}_${v}${ext}`, { type: f.type }));
        await setView(v, r.name);
      } catch (err) { toast(err.message, 5000); }
    }
  });
  $("#chsViews").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-act]"); if (!b) return;
    const v = b.closest(".chs-slot").dataset.v, f = c.sheet?.[v];
    if (b.dataset.act === "clear") return setView(v, "");
    if (b.dataset.act === "use" && f) {
      useCharacter({ name: c.name, image: f, desc: c.desc });
      toast(`👤 ${c.name} (${v}) อยู่ในช่องภาพอ้างอิงแล้ว`);
    }
  });

  $("#chsSave").onclick = (e) => RMB.busy(e.currentTarget, async () => {
    adopt(await api("api/characters", { name: c.name, image: c.image, desc: $("#chsDesc").value.trim() }));
    toast("💾 บันทึกคำบรรยายแล้ว");
  });
  $("#chsAuto").onclick = (e) => {
    if (!RMB.state.ai?.enabled) return toast(RMB.state.ai?.hint || "ต้องใช้ GEMINI_API_KEY", 6000);
    RMB.busy(e.currentTarget, async () => {
      const r = await api("api/ai/describe-character", { image: c.image, name: c.name });
      $("#chsDesc").value = r.desc;
    });
  };
  $("#chsUseProfile").onclick = () => { useCharacter(c); };

  // 🎨 ทางเลือก: เจนแผ่น 4 มุมด้วย preset เดิม (ไม่กดเรนเดอร์ให้ ผู้ใช้ตรวจ Prompt ก่อน)
  $("#chsGen").onclick = () => {
    const p = (RMB.state?.presets || []).find((x) => x.key === TURN);
    if (!p) return;
    modal.hidden = true;
    RMB.setView("studio");
    S.mode = p.mode; S.presetByMode[p.mode] = p.key; S.inMode = "";
    S.pictures = [{ file: c.image, name: c.name }];
    S.prompt = `Character turnaround sheet of <Picture 1>${c.desc ? ` (${c.desc})` : ""}: four views in one row - front full body, back full body, `
      + "side profile full body, and a close-up of the face. Same outfit and proportions in every view, neutral standing pose, "
      + "plain light grey background, even studio lighting, clean edges.";
    $("#prompt").value = S.prompt;
    RMB.applyUI(); RMB.renderSlots(); RMB.save();
    toast(`🎨 ตั้งค่า ${p.label} แล้ว · ตรวจ Prompt แล้วกด 🚀 เรนเดอร์ · ได้ภาพแล้วใช้เป็น ref แล้วตั้งเป็นช่อง Sheet`, 8000);
  };
})();
