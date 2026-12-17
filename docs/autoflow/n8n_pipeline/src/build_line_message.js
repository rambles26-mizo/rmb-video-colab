// Build_LINE_Message · รับ webhook จาก studio/pipeline_webhook.py แล้วประกอบ LINE Push (Flex, Dark Slate)
// ฝังอยู่ใน Code node ของ RMB_Pipeline_Notify.json (แก้ไฟล์นี้แล้วรัน node build.js ใหม่)
//
// ⚙ ตั้งค่า: env ของ n8n (self-hosted) ชนะค่าคงที่ด้านล่าง · n8n Cloud อ่าน env ใน Code node ไม่ได้ → แก้ค่าคงที่แทน
//   RMB_LINE_DEFAULT_TO              LINE User ID ผู้รับ (ขึ้นต้นด้วย U ตามด้วย hex 32 ตัว) · ชื่อเดียวกับ workflow AutoFlow เดิม
//   RMB_PIPELINE_STEP_PUSH           milestones (ค่าเริ่มต้น) | all | off · ควบคุมจำนวนข้อความ on_step_done (โควตา LINE ฟรี 300/เดือน)
//   RMB_PIPELINE_WEBHOOK_SECRET      (ไม่บังคับ) ตรวจ X-RMB-Signature · self-hosted ต้องตั้ง NODE_FUNCTION_ALLOW_BUILTIN=crypto
// LINE_CHANNEL_ACCESS_TOKEN และ X-RMB-Token ไม่อยู่ในโค้ดนี้: ใส่ใน n8n Credentials (ดู README.md)
const LINE_USER_ID = 'REPLACE_WITH_LINE_USER_ID';
const STEP_PUSH = 'milestones';
const WEBHOOK_SECRET = '';

const env = (k, d) => { try { const v = $env[k]; return v === undefined || v === null || v === '' ? d : String(v); } catch (e) { return d; } };
const TO = env('RMB_LINE_DEFAULT_TO', LINE_USER_ID);
const POLICY = env('RMB_PIPELINE_STEP_PUSH', STEP_PUSH);
const SECRET = env('RMB_PIPELINE_WEBHOOK_SECRET', WEBHOOK_SECRET);

const item = $input.first().json;
const headers = Object.fromEntries(Object.entries(item.headers || {}).map(([k, v]) => [String(k).toLowerCase(), String(v)]));
const body = (item.body && typeof item.body === 'object') ? item.body : item;

if (!/^U[0-9a-f]{32}$/.test(TO)) throw new Error('ยังไม่ได้ตั้ง LINE User ID: แก้ LINE_USER_ID ใน Code node หรือ env RMB_LINE_DEFAULT_TO');
const EVENTS = ['step_done', 'awaiting_approval', 'pipeline_done', 'error'];
if (!EVENTS.includes(body.event)) throw new Error('event ไม่รู้จัก: ' + body.event);
if (!/^[A-Za-z0-9][A-Za-z0-9_\-]{2,63}$/.test(String(body.pipeline_id || ''))) throw new Error('pipeline_id ไม่ถูกต้อง');

// ---- ลายเซ็น (ไม่บังคับ): HMAC-SHA256(secret, ts + "." + body) แบบ verifyNuc ----
if (SECRET) {
  const crypto = require('crypto');
  const ts = headers['x-rmb-timestamp'] || '';
  const sig = headers['x-rmb-signature'] || '';
  if (!/^[0-9]+$/.test(ts) || Math.abs(Date.now() / 1000 - Number(ts)) > 300) throw new Error('X-RMB-Timestamp หมดอายุ / ไม่มี');
  // ไบต์จริงจาก Webhook (options.rawBody) เหมือน workflow AutoFlow เดิม · ไม่มี → JSON แบบกระชับ (ตรงกับ Python เมื่อไม่มีทศนิยม)
  let raw;
  try { raw = await this.helpers.getBinaryDataBuffer(0, 'data'); } catch (e) { raw = Buffer.from(JSON.stringify(body)); }
  const exp = crypto.createHmac('sha256', SECRET).update(Buffer.concat([Buffer.from(ts + '.'), raw])).digest('hex');
  if (sig.length !== exp.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(exp))) throw new Error('X-RMB-Signature ไม่ตรง');
}

// ---- กันซ้ำ: Colab ลองส่งซ้ำด้วย key เดิม → ไม่ push ซ้ำ (เก็บ 300 key ล่าสุดใน static data ของ workflow) ----
const key = headers['x-rmb-idempotency-key'] || String(body.event_id || '');
const store = $getWorkflowStaticData('global');
store.seen = Array.isArray(store.seen) ? store.seen : [];
if (key && store.seen.includes(key)) return [];
if (key) { store.seen.push(key); if (store.seen.length > 300) store.seen.splice(0, store.seen.length - 300); }

// ---- นโยบายจำนวนข้อความของ on_step_done ----
// milestones = แจ้งเฉพาะ อัปสเกลรวดเสร็จ, รวม MP4 เสร็จ, ตัวร่างช็อตไหนล้ม (ข้ามตรวจไฟล์ + ตัวร่างรายช็อตที่ผ่าน)
if (body.event === 'step_done') {
  if (POLICY === 'off') return [];
  if (POLICY !== 'all' && !(['upscale', 'concat'].includes(body.step) || body.ok === false)) return [];
}

