/* v2.9 · โหมดเรนเดอร์ของ Storyboard (แถบด้านบน Storyboard)
   ⚙ ตามค่าที่ตั้ง  = เหมือนเดิมทุกอย่าง (ค่าเริ่มต้น โหมด Manual ไม่เปลี่ยน)
   ⚡ Draft Mode    = ความละเอียดต่ำสุดของสัดส่วนภาพ (16:9 → 864×480, 9:16 → 480×864) + เปิด Turbo + ปิด Upscale
                      + ล้าง VRAM หลังทุกช็อต (กติกา L4 24GB) ใช้ตรวจเรื่อง/มุมกล้องก่อน ประหยัด CU
   💎 Final Upscale = เรนเดอร์ตามค่าที่ตั้งแต่ไม่อัพสเกลตอนเรนเดอร์ อัพสเกลเฉพาะ Take ที่ ✅ Approve ผ่าน ✨ Upscale Approved
   มีผลกับทุกปุ่มเรนเดอร์ของ Storyboard (▶ เรนเดอร์ทั้งคิว, ▶ รายช็อต, 🔄 New Take, ⚡ Render Missing, 🪄 AI Fix)
   เพราะต่อท้าย RMB.extendRequest ที่ทุกปุ่มเรียกผ่าน buildRequestFull */
"use strict";
(() => {
  const NOTE = {
    normal: "ใช้ความละเอียด / Turbo / Upscale ตามที่ตั้งในหน้าสร้างงาน",
    draft: "⚡ ร่างเร็ว: {wh} · Turbo เปิด · ไม่อัพสเกล · ล้าง VRAM หลังทุกช็อต → ตรวจแล้วกด ✅ Approve ช็อตที่ชอบ",
    final: "💎 เรนเดอร์ตามค่าที่ตั้ง (ไม่อัพสเกลตอนเรนเดอร์) แล้วอัพสเกลเฉพาะช็อตที่ ✅ Approve ด้วย ✨ Upscale Approved",
  };
  const mode = () => (NOTE[S.spMode] ? S.spMode : "normal");
  function draftWH() {
    const a = RMB.state?.aspect_ratios?.[S.aspect];
    return a?.video?.standard || (S.aspect === "9:16" ? [480, 864] : [864, 480]);
  }
  function paint() {
    const m = mode();
    $$("#spModeSeg button").forEach((b) => { b.classList.toggle("on", b.dataset.m === m); b.setAttribute("aria-checked", String(b.dataset.m === m)); });
    const [w, h] = draftWH();
    setText("#spModeNote", NOTE[m].replace("{wh}", `${w}×${h}`));
    $("#spModeBox").dataset.m = m;
    $("#spUpAppr")?.classList.toggle("glow", m === "final");
  }
  $$("#spModeSeg button").forEach((b) => b.onclick = () => {
    S.spMode = b.dataset.m; RMB.save(); paint();
    toast({ normal: "⚙ Storyboard ใช้ค่าตามที่ตั้ง", draft: "⚡ Draft Mode: เรนเดอร์เร็ว ประหยัด CU", final: "💎 Final: อัพสเกลเฉพาะช็อตที่ Approve" }[mode()]);
  });

  // ต่อท้าย extendRequest เดิม (flow.js: V2V / T2V) ไม่แทนที่
  const prev = RMB.extendRequest;
  RMB.extendRequest = (req) => {
    req = prev ? prev(req) || req : req;
    const m = mode();
    if (!S.storyboard || m === "normal" || RMB.curPreset().mode === "image") return req;
    if (m === "draft") {
      [req.width, req.height] = draftWH();
      if (RMB.curPreset().has_turbo) req.turbo = true;
      req.upscale = "off";
      req.free_vram_each_shot = true;
      req.draft = true;
    } else {
      req.upscale = "off";   // 💎 อัพสเกลเฉพาะ Approved (✨ Upscale Approved) ไม่เสีย CU กับ Take ที่ยังไม่ผ่าน
    }
    return req;
  };
  RMB.spMode = { paint, draftWH, mode };
  const prevView = RMB.onView;
  RMB.onView = (v) => { prevView?.(v); if (v === "story") paint(); };
  const prevPreset = RMB.afterPreset;
  RMB.afterPreset = () => { prevPreset?.(); paint(); };
  paint();
})();
