#!/usr/bin/env node
// สร้าง RMB_Pipeline_Notify.json (import เข้า n8n ได้ทันที) จาก src/build_line_message.js
//   node docs/autoflow/n8n_pipeline/build.js
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const HERE = __dirname;
const code = fs.readFileSync(path.join(HERE, 'src', 'build_line_message.js'), 'utf8');
new Function('$input', '$env', '$getWorkflowStaticData', `return (async () => {\n${code}\n})();`);   // ตรวจ syntax

const uuid = (s) => { const h = crypto.createHash('sha256').update('rmb-pipeline:' + s).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`; };

const wf = {
  name: 'RMB_Pipeline_Notify',
  nodes: [
    {
      parameters: { httpMethod: 'POST', path: 'rmb-pipeline', authentication: 'headerAuth', responseMode: 'onReceived',
        options: { rawBody: true } },
      id: uuid('webhook'), name: 'Webhook_RMB_Pipeline', type: 'n8n-nodes-base.webhook', typeVersion: 2, position: [0, 0],
      webhookId: uuid('webhook-id'),
      // Header Auth: Name = X-RMB-Token · Value = ค่าเดียวกับ Colab Secret RMB_PIPELINE_WEBHOOK_TOKEN (ไม่ตรง = 403)
      credentials: { httpHeaderAuth: { id: 'REPLACE_RMB_Pipeline_Token', name: 'RMB_Pipeline_Token' } },
      notes: 'Header Auth: X-RMB-Token (ค่าเดียวกับ Colab Secret RMB_PIPELINE_WEBHOOK_TOKEN)'
    },
    {
      parameters: { mode: 'runOnceForAllItems', language: 'javaScript',
        jsCode: '// สร้างโดย docs/autoflow/n8n_pipeline/build.js จาก src/build_line_message.js\n' + code },
      id: uuid('code'), name: 'Build_LINE_Message', type: 'n8n-nodes-base.code', typeVersion: 2, position: [260, 0],
      notes: 'ตั้ง LINE_USER_ID ที่ต้นโค้ด (หรือ env RMB_LINE_DEFAULT_TO) · คืนค่าว่าง = ไม่ต้องแจ้ง (กันซ้ำ / นโยบาย milestones)'
    },
    {
      parameters: { method: 'POST', url: 'https://api.line.me/v2/bot/message/push',
        authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth',
        sendHeaders: true, headerParameters: { parameters: [{ name: 'X-Line-Retry-Key', value: '={{ $json.retryKey }}' }] },
        sendBody: true, specifyBody: 'json', jsonBody: '={{ JSON.stringify($json.payload) }}',
        options: { timeout: 10000 } },
      id: uuid('push'), name: 'Push_LINE_Pipeline', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: [520, 0],
      retryOnFail: true, maxTries: 3, waitBetweenTries: 2000,
      // Header Auth: Name = Authorization · Value = Bearer <LINE_CHANNEL_ACCESS_TOKEN> (ใช้ credential เดิมของ MIZO Flow ได้)
      credentials: { httpHeaderAuth: { id: 'REPLACE_LINE_MIZO_Flow_Auth', name: 'LINE_MIZO_Flow_Auth' } },
      notes: 'Header Auth: Authorization = Bearer <LINE_CHANNEL_ACCESS_TOKEN> · X-Line-Retry-Key กัน push ซ้ำ'
    }
  ],
  connections: {
    Webhook_RMB_Pipeline: { main: [[{ node: 'Build_LINE_Message', type: 'main', index: 0 }]] },
    Build_LINE_Message: { main: [[{ node: 'Push_LINE_Pipeline', type: 'main', index: 0 }]] }
  },
  active: false,
  settings: { executionOrder: 'v1' },
  pinData: {},
  tags: []
};
fs.writeFileSync(path.join(HERE, 'RMB_Pipeline_Notify.json'), JSON.stringify(wf, null, 2) + '\n');
console.log('wrote RMB_Pipeline_Notify.json');
