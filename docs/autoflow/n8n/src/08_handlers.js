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
