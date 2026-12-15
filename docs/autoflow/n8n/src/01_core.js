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
