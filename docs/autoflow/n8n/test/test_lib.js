/*
 * ทดสอบไลบรารี n8n (dist/rmb_lib.js) แบบไม่ต้องมี n8n: parser, ตัวประกอบ storyboard, manifest ใหม่, sanitizer, การ์ด Flex
 * เอกสารที่สร้างถูกตรวจด้วย validate_autoflow.py ตัวเดียวกับ NUC
 *   node docs/autoflow/n8n/build.js && node docs/autoflow/n8n/test/test_lib.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const AF = path.resolve(__dirname, '..', '..');
const PY = process.env.PYTHON || 'python3';
const createRmb = require('../dist/rmb_lib.js');
const ENV = { RMB_LINE_DEFAULT_TO: 'U' + 'a'.repeat(32), RMB_ELEVENLABS_DEFAULT_VOICE_ID: 'voiceABC123' };
const rmb = createRmb({ helpers: {}, env: k => ENV[k], crypto, staticData: {}, log: () => {} });

let N = 0;
function ok(cond, msg, extra) {
  if (!cond) { console.error('✗', msg, extra !== undefined ? JSON.stringify(extra).slice(0, 800) : ''); process.exit(1); }
  N++; console.log('✓', msg);
}
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'rmb_lib_'));
function validate(doc, name) {
  const p = path.join(TMP, name);
  fs.writeFileSync(p, JSON.stringify(doc, null, 2));
  try { execFileSync(PY, [path.join(AF, 'tools', 'validate_autoflow.py'), p], { encoding: 'utf8' }); return []; } catch (e) {
    return String(e.stdout).split('\n').filter(l => l.startsWith('ERROR'));
  }
}

function validateAll(doc, name) {
  const p = path.join(TMP, name);
  fs.writeFileSync(p, JSON.stringify(doc, null, 2));
  let out;
  try { out = execFileSync(PY, [path.join(AF, 'tools', 'validate_autoflow.py'), p], { encoding: 'utf8' }); } catch (e) { out = String(e.stdout); }
  return out.split('\n').filter(l => l.startsWith('ERROR') || l.startsWith('WARN'));
}

// ------------------------------------------------------------------ parser
const P = rmb.parseText;
ok(P('ok_sb').command === 'ok_sb' && P('อนุมัติบท #RainyBangkok').tag === 'RainyBangkok', 'ok_sb + #ชื่องาน');
ok(P('แก้บท ช็อต 5 ให้ฝนหยุด').args.text === 'ช็อต 5 ให้ฝนหยุด', 'แก้บท พร้อมข้อความ');
ok(P('edit_sb').kind === 'invalid', 'edit_sb ไม่มีข้อความ = invalid');
ok(JSON.stringify(P('retry 4, 12 ฝนน้อยลง').args) === JSON.stringify({ shot_ids: ['S04', 'S12'], text: 'ฝนน้อยลง' }), 'retry 4, 12 + note');
ok(P('retry S03-S05').args.shot_ids.join() === 'S03,S04,S05', 'retry ช่วง S03-S05');
ok(P('retry').kind === 'invalid', 'retry ไม่มีเลข = invalid');
ok(P('upscale 2k').args.recipe === 'seedvr2_flashvsr' && P('อัพสเกล none').args.recipe === 'none' && !P('upscale').args.recipe, 'upscale + recipe');
ok(P('เจนใหม่ char_mali ผมสั้น').args.ref_ids[0] === 'char_mali' && P('regen loc ฝนตก').args.box === 'loc', 'regen ref_id / box');
const nw = P('/mv ฝนตกที่บางกอก 9:16 2k claude');
ok(nw.kind === 'new' && nw.mode === 'mv' && nw.args.aspect === '9:16' && nw.args.recipe === 'seedvr2_flashvsr' && nw.args.storyboard_by === 'claude_desktop' && nw.args.text === 'ฝนตกที่บางกอก' && nw.args.subtitle_enabled === null, '/mv พร้อมตัวเลือก');
ok(P('/drama รักในสายฝน ซับ 2 นาที').args.subtitle_enabled === true && P('/drama รักในสายฝน ซับ').args.text === 'รักในสายฝน' && P('/mv ฝน ไม่มีซับ').args.subtitle_enabled === false, 'ตัวเลือก ซับ / ไม่มีซับ');
ok(P('/drama หญิงรอรถไฟ 2 นาที').args.target_duration_s === 120 && P('/i2v แมวเดินเล่น').channel === 'line_i2v', '/drama ความยาว, /i2v');
ok(P('สถานะ').kind === 'status' && P('help').kind === 'help' && P('สวัสดี').kind === 'none', 'สถานะ / help / ข้อความทั่วไป');
const pb = rmb.parsePostback(rmb.pbData('retry', '20261215_RainyBangkok', 3, 42, 'S04,S12'));
ok(pb.command === 'retry' && pb.gate === 'gate3_drafts' && pb.card_rev === 42 && pb.args.shot_ids.join() === 'S04,S12', 'postback retry ไป-กลับ');
ok(rmb.parsePostback('a=kb').command === 'kb', 'postback ปุ่มเปิดคีย์บอร์ด = kb (ไม่ทำอะไร)');
ok(rmb.projectNameFrom(null, 'ฝนตกที่บางกอก').startsWith('Project') && rmb.projectNameFrom(null, 'last train home') === 'LastTrainHome', 'ตั้งชื่อโปรเจกต์');
const projs = [
  { project_id: '20261215_A', active: true, stage: 'gate3_drafts', updated_at: '2026-12-15T10:00:00+07:00', gates: { gate3_drafts: { status: 'waiting', sent_at: '2026-12-15T10:00:00+07:00' } } },
  { project_id: '20261215_B', active: true, stage: 'gate1_storyboard', updated_at: '2026-12-15T11:00:00+07:00', gates: { gate1_storyboard: { status: 'waiting', sent_at: '2026-12-15T11:00:00+07:00' } } }];
ok(rmb.resolveProject(projs, null, 'gate3_drafts').project_id === '20261215_A' && rmb.resolveProject(projs, 'B', null).project_id === '20261215_B', 'หาโปรเจกต์จาก gate / #ชื่อ');

// ------------------------------------------------------------------ helpers
ok([120, 124, 125, 141, 142, 175].map(rmb.renderFramesFor).join() === '124,124,141,141,158,175', 'render_frames ตามกริด 17k+5');
ok(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(rmb.uuidFromKey('x')) && rmb.uuidFromKey('x') === rmb.uuidFromKey('x'), 'X-Line-Retry-Key จาก key คงที่');
const wav = rmb.wavFromPcm16(Buffer.alloc(9600), 48000, 1);
ok(wav.length === 9644 && wav.toString('ascii', 0, 4) === 'RIFF' && wav.readUInt32LE(24) === 48000, 'ห่อ PCM เป็น WAV 48 kHz');
const secret = 'linesecret';
ENV.RMB_LINE_CHANNEL_SECRET = secret;
const body = Buffer.from('{"events":[]}');
ok(rmb.verifyLine(body, crypto.createHmac('sha256', secret).update(body).digest('base64')) && !rmb.verifyLine(body, 'AAAA'), 'ตรวจ X-Line-Signature');
ENV.RMB_NUC_SHARED_SECRET = 's'.repeat(40);
const ts = String(Math.floor(Date.now() / 1000));
ok(rmb.verifyNuc({ 'x-rmb-timestamp': ts, 'x-rmb-signature': crypto.createHmac('sha256', ENV.RMB_NUC_SHARED_SECRET).update(ts + '.' + body).digest('hex') }, body), 'ตรวจลายเซ็น callback NUC');
ok(!rmb.verifyNuc({ 'x-rmb-timestamp': String(Number(ts) - 900), 'x-rmb-signature': 'x' }, body), 'callback timestamp เก่าถูกปฏิเสธ');

// ------------------------------------------------------------------ sanitizeAnalysis
const an = rmb.sanitizeAnalysis({ bpm: 92.4, time_signature: '4/4', key: 'F#m', language: 'th', genre: 'pop', mood_th: 'เหงา', confidence: 0.8,
  sections: [{ type: 'verse', start_s: 1.2, end_s: 30, energy: 0.4, has_vocal: true }, { type: 'chorus', start_s: 30, end_s: 30.9, energy: 0.9, has_vocal: true },
    { type: 'chorus', start_s: 31, end_s: 70, energy: 0.8, has_vocal: true }, { type: 'bogus', start_s: 70, end_s: 95, energy: 2, has_vocal: false }],
  lyrics_lines: [{ start_s: 13, end_s: 16, text: 'ฝนโปรย' }, { start_s: 12, end_s: 13, text: 'ก่อน' }, { start_s: 200, end_s: 210, text: 'เกิน' }],
  vocal_segments: [{ start_s: 12, end_s: 20 }, { start_s: 19, end_s: 25 }] }, 90.5, 'gemini-3.8-flash');
ok(an.sections[0].start_s === 0 && an.sections[an.sections.length - 1].end_s === 90.5 && an.sections.every((s, i) => i === 0 || s.start_s === an.sections[i - 1].end_s), 'ท่อนต่อเนื่อง 0 ถึงจบเพลง', an.sections);
ok(an.sections.every(s => s.end_s - s.start_s >= 2 || an.sections.length === 1) && new Set(an.sections.map(s => s.section_id)).size === an.sections.length, 'ท่อนสั้นถูกรวม และ id ไม่ซ้ำ');
ok(an.lyrics_lines.length === 2 && an.lyrics_lines[0].text === 'ก่อน' && an.lyrics_lines[0].line_no === 1, 'เนื้อเพลงเรียงตามเวลา ตัดบรรทัดเกินเพลง');
ok(an.vocal_segments.length === 1, 'รวมช่วงร้องที่ซ้อนกัน');

// ------------------------------------------------------------------ newManifest
const tk = JSON.parse(fs.readFileSync(path.join(AF, 'examples', '00_Inbox', '20261215-100112_rmb_music_button_k3p9.ticket.json'), 'utf8'));
const nm = rmb.newManifest(tk, '20261220_RainyBangkok');
let errs = validate(nm, 'manifest_new.json');
ok(!errs.length, 'manifest ใหม่ผ่าน schema', errs);
ok(nm.settings.upscale.target_width === 1728 && nm.settings.draft.width === 864 && nm.settings.draft.free_vram_after_each_shot === true, 'ตัวร่าง 864x480 + ล้าง VRAM ทุกช็อต, FlashVSR -> 1728x960');
const tk2 = JSON.parse(JSON.stringify(tk));
Object.assign(tk2.request, { mode: 'drama', aspect: '9:16', upscale_recipe: 'seedvr2_flashvsr' });
delete tk2.request.entry_type; delete tk2.request.timing_mode;   // ใบงานละครทั่วไป: ใช้ค่าเริ่มต้นตาม mode
const nm2 = rmb.newManifest(tk2, '20261220_Drama');
errs = validate(nm2, 'manifest_drama.json');
ok(!errs.length && nm2.settings.draft.width === 480 && nm2.settings.upscale.target_height === 2592 && nm2.settings.voice.output_format === 'pcm_48000', 'manifest ละคร 9:16 2K ผ่าน schema', errs);
ok(nm.settings.entry_type === 'song_first' && nm.settings.timing_mode === 'beat_grid' && nm2.settings.timing_mode === 'speech_driven' && rmb.newManifest(Object.assign({}, tk2, { files: [] }), '20261220_Drama2').settings.entry_type === 'script_first',
   'entry_type / timing_mode: จากใบงาน (RMB Music) หรือค่าเริ่มต้นตาม mode (ละคร = script_first + speech_driven)');
const tk3 = JSON.parse(JSON.stringify(tk2));
Object.assign(tk3.request, { timing_mode: 'free_pacing' });
const nm3 = rmb.newManifest(tk3, '20261220_Native');
ok(nm3.settings.audio_source === 'ai_generated' && nm3.settings.voice === null && !validate(nm3, 'manifest_native.json').length,
   'ละคร free_pacing (H3 พูดเอง ไม่มีเสียงพากย์): audio_source ai_generated ไม่ต้องตั้ง voice');
const P2 = rmb.parseText('เทค 4 2');
ok(P2.command === 'take' && P2.args.shot_ids[0] === 'S04' && P2.args.take_id === 'S04_a2', 'LINE "เทค 4 2" = สลับไปใช้เทค S04_a2');

// ------------------------------------------------------------------ assembleStoryboard (mv จาก audio_map ตัวอย่าง)
const PRJ = path.join(AF, 'examples', 'Projects', '20261215_RainyBangkok');
const am = JSON.parse(fs.readFileSync(path.join(PRJ, '02_Storyboard', 'audio_map.json'), 'utf8'));
const mm = JSON.parse(fs.readFileSync(path.join(PRJ, 'manifest.json'), 'utf8'));
mm.references = [{ ref_id: 'char_mali', box: 'Character', tag: '<Picture 1>', path: '03_References/Character/char_mali.png', source: 'user', status: 'ready', attempts: 0, ideogram: null, updated_at: mm.updated_at }];
const ctxs = { am, req: {}, lyrics: null };
const skel = rmb.shotSkeleton(mm, ctxs);
ok(skel.length === am.chunks.length && skel[3].trim_frames === am.chunks[3].trim_frames, 'โครงช็อต MV มาจาก audio_map');
function fakeGemini(sk, mode) {
  return {
    title_th: 'ฝนตกที่บางกอก', logline_th: 'หญิงสาวกับร่มแดง', synopsis_th: 'เรื่องย่อ',
    style: { visual_style_en: 'Cinematic neon-noir Bangkok night, wet reflective streets, 35mm film grain', palette: ['#0B1D3A', '#E63946', 'red'], lighting_en: 'neon', avoid_en: ['text'] },
    characters: [{ ref_id: 'char_mali', name: 'มะลิ', role_th: 'นักร้อง', look_en: 'Thai woman, 25, shoulder-length black hair, yellow raincoat', wardrobe_en: 'yellow raincoat' },
      { ref_id: 'Somchai', name: 'สมชาย', role_th: 'แฟนเก่า', look_en: 'Thai man, 27, short hair, grey hoodie' }],
    references: [{ ref_id: 'obj_umbrella', box: 'Object', description_th: 'ร่มแดง', ideogram_prompt_en: 'A red umbrella, three-quarter view, plain background' },
      { ref_id: 'loc_soi', box: 'Location', description_th: 'ซอยฝนตก', ideogram_prompt_en: 'An empty Bangkok soi at night in light rain, wide eye-level view' }],
    sections: mode === 'mv' ? [{ section_id: 'intro', label_th: 'เปิด', intent_th: 'ปูอารมณ์' }] : [{ section_id: 'act1', type: 'act1', shot_ids: sk.slice(0, 5).map(s => s.shot_id) }, { section_id: 'act2', type: 'act2', shot_ids: sk.slice(5).map(s => s.shot_id) }],
    shots: sk.map((s, i) => ({ shot_id: s.shot_id, label: mode === 'drama' ? (i % 2 ? 'DIALOGUE' : 'B-ROLL') : s.suggested_label,
      dialogue: mode === 'drama' && i % 2 ? { speaker_ref: 'char_mali', line: 'ฉันยังรอเธออยู่ตรงนี้', delivery_th: 'เศร้า', est_seconds: 2.4 } : null,
      refs: { picture_1: i % 3 === 0 ? null : 'char_mali', picture_2: i === 2 ? 'obj_umbrella' : null, picture_3: 'loc_soi' },
      prompt_en: i % 3 === 0 ? 'Rain falls over <Picture 3>, neon signs flicker. Sound: rain ambience, no vocals.' : '<Picture 1> walks slowly, holding <Picture 2> under the rain',
      summary_th: 'ช็อต ' + (i + 1), camera: { shot_size: 'MS', movement: 'push_in', angle: 'eye_level', lens_mm: 35 },
      continuity: { time_of_day: 'night', weather: 'light_rain', wardrobe_en: 'yellow raincoat', props_en: ['red umbrella'], screen_direction: 'left_to_right', carry_over_from: null },
      transition_in: i === 0 ? 'fade_in' : (i === 4 || i === 5 || i === 6 || i === 7 || i === 8 ? 'continuous' : 'cut'), qc_focus_th: 'หน้าชัด' })),
    continuity_report: { score: 88, summary_th: 'ok', issues: [{ shot_ids: ['S04'], category: 'props', severity: 'blocker', issue_th: 'ร่มหาย', fix_th: 'ใส่ร่ม', resolved: false }] }
  };
}
const sb = rmb.assembleStoryboard(mm, ctxs, skel, fakeGemini(skel, 'mv'), null, null);
errs = validate(sb, 'storyboard_mv.json');
ok(!errs.length, 'storyboard MV ที่ประกอบจากผล Gemini ผ่าน schema + กติกาภายใน', errs);
ok(sb.shots.every((s, i) => s.start_frame === am.chunks[i].start_frame && s.trim_frames === am.chunks[i].trim_frames), 'เลขเฟรมตรงกับ audio_map ทุกช็อต');
ok(sb.shots[7].transition_in === 'cut' && sb.shots[6].transition_in === 'continuous' && sb.shots[8].continuity.carry_over_from === 'S08', 'ตัด chain continuous เกิน 4 ช็อต (S05-S07 ต่อ S04, S08 ตัดใหม่)');
ok(sb.references.some(r => r.ref_id === 'char_somchai') && !sb.references.some(r => r.ref_id === 'obj_umbrella' && r.file.includes('Character')), 'ตัวละครทุกตัวมี reference ใน box ที่ถูก');
ok(sb.shots.every(s => s.prompt_en.startsWith('Cinematic neon-noir')), 'prompt ขึ้นต้นด้วย visual style');
const lockOk = sb.look_bible && sb.look_bible.style_lock_en === sb.style.visual_style_en && sb.look_bible.wardrobe_lock_en.char_mali === 'yellow raincoat' && sb.look_bible.negative_en.includes('text');
ok(lockOk && sb.subtitle_enabled === false, 'look_bible ล็อกสไตล์/ชุด/negative + subtitle_enabled ค่าเริ่มต้น');
ok(sb.shots.every(s => s.camera_movement && !s.prompt_en.toLowerCase().includes(s.camera_movement.toLowerCase()) && s.prompt_override === null && s.subtitle_text === null), 'camera_movement แยกจาก prompt ทุกช็อต');
const voc = sb.shots.filter(s => s.label === 'VOCAL');
ok(voc.length && voc.every(s => /sings "[^"]+" in sync with <Audio 1>/.test(s.prompt_en) && s.prompt_en.indexOf('"') < s.prompt_en.indexOf('Sound:')), 'ช็อต VOCAL ใส่เนื้อร้องในเครื่องหมายคำพูดก่อนประโยค Sound');
const warns = validateAll(sb, 'storyboard_mv_w.json').filter(l => /camera_movement|เครื่องหมายคำพูด|style_lock/.test(l));
ok(!warns.length, 'validator ไม่เตือนเรื่อง look_bible/camera_movement/เนื้อร้อง', warns);
ok(sb.continuity_report.issues[0].severity === 'major', 'blocker ที่ยังไม่แก้ถูกลดเป็น major (ไม่ค้าง Gate 1)');
const sb2 = rmb.assembleStoryboard(mm, ctxs, skel, Object.assign(fakeGemini(skel, 'mv'), { title_th: 'ฝนตกที่บางกอก (แก้)' }), sb, 'ช็อต 2 ให้ร่มเป็นสีน้ำเงิน');
errs = validate(sb2, 'storyboard_mv2.json');
ok(!errs.length && sb2.rev === 2 && sb2.change_log.length === 2 && sb2.change_log[1].request_th.includes('สีน้ำเงิน'), 'แก้บทได้ rev 2 พร้อม change_log', errs);

// ละคร (ไม่มี audio_map): ช็อตละ 144 เฟรม บทพูดยาวขยายช็อต
const md = JSON.parse(JSON.stringify(nm2));
md.project_id = '20261220_Drama';
const skd = rmb.shotSkeleton(md, { req: { target_duration_s: 120 } });
ok(skd.length === 20 && skd.every(s => s.trim_frames === 144), 'โครงละคร 120 วินาที = 20 ช็อต x 144 เฟรม');
const gd = fakeGemini(skd, 'drama');
gd.shots[1].dialogue.line = 'ประโยคยาวมากมากมากที่ต้องใช้เวลาพูดเกินหกวินาทีแน่นอนเลยนะ';
gd.shots[1].dialogue.est_seconds = 6.5;
const sbd = rmb.assembleStoryboard(md, { req: {}, am: null }, skd, gd, null, null);
errs = validate(sbd, 'storyboard_drama.json');
ok(!errs.length, 'storyboard ละครผ่าน schema', errs);
ok(sbd.shots[1].trim_frames === 168 && sbd.shots[1].render_frames === 175 && sbd.shots[2].start_frame === 144 + 168, 'บทพูด 6.5 วิ ขยายช็อตเป็น 168 เฟรม (เรนเดอร์ 175) และเลื่อนช็อตถัดไป');
ok(sbd.characters.every(c => c.voice && c.voice.voice_id === 'voiceABC123'), 'ตัวละครละครได้ voice_id เริ่มต้น');
ok(sbd.shots.filter(s => s.label === 'DIALOGUE').every(s => s.prompt_en.includes('says "' + s.dialogue.line.slice(0, 20))), 'ช็อต DIALOGUE ใส่บทพูดในเครื่องหมายคำพูด');
const sbd2 = rmb.assembleStoryboard(md, { req: { subtitle_enabled: true }, am: null }, skd, gd, null, null);
const sbd3 = rmb.assembleStoryboard(md, { req: {}, am: null }, skd, gd, sbd2, 'แก้ช็อต 3');
ok(sbd2.subtitle_enabled === true && sbd3.subtitle_enabled === true && !validate(sbd3, 'storyboard_drama3.json').length, 'subtitle_enabled จากใบงาน และคงค่าเดิมตอนแก้บท');
const gm = fakeGemini(skd, 'drama');
gm.shots.forEach((x, i) => { x.transition_in = i ? 'match_cut' : 'fade_in'; });
const sbm = rmb.assembleStoryboard(md, { req: {}, am: null }, skd, gm, null, null);
let run = 0, maxRun = 0;
sbm.shots.forEach(x => { run = ['continuous', 'match_cut'].includes(x.transition_in) ? run + 1 : 0; maxRun = Math.max(maxRun, run); });
ok(maxRun <= 3, 'match_cut ติดกันไม่เกิน 3 ช็อต (' + maxRun + ')');

// ------------------------------------------------------------------ Flex cards
const card1 = rmb.gate1Card(mm, sb, 15, 'https://drive.google.com/file/d/x/view');
const s1 = JSON.stringify(card1);
ok(card1.type === 'flex' && card1.contents.contents.length <= 12 && card1.altText.length <= 400 && s1.length < 30000, 'การ์ด Gate 1: carousel ≤12, ขนาด < 30KB (' + s1.length + ')');
const datas = s1.match(/"data":"[^"]*"/g) || [];
ok(datas.length && datas.every(d => d.length < 310) && s1.includes('r=15'), 'postback data มี card_rev และยาวไม่เกิน 300');
ok(s1.includes('"inputOption":"openKeyboard"') && s1.includes('"data":"a=kb"'), 'ปุ่มแก้บทเปิดคีย์บอร์ด (postback ไม่ทำอะไร)');
const refs = [{ ref_id: 'char_mali', box: 'Character', path: '05_LINE_Previews/ref_char_mali.jpg', url: 'https://nuc.example/img/a.jpg' }];
ok(rmb.gate2Card(mm, refs, 16).contents.contents.length === 2, 'การ์ด Gate 2 มีหน้าสรุป + ภาพ');
mm.shots.forEach(s => { s.status = 'review'; });
const g3 = rmb.gate3Messages(mm, [{ page: 1, shot_ids: mm.shots.slice(0, 9).map(s => s.shot_id), url: 'https://nuc.example/img/g1.jpg', width: 1040, height: 600, path: 'x' }],
  [{ shot_id: 'S04', severity: 'bad', issue_th: 'มือเกิน', aspect: 'visual' }, { shot_id: 'S07', severity: 'warn', issue_th: 'ปากไม่ขยับ', aspect: 'lipsync' }], 17, 'gemini-3.8-flash');
const s3 = JSON.stringify(g3);
ok(g3.length === 1 && s3.includes('x=S04') && s3.includes('"quickReply"') && s3.length < 30000, 'การ์ด Gate 3: ปุ่ม retry ช็อตที่ Gemini ติดธง + quick reply recipe');
mm.final = Object.assign(mm.final, { status: 'ready', path: '06_Final/FINAL_RainyBangkok.mp4', probe: { width: 1728, height: 960, fps: 24, frames: 2919, duration_s: 121.625, has_audio: true, bytes: 120000000 } });
ok(JSON.stringify(rmb.gate4Card(mm, { view_url: 'https://drive.google.com/file/d/x/view' }, 18)).includes('ok_final'), 'การ์ด Gate 4');
mm.settings.subtitle_enabled = true;
mm.final_qc = { status: 'warn', checked_at: mm.updated_at, video_s: 121.625, audio_s: 121.6, delta_s: 0.025, frames: 2919, black_segments: [], mean_volume_db: -16.2, max_volume_db: -0.05, subtitles: true,
  issues: [{ code: 'CLIPPING', severity: 'warn', message_th: 'เสียงพีคถึง -0.05 dB อาจแตก' }] };
const s4 = JSON.stringify(rmb.gate4Card(mm, {}, 19));
ok(s4.includes('Final QC') && s4.includes('-0.05 dB อาจแตก') && s4.includes('ฝังแล้ว'), 'การ์ด Gate 4 แสดงผล Final QC + ซับ');
ok(s3.includes('#07 [ลิปซิงก์]') && s3.includes('#04 [ภาพ]'), 'การ์ด Gate 3 บอกด้าน QC (ภาพ/ลิปซิงก์)');
ok(JSON.stringify(rmb.statusCard([{ project_id: mm.project_id, title: 'x', stage: 'drafting', active: true, gates: {}, stats: mm.stats }], { found: true, balance: 50, hours_left_l4: 27.7, active_sessions: [] }, { jobs: [], workers: [], paused: false })).includes('CU'), 'การ์ดสถานะ');

const tkm = { files: [{ name: 'T_master.wav', bytes: 1000 }, { name: 'T_song.json', bytes: 50 }] };
ok(rmb.ticketFilesPending(tkm, [{ name: 'T_master.wav', bytes: 400 }]).join() === 'T_master.wav,T_song.json'
  && rmb.ticketFilesPending(tkm, [{ name: 'T_master.wav', bytes: 1000 }, { name: 'T_song.json', bytes: 50 }]).length === 0,
  'ใบงาน RMB Music: รอไฟล์ใน 00_Inbox ซิงก์ครบขนาดก่อนสร้างโปรเจกต์');
const tki = rmb.ticketInputs({ ticket_id: 'T', files: [{ role: 'song_meta', name: 'T_song.json' }, { role: 'master_audio', name: 'T_master.wav' }] });
ok(tki.master_audio === '01_Input/master.wav', 'role song_meta ไม่กระทบ master_audio');

console.log(`\nALL OK (${N})`);
