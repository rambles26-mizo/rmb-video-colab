#!/usr/bin/env node
// ทดสอบ Code node Build_LINE_Message จากไฟล์ workflow ที่ import จริง (RMB_Pipeline_Notify.json)
//   node docs/autoflow/n8n_pipeline/test/test_build_line_message.js
// ลายเซ็น: ให้ studio/pipeline_webhook.py (Python จริง) สร้าง body + X-RMB-Signature แล้วตรวจในนี้
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const HERE = path.join(__dirname, '..');
const ROOT = path.join(HERE, '..', '..', '..');
const wf = JSON.parse(fs.readFileSync(path.join(HERE, 'RMB_Pipeline_Notify.json'), 'utf8'));
const node = wf.nodes.find((n) => n.name === 'Build_LINE_Message');
const AsyncFn = Object.getPrototypeOf(async function () {}).constructor;
const fn = new AsyncFn('$input', '$env', '$getWorkflowStaticData', 'require', node.parameters.jsCode);

let checks = 0;
const ok = (c, m) => { if (!c) throw new Error('FAIL: ' + m); checks++; console.log('✓ ' + m); };
const USER = 'U' + 'a'.repeat(32);

async function run(body, { env = {}, headers = {}, raw = null, store = {} } = {}) {
  const ctx = { helpers: { getBinaryDataBuffer: async () => { if (!raw) throw new Error('no binary'); return raw; } } };
  return fn.call(ctx, { first: () => ({ json: { headers, body } }) }, env, () => store, require);
}
async function throws(p, part, msg) {
  try { await p; } catch (e) { ok(String(e.message).includes(part), `${msg} (${e.message})`); return; }
  throw new Error('FAIL: ' + msg + ' ไม่ throw');
}
function texts(o, out = []) {
  if (Array.isArray(o)) o.forEach((x) => texts(x, out));
  else if (o && typeof o === 'object') { if (o.type === 'text') out.push(o.text); Object.values(o).forEach((x) => texts(x, out)); }
  return out;
}
const base = (event, extra = {}) => ({ event, event_id: 'ab'.repeat(16), sent_at: '2026-12-17T12:00:00Z', pipeline_id: 'rainy_mv',
  title: 'Rainy Bangkok MV', mode: 'cross_colab', status: 'drafting', auto_approve: false,
  progress: { total: 4, states: { pending: 1, draft_done: 1, upscaled: 2, failed: 0 } }, ...extra });

