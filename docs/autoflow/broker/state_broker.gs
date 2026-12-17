/**
 * RMB AutoFlow · State Broker (Google Apps Script Web App)
 *
 * ผู้เขียนคนเดียว (single writer) ของ
 *   /RMB_AutoFlow/_System/active_queue.json
 *   /RMB_AutoFlow/Projects/{project_id}/manifest.json
 * และเป็นผู้ตั้ง storyboard.json เป็น "approved" ตอนผ่าน Gate 1
 *
 * ทุกคำขอเข้าคิวด้วย LockService.getScriptLock() จึงไม่มีการเขียนทับกันระหว่าง n8n, NUC และ Colab
 * ไฟล์ยังอยู่บน Google Drive ตามกฎโปรเจกต์ (n8n บน NAS ยัง stateless)
 *
 * เรียกใช้: POST {WEB_APP_URL} body เป็น JSON
 *   { "token": "...", "action": "transition", "key": "idempotency-key", "args": { ... } }
 * ตอบกลับ: { "ok": true, "data": ..., "rev": 58 } หรือ { "ok": false, "code": "CONFLICT", "error": "..." }
 * (Apps Script อ่าน header ไม่ได้ token จึงอยู่ใน body และไคลเอนต์ต้อง follow redirect 302)
 *
 * Script properties ที่ต้องตั้ง (Project Settings → Script properties):
 *   ROOT_FOLDER_ID        id ของโฟลเดอร์ RMB_AutoFlow บน Drive
 *   TOKEN_N8N             token ของ n8n
 *   TOKEN_NUC             token ของ nuc_worker
 *   TOKEN_COLAB_VIDEO     token ของ rmb-video-colab
 *   TOKEN_COLAB_IMAGE     token ของ rmb-image-colab
 *   LINE_OWNER_USER_IDS   (ไม่บังคับ) userId ของ LINE ที่สั่งงานได้ คั่นด้วย ,
 *   CU_LEDGER_FILE_ID     (ไม่บังคับ) id ของ ComfyUI/colab_cu_ledger.json ถ้าไม่ตั้ง Broker หาจากโฟลเดอร์แม่ของ RMB_AutoFlow
 *   BROKER_SECRET         (ไม่บังคับ แนะนำ) ความลับร่วมชั้นที่สอง: เมื่อตั้งแล้วทุกคำขอต้องมี ts (epoch วินาที, คลาดได้ 300 วินาที)
 *                         และ sig = hex(HMAC-SHA256(BROKER_SECRET, ts + "." + action + "." + (key || "")))
 *                         กันนำคำขอเก่ามายิงซ้ำ แม้ token รั่ว (ไคลเอนต์อ่านจาก env RMB_BROKER_SECRET / BROKER_SECRET)
 *
 * schema: docs/autoflow/schemas/*.schema.json (rmb-autoflow/*@1)
 */

var VERSION = '1.4.0';
var TZ = 'Asia/Bangkok';
var LOCK_WAIT_MS = 30000;
var MAX_APPLIED_KEYS = 500;
var MAX_EVENT_IDS = 500;
var MAX_SHOT_HISTORY = 60;
var WORKER_GONE_MINUTES = 15;
var CU_RATE_DEFAULT = 1.8;
var MAX_ATTEMPTS_DEFAULT = 3;
var ATTEMPT_CEILING = 30;      // draft.attempt ไม่รีเซ็ต (ชื่อไฟล์เทค Sxx_aN ไม่ชนกัน) เพดานรวมตาม schema
var MAX_TAKES = 30;
var TAKE_QC = ['pending', 'pass', 'fail', 'rejected'];
// v1.4.0 ลำดับคิวข้ามโปรเจกต์ (claim): priority หลังบวก aging → ชนิดงาน (upscale มาก่อน) → created_at เก่าก่อน
var KIND_ORDER = { upscale: 0, render_drafts: 1, gen_references: 2 };
var AGING_MINUTES_DEFAULT = 30;   // รอครบทุก 30 นาที priority ดีขึ้น 1 ขั้น (ตั้งใน active_queue.settings.aging_minutes, 0 = ปิด)
var AGING_MAX_BOOST_DEFAULT = 2;  // ดีขึ้นได้สูงสุด 2 ขั้น (settings.aging_max_boost) และไม่ต่ำกว่า priority 1

var SHOT_STATUSES = ['pending_draft', 'rendering_draft', 'review', 'pending_upscale', 'upscaling', 'done', 'failed'];

// ตารางสถานะที่อนุญาต [from, to, ใครสั่งได้] (ต้องตรงกับ ALLOWED_TRANSITIONS ใน tools/validate_autoflow.py)
var ALLOWED = [
  ['pending_draft', 'rendering_draft', ['colab_video']],
  ['rendering_draft', 'review', ['colab_video']],
  ['rendering_draft', 'pending_draft', ['colab_video', 'n8n']],
  ['rendering_draft', 'failed', ['colab_video', 'n8n']],
  ['review', 'pending_draft', ['n8n']],
  ['review', 'pending_upscale', ['n8n']],
  ['review', 'done', ['n8n']],
  ['pending_upscale', 'upscaling', ['colab_video']],
  ['upscaling', 'done', ['colab_video']],
  ['upscaling', 'pending_upscale', ['colab_video', 'n8n']],
  ['upscaling', 'failed', ['colab_video', 'n8n']],
  ['failed', 'pending_draft', ['n8n']],
  ['failed', 'pending_upscale', ['n8n']],
  // select_take: เลือกเทคเก่ากลับมาใช้ (ไฟล์เดิมยังอยู่ ไม่ต้องเรนเดอร์ใหม่)
  ['pending_draft', 'review', ['n8n']],
  ['failed', 'review', ['n8n']]
];

// คำสั่ง Gate ที่รับได้ในแต่ละ Gate
var GATE_COMMANDS = {
  gate1_storyboard: ['ok_sb', 'edit_sb'],
  gate2_references: ['ok_ref', 'regen'],
  gate3_drafts: ['retry', 'upscale', 'take'],
  gate4_final: ['ok_final', 'reassemble']
};
var GLOBAL_COMMANDS = ['pause', 'resume', 'cancel'];

// ส่วนของ manifest ที่แต่ละผู้เรียกแก้ผ่าน action "patch" ได้ (ส่วนอื่นต้องผ่าน action เฉพาะ)
var PATCH_WHITELIST = {
  n8n: ['title', 'settings', 'inputs', 'files', 'line.to', 'line.to_type', 'line.last_push_at',
        'line.last_reply_token_used', 'references', 'error', 'final.drive_file_id', 'final.share_url',
        'final.delivered_at', 'final.colab_shutdown_reminded_at', 'final.status', 'cleanup.policy',
        'gates.gate1_storyboard.status', 'gates.gate2_references.status', 'gates.gate3_drafts.status',
        'gates.gate4_final.status', 'grids'],
  nuc_worker: ['grids', 'final.status', 'final.path', 'final.probe', 'final.sha256', 'final.assembled_at', 'final_qc', 'final.subtitles_path',
               'cleanup.chunks_deleted_at', 'cleanup.deleted_bytes', 'files.audio_map', 'inputs.master_audio'],
  colab_image: ['references'],
  colab_video: []
};

// ======================================================================= entry points
function doGet(e) {
  var action = (e && e.parameter && e.parameter.action) || 'health';
  if (action !== 'health') return json_({ ok: false, code: 'BAD_REQUEST', error: 'GET รองรับเฉพาะ action=health' });
  return json_({ ok: true, data: { service: 'rmb-autoflow-broker', version: VERSION, time: now_() } });
}

function doPost(e) {
  var req;
  try {
    req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json_({ ok: false, code: 'BAD_REQUEST', error: 'body ไม่ใช่ JSON' });
  }
  return json_(handle_(req));
}

/** แยกออกมาเพื่อให้ทดสอบและเรียกจาก ingest_events ได้ */
function handle_(req) {
  var actor = actorFromToken_(req.token);
  if (!actor) return { ok: false, code: 'UNAUTHORIZED', error: 'token ไม่ถูกต้อง' };
  var fn = ACTIONS[req.action];
  if (!fn) return { ok: false, code: 'BAD_REQUEST', error: 'ไม่รู้จัก action ' + req.action };
  // RMB Music มีสิทธิ์แค่ส่งใบงาน (ไม่อ่าน manifest/คิว)
  if (actor === 'colab_music' && ['put_ticket', 'health'].indexOf(req.action) < 0) return { ok: false, code: 'FORBIDDEN', error: 'colab_music ใช้ได้เฉพาะ put_ticket' };
  var secret = prop_('BROKER_SECRET');
  if (secret) {
    var ts = Number(req.ts);
    if (!ts || Math.abs(Date.now() / 1000 - ts) > SIG_MAX_SKEW_S) return { ok: false, code: 'UNAUTHORIZED', error: 'ts หายหรือเก่าเกินไป (ตรวจนาฬิกา / BROKER_SECRET)' };
    var expect = hmacHex_(secret, String(req.ts) + '.' + req.action + '.' + (req.key || ''));
    if (!safeEqual_(expect, String(req.sig || ''))) return { ok: false, code: 'UNAUTHORIZED', error: 'sig ไม่ถูกต้อง (BROKER_SECRET)' };
  }
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(LOCK_WAIT_MS);
  } catch (err) {
    return { ok: false, code: 'BUSY', error: 'Broker ยุ่ง ลองใหม่ด้วย key เดิม' };
  }
  try {
    var out = fn(actor, req.args || {}, req.key || null);
    out.ok = out.ok !== false;
    return out;
  } catch (err) {
    if (err && err.brokerCode) return { ok: false, code: err.brokerCode, error: err.message, data: err.data || null };
    return { ok: false, code: 'INTERNAL', error: String(err && err.stack || err) };
  } finally {
    lock.releaseLock();
  }
}

var ACTIONS = {
  health: function () { return { data: { service: 'rmb-autoflow-broker', version: VERSION, time: now_() } }; },
  get_manifest: actGetManifest_,
  get_queue: actGetQueue_,
  queue_order: actQueueOrder_,
  create_project: actCreateProject_,
  init_shots: actInitShots_,
  approve_storyboard: actApproveStoryboard_,
  set_stage: actSetStage_,
  patch: actPatch_,
  transition: actTransition_,
  heartbeat: actHeartbeat_,
  register_worker: actRegisterWorker_,
  unregister_worker: actUnregisterWorker_,
  enqueue: actEnqueue_,
  claim: actClaim_,
  job_done: actJobDone_,
  set_paused: actSetPaused_,
  mark_card_sent: actMarkCardSent_,
  gate_command: actGateCommand_,
  reconcile: actReconcile_,
  ingest_events: actIngestEvents_,
  list_inbox: actListInbox_,
  ingest_ticket: actIngestTicket_,
  list_projects: actListProjects_,
  read_file: actReadFile_,
  write_file: actWriteFile_,
  file_info: actFileInfo_,
  cu_status: actCuStatus_,
  try_lock: actTryLock_,
  put_ticket: actPutTicket_,
  select_take: actSelectTake_,
  take_qc: actTakeQc_,
  unlock: actUnlock_
};

