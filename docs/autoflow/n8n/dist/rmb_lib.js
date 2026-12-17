// สร้างโดย build.js (อย่าแก้ไฟล์นี้ตรง ๆ) ใช้กับชุดทดสอบใน Node
function createRmb(ctx) {
'use strict';
// ===================================================================== 01_core: ค่าตั้ง, เวลา, hash, HTTP พร้อม retry
// ไฟล์ใน src/ ถูก build.js ต่อกันเป็นตัวฟังก์ชัน createRmb(ctx) แล้วฝังลงทุก Code node ของ workflow
// ctx = { helpers: this.helpers, env: (k) => $env[k], crypto: require('crypto'), staticData, log }

const FPS = 24;
const RENDER_FRAMES = [124, 141, 158, 175];
const TRIM_MIN = 120, TRIM_MAX = 175, TRIM_TARGET = 144, TRIM_LAST_MIN = 24;
const SAMPLE_RATE = 48000;
const crypto = ctx.crypto;
const helpers = ctx.helpers;
const staticData = ctx.staticData || {};
const log = ctx.log || (() => {});

const STAGE_TH = {
  intake: 'รับงาน', audio_analysis: 'Gemini ฟังเพลง', audio_slicing: 'NUC หั่นเสียง', storyboard_writing: 'เขียนบท',
  gate1_storyboard: 'รออนุมัติบท (Gate 1)', voice_tts: 'สร้างเสียงพากย์', references: 'เตรียมภาพอ้างอิง',
  gate2_references: 'รออนุมัติภาพอ้างอิง (Gate 2)', drafting: 'เรนเดอร์ตัวร่าง', gate3_drafts: 'รอตรวจตัวร่าง (Gate 3)',
  upscaling: 'อัพสเกล', assembling: 'ต่อไฟล์ตัวเต็ม', gate4_final: 'รออนุมัติไฟล์ตัวเต็ม (Gate 4)', cleanup: 'ล้างไฟล์พัก',
  done: 'เสร็จแล้ว', paused: 'หยุดชั่วคราว', failed: 'ล้มเหลว', cancelled: 'ยกเลิกแล้ว'
};
const RECIPES = {
  seedvr2: { label: '1080p', tag: 'SeedVR2', th: 'SeedVR2', scale: 2, sec_per_shot: 95 },
  flashvsr: { label: '1080p', tag: 'FlashVSR1.1', th: 'FlashVSR 1.1', scale: 2, sec_per_shot: 50 },
  seedvr2_flashvsr: { label: '2K', tag: 'SeedVR2-FlashVSR1.1', th: 'SeedVR2 → FlashVSR', scale: 3, sec_per_shot: 150 },
  smart: { label: '1080p', tag: 'Smart', th: 'Smart (ร้อง/พูด SeedVR2 · ภาพประกอบ FlashVSR)', scale: 2, sec_per_shot: 75 },
  none: { label: null, tag: null, th: 'ไม่อัพสเกล', scale: 1, sec_per_shot: 0 }
};

class RmbError extends Error {
  constructor(code, message, data) { super(message); this.code = code; this.data = data || null; }
}

function env(k, dflt) {
  let v;
  try { v = ctx.env(k); } catch (e) { v = undefined; }
  return v === undefined || v === null || v === '' ? dflt : String(v);
}

function cfg() {
  return {
    brokerUrl: env('RMB_BROKER_URL'), brokerToken: env('RMB_BROKER_TOKEN'), brokerSecret: env('RMB_BROKER_SECRET', ''),
    nucUrl: (env('RMB_NUC_URL', '') || '').replace(/\/+$/, ''), nucSecret: env('RMB_NUC_SHARED_SECRET'),
    lineToken: env('RMB_LINE_CHANNEL_ACCESS_TOKEN'), lineSecret: env('RMB_LINE_CHANNEL_SECRET'),
    lineOwners: (env('RMB_LINE_OWNER_USER_IDS', '') || '').split(',').map(s => s.trim()).filter(Boolean),
    lineDefaultTo: env('RMB_LINE_DEFAULT_TO'),
    lineApi: (env('RMB_LINE_API_BASE', 'https://api.line.me')).replace(/\/+$/, ''),
    lineDataApi: (env('RMB_LINE_DATA_API_BASE', 'https://api-data.line.me')).replace(/\/+$/, ''),
    geminiKey: env('RMB_GEMINI_API_KEY'),
    geminiApi: (env('RMB_GEMINI_API_BASE', 'https://generativelanguage.googleapis.com')).replace(/\/+$/, ''),
    geminiModel: env('RMB_GEMINI_MODEL', 'gemini-3.8-flash'),
    geminiModelStory: env('RMB_GEMINI_MODEL_STORY', env('RMB_GEMINI_MODEL', 'gemini-3.8-flash')),
    geminiFallback: env('RMB_GEMINI_FALLBACK_MODEL', ''),
    elevenKey: env('RMB_ELEVENLABS_API_KEY'),
    elevenApi: (env('RMB_ELEVENLABS_API_BASE', 'https://api.elevenlabs.io')).replace(/\/+$/, ''),
    elevenDefaultVoice: env('RMB_ELEVENLABS_DEFAULT_VOICE_ID', ''),
    defaultAspect: env('RMB_DEFAULT_ASPECT', '16:9'),
    defaultRecipe: env('RMB_DEFAULT_UPSCALE', 'flashvsr'),
    defaultStoryboardBy: env('RMB_DEFAULT_STORYBOARD_BY', 'claude_desktop'),
    cuLow: Number(env('RMB_CU_LOW_THRESHOLD', '20')),
    gateRemindHours: Number(env('RMB_GATE_REMIND_HOURS', '24')),
    driveRootUrl: env('RMB_DRIVE_ROOT_URL', ''),
    subtitlesDefault: env('RMB_DEFAULT_SUBTITLES', 'false') === 'true',
    autoTrimSilence: env('RMB_AUTO_TRIM_SILENCE', 'false') === 'true'
  };
}

// ----------------------------------------------------------------- เวลา (+07:00) และตัวช่วย
function pad(n, w = 2) { return String(n).padStart(w, '0'); }
function bkk(d) { return new Date((d ? d.getTime() : Date.now()) + 7 * 3600 * 1000); }
function nowIso(d) {
  const t = bkk(d);
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}T${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}:${pad(t.getUTCSeconds())}+07:00`;
}
function ymd(d) { const t = bkk(d); return `${t.getUTCFullYear()}${pad(t.getUTCMonth() + 1)}${pad(t.getUTCDate())}`; }
function hms(d) { const t = bkk(d); return `${pad(t.getUTCHours())}${pad(t.getUTCMinutes())}${pad(t.getUTCSeconds())}`; }
function ageMinutes(iso) { return iso ? (Date.now() - new Date(iso).getTime()) / 60000 : Infinity; }
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function sha256(x) { return crypto.createHash('sha256').update(x).digest('hex'); }
function hmacHex(secret, msg) { return crypto.createHmac('sha256', secret).update(msg).digest('hex'); }
function rand4() { return crypto.randomBytes(3).toString('hex').slice(0, 4); }
/** UUID รูปแบบ v4 ที่ได้จาก key เสมอ (ใช้เป็น X-Line-Retry-Key: retry ด้วย key เดิมได้ UUID เดิม) */
function uuidFromKey(key) {
  const h = sha256('line-retry:' + key);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${'89ab'[parseInt(h[16], 16) % 4]}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
function f2s(frames) { return Math.round(frames / FPS * 1000) / 1000; }
function renderFramesFor(trim) {
  for (const r of RENDER_FRAMES) if (r >= trim) return r;
  throw new RmbError('VALIDATION', `trim_frames ${trim} เกิน ${RENDER_FRAMES[RENDER_FRAMES.length - 1]}`);
}
function clamp(x, lo, hi) { return Math.min(hi, Math.max(lo, x)); }
function cut(s, n) { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
// ----- จุดเริ่มงาน / วิธีวางเวลา / ชนิดช็อต (v1.3 ทุกฟิลด์ไม่บังคับ มีค่าเริ่มต้นจาก mode)
const ENTRY_TYPES = ['song_first', 'script_first', 'asset_first'];
const TIMING_MODES = ['beat_grid', 'speech_driven', 'free_pacing'];
const SHOT_TYPES = ['VOCAL_SYNC', 'NATIVE_DIALOGUE', 'B_ROLL'];
function defaultTimingMode(mode) { return mode === 'mv' ? 'beat_grid' : mode === 'drama' ? 'speech_driven' : 'free_pacing'; }
function timingMode(m) {
  const t = m && m.settings && m.settings.timing_mode;
  return TIMING_MODES.includes(t) ? t : defaultTimingMode(m && m.mode);
}
function entryType(m) {
  const e = m && m.settings && m.settings.entry_type;
  return ENTRY_TYPES.includes(e) ? e : (m && m.mode === 'mv' ? 'song_first' : 'script_first');
}
/** shot_type ของช็อต (ไม่มีฟิลด์ = อนุมานจาก label) */
function shotType(s) {
  if (s && SHOT_TYPES.includes(s.shot_type)) return s.shot_type;
  return s && s.label === 'B-ROLL' ? 'B_ROLL' : 'VOCAL_SYNC';
}
/** ค่าเริ่มต้นจากใบงาน: entry_type / timing_mode ที่ส่งมา หรือเดาจาก mode และไฟล์แนบ */
function flowFromTicket(ticket) {
  const r = (ticket && ticket.request) || {};
  const mode = r.mode || 'short';
  const roles = ((ticket && ticket.files) || []).map(f => f.role);
  const hasSong = roles.includes('master_audio');
  const hasAsset = roles.some(x => /^ref_|source_image|voice_audio/.test(x));
  const entry = ENTRY_TYPES.includes(r.entry_type) ? r.entry_type : (mode === 'mv' || hasSong ? 'song_first' : hasAsset ? 'asset_first' : 'script_first');
  const timing = TIMING_MODES.includes(r.timing_mode) ? r.timing_mode : defaultTimingMode(mode);
  return { entry_type: entry, timing_mode: timing };
}
function shotNo(sid) { return parseInt(String(sid).slice(1), 10); }
function sid(n) { return 'S' + pad(n); }
function projectName(pid) { return String(pid).split('_').slice(1).join('_'); }
function once(key, minutes) {
  // กันแจ้งเตือนซ้ำ: คืน true ถ้ายังไม่เคยทำ key นี้ภายใน minutes นาที (เก็บใน static data ของ workflow)
  staticData.once = staticData.once || {};
  const t = staticData.once[key];
  if (t && Date.now() - t < minutes * 60000) return false;
  staticData.once[key] = Date.now();
  const keys = Object.keys(staticData.once);
  if (keys.length > 400) keys.sort((a, b) => staticData.once[a] - staticData.once[b]).slice(0, keys.length - 400).forEach(k => delete staticData.once[k]);
  return true;
}

// ----------------------------------------------------------------- HTTP พร้อม retry (429 / 5xx / เครือข่าย)
async function http(opts, tries = 3, label = 'http') {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await helpers.httpRequest(Object.assign({ returnFullResponse: true, ignoreHttpStatusErrors: true, timeout: 120000 }, opts));
      const st = res.statusCode;
      if (st === 429 || st >= 500) {
        last = new RmbError('HTTP_' + st, `${label}: HTTP ${st} ${cut(bodyText(res.body), 300)}`, { status: st });
      } else {
        return res;
      }
    } catch (e) {
      last = new RmbError('NETWORK', `${label}: ${e.message}`);
    }
    if (i < tries - 1) await sleep(Math.min(20000, 2000 * Math.pow(2, i)));
  }
  throw last;
}
// ค่าที่ได้จาก helpers.httpRequest อาจเป็น Buffer / ArrayBuffer ของอีก realm (Code node รันใน sandbox ของ task runner)
// จึงตรวจด้วย ArrayBuffer.isView / toString แทน instanceof
function isBin(b) { return !!b && typeof b === 'object' && (Buffer.isBuffer(b) || ArrayBuffer.isView(b) || Object.prototype.toString.call(b) === '[object ArrayBuffer]'); }
function bodyBuffer(b) {
  if (Buffer.isBuffer(b)) return b;
  if (b && ArrayBuffer.isView(b)) return Buffer.from(b.buffer, b.byteOffset, b.byteLength);
  if (isBin(b)) return Buffer.from(new Uint8Array(b));
  if (b && b.type === 'Buffer' && Array.isArray(b.data)) return Buffer.from(b.data);
  if (typeof b === 'string') return Buffer.from(b, 'binary');
  return Buffer.from(JSON.stringify(b));
}
function bodyText(b) {
  if (b == null) return '';
  if (typeof b === 'string') return b;
  if (isBin(b)) return bodyBuffer(b).toString('utf8');
  return JSON.stringify(b);
}
function bodyJson(b) {
  if (b && typeof b === 'object' && !isBin(b)) return b;
  const t = bodyText(b);
  try { return JSON.parse(t); } catch (e) { throw new RmbError('BAD_RESPONSE', 'ตอบกลับไม่ใช่ JSON: ' + cut(t, 200)); }
}

// ===================================================================== 02_clients: State Broker, NUC, LINE, ElevenLabs

// ----------------------------------------------------------------- State Broker (Apps Script Web App)
// ทุกคำขอที่เปลี่ยนข้อมูลส่ง key (idempotency) เดิมทุกครั้งที่ retry Broker จึงไม่ทำซ้ำ
async function broker(action, args, key, opts = {}) {
  const c = cfg();
  if (!c.brokerUrl || !c.brokerToken) throw new RmbError('CONFIG', 'ยังไม่ได้ตั้ง RMB_BROKER_URL / RMB_BROKER_TOKEN');
  let last;
  for (let i = 0; i < (opts.tries || 4); i++) {
    const body = { token: c.brokerToken, action, args: args || {}, key: key || null };
    if (c.brokerSecret) { body.ts = Math.floor(Date.now() / 1000); body.sig = hmacHex(c.brokerSecret, `${body.ts}.${action}.${key || ''}`); }
    let res;
    try {
      res = await http({ method: 'POST', url: c.brokerUrl, body, json: true, headers: { 'Content-Type': 'application/json' }, timeout: 300000 }, 2, 'Broker ' + action);
    } catch (e) {
      last = e;
      await sleep(3000 * (i + 1));
      continue;
    }
    let out;
    try { out = bodyJson(res.body); } catch (e) { last = new RmbError('BROKER', 'Broker ตอบกลับไม่ใช่ JSON (ตรวจ URL ของ Web App)'); await sleep(3000); continue; }
    if (out.ok) return out;
    if (out.code === 'BUSY' || out.code === 'INTERNAL') { last = new RmbError(out.code, out.error || out.code); await sleep(4000 * (i + 1)); continue; }
    throw new RmbError(out.code || 'BROKER', `Broker ${action}: ${out.error || out.code}`, out.data);
  }
  throw last || new RmbError('BROKER', 'เรียก Broker ไม่สำเร็จ');
}
async function listProjects(activeOnly) { return ((await broker('list_projects', { active_only: !!activeOnly })).data || {}).projects || []; }
async function getManifest(pid) { return (await broker('get_manifest', { project_id: pid })).data; }
async function readFile(pid, path, optional) {
  const r = await broker('read_file', { project_id: pid, path, optional: !!optional });
  return r.data.exists === false ? null : r.data;
}
async function readJsonFile(pid, path, optional) {
  const r = await readFile(pid, path, optional);
  return r ? Object.assign(JSON.parse(r.text), { __sha256: r.sha256 }) : null;
}
function stripMeta(o) { const x = Object.assign({}, o); delete x.__sha256; return x; }
async function setStage(m, stage, note) {
  const r = await broker('set_stage', { project_id: m.project_id, stage, note: note || null, expected_rev: m.rev }, `n8n:${m.project_id}:stage:${m.rev}:${stage}`);
  m.rev = r.rev; m.stage = stage;
  return r;
}
async function patch(m, ops, key) {
  const r = await broker('patch', { project_id: m.project_id, ops }, key);
  if (r.rev) m.rev = r.rev;
  return r;
}
async function tryLock(name, ttlS, owner) {
  try { return (await broker('try_lock', { name, ttl_s: ttlS, owner }, null)).data.acquired; } catch (e) { log('lock error ' + e.message); return true; }
}
async function unlock(name, owner) { try { await broker('unlock', { name, owner }); } catch (e) { /* ปล่อยให้หมดอายุเอง */ } }

// ----------------------------------------------------------------- NUC worker
function nucHeaders(signedPart, key) {
  const c = cfg();
  const ts = String(Math.floor(Date.now() / 1000));
  const h = { 'X-RMB-Timestamp': ts, 'X-RMB-Signature': hmacHex(c.nucSecret, ts + '.' + signedPart) };
  if (key) h['X-RMB-Idempotency-Key'] = key;
  return h;
}
/** ส่งงานให้ NUC (คืนงานเดิมถ้า key ซ้ำ) -> { state: queued|running|done|failed, job } */
async function nucJob(kind, args, key) {
  const c = cfg();
  if (!c.nucUrl) throw new RmbError('CONFIG', 'ยังไม่ได้ตั้ง RMB_NUC_URL');
  const body = JSON.stringify({ args });
  const res = await http({ method: 'POST', url: `${c.nucUrl}/jobs/${kind}`, body, json: false,
    headers: Object.assign({ 'Content-Type': 'application/json' }, nucHeaders(body, key)), timeout: 60000 }, 3, 'NUC ' + kind);
  const out = bodyJson(res.body);
  if (!out.ok) throw new RmbError(out.code || 'NUC', `NUC ${kind}: ${out.error || res.statusCode}`);
  return { state: out.job.status, job: out.job, duplicate: out.duplicate };
}
async function nucGetFile(pid, rel) {
  const c = cfg();
  const path = `/files/${pid}/${rel.split('/').map(encodeURIComponent).join('/')}`;
  const res = await http({ method: 'GET', url: c.nucUrl + path, encoding: 'arraybuffer', json: false, headers: nucHeaders(path), timeout: 300000 }, 3, 'NUC files');
  if (res.statusCode !== 200) throw new RmbError('NUC', `ดึงไฟล์ ${rel} จาก NUC ไม่ได้ (${res.statusCode}) ${cut(bodyText(res.body), 200)}`);
  const h = res.headers || {};
  return { buffer: bodyBuffer(res.body), sha256: h['x-rmb-sha256'] || null, duration_s: h['x-rmb-duration-s'] ? Number(h['x-rmb-duration-s']) : null,
           mime: (h['content-type'] || 'application/octet-stream').split(';')[0] };
}
async function nucPost(path, payload) {
  const c = cfg();
  const body = JSON.stringify(payload);
  const res = await http({ method: 'POST', url: c.nucUrl + path, body, json: false,
    headers: Object.assign({ 'Content-Type': 'application/json' }, nucHeaders(body)), timeout: 120000 }, 3, 'NUC ' + path);
  return bodyJson(res.body);
}
async function nucValidate(doc, name) { return nucPost('/validate', { doc, name }); }
async function nucSign(pid, paths) { return (await nucPost('/sign', { project_id: pid, paths })).urls || {}; }
async function nucHealth() {
  const c = cfg();
  try {
    const res = await http({ method: 'GET', url: c.nucUrl + '/health', json: true, timeout: 15000 }, 1, 'NUC health');
    return res.statusCode === 200 ? bodyJson(res.body) : { ok: false, status: res.statusCode };
  } catch (e) { return { ok: false, error: e.message }; }
}
/** ตรวจลายเซ็น callback จาก NUC (HMAC ของ timestamp + "." + body) */
function verifyNuc(headers, raw) {
  const c = cfg();
  const ts = String(headers['x-rmb-timestamp'] || '');
  const sig = String(headers['x-rmb-signature'] || '');
  if (!/^[0-9]+$/.test(ts) || Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
  const exp = hmacHex(c.nucSecret, Buffer.concat([Buffer.from(ts + '.'), raw]));
  return sig.length === exp.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(exp));
}

// ----------------------------------------------------------------- LINE Messaging API
function verifyLine(raw, signature) {
  const c = cfg();
  if (!c.lineSecret || !signature) return false;
  const exp = crypto.createHmac('sha256', c.lineSecret).update(raw).digest('base64');
  const a = Buffer.from(exp), b = Buffer.from(String(signature));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function lineHeaders(extra) {
  return Object.assign({ Authorization: 'Bearer ' + cfg().lineToken, 'Content-Type': 'application/json' }, extra || {});
}
async function lineReply(replyToken, messages) {
  if (!replyToken) return false;
  const res = await http({ method: 'POST', url: cfg().lineApi + '/v2/bot/message/reply', headers: lineHeaders(),
    body: { replyToken, messages: [].concat(messages).slice(0, 5) }, json: true, timeout: 20000 }, 1, 'LINE reply');
  if (res.statusCode !== 200) { log('LINE reply ' + res.statusCode + ' ' + bodyText(res.body)); return false; }
  return true;
}
/** push พร้อม X-Line-Retry-Key จาก key: ส่งซ้ำด้วย key เดิม LINE ไม่ส่งข้อความซ้ำ (ตอบ 409) */
async function linePush(to, messages, key) {
  to = to || cfg().lineDefaultTo;
  if (!to) throw new RmbError('CONFIG', 'ไม่มีผู้รับ LINE (ตั้ง RMB_LINE_DEFAULT_TO)');
  const retryKey = uuidFromKey(key || (Date.now() + ':' + rand4()));
  const res = await http({ method: 'POST', url: cfg().lineApi + '/v2/bot/message/push', headers: lineHeaders({ 'X-Line-Retry-Key': retryKey }),
    body: { to, messages: [].concat(messages).slice(0, 5) }, json: true, timeout: 30000 }, 3, 'LINE push');
  if (res.statusCode === 200 || res.statusCode === 409) return true;
  throw new RmbError('LINE', `LINE push ${res.statusCode}: ${cut(bodyText(res.body), 300)}`);
}
/** ตอบด้วย replyToken ก่อน (ไม่นับโควตา) ถ้าใช้ไม่ได้ค่อย push */
async function lineSend(ev, to, messages, key) {
  if (ev && ev.replyToken && !ev.__replied) {
    ev.__replied = true;
    if (await lineReply(ev.replyToken, messages)) return true;
  }
  return linePush(to, messages, key);
}
async function lineLoading(userId, seconds) {
  if (!userId || !/^U/.test(userId)) return;
  try {
    await http({ method: 'POST', url: cfg().lineApi + '/v2/bot/chat/loading/start', headers: lineHeaders(),
      body: { chatId: userId, loadingSeconds: clamp(Math.ceil((seconds || 20) / 5) * 5, 5, 60) }, json: true, timeout: 10000 }, 1, 'LINE loading');
  } catch (e) { /* ไม่สำคัญ */ }
}
async function lineContent(messageId) {
  const res = await http({ method: 'GET', url: `${cfg().lineDataApi}/v2/bot/message/${messageId}/content`, headers: { Authorization: 'Bearer ' + cfg().lineToken },
    encoding: 'arraybuffer', json: false, timeout: 120000 }, 3, 'LINE content');
  if (res.statusCode !== 200) throw new RmbError('LINE', `โหลดไฟล์จาก LINE ไม่ได้ (${res.statusCode})`);
  return { buffer: bodyBuffer(res.body), mime: ((res.headers || {})['content-type'] || 'application/octet-stream').split(';')[0] };
}
function text(t, quickReply) {
  const m = { type: 'text', text: cut(t, 4900) };
  if (quickReply) m.quickReply = quickReply;
  return m;
}

// ----------------------------------------------------------------- ElevenLabs (เสียงพากย์ละคร)
function wavFromPcm16(pcm, sampleRate, channels) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(channels, 22); h.writeUInt32LE(sampleRate, 24);
  h.writeUInt32LE(sampleRate * channels * 2, 28); h.writeUInt16LE(channels * 2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}
async function elevenTts(textLine, voice, modelId, speed) {
  const c = cfg();
  if (!c.elevenKey) throw new RmbError('CONFIG', 'ยังไม่ได้ตั้ง RMB_ELEVENLABS_API_KEY');
  const voiceId = voice && voice.voice_id && !/^VOICE_ID_/.test(voice.voice_id) ? voice.voice_id : c.elevenDefaultVoice;
  if (!voiceId) throw new RmbError('CONFIG', 'ตัวละครยังไม่มี voice_id จริง (ตั้งใน storyboard หรือ RMB_ELEVENLABS_DEFAULT_VOICE_ID)');
  const res = await http({ method: 'POST', url: `${c.elevenApi}/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=pcm_48000`,
    headers: { 'xi-api-key': c.elevenKey, 'Content-Type': 'application/json', Accept: 'audio/pcm' },
    body: JSON.stringify({ text: textLine, model_id: modelId || 'eleven_multilingual_v2',
      voice_settings: { stability: voice && voice.stability != null ? voice.stability : 0.45, similarity_boost: voice && voice.similarity_boost != null ? voice.similarity_boost : 0.8, speed: speed || 1.0 } }),
    json: false, encoding: 'arraybuffer', timeout: 120000 }, 3, 'ElevenLabs');
  if (res.statusCode !== 200) throw new RmbError('API_ERROR', `ElevenLabs ${res.statusCode}: ${cut(bodyText(res.body), 300)}`);
  const pcm = bodyBuffer(res.body);
  return wavFromPcm16(pcm, SAMPLE_RATE, 1);
}

// ===================================================================== 03_gemini: Gemini API (Paid Tier) ฟังเพลง, Vision QC, เขียนบท

/** เรียก generateContent: retry 429/5xx แล้วสลับโมเดลสำรอง บังคับ JSON และ parse ให้ */
async function geminiJson(model, parts, opts = {}) {
  const c = cfg();
  if (!c.geminiKey) throw new RmbError('CONFIG', 'ยังไม่ได้ตั้ง RMB_GEMINI_API_KEY');
  const models = [model].concat(c.geminiFallback && c.geminiFallback !== model ? [c.geminiFallback] : []);
  let last;
  for (const mdl of models) {
    const body = {
      contents: [{ role: 'user', parts }],
      generationConfig: Object.assign({ temperature: opts.temperature != null ? opts.temperature : 0.4, responseMimeType: 'application/json' },
        opts.schema ? { responseJsonSchema: opts.schema } : {}, opts.maxTokens ? { maxOutputTokens: opts.maxTokens } : {})
    };
    if (opts.system) body.systemInstruction = { parts: [{ text: opts.system }] };
    try {
      const res = await http({ method: 'POST', url: `${c.geminiApi}/v1beta/models/${encodeURIComponent(mdl)}:generateContent`,
        headers: { 'x-goog-api-key': c.geminiKey, 'Content-Type': 'application/json' }, body, json: true, timeout: opts.timeout || 300000 }, 3, 'Gemini ' + mdl);
      if (res.statusCode !== 200) { last = new RmbError('API_ERROR', `Gemini ${mdl} ${res.statusCode}: ${cut(bodyText(res.body), 400)}`); continue; }
      const out = bodyJson(res.body);
      const cand = (out.candidates || [])[0];
      const txt = cand && cand.content && (cand.content.parts || []).map(p => p.text || '').join('');
      if (!txt) { last = new RmbError('API_ERROR', `Gemini ${mdl} ไม่มีคำตอบ (${cand ? cand.finishReason : 'no candidate'})`); continue; }
      return { data: parseJsonLoose(txt), model: mdl, usage: out.usageMetadata || null };
    } catch (e) {
      last = e;
    }
  }
  throw last;
}
function parseJsonLoose(t) {
  t = String(t).trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  try { return JSON.parse(t); } catch (e) {
    const a = t.indexOf('{'), b = t.lastIndexOf('}');
    if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1));
    throw new RmbError('API_ERROR', 'Gemini ตอบไม่ใช่ JSON: ' + cut(t, 200));
  }
}

/** ไฟล์เสียงใหญ่ใช้ Files API (resumable) ไฟล์เล็กส่ง inline คืน part สำหรับ contents */
async function geminiMediaPart(buffer, mime, displayName) {
  const c = cfg();
  if (buffer.length <= 14 * 1024 * 1024) return { inline_data: { mime_type: mime, data: buffer.toString('base64') } };
  const start = await http({ method: 'POST', url: `${c.geminiApi}/upload/v1beta/files`, json: true,
    headers: { 'x-goog-api-key': c.geminiKey, 'X-Goog-Upload-Protocol': 'resumable', 'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(buffer.length), 'X-Goog-Upload-Header-Content-Type': mime, 'Content-Type': 'application/json' },
    body: { file: { display_name: displayName } }, timeout: 60000 }, 3, 'Gemini upload start');
  const url = (start.headers || {})['x-goog-upload-url'];
  if (!url) throw new RmbError('API_ERROR', 'Gemini Files API ไม่คืน upload URL (' + start.statusCode + ')');
  const up = await http({ method: 'POST', url, body: buffer, json: false,
    headers: { 'Content-Length': String(buffer.length), 'X-Goog-Upload-Offset': '0', 'X-Goog-Upload-Command': 'upload, finalize' }, timeout: 600000 }, 2, 'Gemini upload');
  const f = bodyJson(up.body).file;
  if (!f || !f.uri) throw new RmbError('API_ERROR', 'อัปโหลดไฟล์ให้ Gemini ไม่สำเร็จ');
  for (let i = 0; i < 30 && f.state === 'PROCESSING'; i++) {
    await sleep(3000);
    const g = await http({ method: 'GET', url: `${c.geminiApi}/v1beta/${f.name}`, headers: { 'x-goog-api-key': c.geminiKey }, json: true }, 2, 'Gemini file');
    Object.assign(f, bodyJson(g.body));
  }
  return { file_data: { mime_type: mime, file_uri: f.uri } };
}

// ----------------------------------------------------------------- ฟังเพลงเต็ม -> audio_map.analysis
const ANALYSIS_SCHEMA = {
  type: 'object',
  properties: {
    bpm: { type: 'number' }, time_signature: { type: 'string' }, key: { type: 'string' },
    language: { type: 'string', enum: ['th', 'en', 'ja', 'ko', 'zh', 'mixed', 'instrumental'] },
    genre: { type: 'string' }, mood_th: { type: 'string' }, confidence: { type: 'number' },
    sections: { type: 'array', items: { type: 'object', properties: {
      type: { type: 'string', enum: ['intro', 'verse', 'pre_chorus', 'chorus', 'bridge', 'instrumental', 'outro', 'interlude'] },
      start_s: { type: 'number' }, end_s: { type: 'number' }, energy: { type: 'number' }, has_vocal: { type: 'boolean' } },
      required: ['type', 'start_s', 'end_s', 'energy', 'has_vocal'] } },
    lyrics_lines: { type: 'array', items: { type: 'object', properties: {
      start_s: { type: 'number' }, end_s: { type: 'number' }, text: { type: 'string' } }, required: ['start_s', 'end_s', 'text'] } },
    vocal_segments: { type: 'array', items: { type: 'object', properties: { start_s: { type: 'number' }, end_s: { type: 'number' } }, required: ['start_s', 'end_s'] } }
  },
  required: ['bpm', 'time_signature', 'language', 'genre', 'mood_th', 'sections', 'lyrics_lines', 'vocal_segments', 'confidence']
};

async function analyzeSong(audio, durationS, lyricsHint, title) {
  const part = await geminiMediaPart(audio.buffer, audio.mime, title || 'song');
  const prompt = [
    `วิเคราะห์เพลงนี้ทั้งเพลง (ยาว ${durationS.toFixed(2)} วินาที) สำหรับวางช็อตมิวสิกวิดีโอ ตอบเป็น JSON ตาม schema`,
    '- sections: แบ่งโครงเพลงต่อเนื่องตั้งแต่ 0 ถึงจบเพลง (intro / verse / pre_chorus / chorus / bridge / instrumental / outro / interlude) ใส่ energy 0-1 และ has_vocal',
    '- lyrics_lines: เนื้อร้องทีละบรรทัดพร้อมเวลาเริ่ม-จบเป็นวินาที (ทศนิยม 2 ตำแหน่ง) ภาษาเดิมของเพลง ถ้าไม่มีเนื้อร้องให้เป็น []',
    '- vocal_segments: ช่วงที่มีเสียงร้องจริง (หยุดหายใจ/ช่วงดนตรีให้แยกช่วง)',
    '- mood_th: อารมณ์เพลงเป็นภาษาไทยสั้น ๆ, genre: แนวเพลงภาษาอังกฤษ, key เช่น "Am" หรือ "F#", time_signature เช่น "4/4"',
    '- confidence: ความมั่นใจรวม 0-1 เวลาที่แม่นระดับเฟรมจะมาจากเครื่อง NUC ภายหลัง ให้เน้นโครงสร้างและเนื้อร้องที่ถูกต้อง',
    lyricsHint ? 'เนื้อเพลงที่ผู้ใช้ให้มา (ใช้สะกดให้ถูก จัดเวลาตามเสียงจริง):\n' + cut(lyricsHint, 6000) : ''
  ].filter(Boolean).join('\n');
  const r = await geminiJson(cfg().geminiModel, [part, { text: prompt }], { schema: ANALYSIS_SCHEMA, temperature: 0.2 });
  return sanitizeAnalysis(r.data, durationS, r.model);
}

const SEC_TYPES = ['intro', 'verse', 'pre_chorus', 'chorus', 'bridge', 'instrumental', 'outro', 'interlude'];
const LANGS = ['th', 'en', 'ja', 'ko', 'zh', 'mixed', 'instrumental'];
const TIME_SIGS = ['4/4', '3/4', '6/8', '2/4', '5/4', '7/8', '12/8'];
function r2(x) { return Math.round(Number(x) * 100) / 100; }

/** ทำผลของ Gemini ให้ผ่าน schema ของ audio_map.analysis เสมอ (เรียง, ตัดขอบ, ต่อท่อนให้ครบเพลง, ตั้ง id) */
function sanitizeAnalysis(raw, dur, model) {
  raw = raw || {};
  dur = r2(dur);
  let secs = (Array.isArray(raw.sections) ? raw.sections : [])
    .map(s => ({ type: SEC_TYPES.includes(s.type) ? s.type : 'verse', start_s: clamp(r2(s.start_s || 0), 0, dur), end_s: clamp(r2(s.end_s || 0), 0, dur),
      energy: clamp(Number(s.energy) || 0.5, 0, 1), has_vocal: !!s.has_vocal }))
    .filter(s => isFinite(s.start_s)).sort((a, b) => a.start_s - b.start_s);
  if (!secs.length) secs = [{ type: 'verse', start_s: 0, end_s: dur, energy: 0.5, has_vocal: true }];
  secs[0].start_s = 0;
  const merged = [];
  secs.forEach(s => {
    const prev = merged[merged.length - 1];
    if (prev && s.start_s - prev.start_s < 2) return; // ท่อนสั้นกว่า 2 วินาที รวมกับท่อนก่อน
    merged.push(s);
  });
  merged.forEach((s, i) => { s.end_s = i + 1 < merged.length ? merged[i + 1].start_s : dur; });
  const count = {};
  const sections = merged.slice(0, 30).map(s => {
    count[s.type] = (count[s.type] || 0) + 1;
    return { section_id: (s.type + count[s.type]).replace(/[^a-z0-9_]/g, '').slice(0, 32), type: s.type, start_s: s.start_s, end_s: s.end_s,
             energy: Math.round(s.energy * 100) / 100, has_vocal: s.has_vocal };
  });
  sections[sections.length - 1].end_s = dur;
  const secAt = t => (sections.find(s => s.start_s <= t && t < s.end_s) || sections[sections.length - 1]).section_id;
  const lines = (Array.isArray(raw.lyrics_lines) ? raw.lyrics_lines : [])
    .map(l => ({ start_s: clamp(r2(l.start_s || 0), 0, dur), end_s: clamp(r2(l.end_s || 0), 0, dur), text: String(l.text || '').trim() }))
    .filter(l => l.text).sort((a, b) => a.start_s - b.start_s)
    .map(l => { if (l.end_s <= l.start_s) l.end_s = Math.min(dur, r2(l.start_s + 2)); return l; })
    .filter(l => l.end_s > l.start_s).slice(0, 400)
    .map((l, i) => ({ line_no: i + 1, start_s: l.start_s, end_s: l.end_s, text: cut(l.text, 300), section_id: secAt((l.start_s + l.end_s) / 2) }));
  let segs = (Array.isArray(raw.vocal_segments) ? raw.vocal_segments : [])
    .map(v => ({ start_s: clamp(r2(v.start_s || 0), 0, dur), end_s: clamp(r2(v.end_s || 0), 0, dur) }))
    .filter(v => v.end_s > v.start_s).sort((a, b) => a.start_s - b.start_s);
  const vs = [];
  segs.forEach(v => { const p = vs[vs.length - 1]; if (p && v.start_s <= p.end_s) p.end_s = Math.max(p.end_s, v.end_s); else vs.push(v); });
  if (!vs.length && lines.length) lines.forEach(l => vs.push({ start_s: l.start_s, end_s: l.end_s }));
  const key = typeof raw.key === 'string' && /^[A-G](#|b)?(m| minor| major)?$/.test(raw.key.trim()) ? raw.key.trim() : null;
  return {
    by: 'gemini', model: String(model || cfg().geminiModel), analyzed_at: nowIso(), bpm: Math.round(clamp(Number(raw.bpm) || 120, 30, 260) * 10) / 10,
    time_signature: TIME_SIGS.includes(raw.time_signature) ? raw.time_signature : '4/4', key,
    language: LANGS.includes(raw.language) ? raw.language : (lines.length ? 'mixed' : 'instrumental'),
    genre: cut(raw.genre || 'unknown', 80), mood_th: cut(raw.mood_th || '-', 200),
    sections, lyrics_lines: lines, vocal_segments: vs.slice(0, 400), confidence: Math.round(clamp(Number(raw.confidence) || 0.6, 0, 1) * 100) / 100
  };
}

// ----------------------------------------------------------------- Vision QC ของภาพตาราง 3x3
const QC_ASPECTS = ['visual', 'lipsync', 'continuity', 'script'];
const QC_ASPECT_TH = { visual: 'ภาพ', lipsync: 'ลิปซิงก์', continuity: 'ต่อเนื่อง', script: 'ตรงบท' };
async function qcGrids(m, grids, imagesByPage) {
  const shots = {};
  (m.shots || []).forEach(s => { shots[s.shot_id] = s; });
  let sb = null;
  try { sb = await readJsonFile(m.project_id, '02_Storyboard/storyboard.json', true); } catch (e) { sb = null; }
  const sbShots = {};
  ((sb && sb.shots) || []).forEach(s => { sbShots[s.shot_id] = s; });
  const parts = [];
  const lines = [];
  grids.forEach(g => {
    const img = imagesByPage[g.page];
    if (!img) return;
    parts.push({ inline_data: { mime_type: 'image/jpeg', data: img.toString('base64') } });
    g.shot_ids.forEach(id => {
      const s = shots[id] || {}, b = sbShots[id] || {};
      lines.push(`#${pad(shotNo(id))} (${s.label || b.label || '-'}) ${cut(b.summary_th || '', 80)} | ตรวจ: ${cut(b.qc_focus_th || '-', 120)}`);
    });
  });
  if (!parts.length) return { flags: [], model: null };
  parts.push({ text: [
    'ภาพที่แนบคือภาพตารางตัวร่างวิดีโอ AI (เฟรมกลางช็อต) ช่องละ 1 ช็อต มีเลข #NN ที่มุมซ้ายบน',
    'ตรวจแต่ละช่อง 4 ด้าน (Dual-Track QC):',
    'visual = ใบหน้าบิดเบี้ยว/ตาไม่สมมาตร, มือหรือนิ้วผิดรูป, แขนขาเกิน, ตัวหนังสือเพี้ยน, วัตถุละลาย',
    'lipsync = ช็อต VOCAL/DIALOGUE ต้องเห็นหน้าและปากชัด ไม่ถูกบัง ไม่หันหลัง',
    'continuity = ชุด/ทรงผม/พร็อพ/ฉาก/ช่วงเวลา/ทิศทางตรงกับช็อตข้างเคียงและ look bible',
    'script = ภาพตรงกับคำอธิบายช็อต',
    'ตอบ JSON {"flags":[{"number":4,"aspect":"visual"|"lipsync"|"continuity"|"script","severity":"bad"|"warn","issue_th":"สั้น ๆ ภาษาไทย"}]} ใส่เฉพาะช่องที่มีปัญหา bad = ควรเรนเดอร์ใหม่, warn = ควรดู',
    sb && sb.look_bible ? 'look bible: ' + cut(sb.look_bible.style_lock_en, 200) + ' | ชุด: ' + cut(Object.entries(sb.look_bible.wardrobe_lock_en || {}).map(([k, v]) => k + '=' + v).join('; '), 400) : '',
    'รายการช็อต:', ...lines
  ].filter(Boolean).join('\n') });
  const schema = { type: 'object', properties: { flags: { type: 'array', items: { type: 'object', properties: {
    number: { type: 'integer' }, aspect: { type: 'string', enum: QC_ASPECTS }, severity: { type: 'string', enum: ['warn', 'bad'] }, issue_th: { type: 'string' } }, required: ['number', 'severity', 'issue_th'] } } }, required: ['flags'] };
  const r = await geminiJson(cfg().geminiModel, parts, { schema, temperature: 0.1 });
  const valid = new Set(grids.reduce((a, g) => a.concat(g.shot_ids), []));
  const flags = (r.data.flags || []).map(f => ({ shot_id: sid(Number(f.number)), severity: f.severity === 'bad' ? 'bad' : 'warn', issue_th: cut(f.issue_th || '', 300),
      aspect: QC_ASPECTS.includes(f.aspect) ? f.aspect : 'visual' }))
    .filter(f => valid.has(f.shot_id));
  return { flags, model: r.model };
}

