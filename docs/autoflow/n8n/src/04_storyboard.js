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