// ======================================================================= actions: read
function actGetManifest_(actor, a) {
  var m = loadManifest_(a.project_id);
  return { data: m.data, rev: m.data.rev };
}

function actGetQueue_(actor) {
  var q = loadQueue_();
  return { data: q.data, rev: q.data.rev };
}

/** v1.4.0 อ่านอย่างเดียว: ลำดับงานที่รอ (queued) ตามที่ claim จะเลือก ใช้ดูว่าทำไมงานไหนได้ก่อน */
function actQueueOrder_(actor) {
  var q = loadQueue_().data;
  var rows = queueOrder_(q.jobs.filter(function (x) { return x.status === 'queued'; }), q.settings, Date.now());
  return { data: rows.map(function (r, i) {
    return { rank: i + 1, job_id: r.job.job_id, project_id: r.job.project_id, kind: r.job.kind, priority: r.job.priority,
      effective_priority: r.effective_priority, boost: r.boost, waited_min: r.waited_min };
  }), rev: q.rev };
}

// ======================================================================= actions: project
function actCreateProject_(actor, a, key) {
  need_(actor, ['n8n']);
  var m = a.manifest;
  if (!m || m.schema !== 'rmb-autoflow/manifest@1') fail_('BAD_REQUEST', 'ต้องส่ง manifest ฉบับเริ่มต้น (schema rmb-autoflow/manifest@1)');
  if (!/^[0-9]{8}_[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/.test(m.project_id || '')) fail_('BAD_REQUEST', 'project_id ไม่ถูกรูปแบบ');
  var projects = subFolder_(root_(), 'Projects', true);
  if (findFile_(subFolder_(projects, m.project_id, true), 'manifest.json')) {
    var exist = loadManifest_(m.project_id);
    if (key && exist.data.applied_keys.indexOf(key) >= 0) return { data: { duplicate: true }, rev: exist.data.rev };
    fail_('CONFLICT', 'มีโปรเจกต์นี้แล้ว');
  }
  var pf = subFolder_(projects, m.project_id, true);
  ['01_Input', '02_Storyboard', '03_References/Character', '03_References/Object', '03_References/Location',
   '04_Chunks/audio_6s', '04_Chunks/drafts_480p', '05_LINE_Previews', '06_Final/upscaled_6s'].forEach(function (p) {
    folderPath_(pf, p, true);
  });
  m.rev = 1;
  m.applied_keys = key ? [key] : [];
  m.created_at = m.created_at || now_();
  m.updated_at = now_();
  m.updated_by = actor;
  recomputeStats_(m);
  writeJson_(pf, 'manifest.json', m);
  return { data: { project_id: m.project_id, folder_id: pf.getId() }, rev: 1 };
}

/** สร้าง manifest.shots และ manifest.references จาก storyboard (+ audio_map) หลังผ่าน Gate 1 */
function actInitShots_(actor, a, key) {
  need_(actor, ['n8n']);
  return mutateManifest_(a.project_id, actor, key, a.expected_rev, function (m, pf) {
    var sbFolder = folderPath_(pf, '02_Storyboard', false);
    var sb = readJson_(sbFolder, 'storyboard.json');
    if (!sb) fail_('MISSING_FILE', 'ไม่พบ 02_Storyboard/storyboard.json');
    sb = sb.data;
    if (sb.status !== 'approved') fail_('BAD_STATE', 'storyboard ต้องผ่าน Gate 1 ก่อน');
    var am = readJson_(sbFolder, 'audio_map.json');
    var chunks = {};
    if (am) am.data.chunks.forEach(function (c) { chunks[c.shot_id] = c; });
    var running = m.shots.filter(function (s) { return s.status !== 'pending_draft'; });
    if (running.length && !a.force) fail_('BAD_STATE', 'มีช็อตที่เริ่มเรนเดอร์แล้ว ส่ง force: true ถ้าต้องการสร้างใหม่ทั้งหมด');
    var d = m.settings.draft;
    var t = now_();
    if (sb.entry_type) m.settings.entry_type = sb.entry_type;
    if (sb.timing_mode) m.settings.timing_mode = sb.timing_mode;
    var old = {};
    m.shots.forEach(function (s) { old[s.shot_id] = s; });
    m.shots = sb.shots.map(function (s) {
      var c = chunks[s.shot_id] || null;
      var st = shotTypeOf_(s);
      if (!c && st === 'VOCAL_SYNC') {
        fail_('BAD_STATE', s.shot_id + ' เป็น VOCAL_SYNC (' + s.label + ') ต้องหั่นเสียงก่อน (audio_map.json ยังไม่มี chunk ของช็อตนี้)');
      }
      // สร้างใหม่ด้วย force: เก็บตัวนับ attempt / เทคเดิมไว้ ไฟล์เทคเก่าจะไม่ถูกเขียนทับ
      var prev = old[s.shot_id] || null;
      var keepTakes = prev && prev.takes && prev.timing.render_frames === s.render_frames ? prev.takes : [];
      if (c && (c.start_frame !== s.start_frame || c.trim_frames !== s.trim_frames)) {
        fail_('VALIDATION', s.shot_id + ' เลขเฟรมใน storyboard ไม่ตรงกับ audio_map');
      }
      return {
        shot_id: s.shot_id, index: s.index, label: s.label, shot_type: st, status: 'pending_draft', lease: null,
        timing: {
          start_frame: s.start_frame, trim_frames: s.trim_frames, render_frames: s.render_frames,
          k: (s.render_frames - 5) / 17, audio_in_s: s.start_s, audio_out_s: s.end_s,
          audio_path: c ? c.path : null, vocal_path: c ? c.vocal_path : null, audio_sha256: c ? c.sha256 : null,
          trim_head_s: s.trim_head_s == null ? null : s.trim_head_s, trim_tail_s: s.trim_tail_s == null ? null : s.trim_tail_s
        },
        takes: keepTakes, selected_take_id: null,
        draft: {
          attempt: prev ? prev.draft.attempt : 0,
          max_attempts: Math.min(ATTEMPT_CEILING, (prev ? prev.draft.attempt : 0) + (a.max_attempts || MAX_ATTEMPTS_DEFAULT)),
          seed: null, seed_history: prev ? prev.draft.seed_history.slice(-ATTEMPT_CEILING) : [], content_hash: null,
          path: null, probe: null, worker_id: null, started_at: null, finished_at: null, render_s: null,
          load_s: null, vram_freed: false
        },
        upscale: {
          recipe: m.settings.upscale.recipe, attempt: 0, content_hash: null, path: null, probe: null,
          source_draft_attempt: null, worker_id: null, started_at: null, finished_at: null, upscale_s: null,
          vram_freed: false
        },
        review: { grid_page: Math.ceil(s.index / 9), grid_cell: ((s.index - 1) % 9) + 1, retry_requests: [] },
        error: null, history: [], cu: 0, updated_at: t, updated_by: actor,
        camera_movement: s.camera_movement || null, prompt_override: s.prompt_override || null
      };
    });
    m.settings.subtitle_enabled = !!sb.subtitle_enabled;
    var known = {};
    m.references.forEach(function (r) { known[r.ref_id] = r; });
    m.references = sb.references.map(function (r) {
      var old = known[r.ref_id];
      var exists = !!fileAtPath_(pf, r.file);
      return {
        ref_id: r.ref_id, box: r.box, tag: r.tag, path: r.file,
        source: old ? old.source : (exists ? 'user' : 'ideogram_4.6'),
        status: exists ? 'ready' : (old && old.status !== 'ready' ? old.status : 'missing'),
        attempts: old ? old.attempts : 0, ideogram: old ? old.ideogram : null, updated_at: t
      };
    });
    if (d && typeof d.seed_base !== 'number') fail_('VALIDATION', 'settings.draft.seed_base ต้องมีค่า');
    return { shots: m.shots.length, missing_refs: m.references.filter(function (r) { return r.status !== 'ready'; }).map(function (r) { return r.ref_id; }) };
  });
}

/** ok_sb: ตั้ง storyboard.json เป็น approved แล้วบันทึก sha256 ที่อนุมัติ */
function actApproveStoryboard_(actor, a, key) {
  need_(actor, ['n8n']);
  return mutateManifest_(a.project_id, actor, key, a.expected_rev, function (m, pf) {
    var sbFolder = folderPath_(pf, '02_Storyboard', false);
    var sb = readJson_(sbFolder, 'storyboard.json');
    if (!sb) fail_('MISSING_FILE', 'ไม่พบ storyboard.json');
    if (a.storyboard_rev && sb.data.rev !== a.storyboard_rev) {
      fail_('STALE_REVISION', 'storyboard บน Drive เป็น rev ' + sb.data.rev + ' แต่อนุมัติ rev ' + a.storyboard_rev);
    }
    sb.data.status = 'approved';
    var text = writeJson_(sbFolder, 'storyboard.json', sb.data);
    var sha = sha256Hex_(text);
    m.files.storyboard = {
      path: '02_Storyboard/storyboard.json', rev: sb.data.rev, sha256: sha,
      approved_rev: sb.data.rev, approved_sha256: sha, updated_at: now_()
    };
    var amFile = readJson_(sbFolder, 'audio_map.json');
    if (amFile) {
      var amSha = sha256Hex_(amFile.text);
      m.files.audio_map = {
        path: '02_Storyboard/audio_map.json', rev: amFile.data.rev, sha256: amSha,
        approved_rev: amFile.data.rev, approved_sha256: amSha, updated_at: now_()
      };
    }
    return { storyboard_rev: sb.data.rev, sha256: sha };
  });
}

function actSetStage_(actor, a, key) {
  need_(actor, ['n8n']);
  return mutateManifest_(a.project_id, actor, key, a.expected_rev, function (m) {
    m.stage = a.stage;
    var entry = { stage: a.stage, at: now_(), by: actor };
    if (a.note) entry.note = String(a.note).slice(0, 500);
    m.stage_history.push(entry);
    if (m.stage_history.length > 200) m.stage_history = m.stage_history.slice(-200);
    return { stage: m.stage };
  });
}

/** แก้ส่วนที่อนุญาตของ manifest: args.ops = [{path: "final.status", value: "ready", mode: "set"|"append"|"merge"}] */
function actPatch_(actor, a, key) {
  var allowed = PATCH_WHITELIST[actor] || [];
  return mutateManifest_(a.project_id, actor, key, a.expected_rev, function (m) {
    (a.ops || []).forEach(function (op) {
      var ok = allowed.some(function (p) { return op.path === p || op.path.indexOf(p + '.') === 0; });
      if (!ok) fail_('FORBIDDEN', actor + ' แก้ ' + op.path + ' ไม่ได้');
      setPath_(m, op.path, op.value, op.mode || 'set');
    });
    return { applied: (a.ops || []).length };
  });
}

// ======================================================================= actions: shots
/**
 * args: { project_id, shot_id, from, to, worker_id?, job_id?, reason?, patch?: {draft, upscale, error, review}, expected_rev? }
 * ตรวจ from ตรงสถานะจริง + อยู่ในตาราง ALLOWED + ผู้เรียกมีสิทธิ์ แล้วจัดการ lease / attempt / history ให้
 */
function actTransition_(actor, a, key) {
  return mutateManifest_(a.project_id, actor, key, a.expected_rev, function (m) {
    return applyTransition_(m, actor, a, key);
  });
}

function applyTransition_(m, actor, a, key) {
  var s = shotById_(m, a.shot_id);
  if (s.status !== a.from) fail_('CONFLICT', a.shot_id + ' สถานะจริงคือ ' + s.status + ' ไม่ใช่ ' + a.from, { status: s.status });
  var rule = ALLOWED.filter(function (r) { return r[0] === a.from && r[1] === a.to; })[0];
  if (!rule) fail_('BAD_TRANSITION', 'ไม่อนุญาต ' + a.from + ' -> ' + a.to);
  if (rule[2].indexOf(actor) < 0) fail_('FORBIDDEN', actor + ' สั่ง ' + a.from + ' -> ' + a.to + ' ไม่ได้');
  var t = now_();
  var to = a.to;
  var p = a.patch || {};
  // claim: ต้องมี lease
  if (to === 'rendering_draft' || to === 'upscaling') {
    if (!a.worker_id || !a.job_id) fail_('BAD_REQUEST', 'claim ต้องมี worker_id และ job_id');
    var q = loadQueue_().data;
    var leaseSec = q.settings.lease_seconds;
    s.lease = { owner: a.worker_id, job_id: a.job_id, leased_at: t, heartbeat_at: t, until: addSec_(leaseSec) };
    if (to === 'rendering_draft') {
      if (s.draft.attempt >= s.draft.max_attempts || s.draft.attempt >= ATTEMPT_CEILING) fail_('MAX_ATTEMPTS', a.shot_id + ' ใช้ครบ ' + s.draft.max_attempts + ' ครั้งแล้ว');
      s.draft.attempt += 1;
      s.draft.worker_id = a.worker_id;
      s.draft.started_at = t;
    } else {
      s.upscale.attempt += 1;
      s.upscale.worker_id = a.worker_id;
      s.upscale.started_at = t;
    }
  } else {
    if ((a.from === 'rendering_draft' || a.from === 'upscaling') && actor === 'colab_video' &&
        s.lease && s.lease.owner !== a.worker_id) {
      fail_('LEASE_LOST', a.shot_id + ' ถูกจองโดย ' + s.lease.owner);
    }
    s.lease = null;
  }
  // งานล้ม: ถ้าครบ max_attempts ให้เป็น failed
  if (a.from === 'rendering_draft' && to === 'pending_draft' && s.draft.attempt >= s.draft.max_attempts) to = 'failed';
  if (a.from === 'upscaling' && to === 'pending_upscale' && s.upscale.attempt >= s.draft.max_attempts) to = 'failed';
  // retry จาก Gate 3 หรือหลัง failed: เก็บ seed เดิม ล้างผลรอบก่อน
  if (to === 'pending_draft' && (a.from === 'review' || a.from === 'failed' || a.from === 'rendering_draft')) {
    if (s.draft.seed !== null && s.draft.seed !== undefined && s.draft.seed_history.indexOf(s.draft.seed) < 0) {
      s.draft.seed_history.push(s.draft.seed);
    }
    s.draft.seed = null; s.draft.content_hash = null; s.draft.path = null; s.draft.probe = null;
    s.draft.worker_id = null; s.draft.started_at = null; s.draft.finished_at = null;
    s.draft.render_s = null; s.draft.load_s = null; s.draft.vram_freed = false;
    // ไม่รีเซ็ต attempt (เดิมรีเซ็ตเป็น 0 ทำให้ชื่อไฟล์ Sxx_a1 ชนเทคเก่า) ขยายเพดานแทน
    if (a.from === 'failed') s.draft.max_attempts = Math.min(ATTEMPT_CEILING, s.draft.attempt + MAX_ATTEMPTS_DEFAULT);
    // retry จาก Gate 3: เทคที่ใช้อยู่ถูกปัด (ไฟล์ยังอยู่ เลือกกลับได้ด้วย select_take)
    if (a.from === 'review') {
      // retry ที่ผู้ใช้สั่งเอง ไม่นับรวมกับเพดาน retry อัตโนมัติ (เดิมครบ 3 แล้ว claim ล้ม MAX_ATTEMPTS ช็อตค้าง pending_draft)
      s.draft.max_attempts = Math.min(ATTEMPT_CEILING, Math.max(s.draft.max_attempts, s.draft.attempt + MAX_ATTEMPTS_DEFAULT));
      var cur = takeById_(s, s.selected_take_id);
      if (cur && cur.qc_status !== 'fail') cur.qc_status = 'rejected';
    }
  }
  if (p.draft) {
    if (p.draft.seed !== undefined && s.draft.seed_history.indexOf(p.draft.seed) >= 0) {
      fail_('VALIDATION', 'seed ' + p.draft.seed + ' ซ้ำกับ seed_history');
    }
    mergeInto_(s.draft, p.draft, ['seed', 'content_hash', 'path', 'probe', 'finished_at', 'render_s', 'load_s', 'vram_freed']);
  }
  if (p.upscale) {
    mergeInto_(s.upscale, p.upscale, ['content_hash', 'path', 'probe', 'source_draft_attempt', 'finished_at', 'upscale_s', 'vram_freed', 'recipe']);
  }
  if (p.review && p.review.retry_request) s.review.retry_requests.push(p.review.retry_request);
  if (to === 'review' && (!s.draft.vram_freed || !s.draft.path || !s.draft.content_hash)) {
    fail_('VALIDATION', 'ตัวร่างเสร็จต้องส่ง path, content_hash และ vram_freed = true');
  }
  if (to === 'review' && a.from === 'rendering_draft') addTake_(s, t);
  if (to === 'done' && a.from === 'upscaling' && (!s.upscale.vram_freed || !s.upscale.path)) {
    fail_('VALIDATION', 'อัพสเกลเสร็จต้องส่ง path และ vram_freed = true');
  }
  if (to === 'pending_upscale' && a.from === 'review') {
    var selTake = takeById_(s, s.selected_take_id);
    s.upscale.source_draft_attempt = selTake ? selTake.attempt : s.draft.attempt;
  }
  if (p.error) s.error = p.error;
  else if (to === 'review' || to === 'done' || (to === 'pending_upscale' && a.from === 'review') ||
           (to === 'pending_draft' && a.from === 'review')) s.error = null;
  if (to === 'failed' && !s.error) {
    s.error = { stage: a.from === 'upscaling' ? 'upscale' : 'draft', code: 'UNKNOWN', message: a.reason || 'failed', at: t, by: actor, count: 1 };
  }
  var rate = a.cu_rate || CU_RATE_DEFAULT;
  s.cu = round_(((s.draft.render_s || 0) + (s.draft.load_s || 0) + (s.upscale.upscale_s || 0)) / 3600 * rate, 4);
  s.history.push({ from: a.from, to: to, by: actor, at: t, key: key || ('auto:' + Date.now() + ':' + s.shot_id), reason: a.reason || null });
  if (s.history.length > MAX_SHOT_HISTORY) s.history = s.history.slice(-MAX_SHOT_HISTORY);
  s.status = to;
  s.updated_at = t;
  s.updated_by = actor;
  return { shot_id: s.shot_id, status: s.status, attempt: s.draft.attempt, lease: s.lease };
}

// ======================================================================= takes[] (ประวัติหลายเทค)
function shotTypeOf_(s) {
  if (s.shot_type) return s.shot_type;
  return s.label === 'B-ROLL' ? 'B_ROLL' : 'VOCAL_SYNC';
}

function takeById_(s, id) {
  if (!id || !s.takes) return null;
  return s.takes.filter(function (x) { return x.take_id === id; })[0] || null;
}

function addTake_(s, t) {
  if (!s.takes) s.takes = [];
  var id = s.shot_id + '_a' + s.draft.attempt;
  var want = '/' + s.shot_id + '_a' + s.draft.attempt + '_';
  if (s.draft.path.indexOf(want) < 0) {
    fail_('VALIDATION', 'ชื่อไฟล์ตัวร่างต้องมี ' + want.slice(1) + ' (attempt ปัจจุบัน) เพื่อไม่ให้เขียนทับเทคเก่า');
  }
  s.takes = s.takes.filter(function (x) { return x.take_id !== id; });
  s.takes.push({
    take_id: id, attempt: s.draft.attempt, file_path: s.draft.path, seed: s.draft.seed, qc_status: 'pending',
    created_at: t, content_hash: s.draft.content_hash, probe: s.draft.probe, worker_id: s.draft.worker_id,
    render_s: s.draft.render_s, qc_notes: []
  });
  if (s.takes.length > MAX_TAKES) s.takes = s.takes.slice(-MAX_TAKES);
  s.selected_take_id = id;
}

function selectTake_(m, sid, takeId, key) {
  var s = shotById_(m, sid);
  if (/^[0-9]{1,2}$/.test(String(takeId))) takeId = sid + '_a' + Number(takeId);
  var tk = takeById_(s, takeId);
  if (!tk) fail_('NOT_FOUND', sid + ' ไม่มีเทค ' + takeId);
  if (m.cleanup && m.cleanup.chunks_deleted_at) fail_('BAD_STATE', 'ลบ 04_Chunks ไปแล้ว (หลังส่งงาน) ไฟล์เทคเก่าไม่อยู่แล้ว');
  if (['review', 'pending_draft', 'failed'].indexOf(s.status) < 0) {
    fail_('BAD_STATE', sid + ' อยู่สถานะ ' + s.status + ' เลือกเทคได้เฉพาะ review / pending_draft / failed');
  }
  if (s.draft.seed !== null && s.draft.seed !== undefined && s.draft.seed !== tk.seed && s.draft.seed_history.indexOf(s.draft.seed) < 0) {
    s.draft.seed_history.push(s.draft.seed);
  }
  s.draft.seed_history = s.draft.seed_history.filter(function (x) { return x !== tk.seed; });
  s.draft.seed = tk.seed; s.draft.path = tk.file_path; s.draft.content_hash = tk.content_hash;
  s.draft.probe = tk.probe; s.draft.vram_freed = true; s.draft.finished_at = tk.created_at;
  if (tk.qc_status === 'rejected') tk.qc_status = 'pending';
  s.selected_take_id = tk.take_id;
  if (s.status !== 'review') {
    applyTransition_(m, 'n8n', { shot_id: sid, from: s.status, to: 'review', reason: 'เลือกเทค ' + tk.take_id }, key);
  } else {
    s.updated_at = now_(); s.updated_by = 'n8n';
  }
  return { shot_id: sid, selected_take_id: tk.take_id, path: tk.file_path };
}

/** args: { project_id, shot_id, take_id ("S04_a2" หรือ 2), expected_rev? } */
function actSelectTake_(actor, a, key) {
  need_(actor, ['n8n']);
  return mutateManifest_(a.project_id, actor, key, a.expected_rev, function (m) {
    return selectTake_(m, a.shot_id, a.take_id, key || ('take:' + Date.now()));
  });
}

/** ผลด่านตรวจของเทค (Vision QC ของ n8n / post_render_hooks ของ NUC) args: { project_id, shot_id, take_id, qc_status, notes[] } */
function actTakeQc_(actor, a, key) {
  need_(actor, ['n8n', 'nuc_worker']);
  if (TAKE_QC.indexOf(a.qc_status) < 0 || a.qc_status === 'rejected') fail_('BAD_REQUEST', 'qc_status ต้องเป็น pending / pass / fail');
  return mutateManifest_(a.project_id, actor, key, a.expected_rev, function (m) {
    var s = shotById_(m, a.shot_id);
    var tk = takeById_(s, a.take_id);
    if (!tk) fail_('NOT_FOUND', a.shot_id + ' ไม่มีเทค ' + a.take_id);
    tk.qc_status = a.qc_status;
    tk.qc_notes = (tk.qc_notes || []).concat((a.notes || []).map(function (x) { return String(x).slice(0, 300); })).slice(-20);
    return { shot_id: s.shot_id, take_id: tk.take_id, qc_status: tk.qc_status };
  });
}

// ======================================================================= actions: workers + queue
function actRegisterWorker_(actor, a, key) {
  need_(actor, ['colab_video', 'colab_image']);
  return mutateQueue_(actor, function (q) {
    var t = now_();
    q.workers = q.workers.filter(function (w) { return w.worker_id !== a.worker.worker_id; });
    var w = a.worker;
    w.kind = actor;
    w.started_at = w.started_at || t;
    w.heartbeat_at = t;
    w.status = w.status || 'idle';
    w.current_job_id = null; w.current_shot_id = null;
    w.idle_since = w.status === 'idle' ? t : null;
    q.workers.push(w);
    return { worker_id: w.worker_id, settings: q.settings, paused: q.paused };
  });
}

function actUnregisterWorker_(actor, a) {
  need_(actor, ['colab_video', 'colab_image', 'n8n']);
  return mutateQueue_(actor, function (q) {
    q.workers = q.workers.filter(function (w) { return w.worker_id !== a.worker_id; });
    return { removed: a.worker_id };
  });
}

/** args: { worker_id, status?, job_id?, project_id?, shot_id?, shot_ids? } ต่ออายุ lease ของงานและช็อต
 *  shot_ids (v1.3.1): Batch Upscale ถือหลายช็อตพร้อมกัน (สถานะ upscaling ระหว่างรอรอบโมเดลถัดไป) ต่ออายุทุกช็อตในคำขอเดียว
 *  ตอบ lost_shot_ids = ช็อตที่ไม่ได้เป็นเจ้าของ lease แล้ว (worker ข้ามเฉพาะช็อตนั้น ไม่ต้องหยุดทั้งงาน) */
function actHeartbeat_(actor, a) {
  need_(actor, ['colab_video', 'colab_image']);
  var res = mutateQueue_(actor, function (q) {
    var w = q.workers.filter(function (x) { return x.worker_id === a.worker_id; })[0];
    if (!w) fail_('NOT_REGISTERED', 'worker ยังไม่ลงทะเบียน');
    var t = now_();
    w.heartbeat_at = t;
    if (a.status && a.status !== w.status) {
      w.idle_since = a.status === 'idle' ? t : null;
      w.status = a.status;
    }
    w.current_job_id = a.job_id || null;
    w.current_shot_id = a.shot_id || null;
    var lost = false;
    if (a.job_id) {
      var j = q.jobs.filter(function (x) { return x.job_id === a.job_id; })[0];
      if (!j || !j.lease || j.lease.worker_id !== a.worker_id) lost = true;
      else { j.lease.heartbeat_at = t; j.lease.expires_at = addSec_(q.settings.lease_seconds); }
    }
    return { paused: q.paused, lease_lost: lost, settings: q.settings };
  });
  var multi = Array.isArray(a.shot_ids);
  var ids = multi ? a.shot_ids.filter(function (x) { return typeof x === 'string' && x; }).slice(0, 60) : [];
  if (a.shot_id && ids.indexOf(a.shot_id) < 0) ids.push(a.shot_id);
  if (a.project_id && ids.length && !res.data.lease_lost) {
    var r2 = mutateManifest_(a.project_id, actor, null, null, function (m) {
      var t2 = now_();
      var until = addSec_(loadQueue_().data.settings.lease_seconds);
      var gone = [];
      ids.forEach(function (id) {
        var s = m.shots.filter(function (x) { return x.shot_id === id; })[0];
        if (!s || !s.lease || s.lease.owner !== a.worker_id) { gone.push(id); return; }
        s.lease.heartbeat_at = t2;
        s.lease.until = until;
      });
      return { shot_lease_lost: a.shot_id ? gone.indexOf(a.shot_id) >= 0 : false, lost_shot_ids: gone };
    });
    res.data.shot_lease_lost = r2.data.shot_lease_lost;
    if (multi) res.data.lost_shot_ids = r2.data.lost_shot_ids;
  }
  return res;
}

/** n8n เพิ่มงาน args.job = งานตาม schema (ไม่ต้องใส่ job_id / status / lease / attempts / result / error) */
function actEnqueue_(actor, a, key) {
  need_(actor, ['n8n']);
  return mutateQueue_(actor, function (q) {
    var j = a.job;
    var ikey = j.idempotency_key || key;
    if (!ikey) fail_('BAD_REQUEST', 'enqueue ต้องมี idempotency_key');
    var dup = q.jobs.concat(q.history).filter(function (x) { return x.idempotency_key === ikey; })[0];
    if (dup) return { job_id: dup.job_id, duplicate: true };
    var day = Utilities.formatDate(new Date(), TZ, 'yyyyMMdd');
    var seq = 0;
    q.jobs.concat(q.history).forEach(function (x) {
      if (x.job_id.indexOf('J' + day + '-') === 0) seq = Math.max(seq, parseInt(x.job_id.slice(10), 10));
    });
    var job = {
      job_id: 'J' + day + '-' + ('0000' + (seq + 1)).slice(-4), idempotency_key: ikey, project_id: j.project_id,
      kind: j.kind, priority: j.priority || 5, status: 'queued',
      targets: { shot_ids: (j.targets && j.targets.shot_ids) || [], ref_ids: (j.targets && j.targets.ref_ids) || [] },
      params: j.params, manifest_rev: j.manifest_rev || 1, created_at: now_(), created_by: actor, lease: null,
      attempts: 0, max_attempts: j.max_attempts || 3, result: null, error: null
    };
    q.jobs.push(job);
    return { job_id: job.job_id, duplicate: false };
  });
}

/** Colab ขอรับงาน: args { worker_id, accepts: [...] } ได้งานตัวแรกตาม queueOrder_ ที่รับได้ (หรือ null) */
function actClaim_(actor, a) {
  need_(actor, ['colab_video', 'colab_image']);
  return mutateQueue_(actor, function (q) {
    var w = q.workers.filter(function (x) { return x.worker_id === a.worker_id; })[0];
    if (!w) fail_('NOT_REGISTERED', 'worker ยังไม่ลงทะเบียน');
    var mine = q.jobs.filter(function (x) { return x.lease && x.lease.worker_id === a.worker_id; })[0];
    if (mine) return { job: mine, resumed: true };
    if (q.paused || w.status === 'manual' || w.status === 'stopping') return { job: null, paused: q.paused };
    var accepts = a.accepts || w.accepts;
    var cands = q.jobs.filter(function (x) { return x.status === 'queued' && accepts.indexOf(x.kind) >= 0; });
    var order = queueOrder_(cands, q.settings, Date.now());
    var j = order.length ? order[0].job : null;
    if (!j) return { job: null };
    var o = order[0];
    var t = now_();
    j.status = 'running';
    j.attempts += 1;
    j.lease = { worker_id: a.worker_id, leased_at: t, heartbeat_at: t, expires_at: addSec_(q.settings.lease_seconds), confirmed: true };
    w.status = 'busy'; w.current_job_id = j.job_id; w.idle_since = null; w.heartbeat_at = t;
    // order: เหตุผลที่ได้งานนี้ (ไคลเอนต์เก่าไม่อ่าน field นี้ จึงเข้ากันได้กับ v1.3.x)
    return { job: j, resumed: false, order: { effective_priority: o.effective_priority, boost: o.boost, waited_min: o.waited_min,
      queued: order.length, upscale_first: o.upscale_first } };
  });
}

/**
 * เรียงงานที่รอ (v1.4.0) คืน [{ job, effective_priority, boost, waited_min, upscale_first }] ตัวแรก = งานที่ควรได้ก่อน
 * - aging: รอครบทุก aging_minutes นาที (นับจาก created_at) priority ดีขึ้น 1 ขั้น สูงสุด aging_max_boost ขั้น ไม่ต่ำกว่า 1
 *   กันงานโปรเจกต์ที่ priority ต่ำกว่ารอนานไม่รู้จบเมื่อมีงานใหม่เข้ามาเรื่อย ๆ
 * - priority (หลัง aging) เท่ากัน: upscale ก่อน render_drafts ก่อน gen_references (ปิดงานที่ผู้ใช้อนุมัติแล้วให้จบก่อนเริ่มตัวร่างใหม่)
 * - เท่ากันอีก: created_at เก่าก่อน แล้ว job_id (ผลคงที่ทุกครั้ง)
 */
function queueOrder_(jobs, settings, nowMs) {
  settings = settings || {};
  var step = typeof settings.aging_minutes === 'number' ? settings.aging_minutes : AGING_MINUTES_DEFAULT;
  var cap = typeof settings.aging_max_boost === 'number' ? settings.aging_max_boost : AGING_MAX_BOOST_DEFAULT;
  var rank = function (k) { return KIND_ORDER.hasOwnProperty(k) ? KIND_ORDER[k] : 9; };
  var rows = (jobs || []).map(function (j) {
    var base = Number(j.priority) || 5;
    var at = Date.parse(j.created_at);
    var waited = isNaN(at) ? 0 : Math.max(0, (nowMs - at) / 60000);
    var boost = step > 0 && cap > 0 ? Math.min(cap, Math.floor(waited / step), Math.max(0, base - 1)) : 0;
    return { job: j, effective_priority: base - boost, boost: boost, waited_min: Math.floor(waited), upscale_first: false };
  });
  rows.sort(function (x, y) {
    return x.effective_priority - y.effective_priority || rank(x.job.kind) - rank(y.job.kind) ||
      (x.job.created_at < y.job.created_at ? -1 : x.job.created_at > y.job.created_at ? 1 : 0) ||
      (x.job.job_id < y.job.job_id ? -1 : x.job.job_id > y.job.job_id ? 1 : 0);
  });
  if (rows.length) {
    var top = rows[0];
    // ได้งานนี้เพราะกติกา upscale มาก่อน: มีงานชนิดอื่น priority เท่ากันที่เข้าคิวก่อน
    top.upscale_first = top.job.kind === 'upscale' && rows.some(function (r) {
      return r !== top && r.job.kind !== 'upscale' && r.effective_priority === top.effective_priority && r.job.created_at < top.job.created_at;
    });
  }
  return rows;
}

/** args { worker_id, job_id, result?, error? } */
function actJobDone_(actor, a) {
  need_(actor, ['colab_video', 'colab_image', 'n8n']);
  return mutateQueue_(actor, function (q) {
    var j = q.jobs.filter(function (x) { return x.job_id === a.job_id; })[0];
    if (!j) {
      var h = q.history.filter(function (x) { return x.job_id === a.job_id; })[0];
      if (h) return { job_id: a.job_id, status: h.status, duplicate: true };
      fail_('NOT_FOUND', 'ไม่พบงาน ' + a.job_id);
    }
    if (actor !== 'n8n' && (!j.lease || j.lease.worker_id !== a.worker_id)) fail_('LEASE_LOST', 'งานนี้ไม่ได้จองโดย ' + a.worker_id);
    j.status = a.error ? 'failed' : (a.cancelled ? 'cancelled' : 'done');
    j.result = a.result ? a.result : (j.status === 'done' ? { finished_at: now_(), done_shot_ids: [], failed_shot_ids: [], done_ref_ids: [], seconds: 0, est_cu: 0 } : null);
    if (j.result && !j.result.finished_at) j.result.finished_at = now_();
    j.error = a.error ? { code: a.error.code || 'UNKNOWN', message: a.error.message || '', at: now_() } : null;
    j.lease = null;
    q.jobs = q.jobs.filter(function (x) { return x.job_id !== j.job_id; });
    q.history.push(j);
    if (q.history.length > q.settings.max_history) q.history = q.history.slice(-q.settings.max_history);
    q.workers.forEach(function (w) {
      if (w.current_job_id === j.job_id) { w.status = 'idle'; w.current_job_id = null; w.current_shot_id = null; w.idle_since = now_(); }
    });
    return { job_id: j.job_id, status: j.status };
  });
}

function actSetPaused_(actor, a) {
  need_(actor, ['n8n']);
  return mutateQueue_(actor, function (q) {
    q.paused = !!a.paused;
    q.pause_reason = a.paused ? (a.reason || null) : null;
    return { paused: q.paused };
  });
}

// ======================================================================= actions: LINE gates
/** n8n แจ้งว่าส่งการ์ด Gate แล้ว: ตั้ง waiting, round + 1 และ card_rev (ปุ่ม postback ต้องส่งค่านี้กลับมา) */
function actMarkCardSent_(actor, a, key) {
  need_(actor, ['n8n']);
  return mutateManifest_(a.project_id, actor, key, a.expected_rev, function (m) {
    var g = m.gates[a.gate];
    if (!g) fail_('BAD_REQUEST', 'ไม่รู้จัก gate ' + a.gate);
    g.status = 'waiting';
    g.round += 1;
    g.sent_at = now_();
    g.previews = a.previews || [];
    g.card_rev = m.rev + 1; // rev หลังการเขียนครั้งนี้
    m.line.last_push_at = now_();
    return { gate: a.gate, card_rev: g.card_rev, round: g.round };
  });
}

/**
 * คำสั่งจาก LINE (ข้อความหรือ postback) args:
 * { project_id, gate, command, args, raw, webhook_event_id, card_rev, user_id }
 * กันซ้ำด้วย webhook_event_id, ตรวจเจ้าของ, ตรวจการ์ดหมดอายุ แล้วทำผลของ retry / upscale ให้ในล็อกเดียวกัน
 */
function actGateCommand_(actor, a, key) {
  need_(actor, ['n8n']);
  var owners = (prop_('LINE_OWNER_USER_IDS') || '').split(',').map(function (x) { return x.trim(); }).filter(String);
  if (owners.length && owners.indexOf(a.user_id) < 0) fail_('FORBIDDEN', 'userId นี้สั่งงานไม่ได้');
  var ikey = key || ('line:' + a.webhook_event_id);
  var jobsToEnqueue = [];
  var res = mutateManifest_(a.project_id, actor, ikey, null, function (m) {
    var t = now_();
    var ev = a.webhook_event_id || null;
    var record = {
      at: t, by: 'user_line', raw: String(a.raw || '').slice(0, 2000), command: a.command, args: a.args || {},
      webhook_event_id: ev, card_rev: a.card_rev || null, idempotency_key: ikey, result: 'accepted'
    };
    var g = m.gates[a.gate];
    if (ev && m.line.processed_event_ids.indexOf(ev) >= 0) return { result: 'duplicate' };
    if (ev) {
      m.line.processed_event_ids.push(ev);
      if (m.line.processed_event_ids.length > MAX_EVENT_IDS) m.line.processed_event_ids = m.line.processed_event_ids.slice(-MAX_EVENT_IDS);
    }
    if (!g) fail_('BAD_REQUEST', 'ไม่รู้จัก gate ' + a.gate);
    var allowed = (GATE_COMMANDS[a.gate] || []).concat(GLOBAL_COMMANDS);
    if (allowed.indexOf(a.command) < 0) { record.result = 'rejected_invalid'; g.commands.push(record); return { result: record.result }; }
    if (a.card_rev && g.card_rev && a.card_rev !== g.card_rev) {
      record.result = 'stale_card'; g.commands.push(record); return { result: 'stale_card', card_rev: g.card_rev };
    }
    if (GLOBAL_COMMANDS.indexOf(a.command) < 0 && g.status !== 'waiting' && g.status !== 'changes_requested') {
      record.result = 'rejected_wrong_gate'; g.commands.push(record); return { result: record.result, gate_status: g.status };
    }
    var effect = {};
    switch (a.command) {
      case 'ok_sb': case 'ok_ref': case 'ok_final':
        g.status = 'approved'; g.decided_at = t; g.decided_by = 'user_line';
        break;
      case 'edit_sb': case 'regen': case 'reassemble':
        g.status = 'changes_requested'; g.decided_at = t; g.decided_by = 'user_line';
        break;
      case 'retry':
        var ids = (a.args && a.args.shot_ids) || [];
        if (!ids.length) { record.result = 'rejected_invalid'; break; }
        var okIds = [];
        var overrides = {};
        ids.forEach(function (sid) {
          var s = shotById_(m, sid);
          if (s.status !== 'review' && s.status !== 'failed') return;
          if (s.draft.attempt >= ATTEMPT_CEILING) return;   // ครบเพดานรวม 30 รอบ: ให้เลือกเทคเก่าด้วยคำสั่ง take แทน
          s.review.retry_requests.push({ at: t, by: 'user_line', from_attempt: Math.max(1, s.draft.attempt), note: (a.args && a.args.text) || null });
          var po = a.args && a.args.prompt_overrides && a.args.prompt_overrides[sid];
          if (po) { s.prompt_override = String(po).slice(0, 1200); overrides[sid] = s.prompt_override; }
          applyTransition_(m, 'n8n', { shot_id: sid, from: s.status, to: 'pending_draft', reason: 'retry จาก Gate 3' }, ikey + ':' + sid);
          okIds.push(sid);
        });
        if (!okIds.length) { record.result = 'rejected_invalid'; break; }
        g.status = 'changes_requested'; g.decided_at = t; g.decided_by = 'user_line';
        jobsToEnqueue.push({ idempotency_key: ikey + ':job', project_id: m.project_id, kind: 'render_drafts', priority: 2,
          targets: { shot_ids: okIds, ref_ids: [] }, manifest_rev: m.rev + 1,
          params: { storyboard_rev: m.files.storyboard ? m.files.storyboard.approved_rev : null, aspect: m.settings.aspect,
                    preset: m.settings.draft.preset, upscale_recipe: null, new_seed: true,
                    prompt_overrides: Object.keys(overrides).length ? overrides : null } });
        effect.retry = okIds;
        break;
      case 'upscale':
        var ups = [];
        m.shots.forEach(function (s) {
          if (s.status !== 'review') return;
          if (m.settings.upscale.recipe === 'none') {
            applyTransition_(m, 'n8n', { shot_id: s.shot_id, from: 'review', to: 'done', reason: 'upscale (recipe none)' }, ikey + ':' + s.shot_id);
          } else {
            applyTransition_(m, 'n8n', { shot_id: s.shot_id, from: 'review', to: 'pending_upscale', reason: 'upscale จาก Gate 3' }, ikey + ':' + s.shot_id);
            ups.push(s.shot_id);
          }
        });
        g.status = 'approved'; g.decided_at = t; g.decided_by = 'user_line';
        if (ups.length) {
          jobsToEnqueue.push({ idempotency_key: ikey + ':job', project_id: m.project_id, kind: 'upscale', priority: 4,
            targets: { shot_ids: ups, ref_ids: [] }, manifest_rev: m.rev + 1,
            params: { storyboard_rev: m.files.storyboard ? m.files.storyboard.approved_rev : null, aspect: m.settings.aspect,
                      preset: null, upscale_recipe: m.settings.upscale.recipe, new_seed: false } });
        }
        effect.upscale = ups;
        break;
      case 'take':
        // "เทค S04 2" = กลับไปใช้เทค S04_a2 (ไฟล์เดิม ไม่เรนเดอร์ใหม่)
        var tsid = a.args && a.args.shot_ids && a.args.shot_ids[0];
        var tid = a.args && a.args.take_id;
        if (!tsid || !tid) { record.result = 'rejected_invalid'; break; }
        try {
          effect.take = selectTake_(m, tsid, tid, ikey + ':' + tsid);
        } catch (err) {
          if (!err.brokerCode) throw err;
          record.result = 'rejected_invalid'; effect.error = err.message;
        }
        break;
      case 'pause': case 'resume': case 'cancel':
        effect.queue = a.command;
        break;
    }
    g.commands.push(record);
    if (g.commands.length > 200) g.commands = g.commands.slice(-200);
    return { result: record.result, gate_status: g.status, effect: effect };
  });
  jobsToEnqueue.forEach(function (j) { actEnqueue_('n8n', { job: j }, j.idempotency_key); });
  if (res.data && res.data.effect && res.data.effect.queue) {
    actSetPaused_('n8n', { paused: res.data.effect.queue === 'pause', reason: 'สั่งจาก LINE' });
  }
  return res;
}


// ======================================================================= actions: Drive สำหรับ n8n (n8n ไม่ต้องมี credential ของ Drive)
// path ที่ n8n อ่านได้ / เขียนได้ (สัมพัทธ์จากโฟลเดอร์โปรเจกต์)
var READ_PATHS = [/^02_Storyboard\/(storyboard|audio_map)\.json$/, /^01_Input\/[^\/]+\.(txt|md|json)$/];
var WRITE_PATHS = [
  /^02_Storyboard\/storyboard\.json$/,
  /^01_Input\/(plot\.md|lyrics\.txt)$/,
  /^01_Input\/[A-Za-z0-9][A-Za-z0-9_.\-]{0,100}\.(mp3|wav|flac|m4a)$/,
  /^01_Input\/voice\/S[0-9]{2}\.(wav|mp3)$/,
  /^01_Input\/source_images\/[A-Za-z0-9][A-Za-z0-9_.\-]{0,100}\.(png|jpg|jpeg|webp)$/,
  /^03_References\/(Character|Object|Location)\/[A-Za-z0-9_\-]+\.(png|jpg|jpeg|webp)$/
];
var INBOX_ROLE_DEST = {
  master_audio: '01_Input', voice_audio: '01_Input/voice', lyrics: '01_Input', plot: '01_Input', source_image: '01_Input/source_images',
  song_meta: '01_Input',
  ref_character: '03_References/Character', ref_object: '03_References/Object', ref_location: '03_References/Location'
};
var MAX_WRITE_BYTES = 40 * 1024 * 1024;

function pathOk_(rel, rules) {
  if (!rel || rel.indexOf('..') >= 0 || rel.charAt(0) === '/') return false;
  return rules.some(function (r) { return r.test(rel); });
}

function projectFolder_(projectId) {
  if (!/^[0-9]{8}_[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/.test(projectId || '')) fail_('BAD_REQUEST', 'project_id ไม่ถูกรูปแบบ');
  var projects = subFolder_(root_(), 'Projects', false);
  var pf = projects && subFolder_(projects, projectId, false);
  if (!pf) fail_('NOT_FOUND', 'ไม่พบโปรเจกต์ ' + projectId);
  return pf;
}

/** ใบงานใน 00_Inbox ที่ยังไม่ได้ทำ (ไฟล์ *.ticket.json) พร้อมรายชื่อไฟล์แนบ */
function actListInbox_(actor, a) {
  need_(actor, ['n8n']);
  var inbox = subFolder_(root_(), '00_Inbox', true);
  var tickets = [], others = [];
  var it = inbox.getFiles();
  while (it.hasNext()) {
    var f = it.next();
    if (f.isTrashed()) continue;
    var n = f.getName();
    if (/\.part$/.test(n)) continue;
    if (/\.ticket\.json$/.test(n)) {
      var item = { name: n, file_id: f.getId(), ticket: null, error: null };
      try { item.ticket = JSON.parse(f.getBlob().getDataAsString('UTF-8')); } catch (err) { item.error = 'JSON เสีย'; }
      if (item.ticket && item.ticket.status && item.ticket.status !== 'new') continue;
      tickets.push(item);
    } else {
      others.push({ name: n, bytes: f.getSize ? f.getSize() : null });
    }
  }
  tickets.sort(function (x, y) { return x.name < y.name ? -1 : 1; });
  return { data: { tickets: tickets.slice(0, a.limit || 20), files: others } };
}

/**
 * ปิดใบงาน: ย้ายไฟล์แนบเข้าโปรเจกต์ตาม role (ถ้ามี project_id) ตั้ง status แล้วย้ายใบงานไป 00_Inbox/processed/
 * args { ticket_name, project_id|null, status: processed|rejected, reason? } คืน path ของไฟล์ที่ย้ายแล้ว
 */
function actIngestTicket_(actor, a) {
  need_(actor, ['n8n']);
  var inbox = subFolder_(root_(), '00_Inbox', true);
  var done = folderPath_(root_(), '00_Inbox/processed', true);
  var tf = findFile_(inbox, a.ticket_name || '');
  if (!tf) {
    var old = findFile_(done, a.ticket_name || '');
    if (old) return { data: { duplicate: true, moved: [] } };
    fail_('NOT_FOUND', 'ไม่พบใบงาน ' + a.ticket_name);
  }
  var t = JSON.parse(tf.getBlob().getDataAsString('UTF-8'));
  var moved = [];
  var pf = a.project_id ? projectFolder_(a.project_id) : null;
  (t.files || []).forEach(function (spec) {
    var f = findFile_(inbox, spec.name);
    if (!f) { moved.push({ role: spec.role, name: spec.name, path: null, missing: true }); return; }
    if (!pf || a.status === 'rejected') { f.moveTo(done); return; }
    var dest = folderPath_(pf, INBOX_ROLE_DEST[spec.role] || '01_Input', true);
    var clean = spec.name.indexOf(t.ticket_id + '_') === 0 ? spec.name.slice(t.ticket_id.length + 1) : spec.name;
    f.setName(clean);
    f.moveTo(dest);
    moved.push({ role: spec.role, name: clean, path: (INBOX_ROLE_DEST[spec.role] || '01_Input') + '/' + clean, bytes: f.getSize ? f.getSize() : spec.bytes });
  });
  t.status = a.status === 'rejected' ? 'rejected' : 'processed';
  if (a.reason) t.reject_reason = String(a.reason).slice(0, 300);
  if (pf) {
    var input = folderPath_(pf, '01_Input', true);
    writeJson_(input, 'ticket.json', t);
  }
  tf.setContent(JSON.stringify(t, null, 2) + '\n');
  tf.moveTo(done);
  return { data: { duplicate: false, moved: moved, status: t.status } };
}

/** สรุปทุกโปรเจกต์ (ใช้กับ loop ของ n8n, Watchdog และคำสั่ง "สถานะ") */
function actListProjects_(actor, a) {
  need_(actor, ['n8n']);
  var projects = subFolder_(root_(), 'Projects', true);
  var out = [];
  var it = projects.getFolders();
  while (it.hasNext()) {
    var pf = it.next();
    if (pf.isTrashed()) continue;
    var r = null;
    try { r = readJson_(pf, 'manifest.json'); } catch (err) { r = null; }
    if (!r) continue;
    var m = r.data;
    var active = ['done', 'cancelled', 'failed'].indexOf(m.stage) < 0;
    if (a.active_only && !active) continue;
    var gates = {};
    for (var g in m.gates) gates[g] = { status: m.gates[g].status, round: m.gates[g].round, sent_at: m.gates[g].sent_at, card_rev: m.gates[g].card_rev };
    out.push({
      project_id: m.project_id, title: m.title, mode: m.mode, stage: m.stage, rev: m.rev, updated_at: m.updated_at,
      active: active, folder_id: pf.getId(), line_to: m.line.to, gates: gates, stats: m.stats,
      cu_budget: m.settings.cu_budget, final_status: m.final.status, error: m.error
    });
  }
  out.sort(function (x, y) { return x.updated_at < y.updated_at ? 1 : -1; });
  return { data: { projects: out } };
}

/** อ่านไฟล์ข้อความในโปรเจกต์ (storyboard / audio_map / ไฟล์ใน 01_Input) */
function actReadFile_(actor, a) {
  need_(actor, ['n8n', 'nuc_worker']);
  if (!pathOk_(a.path, READ_PATHS)) fail_('FORBIDDEN', 'อ่าน ' + a.path + ' ไม่ได้');
  var f = fileAtPath_(projectFolder_(a.project_id), a.path);
  if (!f) {
    if (a.optional) return { data: { exists: false, text: null } };
    fail_('MISSING_FILE', 'ไม่พบ ' + a.path);
  }
  var text = f.getBlob().getDataAsString('UTF-8');
  return { data: { exists: true, text: text, sha256: sha256Hex_(text), file_id: f.getId() } };
}

/**
 * เขียนไฟล์ในโปรเจกต์ args { project_id, path, text | base64, mime?, expected_rev? }
 * storyboard.json: ตรวจ rev (expected_rev = rev บน Drive ตอนนี้) และห้ามแก้หลัง Gate 1 อนุมัติแล้ว
 */
function actWriteFile_(actor, a, key) {
  need_(actor, ['n8n']);
  if (!pathOk_(a.path, WRITE_PATHS)) fail_('FORBIDDEN', 'เขียน ' + a.path + ' ไม่ได้');
  var pf = projectFolder_(a.project_id);
  var parts = a.path.split('/');
  var name = parts.pop();
  var folder = folderPath_(pf, parts.join('/'), true);
  var existing = findFile_(folder, name);
  if (a.path === '02_Storyboard/storyboard.json') {
    var doc;
    try { doc = JSON.parse(a.text); } catch (err) { fail_('VALIDATION', 'storyboard ไม่ใช่ JSON'); }
    var m = loadManifest_(a.project_id).data;
    if (m.gates.gate1_storyboard.status === 'approved') fail_('BAD_STATE', 'storyboard ผ่าน Gate 1 แล้ว แก้ไม่ได้');
    if (doc.status === 'approved') fail_('VALIDATION', 'n8n ตั้ง status approved เองไม่ได้ (ใช้ approve_storyboard)');
    if (existing) {
      var cur = JSON.parse(existing.getBlob().getDataAsString('UTF-8'));
      var curText = existing.getBlob().getDataAsString('UTF-8');
      if (cur.rev === doc.rev && curText === String(a.text)) return { data: { duplicate: true, path: a.path, rev: cur.rev, sha256: sha256Hex_(curText) } };
      if (a.expected_rev !== undefined && a.expected_rev !== null && cur.rev !== a.expected_rev) {
        fail_('CONFLICT', 'storyboard บน Drive เป็น rev ' + cur.rev, { rev: cur.rev });
      }
      if (doc.rev !== cur.rev + 1) fail_('VALIDATION', 'rev ใหม่ต้องเป็น ' + (cur.rev + 1));
    } else if (doc.rev !== 1) {
      fail_('VALIDATION', 'storyboard ใหม่ต้องเริ่มที่ rev 1');
    }
  }
  var blob;
  if (a.base64 !== undefined && a.base64 !== null) {
    blob = Utilities.newBlob(Utilities.base64Decode(a.base64), a.mime || 'application/octet-stream', name);
  } else {
    blob = Utilities.newBlob(String(a.text), a.mime || 'text/plain', name);
  }
  if (blob.getBytes().length > MAX_WRITE_BYTES) fail_('BAD_REQUEST', 'ไฟล์ใหญ่เกิน 40MB');
  var f;
  if (existing && a.text !== undefined && a.text !== null) { existing.setContent(String(a.text)); f = existing; }
  else {
    if (existing) existing.setTrashed(true); // ไฟล์ไบนารีเขียนทับด้วย setContent ไม่ได้ จึงสร้างใหม่
    f = folder.createFile(blob);
  }
  var text = a.text !== undefined && a.text !== null ? String(a.text) : null;
  return { data: { path: a.path, file_id: f.getId(), bytes: blob.getBytes().length, sha256: text !== null ? sha256Hex_(text) : null } };
}

/** id ของไฟล์บน Drive (เช่นไฟล์ตัวเต็ม เพื่อทำลิงก์ส่ง LINE) และลิงก์โฟลเดอร์โปรเจกต์ */
function actFileInfo_(actor, a) {
  need_(actor, ['n8n']);
  var pf = projectFolder_(a.project_id);
  var f = a.path ? fileAtPath_(pf, a.path) : null;
  return { data: {
    folder_id: pf.getId(), folder_url: 'https://drive.google.com/drive/folders/' + pf.getId(),
    exists: !!f, file_id: f ? f.getId() : null, bytes: f && f.getSize ? f.getSize() : null,
    view_url: f ? 'https://drive.google.com/file/d/' + f.getId() + '/view' : null
  } };
}

/** อ่านบัญชี CU กลาง (ComfyUI/colab_cu_ledger.json) ให้ Watchdog */
function actCuStatus_(actor, a) {
  need_(actor, ['n8n']);
  var f = null;
  var id = prop_('CU_LEDGER_FILE_ID');
  if (id) f = DriveApp.getFileById(id);
  else {
    var parents = root_().getParents();
    while (!f && parents.hasNext()) {
      var comfy = subFolder_(parents.next(), 'ComfyUI', false);
      if (comfy) f = findFile_(comfy, 'colab_cu_ledger.json');
    }
  }
  if (!f) return { data: { found: false } };
  var d = JSON.parse(f.getBlob().getDataAsString('UTF-8'));
  var nowS = Date.now() / 1000;
  var active = [];
  var sessions = d.sessions || {};
  for (var k in sessions) {
    var s = sessions[k];
    if (s.last_tick && nowS - s.last_tick < (a.active_window_s || 300)) {
      active.push({ boot_id: k, project: s.project || null, gpu_key: s.gpu_key || null, last_tick: s.last_tick, cu: s.cu || null });
    }
  }
  var rate = (d.rates && d.rates.L4) || CU_RATE_DEFAULT;
  return { data: { found: true, balance: d.balance, updated_at: d.updated_at, active_sessions: active,
                   rates: d.rates || null, hours_left_l4: rate ? Math.round(d.balance / rate * 10) / 10 : null } };
}

/**
 * n8n วางใบงานใหม่ใน 00_Inbox (งานจาก LINE / ฟอร์ม) พร้อมไฟล์แนบ base64 ทุกช่องทางจึงเข้าทางเดียวกัน
 * args { ticket, files: [{ name, base64, mime }] } เขียนไฟล์แนบก่อน แล้วค่อยเขียนใบงาน (ผู้อ่านไม่เห็นใบงานที่ไฟล์ยังไม่ครบ)
 */
function actPutTicket_(actor, a) {
  need_(actor, ['n8n', 'colab_music']);
  var t = a.ticket;
  if (!t || t.schema !== 'rmb-autoflow/inbox_ticket@1') fail_('BAD_REQUEST', 'ต้องส่งใบงาน schema rmb-autoflow/inbox_ticket@1');
  // RMB Music (ปุ่ม [🎬 ส่งเพลงเข้า AutoFlow]): วางไฟล์เพลงใน 00_Inbox ทาง drive.mount เอง ส่งมาแค่ใบงานใหม่
  if (actor === 'colab_music') {
    if (t.channel !== 'rmb_music_button' || t.created_by !== 'colab_music' || t.action !== 'new_project' || t.project_id) {
      fail_('FORBIDDEN', 'colab_music ส่งได้เฉพาะใบงาน new_project ช่องทาง rmb_music_button');
    }
    if ((a.files || []).length) fail_('BAD_REQUEST', 'colab_music ส่งไฟล์ผ่าน Drive (00_Inbox) ไม่แนบ base64');
  }
  if (!/^[0-9]{8}-[0-9]{6}_(line_t2v|line_i2v|line_mv|line_voice|claude_desktop|rmb_music_button|drive_inbox|n8n_form)_[a-z0-9]{4}$/.test(t.ticket_id || '')) fail_('BAD_REQUEST', 'ticket_id ไม่ถูกรูปแบบ');
  var inbox = subFolder_(root_(), '00_Inbox', true);
  var name = t.ticket_id + '.ticket.json';
  if (findFile_(inbox, name) || findFile_(folderPath_(root_(), '00_Inbox/processed', true), name)) return { data: { duplicate: true, ticket_id: t.ticket_id } };
  var total = 0;
  (a.files || []).forEach(function (f) {
    if (f.name.indexOf(t.ticket_id + '_') !== 0 || /[\/\\:*?"<>|]/.test(f.name)) fail_('BAD_REQUEST', 'ชื่อไฟล์แนบต้องขึ้นต้นด้วย ticket_id_');
    var blob = Utilities.newBlob(Utilities.base64Decode(f.base64), f.mime || 'application/octet-stream', f.name);
    total += blob.getBytes().length;
    if (total > MAX_WRITE_BYTES) fail_('BAD_REQUEST', 'ไฟล์แนบรวมเกิน 40MB');
    var old = findFile_(inbox, f.name);
    if (old) old.setTrashed(true);
    inbox.createFile(blob);
  });
  inbox.createFile(name, JSON.stringify(t, null, 2) + '\n', 'application/json');
  return { data: { duplicate: false, ticket_id: t.ticket_id } };
}

/**
 * ล็อกงานแพง ๆ ข้ามหลาย execution ของ n8n (เช่น Gemini วิเคราะห์เพลงของโปรเจกต์เดียวกัน) args { name, ttl_s, owner }
 * ได้ล็อก = { acquired: true } ถ้ามีคนถืออยู่และยังไม่หมดอายุ = { acquired: false, owner, until }
 */
function actTryLock_(actor, a) {
  need_(actor, ['n8n', 'nuc_worker']);
  if (!/^[A-Za-z0-9:._-]{3,120}$/.test(a.name || '')) fail_('BAD_REQUEST', 'ชื่อล็อกไม่ถูกต้อง');
  var props = PropertiesService.getScriptProperties();
  var k = 'LOCK_' + a.name;
  var cur = props.getProperty(k);
  var nowMs = Date.now();
  if (cur) {
    var c = JSON.parse(cur);
    if (c.until > nowMs && c.owner !== a.owner) return { data: { acquired: false, owner: c.owner, until: new Date(c.until).toISOString() } };
  }
  var ttl = Math.min(Math.max(a.ttl_s || 600, 10), 6 * 3600);
  props.setProperty(k, JSON.stringify({ owner: a.owner || actor, until: nowMs + ttl * 1000 }));
  return { data: { acquired: true, until: new Date(nowMs + ttl * 1000).toISOString() } };
}

function actUnlock_(actor, a) {
  need_(actor, ['n8n', 'nuc_worker']);
  var props = PropertiesService.getScriptProperties();
  var k = 'LOCK_' + a.name;
  var cur = props.getProperty(k);
  if (cur && (!a.owner || JSON.parse(cur).owner === a.owner)) props.deleteProperty(k);
  return { data: { released: !!cur } };
}

// ======================================================================= reconciler + outbox
/** n8n เรียกทุก 5 นาที: คืนงาน/ช็อตที่ lease หมดอายุ ลบ worker ที่เงียบ แล้วรายงานสิ่งที่เปลี่ยน */
function actReconcile_(actor, a) {
  need_(actor, ['n8n']);
  var nowIso = now_();
  var changes = { jobs_requeued: [], jobs_failed: [], workers_removed: [], shots_requeued: [], shots_failed: [] };
  var touched = {};
  mutateQueue_(actor, function (q) {
    q.jobs.forEach(function (j) {
      if (j.lease && isoLess_(j.lease.expires_at, nowIso)) {
        touched[j.project_id] = true;
        if (j.attempts >= j.max_attempts) {
          j.status = 'failed'; j.error = { code: 'LEASE_LOST', message: 'lease หมดอายุครบ ' + j.max_attempts + ' ครั้ง', at: nowIso };
          changes.jobs_failed.push(j.job_id);
        } else {
          j.status = 'queued'; changes.jobs_requeued.push(j.job_id);
        }
        j.lease = null;
      }
    });
    q.workers.forEach(function (w) {
      var j = q.jobs.filter(function (x) { return x.job_id === w.current_job_id; })[0];
      if (w.current_job_id && (!j || !j.lease || j.lease.worker_id !== w.worker_id)) {
        w.status = 'idle'; w.current_job_id = null; w.current_shot_id = null; w.idle_since = nowIso;
      }
    });
    var done = q.jobs.filter(function (j) { return j.status === 'failed'; });
    q.jobs = q.jobs.filter(function (j) { return j.status !== 'failed'; });
    q.history = q.history.concat(done).slice(-q.settings.max_history);
    var limit = new Date(Date.now() - WORKER_GONE_MINUTES * 60000);
    q.workers = q.workers.filter(function (w) {
      var gone = new Date(w.heartbeat_at) < limit;
      if (gone) changes.workers_removed.push(w.worker_id);
      return !gone;
    });
    return changes;
  });
  var projects = (a.project_ids || []).concat(Object.keys(touched));
  projects.filter(function (p, i) { return projects.indexOf(p) === i; }).forEach(function (pid) {
    try {
      mutateManifest_(pid, actor, null, null, function (m) {
        m.shots.forEach(function (s) {
          if (s.lease && isoLess_(s.lease.until, nowIso)) {
            var back = s.status === 'rendering_draft' ? 'pending_draft' : 'pending_upscale';
            var r = applyTransition_(m, 'n8n', { shot_id: s.shot_id, from: s.status, to: back, reason: 'lease หมดอายุ (reconciler)',
              patch: { error: { stage: back === 'pending_draft' ? 'draft' : 'upscale', code: 'TIMEOUT', message: 'lease หมดอายุ', at: nowIso, by: 'n8n', count: 1 } } },
              'reconcile:' + Date.now() + ':' + s.shot_id);
            (r.status === 'failed' ? changes.shots_failed : changes.shots_requeued).push(pid + ':' + s.shot_id);
          }
        });
        return {};
      });
    } catch (err) {
      if (!(err && err.brokerCode === 'NOT_FOUND')) throw err;
    }
  });
  return { data: changes };
}

/**
 * นำเข้าไฟล์เหตุการณ์สำรองใน _System/events/ (worker เขียนไว้ตอนเรียก Broker ไม่ได้)
 * แต่ละไฟล์คือ { actor, action, key, args } ทำตามลำดับชื่อไฟล์ แล้วย้ายไป _System/events/done/
 */
function actIngestEvents_(actor) {
  need_(actor, ['n8n']);
  var ev = folderPath_(root_(), '_System/events', true);
  var done = folderPath_(root_(), '_System/events/done', true);
  var files = [];
  var it = ev.getFiles();
  while (it.hasNext()) {
    var f = it.next();
    var n = f.getName();
    if (/\.json$/.test(n) && !/\.part$/.test(n)) files.push(f);
  }
  files.sort(function (x, y) { return x.getName() < y.getName() ? -1 : 1; });
  var results = [];
  files.forEach(function (f) {
    var item;
    try { item = JSON.parse(f.getBlob().getDataAsString('UTF-8')); } catch (err) { results.push({ file: f.getName(), ok: false, error: 'JSON เสีย' }); return; }
    var fn = ACTIONS[item.action];
    var allowedActors = ['nuc_worker', 'colab_video', 'colab_image'];
    var out;
    if (!fn || allowedActors.indexOf(item.actor) < 0 || ['ingest_events', 'reconcile', 'gate_command'].indexOf(item.action) >= 0) {
      out = { ok: false, code: 'BAD_REQUEST', error: 'เหตุการณ์ไม่ถูกต้อง' };
    } else {
      try { out = fn(item.actor, item.args || {}, item.key || null); out.ok = true; }
      catch (err) { out = { ok: false, code: err.brokerCode || 'INTERNAL', error: err.message }; }
    }
    results.push({ file: f.getName(), ok: out.ok, code: out.code || null });
    f.moveTo(done);
  });
  return { data: { ingested: results.length, results: results } };
}

// ======================================================================= manifest / queue IO
function mutateManifest_(projectId, actor, key, expectedRev, fn) {
  var lm = loadManifest_(projectId);
  var m = lm.data;
  if (key && m.applied_keys.indexOf(key) >= 0) return { data: { duplicate: true }, rev: m.rev };
  if (expectedRev && expectedRev !== m.rev) fail_('CONFLICT', 'manifest rev ตอนนี้คือ ' + m.rev + ' ไม่ใช่ ' + expectedRev, { rev: m.rev });
  var out = fn(m, lm.folder);
  m.rev += 1;
  m.updated_at = now_();
  m.updated_by = actor;
  if (key) {
    m.applied_keys.push(key);
    if (m.applied_keys.length > MAX_APPLIED_KEYS) m.applied_keys = m.applied_keys.slice(-MAX_APPLIED_KEYS);
  }
  recomputeStats_(m);
  writeJson_(lm.folder, 'manifest.json', m);
  return { data: out, rev: m.rev };
}

function mutateQueue_(actor, fn) {
  var lq = loadQueue_();
  var q = lq.data;
  var out = fn(q);
  q.rev += 1;
  q.updated_at = now_();
  q.updated_by = actor;
  writeJson_(lq.folder, 'active_queue.json', q);
  return { data: out, rev: q.rev };
}

function loadManifest_(projectId) {
  if (!/^[0-9]{8}_[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/.test(projectId || '')) fail_('BAD_REQUEST', 'project_id ไม่ถูกรูปแบบ');
  var projects = subFolder_(root_(), 'Projects', false);
  var pf = projects && subFolder_(projects, projectId, false);
  var r = pf && readJson_(pf, 'manifest.json');
  if (!r) fail_('NOT_FOUND', 'ไม่พบ manifest ของ ' + projectId);
  return { data: r.data, folder: pf };
}

function loadQueue_() {
  var sys = subFolder_(root_(), '_System', true);
  var r = readJson_(sys, 'active_queue.json');
  if (!r) {
    var q = {
      schema: 'rmb-autoflow/active_queue@1', rev: 0, updated_at: now_(), updated_by: 'n8n', paused: false, pause_reason: null,
      settings: { lease_seconds: 600, heartbeat_seconds: 60, confirm_delay_seconds: 8, poll_seconds: 30, max_history: 50, idle_unassign_minutes: 10 },
      workers: [], jobs: [], history: []
    };
    return { data: q, folder: sys };
  }
  return { data: r.data, folder: sys };
}

function recomputeStats_(m) {
  var by = {};
  SHOT_STATUSES.forEach(function (k) { by[k] = 0; });
  var att = 0, rs = 0, us = 0, cu = 0;
  m.shots.forEach(function (s) {
    by[s.status] += 1;
    att += s.draft.attempt;
    rs += s.draft.render_s || 0;
    us += s.upscale.upscale_s || 0;
    cu += s.cu || 0;
  });
  m.stats = { shot_count: m.shots.length, by_status: by, draft_attempts_total: att,
              render_seconds_total: round_(rs, 1), upscale_seconds_total: round_(us, 1), est_cu_used: round_(cu, 3) };
}

// ======================================================================= Drive helpers
function root_() {
  var id = prop_('ROOT_FOLDER_ID');
  if (!id) fail_('CONFIG', 'ยังไม่ได้ตั้ง Script property ROOT_FOLDER_ID');
  return DriveApp.getFolderById(id);
}

function subFolder_(parent, name, create) {
  var it = parent.getFoldersByName(name);
  while (it.hasNext()) {
    var f = it.next();
    if (!f.isTrashed()) return f;
  }
  return create ? parent.createFolder(name) : null;
}

function folderPath_(parent, path, create) {
  var f = parent;
  path.split('/').forEach(function (p) {
    if (!f) return;
    f = subFolder_(f, p, create);
  });
  if (!f) fail_('MISSING_FILE', 'ไม่พบโฟลเดอร์ ' + path);
  return f;
}

function fileAtPath_(pf, rel) {
  var parts = rel.split('/');
  var name = parts.pop();
  var f = pf;
  for (var i = 0; i < parts.length; i++) {
    f = subFolder_(f, parts[i], false);
    if (!f) return null;
  }
  return findFile_(f, name);
}

/** หาไฟล์ตามชื่อ ถ้าชื่อซ้ำ (Drive ยอมให้ซ้ำ) เลือกไฟล์ที่ rev สูงสุดแล้วย้ายไฟล์อื่นลงถังขยะ */
function findFile_(folder, name) {
  var it = folder.getFilesByName(name);
  var files = [];
  while (it.hasNext()) {
    var x = it.next();
    if (!x.isTrashed()) files.push(x);
  }
  if (!files.length) return null;
  if (files.length === 1) return files[0];
  var best = null, bestRev = -1;
  files.forEach(function (f) {
    var rev = -1;
    try { rev = JSON.parse(f.getBlob().getDataAsString('UTF-8')).rev || 0; } catch (err) { rev = -1; }
    if (rev > bestRev) { best = f; bestRev = rev; }
  });
  files.forEach(function (f) { if (f !== best) f.setTrashed(true); });
  return best;
}

function readJson_(folder, name) {
  var f = findFile_(folder, name);
  if (!f) return null;
  var text = f.getBlob().getDataAsString('UTF-8');
  return { file: f, data: JSON.parse(text), text: text };
}

/** เขียน JSON ทับไฟล์เดิม (file id เดิม) หรือสร้างใหม่ คืนข้อความที่เขียน */
function writeJson_(folder, name, obj) {
  var text = JSON.stringify(obj, null, 2) + '\n';
  var f = findFile_(folder, name);
  if (f) f.setContent(text);
  else folder.createFile(name, text, 'application/json');
  return text;
}

// ======================================================================= misc helpers
function actorFromToken_(token) {
  if (!token) return null;
  var map = { TOKEN_N8N: 'n8n', TOKEN_NUC: 'nuc_worker', TOKEN_COLAB_VIDEO: 'colab_video', TOKEN_COLAB_IMAGE: 'colab_image', TOKEN_COLAB_MUSIC: 'colab_music' };
  for (var k in map) {
    var v = prop_(k);
    if (v && v.length >= 24 && safeEqual_(v, token)) return map[k];
  }
  return null;
}

function safeEqual_(a, b) {
  if (a.length !== b.length) return false;
  var d = 0;
  for (var i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

var SIG_MAX_SKEW_S = 300;
function hmacHex_(secret, msg) {
  return Utilities.computeHmacSha256Signature(msg, secret).map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
}

function prop_(k) { return PropertiesService.getScriptProperties().getProperty(k); }

function need_(actor, allowed) {
  if (allowed.indexOf(actor) < 0) fail_('FORBIDDEN', actor + ' ใช้ action นี้ไม่ได้');
}

function fail_(code, msg, data) {
  var e = new Error(msg);
  e.brokerCode = code;
  e.data = data || null;
  throw e;
}

function shotById_(m, sid) {
  var s = m.shots.filter(function (x) { return x.shot_id === sid; })[0];
  if (!s) fail_('NOT_FOUND', 'ไม่พบช็อต ' + sid);
  return s;
}

function mergeInto_(target, src, keys) {
  keys.forEach(function (k) { if (src[k] !== undefined) target[k] = src[k]; });
}

function setPath_(obj, path, value, mode) {
  var parts = path.split('.');
  var last = parts.pop();
  var o = obj;
  parts.forEach(function (p) {
    if (o[p] === undefined || o[p] === null) o[p] = {};
    o = o[p];
  });
  if (mode === 'append') {
    if (!Array.isArray(o[last])) fail_('BAD_REQUEST', path + ' ไม่ใช่ array');
    o[last].push(value);
  } else if (mode === 'merge') {
    if (Array.isArray(value) && Array.isArray(o[last]) && value.length && value[0] && value[0].ref_id) {
      value.forEach(function (v) {
        var i = o[last].map(function (x) { return x.ref_id; }).indexOf(v.ref_id);
        if (i >= 0) o[last][i] = v; else o[last].push(v);
      });
    } else if (value && typeof value === 'object' && !Array.isArray(value)) {
      o[last] = o[last] || {};
      for (var k in value) o[last][k] = value[k];
    } else {
      o[last] = value;
    }
  } else {
    o[last] = value;
  }
}

function now_() { return Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd'T'HH:mm:ssXXX"); }

function addSec_(sec) { return Utilities.formatDate(new Date(Date.now() + sec * 1000), TZ, "yyyy-MM-dd'T'HH:mm:ssXXX"); }

function isoLess_(a, b) { return new Date(a).getTime() < new Date(b).getTime(); }

function round_(x, d) { var p = Math.pow(10, d); return Math.round(x * p) / p; }

function sha256Hex_(text) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8);
  return bytes.map(function (b) { var v = (b < 0 ? b + 256 : b).toString(16); return v.length === 1 ? '0' + v : v; }).join('');
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/** รันครั้งเดียวจาก editor เพื่อสร้าง token สุ่ม 4 ตัวลง Script properties (แล้วคัดลอกไปใส่ .env / n8n / Colab Secrets) */
function setupTokens() {
  var props = PropertiesService.getScriptProperties();
  ['TOKEN_N8N', 'TOKEN_NUC', 'TOKEN_COLAB_VIDEO', 'TOKEN_COLAB_IMAGE', 'TOKEN_COLAB_MUSIC'].forEach(function (k) {
    if (!props.getProperty(k)) props.setProperty(k, Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, ''));
  });
  Logger.log('สร้าง token แล้ว ดูได้ที่ Project Settings → Script properties');
}