// ===================================================================== 04_storyboard: Gemini เขียน/แก้บท (งานด่วนจากมือถือ) แล้วประกอบ storyboard.json ให้ผ่าน schema

const SHOT_SIZES = ['ECU', 'CU', 'MCU', 'MS', 'MLS', 'LS', 'ELS', 'OTS', 'POV', 'INSERT'];
const MOVES = ['static', 'push_in', 'pull_out', 'pan_left', 'pan_right', 'tilt_up', 'tilt_down', 'dolly_left', 'dolly_right', 'tracking', 'orbit', 'handheld', 'crane_up', 'crane_down', 'whip_pan'];
const ANGLES = ['eye_level', 'low', 'high', 'overhead', 'dutch'];
const LENSES = [14, 18, 24, 35, 50, 85, 135];
const TODS = ['dawn', 'morning', 'noon', 'afternoon', 'golden_hour', 'dusk', 'blue_hour', 'night'];
const WEATHERS = ['clear', 'cloudy', 'light_rain', 'heavy_rain', 'after_rain', 'fog', 'indoor'];
const DIRS = ['left_to_right', 'right_to_left', 'toward_camera', 'away_from_camera', 'neutral'];
const TRANS = ['cut', 'continuous', 'match_cut', 'dissolve', 'fade_in', 'whip', 'smash_cut'];
const ISSUE_CATS = ['wardrobe', 'props', 'location', 'time_of_day', 'weather', 'screen_direction', 'character_look', 'lip_sync', 'timing', 'story_logic', 'prompt_tag', 'safety', 'other'];
const SEV = ['info', 'minor', 'major', 'blocker'];
const BOX = { char: ['Character', '<Picture 1>', 'picture_1'], obj: ['Object', '<Picture 2>', 'picture_2'], loc: ['Location', '<Picture 3>', 'picture_3'] };
const SEC_TH = { intro: 'อินโทร', verse: 'ท่อนร้อง', pre_chorus: 'ก่อนฮุก', chorus: 'ฮุก', bridge: 'บริดจ์', instrumental: 'ดนตรี', outro: 'เอาท์โทร', interlude: 'คั่น',
  act1: 'องก์ 1', act2: 'องก์ 2', act3: 'องก์ 3', hook: 'เปิดเรื่อง', body: 'เนื้อเรื่อง', cta: 'ปิดท้าย' };
const pick = (v, list, d) => (list.includes(v) ? v : d);
const refId = (x, prefix) => {
  const s = String(x || '').toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
  if (!s) return null;
  return s.startsWith(prefix + '_') ? s.slice(0, prefix.length + 41) : (prefix + '_' + s).slice(0, prefix.length + 41);
};

const MOVE_EN = { static: 'locked-off static camera', push_in: 'slow push-in', pull_out: 'slow pull-out', pan_left: 'smooth pan left', pan_right: 'smooth pan right',
  tilt_up: 'gentle tilt up', tilt_down: 'gentle tilt down', dolly_left: 'lateral dolly left', dolly_right: 'lateral dolly right', tracking: 'tracking shot following the subject',
  orbit: 'slow orbit around the subject', handheld: 'subtle handheld drift', crane_up: 'crane up', crane_down: 'crane down', whip_pan: 'fast whip pan' };
