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
