/*
 * ทดสอบ State Broker (Code.gs) บน Node.js โดยจำลองบริการของ Apps Script (DriveApp, LockService ฯลฯ)
 * ด้วยโฟลเดอร์จริงบนดิสก์ (คัดลอกจาก docs/autoflow/examples) แล้วตรวจผลด้วย validate_autoflow.py
 *
 *   node docs/autoflow/broker/test_broker_sim.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const HERE = __dirname;
const AF = path.dirname(HERE);
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'rmb_broker_'));
const ROOT = path.join(TMP, 'RMB_AutoFlow');
fs.cpSync(path.join(AF, 'examples'), ROOT, { recursive: true });

// ------------------------------------------------------------------ Apps Script mocks (บนดิสก์)
function iter(arr) { let i = 0; return { hasNext: () => i < arr.length, next: () => arr[i++] }; }
class MFile {
  constructor(p) { this.p = p; }
  getId() { return 'f:' + this.p; }
  getName() { return path.basename(this.p); }
  isTrashed() { return false; }
  getBlob() { const p = this.p; return { getDataAsString: () => fs.readFileSync(p, 'utf8') }; }
  setContent(t) { fs.writeFileSync(this.p, t); return this; }
  setTrashed() { fs.renameSync(this.p, this.p + '.trashed'); }
  moveTo(folder) { const n = path.join(folder.p, this.getName()); fs.renameSync(this.p, n); this.p = n; }
}
class MFolder {
  constructor(p) { this.p = p; }
  getId() { return 'd:' + this.p; }
  isTrashed() { return false; }
  getFoldersByName(n) { const q = path.join(this.p, n); return iter(fs.existsSync(q) && fs.statSync(q).isDirectory() ? [new MFolder(q)] : []); }
  createFolder(n) { fs.mkdirSync(path.join(this.p, n), { recursive: true }); return new MFolder(path.join(this.p, n)); }
  getFilesByName(n) { const q = path.join(this.p, n); return iter(fs.existsSync(q) && fs.statSync(q).isFile() ? [new MFile(q)] : []); }
  getFiles() { return iter(fs.readdirSync(this.p).map(n => path.join(this.p, n)).filter(q => fs.statSync(q).isFile()).map(q => new MFile(q))); }
  createFile(n, content) { fs.writeFileSync(path.join(this.p, n), content); return new MFile(path.join(this.p, n)); }
}
const PROPS = {
  ROOT_FOLDER_ID: ROOT,
  TOKEN_N8N: 'n'.repeat(32), TOKEN_NUC: 'u'.repeat(32), TOKEN_COLAB_VIDEO: 'v'.repeat(32), TOKEN_COLAB_IMAGE: 'i'.repeat(32),
  LINE_OWNER_USER_IDS: ''
};
function fmt(d, tz, f) {
  const t = new Date(d.getTime() + 7 * 3600 * 1000);
  const p = (x, n = 2) => String(x).padStart(n, '0');
  const Y = t.getUTCFullYear(), M = p(t.getUTCMonth() + 1), D = p(t.getUTCDate());
  if (f === 'yyyyMMdd') return `${Y}${M}${D}`;
  return `${Y}-${M}-${D}T${p(t.getUTCHours())}:${p(t.getUTCMinutes())}:${p(t.getUTCSeconds())}+07:00`;
}
const sandbox = {
  console,
  DriveApp: { getFolderById: id => new MFolder(id) },
  LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => PROPS[k] || null, setProperty: (k, v) => { PROPS[k] = v; } }) },
  Utilities: {
    formatDate: fmt,
    getUuid: () => crypto.randomUUID(),
    DigestAlgorithm: { SHA_256: 'sha256' },
    Charset: { UTF_8: 'utf8' },
    computeDigest: (alg, text) => Array.from(crypto.createHash('sha256').update(text, 'utf8').digest()).map(b => (b > 127 ? b - 256 : b))
  },
  ContentService: { createTextOutput: t => ({ setMimeType: () => t }), MimeType: { JSON: 'json' } },
  Logger: { log: () => {} }
};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(HERE, 'Code.gs'), 'utf8'), sandbox, { filename: 'Code.gs' });

let N = 0;
function ok(cond, msg, extra) {
  if (!cond) { console.error('✗', msg, extra ? JSON.stringify(extra).slice(0, 600) : ''); process.exit(1); }
  N++; console.log('✓', msg);
}
const call = (token, action, args, key) => sandbox.handle_({ token, action, args, key });
const N8N = PROPS.TOKEN_N8N, VID = PROPS.TOKEN_COLAB_VIDEO, NUC = PROPS.TOKEN_NUC;
const PID = '20261215_RainyBangkok';
const W = 'colab_video-L4-aaaabbbb';
const manifest = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'Projects', PID, 'manifest.json'), 'utf8'));
const queue = () => JSON.parse(fs.readFileSync(path.join(ROOT, '_System', 'active_queue.json'), 'utf8'));

// ------------------------------------------------------------------ scenario
let r = call('x'.repeat(32), 'get_queue', {});
ok(!r.ok && r.code === 'UNAUTHORIZED', 'token ผิดถูกปฏิเสธ');
ok(JSON.parse(sandbox.doGet({ parameter: {} })).ok, 'GET health ตอบได้');

r = call(VID, 'register_worker', { worker: { worker_id: W, kind: 'colab_video', gpu: 'NVIDIA L4', boot_id: 'aaaabbbb-0000-0000-0000-000000000000', cu_rate_per_hr: 1.8, accepts: ['render_drafts', 'upscale'], status: 'idle' } });
ok(r.ok, 'Colab ลงทะเบียน worker', r);

const rev0 = manifest().rev;
r = call(VID, 'transition', { project_id: PID, shot_id: 'S12', from: 'pending_draft', to: 'rendering_draft', worker_id: W, job_id: 'J20261215-0007' }, 'J20261215-0007:S12:claim:2');
ok(r.ok && r.data.attempt === 2 && r.data.lease.owner === W, 'claim ช็อต S12: attempt = 2 และได้ lease', r);
ok(manifest().rev === rev0 + 1, 'rev เพิ่มขึ้น 1');

r = call(VID, 'transition', { project_id: PID, shot_id: 'S12', from: 'pending_draft', to: 'rendering_draft', worker_id: W, job_id: 'J20261215-0007' }, 'J20261215-0007:S12:claim:2');
ok(r.ok && r.data.duplicate, 'คำขอ key ซ้ำได้ผลเดิม ไม่ทำซ้ำ');
ok(manifest().rev === rev0 + 1, 'คำขอซ้ำไม่เพิ่ม rev');

r = call(VID, 'transition', { project_id: PID, shot_id: 'S12', from: 'pending_draft', to: 'rendering_draft', worker_id: W, job_id: 'J20261215-0007' }, 'other-key-12345');
ok(!r.ok && r.code === 'CONFLICT', 'from ไม่ตรงสถานะจริง = CONFLICT', r);

r = call(VID, 'transition', { project_id: PID, shot_id: 'S12', from: 'rendering_draft', to: 'review', worker_id: 'colab_video-L4-ffffffff' }, 'bad-worker-key-1');
ok(!r.ok && r.code === 'LEASE_LOST', 'worker ที่ไม่ได้ถือ lease ส่งผลไม่ได้', r);

const old12 = manifest().shots[11].draft.seed_history[0];
r = call(VID, 'transition', { project_id: PID, shot_id: 'S12', from: 'rendering_draft', to: 'review', worker_id: W,
  patch: { draft: { seed: old12 } } }, 'seed-dup-key-1');
ok(!r.ok && r.code === 'VALIDATION', 'retry ห้ามใช้ seed เดิม', r);

const hash12 = crypto.createHash('sha256').update('S12a2').digest('hex');
r = call(VID, 'transition', { project_id: PID, shot_id: 'S12', from: 'rendering_draft', to: 'review', worker_id: W,
  patch: { draft: { seed: 1234567890, content_hash: hash12, path: '04_Chunks/drafts_480p/S12_a2_864x480.mp4',
    probe: { width: 864, height: 480, fps: 24, frames: 141, duration_s: 5.875, has_audio: true, bytes: 4800000 },
    finished_at: sandbox.now_(), render_s: 58.2, load_s: 42.1, vram_freed: true } } }, 'J20261215-0007:S12:done:2');
ok(r.ok && r.data.status === 'review', 'ตัวร่าง S12 รอบ 2 เสร็จ -> review', r);
ok(manifest().shots[11].lease === null && manifest().shots[11].cu > 0, 'ปล่อย lease และคิด CU ของช็อต');

r = call(VID, 'transition', { project_id: PID, shot_id: 'S01', from: 'review', to: 'pending_upscale' }, 'colab-cannot-1');
ok(!r.ok && r.code === 'FORBIDDEN', 'Colab สั่ง review -> pending_upscale เองไม่ได้ (ต้องมาจาก Gate 3)', r);

r = call(VID, 'transition', { project_id: PID, shot_id: 'S01', from: 'review', to: 'upscaling', worker_id: W, job_id: 'J1' }, 'skip-1234567');
ok(!r.ok && r.code === 'BAD_TRANSITION', 'ข้ามสถานะไม่ได้', r);

// --- LINE gate commands
let m = manifest();
const card = m.gates.gate3_drafts.card_rev;
r = call(N8N, 'gate_command', { project_id: PID, gate: 'gate3_drafts', command: 'retry', args: { shot_ids: ['S07'], text: 'มือเพี้ยน' },
  raw: 'retry 7 มือเพี้ยน', webhook_event_id: '01JFQZZTESTEVENT000000001', card_rev: null, user_id: 'U' + 'a'.repeat(32) });
ok(r.ok && r.data.result === 'accepted' && r.data.effect.retry[0] === 'S07', 'retry 7 จาก LINE ถูกรับ', r);
ok(manifest().shots[6].status === 'pending_draft' && manifest().shots[6].draft.seed === null, 'S07 กลับเป็น pending_draft และล้าง seed');
ok(queue().jobs.some(j => j.idempotency_key === 'line:01JFQZZTESTEVENT000000001:job' && j.params.new_seed), 'สร้างงาน render_drafts (new_seed) ให้ในคิว');

r = call(N8N, 'gate_command', { project_id: PID, gate: 'gate3_drafts', command: 'retry', args: { shot_ids: ['S07'] },
  raw: 'retry 7', webhook_event_id: '01JFQZZTESTEVENT000000001', card_rev: null }, 'line:redelivery-other-key');
ok(r.ok && r.data.result === 'duplicate', 'LINE ส่ง webhook ซ้ำ (webhookEventId เดิม) = duplicate', r);
ok(queue().jobs.filter(j => j.idempotency_key === 'line:01JFQZZTESTEVENT000000001:job').length === 1, 'ไม่มีงานซ้ำในคิว');

r = call(N8N, 'gate_command', { project_id: PID, gate: 'gate3_drafts', command: 'upscale', args: {},
  raw: '[postback] upscale', webhook_event_id: '01JFQZZTESTEVENT000000002', card_rev: 3 });
ok(r.ok && r.data.result === 'stale_card', 'กดปุ่มจากการ์ดเก่า (card_rev ไม่ตรง) = stale_card', r);
ok(manifest().shots[0].status === 'review', 'การ์ดเก่าไม่เปลี่ยนสถานะช็อต');

r = call(N8N, 'gate_command', { project_id: PID, gate: 'gate1_storyboard', command: 'ok_sb', args: {},
  raw: 'ok_sb', webhook_event_id: '01JFQZZTESTEVENT000000003', card_rev: null });
ok(r.ok && r.data.result === 'rejected_wrong_gate', 'ok_sb หลัง Gate 1 ผ่านไปแล้ว = rejected_wrong_gate', r);

r = call(N8N, 'mark_card_sent', { project_id: PID, gate: 'gate3_drafts', previews: ['05_LINE_Previews/grid_r2_p1.jpg'] }, 'n8n:card:g3:r2');
ok(r.ok && r.data.round === 2, 'ส่งการ์ด Gate 3 รอบ 2', r);
const card2 = r.data.card_rev;
ok(manifest().gates.gate3_drafts.card_rev === card2 && card2 === manifest().rev, 'card_rev = rev ตอนส่งการ์ด');

r = call(N8N, 'gate_command', { project_id: PID, gate: 'gate3_drafts', command: 'upscale', args: {},
  raw: '[postback] upscale', webhook_event_id: '01JFQZZTESTEVENT000000004', card_rev: card2 });
ok(r.ok && r.data.result === 'accepted' && r.data.effect.upscale.length === 18, 'กด upscale จากการ์ดล่าสุด: 18 ช็อตที่ review -> pending_upscale', r);
ok(queue().jobs.some(j => j.kind === 'upscale' && j.params.upscale_recipe === 'flashvsr'), 'สร้างงาน upscale สูตร flashvsr');
ok(manifest().shots[0].upscale.source_draft_attempt === 1, 'บันทึกว่าอัพสเกลจากตัวร่างรอบไหน');

// --- claim + heartbeat + reconcile
r = call(VID, 'claim', { worker_id: W });
ok(r.ok && r.data.job && r.data.job.priority === 2, 'claim ได้งานที่ priority สูงสุดก่อน (retry = 2)', r);
const jid = r.data.job.job_id;
r = call(VID, 'claim', { worker_id: W });
ok(r.ok && r.data.resumed && r.data.job.job_id === jid, 'claim ซ้ำได้งานเดิม (resume) ไม่จองเพิ่ม');
r = call(VID, 'transition', { project_id: PID, shot_id: 'S07', from: 'pending_draft', to: 'rendering_draft', worker_id: W, job_id: jid }, `${jid}:S07:claim:2`);
ok(r.ok, 'claim ช็อต S07', r);
r = call(VID, 'heartbeat', { worker_id: W, status: 'busy', job_id: jid, project_id: PID, shot_id: 'S07' });
ok(r.ok && !r.data.lease_lost && r.data.shot_lease_lost === false, 'heartbeat ต่ออายุ lease ของงานและช็อต', r);

// ทำให้ lease ของ S07 และงานหมดอายุ แล้วให้ reconciler เก็บกวาด
m = manifest();
m.shots[6].lease.until = '2026-01-01T00:00:00+07:00';
m.shots[6].draft.attempt = 3;
fs.writeFileSync(path.join(ROOT, 'Projects', PID, 'manifest.json'), JSON.stringify(m, null, 2));
let q = queue();
q.jobs.find(j => j.job_id === jid).lease.expires_at = '2026-01-01T00:00:00+07:00';
fs.writeFileSync(path.join(ROOT, '_System', 'active_queue.json'), JSON.stringify(q, null, 2));
r = call(N8N, 'reconcile', { project_ids: [PID] });
ok(r.ok && r.data.jobs_requeued.includes(jid), 'reconciler คืนงานที่ lease หมดอายุเข้าคิว', r);
ok(r.data.shots_failed.includes(PID + ':S07'), 'ช็อตที่ครบ max_attempts แล้ว lease หมดอายุ -> failed', r);
ok(manifest().shots[6].status === 'failed' && manifest().shots[6].error.code === 'TIMEOUT', 'S07 เป็น failed พร้อม error TIMEOUT');

// --- patch whitelist
r = call(NUC, 'patch', { project_id: PID, ops: [{ path: 'stage', value: 'done' }] }, 'nuc-bad-patch-1');
ok(!r.ok && r.code === 'FORBIDDEN', 'NUC แก้ stage ไม่ได้ (whitelist)', r);
r = call(NUC, 'patch', { project_id: PID, ops: [{ path: 'cleanup.deleted_bytes', value: 0 }] }, 'nuc-ok-patch-1');
ok(r.ok, 'NUC แก้ส่วนของตัวเองได้', r);

// --- outbox events
fs.mkdirSync(path.join(ROOT, '_System', 'events'), { recursive: true });
fs.writeFileSync(path.join(ROOT, '_System', 'events', '20261215T061000Z_nuc_grid.json'), JSON.stringify({
  actor: 'nuc_worker', action: 'patch', key: 'nuc:outbox:test:1',
  args: { project_id: PID, ops: [{ path: 'final.status', value: 'not_started' }] } }));
fs.writeFileSync(path.join(ROOT, '_System', 'events', '20261215T061001Z_evil.json'), JSON.stringify({
  actor: 'n8n', action: 'set_stage', args: { project_id: PID, stage: 'done' } }));
r = call(N8N, 'ingest_events', {});
ok(r.ok && r.data.ingested === 2 && r.data.results[0].ok && !r.data.results[1].ok, 'นำเข้า outbox: ยอมรับเหตุการณ์ของ worker ปฏิเสธเหตุการณ์ปลอม', r);
ok(fs.existsSync(path.join(ROOT, '_System', 'events', 'done', '20261215T061000Z_nuc_grid.json')), 'ไฟล์เหตุการณ์ถูกย้ายไป done/');

// --- approve storyboard + init shots บนโปรเจกต์ละคร
const P2 = '20261216_LastTrainHome';
r = call(N8N, 'approve_storyboard', { project_id: P2, storyboard_rev: 1 }, 'line:approve:p2');
ok(r.ok && /^[0-9a-f]{64}$/.test(r.data.sha256), 'approve_storyboard ตั้ง approved และเก็บ sha256', r);
const sbText = fs.readFileSync(path.join(ROOT, 'Projects', P2, '02_Storyboard', 'storyboard.json'), 'utf8');
ok(crypto.createHash('sha256').update(sbText, 'utf8').digest('hex') === r.data.sha256, 'sha256 ตรงกับไฟล์ที่เขียนจริง');
r = call(N8N, 'init_shots', { project_id: P2 }, 'n8n:init:p2');
ok(!r.ok && r.code === 'BAD_STATE', 'ละคร: init_shots ก่อนหั่นเสียงพากย์ถูกปฏิเสธ (ช็อต DIALOGUE ต้องมี <Audio 1>)', r);
r = call(N8N, 'init_shots', { project_id: PID, force: true }, 'n8n:init:mv');
ok(r.ok && r.data.shots === 20 && r.data.missing_refs.length === 5, 'MV: init_shots แบบ force สร้าง 20 ช็อต (ตัวอย่างไม่มีไฟล์ภาพจริง จึงรายงานภาพขาด 5)', r);
ok(manifest().shots.every(s => s.status === 'pending_draft' && s.timing.audio_sha256), 'ทุกช็อตมีเลขเฟรมและ sha256 ของท่อนเสียง');

// --- ตรวจผลด้วย validator
let out;
try {
  out = execFileSync('python3', [path.join(AF, 'tools', 'validate_autoflow.py'), ROOT], { encoding: 'utf8' });
} catch (e) { out = e.stdout + e.stderr; }
ok(/ERROR 0/.test(out), 'ไฟล์หลัง Broker เขียนผ่าน validator (ERROR 0)', out.split('\n').slice(0, 15));
console.log(`ALL OK (${N})`);
fs.rmSync(TMP, { recursive: true, force: true });
