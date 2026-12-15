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