// ---- ข้อความ ----
const clip = (s, n) => { s = String(s ?? '').trim() || '-'; return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const STATUS_TH = { queued: 'รอเริ่ม', importing: 'ตรวจไฟล์อ้างอิง', drafting: 'วาดตัวร่าง', awaiting_approval: 'รออนุมัติ',
  upscaling: 'อัปสเกลรวด', concatenating: 'รวม MP4', done: 'เสร็จแล้ว', failed: 'ล้มเหลว', cancelled: 'หยุดแล้ว' };
const STEP_TH = { import_refs: 'ตรวจไฟล์อ้างอิงครบ', draft: 'ตัวร่าง', upscale: 'อัปสเกลรวด', concat: 'รวม MP4', cancel: 'ยกเลิก', pipeline: 'pipeline' };
const p = body.progress || {};
const st = p.states || {};
const total = Number(p.total || 0);
const done = Number(st.upscaled || 0);

let color, label, headline, lines = [];
if (body.event === 'pipeline_done') {
  color = '#10B981'; label = '🎬 Final MP4 เสร็จแล้ว';
  headline = clip(body.title, 120);
  lines.push(['ไฟล์', 'outputs/' + clip(body.final_path, 200)]);
} else if (body.event === 'error') {
  color = '#EF4444'; label = '⚠️ Pipeline มีปัญหา';
  headline = clip(body.error, 300);
  lines.push(['ขั้น', STEP_TH[body.step] || clip(body.step, 40)]);
  if (Array.isArray(body.failed) && body.failed.length) lines.push(['ช็อตที่ล้ม', clip(body.failed.join(', '), 200)]);
  lines.push(['ทำต่อ', 'เปิด Studio > ▶ Automate Flow แล้วกด ▶ Run (ทำต่อจาก checkpoint)']);
} else if (body.event === 'awaiting_approval') {
  color = '#F59E0B'; label = '🕑 ตัวร่างครบ รออนุมัติ';
  headline = clip(body.title, 120);
  lines.push(['รออนุมัติ', clip((body.shots || []).join(', ') || String(st.draft_done || 0) + ' ช็อต', 200)]);
  lines.push(['ทำต่อ', 'เปิด Studio > ▶ Automate Flow แล้วกด ✅ อนุมัติทั้งหมด']);
} else {
  color = '#38BDF8'; label = '✅ ' + (STEP_TH[body.step] || clip(body.step, 40));
  headline = clip(body.title, 120);
  if (body.shot_id) lines.push(['ช็อต', clip(body.shot_id, 40) + (body.ok === false ? ' ❌' : ' ✓')]);
  if (body.ok === false) lines.push(['สาเหตุ', clip(body.error, 300)]);
  if (body.final_path) lines.push(['ไฟล์', 'outputs/' + clip(body.final_path, 200)]);
}
lines.unshift(['สถานะ', (STATUS_TH[body.status] || clip(body.status, 30)) + ' · ' + (body.mode || '-')]);
lines.unshift(['ID', clip(body.pipeline_id, 64)]);

const row = ([k, v]) => ({ type: 'box', layout: 'baseline', spacing: 'sm', contents: [
  { type: 'text', text: k, size: 'xs', color: '#64748B', flex: 2 },
  { type: 'text', text: clip(v, 300), size: 'xs', color: '#E2E8F0', flex: 5, wrap: true }] });
const pct = total ? Math.round((100 * done) / total) : 0;
const bar = { type: 'box', layout: 'vertical', spacing: 'xs', contents: [
  { type: 'text', text: `ความคืบหน้า ${done}/${total || '-'} ช็อต · รออนุมัติ ${st.draft_done || 0} · ล้ม ${st.failed || 0}`, size: 'xxs', color: '#94A3B8' },
  { type: 'box', layout: 'horizontal', height: '6px', backgroundColor: '#334155', cornerRadius: '3px',
    contents: [{ type: 'box', layout: 'vertical', width: `${Math.max(pct, 1)}%`, backgroundColor: color, cornerRadius: '3px', contents: [{ type: 'filler' }] }] }] };

const bubble = {
  type: 'bubble', size: 'mega',
  styles: { header: { backgroundColor: '#1E293B' }, body: { backgroundColor: '#0F172A' } },
  header: { type: 'box', layout: 'vertical', paddingAll: '16px', spacing: 'xs', contents: [
    { type: 'text', text: 'RMB AutoFlow · Automate Flow', size: 'xxs', color: '#94A3B8', weight: 'bold' },
    { type: 'text', text: label, size: 'sm', color, weight: 'bold' }] },
  body: { type: 'box', layout: 'vertical', paddingAll: '16px', spacing: 'md', contents: [
    { type: 'text', text: headline, size: body.event === 'error' ? 'sm' : 'lg', color: '#F8FAFC', weight: 'bold', wrap: true },
    ...lines.map(row), { type: 'separator', color: '#334155' }, bar] }
};

// X-Line-Retry-Key: ต้องเป็น UUID → แปลงจาก event_id (hex 32) ให้ส่งซ้ำแล้ว LINE ไม่ push ซ้ำ (ตอบ 409)
const hex = String(body.event_id || '').toLowerCase();
const retryKey = /^[0-9a-f]{32}$/.test(hex) ? `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}` : '';

return [{ json: { retryKey, payload: { to: TO, messages: [{ type: 'flex', altText: clip(`${label} · ${body.title || body.pipeline_id}`, 400), contents: bubble }] } } }];
