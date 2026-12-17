/*
 * ทดสอบ State Broker (state_broker.gs) บน Node.js โดยจำลองบริการของ Apps Script (DriveApp, LockService ฯลฯ)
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
  getSize() { return fs.statSync(this.p).size; }
  setName(n) { const q = path.join(path.dirname(this.p), n); fs.renameSync(this.p, q); this.p = q; return this; }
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
  getFiles() { return iter(fs.readdirSync(this.p).map(n => path.join(this.p, n)).filter(q => fs.statSync(q).isFile() && !q.endsWith('.trashed')).map(q => new MFile(q))); }
  getFolders() { return iter(fs.readdirSync(this.p).map(n => path.join(this.p, n)).filter(q => fs.statSync(q).isDirectory()).map(q => new MFolder(q))); }
  getParents() { return iter([new MFolder(path.dirname(this.p))]); }
  createFile(n, content) {
    if (n && n.isBlob) { fs.writeFileSync(path.join(this.p, n.name), n.bytes); return new MFile(path.join(this.p, n.name)); }
    fs.writeFileSync(path.join(this.p, n), content); return new MFile(path.join(this.p, n));
  }
}
const PROPS = {
  ROOT_FOLDER_ID: ROOT,
  TOKEN_N8N: 'n'.repeat(32), TOKEN_NUC: 'u'.repeat(32), TOKEN_COLAB_VIDEO: 'v'.repeat(32), TOKEN_COLAB_IMAGE: 'i'.repeat(32), TOKEN_COLAB_MUSIC: 'm'.repeat(32),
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
  DriveApp: { getFolderById: id => new MFolder(id), getFileById: id => new MFile(id.replace(/^f:/, '')) },
  LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => PROPS[k] || null, setProperty: (k, v) => { PROPS[k] = v; }, deleteProperty: k => { delete PROPS[k]; } }) },
  Utilities: {
    formatDate: fmt,
    newBlob: (data, mime, name) => {
      const bytes = Buffer.isBuffer(data) ? data : Buffer.from(Array.isArray(data) ? data.map(b => b & 255) : String(data), Array.isArray(data) ? undefined : 'utf8');
      return { isBlob: true, bytes, name, getBytes: () => bytes };
    },
    computeHmacSha256Signature: (msg, key) => Array.from(crypto.createHmac('sha256', key).update(msg, 'utf8').digest()).map(b => (b > 127 ? b - 256 : b)),
    base64Decode: b64 => Array.from(Buffer.from(b64, 'base64')).map(b => (b > 127 ? b - 256 : b)),
    getUuid: () => crypto.randomUUID(),
    DigestAlgorithm: { SHA_256: 'sha256' },
    Charset: { UTF_8: 'utf8' },
    computeDigest: (alg, text) => Array.from(crypto.createHash('sha256').update(text, 'utf8').digest()).map(b => (b > 127 ? b - 256 : b))
  },
  ContentService: { createTextOutput: t => ({ setMimeType: () => t }), MimeType: { JSON: 'json' } },
  Logger: { log: () => {} }
};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(HERE, 'state_broker.gs'), 'utf8'), sandbox, { filename: 'state_broker.gs' });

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
const manifest2 = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'Projects', '20261216_LastTrainHome', 'manifest.json'), 'utf8'));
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

// --- takes[]: เก็บทุกเทค ไม่เขียนทับ เลือกกลับได้
let s12 = manifest().shots[11];
ok(s12.takes.length === 1 && s12.takes[0].take_id === 'S12_a2' && s12.selected_take_id === 'S12_a2' && s12.takes[0].qc_status === 'pending', 'ตัวร่างเสร็จ -> เพิ่มเทค S12_a2 และเลือกไว้', s12.takes);
r = call(N8N, 'transition', { project_id: PID, shot_id: 'S12', from: 'review', to: 'pending_draft', reason: 'retry test' }, 'take-retry-s12-1');
s12 = manifest().shots[11];
ok(r.ok && s12.draft.path === null && s12.takes[0].qc_status === 'rejected' && s12.draft.seed_history.indexOf(1234567890) >= 0, 'retry: ล้าง draft แต่เทคเดิมยังอยู่ (rejected)', s12);
ok(s12.draft.max_attempts === 5, 'retry จาก Gate 3 ขยายเพดาน (attempt 2 + 3) ไม่ค้าง MAX_ATTEMPTS', s12.draft);
r = call(VID, 'transition', { project_id: PID, shot_id: 'S12', from: 'pending_draft', to: 'rendering_draft', worker_id: W, job_id: 'J20261215-0099' }, 'take-claim-s12-3');
ok(r.ok && r.data.attempt === 3, 'claim รอบใหม่ได้ attempt 3', r);
r = call(VID, 'transition', { project_id: PID, shot_id: 'S12', from: 'rendering_draft', to: 'review', worker_id: W,
  patch: { draft: { seed: 222, content_hash: hash12, path: '04_Chunks/drafts_480p/S12_a2_864x480.mp4',
    probe: { width: 864, height: 480, fps: 24, frames: 141, duration_s: 5.875, has_audio: true, bytes: 4800000 },
    finished_at: sandbox.now_(), render_s: 50, load_s: 1, vram_freed: true } } }, 'take-done-s12-3-bad');
ok(!r.ok && r.code === 'VALIDATION', 'ส่งไฟล์ชื่อ attempt เก่า (จะทับเทคเก่า) ถูกปฏิเสธ', r);
const hash12b = crypto.createHash('sha256').update('S12a3').digest('hex');
r = call(VID, 'transition', { project_id: PID, shot_id: 'S12', from: 'rendering_draft', to: 'review', worker_id: W,
  patch: { draft: { seed: 222, content_hash: hash12b, path: '04_Chunks/drafts_480p/S12_a3_864x480.mp4',
    probe: { width: 864, height: 480, fps: 24, frames: 141, duration_s: 5.875, has_audio: true, bytes: 4700000 },
    finished_at: sandbox.now_(), render_s: 50, load_s: 1, vram_freed: true } } }, 'take-done-s12-3');
s12 = manifest().shots[11];
ok(r.ok && s12.takes.map(x => x.take_id).join() === 'S12_a2,S12_a3' && s12.selected_take_id === 'S12_a3', 'เทคใหม่ S12_a3 ต่อท้าย เทคเก่ายังอยู่', s12.takes);
r = call(VID, 'select_take', { project_id: PID, shot_id: 'S12', take_id: 'S12_a2' }, 'take-sel-vid');
ok(!r.ok && r.code === 'FORBIDDEN', 'Colab เลือกเทคเองไม่ได้', r);
r = call(N8N, 'select_take', { project_id: PID, shot_id: 'S12', take_id: 2 }, 'take-sel-s12-a2');
s12 = manifest().shots[11];
ok(r.ok && s12.selected_take_id === 'S12_a2' && s12.draft.path.endsWith('S12_a2_864x480.mp4') && s12.draft.seed === 1234567890 &&
   s12.draft.seed_history.indexOf(1234567890) < 0 && s12.draft.seed_history.indexOf(222) >= 0 && s12.takes[0].qc_status === 'pending', 'select_take กลับไปใช้ S12_a2 (path/seed กลับมา seed ปัจจุบันไม่ซ้ำ history)', s12.draft);
r = call(NUC, 'take_qc', { project_id: PID, shot_id: 'S12', take_id: 'S12_a2', qc_status: 'pass', notes: ['rms_spike: ok'] }, 'take-qc-s12');
ok(r.ok && manifest().shots[11].takes[0].qc_status === 'pass' && manifest().shots[11].takes[0].qc_notes[0] === 'rms_spike: ok', 'NUC ส่งผล take_qc', r);
r = call(N8N, 'select_take', { project_id: PID, shot_id: 'S12', take_id: 'S12_a9' }, 'take-sel-s12-a9');
ok(!r.ok && r.code === 'NOT_FOUND', 'เลือกเทคที่ไม่มีไม่ได้', r);

r = call(VID, 'transition', { project_id: PID, shot_id: 'S01', from: 'review', to: 'pending_upscale' }, 'colab-cannot-1');
ok(!r.ok && r.code === 'FORBIDDEN', 'Colab สั่ง review -> pending_upscale เองไม่ได้ (ต้องมาจาก Gate 3)', r);

r = call(VID, 'transition', { project_id: PID, shot_id: 'S01', from: 'review', to: 'upscaling', worker_id: W, job_id: 'J1' }, 'skip-1234567');
ok(!r.ok && r.code === 'BAD_TRANSITION', 'ข้ามสถานะไม่ได้', r);

// --- LINE gate commands
let m = manifest();
const card = m.gates.gate3_drafts.card_rev;
r = call(N8N, 'gate_command', { project_id: PID, gate: 'gate3_drafts', command: 'retry', args: { shot_ids: ['S07'], text: 'มือเพี้ยน', prompt_overrides: { S07: 'Cinematic neon-noir Bangkok night. <Picture 1> holds the umbrella with both hands relaxed, five fingers clearly visible.' } },
  raw: 'retry 7 มือเพี้ยน', webhook_event_id: '01JFQZZTESTEVENT000000001', card_rev: null, user_id: 'U' + 'a'.repeat(32) });
ok(r.ok && r.data.result === 'accepted' && r.data.effect.retry[0] === 'S07', 'retry 7 จาก LINE ถูกรับ', r);
ok(manifest().shots[6].status === 'pending_draft' && manifest().shots[6].draft.seed === null, 'S07 กลับเป็น pending_draft และล้าง seed');
ok(queue().jobs.some(j => j.idempotency_key === 'line:01JFQZZTESTEVENT000000001:job' && j.params.new_seed), 'สร้างงาน render_drafts (new_seed) ให้ในคิว');
ok(manifest().shots[6].prompt_override.includes('five fingers') && queue().jobs.some(j => j.params.prompt_overrides && j.params.prompt_overrides.S07), 'retry พร้อม prompt_override รายช็อต (manifest + params ของงาน)');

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
// v1.3.1 Batch Upscale: shot_ids ต่ออายุหลายช็อตในคำขอเดียว ช็อตที่ไม่ได้ถือ lease ตอบกลับใน lost_shot_ids
m = manifest();
m.shots[7].lease = { owner: W, job_id: jid, leased_at: m.shots[6].lease.leased_at, heartbeat_at: m.shots[6].lease.heartbeat_at, until: '2026-01-01T00:00:00+07:00' };
fs.writeFileSync(path.join(ROOT, 'Projects', PID, 'manifest.json'), JSON.stringify(m, null, 2));
r = call(VID, 'heartbeat', { worker_id: W, status: 'busy', job_id: jid, project_id: PID, shot_id: 'S07', shot_ids: ['S07', 'S08', 'S09'] });
ok(r.ok && r.data.shot_lease_lost === false && JSON.stringify(r.data.lost_shot_ids) === '["S09"]',
  'heartbeat shot_ids: ต่ออายุทุกช็อตที่ถือ lease, S09 ไม่ได้ถือ → lost_shot_ids', r);
ok(manifest().shots[7].lease.until > '2026-01-01T00:00:00+07:00' && manifest().shots[7].lease.until === manifest().shots[6].lease.until,
  'lease ของ S08 (รอรอบอัพสเกลถัดไป) ถูกต่ออายุพร้อม S07');
m = manifest(); m.shots[7].lease = null;
fs.writeFileSync(path.join(ROOT, 'Projects', PID, 'manifest.json'), JSON.stringify(m, null, 2));
r = call(VID, 'heartbeat', { worker_id: W, status: 'busy', job_id: jid, project_id: PID, shot_id: 'S07' });
ok(r.ok && r.data.shot_lease_lost === false && r.data.lost_shot_ids === undefined, 'heartbeat แบบเดิม (ไม่มี shot_ids) ตอบเหมือน v1.3.0');

// ทำให้ lease ของ S07 และงานหมดอายุ แล้วให้ reconciler เก็บกวาด
m = manifest();
m.shots[6].lease.until = '2026-01-01T00:00:00+07:00';
m.shots[6].draft.attempt = m.shots[6].draft.max_attempts;   // retry จาก Gate 3 ขยายเพดานแล้ว: จำลองว่าใช้ครบเพดานใหม่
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

// --- Drive helpers สำหรับ n8n (v1.1)
const P2 = '20261216_LastTrainHome';
const INBOX = path.join(ROOT, '00_Inbox');
const T1 = '20261215-100112_rmb_music_button_k3p9';
fs.writeFileSync(path.join(INBOX, T1 + '_master.wav'), Buffer.alloc(1000, 1));
fs.writeFileSync(path.join(INBOX, T1 + '_lyrics.txt'), 'ฝนโปรยลงมา');
fs.writeFileSync(path.join(INBOX, T1 + '_char_mali.png'), Buffer.alloc(50, 2));
fs.writeFileSync(path.join(INBOX, 'half.ticket.json.part'), '{');
r = call(N8N, 'list_inbox', {});
ok(r.ok && r.data.tickets.length === 2 && r.data.tickets[0].ticket.ticket_id === T1 && r.data.files.length === 3, 'list_inbox เห็นใบงานใหม่ 2 ใบ + ไฟล์แนบ 3 ไฟล์ (ข้าม .part)', r);
r = call(VID, 'list_inbox', {});
ok(!r.ok && r.code === 'FORBIDDEN', 'Colab ใช้ list_inbox ไม่ได้');
r = call(N8N, 'ingest_ticket', { ticket_name: T1 + '.ticket.json', project_id: PID, status: 'processed' });
const moved = r.ok ? r.data.moved : [];
ok(r.ok && moved.length === 3 && moved[0].path === '01_Input/master.wav' && moved[2].path === '03_References/Character/char_mali.png', 'ingest_ticket ย้ายไฟล์แนบตาม role และตัดชื่อใบงานออก', r);
ok(fs.existsSync(path.join(ROOT, 'Projects', PID, '01_Input', 'master.wav')) && fs.existsSync(path.join(ROOT, 'Projects', PID, '03_References', 'Character', 'char_mali.png')), 'ไฟล์อยู่ในโฟลเดอร์โปรเจกต์จริง');
ok(JSON.parse(fs.readFileSync(path.join(INBOX, 'processed', T1 + '.ticket.json'), 'utf8')).status === 'processed', 'ใบงานถูกตั้ง processed และย้ายไป 00_Inbox/processed/');
r = call(N8N, 'ingest_ticket', { ticket_name: T1 + '.ticket.json', project_id: PID, status: 'processed' });
ok(r.ok && r.data.duplicate, 'ingest_ticket ซ้ำ = duplicate');
fs.unlinkSync(path.join(ROOT, 'Projects', PID, '01_Input', 'ticket.json'));
r = call(N8N, 'list_inbox', {});
ok(r.ok && r.data.tickets.length === 1, 'เหลือใบงานใหม่ 1 ใบ');

const T3 = '20261215-130501_line_mv_ab12';
const tk = { schema: 'rmb-autoflow/inbox_ticket@1', ticket_id: T3, action: 'new_project', channel: 'line_mv', created_at: sandbox.now_(), created_by: 'n8n',
  project_id: null, request: { mode: 'mv', title: 'เพลงจาก LINE', project_name: null, brief_th: null, aspect: '16:9', upscale_recipe: 'flashvsr',
  target_duration_s: null, storyboard_by: 'gemini', storyboard_rev: null, music: null },
  files: [{ role: 'master_audio', name: T3 + '_song.m4a', mime: 'audio/mp4', bytes: 3 }], line: null, status: 'new' };
r = call(N8N, 'put_ticket', { ticket: tk, files: [{ name: T3 + '_song.m4a', base64: Buffer.from('abc').toString('base64'), mime: 'audio/mp4' }] });
ok(r.ok && !r.data.duplicate && fs.readFileSync(path.join(INBOX, T3 + '_song.m4a'), 'utf8') === 'abc', 'put_ticket วางใบงาน + ไฟล์แนบใน 00_Inbox', r);
r = call(N8N, 'put_ticket', { ticket: tk, files: [] });
ok(r.ok && r.data.duplicate, 'put_ticket ซ้ำ = duplicate');
r = call(N8N, 'put_ticket', { ticket: Object.assign({}, tk, { ticket_id: '20261215-130502_line_mv_ab13' }), files: [{ name: 'evil.m4a', base64: 'YQ==' }] });
ok(!r.ok && r.code === 'BAD_REQUEST', 'ชื่อไฟล์แนบต้องขึ้นต้นด้วย ticket_id');
r = call(N8N, 'ingest_ticket', { ticket_name: T3 + '.ticket.json', project_id: null, status: 'rejected', reason: 'ทดสอบ' });
ok(r.ok && r.data.status === 'rejected' && !fs.existsSync(path.join(INBOX, T3 + '_song.m4a')), 'ปฏิเสธใบงาน: ย้ายใบงานและไฟล์แนบไป processed/', r);

// RMB Music: ปุ่ม [🎬 ส่งเพลงเข้า AutoFlow] วางไฟล์ทาง drive.mount แล้วส่งแค่ใบงาน
const MUS = PROPS.TOKEN_COLAB_MUSIC;
const T4 = '20261215-140001_rmb_music_button_x9k2';
fs.writeFileSync(path.join(INBOX, T4 + '_master.wav'), 'RIFFxxxx');
const tkm = Object.assign({}, tk, { ticket_id: T4, channel: 'rmb_music_button', created_by: 'colab_music',
  files: [{ role: 'master_audio', name: T4 + '_master.wav', mime: 'audio/wav', bytes: 8 }, { role: 'song_meta', name: T4 + '_song.json', mime: 'application/json', bytes: 2 }] });
fs.writeFileSync(path.join(INBOX, T4 + '_song.json'), '{}');
r = call(MUS, 'put_ticket', { ticket: tkm }, 'ticket:' + T4);
ok(r.ok && !r.data.duplicate && fs.existsSync(path.join(INBOX, T4 + '.ticket.json')), 'colab_music (TOKEN_COLAB_MUSIC) สร้างใบงานจาก RMB Music ได้', r);
r = call(MUS, 'put_ticket', { ticket: Object.assign({}, tkm, { ticket_id: '20261215-140002_line_mv_x9k3', channel: 'line_mv' }) }, 'k-music-002');
ok(!r.ok && r.code === 'FORBIDDEN', 'colab_music สร้างได้เฉพาะใบงานช่องทาง rmb_music_button', r);
r = call(MUS, 'put_ticket', { ticket: Object.assign({}, tkm, { ticket_id: '20261215-140003_rmb_music_button_x9k4' }), files: [{ name: '20261215-140003_rmb_music_button_x9k4_a.wav', base64: 'YQ==' }] }, 'k-music-003');
ok(!r.ok && r.code === 'BAD_REQUEST', 'colab_music ไม่แนบไฟล์ base64 (ไฟล์ไปทาง Drive)', r);
r = call(MUS, 'get_queue', {});
ok(!r.ok && r.code === 'FORBIDDEN', 'colab_music อ่านคิว/แก้ manifest ไม่ได้', r);
r = call(N8N, 'ingest_ticket', { ticket_name: T4 + '.ticket.json', project_id: null, status: 'rejected', reason: 'ทดสอบ' });
ok(r.ok && !fs.existsSync(path.join(INBOX, T4 + '_song.json')), 'ใบงาน RMB Music ปิดได้ (ไฟล์ song_meta ถูกย้ายไปด้วย)', r);

r = call(N8N, 'list_projects', { active_only: true });
ok(r.ok && r.data.projects.length === 2 && r.data.projects.every(p => p.gates.gate1_storyboard && p.folder_id), 'list_projects สรุปทุกโปรเจกต์ (stage, gates, folder)', r);
r = call(N8N, 'read_file', { project_id: P2, path: '02_Storyboard/storyboard.json' });
const sb2 = JSON.parse(r.data.text);
ok(r.ok && sb2.rev === 1 && /^[0-9a-f]{64}$/.test(r.data.sha256), 'read_file อ่าน storyboard ได้', r);
r = call(N8N, 'read_file', { project_id: P2, path: 'manifest.json' });
ok(!r.ok && r.code === 'FORBIDDEN', 'read_file อ่านนอกรายการที่อนุญาตไม่ได้');
r = call(N8N, 'read_file', { project_id: P2, path: '01_Input/lyrics.txt', optional: true });
ok(r.ok && r.data.exists === false, 'read_file optional ไม่มีไฟล์ = exists false');
const sbNew = JSON.parse(JSON.stringify(sb2)); sbNew.rev = 2; sbNew.updated_at = sandbox.now_(); sbNew.title_th = sb2.title_th + ' (แก้)';
sbNew.continuity_report.storyboard_rev = 2; sbNew.change_log.push({ rev: 2, at: sandbox.now_(), by: 'gemini', request_th: 'เปลี่ยนชื่อเรื่อง', summary_th: 'แก้ชื่อเรื่อง', changed_shot_ids: [] });
r = call(N8N, 'write_file', { project_id: P2, path: '02_Storyboard/storyboard.json', text: JSON.stringify(sbNew, null, 2), expected_rev: 3 }, 'sb-w-1');
ok(!r.ok && r.code === 'CONFLICT', 'write_file storyboard ด้วย expected_rev ผิด = CONFLICT', r);
r = call(N8N, 'write_file', { project_id: P2, path: '02_Storyboard/storyboard.json', text: JSON.stringify(sbNew, null, 2), expected_rev: 1 }, 'sb-w-2');
ok(r.ok && r.data.sha256, 'write_file storyboard rev 2 สำเร็จ', r);
r = call(N8N, 'write_file', { project_id: P2, path: '02_Storyboard/storyboard.json', text: JSON.stringify(sbNew, null, 2), expected_rev: 1 }, 'sb-w-2');
ok(r.ok && r.data.duplicate, 'เขียนเนื้อหาเดิมซ้ำ = duplicate (retry ปลอดภัย)', r);
const pcm = Buffer.alloc(4800, 7);
r = call(N8N, 'write_file', { project_id: P2, path: '01_Input/voice/S03.wav', base64: pcm.toString('base64'), mime: 'audio/wav' });
ok(r.ok && fs.readFileSync(path.join(ROOT, 'Projects', P2, '01_Input', 'voice', 'S03.wav')).equals(pcm), 'write_file ไฟล์เสียงพากย์แบบ base64', r);
r = call(N8N, 'write_file', { project_id: P2, path: 'manifest.json', text: '{}' });
ok(!r.ok && r.code === 'FORBIDDEN', 'write_file เขียน manifest ตรงไม่ได้');
r = call(N8N, 'file_info', { project_id: PID, path: '01_Input/master.wav' });
ok(r.ok && r.data.exists && r.data.view_url && r.data.folder_url.indexOf('drive.google.com/drive/folders/') > 0, 'file_info คืนลิงก์ไฟล์และโฟลเดอร์', r);
fs.mkdirSync(path.join(TMP, 'ComfyUI'));
fs.writeFileSync(path.join(TMP, 'ComfyUI', 'colab_cu_ledger.json'), JSON.stringify({ version: 1, balance: 120.5, updated_at: Date.now() / 1000, rates: { L4: 1.8 },
  sessions: { b1: { project: 'ComfyUI', gpu_key: 'L4', last_tick: Date.now() / 1000 - 30 }, b0: { project: 'ComfyUI', gpu_key: 'L4', last_tick: 1 } } }));
r = call(N8N, 'cu_status', {});
ok(r.ok && r.data.found && r.data.balance === 120.5 && r.data.active_sessions.length === 1 && r.data.hours_left_l4 === 66.9, 'cu_status อ่าน CU ledger จากโฟลเดอร์ ComfyUI ข้าง RMB_AutoFlow', r);
r = call(N8N, 'try_lock', { name: 'gemini:' + PID + ':analysis', ttl_s: 60, owner: 'exec-1' });
ok(r.ok && r.data.acquired, 'try_lock ได้ล็อก');
r = call(N8N, 'try_lock', { name: 'gemini:' + PID + ':analysis', ttl_s: 60, owner: 'exec-2' });
ok(r.ok && !r.data.acquired && r.data.owner === 'exec-1', 'execution อื่นได้ล็อกเดียวกันไม่ได้');
call(N8N, 'unlock', { name: 'gemini:' + PID + ':analysis', owner: 'exec-1' });
r = call(N8N, 'try_lock', { name: 'gemini:' + PID + ':analysis', ttl_s: 60, owner: 'exec-2' });
ok(r.ok && r.data.acquired, 'หลัง unlock ได้ล็อก');

// --- approve storyboard + init shots บนโปรเจกต์ละคร
r = call(N8N, 'approve_storyboard', { project_id: P2, storyboard_rev: 1 }, 'line:approve:p2-old');
ok(!r.ok && r.code === 'STALE_REVISION', 'อนุมัติ rev เก่า (การ์ดเก่า) ไม่ได้', r);
r = call(N8N, 'approve_storyboard', { project_id: P2, storyboard_rev: 2 }, 'line:approve:p2');
ok(r.ok && /^[0-9a-f]{64}$/.test(r.data.sha256), 'approve_storyboard ตั้ง approved และเก็บ sha256', r);
const sbText = fs.readFileSync(path.join(ROOT, 'Projects', P2, '02_Storyboard', 'storyboard.json'), 'utf8');
ok(crypto.createHash('sha256').update(sbText, 'utf8').digest('hex') === r.data.sha256, 'sha256 ตรงกับไฟล์ที่เขียนจริง');
r = call(N8N, 'gate_command', { project_id: P2, gate: 'gate1_storyboard', command: 'ok_sb', args: {}, raw: 'ok_sb', webhook_event_id: 'EVP2OKSB0001', card_rev: manifest2().gates.gate1_storyboard.card_rev });
ok(r.ok && r.data.result === 'accepted', 'ok_sb ผ่าน gate_command', r);
r = call(N8N, 'write_file', { project_id: P2, path: '02_Storyboard/storyboard.json', text: JSON.stringify(Object.assign({}, sbNew, { rev: 3 })), expected_rev: 2 });
ok(!r.ok && r.code === 'BAD_STATE', 'หลัง Gate 1 อนุมัติแล้วแก้ storyboard ไม่ได้', r);
r = call(N8N, 'init_shots', { project_id: P2 }, 'n8n:init:p2');
ok(!r.ok && r.code === 'BAD_STATE', 'ละคร: init_shots ก่อนหั่นเสียงพากย์ถูกปฏิเสธ (ช็อต DIALOGUE ต้องมี <Audio 1>)', r);
r = call(N8N, 'init_shots', { project_id: PID, force: true }, 'n8n:init:mv');
ok(r.ok && r.data.shots === 20 && r.data.missing_refs.length === 4 && r.data.missing_refs.indexOf('char_mali') < 0, 'MV: init_shots แบบ force สร้าง 20 ช็อต (char_mali มีไฟล์จาก Inbox แล้ว ภาพขาด 4)', r);
ok(manifest().shots.every(s => s.status === 'pending_draft' && s.timing.audio_sha256), 'ทุกช็อตมีเลขเฟรมและ sha256 ของท่อนเสียง');
ok(manifest().settings.subtitle_enabled === false && manifest().shots.every(s => s.prompt_override === null), 'init_shots ตั้ง subtitle_enabled และล้าง prompt_override');
ok(manifest().shots.every(s => s.shot_type === (s.label === 'B-ROLL' ? 'B_ROLL' : 'VOCAL_SYNC') && s.selected_take_id === null && Array.isArray(s.takes)), 'init_shots ตั้ง shot_type จาก label และ takes[]');
ok(manifest().shots[11].takes.length === 2 && manifest().shots[11].draft.attempt === 3 && manifest().shots[11].draft.max_attempts === 6, 'init_shots force เก็บเทคเก่าและตัวนับ attempt ไว้ (ไฟล์ไม่ชนกัน)', manifest().shots[11].draft);

// --- v1.4.0 ลำดับคิวข้ามโปรเจกต์: upscale ก่อนเมื่อ priority เท่ากัน + aging
{
  const NOW = Date.parse('2026-12-17T12:00:00+07:00');
  const ago = (min) => fmt(new Date(NOW - min * 60000));
  const J = (id, kind, priority, min, pid) => ({ job_id: id, kind, priority, created_at: ago(min), project_id: pid || 'P' });
  const ids = (rows) => rows.map(x => x.job.job_id).join(',');
  let o = sandbox.queueOrder_([J('A', 'render_drafts', 4, 5, 'P1'), J('B', 'upscale', 4, 1, 'P2')], {}, NOW);
  ok(ids(o) === 'B,A' && o[0].upscale_first === true, 'priority เท่ากัน: upscale (โปรเจกต์อื่น เข้าคิวทีหลัง) ได้ก่อน render_drafts', o);
  o = sandbox.queueOrder_([J('A', 'render_drafts', 2, 1), J('B', 'upscale', 4, 1)], {}, NOW);
  ok(ids(o) === 'A,B', 'priority ต่างกันยังตาม priority (retry = 2 ก่อน upscale = 4)', o);
  o = sandbox.queueOrder_([J('A', 'gen_references', 4, 9), J('B', 'render_drafts', 4, 9), J('C', 'upscale', 4, 1)], {}, NOW);
  ok(ids(o) === 'C,B,A', 'ชนิดงานเมื่อเท่ากัน: upscale → render_drafts → gen_references', o);
  o = sandbox.queueOrder_([J('A', 'render_drafts', 5, 65), J('B', 'upscale', 4, 0)], {}, NOW);
  ok(ids(o) === 'A,B' && o[0].boost === 2 && o[0].effective_priority === 3 && o[0].waited_min === 65,
    'aging: render_drafts priority 5 รอ 65 นาที → ดีขึ้น 2 ขั้น (3) แซง upscale ใหม่ priority 4', o);
  o = sandbox.queueOrder_([J('A', 'render_drafts', 5, 35), J('B', 'upscale', 4, 0)], {}, NOW);
  ok(ids(o) === 'B,A' && o[1].effective_priority === 4, 'aging 1 ขั้นแล้วเท่ากัน → upscale ยังมาก่อน', o);
  o = sandbox.queueOrder_([J('A', 'render_drafts', 5, 600)], {}, NOW);
  ok(o[0].boost === 2 && o[0].effective_priority === 3, 'aging ดีขึ้นได้สูงสุด 2 ขั้น (ค่าเริ่มต้น)', o);
  o = sandbox.queueOrder_([J('A', 'render_drafts', 2, 600)], {}, NOW);
  ok(o[0].effective_priority === 1 && o[0].boost === 1, 'aging ไม่ดันต่ำกว่า priority 1', o);
  o = sandbox.queueOrder_([J('A', 'render_drafts', 5, 600), J('B', 'upscale', 4, 0)], { aging_minutes: 0 }, NOW);
  ok(ids(o) === 'B,A' && o[1].boost === 0, 'settings.aging_minutes = 0 ปิด aging', o);
  o = sandbox.queueOrder_([J('A', 'render_drafts', 5, 50), J('B', 'upscale', 4, 0)], { aging_minutes: 10, aging_max_boost: 3 }, NOW);
  ok(ids(o) === 'A,B' && o[0].boost === 3, 'ปรับ aging_minutes / aging_max_boost ได้จาก active_queue.settings', o);
  o = sandbox.queueOrder_([J('B', 'upscale', 4, 3), J('A', 'upscale', 4, 3)], {}, NOW);
  ok(ids(o) === 'A,B', 'เท่ากันทุกอย่าง: เรียงตาม job_id (ผลคงที่)', o);

  // claim จริงผ่าน Broker: เขียนคิวจำลอง 3 งานจาก 2 โปรเจกต์
  const qp = path.join(ROOT, '_System', 'active_queue.json');
  const saved = fs.readFileSync(qp, 'utf8');
  const q = JSON.parse(saved);
  const W2 = 'colab_video-L4-ccccdddd';
  const base = q.jobs[0] || q.history[0];
  const mk = (id, kind, priority, min, pid) => Object.assign(JSON.parse(JSON.stringify(base)), {
    job_id: id, idempotency_key: 'order:' + id, project_id: pid, kind, priority, status: 'queued', lease: null, attempts: 0,
    result: null, error: null, created_at: fmt(new Date(Date.now() - min * 60000)) });
  q.jobs = [mk('J20261217-0901', 'render_drafts', 5, 20, PID), mk('J20261217-0902', 'upscale', 5, 2, '20261216_LastTrainHome'),
    mk('J20261217-0903', 'render_drafts', 5, 1, '20261216_LastTrainHome')];
  q.workers = q.workers.filter(w => w.worker_id !== W2);
  fs.writeFileSync(qp, JSON.stringify(q, null, 2));
  r = call(VID, 'register_worker', { worker: { worker_id: W2, kind: 'colab_video', gpu: 'NVIDIA L4', boot_id: 'ccccdddd-0000-0000-0000-000000000000', cu_rate_per_hr: 1.8, accepts: ['render_drafts', 'upscale'], status: 'idle' } });
  ok(r.ok, 'ลงทะเบียน worker ตัวที่ 2 สำหรับทดสอบลำดับคิว', r);
  r = call(N8N, 'queue_order', {});
  ok(r.ok && r.data.map(x => x.job_id).join(',') === 'J20261217-0902,J20261217-0901,J20261217-0903' && r.data[0].rank === 1,
    'queue_order แสดงลำดับที่ claim จะเลือก (upscale ก่อน แล้วตาม created_at)', r);
  r = call(VID, 'claim', { worker_id: W2 });
  ok(r.ok && r.data.job.job_id === 'J20261217-0902' && r.data.order.upscale_first === true && r.data.order.effective_priority === 5,
    'claim: upscale ของอีกโปรเจกต์ได้ก่อน render_drafts priority เท่ากันที่เข้าคิวก่อน (ตอบ order ให้ worker)', r);
  r = call(VID, 'job_done', { worker_id: W2, job_id: 'J20261217-0902' });
  ok(r.ok, 'จบงาน upscale', r);
  r = call(VID, 'claim', { worker_id: W2 });
  ok(r.ok && r.data.job.job_id === 'J20261217-0901', 'claim ถัดไป: render_drafts ที่รอนานกว่าได้ก่อน', r);
  fs.writeFileSync(qp, saved);
}

// --- BROKER_SECRET (ชั้นที่สอง)
sandbox.PropertiesService.getScriptProperties().setProperty('BROKER_SECRET', 'broker-secret-test-0123456789');
r = call(N8N, 'get_queue', {});
ok(!r.ok && r.code === 'UNAUTHORIZED', 'ตั้ง BROKER_SECRET แล้ว คำขอที่ไม่มี sig ถูกปฏิเสธ', r);
const ts = Math.floor(Date.now() / 1000);
const sig = (t, a, k) => crypto.createHmac('sha256', 'broker-secret-test-0123456789').update(`${t}.${a}.${k || ''}`).digest('hex');
r = sandbox.handle_({ token: N8N, action: 'get_queue', args: {}, ts, sig: sig(ts, 'get_queue', null) });
ok(r.ok, 'คำขอที่มี ts + sig ถูกต้องผ่าน', r);
r = sandbox.handle_({ token: N8N, action: 'get_queue', args: {}, ts: ts - 900, sig: sig(ts - 900, 'get_queue', null) });
ok(!r.ok && r.code === 'UNAUTHORIZED', 'คำขอเก่าเกิน 300 วินาที (replay) ถูกปฏิเสธ', r);
r = sandbox.handle_({ token: N8N, action: 'patch', args: {}, key: 'k-12345678', ts, sig: sig(ts, 'get_queue', null) });
ok(!r.ok && r.code === 'UNAUTHORIZED', 'sig ของ action อื่นใช้แทนไม่ได้', r);
sandbox.PropertiesService.getScriptProperties().deleteProperty('BROKER_SECRET');

// --- ตรวจผลด้วย validator
let out;
try {
  out = execFileSync('python3', [path.join(AF, 'tools', 'validate_autoflow.py'), ROOT], { encoding: 'utf8' });
} catch (e) { out = e.stdout + e.stderr; }
ok(/ERROR 0/.test(out), 'ไฟล์หลัง Broker เขียนผ่าน validator (ERROR 0)', out.split('\n').slice(0, 15));
console.log(`ALL OK (${N})`);
fs.rmSync(TMP, { recursive: true, force: true });
