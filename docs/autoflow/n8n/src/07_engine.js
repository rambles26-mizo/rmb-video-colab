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
