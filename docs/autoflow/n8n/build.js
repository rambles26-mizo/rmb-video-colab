#!/usr/bin/env node
// สร้าง workflow JSON 3 ไฟล์สำหรับ n8n (import ได้ทันที) จากไลบรารีใน src/
//   node build.js            -> workflows/*.json + dist/rmb_lib.js
// ไลบรารีทั้งหมดถูกฝังในทุก Code node (ไม่ต้องติดตั้ง package เพิ่มบน Synology)
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const HERE = __dirname;
const SRC = path.join(HERE, 'src');
const VERSION = '1.0.0';
const files = fs.readdirSync(SRC).filter(f => /^\d\d_.*\.js$/.test(f)).sort();
const libBody = files.map(f => fs.readFileSync(path.join(SRC, f), 'utf8')).join('\n');
const EXPORTS = ['cfg', 'parseText', 'parsePostback', 'parseShotIds', 'projectNameFrom', 'resolveProject', 'sanitizeAnalysis', 'assembleStoryboard', 'shotSkeleton',
  'compactStoryboard', 'newManifest', 'ticketInputs', 'gate1Card', 'gate2Card', 'gate3Messages', 'gate4Card', 'statusCard', 'ticketFilesPending', 'pbData', 'verifyLine', 'verifyNuc',
  'uuidFromKey', 'renderFramesFor', 'wavFromPcm16', 'handleLineWebhook', 'processInbox', 'advance', 'advanceAll', 'handleNucCallback', 'watchdog', 'handleError',
  'broker', 'getManifest', 'RmbError', 'nowIso', 'HELP_TH', 'STAGES', 'geminiStoryboard'];
const factory = `function createRmb(ctx) {\n'use strict';\n${libBody}\nreturn { VERSION: '${VERSION}', ${EXPORTS.join(', ')} };\n}`;

// ตรวจ syntax ตั้งแต่ตอน build
new Function(factory + '\nreturn createRmb;');

fs.mkdirSync(path.join(HERE, 'dist'), { recursive: true });
fs.writeFileSync(path.join(HERE, 'dist', 'rmb_lib.js'), `// สร้างโดย build.js (อย่าแก้ไฟล์นี้ตรง ๆ) ใช้กับชุดทดสอบใน Node\n${factory}\nmodule.exports = createRmb;\n`);

const IDS = { wf1: 'RmbAfInbound0001', wf2: 'RmbAfQualGate002', wf3: 'RmbAfWatchdog003' };
const uuid = (s) => { const h = crypto.createHash('sha256').update('rmb-autoflow:' + s).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`; };

function codeNode(name, entry, pos) {
  const js = [
    `// RMB AutoFlow ${VERSION} · สร้างโดย docs/autoflow/n8n/build.js (แก้ที่ src/ แล้ว build ใหม่ ไม่ต้องแก้ในนี้)`,
    `const rmb = (${factory})({ helpers: this.helpers, env: (k) => $env[k], crypto: require('crypto'), staticData: $getWorkflowStaticData('global'), log: (...a) => console.log('[rmb]', ...a) });`,
    entry
  ].join('\n');
  return { parameters: { mode: 'runOnceForAllItems', language: 'javaScript', jsCode: js }, id: uuid(name + ':node'), name,
    type: 'n8n-nodes-base.code', typeVersion: 2, position: pos };
}
function webhookNode(name, pathName, pos) {
  return { parameters: { httpMethod: 'POST', path: pathName, responseMode: 'onReceived', options: { rawBody: true } },
    id: uuid(name + ':node'), name, type: 'n8n-nodes-base.webhook', typeVersion: 2.1, position: pos, webhookId: uuid(name + ':webhook') };
}
function scheduleNode(name, minutes, pos) {
  return { parameters: { rule: { interval: [{ field: 'minutes', minutesInterval: minutes }] } }, id: uuid(name + ':node'), name,
    type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2, position: pos };
}
const link = (a, b) => ({ [a]: { main: [[{ node: b, type: 'main', index: 0 }]] } });
function workflow(id, name, nodes, connections, errorWorkflow) {
  const settings = { executionOrder: 'v1', timezone: 'Asia/Bangkok', saveDataSuccessExecution: 'none', saveDataErrorExecution: 'all',
    saveManualExecutions: true, callerPolicy: 'workflowsFromSameOwner' };
  if (errorWorkflow) settings.errorWorkflow = errorWorkflow;
  return { id, name, nodes, connections: Object.assign({}, ...connections), settings, active: false, pinData: {}, meta: { templateCredsSetupCompleted: true, rmbAutoflowVersion: VERSION }, tags: [] };
}