(async () => {
  ok(wf.nodes.length === 3 && wf.connections.Webhook_RMB_Pipeline && wf.connections.Build_LINE_Message, 'workflow 3 node ต่อกันครบ');
  const wh = wf.nodes[0];
  ok(wh.parameters.path === 'rmb-pipeline' && wh.parameters.authentication === 'headerAuth' && wh.parameters.options.rawBody === true,
    'Webhook: path rmb-pipeline + Header Auth (X-RMB-Token) + rawBody');
  const push = wf.nodes[2];
  ok(push.parameters.url === 'https://api.line.me/v2/bot/message/push' && push.parameters.headerParameters.parameters[0].name === 'X-Line-Retry-Key'
    && push.retryOnFail === true, 'Push: LINE push API + X-Line-Retry-Key + retry');
  const all = JSON.stringify(wf);
  ok(!/Bearer [A-Za-z0-9+/=]{20,}|U[0-9a-f]{32}/.test(all), 'ไม่มี token / LINE User ID จริงในไฟล์ workflow');

  await throws(run(base('pipeline_done')), 'LINE User ID', 'ยังไม่ตั้ง LINE User ID → error ชัดเจน');
  const env = { RMB_LINE_DEFAULT_TO: USER };

  let r = await run(base('pipeline_done', { status: 'done', step: 'concat', final_path: 'pipelines/rainy_mv/rainy_mv_final.mp4' }), { env });
  let p = r[0].json;
  ok(p.payload.to === USER && p.payload.messages[0].type === 'flex', 'on_pipeline_done → Flex ถึง RMB_LINE_DEFAULT_TO');
  ok(p.retryKey === 'abababab-abab-abab-abab-abababababab', 'retryKey = UUID จาก event_id');
  let tx = texts(p.payload.messages[0].contents);
  ok(tx.some((t) => t.includes('Final MP4')) && tx.some((t) => t.includes('rainy_mv_final.mp4')) && tx.some((t) => t.includes('2/4')),
    'ข้อความ: หัว Final MP4 + path + ความคืบหน้า 2/4');
  ok(tx.every((t) => typeof t === 'string' && t.trim().length > 0), 'ทุก text ใน Flex ไม่ว่าง (LINE ปฏิเสธ text ว่าง)');
  ok(p.payload.messages[0].altText.length <= 400, 'altText ≤ 400 ตัว');

  const store = {};
  r = await run(base('error', { event_id: 'cd'.repeat(16), status: 'failed', step: 'draft', error: 'ตัวร่างไม่ผ่านบางช็อต', failed: ['S03'] }),
    { env, store, headers: { 'X-RMB-Idempotency-Key': 'k1' } });
  tx = texts(r[0].json.payload.messages[0].contents);
  ok(tx.some((t) => t.includes('มีปัญหา')) && tx.some((t) => t.includes('S03')) && tx.some((t) => t.includes('ทำต่อจาก checkpoint')),
    'on_error → การ์ดแดง + ช็อตที่ล้ม + วิธีทำต่อ');
  r = await run(base('error', { event_id: 'cd'.repeat(16), error: 'x' }), { env, store, headers: { 'X-RMB-Idempotency-Key': 'k1' } });
  ok(Array.isArray(r) && r.length === 0, 'idempotency key ซ้ำ (Colab ลองส่งซ้ำ) → ไม่ push ซ้ำ');
  for (let i = 0; i < 400; i++) await run(base('error', { error: 'x' }), { env, store, headers: { 'x-rmb-idempotency-key': 'n' + i } });
  ok(store.seen.length === 300, 'เก็บ key ล่าสุด 300 ตัว');

  r = await run(base('awaiting_approval', { status: 'awaiting_approval', step: 'draft', shots: ['S01', 'S02'] }), { env });
  tx = texts(r[0].json.payload.messages[0].contents);
  ok(tx.some((t) => t.includes('รออนุมัติ')) && tx.some((t) => t.includes('S01, S02')), 'awaiting_approval → การ์ดเหลือง + ช็อตที่รอ');

  const draftOk = base('step_done', { step: 'draft', shot_id: 'S01', ok: true });
  ok((await run(draftOk, { env })).length === 0, 'milestones: ตัวร่างที่ผ่านไม่แจ้ง (ประหยัดโควตา LINE)');
  ok((await run(base('step_done', { step: 'import_refs' }), { env })).length === 0, 'milestones: ตรวจไฟล์ไม่แจ้ง');
  r = await run(base('step_done', { step: 'draft', shot_id: 'S02', ok: false, error: 'CUDA out of memory' }), { env });
  tx = texts(r[0].json.payload.messages[0].contents);
  ok(tx.some((t) => t.includes('S02 ❌')) && tx.some((t) => t.includes('out of memory')), 'milestones: ตัวร่างล้มแจ้ง + สาเหตุ');
  ok((await run(base('step_done', { step: 'upscale' }), { env })).length === 1, 'milestones: อัปสเกลรวดเสร็จแจ้ง');
  ok((await run(draftOk, { env: { ...env, RMB_PIPELINE_STEP_PUSH: 'all' } })).length === 1, 'RMB_PIPELINE_STEP_PUSH=all แจ้งทุกขั้น');
  ok((await run(base('step_done', { step: 'upscale' }), { env: { ...env, RMB_PIPELINE_STEP_PUSH: 'off' } })).length === 0, 'off ไม่แจ้ง on_step_done');
  ok((await run(base('pipeline_done'), { env: { ...env, RMB_PIPELINE_STEP_PUSH: 'off' } })).length === 1, 'off ยังแจ้ง pipeline_done');

  await throws(run(base('hacked'), { env }), 'event', 'event ไม่รู้จัก → error');
  await throws(run(base('error', { pipeline_id: '../x' }), { env }), 'pipeline_id', 'pipeline_id ผิด → error');
  r = await run(base('error', { title: 'x'.repeat(500), error: 'y'.repeat(5000) }), { env });
  ok(texts(r[0].json.payload.messages[0].contents).every((t) => t.length <= 300), 'ข้อความยาวถูกตัด');

  // ไฟล์ตัวอย่างที่ใช้กับ curl ในคู่มือ: ทุกไฟล์ต้องได้ข้อความ 1 ข้อความ
  const pdir = path.join(__dirname, 'payloads');
  for (const f of fs.readdirSync(pdir).filter((x) => x.endsWith('.json')).sort()) {
    const out = await run(JSON.parse(fs.readFileSync(path.join(pdir, f), 'utf8')), { env });
    ok(out.length === 1 && texts(out[0].json.payload.messages[0].contents).every((t) => t.trim()), `payloads/${f} → LINE 1 ข้อความ`);
  }

  // ลายเซ็นจาก Python จริง (มีทศนิยม → ต้องใช้ rawBody)
  const py = `
import json, sys, time
sys.path.insert(0, ${JSON.stringify(path.join(ROOT, 'studio'))})
import pipeline_webhook as pw
body = {"event": "pipeline_done", "event_id": "ef" * 16, "pipeline_id": "rainy_mv", "title": "ฝนตก กรุงเทพ", "mode": "cross_colab",
        "status": "done", "progress": {"total": 2, "states": {"upscaled": 2}}, "final_path": "a.mp4", "volume": 0.8, "dur": 6.0}
raw = json.dumps(body, ensure_ascii=False, separators=(",", ":")).encode()
ts = str(int(time.time()))
print(json.dumps({"raw": raw.decode(), "ts": ts, "sig": pw.sign("s3cr3t", ts, raw)}))`;
  const sg = JSON.parse(execFileSync('python3', ['-I', '-c', py]).toString());
  const raw = Buffer.from(sg.raw);
  const hdr = { 'X-RMB-Timestamp': sg.ts, 'X-RMB-Signature': sg.sig };
  const senv = { ...env, RMB_PIPELINE_WEBHOOK_SECRET: 's3cr3t' };
  r = await run(JSON.parse(sg.raw), { env: senv, headers: hdr, raw });
  ok(r.length === 1, 'ลายเซ็นจาก pipeline_webhook.py (Python) ผ่านด้วย rawBody (มีภาษาไทย + ทศนิยม 6.0)');
  await throws(run(JSON.parse(sg.raw), { env: senv, headers: { ...hdr, 'X-RMB-Signature': 'f'.repeat(64) }, raw }), 'Signature', 'ลายเซ็นผิด → error');
  await throws(run(JSON.parse(sg.raw), { env: senv, headers: { ...hdr, 'X-RMB-Timestamp': '1000' }, raw }), 'Timestamp', 'timestamp เก่าเกิน 5 นาที → error');
  await throws(run(JSON.parse(sg.raw), { env: senv, raw }), 'Timestamp', 'ตั้ง secret แต่ไม่มีลายเซ็น → error');
  console.log(`ALL OK (${checks} checks)`);
})().catch((e) => { console.error(e.message); process.exit(1); });
