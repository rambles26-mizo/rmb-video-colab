// RMB Studio · สวิตช์ AutoFlow (Background Worker ที่รับงานจาก State Broker)
// ปิดอยู่ = Studio ทำงานโหมด Manual เหมือนเดิมทุกอย่าง · เปิดอยู่ = งาน Manual ยังได้คิวก่อนเสมอ
"use strict";
(() => {
  const pill = document.getElementById("afPill"), led = document.getElementById("afLed"), txt = document.getElementById("afText");
  if (!pill) return;
  const TH = { off: "ปิด", starting: "กำลังเริ่ม", idle: "ว่าง รอคิว", busy: "กำลังทำงาน", manual: "พักให้ Manual",
    not_configured: "ยังไม่ตั้ง Broker", unassigning: "กำลังปิดเครื่อง", unassigned: "ปิดเครื่องแล้ว" };
  const ACT = { cpp3d: "🧊 C++ 3D", storyboard: "แก้ Storyboard", ui: "ใช้งานหน้า Studio" };
  let st = null;
  function render() {
    if (!st) return;
    const on = st.enabled && st.state !== "off";
    led.className = "led " + (!st.configured ? "" : st.state === "busy" ? "run" : on ? "ok" : "");
    let t = "AutoFlow " + (TH[st.state] || st.state);
    if (st.state === "busy" && st.current && st.current.shot_id) t += " · " + st.current.shot_id;
    if (st.state === "idle" && st.idle_s != null && st.auto_unassign) t += ` · ${Math.floor(st.idle_s / 60)}/${st.idle_min} นาที`;
    txt.textContent = t;
    pill.title = `AutoFlow ${st.worker_id || ""}\nสถานะ: ${TH[st.state] || st.state}` +
      `\nเสียงช็อตร้อง/พูด: ${st.audio_mode} · Auto-Unassign: ${st.auto_unassign ? "เปิด" : "ปิด"}` +
      `\nเรนเดอร์ ${st.stats.shots_rendered} · ข้าม (hash ตรง) ${st.stats.shots_skipped} · อัพสเกล ${st.stats.shots_upscaled} · ล้ม ${st.stats.shots_failed}` +
      (st.user_activity ? `\nกิจกรรม Manual ล่าสุด: ${ACT[st.user_activity.source] || st.user_activity.source} ${Math.floor(st.user_activity.ago_s / 60)} นาทีที่แล้ว (ไม่นับเป็นเวลาว่าง)` : "") +
      (st.last_free ? `\nล้าง VRAM ล่าสุด: ${st.last_free.ok ? "✅" : "⚠️ " + (st.last_free.error || "ไม่ผ่าน")}` +
        (st.last_free.free_gb != null ? ` · ว่าง ${st.last_free.free_gb}/${st.last_free.total_gb} GB` : "") : "") +
      (st.outbox ? `\nBroker ล่ม: เขียน events ไว้ ${st.outbox} ไฟล์` : "") +
      (st.log && st.log.length ? "\n\n" + st.log.slice(-6).join("\n") : "") + "\n\nคลิกเพื่อเปิด/ปิด";
  }
  async function refresh() {
    try { st = await (await fetch("api/autoflow")).json(); render(); } catch (_) { /* Studio รีสตาร์ท */ }
  }
  pill.addEventListener("click", async () => {
    const want = !(st && st.enabled && st.state !== "off");
    if (want && st && !st.configured) { (window.toast || alert)("ตั้ง RMB_BROKER_URL / RMB_BROKER_TOKEN ใน Colab Secrets แล้วรันขั้นที่ 5 ใหม่ก่อน"); return; }
    try {
      const r = await fetch("api/autoflow", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: want }) });
      st = await r.json(); render();
      if (window.toast) window.toast(want ? "🤖 เปิด AutoFlow แล้ว (งาน Manual ยังได้คิวก่อน)" : "ปิด AutoFlow แล้ว");
    } catch (e) { if (window.toast) window.toast("เปลี่ยนสถานะ AutoFlow ไม่ได้: " + e.message); }
  });
  refresh();
  setInterval(refresh, 5000);
})();
