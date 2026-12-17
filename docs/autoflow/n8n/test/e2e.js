/*
 * E2E: workflow จริงบน n8n + State Broker (state_broker.gs บนดิสก์) + NUC worker จริง + LINE/Gemini/ElevenLabs จำลอง + Colab จำลอง
 * เดินงาน MV ตั้งแต่ส่งไฟล์เพลงใน LINE จนถึงส่งไฟล์ตัวเต็ม (Gate 1-4, edit_sb, retry, การ์ดเก่า, event ซ้ำ)
 *
 *   N8N_BIN=/path/to/node_modules/.bin/n8n PYTHON=/path/to/venv/bin/python node docs/autoflow/n8n/test/e2e.js
 * ต้องมี ffmpeg, Node 24 (n8n 2.x) และ Python ที่ติดตั้ง nuc/requirements.txt แล้ว
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawn, execFileSync } = require('child_process');
const { loadBroker } = require('./gas_mocks');

const REPO = path.resolve(__dirname, '..', '..', '..', '..');
const AF = path.join(REPO, 'docs', 'autoflow');
const N8N_BIN = process.env.N8N_BIN || 'n8n';
const PY = process.env.PYTHON || 'python3';
const MOCK_PORT = 8801, NUC_PORT = 8803, N8N_PORT = Number(process.env.N8N_PORT || 5678);
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'rmb_e2e_'));
const ROOT = path.join(TMP, 'RMB_AutoFlow');
const N8N_HOME = path.join(TMP, 'n8n');
const OWNER = 'U' + crypto.createHash('md5').update('owner').digest('hex');
const SECRETS = { broker: 'k'.repeat(48), line: 'line-channel-secret-e2e', nuc: 'n'.repeat(20) + 'u'.repeat(20), img: 'i'.repeat(40) };
const TOK = { n8n: 'a'.repeat(32), nuc: 'b'.repeat(32), video: 'c'.repeat(32), image: 'd'.repeat(32) };
const children = [];
let N = 0;
const t0 = Date.now();
function ok(cond, msg, extra) {
  if (!cond) { console.error('✗', msg, extra !== undefined ? JSON.stringify(extra).slice(0, 1500) : ''); shutdown(1); throw new Error('FAILED: ' + msg); }
  N++; console.log(`✓ [${((Date.now() - t0) / 1000).toFixed(0)}s] ${msg}`);
}
function shutdown(code) {
  children.forEach(c => { try { c.kill('SIGTERM'); } catch (e) { /* */ } });
  if (code) {
    try { console.error('--- n8n log (ท้าย)\n' + fs.readFileSync(path.join(TMP, 'n8n.log'), 'utf8').slice(-4000)); } catch (e) { /* */ }
    try { console.error('--- NUC log (ท้าย)\n' + fs.readFileSync(path.join(TMP, 'nuc.log'), 'utf8').slice(-3000)); } catch (e) { /* */ }
    console.error('ไฟล์ทดสอบอยู่ที่ ' + TMP);
  }
  setTimeout(() => process.exit(code), 500);
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, label, timeoutS = 180) {
  const end = Date.now() + timeoutS * 1000;
  let last;
  while (Date.now() < end) {
    try { last = await fn(); if (last) return last; } catch (e) { last = e.message; }
    await sleep(1000);
  }
  ok(false, 'หมดเวลารอ: ' + label, last);
}

// ------------------------------------------------------------------ โฟลเดอร์ Drive จำลอง
fs.mkdirSync(path.join(ROOT, '00_Inbox', 'processed'), { recursive: true });
fs.mkdirSync(path.join(ROOT, 'Projects'), { recursive: true });
fs.mkdirSync(path.join(ROOT, '_System', 'events'), { recursive: true });
const q0 = JSON.parse(fs.readFileSync(path.join(AF, 'examples', '_System', 'active_queue.json'), 'utf8'));
Object.assign(q0, { rev: 1, workers: [], jobs: [], history: [], paused: false, pause_reason: null });
fs.writeFileSync(path.join(ROOT, '_System', 'active_queue.json'), JSON.stringify(q0, null, 2));
fs.mkdirSync(path.join(TMP, 'ComfyUI'), { recursive: true });
fs.writeFileSync(path.join(TMP, 'ComfyUI', 'colab_cu_ledger.json'), JSON.stringify({ balance: 12.5, updated_at: Date.now() / 1000, rates: { L4: 1.8 }, sessions: {} }));

const B = loadBroker(path.join(AF, 'broker', 'state_broker.gs'), {
  ROOT_FOLDER_ID: ROOT, TOKEN_N8N: TOK.n8n, TOKEN_NUC: TOK.nuc, TOKEN_COLAB_VIDEO: TOK.video, TOKEN_COLAB_IMAGE: TOK.image, LINE_OWNER_USER_IDS: OWNER, BROKER_SECRET: SECRETS.broker
});
/** คำขอในโปรเซสเดียวกัน (Colab จำลอง) ต้องลงชื่อ BROKER_SECRET เหมือนไคลเอนต์จริง */
const signed = req => { const ts = Math.floor(Date.now() / 1000); return Object.assign({ ts, sig: crypto.createHmac('sha256', SECRETS.broker).update(`${ts}.${req.action}.${req.key || ''}`).digest('hex') }, req); };
const call = (tok, action, args, key) => B.handle_(signed({ token: tok, action, args, key }));
const manifestOf = pid => JSON.parse(fs.readFileSync(path.join(ROOT, 'Projects', pid, 'manifest.json'), 'utf8'));