/** camera_movement ภาษาอังกฤษแยกจาก prompt (ของ Gemini ถ้ามี ไม่งั้นสร้างจาก camera.movement + shot_size) */
function cameraMovementText(raw, cam) {
  const s = String(raw || '').replace(/\s+/g, ' ').replace(/[."]+$/g, '').trim();
  if (s.length >= 3) return cut(s, 160);
  return cut(`${MOVE_EN[cam.movement] || 'static camera'}, ${cam.shot_size} at ${cam.lens_mm}mm, ${String(cam.angle).replace('_', ' ')} angle`, 160);
}
/** ตัดประโยคการเคลื่อนกล้องที่ซ้ำกับ camera_movement ออกจาก prompt */
function stripCameraMove(p, cm) {
  if (!cm) return p;
  const i = p.toLowerCase().indexOf(cm.toLowerCase());
  return i < 0 ? p : (p.slice(0, i) + p.slice(i + cm.length)).replace(/\s+([.,])/g, '$1').replace(/\s{2,}/g, ' ').replace(/\.\s*\./g, '.').trim();
}
/** บังคับ prompt ให้ขึ้นต้นด้วย style lock ตรงตัว และใช้แท็ก <Picture n> ตรงกับ refs */
function fixPromptTags(p, refsOut, lock) {
  p = String(p || '').replace(/\s+/g, ' ').trim();
  if (lock && !p.startsWith(lock)) {
    const head = lock.toLowerCase().slice(0, 20);
    if (p.toLowerCase().startsWith(head)) { const dot = p.indexOf('. '); p = dot > 0 ? p.slice(dot + 2) : ''; }
    p = lock.replace(/\.?$/, '. ') + p;
  }
  [['picture_1', '<Picture 1>', 'the character'], ['picture_2', '<Picture 2>', 'the object'], ['picture_3', '<Picture 3>', 'the location']].forEach(([slot, tag, word]) => {
    if (refsOut[slot] && !p.includes(tag)) p += slot === 'picture_3' ? ` Set in ${tag}.` : slot === 'picture_1' ? ` Featuring ${tag}.` : ` With the item from ${tag}.`;
    if (!refsOut[slot]) p = p.split(tag).join(word);
  });
  return p.replace(/<Picture [4-9]>/g, 'the subject');
}
const quoteText = x => cut(String(x || '').replace(/["“”]/g, "'").replace(/\s*\/\s*/g, ' / ').replace(/\s+/g, ' ').trim(), 90);

/** รวบรวมข้อมูลที่ต้องใช้เขียนบท */
async function storyContext(m) {
  const ticket = await readJsonFile(m.project_id, '01_Input/ticket.json', true);
  const plot = await readFile(m.project_id, '01_Input/plot.md', true);
  const lyrics = await readFile(m.project_id, '01_Input/lyrics.txt', true);
  const am = timingMode(m) === 'beat_grid' ? await readJsonFile(m.project_id, '02_Storyboard/audio_map.json', false) : null;
  const req = (ticket && ticket.request) || {};
  return { ticket, req, plot: plot && plot.text, lyrics: (lyrics && lyrics.text) || (req.music && req.music.lyrics_text) || null, am };
}

/** โครงเวลาของช็อต: mv ใช้ audio_map, drama/short ช็อตละ 144 เฟรม */
function shotSkeleton(m, ctxs) {
  if (timingMode(m) === 'beat_grid') {
    return ctxs.am.chunks.map(c => ({ shot_id: c.shot_id, start_frame: c.start_frame, trim_frames: c.trim_frames, section_id: c.section_id,
      suggested_label: c.suggested_label, lyrics: (ctxs.am.analysis ? ctxs.am.analysis.lyrics_lines : []).filter(l => c.lyrics_line_nos.includes(l.line_no)).map(l => l.text).join(' / ') || null }));
  }
  const target = clamp(Number(ctxs.req.target_duration_s) || 150, 120, 300);
  const n = clamp(Math.round(target / 6), 20, 50);
  const out = [];
  for (let i = 0; i < n; i++) out.push({ shot_id: sid(i + 1), start_frame: i * TRIM_TARGET, trim_frames: TRIM_TARGET, section_id: null, suggested_label: 'B-ROLL', lyrics: null });
  return out;
}

const STORY_RULES = `You are "RMB Showrunner": showrunner, scriptwriter and continuity reviewer for AI videos rendered by MiniMax H3 Ref2VA (6-second shots).
Write ORIGINAL fictional characters only. Never use real people, real artists, brands or copyrighted characters.
Thai for *_th fields, English for *_en fields and prompt_en.
Reference images (3 boxes, one image per box per shot): Character -> tag <Picture 1> (ref_id char_*), Object -> <Picture 2> (obj_*), Location -> <Picture 3> (loc_*).
prompt_en formula (max 120 words, present tense, concrete): "[style.visual_style_en verbatim = look_bible style lock]. [action + characters by tag + location by tag]. [Sound: ...]"
- camera_movement is a SEPARATE field (e.g. "slow push-in from MS to MCU"); never describe the camera move inside prompt_en (the renderer appends it).
- Open with a visible conflict or question in the first 2 shots and give a partial answer early; every shot must move the story or the emotion.
- Refer to characters/objects/locations ONLY by their tags, e.g. "<Picture 1> walks through <Picture 3> holding the red umbrella from <Picture 2>".
- Every non-null ref must appear as its tag in prompt_en; a null ref must not.
- VOCAL (music video lip-sync): refs.picture_1 = the singer, close framing (CU/MCU/MS), prompt contains <Picture 1> sings "<the exact lyric of this shot in double quotes>" in sync with <Audio 1> and ends with "Sound: the sung vocal from <Audio 1>".
- DIALOGUE (drama): exactly one speaker = refs.picture_1, one sentence that fits the shot, prompt contains <Picture 1> says "<the exact line in double quotes>" and "Sound: the spoken line from <Audio 1>".
- B-ROLL: no <Audio 1>, sound line like "Sound: rain ambience, no vocals."
- Avoid on-screen text, crowds, scene changes inside a shot, more than 1-2 actions in 6 s, technical buzzwords.
- look_bible locks the look for the whole film: style lock, palette, lighting, lens/film grain, one wardrobe per character (wardrobe_lock_en) and negatives.
- transition_in: first shot "fade_in"; normally "cut"; "continuous" only when the shot directly continues the previous shot in the same place (set continuity.carry_over_from to the previous shot_id, max 4 shots in a chain, and describe a NEW physical change); dissolve/match_cut for section changes; never more than 3-4 continuous/match_cut shots in a row.
- Keep wardrobe/props wording identical across shots (copy wardrobe_en / props_en).
- Every character needs a reference with ideogram_prompt_en: "Character turnaround sheet of ... Full-body front and three-quarter views plus a close-up head-and-shoulders portrait, plain flat neutral gray background, even soft studio light, realistic photographic style."
- Objects: single object, three-quarter view, plain background, no text, no people. Locations: empty scene, wide eye-level, matching the main time/weather.
- Continuity review (Dual-Track QC, 4 aspects): visual quality (hands/faces/objects), lip-sync framing, continuity of wardrobe/props/location/time/weather/180-degree rule, faithfulness to the script; give score 0-100 and issues (category, severity info|minor|major|blocker). Do not leave blockers.`;

function storyPrompt(m, ctxs, skel, prev, instruction, errors) {
  const lines = skel.map(s => `${s.shot_id}: ${f2s(s.trim_frames).toFixed(2)}s${s.section_id ? ' section=' + s.section_id : ''}${m.mode === 'mv' ? ' suggested=' + s.suggested_label : ''}${s.lyrics ? ' lyrics="' + cut(s.lyrics, 160) + '"' : ''}`);
  const existingRefs = (m.references || []).filter(r => r.status === 'ready').map(r => `${r.ref_id} (${r.box}, user image)`);
  const secs = m.mode === 'mv' && ctxs.am.analysis ? ctxs.am.analysis.sections.map(s => `${s.section_id} ${s.type} ${s.start_s}-${s.end_s}s energy=${s.energy}`) : [];
  const spec = {
    title_th: '...', logline_th: '...', synopsis_th: '...',
    style: { visual_style_en: 'Cinematic ... (10-300 chars)', palette: ['#RRGGBB', '#RRGGBB'], lighting_en: '', camera_language_en: '', era_setting_en: '', music_genre: null, avoid_en: [''] },
    look_bible: { style_lock_en: '= style.visual_style_en', lighting_en: '', lens_film_en: '35mm, soft film grain', negative_en: [''] },
    characters: [{ ref_id: 'char_xxx', name: '', role_th: '', look_en: '', wardrobe_en: '', personality_th: '', voice_style_th: '' }],
    references: [{ ref_id: 'char_xxx|obj_xxx|loc_xxx', box: 'Character|Object|Location', required: true, description_th: '', ideogram_prompt_en: '' }],
    sections: [{ section_id: m.mode === 'mv' ? 'use given ids' : 'act1', type: m.mode === 'mv' ? 'given type' : (m.mode === 'drama' ? 'act1|act2|act3' : 'hook|body|cta'), label_th: '', intent_th: '', shot_ids: ['S01'] }],
    shots: [{ shot_id: 'S01', label: 'VOCAL|B-ROLL|DIALOGUE', section_id: '', dialogue: null, refs: { picture_1: null, picture_2: null, picture_3: null }, prompt_en: '', camera_movement: 'english, separate from prompt_en', summary_th: '<=120 chars',
      camera: { shot_size: SHOT_SIZES.join('|'), movement: MOVES.join('|'), angle: ANGLES.join('|'), lens_mm: LENSES.join('|') },
      continuity: { time_of_day: TODS.join('|'), weather: WEATHERS.join('|'), wardrobe_en: '', props_en: [''], screen_direction: DIRS.join('|'), carry_over_from: null },
      transition_in: TRANS.join('|'), qc_focus_th: '<=200 chars' }],
    continuity_report: { score: 90, summary_th: '', issues: [{ shot_ids: ['S04'], category: ISSUE_CATS.join('|'), severity: SEV.join('|'), issue_th: '', fix_th: '', resolved: true }] }
  };
  const parts = [
    `โหมด: ${m.mode} | สัดส่วนภาพ ${m.settings.aspect} | เสียง: ${m.settings.audio_source}`,
    `ชื่อ/โจทย์: ${ctxs.req.title || m.title || '-'}`,
    ctxs.req.brief_th ? 'โจทย์จากผู้ใช้:\n' + cut(ctxs.req.brief_th, 3000) : '',
    ctxs.plot ? 'plot.md:\n' + cut(ctxs.plot, 4000) : '',
    ctxs.lyrics && m.mode === 'mv' ? 'เนื้อเพลง:\n' + cut(ctxs.lyrics, 4000) : '',
    secs.length ? 'โครงเพลง:\n' + secs.join('\n') : '',
    m.mode === 'mv' && ctxs.am.analysis ? `อารมณ์เพลง: ${ctxs.am.analysis.mood_th} | แนว ${ctxs.am.analysis.genre} | BPM ${ctxs.am.timing ? ctxs.am.timing.bpm : ctxs.am.analysis.bpm}` : '',
    existingRefs.length ? 'ภาพอ้างอิงที่ผู้ใช้มีแล้ว (ใช้ ref_id นี้ตรง ๆ):\n' + existingRefs.join('\n') : '',
    `ต้องมีช็อตครบ ${skel.length} ช็อตตามนี้ทุกตัว (ห้ามเพิ่ม/ลด/สลับ):\n` + lines.join('\n'),
    m.mode === 'mv' ? 'ใช้ suggested label เป็นหลัก (VOCAL 50-70% ช่วงดนตรีเป็น B-ROLL) sections ใช้ section_id ตามโครงเพลง' : '',
    m.mode === 'drama' ? 'ละคร: บทพูดภาษาไทย 1 ประโยคต่อช็อต DIALOGUE พูดได้ไม่เกิน 5.5 วินาที (ประมาณ 4-5 พยางค์ต่อวินาที) ใส่ dialogue {speaker_ref, line, delivery_th, est_seconds} สัดส่วน DIALOGUE ประมาณ 40-60%' : '',
    m.mode === 'short' ? 'คลิปสั้น: ทุกช็อตเป็น B-ROLL (ไม่มีลิปซิงก์)' : '',
    prev ? 'บทปัจจุบัน (rev ' + prev.rev + '):\n' + JSON.stringify(compactStoryboard(prev)) : '',
    instruction ? 'คำสั่งแก้จากผู้ใช้ (แก้เฉพาะที่เกี่ยวข้อง คงส่วนอื่นไว้): ' + cut(instruction, 2000) : '',
    errors && errors.length ? 'ผลตรวจรอบก่อนพบปัญหา ต้องแก้ทั้งหมด:\n' + errors.slice(0, 20).join('\n') : '',
    'ตอบเป็น JSON รูปแบบนี้ (enum ใช้ค่าเดียวจากตัวเลือกที่คั่นด้วย |):\n' + JSON.stringify(spec)
  ];
  return parts.filter(Boolean).join('\n\n');
}
function compactStoryboard(sb) {
  return { title_th: sb.title_th, logline_th: sb.logline_th, synopsis_th: sb.synopsis_th, style: sb.style, look_bible: sb.look_bible || null, characters: sb.characters, references: sb.references,
    sections: sb.sections.map(s => ({ section_id: s.section_id, type: s.type, label_th: s.label_th, intent_th: s.intent_th, shot_ids: s.shot_ids })),
    shots: sb.shots.map(s => ({ shot_id: s.shot_id, label: s.label, section_id: s.section_id, dialogue: s.dialogue, refs: s.refs, prompt_en: s.prompt_en, camera_movement: s.camera_movement || null,
      summary_th: s.summary_th, camera: s.camera, continuity: s.continuity, transition_in: s.transition_in, qc_focus_th: s.qc_focus_th })) };
}

/** ประกอบ storyboard.json ฉบับเต็มจากผลของ Gemini + เวลาที่ระบบคำนวณเอง (Gemini ไม่ได้กำหนดเฟรม) */
function assembleStoryboard(m, ctxs, skel, g, prev, instruction) {
  const t = nowIso();
  const tm = timingMode(m);
  const isMv = tm === 'beat_grid';
  const audioSource = isMv ? 'master_song' : (tm === 'speech_driven' ? 'voiceover_tts' : (m.settings.audio_source === 'none' ? 'none' : 'ai_generated'));
  // ----- style
  const st = g.style || {};
  const visual = cut(String(st.visual_style_en || 'Cinematic photorealistic film look, natural color grading').trim(), 300);
  const style = {
    visual_style_en: visual.length >= 10 ? visual : 'Cinematic photorealistic film look',
    palette: (Array.isArray(st.palette) ? st.palette : []).filter(c => /^#[0-9A-Fa-f]{6}$/.test(c)).slice(0, 6),
    lighting_en: cut(st.lighting_en || '', 200), camera_language_en: cut(st.camera_language_en || '', 200), era_setting_en: cut(st.era_setting_en || '', 200),
    music_genre: st.music_genre ? cut(st.music_genre, 80) : (isMv && ctxs.am.analysis ? cut(ctxs.am.analysis.genre, 80) : null),
    avoid_en: (Array.isArray(st.avoid_en) ? st.avoid_en : []).map(x => cut(x, 60)).filter(Boolean).slice(0, 20)
  };
  while (style.palette.length < 2) style.palette.push(['#1B2A41', '#E0A458'][style.palette.length]);
  // ----- references + characters
  const refs = {};
  const userRefs = {};
  (m.references || []).forEach(r => { userRefs[r.ref_id] = r; });
  (Array.isArray(g.references) ? g.references : []).forEach(r => {
    const raw = String(r.ref_id || '');
    const pre = raw.startsWith('obj') || r.box === 'Object' ? 'obj' : raw.startsWith('loc') || r.box === 'Location' ? 'loc' : 'char';
    const id = refId(raw, pre);
    if (!id || refs[id]) return;
    const [box, tag] = BOX[pre];
    const ur = userRefs[id];
    let prompt = String(r.ideogram_prompt_en || '').trim();
    if (prompt.length < 20) prompt = `${box === 'Character' ? 'Character turnaround sheet of ' : box === 'Object' ? 'Single object, three-quarter view, plain background: ' : 'Empty location, wide eye-level view: '}${r.description_th || id}`;
    refs[id] = { ref_id: id, box, tag, file: ur ? ur.path : `03_References/${box}/${id}.png`, required: r.required !== false,
                 description_th: cut(r.description_th || id, 300), ideogram_prompt_en: cut(prompt, 1500) };
  });
  const prevVoices = {};
  ((prev && prev.characters) || []).forEach(c => { prevVoices[c.ref_id] = c.voice; });
  const characters = [];
  (Array.isArray(g.characters) ? g.characters : []).slice(0, 12).forEach(c => {
    const id = refId(c.ref_id || c.name, 'char');
    if (!id || characters.some(x => x.ref_id === id)) return;
    if (!refs[id]) {
      refs[id] = { ref_id: id, box: 'Character', tag: '<Picture 1>', file: userRefs[id] ? userRefs[id].path : `03_References/Character/${id}.png`, required: true,
                   description_th: cut(c.role_th || c.name || id, 300),
                   ideogram_prompt_en: cut(`Character turnaround sheet of ${c.look_en || c.name}. Full-body front and three-quarter views plus a close-up head-and-shoulders portrait, plain flat neutral gray background, even soft studio light, realistic photographic style.`, 1500) };
    }
    const look = String(c.look_en || '').trim();
    characters.push({ ref_id: id, name: cut(c.name || id, 60), role_th: cut(c.role_th || '', 200), look_en: cut(look.length >= 10 ? look : `${c.name || id}, original character`, 400),
      wardrobe_en: cut(c.wardrobe_en || '', 300), personality_th: cut(c.personality_th || '', 300),
      voice: m.mode === 'drama' ? (prevVoices[id] || { voice_id: cfg().elevenDefaultVoice || ('VOICE_ID_' + id.slice(5)).slice(0, 64), style_th: cut(c.voice_style_th || '', 200), stability: 0.45, similarity_boost: 0.8 }) : null });
  });
  const charIds = characters.map(c => c.ref_id);
  // ----- look_bible: ล็อกสไตล์ทั้งเรื่อง (style lock = visual_style_en ตรงตัว)
  const lb = g.look_bible || {};
  const wardrobe = {};
  characters.forEach(c => { if (c.wardrobe_en) wardrobe[c.ref_id] = c.wardrobe_en; });
  const look_bible = { style_lock_en: style.visual_style_en, palette: style.palette.slice(), lighting_en: cut(lb.lighting_en || style.lighting_en || 'motivated natural light', 200),
    lens_film_en: cut(lb.lens_film_en || style.camera_language_en || '35mm cinema lens, soft film grain', 200), wardrobe_lock_en: wardrobe,
    negative_en: [...new Set((Array.isArray(lb.negative_en) ? lb.negative_en : []).concat(style.avoid_en, ['on-screen text', 'extra fingers', 'warped faces']).map(x => cut(String(x || '').trim(), 80)).filter(Boolean))].slice(0, 20) };
  const subtitleEnabled = prev && typeof prev.subtitle_enabled === 'boolean' && typeof ctxs.req.subtitle_enabled !== 'boolean' ? prev.subtitle_enabled
    : typeof ctxs.req.subtitle_enabled === 'boolean' ? ctxs.req.subtitle_enabled : (m.settings && typeof m.settings.subtitle_enabled === 'boolean' ? m.settings.subtitle_enabled : !!cfg().subtitlesDefault);
  // ----- shots
  const gShots = {};
  (Array.isArray(g.shots) ? g.shots : []).forEach(s => { gShots[String(s.shot_id || '').toUpperCase()] = s; });
  let frame = 0;
  let chain = 0;
  const shots = skel.map((k, i) => {
    const s = gShots[k.shot_id] || {};
    let label = pick(s.label, ['VOCAL', 'B-ROLL', 'DIALOGUE'], isMv ? k.suggested_label : 'B-ROLL');
    if (isMv && label === 'DIALOGUE') label = 'VOCAL';
    if (!isMv && label === 'VOCAL') label = m.mode === 'drama' ? 'DIALOGUE' : 'B-ROLL';
    if (m.mode === 'short') label = 'B-ROLL';
    const r = s.refs || {};
    const refsOut = { picture_1: null, picture_2: null, picture_3: null };
    [['char', 'picture_1'], ['obj', 'picture_2'], ['loc', 'picture_3']].forEach(([pre, slot]) => {
      const id = r[slot] ? refId(r[slot], pre) : null;
      refsOut[slot] = id && refs[id] ? id : null;
    });
    let dialogue = null;
    let trim = k.trim_frames;
    if (label === 'DIALOGUE') {
      const d = s.dialogue || {};
      const spk = refId(d.speaker_ref || refsOut.picture_1 || charIds[0], 'char');
      if (!d.line || !charIds.includes(spk)) { label = 'B-ROLL'; } else {
        refsOut.picture_1 = spk;
        const est = clamp(Number(d.est_seconds) || String(d.line).length / 9, 0.5, 6.8);
        trim = clamp(Math.max(TRIM_TARGET, Math.ceil((est + 0.5) * FPS)), TRIM_MIN, TRIM_MAX);
        dialogue = { speaker_ref: spk, line: cut(String(d.line).trim(), 200), delivery_th: cut(d.delivery_th || '', 200),
                     est_seconds: Math.round(Math.min(est, f2s(trim) - 0.4) * 100) / 100 };
      }
    }
    // NATIVE_DIALOGUE: H3 พูดเองจากบทในเครื่องหมายคำพูด (Gemini ขอเอง หรือโปรเจกต์ไม่มีเสียงพากย์ = free_pacing)
    const native = label === 'DIALOGUE' && !!dialogue && (s.shot_type === 'NATIVE_DIALOGUE' || tm !== 'speech_driven');
    if (label === 'VOCAL' && !refsOut.picture_1) refsOut.picture_1 = charIds[0] || null;
    if (label === 'VOCAL' && !refsOut.picture_1) label = 'B-ROLL';
    if (isMv) trim = k.trim_frames;
    const start = isMv ? k.start_frame : frame;
    frame = start + trim;
    // prompt: ขึ้นต้นด้วย style lock ตรงตัว + แท็กตรงกับ refs + เนื้อร้อง/บทพูดในเครื่องหมายคำพูด + ประโยคเสียงตามป้าย
    const c = s.camera || {}, ct = s.continuity || {};
    const cam = { shot_size: pick(c.shot_size, SHOT_SIZES, label === 'B-ROLL' ? 'MS' : 'MCU'), movement: pick(c.movement, MOVES, 'static'),
      angle: pick(c.angle, ANGLES, 'eye_level'), lens_mm: LENSES.includes(Number(c.lens_mm)) ? Number(c.lens_mm) : 35 };
    const camMove = cameraMovementText(s.camera_movement, cam);
    const lyr = label === 'VOCAL' ? (k.lyrics || cut(s.lyrics || '(ฮัมเพลง)', 400)) : (isMv && k.lyrics ? cut(k.lyrics, 400) : null);
    let p = stripCameraMove(fixPromptTags(String(s.prompt_en || s.summary_en || 'A quiet cinematic moment'), refsOut, look_bible.style_lock_en), camMove);
    const beforeSound = x => { const i = p.search(/\sSound:/); p = i < 0 ? p + ' ' + x : p.slice(0, i) + ' ' + x + p.slice(i); };
    if (label === 'VOCAL' && !p.includes('"')) beforeSound(`<Picture 1> sings "${quoteText(lyr)}" in sync with <Audio 1>.`);
    if (native) {
      p = p.replace(/\s*(,\s*)?(lips )?(in sync with|lip-?synced to) <Audio 1>/g, '').split('<Audio 1>').join('their own voice');
      if (!/"[^"]{2,}"/.test(p)) beforeSound(`<Picture 1> says "${quoteText(dialogue.line)}" in a natural voice.`);
      if (!/Sound:/.test(p)) p += " Sound: the spoken line in the character's own natural voice.";
    } else if (label === 'DIALOGUE' && dialogue && !p.includes('"')) beforeSound(`<Picture 1> says "${quoteText(dialogue.line)}", lips in sync with <Audio 1>.`);
    if (native) { /* ไม่มี <Audio 1> */ } else if (label === 'B-ROLL') p = p.split('<Audio 1>').join('the soundtrack');
    else if (!p.includes('<Audio 1>') || !/Sound:/.test(p)) p += label === 'VOCAL' ? ' Sound: the sung vocal from <Audio 1>.' : ' Sound: the spoken line from <Audio 1>.';
    p = p.replace(/\s{2,}/g, ' ').trim();
    if (p.length < 30) p = (p + ' Cinematic shot.').padEnd(30, '.');
    let trans = pick(s.transition_in, TRANS, i === 0 ? 'fade_in' : 'cut');
    let carry = ct.carry_over_from ? String(ct.carry_over_from).toUpperCase() : null;
    if (i === 0 && trans === 'continuous') trans = 'fade_in';
    if (trans === 'continuous') {
      carry = skel[i - 1].shot_id;
      chain += 1;
      if (chain + 1 > 4) { trans = 'cut'; chain = 0; }
    } else if (trans === 'match_cut') {
      chain += 1;
      if (chain + 1 > 4) { trans = 'cut'; chain = 0; }
    } else chain = 0;
    if (carry && (trans !== 'continuous' && (!/^S[0-9]{2}$/.test(carry) || shotNo(carry) >= i + 1))) carry = null;
    if (trans !== 'continuous' && carry && shotNo(carry) >= i + 1) carry = null;
    return {
      shot_id: k.shot_id, index: i + 1, section_id: null, label, shot_type: label === 'B-ROLL' ? 'B_ROLL' : (native ? 'NATIVE_DIALOGUE' : 'VOCAL_SYNC'), start_frame: start, trim_frames: trim, render_frames: renderFramesFor(trim),
      start_s: f2s(start), end_s: f2s(start + trim), duration_s: f2s(trim),
      lyrics: lyr, dialogue, refs: refsOut, audio_ref: label === 'B-ROLL' || native ? null : '<Audio 1>', prompt_en: cut(p, 1200),
      camera_movement: camMove, prompt_override: null, subtitle_text: null,
      summary_th: cut(s.summary_th || p, 120), camera: cam,
      continuity: { time_of_day: pick(ct.time_of_day, TODS, 'night'), weather: pick(ct.weather, WEATHERS, 'clear'), wardrobe_en: ct.wardrobe_en ? cut(ct.wardrobe_en, 200) : null,
        props_en: (Array.isArray(ct.props_en) ? ct.props_en : []).map(x => cut(x, 80)).filter(Boolean).slice(0, 10), screen_direction: pick(ct.screen_direction, DIRS, 'neutral'),
        carry_over_from: trans === 'continuous' ? carry : null },
      transition_in: trans, qc_focus_th: cut(s.qc_focus_th || (label === 'B-ROLL' ? 'ภาพรวมตรงบท ไม่มีวัตถุเพี้ยน' : 'ใบหน้าชัด ปากขยับตรงเสียง'), 200), __gsec: s.section_id
    };
  });
  // ----- sections
  let sections;
  if (isMv && ctxs.am.analysis) {
    const gs = {};
    (Array.isArray(g.sections) ? g.sections : []).forEach(x => { gs[x.section_id] = x; });
    const chunkSec = {};
    ctxs.am.chunks.forEach(c => { chunkSec[c.shot_id] = c.section_id; });
    shots.forEach(s => { s.section_id = chunkSec[s.shot_id] || ctxs.am.analysis.sections[0].section_id; });
    sections = ctxs.am.analysis.sections.map(a => ({ section_id: a.section_id, type: a.type, label_th: cut((gs[a.section_id] && gs[a.section_id].label_th) || SEC_TH[a.type] || a.type, 60),
      start_s: a.start_s, end_s: a.end_s, shot_ids: shots.filter(s => s.section_id === a.section_id).map(s => s.shot_id),
      intent_th: cut((gs[a.section_id] && gs[a.section_id].intent_th) || '', 300) })).filter(x => x.shot_ids.length);
  } else {
    const types = m.mode === 'drama' ? ['act1', 'act2', 'act3'] : ['hook', 'body', 'cta'];
    const gsecs = (Array.isArray(g.sections) ? g.sections : []).filter(x => x && x.section_id);
    const owner = {};
    gsecs.forEach(x => (x.shot_ids || []).forEach(id => { if (!owner[id]) owner[id] = x; }));
    shots.forEach(s => { const o = owner[s.shot_id] || gsecs.find(x => x.section_id === s.__gsec); s.section_id = o ? String(o.section_id).toLowerCase().replace(/[^a-z0-9_]/g, '').replace(/^[^a-z]+/, '') || null : null; });
    if (shots.some(s => !s.section_id) || new Set(shots.map(s => s.section_id)).size > 30) {
      const n = shots.length;
      shots.forEach((s, i) => { s.section_id = types[Math.min(2, Math.floor(i * 3 / n))]; });
    }
    // ทำให้ shot ของแต่ละ section ต่อเนื่องกัน (ถ้าไม่ต่อเนื่อง ใช้แบ่ง 3 องก์อัตโนมัติ)
    const order = [];
    shots.forEach(s => { if (order[order.length - 1] !== s.section_id) order.push(s.section_id); });
    if (new Set(order).size !== order.length) {
      const n = shots.length;
      shots.forEach((s, i) => { s.section_id = types[Math.min(2, Math.floor(i * 3 / n))]; });
    }
    const ids = [];
    shots.forEach(s => { if (!ids.includes(s.section_id)) ids.push(s.section_id); });
    sections = ids.map((id, i) => {
      const mine = shots.filter(s => s.section_id === id);
      const gx = gsecs.find(x => String(x.section_id).toLowerCase() === id) || {};
      const type = pick(gx.type, types, types[Math.min(2, Math.floor(i * 3 / ids.length))]);
      return { section_id: id, type, label_th: cut(gx.label_th || SEC_TH[type], 60), start_s: mine[0].start_s, end_s: mine[mine.length - 1].end_s,
               shot_ids: mine.map(s => s.shot_id), intent_th: cut(gx.intent_th || '', 300) };
    });
  }
  shots.forEach(s => { delete s.__gsec; });
  // ----- ref ที่ไม่ถูกใช้ทิ้งไป (ยกเว้นตัวละคร)
  const used = new Set();
  shots.forEach(s => Object.values(s.refs).forEach(x => x && used.add(x)));
  const references = Object.values(refs).filter(r => used.has(r.ref_id) || charIds.includes(r.ref_id)).slice(0, 30);
  // ----- continuity report + change log
  const rev = prev ? prev.rev + 1 : 1;
  const ids = shots.map(s => s.shot_id);
  const cr = g.continuity_report || {};
  const issues = (Array.isArray(cr.issues) ? cr.issues : []).slice(0, 100).map(x => ({
    shot_ids: (Array.isArray(x.shot_ids) ? x.shot_ids : []).map(v => String(v).toUpperCase()).filter(v => ids.includes(v)),
    category: pick(x.category, ISSUE_CATS, 'other'), severity: pick(x.severity, SEV, 'info'), issue_th: cut(x.issue_th || '-', 500), fix_th: cut(x.fix_th || '-', 500), resolved: !!x.resolved }));
  issues.forEach(x => { if (x.severity === 'blocker' && !x.resolved) { x.severity = 'major'; x.issue_th = cut('[ต้องตรวจ] ' + x.issue_th, 500); } });
  const changed = prev ? ids.filter(id => {
    const a = prev.shots.find(s => s.shot_id === id), b = shots.find(s => s.shot_id === id);
    return !a || JSON.stringify(compactStoryboard({ ...prev, shots: [a] }).shots[0]) !== JSON.stringify(compactStoryboard({ ...prev, shots: [b], sections: [] }).shots[0]);
  }) : [];
  const change_log = ((prev && prev.change_log) || []).concat([{ rev, at: t, by: 'gemini', request_th: instruction ? cut(instruction, 2000) : null,
    summary_th: cut(prev ? `Gemini แก้บทตามคำสั่ง (${changed.length} ช็อต)` : `Gemini เขียนบทแรก ${shots.length} ช็อต`, 1000), changed_shot_ids: changed }]);
  const lastEnd = shots[shots.length - 1].end_s;
  return {
    schema: 'rmb-autoflow/storyboard@1', project_id: m.project_id, rev, status: 'ready_for_review', author: 'gemini',
    created_at: prev ? prev.created_at : t, updated_at: t, mode: m.mode, entry_type: entryType(m), timing_mode: tm, aspect: m.settings.aspect,
    language: { prompts: 'en', dialogue: m.mode === 'drama' ? 'th' : 'none', notes: 'th' },
    title_th: cut(g.title_th || m.title || projectName(m.project_id), 120), logline_th: cut(g.logline_th || '-', 300), synopsis_th: cut(g.synopsis_th || '-', 3000),
    subtitle_enabled: subtitleEnabled, look_bible,
    style, audio: { source: audioSource, audio_map_path: isMv ? '02_Storyboard/audio_map.json' : null, audio_map_rev: isMv ? ctxs.am.rev : null,
      master_duration_s: isMv ? ctxs.am.source.duration_s : null, bpm: isMv ? (ctxs.am.timing ? ctxs.am.timing.bpm : ctxs.am.analysis.bpm) : null },
    characters, references, sections, shots,
    continuity_report: { checked_at: t, checked_by: 'gemini', storyboard_rev: rev, score: Math.round(clamp(Number(cr.score) || 80, 0, 100)),
      summary_th: cut(cr.summary_th || `ตรวจความต่อเนื่อง ${shots.length} ช็อต ยาว ${lastEnd.toFixed(1)} วินาที`, 1000), issues },
    change_log
  };
}

/** ให้ Gemini เขียนบท (หรือแก้บท) ตรวจกับ validator บน NUC ถ้าไม่ผ่านให้ Gemini แก้อีก 1 รอบ */
async function geminiStoryboard(m, prev, instruction) {
  const ctxs = await storyContext(m);
  const skel = shotSkeleton(m, ctxs);
  let errors = null, doc = null;
  for (let round = 0; round < 2; round++) {
    const r = await geminiJson(cfg().geminiModelStory, [{ text: storyPrompt(m, ctxs, skel, prev, instruction, errors) }],
      { system: STORY_RULES, temperature: round ? 0.3 : 0.7, maxTokens: 65536, timeout: 600000 });
    doc = assembleStoryboard(m, ctxs, skel, r.data, prev, instruction);
    let v;
    try { v = await nucValidate(doc, 'storyboard'); } catch (e) { v = { valid: true, errors: [], skipped: e.message }; }
    if (v.valid) return { doc, errors: [], model: r.model };
    errors = v.errors;
  }
  return { doc, errors };
}

// ===================================================================== 05_flex: การ์ด LINE Flex ของ Gate 1-4, สถานะ, วิธีใช้
// ปุ่มทุกปุ่มเป็น postback: a=<คำสั่ง>&p=<project_id>&g=<1-4>&r=<card_rev>[&x=<อาร์กิวเมนต์>]
// card_rev ทำให้กดปุ่มบนการ์ดเก่าไม่ได้ผล (Broker ตอบ stale_card) และ webhookEventId กันกดซ้ำ

const GATES = { 1: 'gate1_storyboard', 2: 'gate2_references', 3: 'gate3_drafts', 4: 'gate4_final' };
const GATE_NO = { gate1_storyboard: 1, gate2_references: 2, gate3_drafts: 3, gate4_final: 4 };
const C = { brand: '#E0A458', dark: '#1B2A41', ok: '#2E7D32', warn: '#E65100', bad: '#C62828', mute: '#8A8F98' };

function pbData(cmd, pid, gateNo, cardRev, arg) {
  let d = `a=${cmd}&p=${pid}&g=${gateNo || 0}&r=${cardRev || 0}`;
  if (arg) d += '&x=' + encodeURIComponent(arg);
  if (d.length > 300) throw new RmbError('VALIDATION', 'postback data ยาวเกิน 300');
  return d;
}
function tx(t, o = {}) { return Object.assign({ type: 'text', text: cut(String(t == null || t === '' ? '-' : t), 2000), wrap: true, size: 'sm' }, o); }
function sep() { return { type: 'separator', margin: 'md' }; }
function row(label, value, color) {
  return { type: 'box', layout: 'baseline', spacing: 'sm', contents: [
    tx(label, { color: C.mute, flex: 3, size: 'xs' }), tx(value, { flex: 7, size: 'sm', color: color || '#111111' })] };
}
function btn(label, data, display, style, fill) {
  const action = { type: 'postback', label: cut(label, 40), data, displayText: cut(display || label, 300) };
  // ปุ่มที่เปิดคีย์บอร์ดให้พิมพ์ต่อ: postback เป็น a=kb (ไม่ทำอะไร) คำสั่งจริงคือข้อความที่ผู้ใช้กดส่ง
  if (fill) { action.data = 'a=kb'; action.inputOption = 'openKeyboard'; action.fillInText = cut(fill, 300); delete action.displayText; }
  return { type: 'button', style: style || 'secondary', height: 'sm', action, color: style === 'primary' ? C.dark : undefined };
}
function uriBtn(label, uri) { return { type: 'button', style: 'link', height: 'sm', action: { type: 'uri', label: cut(label, 40), uri } }; }
function header(title, sub, color) {
  return { type: 'box', layout: 'vertical', backgroundColor: color || C.dark, paddingAll: '14px', contents: [
    tx(title, { color: '#FFFFFF', weight: 'bold', size: 'md' }), tx(sub, { color: '#E8E8E8', size: 'xs' })] };
}
function bubble(o) {
  const b = { type: 'bubble', size: o.size || 'mega' };
  if (o.header) b.header = o.header;
  if (o.hero) b.hero = o.hero;
  b.body = { type: 'box', layout: 'vertical', spacing: 'sm', contents: o.body };
  if (o.footer && o.footer.length) b.footer = { type: 'box', layout: 'vertical', spacing: 'sm', contents: o.footer };
  return b;
}
function flex(altText, contents) {
  if (contents.type === 'carousel') contents.contents = contents.contents.slice(0, 12);
  return { type: 'flex', altText: cut(altText, 400), contents };
}
function fmtDur(s) { s = Math.round(s); return `${Math.floor(s / 60)}:${pad(s % 60)}`; }
function tagOf(pid) { return '#' + projectName(pid); }

// ----------------------------------------------------------------- Gate 1: บท
function gate1Card(m, sb, cardRev, driveUrl) {
  const pid = m.project_id;
  const n = sb.shots.length;
  const dur = sb.shots[n - 1].end_s;
  const cnt = { VOCAL: 0, 'B-ROLL': 0, DIALOGUE: 0 };
  sb.shots.forEach(s => { cnt[s.label] = (cnt[s.label] || 0) + 1; });
  const cr = sb.continuity_report || {};
  const open = (cr.issues || []).filter(i => !i.resolved && i.severity !== 'info');
  const last = (sb.change_log || [])[sb.change_log.length - 1];
  const summary = bubble({
    header: header(`Gate 1 · บท rev ${sb.rev}`, `${tagOf(pid)} · ${sb.author === 'gemini' ? 'Gemini' : 'Claude'} เขียน`),
    body: [
      tx(sb.title_th, { weight: 'bold', size: 'lg' }),
      tx(sb.logline_th, { color: '#444444' }),
      sep(),
      row('ความยาว', `${fmtDur(dur)} นาที · ${n} ช็อต`),
      row('ประเภทช็อต', `VOCAL ${cnt.VOCAL} · B-ROLL ${cnt['B-ROLL']} · พูด ${cnt.DIALOGUE}`),
      row('ตัวละคร', sb.characters.map(c => c.name).join(', ') || '-'),
      row('ภาพอ้างอิง', `${sb.references.length} ภาพ (${sb.references.filter(r => !(m.references || []).some(x => x.ref_id === r.ref_id && x.status === 'ready')).length} ภาพจะเจนใน Gate 2)`),
      row('ความต่อเนื่อง', `${cr.score != null ? cr.score : '-'} / 100${open.length ? ` · ค้าง ${open.length} ข้อ` : ''}`, open.length ? C.warn : C.ok),
      ...(open.slice(0, 3).map(i => tx(`• ${i.shot_ids.join(',')}: ${cut(i.issue_th, 90)}`, { size: 'xs', color: C.warn }))),
      ...(last && last.request_th ? [sep(), tx('แก้ตามคำสั่ง: ' + cut(last.request_th, 140), { size: 'xs', color: C.mute })] : [])
    ],
    footer: [
      btn('✅ อนุมัติบท', pbData('ok_sb', pid, 1, cardRev), `อนุมัติบท ${tagOf(pid)}`, 'primary'),
      btn('✏️ แก้บท', pbData('edit_sb', pid, 1, cardRev), null, 'secondary', `แก้บท ${tagOf(pid)} `),
      ...(driveUrl ? [uriBtn('เปิด storyboard บน Drive', driveUrl)] : [])
    ]
  });
  const pages = [summary];
  // หน้ารายช็อตตาม section (ช็อตละบรรทัด)
  let chunk = [], title = '';
  const flush = () => {
    if (!chunk.length) return;
    pages.push(bubble({ size: 'kilo', header: header(title, `${tagOf(pid)} · rev ${sb.rev}`, '#33415C'), body: chunk }));
    chunk = [];
  };
  sb.sections.forEach(sec => {
    const ids = sec.shot_ids;
    for (let i = 0; i < ids.length; i += 8) {
      flush();
      title = `${sec.label_th}${ids.length > 8 ? ` (${i / 8 + 1})` : ''}`;
      if (i === 0 && sec.intent_th) chunk.push(tx(sec.intent_th, { size: 'xxs', color: C.mute }));
      ids.slice(i, i + 8).forEach(id => {
        const s = sb.shots.find(x => x.shot_id === id);
        if (!s) return;
        const icon = s.label === 'VOCAL' ? '🎤' : s.label === 'DIALOGUE' ? '💬' : '🎬';
        chunk.push(tx(`${icon} ${pad(s.index)} ${s.summary_th}${s.dialogue ? ` "${cut(s.dialogue.line, 50)}"` : ''}`, { size: 'xs' }));
      });
    }
  });
  flush();
  return flex(`Gate 1: บท ${sb.title_th} rev ${sb.rev} (${n} ช็อต) ตอบ ok_sb หรือ แก้บท`, { type: 'carousel', contents: pages.slice(0, 12) });
}

// ----------------------------------------------------------------- Gate 2: ภาพอ้างอิง
function gate2Card(m, refs, cardRev) {
  const pid = m.project_id;
  const boxTh = { Character: 'ตัวละคร', Object: 'สิ่งของ', Location: 'สถานที่' };
  const boxKey = { Character: 'char', Object: 'obj', Location: 'loc' };
  const pages = refs.filter(r => r.url).slice(0, 11).map(r => {
    const st = (m.references || []).find(x => x.ref_id === r.ref_id) || {};
    return bubble({ size: 'kilo',
      hero: { type: 'image', url: r.url, size: 'full', aspectMode: 'fit', aspectRatio: '1:1', backgroundColor: '#F2F2F2', action: { type: 'uri', uri: r.url } },
      body: [tx(`${boxTh[r.box] || r.box} · ${r.ref_id}`, { weight: 'bold', size: 'sm' }),
             tx(st.source === 'user' ? 'ภาพจากผู้ใช้' : `เจนโดย Ideogram 4.6${st.attempts ? ` (ครั้งที่ ${st.attempts})` : ''}`, { size: 'xxs', color: C.mute })],
      footer: [btn('🔁 เจนใหม่', pbData('regen', pid, 2, cardRev, r.ref_id), null, 'secondary', `เจนใหม่ ${tagOf(pid)} ${r.ref_id} `)]
    });
  });
  const missing = refs.filter(r => !r.url || r.missing);
  pages.unshift(bubble({ size: 'kilo',
    header: header('Gate 2 · ภาพอ้างอิง', tagOf(pid)),
    body: [tx(`ภาพอ้างอิง ${refs.length} ภาพ ใช้กับ <Picture 1-3> ทุกช็อต`, { size: 'sm' }),
           tx('ตัวละคร = กล่อง 1, สิ่งของ = กล่อง 2, สถานที่ = กล่อง 3', { size: 'xs', color: C.mute }),
           ...(missing.length ? [tx('ยังไม่มีภาพ: ' + missing.map(r => r.ref_id).join(', '), { size: 'xs', color: C.bad })] : []),
           tx('ปัดดูภาพทางขวา กด "เจนใหม่" ใต้ภาพที่ไม่ชอบ (พิมพ์รายละเอียดที่อยากแก้ต่อท้ายได้)', { size: 'xs' })],
    footer: [btn('✅ ใช้ภาพชุดนี้', pbData('ok_ref', pid, 2, cardRev), `อนุมัติภาพอ้างอิง ${tagOf(pid)}`, 'primary'),
             btn('🔁 เจนตัวละครใหม่ทั้งหมด', pbData('regen', pid, 2, cardRev, 'char'), null, 'secondary', `เจนใหม่ ${tagOf(pid)} char `)]
  }));
  void boxKey;
  return flex(`Gate 2: ภาพอ้างอิง ${refs.length} ภาพ ตอบ ok_ref หรือ เจนใหม่`, { type: 'carousel', contents: pages });
}

// ----------------------------------------------------------------- Gate 3: ตัวร่าง (ภาพตาราง 3x3)
function gate3Messages(m, grids, flags, cardRev, qcModel) {
  const pid = m.project_id;
  const msgs = [];
  const bad = flags.filter(f => f.severity === 'bad');
  const warn = flags.filter(f => f.severity !== 'bad');
  const failed = m.shots.filter(s => s.status === 'failed');
  const recipe = m.settings.upscale.recipe;
  const R = RECIPES[recipe] || RECIPES.none;
  const pages = grids.slice(0, 10).map(g => bubble({
    size: 'giga',
    hero: { type: 'image', url: g.url, size: 'full', aspectMode: 'fit', aspectRatio: `${g.width}:${g.height}`, backgroundColor: '#000000', action: { type: 'uri', uri: g.url } },
    body: [tx(`หน้า ${g.page} · ช็อต #${pad(shotNo(g.shot_ids[0]))}-#${pad(shotNo(g.shot_ids[g.shot_ids.length - 1]))}`, { size: 'xs', color: C.mute }),
           ...flags.filter(f => g.shot_ids.includes(f.shot_id)).slice(0, 5).map(f =>
             tx(`${f.severity === 'bad' ? '🔴' : '🟡'} #${pad(shotNo(f.shot_id))}${f.aspect && QC_ASPECT_TH[f.aspect] ? ' [' + QC_ASPECT_TH[f.aspect] + ']' : ''} ${cut(f.issue_th, 80)}`, { size: 'xs', color: f.severity === 'bad' ? C.bad : C.warn }))]
  }));
  const est = Math.round(m.shots.length * R.sec_per_shot / 60);
  const summary = bubble({
    header: header(`Gate 3 · ตัวร่างรอบ ${(m.gates.gate3_drafts.round || 0) + 1}`, `${tagOf(pid)} · ${m.shots.length} ช็อต 864x480`),
    body: [
      tx(bad.length ? `Gemini พบปัญหาชัดเจน ${bad.length} ช็อต: ${bad.map(f => shotNo(f.shot_id)).join(', ')}` : 'Gemini ไม่พบปัญหาร้ายแรง', { color: bad.length ? C.bad : C.ok, weight: 'bold' }),
      ...(warn.length ? [tx(`ควรดู ${warn.length} ช็อต: ${warn.map(f => shotNo(f.shot_id)).join(', ')}`, { color: C.warn, size: 'xs' })] : []),
      ...(failed.length ? [tx(`เรนเดอร์ไม่สำเร็จ ${failed.length} ช็อต: ${failed.map(s => shotNo(s.shot_id)).join(', ')} (ต้อง retry ก่อนอัพสเกล)`, { color: C.bad, size: 'xs' })] : []),
      sep(),
      tx(`อัพสเกล: ${R.th}${R.label ? ' → ' + R.label : ''}${est ? ` ประมาณ ${est} นาที` : ''}`, { size: 'xs' }),
      tx('สั่งเรนเดอร์ใหม่: พิมพ์ retry ตามด้วยเลขช็อต เช่น retry 4, 12 ฝนน้อยลง', { size: 'xs', color: C.mute }),
      ...(qcModel ? [tx(`Vision QC: ${qcModel}`, { size: 'xxs', color: C.mute })] : [])
    ],
    footer: [
      ...(failed.length ? [] : [btn(`⬆️ อัพสเกลทั้งหมด (${R.label || 'ไม่อัพ'})`, pbData('upscale', pid, 3, cardRev), `อัพสเกล ${tagOf(pid)}`, 'primary')]),
      ...(bad.length || failed.length ? [btn(`🔁 retry ${bad.concat(failed.map(s => ({ shot_id: s.shot_id }))).map(f => shotNo(f.shot_id)).filter((v, i, a) => a.indexOf(v) === i).slice(0, 12).join(',')}`,
        pbData('retry', pid, 3, cardRev, bad.map(f => f.shot_id).concat(failed.map(s => s.shot_id)).filter((v, i, a) => a.indexOf(v) === i).slice(0, 12).join(',')), null, 'secondary')] : []),
      btn('✏️ เลือกช็อตเอง', pbData('retry', pid, 3, cardRev), null, 'secondary', `retry ${tagOf(pid)} `)
    ]
  });
  msgs.push(flex(`Gate 3: ตัวร่าง ${m.shots.length} ช็อต${bad.length ? ` มีปัญหา ${bad.length}` : ''} ตอบ upscale หรือ retry`, { type: 'carousel', contents: [summary].concat(pages).slice(0, 12) }));
  if (recipe !== 'none' && !failed.length) {
    msgs[0].quickReply = { items: Object.keys(RECIPES).filter(k => k !== recipe).map(k => ({ type: 'action', action: {
      type: 'postback', label: cut(`อัพสเกล ${RECIPES[k].label || 'ไม่อัพ'} ${k === 'none' ? '' : RECIPES[k].th}`, 20), data: pbData('upscale', pid, 3, cardRev, k),
      displayText: `อัพสเกล ${tagOf(pid)} ${k}` } })) };
  }
  return msgs;
}

// ----------------------------------------------------------------- Gate 4: ไฟล์ตัวเต็ม
const QC_TH = { passed: '✅ ผ่าน', warn: '⚠️ มีข้อสังเกต', failed: '❌ ไม่ผ่าน' };
/** สรุป Final QC (ffprobe + blackdetect + volumedetect จาก NUC) บนการ์ด Gate 4 */
function finalQcRows(m) {
  const q = m.final_qc;
  if (!q) return [];
  const out = [row('Final QC', `${QC_TH[q.status] || q.status} · ภาพ ${Number(q.video_s).toFixed(2)}s / เสียง ${q.audio_s == null ? '-' : Number(q.audio_s).toFixed(2) + 's'}`),
    row('ระดับเสียง', q.mean_volume_db == null ? '-' : `เฉลี่ย ${q.mean_volume_db} dB · สูงสุด ${q.max_volume_db} dB`)];
  if (m.settings && m.settings.subtitle_enabled) out.push(row('ซับไตเติล', q.subtitles ? 'ฝังแล้ว' : 'ไม่มีบรรทัดซับ'));
  (q.issues || []).slice(0, 4).forEach(i => out.push(tx(`${i.severity === 'fail' ? '❌' : '⚠️'} ${cut(i.message_th, 110)}`, { size: 'xs', color: i.severity === 'fail' ? C.bad : C.warn, wrap: true })));
  return out;
}
function gate4Card(m, info, cardRev) {
  const pid = m.project_id;
  const p = m.final.probe || {};
  return flex(`Gate 4: ไฟล์ตัวเต็ม ${m.title} พร้อมแล้ว ตอบ ok_final หรือ reassemble`, bubble({
    header: header('Gate 4 · ไฟล์ตัวเต็ม', tagOf(pid), C.ok),
    body: [tx(m.title, { weight: 'bold', size: 'lg' }),
      row('ความยาว', p.duration_s ? `${fmtDur(p.duration_s)} นาที (${p.frames} เฟรม)` : '-'),
      row('ขนาด', p.width ? `${p.width}x${p.height} · ${(p.bytes / 1048576).toFixed(1)} MB` : '-'),
      row('อัพสเกล', (RECIPES[m.settings.upscale.recipe] || RECIPES.none).th),
      row('CU ที่ใช้', m.stats.est_cu_used != null ? `${m.stats.est_cu_used.toFixed(2)} CU` : '-'),
      ...finalQcRows(m),
      tx('ดูไฟล์บน Drive แล้วกดอนุมัติ ระบบจะล้างไฟล์พักใน 04_Chunks ให้', { size: 'xs', color: C.mute })],
    footer: [...(info.view_url ? [uriBtn('▶️ เปิดวิดีโอบน Drive', info.view_url)] : []),
      btn('✅ ผ่าน ส่งงาน', pbData('ok_final', pid, 4, cardRev), `อนุมัติไฟล์ตัวเต็ม ${tagOf(pid)}`, 'primary'),
      btn('🔁 ต่อไฟล์ใหม่', pbData('reassemble', pid, 4, cardRev), null, 'secondary', `reassemble ${tagOf(pid)} `)]
  }));
}

// ----------------------------------------------------------------- สถานะ / วิธีใช้
function statusCard(projects, cu, q) {
  const act = projects.filter(p => p.active).slice(0, 10);
  const body = [];
  if (!act.length) body.push(tx('ไม่มีงานที่ทำอยู่', { color: C.mute }));
  act.forEach(p => {
    const waiting = Object.keys(p.gates || {}).find(g => p.gates[g].status === 'waiting');
    const st = p.stats || {};
    const by = st.by_status || {};
    body.push({ type: 'box', layout: 'vertical', margin: 'md', contents: [
      tx(`${tagOf(p.project_id)} · ${cut(p.title, 40)}`, { weight: 'bold', size: 'sm' }),
      tx(`${STAGE_TH[p.stage] || p.stage}${waiting ? ' ⏳' : ''}${st.shot_count ? ` · ช็อต ${st.shot_count} (ร่างเสร็จ ${(by.review || 0) + (by.pending_upscale || 0) + (by.upscaling || 0) + (by.done || 0)}, อัพเสร็จ ${by.done || 0}, ล้ม ${by.failed || 0})` : ''}`, { size: 'xs', color: C.mute }),
      ...(p.error ? [tx('⚠️ ' + cut(p.error.message || p.error, 100), { size: 'xs', color: C.bad })] : [])] });
  });
  body.push(sep());
  if (cu && cu.found) body.push(row('CU คงเหลือ', `${cu.balance} CU (L4 ~${cu.hours_left_l4} ชม.) · Colab เปิดอยู่ ${cu.active_sessions.length}`, cu.balance < cfg().cuLow ? C.bad : undefined));
  if (q) body.push(row('คิว Colab', `${q.jobs.filter(j => j.status === 'queued').length} รอ · ${q.jobs.filter(j => j.status === 'running').length} ทำอยู่ · worker ${q.workers.length}${q.paused ? ' · หยุดชั่วคราว' : ''}`));
  return flex('สถานะ RMB AutoFlow', bubble({ header: header('สถานะ RMB AutoFlow', nowIso().slice(0, 16).replace('T', ' ')), body }));
}

const HELP_TH = [
  'RMB AutoFlow คำสั่งใน LINE',
  '',
  'เริ่มงานใหม่',
  '• ส่งไฟล์เพลง (.mp3/.wav) แล้วพิมพ์ /mv ชื่อเพลง [9:16] [2k]',
  '• /t2v โจทย์คลิปสั้น  • /drama โจทย์ละคร [2 นาที]',
  '• ส่งรูปแล้วพิมพ์ /i2v โจทย์ (ใช้รูปเป็นภาพอ้างอิง)',
  '• เติม claude ในคำสั่ง ถ้าจะให้ Claude Desktop เขียนบท (ค่าเริ่มต้น Gemini)',
  '',
  'Gate (กดปุ่มบนการ์ดได้เลย หรือพิมพ์)',
  '1 บท: ok_sb / แก้บท ข้อความ',
  '2 ภาพอ้างอิง: ok_ref / เจนใหม่ char|obj|loc|ref_id ข้อความ',
  '3 ตัวร่าง: retry 4, 12 [ข้อความ] / เทค 4 1 (กลับไปใช้เทคเก่า) / upscale [1080p|2k|seedvr2|none]',
  '4 ตัวเต็ม: ok_final / reassemble',
  '',
  'อื่น ๆ: สถานะ · pause · resume · cancel #ชื่องาน',
  'มีหลายงาน ใส่ #ชื่องาน ในข้อความ เช่น ok_sb #RainyBangkok'
].join('\n');

// ===================================================================== 06_parse: แปลงข้อความ / postback จาก LINE เป็นคำสั่ง

const CMD_GATE = { ok_sb: 1, edit_sb: 1, ok_ref: 2, regen: 2, retry: 3, upscale: 3, take: 3, ok_final: 4, reassemble: 4 };
const RECIPE_WORDS = { '1080p': 'flashvsr', flashvsr: 'flashvsr', fhd: 'flashvsr', seedvr2: 'seedvr2', seedvr: 'seedvr2',
  '2k': 'seedvr2_flashvsr', seedvr2_flashvsr: 'seedvr2_flashvsr', smart: 'smart', 'สมาร์ท': 'smart', none: 'none', 'ไม่อัพ': 'none', 'ไม่อัพสเกล': 'none' };

function parsePostback(data) {
  const o = {};
  String(data || '').split('&').forEach(kv => {
    const i = kv.indexOf('=');
    if (i > 0) o[kv.slice(0, i)] = decodeURIComponent(kv.slice(i + 1));
  });
  if (!o.a) return null;
  const cmd = { command: o.a, project_id: o.p || null, gate: GATES[Number(o.g)] || null, card_rev: Number(o.r) || null, args: {}, raw: data };
  if (o.x) {
    if (o.a === 'retry') cmd.args.shot_ids = parseShotIds(o.x);
    else if (o.a === 'regen') Object.assign(cmd.args, regenTarget(o.x));
    else if (o.a === 'upscale') cmd.args.recipe = RECIPE_WORDS[o.x] || null;
  }
  return cmd;
}

function parseShotIds(s) {
  const out = [];
  String(s).replace(/S(?=\d)/gi, '').split(/[\s,、]+/).forEach(tok => {
    const r = tok.match(/^(\d{1,2})(?:-(\d{1,2}))?$/);
    if (!r) return;
    const a = Number(r[1]), b = r[2] ? Number(r[2]) : a;
    for (let i = Math.min(a, b); i <= Math.max(a, b) && out.length < 99; i++) if (i >= 1 && i <= 99) out.push(sid(i));
  });
  return out.filter((v, i, a) => a.indexOf(v) === i);
}
function regenTarget(word) {
  const w = String(word || '').toLowerCase();
  if (['char', 'character', 'ตัวละคร'].includes(w)) return { box: 'char' };
  if (['obj', 'object', 'สิ่งของ', 'ของ'].includes(w)) return { box: 'obj' };
  if (['loc', 'location', 'สถานที่', 'ฉาก'].includes(w)) return { box: 'loc' };
  if (/^(char|obj|loc)_[a-z0-9_]+$/.test(w)) return { ref_ids: [w] };
  return {};
}

/**
 * ข้อความ -> { kind: 'gate'|'global'|'new'|'status'|'help'|'none', command, args, tag }
 * tag = ชื่องานที่ระบุด้วย #ชื่อ (ไม่ระบุ = ใช้งานที่รอ Gate นั้นล่าสุด)
 */
function parseText(input) {
  let t = String(input || '').replace(/　/g, ' ').trim();
  let tag = null;
  t = t.replace(/#([0-9]{8}_)?([A-Za-z0-9][A-Za-z0-9_-]{0,47})/, (all, d, name) => { tag = (d || '') + name; return ' '; }).replace(/\s+/g, ' ').trim();
  const low = t.toLowerCase();
  const first = low.split(' ')[0];
  const rest = t.slice(first.length).trim();
  const two = low.split(' ').slice(0, 2).join(' ');
  const out = (kind, command, args) => ({ kind, command, args: args || {}, tag, raw: String(input).slice(0, 2000) });

  if (/^\/(mv|t2v|drama|i2v|short)\b/.test(low)) return parseNew(first.slice(1), rest, tag, input);
  if (['สถานะ', 'status', '/status', 'สถานะงาน'].includes(low)) return out('status', 'status');
  if (['help', '/help', 'ช่วย', 'วิธีใช้', 'คำสั่ง', '?'].includes(low)) return out('help', 'help');

  if (['ok_sb', 'oksb', 'อนุมัติบท', 'ผ่านบท', 'บทโอเค'].includes(first) || two === 'ok sb') return out('gate', 'ok_sb');
  if (['edit_sb', 'แก้บท', 'editsb'].includes(first)) return rest ? out('gate', 'edit_sb', { text: rest }) : out('invalid', 'edit_sb', { hint: 'พิมพ์สิ่งที่อยากแก้ต่อท้าย เช่น แก้บท ช็อต 5 ให้ฝนหยุด' });
  if (['ok_ref', 'okref', 'อนุมัติภาพ', 'ใช้ภาพนี้'].includes(first)) return out('gate', 'ok_ref');
  if (['regen', 'เจนใหม่', 'เจนภาพใหม่'].includes(first)) {
    const w = rest.split(' ')[0] || '';
    const tg = regenTarget(w);
    const note = Object.keys(tg).length ? rest.slice(w.length).trim() : rest;
    return out('gate', 'regen', Object.assign(tg, note ? { text: note } : {}));
  }
  if (['retry', 'รีเรนเดอร์', 'แก้ช็อต', 'เรนเดอร์ใหม่', 'ทำใหม่'].includes(first)) {
    const m = rest.match(/^((?:S?\d{1,2}(?:\s*-\s*S?\d{1,2})?)(?:\s*[, ]\s*S?\d{1,2}(?:\s*-\s*S?\d{1,2})?)*)(.*)$/i);
    const ids = m ? parseShotIds(m[1].replace(/\s*-\s*/g, '-')) : [];
    if (!ids.length) return out('invalid', 'retry', { hint: 'ระบุเลขช็อต เช่น retry 4, 12 หรือ retry 3-5' });
    const note = m[2].trim();
    return out('gate', 'retry', Object.assign({ shot_ids: ids }, note ? { text: note } : {}));
  }
  if (['take', 'เทค', 'ใช้เทค', 'เลือกเทค'].includes(first)) {
    // "เทค 4 2" = ช็อต 4 กลับไปใช้เทค (attempt) 2 ที่เคยเรนเดอร์ไว้
    const m = rest.match(/^S?(\d{1,2})\s*(?:[,/ ]\s*|_?a)(\d{1,2})\s*$/i);
    if (!m) return out('invalid', 'take', { hint: 'ระบุช็อตและเทค เช่น เทค 4 2 (ช็อต 4 ใช้เทคที่ 2)' });
    return out('gate', 'take', { shot_ids: [sid(Number(m[1]))], take_id: `${sid(Number(m[1]))}_a${Number(m[2])}` });
  }
  if (['upscale', 'อัพสเกล', 'อัปสเกล'].includes(first)) {
    const w = (rest.split(' ')[0] || '').toLowerCase();
    return out('gate', 'upscale', RECIPE_WORDS[w] ? { recipe: RECIPE_WORDS[w] } : {});
  }
  if (['ok_final', 'okfinal', 'ผ่าน', 'อนุมัติ', 'ส่งงาน', 'อนุมัติไฟล์'].includes(first)) return out('gate', 'ok_final');
  if (['reassemble', 'ต่อใหม่', 'ต่อไฟล์ใหม่'].includes(first)) return out('gate', 'reassemble', rest ? { text: rest } : {});
  if (['pause', 'หยุด', 'พัก'].includes(first)) return out('global', 'pause');
  if (['resume', 'ทำต่อ', 'เริ่มต่อ'].includes(first)) return out('global', 'resume');
  if (['cancel', 'ยกเลิก'].includes(first)) return out('global', 'cancel');
  return out('none', null);
}

/** /mv ชื่อเพลง [9:16] [2k|1080p|none] [claude] [2 นาที] [ซับ|ไม่มีซับ] */
function parseNew(kw, rest, tag, raw) {
  const mode = kw === 'mv' ? 'mv' : kw === 'drama' ? 'drama' : 'short';
  const channel = kw === 'mv' ? 'line_mv' : kw === 'i2v' ? 'line_i2v' : 'line_t2v';
  let text = ' ' + rest + ' ';
  const o = { aspect: null, recipe: null, by: null, duration: null, sub: null };
  text = text.replace(/\s(9:16|16:9|แนวตั้ง|แนวนอน)(?=\s)/i, (a, v) => { o.aspect = v === '9:16' || v === 'แนวตั้ง' ? '9:16' : '16:9'; return ' '; });
  text = text.replace(/\s(1080p|2k|seedvr2|flashvsr|smart|สมาร์ท|none|ไม่อัพสเกล)(?=\s)/i, (a, v) => { o.recipe = RECIPE_WORDS[v.toLowerCase()]; return ' '; });
  text = text.replace(/\s(ไม่มีซับ|ไม่ใส่ซับ|nosub|no-sub|ซับ|ใส่ซับ|sub|subs|subtitle)(?=\s)/i, (a, v) => { o.sub = !/^(ไม่|no)/i.test(v); return ' '; });
  text = text.replace(/\s(claude|gemini)(?=\s)/i, (a, v) => { o.by = v.toLowerCase() === 'claude' ? 'claude_desktop' : 'gemini'; return ' '; });
  text = text.replace(/\s(\d{1,3}(?:\.\d)?)\s*(นาที|min|m|วินาที|วิ|s|sec)(?=\s)/i, (a, n, u) => { o.duration = /^(นาที|min|m)$/i.test(u) ? Number(n) * 60 : Number(n); return ' '; });
  text = text.replace(/\s+/g, ' ').trim();
  return { kind: 'new', command: 'new', mode, channel, tag, raw: String(raw).slice(0, 2000),
           args: { text, aspect: o.aspect, recipe: o.recipe, storyboard_by: o.by, target_duration_s: o.duration, subtitle_enabled: o.sub } };
}

/** ชื่อโปรเจกต์ภาษาอังกฤษจาก tag / ชื่อเรื่อง (ถ้าเป็นภาษาไทยล้วนใช้ Project + เวลา) */
function projectNameFrom(tag, title) {
  if (tag && /^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/.test(tag)) return tag;
  const words = String(title || '').normalize('NFKD').replace(/[^A-Za-z0-9 ]/g, ' ').trim().split(/\s+/).filter(Boolean);
  const name = words.map(w => w[0].toUpperCase() + w.slice(1)).join('').slice(0, 40);
  return /^[A-Za-z0-9]/.test(name) ? name : 'Project' + hms().slice(0, 4);
}

/** หาโปรเจกต์เป้าหมายของคำสั่ง: #ชื่อ > งานที่รอ Gate นั้นล่าสุด > งานที่ active ล่าสุด */
function resolveProject(projects, tag, gate) {
  if (tag) {
    const t = tag.toLowerCase();
    const hit = projects.filter(p => p.project_id.toLowerCase() === t || projectName(p.project_id).toLowerCase() === t);
    return hit.sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1))[0] || null;
  }
  const act = projects.filter(p => p.active);
  if (gate) {
    const w = act.filter(p => p.gates && p.gates[gate] && ['waiting', 'changes_requested'].includes(p.gates[gate].status) && p.stage === gate);
    if (w.length) return w.sort((a, b) => (a.gates[gate].sent_at < b.gates[gate].sent_at ? 1 : -1))[0];
  }
  return act[0] || null;
}

// ===================================================================== 07_engine: ตัวเดินงานของแต่ละโปรเจกต์ (idempotent control loop)
// advance(pid) อ่าน manifest ล่าสุดแล้วทำ "ขั้นถัดไป" ของ stage ปัจจุบัน เรียกซ้ำกี่ครั้งก็ได้:
//  - งานบน NUC ใช้ idempotency key (ค้นงานเดิมด้วย GET /jobs?key=) ไม่ส่งงานซ้ำ
//  - การเขียน manifest ผ่าน Broker ใช้ expected_rev / key กันชนและกันทำซ้ำ
//  - งานแพง (Gemini) ถือ try_lock ของ Broker
// ถูกเรียกจาก: schedule 2 นาที (WF2), callback ของ NUC (WF2), คำสั่ง LINE และใบงานใหม่ (WF1) ไม่มี Wait node

const TERMINAL = ['done', 'cancelled', 'failed'];
const DIALOG_RATE = 9; // ตัวอักษรไทยต่อวินาทีโดยประมาณ (ใช้เตือนบทพูดยาว)

function countStage(m, stage) { return (m.stage_history || []).filter(h => h.stage === stage).length; }
function lastAccepted(g, cmds) {
  const list = (g.commands || []).filter(c => c.result === 'accepted' && (!cmds || cmds.includes(c.command)));
  return list[list.length - 1] || null;
}
function applied(m, key) { return (m.applied_keys || []).includes(key); }
function toOf(m) { return (m.line && m.line.to) || cfg().lineDefaultTo; }

async function notify(m, msgs, key) {
  try { await linePush(toOf(m), [].concat(msgs), key); } catch (e) { log('notify ' + e.message); }
}
async function notifyOnce(m, key, minutes, msgs) {
  if (!once(key, minutes)) return;
  await notify(m, msgs, key + ':' + Math.floor(Date.now() / (minutes * 60000)));
}
/** บันทึกข้อผิดพลาดระดับโปรเจกต์ + แจ้ง LINE (ไม่ซ้ำภายใน 60 นาที) */
async function projectError(m, stage, code, message) {
  const prev = m.error && m.error.message === message ? m.error.count : 0;
  try {
    await patch(m, [{ path: 'error', value: { stage, code, message: cut(message, 1000), at: nowIso(), by: 'n8n', count: prev + 1 } }], null);
  } catch (e) { log('error patch ' + e.message); }
  await notifyOnce(m, `err:${m.project_id}:${sha256(message).slice(0, 12)}`, 60,
    text(`⚠️ ${tagOf(m.project_id)} ${STAGE_TH[m.stage] || m.stage}: ${cut(message, 600)}`));
}
async function clearError(m) { if (m.error) await patch(m, [{ path: 'error', value: null }], null); }

// ----------------------------------------------------------------- งานบน NUC
async function nucByKey(key) {
  const c = cfg();
  const path = '/jobs?key=' + encodeURIComponent(key);
  const res = await http({ method: 'GET', url: c.nucUrl + path, json: false, headers: nucHeaders(path), timeout: 30000 }, 3, 'NUC job');
  if (res.statusCode === 404) return null;
  const out = bodyJson(res.body);
  if (!out.ok) throw new RmbError('NUC', 'NUC jobs: ' + (out.error || res.statusCode));
  return out.job;
}
/** หางานเดิมจาก key ถ้าไม่มี (หรือล้มและพ้นช่วงพัก 20 นาที) ส่งใหม่ด้วย args ที่ได้จาก argsFn -> job (status queued|running|done|failed) */
async function nucEnsure(kind, key, argsFn) {
  let job = await nucByKey(key);
  if (job && job.status !== 'failed') return job;
  if (job && !once('nucretry:' + key, 20)) return job;
  const args = await argsFn();
  return (await nucJob(kind, args, key)).job;
}
async function nucFailed(m, stage, job, what) {
  const e = job.error || {};
  await projectError(m, stage, e.code === 'VALIDATION' ? 'VALIDATION' : 'UNKNOWN', `${what} ล้มบน NUC: ${cut(e.message || '-', 500)} (ระบบลองใหม่อัตโนมัติทุก 20 นาที)`);
}

// ----------------------------------------------------------------- ส่งการ์ด Gate
async function sendGateCard(m, gate, previews, build) {
  const pid = m.project_id;
  const r = await broker('mark_card_sent', { project_id: pid, gate, previews: previews || [], expected_rev: m.rev },
    `n8n:${pid}:card:${gate}:${m.gates[gate].round + 1}`);
  let cardRev = r.data && r.data.card_rev;
  if (!cardRev) cardRev = (await getManifest(pid)).gates[gate].card_rev;
  m.rev = r.rev;
  try {
    await linePush(toOf(m), build(cardRev), `card:${pid}:${gate}:${cardRev}`);
  } catch (e) {
    // ส่งไม่ออก: ตั้งกลับเป็น not_started ให้รอบหน้าส่งใหม่
    await patch(m, [{ path: `gates.${gate}.status`, value: 'not_started' }], null);
    throw e;
  }
  return cardRev;
}

// ----------------------------------------------------------------- manifest ใหม่จากใบงาน
function newManifest(ticket, pid, opts = {}) {
  const r = ticket.request || {};
  const mode = r.mode || 'short';
  const flow = flowFromTicket(ticket);
  const tm = flow.timing_mode;
  const aspect = r.aspect || cfg().defaultAspect;
  const portrait = aspect === '9:16';
  const recipe = r.upscale_recipe || cfg().defaultRecipe;
  const R = RECIPES[recipe] || RECIPES.flashvsr;
  const w = portrait ? 480 : 864, h = portrait ? 864 : 480;
  const t = nowIso();
  const gate = () => ({ status: 'not_started', round: 0, sent_at: null, decided_at: null, decided_by: null, card_rev: null, previews: [], commands: [] });
  const line = ticket.line || {};
  return {
    schema: 'rmb-autoflow/manifest@1', project_id: pid, title: cut(r.title || projectName(pid), 120), mode,
    trigger: { channel: ticket.channel, received_at: ticket.created_at || t, ticket_path: '01_Input/ticket.json', command_text: opts.command_text || null },
    created_at: t, updated_at: t, updated_by: 'n8n', rev: 1, applied_keys: [], stage: 'intake',
    stage_history: [{ stage: 'intake', at: t, by: 'n8n', note: `ใบงาน ${ticket.ticket_id}` }],
    settings: {
      aspect, audio_source: tm === 'beat_grid' ? 'master_song' : tm === 'speech_driven' ? 'voiceover_tts' : (mode === 'short' ? 'none' : 'ai_generated'),
      entry_type: flow.entry_type, timing_mode: tm, auto_trim_silence: tm === 'speech_driven' && !!cfg().autoTrimSilence,
      draft: { preset: 'h3_ref2va_singularity_turbo', width: w, height: h, target_seconds: 6, fps: FPS, frame_rule: '17k+5',
        render_frames_allowed: RENDER_FRAMES.slice(), trim_frames_range: [TRIM_MIN, TRIM_MAX], seed_base: crypto.randomBytes(4).readUInt32BE(0) >>> 1,
        chain_max: 4, steps: 4, upscale_in_draft: false, free_vram_after_each_shot: true },
      upscale: { recipe, target_label: R.label, target_width: recipe === 'none' ? null : w * R.scale, target_height: recipe === 'none' ? null : h * R.scale, tool_tag: R.tag },
      voice: tm === 'speech_driven' ? { provider: 'elevenlabs', model_id: 'eleven_multilingual_v2', output_format: 'pcm_48000', bgm_path: null, bgm_gain_db: -18 } : null,
      timezone: 'Asia/Bangkok', cu_budget: null,
      subtitle_enabled: typeof r.subtitle_enabled === 'boolean' ? r.subtitle_enabled : !!cfg().subtitlesDefault
    },
    inputs: { master_audio: null, lyrics_path: null, plot_path: null, source_images: [] },
    files: { storyboard: null, audio_map: null },
    line: { to: line.to || cfg().lineDefaultTo, to_type: line.to_type || 'user', last_push_at: null, last_reply_token_used: null, processed_event_ids: [] },
    gates: { gate1_storyboard: gate(), gate2_references: gate(), gate3_drafts: gate(), gate4_final: gate() },
    references: [], shots: [], grids: [],
    final: { status: 'not_started', path: null, probe: null, sha256: null, drive_file_id: null, share_url: null, assembled_at: null, delivered_at: null, colab_shutdown_reminded_at: null },
    cleanup: { policy: 'after_ok_final_or_48h', chunks_deleted_at: null, deleted_bytes: 0 },
    stats: { shot_count: 0, by_status: { pending_draft: 0, rendering_draft: 0, review: 0, pending_upscale: 0, upscaling: 0, done: 0, failed: 0 },
             draft_attempts_total: 0, render_seconds_total: 0, upscale_seconds_total: 0, est_cu_used: 0 },
    error: null
  };
}
/** ไฟล์ใน 01_Input ตาม role ของใบงาน (ชื่อหลังตัด ticket_id_ ออก) */
function ticketInputs(ticket) {
  const out = { master_audio: null, lyrics: null, plot: null, source_images: [], voice: [], refs: [] };
  (ticket.files || []).forEach(f => {
    const clean = f.name.indexOf(ticket.ticket_id + '_') === 0 ? f.name.slice(ticket.ticket_id.length + 1) : f.name;
    const dest = { master_audio: '01_Input', voice_audio: '01_Input/voice', lyrics: '01_Input', song_meta: '01_Input', plot: '01_Input', source_image: '01_Input/source_images',
      ref_character: '03_References/Character', ref_object: '03_References/Object', ref_location: '03_References/Location' }[f.role] || '01_Input';
    const p = dest + '/' + clean;
    if (f.role === 'master_audio') out.master_audio = p;
    else if (f.role === 'lyrics') out.lyrics = p;
    else if (f.role === 'plot') out.plot = p;
    else if (f.role === 'source_image') out.source_images.push(p);
    else if (f.role === 'voice_audio') out.voice.push(p);
    else if (f.role.startsWith('ref_')) out.refs.push({ path: p, role: f.role, name: clean });
  });
  return out;
}

// ----------------------------------------------------------------- advance
async function advance(pid, opts = {}) {
  const owner = 'adv-' + rand4() + Date.now().toString(36);
  const lockName = 'adv:' + pid;
  if (!opts.noLock) {
    let got = false;
    for (let i = 0; i < (opts.lockTries || 1) && !got; i++) {
      if (i) await sleep(5000);
      got = await tryLock(lockName, 900, owner);
    }
    if (!got) return { project_id: pid, skipped: 'locked' };
  }
  const trail = [];
  try {
    for (let i = 0; i < 8; i++) {
      const m = await getManifest(pid);
      if (TERMINAL.includes(m.stage) || m.stage === 'paused') { trail.push(m.stage); break; }
      const before = m.stage + ':' + m.rev;
      const fn = STAGES[m.stage];
      if (!fn) break;
      let r;
      try {
        r = await fn(m, opts);
      } catch (e) {
        if (e.code === 'CONFLICT' || e.code === 'STALE_REVISION') { trail.push(m.stage + ':conflict'); continue; }
        const st = { audio_analysis: 'audio', audio_slicing: 'audio', storyboard_writing: 'storyboard', gate1_storyboard: 'storyboard', voice_tts: 'audio',
          references: 'references', gate2_references: 'references', drafting: 'draft', gate3_drafts: 'grid', upscaling: 'upscale', assembling: 'assemble', gate4_final: 'assemble' }[m.stage] || 'intake';
        await projectError(m, st, e.code === 'CONFIG' || e.code === 'VALIDATION' ? 'VALIDATION' : e.code === 'API_ERROR' ? 'API_ERROR' : 'UNKNOWN', e.message);
        trail.push(m.stage + ':error');
        break;
      }
      trail.push(m.stage + ':' + (r || 'wait'));
      if (r !== 'again') break;
      const after = await getManifest(pid);
      if (after.stage + ':' + after.rev === before) break;
    }
  } finally {
    if (!opts.noLock) await unlock(lockName, owner);
  }
  return { project_id: pid, trail };
}

const STAGES = {
  // ----- รับงาน: เช็กไฟล์ที่จำเป็นแล้วเลือกเส้นทาง
  async intake(m) {
    const tk = await readJsonFile(m.project_id, '01_Input/ticket.json', true);
    if (timingMode(m) === 'beat_grid') {
      const ins = tk ? ticketInputs(tk) : {};
      if (!ins.master_audio && !(m.inputs.master_audio)) {
        await projectError(m, 'intake', 'MISSING_FILE', 'งาน MV ต้องมีไฟล์เพลง ส่งไฟล์เพลงในแชตแล้วพิมพ์ /mv ใหม่');
        await setStage(m, 'failed', 'ไม่มีไฟล์เพลง');
        return 'stop';
      }
      await setStage(m, 'audio_analysis', 'Gemini ฟังเพลงเต็ม');
    } else {
      await setStage(m, 'storyboard_writing', storyboardBy(tk) === 'gemini' ? 'Gemini เขียนบท' : 'Claude Desktop เขียนบท');
    }
    return 'again';
  },

  // ----- Gemini ฟังเพลงทั้งเพลง -> ส่ง NUC หั่นตามกริดเฟรม (audio_map.json)
  async audio_analysis(m) {
    const pid = m.project_id;
    const key = `slice:${pid}:${countStage(m, 'audio_analysis')}`;
    const existing = await nucByKey(key);
    if (existing && existing.status !== 'failed') { await setStage(m, 'audio_slicing', 'NUC ' + existing.job_id); return 'again'; }
    const lk = 'gemini-an:' + pid, owner = 'an-' + rand4();
    if (!(await tryLock(lk, 1200, owner))) return 'wait';
    try {
      const tk = await readJsonFile(pid, '01_Input/ticket.json', true);
      const ins = tk ? ticketInputs(tk) : {};
      const src = ins.master_audio || (m.inputs.master_audio && m.inputs.master_audio.path);
      const audio = await nucGetFile(pid, src);
      const lyr = await readFile(pid, '01_Input/lyrics.txt', true);
      const hint = (lyr && lyr.text) || (tk && tk.request.music && tk.request.music.lyrics_text) || null;
      const dur = audio.duration_s || (audio.buffer.length / (SAMPLE_RATE * 4));
      const analysis = await analyzeSong(audio, dur, hint, m.title);
      const job = (await nucJob('slice_audio', { project_id: pid, source_path: src, analysis, kind: 'master_song', grid: 'auto', separate_vocals: null }, key)).job;
      if (hint && !m.inputs.lyrics_path) await patch(m, [{ path: 'inputs.lyrics_path', value: lyr ? '01_Input/lyrics.txt' : null }], null);
      await setStage(m, 'audio_slicing', `Gemini ${analysis.sections.length} ท่อน → NUC ${job.job_id}`);
      return 'again';
    } finally { await unlock(lk, owner); }
  },

  async audio_slicing(m) {
    const pid = m.project_id;
    if (timingMode(m) === 'beat_grid') {
      const job = await nucByKey(`slice:${pid}:${countStage(m, 'audio_analysis')}`);
      if (!job) { await setStage(m, 'audio_analysis', 'ไม่พบงานหั่นเสียง เริ่มใหม่'); return 'again'; }
      if (job.status === 'failed') {
        await nucFailed(m, 'audio', job, 'หั่นเสียง');
        if (once('reslice:' + pid, 20)) await setStage(m, 'audio_analysis', 'หั่นเสียงล้ม ลองใหม่');
        return 'wait';
      }
      if (job.status !== 'done') return 'wait';
      await clearError(m);
      const r = job.result || {};
      await notify(m, text(`🎵 ${tagOf(pid)} ฟังเพลงและหั่นเสียงเสร็จ: ${r.chunks} ช็อต · BPM ${r.bpm} · ร้อง ${(r.labels || {}).VOCAL || 0} / ดนตรี ${(r.labels || {})['B-ROLL'] || 0}`), `sliced:${pid}:${job.job_id}`);
      await setStage(m, 'storyboard_writing', 'หั่นเสียงเสร็จ');
      return 'again';
    }
    // ละคร: หั่นเสียงพากย์รวมตามเลขเฟรมของ storyboard
    const sbRev = m.files.storyboard.approved_rev;
    const job = await nucEnsure('slice_audio', `vslice:${pid}:${sbRev}`, () => ({ project_id: pid, source_path: '01_Input/voice_master.wav',
      analysis: null, kind: 'voiceover_tts', grid: 'storyboard', separate_vocals: false }));
    if (job.status === 'failed') { await nucFailed(m, 'audio', job, 'หั่นเสียงพากย์'); return 'wait'; }
    if (job.status !== 'done') return 'wait';
    await initShotsAndGo(m);
    return 'again';
  },

  // ----- เขียนบท: Gemini (งานด่วน) หรือรอ Claude Desktop บน NUC
  async storyboard_writing(m) {
    const pid = m.project_id;
    const sb = await readJsonFile(pid, '02_Storyboard/storyboard.json', true);
    if (sb && sb.status !== 'approved' && sb.rev >= 1 && (!m.files.storyboard || sb.rev > (m.files.storyboard.rev || 0))) {
      await setStage(m, 'gate1_storyboard', `storyboard rev ${sb.rev} โดย ${sb.author}`);
      return 'again';
    }
    const tk = await readJsonFile(pid, '01_Input/ticket.json', true);
    if (storyboardBy(tk) !== 'gemini') {
      await notifyOnce(m, 'claude-sb:' + pid, 720, text(`✍️ ${tagOf(pid)} รอ Claude Desktop เขียนบท\nเปิด Claude Desktop บน NUC (Project "RMB AutoFlow Showrunner") แล้วพิมพ์:\nเขียนบท ${pid}\n\n(งานถัดไปที่ต้องการให้ Gemini เขียนเอง ให้เติมคำว่า gemini ในคำสั่ง เช่น /drama gemini โจทย์)`));
      return 'wait';
    }
    return geminiWrite(m, null, null);
  },

  // ----- Gate 1
  async gate1_storyboard(m) {
    const pid = m.project_id;
    const g = m.gates.gate1_storyboard;
    if (g.status === 'approved') {
      if (!m.files.storyboard || !m.files.storyboard.approved_rev) {
        const rev = m.files.storyboard ? m.files.storyboard.rev : null;
        await broker('approve_storyboard', { project_id: pid, storyboard_rev: rev, expected_rev: m.rev }, `n8n:${pid}:approve:${rev}`);
        return 'again';
      }
      if (timingMode(m) === 'speech_driven') { await setStage(m, 'voice_tts', 'ElevenLabs สร้างเสียงพากย์'); return 'again'; }
      await initShotsAndGo(m);
      return 'again';
    }
    const sb = await readJsonFile(pid, '02_Storyboard/storyboard.json', true);
    if (!sb) { await setStage(m, 'storyboard_writing', 'ไม่พบ storyboard.json'); return 'again'; }
    const newer = sb.rev > ((m.files.storyboard && m.files.storyboard.rev) || 0);
    if (g.status === 'changes_requested' && !newer) {
      const cmd = lastAccepted(g, ['edit_sb']);
      const tk = await readJsonFile(pid, '01_Input/ticket.json', true);
      const text_ = (cmd && cmd.args && cmd.args.text) || '';
      if (storyboardBy(tk) === 'gemini' || /gemini/i.test(text_)) return geminiWrite(m, sb, text_.replace(/ให้\s*gemini\s*เขียน/i, '').trim() || null);
      await notifyOnce(m, `claude-edit:${pid}:${g.round}`, 720, text(`✍️ ${tagOf(pid)} ส่งคำสั่งแก้ให้ Claude Desktop แล้ว\nเปิด Claude Desktop บน NUC แล้วพิมพ์: แก้บท ${pid}\n(คำสั่ง: ${cut(text_, 300)})`));
      return 'wait';
    }
    if (g.status === 'waiting' && !newer) return 'wait';
    // ต้องส่งการ์ด (ครั้งแรก, ฉบับแก้ใหม่, หรือส่งรอบก่อนไม่ออก)
    const v = await nucValidate(stripMeta(sb), 'storyboard').catch(e => ({ valid: true, skipped: e.message }));
    if (!v.valid) {
      await projectError(m, 'storyboard', 'VALIDATION', `storyboard rev ${sb.rev} ไม่ผ่าน schema:\n` + v.errors.slice(0, 8).join('\n'));
      return 'wait';
    }
    const info = await broker('file_info', { project_id: pid, path: '02_Storyboard/storyboard.json' }).then(r => r.data).catch(() => ({}));
    await patch(m, [{ path: 'files.storyboard', value: { path: '02_Storyboard/storyboard.json', rev: sb.rev, sha256: sb.__sha256, approved_rev: null, approved_sha256: null, updated_at: nowIso() } },
      { path: 'title', value: cut(sb.title_th || m.title, 120) }], `n8n:${pid}:sbfile:${sb.rev}`);
    await clearError(m);
    await sendGateCard(m, 'gate1_storyboard', [], rev => [gate1Card(m, sb, rev, info.view_url)]);
    return 'wait';
  },

  // ----- ละคร: ElevenLabs ทีละบรรทัด -> NUC รวมเป็น voice_master.wav
  async voice_tts(m) {
    const pid = m.project_id;
    const sbRev = m.files.storyboard.approved_rev;
    const key = `vm:${pid}:${sbRev}`;
    const prev = await nucByKey(key);
    if (!prev || prev.status === 'failed') {
      const lk = 'tts:' + pid, owner = 'tts-' + rand4();
      if (!(await tryLock(lk, 1200, owner))) return 'wait';
      try {
        const sb = await readJsonFile(pid, '02_Storyboard/storyboard.json', false);
        const chars = {};
        sb.characters.forEach(c => { chars[c.ref_id] = c; });
        const lines = [];
        // เฉพาะ VOCAL_SYNC ที่มีบทพูด (NATIVE_DIALOGUE ให้ H3 พูดเอง ไม่ต้องเจนเสียง ElevenLabs)
        for (const s of sb.shots.filter(x => x.label === 'DIALOGUE' && x.dialogue && shotType(x) === 'VOCAL_SYNC')) {
          const path = `01_Input/voice/${s.shot_id}.wav`;
          const fi = (await broker('file_info', { project_id: pid, path })).data;
          if (!fi.exists) {
            const slot = s.trim_frames / FPS - 0.35;
            let speed = 1.0;
            const est = s.dialogue.line.length / DIALOG_RATE;
            if (est > slot) speed = clamp(Math.round(est / slot * 100) / 100, 1.0, 1.2);
            const wav = await elevenTts(s.dialogue.line, chars[s.dialogue.speaker_ref] && chars[s.dialogue.speaker_ref].voice, m.settings.voice && m.settings.voice.model_id, speed);
            await broker('write_file', { project_id: pid, path, base64: wav.toString('base64'), mime: 'audio/wav' }, `n8n:${pid}:tts:${s.shot_id}:${sbRev}`);
          }
          lines.push({ shot_id: s.shot_id, path, trim_head_s: s.trim_head_s == null ? null : s.trim_head_s, trim_tail_s: s.trim_tail_s == null ? null : s.trim_tail_s });
        }
        if (!lines.length) { await initShotsAndGo(m); return 'again'; }
        if (prev && !once('nucretry:' + key, 20)) return 'wait';
        await nucJob('build_voice_master', { project_id: pid, lines, lead_in_s: 0.12, tail_s: 0.2, auto_trim_silence: !!m.settings.auto_trim_silence }, key);
      } finally { await unlock(lk, owner); }
      return 'wait';
    }
    if (prev.status === 'failed') return 'wait';
    if (prev.status !== 'done') return 'wait';
    await setStage(m, 'audio_slicing', 'รวมเสียงพากย์เสร็จ');
    return 'again';
  },

  // ----- ภาพอ้างอิง: เจนที่ขาดบน rmb-image-colab (Ideogram 4.6) แล้วทำพรีวิวส่ง Gate 2
  async references(m) {
    const pid = m.project_id;
    if (!m.shots.length) { await initShotsAndGo(m); return 'again'; }
    const need = m.references.filter(r => r.status === 'missing' || r.status === 'rejected');
    if (need.length) {
      const n = countStage(m, 'references');
      const ids = need.map(r => r.ref_id);
      await broker('enqueue', { job: { idempotency_key: `n8n:${pid}:genref:${n}:${sha256(need.map(r => r.ref_id + ':' + (r.attempts || 0)).join(',')).slice(0, 8)}`, project_id: pid, kind: 'gen_references', priority: 3,
        targets: { shot_ids: [], ref_ids: ids }, manifest_rev: m.rev,
        params: { storyboard_rev: m.files.storyboard.approved_rev, aspect: m.settings.aspect, preset: null, upscale_recipe: null, new_seed: n > 1 } } });
      const refs = m.references.map(r => (ids.includes(r.ref_id) ? Object.assign({}, r, { status: 'queued', updated_at: nowIso() }) : r));
      await broker('patch', { project_id: pid, ops: [{ path: 'references', value: refs }], expected_rev: m.rev }, `n8n:${pid}:refq:${n}:${sha256(need.map(r => r.ref_id + ':' + (r.attempts || 0)).join(',')).slice(0, 8)}`);
      await notifyOnce(m, `refq:${pid}:${n}`, 600, text(`🎨 ${tagOf(pid)} สั่งเจนภาพอ้างอิง ${ids.length} ภาพบน rmb-image-colab (Ideogram 4.6): ${ids.join(', ')}\nถ้า Colab ยังไม่เปิด ให้เปิด rmb-image-colab โหมด AutoFlow`));
      return 'wait';
    }
    if (m.references.some(r => r.status === 'queued' || r.status === 'generating')) return 'wait';
    if (!m.references.length) {
      await patch(m, [{ path: 'gates.gate2_references.status', value: 'skipped' }], `n8n:${pid}:g2skip`);
      await setStage(m, 'drafting', 'ไม่มีภาพอ้างอิง');
      return 'again';
    }
    await setStage(m, 'gate2_references', 'ภาพอ้างอิงครบ');
    return 'again';
  },

  async gate2_references(m) {
    const pid = m.project_id;
    const g = m.gates.gate2_references;
    if (g.status === 'approved' || g.status === 'skipped') { await setStage(m, 'drafting', 'อนุมัติภาพอ้างอิง'); return 'again'; }
    const cmd = lastAccepted(g, ['regen']);
    if (g.status === 'changes_requested' && cmd && !applied(m, 'fx:' + cmd.idempotency_key)) return applyRegen(m, cmd);
    if (g.status === 'waiting') return 'wait';
    const sig = sha256(m.references.map(r => r.ref_id + ':' + r.path + ':' + r.attempts + ':' + r.updated_at).join('|')).slice(0, 10);
    const job = await nucEnsure('ref_previews', `refprev:${pid}:${sig}`, () => ({ project_id: pid }));
    if (job.status === 'failed') { await nucFailed(m, 'references', job, 'ย่อภาพอ้างอิง'); return 'wait'; }
    if (job.status !== 'done') return 'wait';
    const refs = job.result.refs || [];
    await sendGateCard(m, 'gate2_references', refs.filter(r => r.path).map(r => r.path).slice(0, 40), rev => [gate2Card(m, refs, rev)]);
    return 'wait';
  },

  // ----- ตัวร่าง 6s บน rmb-video-colab (L4) ช็อตละครั้งพร้อมล้าง VRAM
  async drafting(m) {
    const pid = m.project_id;
    const pend = m.shots.filter(s => s.status === 'pending_draft');
    const busy = m.shots.filter(s => s.status === 'rendering_draft');
    if (pend.length && countStage(m, 'drafting') === 1 && !applied(m, `n8n:${pid}:draftq`)) {
      await broker('enqueue', { job: { idempotency_key: `n8n:${pid}:draft:init`, project_id: pid, kind: 'render_drafts', priority: 5,
        targets: { shot_ids: pend.map(s => s.shot_id), ref_ids: [] }, manifest_rev: m.rev,
        params: { storyboard_rev: m.files.storyboard.approved_rev, aspect: m.settings.aspect, preset: m.settings.draft.preset, upscale_recipe: null, new_seed: false } } });
      await patch(m, [{ path: 'error', value: null }], `n8n:${pid}:draftq`);
      await notify(m, text(`🎬 ${tagOf(pid)} เข้าคิวเรนเดอร์ตัวร่าง ${pend.length} ช็อต (864x480, 6s) บน rmb-video-colab\nเปิด Colab โหมด AutoFlow ถ้ายังไม่เปิด`), `draftq:${pid}`);
      return 'wait';
    }
    if (pend.length || busy.length) return 'wait';
    await setStage(m, 'gate3_drafts', `ตัวร่างครบ ${m.shots.length} ช็อต`);
    return 'again';
  },

  async gate3_drafts(m) {
    const pid = m.project_id;
    const g = m.gates.gate3_drafts;
    if (g.status === 'approved') { await setStage(m, 'upscaling', 'อนุมัติตัวร่าง'); return 'again'; }
    if (m.shots.some(s => s.status === 'pending_draft' || s.status === 'rendering_draft')) {
      const cmd = lastAccepted(g, ['retry']);
      await broker('set_stage', { project_id: pid, stage: 'drafting', note: 'retry ' + ((cmd && cmd.args.shot_ids) || []).join(','), expected_rev: m.rev },
        cmd ? 'fx:' + cmd.idempotency_key : `n8n:${pid}:stage:${m.rev}:drafting`);
      return 'again';
    }
    if (g.status === 'waiting') return 'wait';
    const round = g.round + 1;
    const ids = m.shots.filter(s => s.draft && s.draft.path).map(s => s.shot_id);
    // ภาพตารางรอบนี้ (ไม่มีธง) -> Gemini Vision QC -> ภาพตารางพร้อมธง
    const g0 = await nucEnsure('contact_sheet', `grid0:${pid}:r${round}`, () => ({ project_id: pid, round, flags: [], qc_model: null, shot_ids: ids }));
    if (g0.status === 'failed') { await nucFailed(m, 'grid', g0, 'ทำภาพตาราง'); return 'wait'; }
    if (g0.status !== 'done') return 'wait';
    let qcModel = null, flags = [];
    const g1 = await nucEnsure('contact_sheet', `grid1:${pid}:r${round}`, async () => {
      const imgs = {};
      for (const gr of g0.result.grids) {
        const res = await http({ method: 'GET', url: gr.url, encoding: 'arraybuffer', json: false, timeout: 60000 }, 3, 'grid image');
        if (res.statusCode === 200) imgs[gr.page] = bodyBuffer(res.body);
      }
      try {
        const qc = await qcGrids(m, g0.result.grids, imgs);
        flags = qc.flags; qcModel = qc.model;
      } catch (e) { log('QC ' + e.message); }
      return { project_id: pid, round, flags, qc_model: qcModel, shot_ids: ids };
    });
    if (g1.status === 'failed') { await nucFailed(m, 'grid', g1, 'ทำภาพตาราง (QC)'); return 'wait'; }
    if (g1.status !== 'done') return 'wait';
    const grids = g1.result.grids || [];
    const vq = grids.reduce((a, gr) => a.concat(((gr.vision_qc && gr.vision_qc.flags) || [])), []);
    const allFlags = vq.length ? vq : flags;
    const model = (grids[0] && grids[0].vision_qc && grids[0].vision_qc.model) || qcModel;
    await sendGateCard(m, 'gate3_drafts', grids.map(gr => gr.path).slice(0, 40), rev => gate3Messages(m, grids, allFlags, rev, model));
    return 'wait';
  },

  async upscaling(m) {
    const live = m.shots.filter(s => s.status !== 'failed');
    if (live.some(s => s.status !== 'done')) return 'wait';
    if (m.shots.some(s => s.status === 'failed')) {
      await projectError(m, 'upscale', 'BAD_INPUT', 'มีช็อตที่เรนเดอร์ไม่สำเร็จ ต่อไฟล์ไม่ได้ พิมพ์ retry ตามด้วยเลขช็อต');
      return 'wait';
    }
    await setStage(m, 'assembling', 'อัพสเกลครบ');
    return 'again';
  },

  // ----- NUC ต่อไฟล์ตัวเต็ม (ตัดตามเลขเฟรม + เสียงมาสเตอร์ไฟล์เดียว)
  async assembling(m) {
    const pid = m.project_id;
    const n = countStage(m, 'assembling');
    const job = await nucEnsure('assemble', `asm:${pid}:${n}`, () => ({ project_id: pid, allow_drafts: false }));
    if (job.status === 'failed') { await nucFailed(m, 'assemble', job, 'ต่อไฟล์ตัวเต็ม'); return 'wait'; }
    if (job.status !== 'done') return 'wait';
    await setStage(m, 'gate4_final', `ไฟล์ตัวเต็ม ${job.result.duration_s}s`);
    return 'again';
  },

  async gate4_final(m) {
    const pid = m.project_id;
    const g = m.gates.gate4_final;
    if (g.status === 'approved') {
      const info = (await broker('file_info', { project_id: pid, path: m.final.path })).data;
      await patch(m, [{ path: 'final.status', value: 'delivered' }, { path: 'final.delivered_at', value: nowIso() },
        { path: 'final.drive_file_id', value: info.file_id }, { path: 'final.share_url', value: info.view_url }], `n8n:${pid}:deliver`);
      await setStage(m, 'cleanup', 'อนุมัติไฟล์ตัวเต็ม');
      await notify(m, text(`🎉 ${tagOf(pid)} ส่งงานแล้ว\n${m.title}\n${info.view_url || ''}`), `delivered:${pid}`);
      return 'again';
    }
    const cmd = lastAccepted(g, ['reassemble']);
    if (g.status === 'changes_requested' && cmd && !applied(m, 'fx:' + cmd.idempotency_key)) {
      await broker('set_stage', { project_id: pid, stage: 'assembling', note: 'reassemble', expected_rev: m.rev }, 'fx:' + cmd.idempotency_key);
      return 'again';
    }
    if (g.status === 'waiting') return 'wait';
    if (m.final.status !== 'ready') { await setStage(m, 'assembling', 'ไฟล์ตัวเต็มยังไม่พร้อม'); return 'again'; }
    const info = (await broker('file_info', { project_id: pid, path: m.final.path })).data;
    await sendGateCard(m, 'gate4_final', [], rev => [gate4Card(m, info, rev)]);
    return 'wait';
  },

  async cleanup(m) {
    const pid = m.project_id;
    if (m.cleanup.policy !== 'manual') {
      const job = await nucEnsure('cleanup', `clean:${pid}`, () => ({ project_id: pid, force: false }));
      if (job.status === 'failed') { await nucFailed(m, 'drive', job, 'ล้าง 04_Chunks'); return 'wait'; }
      if (job.status !== 'done') return 'wait';
    }
    await setStage(m, 'done', 'เสร็จ');
    const projects = await listProjects(true);
    if (!projects.some(p => ['references', 'drafting', 'upscaling', 'gate2_references', 'gate3_drafts'].includes(p.stage))) {
      await patch(m, [{ path: 'final.colab_shutdown_reminded_at', value: nowIso() }], `n8n:${pid}:colaboff`);
      await notify(m, text('💤 ไม่มีงานที่ต้องใช้ GPU แล้ว ปิด rmb-video-colab / rmb-image-colab เพื่อประหยัด CU ได้เลย'), `colaboff:${pid}`);
    }
    return 'stop';
  }
};

function storyboardBy(tk) {
  const v = tk && tk.request && tk.request.storyboard_by;
  return v === 'gemini' || v === 'claude_desktop' ? v : cfg().defaultStoryboardBy;
}

/** Gemini เขียน/แก้บท แล้วเขียน storyboard.json ผ่าน Broker (rev ใหม่) แล้วไป Gate 1 */
async function geminiWrite(m, prev, instruction) {
  const pid = m.project_id;
  const lk = 'gemini-sb:' + pid, owner = 'sb-' + rand4();
  if (!(await tryLock(lk, 1500, owner))) return 'wait';
  try {
    if (!once(`sbtry:${pid}:${prev ? prev.rev : 0}:${sha256(instruction || '').slice(0, 6)}`, 3) && m.error && m.error.stage === 'storyboard') return 'wait';
    const r = await geminiStoryboard(m, prev ? stripMeta(prev) : null, instruction);
    if (r.errors && r.errors.length) {
      await projectError(m, 'storyboard', 'VALIDATION', 'Gemini เขียนบทไม่ผ่าน schema:\n' + r.errors.slice(0, 6).join('\n'));
      return 'wait';
    }
    await broker('write_file', { project_id: pid, path: '02_Storyboard/storyboard.json', text: JSON.stringify(r.doc, null, 2) + '\n',
      mime: 'application/json', expected_rev: prev ? prev.rev : null }, `n8n:${pid}:sbw:${r.doc.rev}`);
    if (m.stage === 'storyboard_writing') await setStage(m, 'gate1_storyboard', `Gemini เขียนบท rev ${r.doc.rev}`);
    return 'again';
  } finally { await unlock(lk, owner); }
}

/** หลังผ่าน Gate 1 (+ หั่นเสียงพากย์ถ้าเป็นละคร): สร้าง shots/references ใน manifest แล้วไปขั้นภาพอ้างอิง */
async function initShotsAndGo(m) {
  const pid = m.project_id;
  if (!m.shots.length) {
    const r = await broker('init_shots', { project_id: pid, expected_rev: m.rev }, `n8n:${pid}:init:${m.files.storyboard.approved_rev}`);
    if (r.rev) m.rev = r.rev;
  }
  if (m.stage !== 'references') {
    const fresh = await getManifest(pid);
    await setStage(fresh, 'references', 'สร้างรายการช็อตแล้ว');
  }
}

/** regen จาก Gate 2: ตั้งภาพที่เลือกเป็น missing (+ prompt ใหม่จาก Gemini ถ้ามีข้อความ) แล้วกลับไปเจน */
async function applyRegen(m, cmd) {
  const pid = m.project_id;
  const a = cmd.args || {};
  const pre = { char: 'Character', obj: 'Object', loc: 'Location' };
  let ids = a.ref_ids && a.ref_ids.length ? a.ref_ids : m.references.filter(r => !a.box || r.box === pre[a.box]).map(r => r.ref_id);
  ids = ids.filter(id => m.references.some(r => r.ref_id === id));
  if (!ids.length) {
    await notify(m, text(`ไม่พบภาพอ้างอิงที่จะเจนใหม่ (${cut(cmd.raw, 80)})`), 'regen-none:' + cmd.idempotency_key);
    await broker('set_stage', { project_id: pid, stage: 'gate2_references', note: 'regen ไม่มีเป้าหมาย', expected_rev: m.rev }, 'fx:' + cmd.idempotency_key);
    return 'again';
  }
  let prompts = {};
  if (a.text) {
    try {
      const sb = await readJsonFile(pid, '02_Storyboard/storyboard.json', false);
      const base = {};
      sb.references.forEach(r => { if (ids.includes(r.ref_id)) base[r.ref_id] = r.ideogram_prompt_en; });
      const r = await geminiJson(cfg().geminiModel, [{ text: `Rewrite these Ideogram 4.6 reference-image prompts in English to apply the user's change (Thai): "${a.text}". Keep the same layout rules (turnaround sheet / single object / empty location, plain background, no text). Return JSON {"prompts":{"<ref_id>":"<prompt>"}}.\n${JSON.stringify(base)}` }], { temperature: 0.3 });
      prompts = (r.data && r.data.prompts) || {};
    } catch (e) { log('regen prompt ' + e.message); }
  }
  const t = nowIso();
  const refs = m.references.map(r => {
    if (!ids.includes(r.ref_id)) return r;
    const p = prompts[r.ref_id];
    return Object.assign({}, r, { status: 'missing', updated_at: t,
      ideogram: p ? { prompt_en: cut(p, 2000), seed: crypto.randomBytes(4).readUInt32BE(0), job_id: null, finished_at: null } : r.ideogram });
  });
  await broker('patch', { project_id: pid, ops: [{ path: 'references', value: refs }], expected_rev: m.rev }, 'fxr:' + cmd.idempotency_key);
  const fresh = await getManifest(pid);
  await broker('set_stage', { project_id: pid, stage: 'references', note: 'regen ' + ids.join(','), expected_rev: fresh.rev }, 'fx:' + cmd.idempotency_key);
  return 'again';
}

// ===================================================================== 08_handlers: จุดเข้าของ workflow (LINE, Inbox, NUC callback, Watchdog, Error)

const GPU_STAGES = ['references', 'gate2_references', 'drafting', 'gate3_drafts', 'upscaling'];
const UPLOAD_TTL_MIN = 180;

function seenEvent(id) {
  if (!id) return false;
  staticData.events = staticData.events || {};
  if (staticData.events[id]) return true;
  staticData.events[id] = Date.now();
  const keys = Object.keys(staticData.events);
  if (keys.length > 500) keys.sort((a, b) => staticData.events[a] - staticData.events[b]).slice(0, keys.length - 500).forEach(k => delete staticData.events[k]);
  return false;
}
function sourceTo(src) {
  if (!src) return { to: null, to_type: 'user' };
  if (src.type === 'group') return { to: src.groupId, to_type: 'group' };
  if (src.type === 'room') return { to: src.roomId, to_type: 'room' };
  return { to: src.userId, to_type: 'user' };
}

// ----------------------------------------------------------------- LINE webhook (WF1)
/** raw = Buffer ของ body ดิบ (ต้องใช้ตรวจลายเซ็น) ตอบ 200 ไปแล้วตั้งแต่ Webhook node จึงทำงานต่อได้นาน */
async function handleLineWebhook(raw, headers) {
  if (!verifyLine(raw, headers['x-line-signature'])) return { ok: false, reason: 'invalid signature' };
  const body = JSON.parse(raw.toString('utf8'));
  const results = [];
  for (const ev of body.events || []) {
    if (seenEvent(ev.webhookEventId)) { results.push({ id: ev.webhookEventId, skipped: 'duplicate' }); continue; }
    try {
      results.push(Object.assign({ id: ev.webhookEventId }, await handleLineEvent(ev)));
    } catch (e) {
      log('LINE event ' + e.stack);
      try { await lineSend(ev, sourceTo(ev.source).to, text('⚠️ ' + cut(e.message, 500)), 'err:' + ev.webhookEventId); } catch (e2) { /* ignore */ }
      results.push({ id: ev.webhookEventId, error: e.message });
    }
  }
  return { ok: true, results };
}

async function handleLineEvent(ev) {
  const c = cfg();
  const src = ev.source || {};
  const dest = sourceTo(src);
  const uid = src.userId;
  if (ev.type === 'follow' || ev.type === 'join') {
    await lineSend(ev, dest.to, text(`สวัสดีครับ นี่คือ RMB AutoFlow\nuserId ของคุณ: ${uid || '-'}${dest.to_type !== 'user' ? `\n${dest.to_type}Id: ${dest.to}` : ''}\n(ใส่ใน RMB_LINE_OWNER_USER_IDS ของ n8n)\n\n${HELP_TH}`));
    return { handled: ev.type };
  }
  if (ev.type !== 'message' && ev.type !== 'postback') return { ignored: ev.type };
  if (c.lineOwners.length && !c.lineOwners.includes(uid)) {
    if (once('stranger:' + uid, 1440)) await lineSend(ev, dest.to, text(`บัญชีนี้ยังไม่มีสิทธิ์สั่งงาน RMB AutoFlow (userId: ${uid})`));
    return { denied: uid };
  }
  if (ev.type === 'postback') {
    const cmd = parsePostback(ev.postback && ev.postback.data);
    if (!cmd || cmd.command === 'kb') return { ignored: 'postback' };
    return runGateCommand(ev, dest, cmd, cmd.project_id);
  }
  const msg = ev.message || {};
  if (['audio', 'file', 'image', 'video'].includes(msg.type)) return rememberUpload(ev, dest, msg);
  if (msg.type !== 'text') return { ignored: msg.type };
  const p = parseText(msg.text);
  if (p.kind === 'help') { await lineSend(ev, dest.to, text(HELP_TH)); return { handled: 'help' }; }
  if (p.kind === 'status') return replyStatus(ev, dest);
  if (p.kind === 'new') return createFromLine(ev, dest, p);
  if (p.kind === 'invalid') { await lineSend(ev, dest.to, text(p.args.hint)); return { invalid: p.command }; }
  if (p.kind === 'gate' || p.kind === 'global') return runGateCommand(ev, dest, p, p.tag);
  return { ignored: 'text' };
}

/** เก็บไฟล์ที่ส่งเข้ามาไว้ก่อน (แค่ message id) รอคำสั่ง /mv /drama /t2v /i2v */
async function rememberUpload(ev, dest, msg) {
  staticData.uploads = staticData.uploads || {};
  const k = dest.to;
  const list = (staticData.uploads[k] || []).filter(u => Date.now() - u.at < UPLOAD_TTL_MIN * 60000);
  if (msg.type === 'video') { await lineSend(ev, dest.to, text('ยังไม่รองรับไฟล์วิดีโอ ส่งเป็นไฟล์เพลง รูป หรือข้อความแทน')); return { ignored: 'video' }; }
  list.push({ id: msg.id, type: msg.type, name: msg.fileName || null, size: msg.fileSize || null, duration: msg.duration || null, at: Date.now() });
  staticData.uploads[k] = list.slice(-12);
  const audio = list.filter(u => u.type === 'audio' || (u.type === 'file' && /\.(mp3|wav|m4a|flac)$/i.test(u.name || '')));
  const imgs = list.filter(u => u.type === 'image' || (u.type === 'file' && /\.(png|jpe?g|webp)$/i.test(u.name || '')));
  const txts = list.filter(u => u.type === 'file' && /\.(txt|md)$/i.test(u.name || ''));
  await lineSend(ev, dest.to, text(`📎 รับไฟล์แล้ว (เพลง ${audio.length} · รูป ${imgs.length} · ข้อความ ${txts.length})\nพิมพ์ /mv ชื่อเพลง เพื่อทำ MV, /i2v โจทย์ เพื่อใช้รูปทำคลิป หรือ /drama โจทย์`));
  return { upload: msg.type };
}

async function createFromLine(ev, dest, p) {
  const c = cfg();
  const a = p.args;
  const ups = ((staticData.uploads || {})[dest.to] || []).filter(u => Date.now() - u.at < UPLOAD_TTL_MIN * 60000);
  const audio = ups.filter(u => u.type === 'audio' || (u.type === 'file' && /\.(mp3|wav|m4a|flac)$/i.test(u.name || '')));
  const imgs = ups.filter(u => u.type === 'image' || (u.type === 'file' && /\.(png|jpe?g|webp)$/i.test(u.name || '')));
  const txts = ups.filter(u => u.type === 'file' && /\.(txt|md)$/i.test(u.name || ''));
  if (p.mode === 'mv' && !audio.length) { await lineSend(ev, dest.to, text('ส่งไฟล์เพลง (.mp3 / .wav / ข้อความเสียง) ก่อน แล้วพิมพ์ /mv ชื่อเพลง')); return { invalid: 'mv-no-audio' }; }
  if (p.channel === 'line_i2v' && !imgs.length) { await lineSend(ev, dest.to, text('ส่งรูปก่อน แล้วพิมพ์ /i2v โจทย์')); return { invalid: 'i2v-no-image' }; }
  if (p.mode !== 'mv' && !a.text) { await lineSend(ev, dest.to, text('พิมพ์โจทย์ต่อท้ายคำสั่ง เช่น /drama หญิงสาวรอรถไฟเที่ยวสุดท้าย 2 นาที')); return { invalid: 'no-brief' }; }
  await lineLoading(ev.source.userId, 30);
  const ticketId = `${ymd()}-${hms()}_${p.channel}_${rand4()}`;
  const files = [];
  const add = async (u, role, baseName) => {
    const got = await lineContent(u.id);
    const ext = (u.name && u.name.includes('.') ? u.name.split('.').pop() : ({ 'audio/x-m4a': 'm4a', 'audio/m4a': 'm4a', 'audio/mp4': 'm4a', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav',
      'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'text/plain': 'txt' }[got.mime] || 'bin')).toLowerCase();
    files.push({ spec: { role, name: `${ticketId}_${baseName}.${ext}`, mime: got.mime, bytes: got.buffer.length }, base64: got.buffer.toString('base64') });
  };
  if (p.mode === 'mv') await add(audio[audio.length - 1], 'master_audio', 'master');
  for (let i = 0; i < txts.length && i < 1; i++) await add(txts[i], p.mode === 'mv' ? 'lyrics' : 'plot', p.mode === 'mv' ? 'lyrics' : 'plot');
  for (let i = 0; i < imgs.length && i < 6; i++) {
    if (p.channel === 'line_i2v') await add(imgs[i], 'source_image', `src${i + 1}`);
    else await add(imgs[i], 'ref_character', `char_user${i + 1}`);
  }
  if (files.reduce((s, f) => s + f.spec.bytes, 0) > 38 * 1024 * 1024) { await lineSend(ev, dest.to, text('ไฟล์รวมใหญ่เกิน 38MB ส่งผ่าน Drive 00_Inbox แทน')); return { invalid: 'too-big' }; }
  const title = a.text ? cut(a.text.split(/[\n.]/)[0], 120) : (audio[audio.length - 1].name || 'MV').replace(/\.[^.]+$/, '');
  const ticket = {
    schema: 'rmb-autoflow/inbox_ticket@1', ticket_id: ticketId, action: 'new_project', channel: p.channel, created_at: nowIso(), created_by: 'n8n', project_id: null,
    request: { mode: p.mode, title, project_name: projectNameFrom(p.tag, title), brief_th: a.text ? cut(a.text, 4000) : null,
      aspect: a.aspect || c.defaultAspect, upscale_recipe: a.recipe || c.defaultRecipe, target_duration_s: p.mode === 'mv' ? null : (a.target_duration_s ? clamp(a.target_duration_s, 6, 330) : null),
      storyboard_by: a.storyboard_by || 'gemini', storyboard_rev: null, music: null, subtitle_enabled: typeof a.subtitle_enabled === 'boolean' ? a.subtitle_enabled : null },
    files: files.map(f => f.spec),
    line: dest.to && /^[UCR][0-9a-f]{32}$/.test(dest.to) ? { to: dest.to, to_type: dest.to_type, webhook_event_id: ev.webhookEventId || null } : null,
    status: 'new'
  };
  const r = await broker('put_ticket', { ticket, files: files.map(f => ({ name: f.spec.name, base64: f.base64, mime: f.spec.mime })) }, 'ticket:' + ticketId);
  if (staticData.uploads) delete staticData.uploads[dest.to];
  await lineSend(ev, dest.to, text(`✅ รับงาน${{ mv: ' MV', drama: 'ละคร', short: 'คลิปสั้น' }[p.mode]} "${title}"\n${ticket.request.aspect} · อัพสเกล ${(RECIPES[ticket.request.upscale_recipe] || RECIPES.none).th} · บทโดย ${ticket.request.storyboard_by === 'gemini' ? 'Gemini' : 'Claude Desktop'}\nกำลังเริ่ม จะแจ้งการ์ด Gate 1 เมื่อบทเสร็จ`));
  const out = await processInbox();
  return { created: ticketId, duplicate: r.data.duplicate, inbox: out };
}

async function replyStatus(ev, dest) {
  const [pr, cu, q] = await Promise.all([listProjects(false).then(p => ({ data: p })), broker('cu_status', {}).catch(() => ({ data: null })), broker('get_queue', {}).catch(() => ({ data: null }))]);
  await lineSend(ev, dest.to, statusCard(pr.data || [], cu.data, q.data));
  return { handled: 'status' };
}

const GATE_TH = { ok_sb: 'อนุมัติบท', edit_sb: 'ส่งคำสั่งแก้บท', ok_ref: 'อนุมัติภาพอ้างอิง', regen: 'สั่งเจนภาพใหม่', retry: 'สั่งเรนเดอร์ใหม่', upscale: 'สั่งอัพสเกล', take: 'สลับเทค',
  ok_final: 'อนุมัติไฟล์ตัวเต็ม', reassemble: 'สั่งต่อไฟล์ใหม่', pause: 'หยุดคิว Colab ชั่วคราว', resume: 'เริ่มคิว Colab ต่อ', cancel: 'ยกเลิกงาน' };

async function runGateCommand(ev, dest, cmd, tag) {
  const pid0 = cmd.project_id || null;
  const gate = cmd.gate || GATES[CMD_GATE[cmd.command]] || null;
  const projects = await listProjects(false);
  const p = pid0 ? projects.find(x => x.project_id === pid0) : resolveProject(projects, tag, gate);
  if (!p) { await lineSend(ev, dest.to, text(tag ? `ไม่พบงาน #${tag}` : 'ไม่มีงานที่รอคำสั่งนี้ พิมพ์ "สถานะ" เพื่อดูงานทั้งหมด')); return { invalid: 'no-project' }; }
  const pid = p.project_id;
  const m = await getManifest(pid);
  const useGate = gate || (GATE_NO[m.stage] ? m.stage : 'gate1_storyboard');
  const args = Object.assign({}, cmd.args || {});
  // ตรวจก่อนส่ง Broker
  if (cmd.command === 'retry' && !(args.shot_ids && args.shot_ids.length)) {
    await lineSend(ev, dest.to, text(`พิมพ์เลขช็อตที่จะเรนเดอร์ใหม่ เช่น retry #${projectName(pid)} 4, 12 ฝนน้อยลง`)); return { invalid: 'retry-no-ids' };
  }
  if (cmd.command === 'retry' || cmd.command === 'take') {
    const bad = args.shot_ids.filter(id => !m.shots.some(s => s.shot_id === id));
    if (bad.length) { await lineSend(ev, dest.to, text(`ไม่มีช็อต ${bad.join(', ')} ในงานนี้ (มี ${m.shots.length} ช็อต)`)); return { invalid: 'retry-bad-ids' }; }
  }
  if (cmd.command === 'retry' && args.text && m.stage === 'gate3_drafts') {
    // หมายเหตุท้ายคำสั่ง retry -> Gemini เขียน prompt_override รายช็อต (ล้มเหลวก็ retry ด้วย prompt เดิม + seed ใหม่)
    try { args.prompt_overrides = await retryPromptOverrides(m, args.shot_ids, args.text); } catch (e) { args.prompt_overrides = null; }
  }
  if (cmd.command === 'upscale') {
    const failed = m.shots.filter(s => s.status === 'failed');
    if (failed.length) { await lineSend(ev, dest.to, text(`มีช็อตที่เรนเดอร์ไม่สำเร็จ ${failed.map(s => shotNo(s.shot_id)).join(', ')} สั่ง retry ก่อนอัพสเกล`)); return { invalid: 'upscale-failed-shots' }; }
    if (args.recipe && args.recipe !== m.settings.upscale.recipe && m.stage === 'gate3_drafts' && m.gates.gate3_drafts.status === 'waiting') {
      const R = RECIPES[args.recipe];
      const w = m.settings.draft.width, h = m.settings.draft.height;
      await broker('patch', { project_id: pid, ops: [{ path: 'settings.upscale', value: { recipe: args.recipe, target_label: R.label,
        target_width: args.recipe === 'none' ? null : w * R.scale, target_height: args.recipe === 'none' ? null : h * R.scale, tool_tag: R.tag } }] }, `line:${ev.webhookEventId}:recipe`);
      // เปลี่ยน recipe ในช็อตเดิมด้วย: Broker ใช้ settings.upscale.recipe ตอน upscale
    }
  }
  if (['ok_sb', 'edit_sb', 'ok_ref', 'regen', 'retry', 'upscale', 'ok_final', 'reassemble'].includes(cmd.command)) await lineLoading(ev.source.userId, 20);
  const r = await broker('gate_command', { project_id: pid, gate: useGate, command: cmd.command, args: cleanArgs(cmd.command, args), raw: cmd.raw || '',
    webhook_event_id: ev.webhookEventId || null, card_rev: cmd.card_rev || null, user_id: ev.source.userId }, ev.webhookEventId ? 'line:' + ev.webhookEventId : null);
  const d = r.data || {};
  const tg = tagOf(pid);
  if (d.duplicate || d.result === 'duplicate') return { duplicate: true };
  if (d.result === 'stale_card') { await lineSend(ev, dest.to, text(`การ์ดนี้เก่าแล้ว ${tg} ใช้ปุ่มบนการ์ดล่าสุด`)); return { stale: true }; }
  if (d.result === 'rejected_wrong_gate') {
    await lineSend(ev, dest.to, text(`${tg} ตอนนี้อยู่ขั้น "${STAGE_TH[m.stage] || m.stage}" ใช้คำสั่ง ${cmd.command} ไม่ได้`)); return { rejected: d.result };
  }
  if (d.result === 'rejected_invalid') { await lineSend(ev, dest.to, text(`คำสั่ง ${cmd.command} ใช้กับ ${tg} ไม่ได้ (ตรวจเลขช็อต/สถานะ)`)); return { rejected: d.result }; }
  // accepted
  if (cmd.command === 'cancel') await broker('set_stage', { project_id: pid, stage: 'cancelled', note: 'ยกเลิกจาก LINE', expected_rev: null }, 'cancel:' + (ev.webhookEventId || pid));
  let ack = `✅ ${GATE_TH[cmd.command] || cmd.command} ${tg}`;
  if (cmd.command === 'retry') ack += `\nช็อต ${(d.effect && d.effect.retry || args.shot_ids).map(shotNo).join(', ')} เข้าคิวเรนเดอร์ใหม่ (seed ใหม่)`;
  if (cmd.command === 'take' && d.effect && d.effect.take) ack += `\nช็อต ${shotNo(d.effect.take.shot_id)} ใช้เทค ${d.effect.take.selected_take_id} (ไฟล์เดิม ไม่เรนเดอร์ใหม่)`;
  if (cmd.command === 'upscale') ack += `\n${(d.effect && d.effect.upscale || []).length} ช็อตเข้าคิวอัพสเกล ${(RECIPES[args.recipe || m.settings.upscale.recipe] || RECIPES.none).th}`;
  if (cmd.command === 'edit_sb') ack += '\nกำลังแก้บท จะส่งการ์ดฉบับใหม่ให้';
  if (cmd.command === 'regen') ack += '\nกำลังเตรียมเจนภาพใหม่';
  await lineSend(ev, dest.to, text(ack));
  const adv = cmd.command === 'cancel' || cmd.command === 'pause' || cmd.command === 'resume' ? null : await advance(pid, { lockTries: 6 });
  return { accepted: cmd.command, project_id: pid, advance: adv };
}
function cleanArgs(command, a) {
  const o = {};
  if (a.text) o.text = cut(a.text, 2000);
  if (a.box) o.box = a.box;
  if (a.ref_ids) o.ref_ids = a.ref_ids;
  if (a.shot_ids) o.shot_ids = a.shot_ids;
  if (a.prompt_overrides && Object.keys(a.prompt_overrides).length) o.prompt_overrides = a.prompt_overrides;
  if (command === 'take' && a.take_id) o.take_id = String(a.take_id).slice(0, 12);
  return o;
}

// ----------------------------------------------------------------- Inbox (WF1 ทุก 1 นาที)
async function processInbox() {
  const owner = 'inbox-' + rand4();
  if (!(await tryLock('inbox', 600, owner))) return { skipped: 'locked' };
  const out = [];
  try {
    const list = (await broker('list_inbox', {})).data;
    for (const item of (list.tickets || []).slice(0, 10)) {
      try { out.push(await processTicket(item, list.files || [])); } catch (e) { log('ticket ' + item.name + ' ' + e.stack); out.push({ ticket: item.name, error: e.message }); }
    }
  } finally { await unlock('inbox', owner); }
  return out;
}

/** ไฟล์แนบที่ยังไม่มีใน 00_Inbox (หรือยังซิงก์ไม่ครบขนาด) เช่น RMB Music วางเพลงผ่าน drive.mount แล้วเรียก put_ticket ทันที */
function ticketFilesPending(tk, inboxFiles) {
  const have = new Map((inboxFiles || []).map(f => [f.name, f.bytes]));
  return (tk.files || []).filter(f => !have.has(f.name) || (have.get(f.name) != null && f.bytes && have.get(f.name) < f.bytes)).map(f => f.name);
}

async function processTicket(item, inboxFiles) {
  const reject = async (reason) => {
    await broker('ingest_ticket', { ticket_name: item.name, project_id: null, status: 'rejected', reason }, null);
    await linePush((item.ticket && item.ticket.line && item.ticket.line.to) || cfg().lineDefaultTo, text(`⚠️ ใบงาน ${item.name} ใช้ไม่ได้: ${cut(reason, 300)}`), 'reject:' + item.name).catch(() => {});
    return { ticket: item.name, rejected: reason };
  };
  if (item.error || !item.ticket) return reject(item.error || 'อ่านใบงานไม่ได้');
  const tk = item.ticket;
  if (inboxFiles) {
    const pend = ticketFilesPending(tk, inboxFiles);
    const ageMin = (Date.now() - Date.parse(tk.created_at || 0)) / 60000;
    if (pend.length && ageMin < 30) return { ticket: item.name, waiting_files: pend };   // รอ Drive ซิงก์ (ไม่เกิน 30 นาที)
  }
  const v = await nucValidate(tk, 'inbox_ticket').catch(e => ({ valid: true, skipped: e.message }));
  if (!v.valid) return reject('ใบงานไม่ผ่าน schema: ' + v.errors.slice(0, 3).join('; '));
  if (tk.action === 'new_project') return newProjectFromTicket(item, tk);
  if (!tk.project_id) return reject('ต้องระบุ project_id');
  let m;
  try { m = await getManifest(tk.project_id); } catch (e) { return reject('ไม่พบโปรเจกต์ ' + tk.project_id); }
  const ing = (await broker('ingest_ticket', { ticket_name: item.name, project_id: tk.project_id, status: 'processed' }, null)).data;
  if (tk.action === 'attach_files') await registerInputs(m, ing.moved || [], 'attach:' + tk.ticket_id);
  if (tk.action === 'storyboard_ready' && once('sbready:' + tk.ticket_id, 600)) {
    await notify(m, text(`📝 ${tagOf(m.project_id)} Claude Desktop ส่งบท rev ${tk.request.storyboard_rev || '?'} แล้ว กำลังตรวจและส่งการ์ด Gate 1`), 'sbready:' + tk.ticket_id);
  }
  const adv = await advance(tk.project_id, { lockTries: 3 });
  return { ticket: item.name, project_id: tk.project_id, action: tk.action, advance: adv };
}

async function newProjectFromTicket(item, tk) {
  const r = tk.request;
  if (!r.mode) r.mode = (tk.files || []).some(f => f.role === 'master_audio') ? 'mv' : 'short';
  const base = `${ymd()}_${(r.project_name || projectNameFrom(null, r.title)).slice(0, 44)}`;
  let pid = null;
  for (let i = 1; i <= 9 && !pid; i++) {
    const cand = i === 1 ? base : `${base}_${i}`;
    const m = newManifest(tk, cand, {});
    try {
      await broker('create_project', { manifest: m }, 'ticket:' + tk.ticket_id);
      pid = cand;
    } catch (e) {
      if (e.code !== 'CONFLICT') throw e;
    }
  }
  if (!pid) throw new RmbError('CONFLICT', 'ตั้งชื่อโปรเจกต์ไม่ได้ (ชื่อซ้ำ)');
  const ing = (await broker('ingest_ticket', { ticket_name: item.name, project_id: pid, status: 'processed' }, null)).data;
  const m = await getManifest(pid);
  await registerInputs(m, ing.moved || [], 'ingest:' + tk.ticket_id);
  // เนื้อเพลง / โจทย์จากข้อความในใบงาน -> ไฟล์ใน 01_Input
  const lyrics = r.music && r.music.lyrics_text;
  if (lyrics && !(ing.moved || []).some(f => f.role === 'lyrics')) {
    await broker('write_file', { project_id: pid, path: '01_Input/lyrics.txt', text: lyrics, mime: 'text/plain' }, `n8n:${pid}:lyrics`);
    await patch(m, [{ path: 'inputs.lyrics_path', value: '01_Input/lyrics.txt' }], `n8n:${pid}:lyricspath`);
  }
  if (r.brief_th && m.mode !== 'mv' && !(ing.moved || []).some(f => f.role === 'plot')) {
    await broker('write_file', { project_id: pid, path: '01_Input/plot.md', text: `# ${r.title || pid}\n\n${r.brief_th}\n`, mime: 'text/markdown' }, `n8n:${pid}:plot`);
    await patch(m, [{ path: 'inputs.plot_path', value: '01_Input/plot.md' }], `n8n:${pid}:plotpath`);
  }
  await notify(m, text(`📥 เปิดงาน ${tagOf(pid)} "${m.title}" (${{ mv: 'MV', drama: 'ละคร', short: 'คลิปสั้น' }[m.mode]}, ${m.settings.aspect})${cfg().driveRootUrl ? '\nDrive: ' + cfg().driveRootUrl : ''}`), 'opened:' + pid);
  const adv = await advance(pid, { lockTries: 3 });
  return { ticket: item.name, project_id: pid, created: true, advance: adv };
}

/** บันทึกไฟล์ที่ย้ายเข้าโปรเจกต์ลง manifest (เนื้อเพลง, plot, รูปต้นทาง, ภาพอ้างอิงของผู้ใช้) */
async function registerInputs(m, moved, key) {
  const ops = [];
  const lyr = moved.find(f => f.role === 'lyrics' && f.path);
  const plot = moved.find(f => f.role === 'plot' && f.path);
  const imgs = moved.filter(f => f.role === 'source_image' && f.path).map(f => f.path);
  if (lyr) ops.push({ path: 'inputs.lyrics_path', value: lyr.path });
  if (plot) ops.push({ path: 'inputs.plot_path', value: plot.path });
  if (imgs.length) ops.push({ path: 'inputs.source_images', value: (m.inputs.source_images || []).concat(imgs).slice(0, 50) });
  const box = { ref_character: ['Character', '<Picture 1>', 'char'], ref_object: ['Object', '<Picture 2>', 'obj'], ref_location: ['Location', '<Picture 3>', 'loc'] };
  const refs = (m.references || []).slice();
  moved.filter(f => box[f.role] && f.path).forEach(f => {
    const [bx, tag, pre] = box[f.role];
    const id = refId(f.name.replace(/\.[^.]+$/, ''), pre);
    const i = refs.findIndex(r => r.ref_id === id);
    const entry = { ref_id: id, box: bx, tag, path: f.path, source: 'user', status: 'ready', attempts: 0, ideogram: null, updated_at: nowIso() };
    if (i >= 0) refs[i] = entry; else refs.push(entry);
  });
  if (refs.length !== (m.references || []).length || moved.some(f => box[f.role])) ops.push({ path: 'references', value: refs });
  if (ops.length) await patch(m, ops, key);
}

// ----------------------------------------------------------------- Quality Gate loop (WF2 ทุก 2 นาที) + callback จาก NUC
async function advanceAll() {
  const list = (await listProjects(true)).filter(p => !TERMINAL.includes(p.stage) && p.stage !== 'paused');
  const out = [];
  const t0 = Date.now();
  for (const p of list) {
    // Gate ที่รอผู้ใช้อยู่ไม่ต้องเดิน (ประหยัดการเรียก Broker) ยกเว้นเพิ่งมีคำสั่ง
    const g = p.gates && p.gates[p.stage];
    if (g && g.status === 'waiting') { out.push({ project_id: p.project_id, waiting: p.stage }); continue; }
    if (Date.now() - t0 > 12 * 60000) { out.push({ project_id: p.project_id, deferred: true }); continue; }
    try { out.push(await advance(p.project_id)); } catch (e) { out.push({ project_id: p.project_id, error: e.message }); }
  }
  return out;
}
async function handleNucCallback(raw, headers) {
  if (!verifyNuc(headers, raw)) return { ok: false, reason: 'invalid signature' };
  const job = JSON.parse(raw.toString('utf8'));
  if (!job.project_id) return { ok: true, ignored: true };
  return { ok: true, job_id: job.job_id, advance: await advance(job.project_id) };
}

// ----------------------------------------------------------------- 24/7 CU Watchdog (WF3 ทุก 5 นาที)
async function watchdog() {
  const c = cfg();
  const out = { at: nowIso(), alerts: [] };
  const alert = async (key, minutes, msg) => {
    if (!once(key, minutes)) return;
    out.alerts.push(key);
    await linePush(c.lineDefaultTo, text(msg), 'wd:' + key + ':' + Math.floor(Date.now() / (minutes * 60000))).catch(e => log('wd push ' + e.message));
  };
  out.reconcile = await broker('reconcile', {}, null).then(r => r.data).catch(e => ({ error: e.message }));
  out.events = await broker('ingest_events', {}, null).then(r => r.data).catch(e => ({ error: e.message }));
  const [projects, q, cu, nuc] = await Promise.all([
    listProjects(true),
    broker('get_queue', {}).then(r => r.data).catch(() => null),
    broker('cu_status', {}).then(r => r.data).catch(() => null),
    nucHealth()
  ]);
  out.projects = projects.length;
  if (!nuc.ok) await alert('nucdown', 60, `🛑 NUC worker ไม่ตอบ (${cut(nuc.error || nuc.status, 120)}) ตรวจเครื่อง NUC / Cloudflare Tunnel`);
  const rc = out.reconcile || {};
  if ((rc.shots_failed || []).length || (rc.jobs_failed || []).length) {
    await alert('reconcile:' + sha256(JSON.stringify([rc.shots_failed, rc.jobs_failed])).slice(0, 10), 600,
      `⚠️ Colab หลุดระหว่างทำงาน: งานล้ม ${(rc.jobs_failed || []).length} ช็อตล้ม ${(rc.shots_failed || []).length} (ช็อตที่ยังไม่ครบจำนวนครั้งถูกคืนเข้าคิวแล้ว)`);
  }
  // Colab ที่ต้องเปิด / ควรปิด
  const jobs = (q && q.jobs) || [];
  const queued = jobs.filter(j => j.status === 'queued');
  const running = jobs.filter(j => j.status === 'running');
  const sessions = (cu && cu.found && cu.active_sessions) || [];
  const workers = ((q && q.workers) || []).filter(w => ageMinutes(w.heartbeat_at) < 10);
  if (q && q.paused) {
    if (queued.length) await alert('paused', 360, `⏸️ คิว Colab หยุดอยู่ (${q.pause_reason || '-'}) มีงานรอ ${queued.length} งาน พิมพ์ resume เพื่อเริ่มต่อ`);
  } else {
    const needVideo = queued.filter(j => j.kind !== 'gen_references');
    const needImage = queued.filter(j => j.kind === 'gen_references');
    const hasVideo = workers.some(w => (w.accepts || []).some(k => k !== 'gen_references'));
    const hasImage = workers.some(w => (w.accepts || []).includes('gen_references'));
    if (needVideo.length && !hasVideo) await alert('need-video', 30, `▶️ มีงานรอ rmb-video-colab ${needVideo.length} งาน (${needVideo.map(j => j.kind + ' ' + tagOf(j.project_id)).slice(0, 4).join(', ')}) เปิด Colab L4 โหมด AutoFlow`);
    if (needImage.length && !hasImage) await alert('need-image', 30, `▶️ มีงานรอ rmb-image-colab ${needImage.length} งาน (ภาพอ้างอิง) เปิด Colab โหมด AutoFlow`);
  }
  staticData.idle = staticData.idle || {};
  const gpuWork = queued.length + running.length > 0 || projects.some(p => ['drafting', 'upscaling'].includes(p.stage));
  if (sessions.length && !gpuWork) {
    staticData.idle.since = staticData.idle.since || Date.now();
    const mins = (Date.now() - staticData.idle.since) / 60000;
    if (mins >= 15) await alert('colab-idle', 60, `💤 Colab เปิดอยู่ ${sessions.length} เครื่องแต่ไม่มีงาน ${Math.round(mins)} นาที (${sessions.map(s => s.gpu_key || s.boot_id).join(', ')}) ปิดเพื่อประหยัด CU`);
  } else staticData.idle.since = null;
  if (cu && cu.found) {
    out.cu = { balance: cu.balance, sessions: sessions.length };
    if (cu.balance < c.cuLow) await alert('culow', 360, `🔋 CU เหลือ ${cu.balance} (L4 ~${cu.hours_left_l4} ชม.) ต่ำกว่า ${c.cuLow}`);
  }
  // ต่อโปรเจกต์: งบ CU, Gate ที่รอนาน, stage ค้าง
  for (const p of projects) {
    const tg = tagOf(p.project_id);
    if (p.cu_budget && p.stats && p.stats.est_cu_used > p.cu_budget) await alert('budget:' + p.project_id, 720, `💸 ${tg} ใช้ CU ${p.stats.est_cu_used.toFixed(2)} เกินงบ ${p.cu_budget}`);
    const g = p.gates && p.gates[p.stage];
    if (g && g.status === 'waiting') {
      const hrs = ageMinutes(g.sent_at) / 60;
      if (hrs >= c.gateRemindHours) await alert(`remind:${p.project_id}:${p.stage}:${g.round}`, c.gateRemindHours * 60, `⏰ ${tg} ยังรอ ${STAGE_TH[p.stage]} มา ${Math.floor(hrs)} ชม. (เลื่อนดูการ์ดล่าสุด หรือพิมพ์ "สถานะ")`);
      if (p.stage === 'gate4_final' && hrs >= 48 && once('clean48:' + p.project_id, 1440)) {
        try { await nucJob('cleanup', { project_id: p.project_id, force: false }, `clean48:${p.project_id}`); out.alerts.push('clean48:' + p.project_id); } catch (e) { log('clean48 ' + e.message); }
      }
    } else if (!GATE_NO[p.stage] && ageMinutes(p.updated_at) > 360 && !['drafting', 'upscaling', 'references'].includes(p.stage)) {
      await alert('stuck:' + p.project_id, 360, `🧭 ${tg} ค้างที่ "${STAGE_TH[p.stage] || p.stage}" เกิน 6 ชม.${p.error ? '\n' + cut(p.error.message, 200) : ''}`);
    } else if (['drafting', 'upscaling', 'references'].includes(p.stage) && ageMinutes(p.updated_at) > 180 && !running.some(j => j.project_id === p.project_id)) {
      await alert('stall:' + p.project_id, 180, `🧭 ${tg} ไม่มีความคืบหน้า 3 ชม. ที่ "${STAGE_TH[p.stage]}" (Colab ปิดอยู่หรือเปล่า)`);
    }
  }
  return out;
}

// ----------------------------------------------------------------- Error Trigger (ทุก workflow ชี้มาที่ WF3)
async function handleError(e) {
  const wf = (e.workflow && e.workflow.name) || '-';
  const ex = e.execution || {};
  const msg = (ex.error && ex.error.message) || (e.trigger && e.trigger.error && e.trigger.error.message) || 'unknown error';
  const key = 'wferr:' + sha256(wf + msg).slice(0, 12);
  if (!once(key, 15)) return { suppressed: true };
  await linePush(cfg().lineDefaultTo, text(`🛑 n8n workflow "${wf}" ล้ม\nnode: ${ex.lastNodeExecuted || '-'}\n${cut(msg, 600)}${ex.url ? '\n' + ex.url : ''}`), key + ':' + Math.floor(Date.now() / 900000));
  return { notified: true };
}

/** retry พร้อมหมายเหตุ: ให้ Gemini แก้ prompt รายช็อต คงแท็ก <Picture n> ให้ตรง refs และขึ้นต้นด้วย style lock */
async function retryPromptOverrides(m, shotIds, note) {
  const sb = await readJsonFile(m.project_id, '02_Storyboard/storyboard.json', false);
  const shots = sb.shots.filter(s => shotIds.includes(s.shot_id));
  if (!shots.length) return null;
  const qc = {};
  (m.grids || []).forEach(g => (g.issues || []).forEach(i => { if (shotIds.includes(i.shot_id)) (qc[i.shot_id] = qc[i.shot_id] || []).push(i.issue_th || i.message_th || ''); }));
  const lock = sb.look_bible ? sb.look_bible.style_lock_en : sb.style.visual_style_en;
  const prompt = [
    'แก้ prompt_en ของช็อตที่ต้องเรนเดอร์ใหม่ตามหมายเหตุผู้ใช้ เปลี่ยนเฉพาะจุดที่เกี่ยวข้อง คงตัวละคร ชุด ฉาก และเสียงเดิม',
    `ต้องขึ้นต้นด้วย "${lock}" ตรงตัว ใช้แท็ก <Picture n> ชุดเดิมเท่านั้น ห้ามเขียนการเคลื่อนกล้องซ้ำ (camera_movement แยกไว้แล้ว) ไม่เกิน 120 คำ`,
    'หมายเหตุผู้ใช้: ' + cut(note, 1000),
    'ช็อต:\n' + JSON.stringify(shots.map(s => ({ shot_id: s.shot_id, label: s.label, prompt_en: s.prompt_override || s.prompt_en, camera_movement: s.camera_movement || null, qc_issues_th: qc[s.shot_id] || [] }))),
    'ตอบ JSON: {"shots":[{"shot_id":"S04","prompt_en":"..."}]}'
  ].join('\n\n');
  const r = await geminiJson(cfg().geminiModel, [{ text: prompt }], { temperature: 0.4, maxTokens: 8192, timeout: 120000 });
  const out = {};
  ((r.data && r.data.shots) || []).forEach(x => {
    const s = shots.find(y => y.shot_id === String(x.shot_id || '').toUpperCase());
    if (!s || !x.prompt_en) return;
    const p = fixPromptTags(String(x.prompt_en).replace(/\s+/g, ' ').trim(), s.refs, lock);
    if (p.length >= 30) out[s.shot_id] = cut(p, 1200);
  });
  return Object.keys(out).length ? out : null;
}

return { VERSION: '1.0.0', cfg, parseText, parsePostback, parseShotIds, projectNameFrom, resolveProject, sanitizeAnalysis, assembleStoryboard, shotSkeleton, compactStoryboard, newManifest, ticketInputs, gate1Card, gate2Card, gate3Messages, gate4Card, statusCard, ticketFilesPending, pbData, verifyLine, verifyNuc, uuidFromKey, renderFramesFor, wavFromPcm16, handleLineWebhook, processInbox, advance, advanceAll, handleNucCallback, watchdog, handleError, broker, getManifest, RmbError, nowIso, HELP_TH, STAGES, geminiStoryboard };
}
module.exports = createRmb;
