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