// ------------------------------------------------------------------ บริการจำลอง: Broker (HTTP + redirect แบบ Apps Script), LINE, Gemini, ElevenLabs
const LINE = [];          // { kind, to, messages }
const GEMINI = [];        // ชนิดคำขอ
const CONTENT = {};       // message id -> { buf, mime }
const echo = {};
let echoSeq = 0;
function readBody(req) { return new Promise(r => { const a = []; req.on('data', d => a.push(d)); req.on('end', () => r(Buffer.concat(a))); }); }
function send(res, code, obj, type) {
  const b = Buffer.isBuffer(obj) ? obj : Buffer.from(typeof obj === 'string' ? obj : JSON.stringify(obj));
  res.writeHead(code, { 'Content-Type': type || 'application/json', 'Content-Length': b.length });
  res.end(b);
}
function geminiReply(obj) { return { candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] }, finishReason: 'STOP' }], usageMetadata: { totalTokenCount: 1 } }; }
function fakeStoryboard(promptText, rev2) {
  const lines = promptText.split('\n').filter(l => /^S\d\d: [\d.]+s/.test(l));
  const shots = lines.map((l, i) => {
    const id = l.slice(0, 3);
    const sug = (l.match(/suggested=(\S+)/) || [])[1] || 'B-ROLL';
    const sec = (l.match(/section=(\S+)/) || [])[1] || null;
    const vocal = sug === 'VOCAL';
    return { shot_id: id, label: sug, section_id: sec, dialogue: null,
      refs: { picture_1: vocal || i % 2 ? 'char_ploy' : null, picture_2: i === 1 ? 'obj_lantern' : null, picture_3: 'loc_pier' },
      prompt_en: vocal ? '<Picture 1> sings softly on <Picture 3> in sync with <Audio 1>.' : '<Picture 1> walks along <Picture 3> holding <Picture 2> as lanterns glow. Sound: river ambience, no vocals.',
      summary_th: (rev2 ? '[แก้] ' : '') + 'ช็อตที่ ' + (i + 1) + ' พลอยที่ท่าน้ำ', camera: { shot_size: vocal ? 'MCU' : 'MS', movement: 'push_in', angle: 'eye_level', lens_mm: 50 },
      continuity: { time_of_day: 'dusk', weather: rev2 && i === 1 ? 'clear' : 'light_rain', wardrobe_en: 'white linen dress', props_en: ['paper lantern'], screen_direction: 'left_to_right', carry_over_from: null },
      transition_in: i === 0 ? 'fade_in' : 'cut', qc_focus_th: 'หน้าพลอยชัด' };
  });
  return { title_th: rev2 ? 'เพลงทดสอบ (แก้)' : 'เพลงทดสอบ', logline_th: 'หญิงสาวร้องเพลงที่ท่าน้ำยามเย็น', synopsis_th: 'พลอยเดินถือโคมไปที่ท่าน้ำแล้วร้องเพลง',
    style: { visual_style_en: 'Cinematic golden-dusk riverside, soft film grain, warm lantern light', palette: ['#F4A261', '#264653'], lighting_en: 'dusk', camera_language_en: 'slow push-ins', era_setting_en: 'present', avoid_en: ['text'] },
    characters: [{ ref_id: 'char_ploy', name: 'พลอย', role_th: 'นักร้อง', look_en: 'Thai woman, 24, long black hair, white linen dress', wardrobe_en: 'white linen dress', personality_th: 'อ่อนโยน' }],
    references: [{ ref_id: 'obj_lantern', box: 'Object', description_th: 'โคมกระดาษ', ideogram_prompt_en: 'A paper lantern, three-quarter view, plain background, no text' },
      { ref_id: 'loc_pier', box: 'Location', description_th: 'ท่าน้ำไม้', ideogram_prompt_en: 'An empty wooden river pier at dusk, wide eye-level view' }],
    sections: [], shots, continuity_report: { score: 91, summary_th: 'ต่อเนื่องดี', issues: [] } };
}
const mock = http.createServer(async (req, res) => {
  const body = await readBody(req);
  const u = new URL(req.url, 'http://x');
  try {
    if (u.pathname === '/exec' && req.method === 'POST') {            // Apps Script: POST -> 302 -> GET echo
      const id = 'e' + (++echoSeq);
      echo[id] = B.doPost({ postData: { contents: body.toString('utf8') } });
      res.writeHead(302, { Location: `http://127.0.0.1:${MOCK_PORT}/echo?id=${id}` }); return res.end();
    }
    if (u.pathname === '/echo') { const t = echo[u.searchParams.get('id')]; delete echo[u.searchParams.get('id')]; return send(res, 200, t); }
    if (u.pathname === '/v2/bot/message/reply' || u.pathname === '/v2/bot/message/push') {
      if (req.headers.authorization !== 'Bearer line-token-e2e') return send(res, 401, { message: 'auth' });
      const j = JSON.parse(body);
      const kind = u.pathname.endsWith('reply') ? 'reply' : 'push';
      const rk = req.headers['x-line-retry-key'];
      if (kind === 'push' && rk && LINE.some(x => x.retryKey === rk)) return send(res, 409, { message: 'duplicate retry key' });
      if (kind === 'push' && rk && !/^[0-9a-f-]{36}$/.test(rk)) return send(res, 400, { message: 'bad retry key' });
      if (JSON.stringify(j.messages).length > 60000) return send(res, 400, { message: 'too big' });
      LINE.push({ kind, to: j.to || null, replyToken: j.replyToken || null, messages: j.messages, retryKey: rk || null, at: Date.now() });
      return send(res, 200, {});
    }
    if (u.pathname === '/v2/bot/chat/loading/start') return send(res, 202, {});
    let mm = u.pathname.match(/^\/v2\/bot\/message\/([^/]+)\/content$/);
    if (mm) { const c = CONTENT[mm[1]]; return c ? send(res, 200, c.buf, c.mime) : send(res, 404, { message: 'no content' }); }
    mm = u.pathname.match(/^\/v1beta\/models\/([^:]+):generateContent$/);
    if (mm) {
      if (req.headers['x-goog-api-key'] !== 'gemini-key-e2e') return send(res, 403, { error: { message: 'key' } });
      const j = JSON.parse(body);
      const parts = j.contents[0].parts;
      const txt = parts.map(p => p.text || '').join('\n');
      const sys = j.systemInstruction ? j.systemInstruction.parts[0].text : '';
      if (parts.some(p => p.inline_data && /^audio\//.test(p.inline_data.mime_type))) {
        GEMINI.push('analysis');
        const dur = Number((txt.match(/ยาว ([\d.]+) วินาที/) || [])[1] || 20);
        return send(res, 200, geminiReply({ bpm: 120, time_signature: '4/4', key: 'Am', language: 'th', genre: 'Thai pop', mood_th: 'อบอุ่น', confidence: 0.8,
          sections: [{ type: 'intro', start_s: 0, end_s: 6, energy: 0.3, has_vocal: false }, { type: 'verse', start_s: 6, end_s: 15, energy: 0.5, has_vocal: true }, { type: 'outro', start_s: 15, end_s: dur, energy: 0.3, has_vocal: false }],
          lyrics_lines: [{ start_s: 6.2, end_s: 9.8, text: 'แสงโคมส่องทางกลับบ้าน' }, { start_s: 10.1, end_s: 14.6, text: 'สายน้ำยังรอเราอยู่' }],
          vocal_segments: [{ start_s: 6.1, end_s: 14.8 }] }));
      }
      if (/RMB Showrunner/.test(sys)) {
        const rev2 = /คำสั่งแก้จากผู้ใช้/.test(txt);
        GEMINI.push(rev2 ? 'storyboard_edit' : 'storyboard');
        return send(res, 200, geminiReply(fakeStoryboard(txt, rev2)));
      }
      if (parts.some(p => p.inline_data && /^image\//.test(p.inline_data.mime_type))) {
        GEMINI.push('qc');
        return send(res, 200, geminiReply({ flags: GEMINI.filter(x => x === 'qc').length === 1 ? [{ number: 2, severity: 'bad', issue_th: 'มือมีหกนิ้ว' }] : [] }));
      }
      if (/แก้ prompt_en ของช็อตที่ต้องเรนเดอร์ใหม่/.test(txt)) {
        GEMINI.push('retry_prompt');
        const lock = (txt.match(/ต้องขึ้นต้นด้วย "([^"]+)"/) || [])[1] || '';
        const ids = [...new Set((txt.match(/"shot_id":"(S\d\d)"/g) || []).map(x => x.slice(11, 14)))];
        return send(res, 200, geminiReply({ shots: ids.map(id => ({ shot_id: id, prompt_en: `${lock}. <Picture 1> lifts the lantern with both natural five-finger hands at <Picture 3>. Sound: river ambience, no vocals.` })) }));
      }
      GEMINI.push('other');
      return send(res, 200, geminiReply({ prompts: {} }));
    }
    if (u.pathname.startsWith('/v1/text-to-speech/')) return send(res, 200, Buffer.alloc(48000 * 2), 'audio/pcm');
    send(res, 404, { error: 'not mocked ' + u.pathname });
  } catch (e) { console.error(e); send(res, 500, { error: e.message }); }
});

// ------------------------------------------------------------------ เครื่องมือ
function ffmpeg(args) { execFileSync('ffmpeg', ['-y', '-loglevel', 'error'].concat(args)); }
function sha256File(p) { return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); }
function lineEvent(type, extra) {
  return Object.assign({ type, mode: 'active', timestamp: Date.now(), webhookEventId: '01E2E' + crypto.randomBytes(10).toString('hex').toUpperCase(),
    deliveryContext: { isRedelivery: false }, replyToken: crypto.randomBytes(16).toString('hex'), source: { type: 'user', userId: OWNER } }, extra);
}
async function postLine(events, opts = {}) {
  const body = Buffer.from(JSON.stringify({ destination: 'Ubot', events }));
  const sig = crypto.createHmac('sha256', opts.secret || SECRETS.line).update(body).digest('base64');
  const r = await fetch(`http://127.0.0.1:${N8N_PORT}/webhook/rmb-line`, { method: 'POST', body, headers: { 'Content-Type': 'application/json', 'x-line-signature': sig } });
  return r.status;
}
const text = (t, ev) => lineEvent('message', Object.assign({ message: { id: String(Date.now()), type: 'text', text: t, quoteToken: 'q' } }, ev || {}));
const postback = (data, ev) => lineEvent('postback', Object.assign({ postback: { data } }, ev || {}));
async function kick(pid) {
  const body = Buffer.from(JSON.stringify({ job_id: 'kick', kind: 'kick', status: 'done', project_id: pid }));
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = crypto.createHmac('sha256', SECRETS.nuc).update(Buffer.concat([Buffer.from(ts + '.'), body])).digest('hex');
  return (await fetch(`http://127.0.0.1:${N8N_PORT}/webhook/rmb-nuc`, { method: 'POST', body, headers: { 'Content-Type': 'application/json', 'X-RMB-Timestamp': ts, 'X-RMB-Signature': sig } })).status;
}
function cards(gateNo) { return LINE.filter(x => x.messages.some(m => m.type === 'flex' && m.altText.startsWith(`Gate ${gateNo}`))); }
function lastCardData(gateNo, cmd) {
  const c = cards(gateNo).pop();
  const s = JSON.stringify(c.messages);
  const mm = s.match(new RegExp(`"data":"(a=${cmd}&[^"]*)"`));
  return mm && mm[1];
}
const replies = () => LINE.filter(x => x.kind === 'reply').map(x => x.messages.map(m => m.text || m.altText).join(' | '));
const lastReplyHas = s => replies().some(r => r.includes(s));

// ------------------------------------------------------------------ Colab จำลอง (ผ่าน Broker เหมือน rmb-video-colab / rmb-image-colab)
const VW = 'colab_video-L4-e2e00001', IW = 'colab_image-L4-e2e00002';
function registerWorkers() {
  let r = call(TOK.video, 'register_worker', { worker: { worker_id: VW, kind: 'colab_video', gpu: 'NVIDIA L4', boot_id: crypto.randomUUID(), cu_rate_per_hr: 1.8, accepts: ['render_drafts', 'upscale'], status: 'idle' } });
  ok(r.ok, 'Colab video ลงทะเบียน', r);
  r = call(TOK.image, 'register_worker', { worker: { worker_id: IW, kind: 'colab_image', gpu: 'NVIDIA L4', boot_id: crypto.randomUUID(), cu_rate_per_hr: 1.8, accepts: ['gen_references'], status: 'idle' } });
  ok(r.ok, 'Colab image ลงทะเบียน', r);
}
function runImageJob(pid) {
  const r = call(TOK.image, 'claim', { worker_id: IW, accepts: ['gen_references'] });
  const job = r.data.job;
  if (!job) return null;
  const m = manifestOf(pid);
  const refs = m.references.map(x => {
    if (!job.targets.ref_ids.includes(x.ref_id)) return x;
    const p = path.join(ROOT, 'Projects', pid, x.path);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    ffmpeg(['-f', 'lavfi', '-i', 'color=c=0x2A9D8F:s=768x768', '-frames:v', '1', p]);
    return Object.assign({}, x, { status: 'ready', source: 'ideogram_4.6', attempts: x.attempts + 1, updated_at: B.now_(),
      ideogram: { prompt_en: 'test prompt', seed: 1234, job_id: job.job_id, finished_at: B.now_() } });
  });
  const pr = call(TOK.image, 'patch', { project_id: pid, ops: [{ path: 'references', value: refs }], expected_rev: m.rev }, job.job_id + ':refs');
  ok(pr.ok, `Colab image เจนภาพอ้างอิง ${job.targets.ref_ids.join(', ')}`, pr);
  call(TOK.image, 'job_done', { worker_id: IW, job_id: job.job_id });
  return job;
}
function runVideoJob(pid) {
  const r = call(TOK.video, 'claim', { worker_id: VW, accepts: ['render_drafts', 'upscale'] });
  const job = r.data.job;
  if (!job) return null;
  for (const id of job.targets.shot_ids) {
    let m = manifestOf(pid);
    const s = m.shots.find(x => x.shot_id === id);
    if (job.kind === 'render_drafts') {
      let t = call(TOK.video, 'transition', { project_id: pid, shot_id: id, from: 'pending_draft', to: 'rendering_draft', worker_id: VW, job_id: job.job_id }, `${job.job_id}:${id}:claim`);
      ok(t.ok, `${id} เริ่มเรนเดอร์ตัวร่าง`, t);
      const att = t.data.attempt;
      const rel = `04_Chunks/drafts_480p/${id}_a${att}_864x480.mp4`;
      const p = path.join(ROOT, 'Projects', pid, rel);
      const frames = s.timing.render_frames;
      ffmpeg(['-f', 'lavfi', '-i', `testsrc2=size=864x480:rate=24`, '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-frames:v', String(frames), '-t', String(frames / 24),
        '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', p]);
      const seed = 1000 + att * 17 + Number(id.slice(1));
      t = call(TOK.video, 'transition', { project_id: pid, shot_id: id, from: 'rendering_draft', to: 'review', worker_id: VW,
        patch: { draft: { seed, content_hash: sha256File(p), path: rel, probe: { width: 864, height: 480, fps: 24, frames, duration_s: Math.round(frames / 24 * 1000) / 1000, has_audio: true, bytes: fs.statSync(p).size },
          finished_at: B.now_(), render_s: 40, load_s: 5, vram_freed: true } } }, `${job.job_id}:${id}:done`);
      ok(t.ok, `${id} ตัวร่างเสร็จ (attempt ${att}, ล้าง VRAM แล้ว)`, t);
    } else {
      let t = call(TOK.video, 'transition', { project_id: pid, shot_id: id, from: 'pending_upscale', to: 'upscaling', worker_id: VW, job_id: job.job_id }, `${job.job_id}:${id}:claim`);
      ok(t.ok, `${id} เริ่มอัพสเกล`, t);
      const rel = `06_Final/upscaled_6s/${id}_a${s.draft.attempt}_864x480_UP-1080p_FlashVSR1.1.mp4`;
      const p = path.join(ROOT, 'Projects', pid, rel);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      ffmpeg(['-i', path.join(ROOT, 'Projects', pid, s.draft.path), '-vf', 'scale=1728:960', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-an', p]);
      t = call(TOK.video, 'transition', { project_id: pid, shot_id: id, from: 'upscaling', to: 'done', worker_id: VW,
        patch: { upscale: { path: rel, content_hash: sha256File(p), probe: { width: 1728, height: 960, fps: 24, frames: s.timing.render_frames, duration_s: Math.round(s.timing.render_frames / 24 * 1000) / 1000, has_audio: false, bytes: fs.statSync(p).size },
          finished_at: B.now_(), upscale_s: 30, vram_freed: true } } }, `${job.job_id}:${id}:done`);
      ok(t.ok, `${id} อัพสเกลเสร็จ`, t);
    }
  }
  call(TOK.video, 'job_done', { worker_id: VW, job_id: job.job_id });
  return job;
}

// ------------------------------------------------------------------ เริ่มระบบ
function n8nEnv() {
  return Object.assign({}, process.env, {
    N8N_USER_FOLDER: N8N_HOME, N8N_PORT: String(N8N_PORT), N8N_LISTEN_ADDRESS: '127.0.0.1', N8N_BLOCK_ENV_ACCESS_IN_NODE: 'false', NODE_FUNCTION_ALLOW_BUILTIN: 'crypto',
    N8N_RUNNERS_TASK_TIMEOUT: '900', GENERIC_TIMEZONE: 'Asia/Bangkok', N8N_DIAGNOSTICS_ENABLED: 'false', N8N_SECURE_COOKIE: 'false', N8N_PERSONALIZATION_ENABLED: 'false',
    RMB_BROKER_URL: `http://127.0.0.1:${MOCK_PORT}/exec`, RMB_BROKER_TOKEN: TOK.n8n, RMB_BROKER_SECRET: SECRETS.broker, RMB_NUC_URL: `http://127.0.0.1:${NUC_PORT}`, RMB_NUC_SHARED_SECRET: SECRETS.nuc,
    RMB_LINE_CHANNEL_ACCESS_TOKEN: 'line-token-e2e', RMB_LINE_CHANNEL_SECRET: SECRETS.line, RMB_LINE_OWNER_USER_IDS: OWNER, RMB_LINE_DEFAULT_TO: OWNER,
    RMB_LINE_API_BASE: `http://127.0.0.1:${MOCK_PORT}`, RMB_LINE_DATA_API_BASE: `http://127.0.0.1:${MOCK_PORT}`,
    RMB_GEMINI_API_KEY: 'gemini-key-e2e', RMB_GEMINI_API_BASE: `http://127.0.0.1:${MOCK_PORT}`, RMB_ELEVENLABS_API_KEY: 'el', RMB_ELEVENLABS_API_BASE: `http://127.0.0.1:${MOCK_PORT}`,
    RMB_DEFAULT_STORYBOARD_BY: 'gemini', RMB_DEFAULT_UPSCALE: 'flashvsr', RMB_CU_LOW_THRESHOLD: '20'
  });
}
function n8n(args, extra) { return execFileSync(N8N_BIN, args, { env: Object.assign(n8nEnv(), extra || {}), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); }

async function main() {
  await new Promise(r => mock.listen(MOCK_PORT, '127.0.0.1', r));
  // NUC worker จริง
  const nucEnv = Object.assign({}, process.env, { RMB_ROOT: ROOT, NUC_WORK_DIR: path.join(TMP, 'nucwork'), NUC_PORT: String(NUC_PORT), PUBLIC_BASE_URL: `http://127.0.0.1:${NUC_PORT}`,
    NUC_SHARED_SECRET: SECRETS.nuc, IMAGE_PROXY_SECRET: SECRETS.img, BROKER_URL: `http://127.0.0.1:${MOCK_PORT}/exec`, BROKER_TOKEN: TOK.nuc, BROKER_SECRET: SECRETS.broker,
    N8N_CALLBACK_URL: `http://127.0.0.1:${N8N_PORT}/webhook/rmb-nuc`, FINAL_PRESET: 'ultrafast', DRIVE_SYNC_TIMEOUT_S: '20', VOCAL_SEPARATION: 'none' });
  const nucLog = fs.openSync(path.join(TMP, 'nuc.log'), 'w');
  children.push(spawn(PY, [path.join(REPO, 'nuc', 'nuc_worker.py'), 'serve'], { env: nucEnv, stdio: ['ignore', nucLog, nucLog] }));
  // n8n: import + publish + start
  for (const f of fs.readdirSync(path.join(__dirname, '..', 'workflows'))) n8n(['import:workflow', '--input=' + path.join(__dirname, '..', 'workflows', f)]);
  ok(true, 'import workflow 3 ไฟล์เข้า n8n');
  for (const id of ['RmbAfInbound0001', 'RmbAfQualGate002', 'RmbAfWatchdog003']) n8n(['publish:workflow', '--id=' + id]);
  const n8nLog = fs.openSync(path.join(TMP, 'n8n.log'), 'w');
  children.push(spawn(N8N_BIN, ['start'], { env: n8nEnv(), stdio: ['ignore', n8nLog, n8nLog] }));
  await waitFor(async () => (await fetch(`http://127.0.0.1:${N8N_PORT}/healthz`)).ok, 'n8n start', 120);
  await waitFor(async () => (await fetch(`http://127.0.0.1:${NUC_PORT}/health`)).ok, 'NUC start', 60);
  let st = await postLine([]);
  if (st === 404) { for (const id of ['RmbAfInbound0001', 'RmbAfQualGate002', 'RmbAfWatchdog003']) n8n(['publish:workflow', '--id=' + id]); await sleep(3000); st = await postLine([]); }
  ok(st === 200, 'LINE webhook ของ n8n ตอบ 200 ทันที', st);
  ok(await postLine([text('สถานะ')], { secret: 'wrong' }) === 200 && (await sleep(2500), LINE.length === 0), 'ลายเซ็น LINE ผิด: ไม่ทำอะไร');

  // ---------------------------------------------------------------- 1) ส่งเพลง + /mv
  const song = path.join(TMP, 'song.wav');
  ffmpeg(['-f', 'lavfi', '-i', "aevalsrc='0.25*sin(2*PI*220*t)+0.6*lt(mod(t\\,0.5)\\,0.03)*sin(2*PI*1200*t)':s=48000:d=21", '-ac', '2', '-c:a', 'pcm_s16le', song]);
  CONTENT.aud1 = { buf: fs.readFileSync(song), mime: 'audio/wav' };
  await postLine([lineEvent('message', { message: { id: 'aud1', type: 'file', fileName: 'test_song.wav', fileSize: CONTENT.aud1.buf.length } })]);
  await waitFor(() => lastReplyHas('รับไฟล์แล้ว'), 'ตอบรับไฟล์เพลง', 30);
  ok(true, 'ส่งไฟล์เพลงใน LINE: บอทจำไฟล์ไว้รอคำสั่ง');
  await postLine([text('/mv Test Song 16:9 ซับ')]);
  const pid = await waitFor(() => fs.readdirSync(path.join(ROOT, 'Projects'))[0], 'สร้างโปรเจกต์', 60);
  ok(/^\d{8}_TestSong$/.test(pid), 'สร้างโปรเจกต์ ' + pid + ' จากใบงาน LINE (put_ticket -> Inbox -> create_project)');
  ok(fs.existsSync(path.join(ROOT, 'Projects', pid, '01_Input', 'master.wav')) && fs.readdirSync(path.join(ROOT, '00_Inbox', 'processed')).length === 1, 'ไฟล์เพลงย้ายเข้า 01_Input และใบงานไป processed');
  await waitFor(() => manifestOf(pid).stage === 'gate1_storyboard' && manifestOf(pid).gates.gate1_storyboard.status === 'waiting', 'Gate 1 รอบแรก', 240);
  const m1 = manifestOf(pid);
  ok(GEMINI.includes('analysis') && m1.files.audio_map && m1.inputs.master_audio.sample_rate === 48000, 'Gemini ฟังเพลง + NUC หั่นเสียงตามกริด 17k+5 (audio_map.json)');
  const am = JSON.parse(fs.readFileSync(path.join(ROOT, 'Projects', pid, '02_Storyboard', 'audio_map.json'), 'utf8'));
  ok(am.chunks.every(c => [124, 141, 158, 175].includes(c.render_frames)) && am.analysis.by === 'gemini', `audio_map มี ${am.chunks.length} ช็อต render_frames อยู่ในกริด`);
  ok(m1.settings.subtitle_enabled === true, 'คำสั่ง /mv ... ซับ ตั้ง subtitle_enabled ในใบงานและ manifest');
  ok(cards(1).length === 1 && m1.gates.gate1_storyboard.card_rev > 0 && lastCardData(1, 'ok_sb').includes('&r=' + m1.gates.gate1_storyboard.card_rev), 'ส่งการ์ด Gate 1 (Flex) พร้อม card_rev ' + m1.gates.gate1_storyboard.card_rev);

  // ---------------------------------------------------------------- 2) การ์ดเก่า + แก้บท
  const okSb1 = lastCardData(1, 'ok_sb');
  await postLine([text('แก้บท ช็อต 2 ให้ฝนหยุด')]);
  await waitFor(() => cards(1).length === 2, 'การ์ด Gate 1 ฉบับแก้', 120);
  const m2 = manifestOf(pid);
  const sb2 = JSON.parse(fs.readFileSync(path.join(ROOT, 'Projects', pid, '02_Storyboard', 'storyboard.json'), 'utf8'));
  ok(sb2.subtitle_enabled === true && sb2.look_bible && sb2.shots.every(s => s.camera_movement && s.prompt_en.startsWith(sb2.look_bible.style_lock_en)) &&
     sb2.shots.filter(s => s.label === 'VOCAL').every(s => s.prompt_en.includes('sings "')), 'storyboard มี look_bible, camera_movement แยก, เนื้อร้องในเครื่องหมายคำพูด');
  ok(GEMINI.includes('storyboard_edit') && sb2.rev === 2 && sb2.change_log[1].request_th.includes('ฝนหยุด') && m2.gates.gate1_storyboard.round === 2, 'edit_sb: Gemini แก้บทเป็น rev 2 แล้วส่งการ์ดรอบ 2');
  await postLine([postback(okSb1)]);
  await waitFor(() => lastReplyHas('การ์ดนี้เก่าแล้ว'), 'ตอบ stale_card', 30);
  ok(manifestOf(pid).gates.gate1_storyboard.status === 'waiting', 'กดปุ่มบนการ์ดเก่า = stale_card ไม่อนุมัติ');

  // ---------------------------------------------------------------- 3) ok_sb + ภาพอ้างอิง
  registerWorkers();
  const okEv = postback(lastCardData(1, 'ok_sb'));
  await postLine([okEv]);
  await waitFor(() => manifestOf(pid).stage === 'references' && manifestOf(pid).shots.length > 0, 'ok_sb -> references', 60);
  const before = manifestOf(pid).rev;
  await postLine([okEv]);
  await sleep(3000);
  ok(manifestOf(pid).gates.gate1_storyboard.commands.filter(c => c.command === 'ok_sb').length === 2 && manifestOf(pid).rev >= before, 'ส่ง event ok_sb ซ้ำ (webhookEventId เดิม) ไม่ทำซ้ำ');
  const m3 = manifestOf(pid);
  ok(m3.files.storyboard.approved_rev === 2 && m3.shots.every(s => s.status === 'pending_draft') && m3.references.length === 3, `อนุมัติบท rev 2: init_shots ${m3.shots.length} ช็อต + ภาพอ้างอิง 3`);
  await waitFor(() => B.handle_(signed({ token: TOK.n8n, action: 'get_queue', args: {} })).data.jobs.some(j => j.kind === 'gen_references'), 'enqueue gen_references', 60);
  runImageJob(pid);
  await kick(pid);
  await waitFor(() => manifestOf(pid).stage === 'gate2_references' && cards(2).length === 1, 'การ์ด Gate 2', 120);
  ok(JSON.stringify(cards(2)[0].messages).includes(`http://127.0.0.1:${NUC_PORT}/img/`), 'Gate 2: NUC ย่อภาพ + ลิงก์ภาพแบบลงชื่อ');

  // ---------------------------------------------------------------- 4) ok_ref + ตัวร่าง + Gate 3 + retry
  await postLine([postback(lastCardData(2, 'ok_ref'))]);
  await waitFor(() => manifestOf(pid).stage === 'drafting' && B.handle_(signed({ token: TOK.n8n, action: 'get_queue', args: {} })).data.jobs.some(j => j.kind === 'render_drafts'), 'enqueue render_drafts', 60);
  runVideoJob(pid);
  await kick(pid);
  await waitFor(() => cards(3).length === 1, 'การ์ด Gate 3 รอบ 1', 240);
  const c3 = JSON.stringify(cards(3)[0].messages);
  ok(GEMINI.includes('qc') && c3.includes('มือมีหกนิ้ว') && c3.includes('x=S02'), 'Gate 3: ภาพตาราง 3x3 + Gemini Vision QC ติดธง S02 + ปุ่ม retry');
  ok(manifestOf(pid).grids.length >= 1 && fs.existsSync(path.join(ROOT, 'Projects', pid, manifestOf(pid).grids[0].path)), 'NUC บันทึก grids ใน manifest');
  await postLine([text('retry 2 มือให้เป็นธรรมชาติ ห้านิ้ว')]);
  await waitFor(() => manifestOf(pid).shots.find(s => s.shot_id === 'S02').status === 'pending_draft', 'retry S02', 90);
  ok(lastReplyHas('เข้าคิวเรนเดอร์ใหม่'), 'retry S02: ตอบรับ + Broker คืนช็อตเข้าคิว (seed ใหม่)');
  const s02 = manifestOf(pid).shots.find(s => s.shot_id === 'S02');
  const rjob = B.handle_(signed({ token: TOK.n8n, action: 'get_queue', args: {} })).data.jobs.filter(j => j.kind === 'render_drafts').pop();
  ok(GEMINI.includes('retry_prompt') && /five-finger/.test(s02.prompt_override || '') && rjob && rjob.params.prompt_overrides && rjob.params.prompt_overrides.S02 === s02.prompt_override,
     'retry พร้อมหมายเหตุ: Gemini เขียน prompt_override ให้ S02 และส่งไปกับงานเรนเดอร์');
  await waitFor(() => manifestOf(pid).stage === 'drafting', 'กลับไป drafting', 60);
  runVideoJob(pid);
  await kick(pid);
  await waitFor(() => cards(3).length === 2, 'การ์ด Gate 3 รอบ 2', 240);
  const s2 = manifestOf(pid).shots.find(s => s.shot_id === 'S02');
  ok(s2.draft.attempt === 2 && s2.draft.seed_history.length === 1 && manifestOf(pid).gates.gate3_drafts.round === 2, 'S02 รอบ 2 เสร็จ ส่งการ์ด Gate 3 รอบ 2');

  // ---------------------------------------------------------------- 5) upscale + assemble + Gate 4
  await postLine([postback(lastCardData(3, 'upscale'))]);
  await waitFor(() => manifestOf(pid).stage === 'upscaling', 'upscaling', 60);
  runVideoJob(pid);
  await kick(pid);
  await waitFor(() => cards(4).length === 1, 'การ์ด Gate 4', 300);
  const m5 = manifestOf(pid);
  const c4 = JSON.stringify(cards(4)[0].messages);
  ok(m5.final_qc && ['passed', 'warn'].includes(m5.final_qc.status) && m5.final_qc.subtitles === true && fs.existsSync(path.join(ROOT, 'Projects', pid, '06_Final', 'subtitles.ass')) &&
     c4.includes('Final QC') && c4.includes('ฝังแล้ว'), `NUC ทำ Final QC (${m5.final_qc && m5.final_qc.status}) + ฝังซับ .ass ก่อนส่งการ์ด Gate 4`);
  ok(m5.final.status === 'ready' && m5.final.probe.width === 1920 && m5.final.probe.height === 1080 && Math.abs(m5.final.probe.frames - am.chunks.reduce((a, c) => a + c.trim_frames, 0)) <= 1, `NUC ต่อไฟล์ตัวเต็ม 1920x1080 ${m5.final.probe.frames} เฟรม (ตัดตาม trim_frames)`);
  await postLine([postback(lastCardData(4, 'ok_final'))]);
  await waitFor(() => manifestOf(pid).stage === 'done', 'done', 120);
  const m6 = manifestOf(pid);
  ok(m6.final.status === 'delivered' && m6.final.share_url && m6.cleanup.chunks_deleted_at, 'ok_final: ส่งงาน + ล้าง 04_Chunks');
  ok(LINE.some(x => x.messages.some(m => (m.text || '').includes('ส่งงานแล้ว'))), 'แจ้ง LINE ว่าส่งงานแล้ว');
  const errs = (() => { try { execFileSync(PY, [path.join(AF, 'tools', 'validate_autoflow.py'), path.join(ROOT, 'Projects', pid, 'manifest.json'), path.join(ROOT, 'Projects', pid, '02_Storyboard', 'storyboard.json'), path.join(ROOT, '_System', 'active_queue.json')], { encoding: 'utf8' }); return ''; } catch (e) { return e.stdout; } })();
  ok(!errs, 'manifest / storyboard / active_queue ปลายทางผ่าน validator', errs);

  const unsigned = await fetch(`http://127.0.0.1:${MOCK_PORT}/exec`, { method: 'POST', body: JSON.stringify({ token: TOK.n8n, action: 'get_queue', args: {} }), redirect: 'follow' }).then(r => r.json());
  ok(unsigned.ok === false && unsigned.code === 'UNAUTHORIZED', 'Broker เปิด BROKER_SECRET: คำขอไม่มีลายเซ็นถูกปฏิเสธ');

  // ---------------------------------------------------------------- 6) สถานะ + Watchdog workflow
  await postLine([text('สถานะ')]);
  await waitFor(() => LINE.some(x => x.kind === 'reply' && x.messages.some(m => m.altText === 'สถานะ RMB AutoFlow')), 'การ์ดสถานะ', 30);
  ok(true, 'คำสั่ง "สถานะ" ตอบการ์ดสถานะ');
  // Watchdog: รันโค้ดเดียวกับ Code node ของ WF3 ผ่าน shim ของ helpers.httpRequest (CLI execute ของ n8n ต้องหยุด n8n ก่อน)
  const env = n8nEnv();
  const shim = { httpRequest: async (o) => {
    const isBuf = Buffer.isBuffer(o.body);
    const r = await fetch(o.url, { method: o.method || 'GET', headers: Object.assign({}, o.headers, o.body && !isBuf && typeof o.body === 'object' ? { 'Content-Type': 'application/json' } : {}),
      body: o.body == null ? undefined : (isBuf || typeof o.body === 'string' ? o.body : JSON.stringify(o.body)), redirect: 'follow' });
    const buf = Buffer.from(await r.arrayBuffer());
    let body = o.encoding === 'arraybuffer' ? buf : buf.toString('utf8');
    if (o.json && o.encoding !== 'arraybuffer') { try { body = JSON.parse(body); } catch (e) { /* */ } }
    return { statusCode: r.status, headers: Object.fromEntries(r.headers.entries()), body };
  } };
  const lib = require('../dist/rmb_lib.js')({ helpers: shim, env: k => env[k], crypto, staticData: {}, log: () => {} });
  const pushesBefore = LINE.length;
  const wd = await lib.watchdog();
  ok(wd.reconcile && !wd.reconcile.error && wd.events && !wd.events.error && wd.cu && wd.cu.balance === 12.5, 'Watchdog: reconcile + ingest_events + cu_status', wd);
  ok(LINE.slice(pushesBefore).some(x => x.messages.some(m => (m.text || '').includes('CU เหลือ 12.5'))), 'Watchdog เตือน CU ต่ำกว่าเกณฑ์ใน LINE');
  call(TOK.video, 'register_worker', { worker: { worker_id: 'colab_video-L4-e2e00003', kind: 'colab_video', gpu: 'NVIDIA L4', boot_id: crypto.randomUUID(), cu_rate_per_hr: 1.8, accepts: ['render_drafts', 'upscale'], status: 'idle' } });
  const er = await lib.handleError({ workflow: { name: 'RMB AutoFlow 2' }, execution: { id: '9', lastNodeExecuted: 'Advance projects', error: { message: 'boom' } } });
  ok(er.notified && LINE.some(x => x.messages.some(m => (m.text || '').includes('boom'))), 'Error Trigger แจ้ง LINE เมื่อ workflow ล้ม');
  console.log(`\nE2E ALL OK (${N}) · LINE ${LINE.length} ข้อความ · Gemini ${GEMINI.join(',')}`);
  shutdown(0);
}
main().catch(e => { if (!/^FAILED/.test(e.message)) console.error(e); shutdown(1); });
