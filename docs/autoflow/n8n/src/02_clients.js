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