const RAW = `const item = $input.first();
let raw;
try { raw = await this.helpers.getBinaryDataBuffer(0, 'data'); } catch (e) { raw = Buffer.from(JSON.stringify(item.json.body || {})); }
const headers = item.json.headers || {};`;

const wf1 = workflow(IDS.wf1, 'RMB AutoFlow 1 · Inbound & Kickoff', [
  webhookNode('LINE Webhook', 'rmb-line', [0, 0]),
  codeNode('Handle LINE events', `${RAW}\nreturn [{ json: await rmb.handleLineWebhook(raw, headers) }];`, [260, 0]),
  scheduleNode('Every 1 minute', 1, [0, 220]),
  codeNode('Process 00_Inbox', 'return [{ json: { results: await rmb.processInbox() } }];', [260, 220])
], [link('LINE Webhook', 'Handle LINE events'), link('Every 1 minute', 'Process 00_Inbox')], IDS.wf3);

const wf2 = workflow(IDS.wf2, 'RMB AutoFlow 2 · Quality Gate & LINE Control', [
  scheduleNode('Every 2 minutes', 2, [0, 0]),
  codeNode('Advance projects', 'return [{ json: { results: await rmb.advanceAll() } }];', [260, 0]),
  webhookNode('NUC Callback', 'rmb-nuc', [0, 220]),
  codeNode('Handle NUC callback', `${RAW}\nreturn [{ json: await rmb.handleNucCallback(raw, headers) }];`, [260, 220])
], [link('Every 2 minutes', 'Advance projects'), link('NUC Callback', 'Handle NUC callback')], IDS.wf3);

const wf3 = workflow(IDS.wf3, 'RMB AutoFlow 3 · 24/7 CU Watchdog', [
  scheduleNode('Every 5 minutes', 5, [0, 0]),
  { parameters: { inputSource: 'passthrough' }, id: uuid('Run watchdog now:node'), name: 'Run watchdog now', type: 'n8n-nodes-base.executeWorkflowTrigger', typeVersion: 1.1, position: [0, -200] },
  codeNode('Watchdog', 'return [{ json: await rmb.watchdog() }];', [260, 0]),
  { parameters: {}, id: uuid('Error Trigger:node'), name: 'Error Trigger', type: 'n8n-nodes-base.errorTrigger', typeVersion: 1, position: [0, 220] },
  codeNode('Notify error in LINE', 'return [{ json: await rmb.handleError($input.first().json) }];', [260, 220])
], [link('Every 5 minutes', 'Watchdog'), link('Run watchdog now', 'Watchdog'), link('Error Trigger', 'Notify error in LINE')], null);

const out = path.join(HERE, 'workflows');
fs.mkdirSync(out, { recursive: true });
[['01_inbound_kickoff.json', wf1], ['02_quality_gate_line_control.json', wf2], ['03_cu_watchdog.json', wf3]].forEach(([f, w]) => {
  fs.writeFileSync(path.join(out, f), JSON.stringify(w, null, 2) + '\n');
});
console.log(`built ${files.length} src files -> 3 workflows (${Math.round(factory.length / 1024)} KB lib)`);
