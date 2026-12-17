/*
 * จำลองบริการของ Google Apps Script (DriveApp, LockService, PropertiesService, Utilities) บนโฟลเดอร์จริงในดิสก์
 * แล้วโหลด State Broker (state_broker.gs) ให้เรียกได้ทั้งตรง ๆ และผ่าน HTTP (ใช้กับชุดทดสอบ E2E ของ n8n)
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

function iter(arr) { let i = 0; return { hasNext: () => i < arr.length, next: () => arr[i++] }; }
class MFile {
  constructor(p) { this.p = p; }
  getId() { return 'f:' + this.p; }
  getName() { return path.basename(this.p); }
  getSize() { return fs.statSync(this.p).size; }
  setName(n) { const q = path.join(path.dirname(this.p), n); fs.renameSync(this.p, q); this.p = q; return this; }
  isTrashed() { return false; }
  getBlob() { const p = this.p; return { getDataAsString: () => fs.readFileSync(p, 'utf8'), getBytes: () => Array.from(fs.readFileSync(p)) }; }
  setContent(t) { const tmp = this.p + '.tmpw'; fs.writeFileSync(tmp, t); fs.renameSync(tmp, this.p); return this; }
  setTrashed() { fs.renameSync(this.p, this.p + '.trashed'); }
  moveTo(folder) { const n = path.join(folder.p, this.getName()); fs.renameSync(this.p, n); this.p = n; }
}
class MFolder {
  constructor(p) { this.p = p; }
  getId() { return 'd:' + this.p; }
  isTrashed() { return false; }
  getFoldersByName(n) { const q = path.join(this.p, n); return iter(fs.existsSync(q) && fs.statSync(q).isDirectory() ? [new MFolder(q)] : []); }
  createFolder(n) { fs.mkdirSync(path.join(this.p, n), { recursive: true }); return new MFolder(path.join(this.p, n)); }
  getFilesByName(n) { const q = path.join(this.p, n); return iter(fs.existsSync(q) && fs.statSync(q).isFile() ? [new MFile(q)] : []); }
  getFiles() { return iter(fs.readdirSync(this.p).map(n => path.join(this.p, n)).filter(q => fs.statSync(q).isFile() && !q.endsWith('.trashed') && !q.endsWith('.tmpw')).map(q => new MFile(q))); }
  getFolders() { return iter(fs.readdirSync(this.p).map(n => path.join(this.p, n)).filter(q => fs.statSync(q).isDirectory()).map(q => new MFolder(q))); }
  getParents() { return iter([new MFolder(path.dirname(this.p))]); }
  createFile(n, content) {
    const write = (name, data) => { const q = path.join(this.p, name); fs.writeFileSync(q + '.tmpw', data); fs.renameSync(q + '.tmpw', q); return new MFile(q); };
    if (n && n.isBlob) return write(n.name, n.bytes);
    return write(n, content);
  }
}
function fmt(d, tz, f) {
  const t = new Date(d.getTime() + 7 * 3600 * 1000);
  const p = (x, n = 2) => String(x).padStart(n, '0');
  const Y = t.getUTCFullYear(), M = p(t.getUTCMonth() + 1), D = p(t.getUTCDate());
  if (f === 'yyyyMMdd') return `${Y}${M}${D}`;
  return `${Y}-${M}-${D}T${p(t.getUTCHours())}:${p(t.getUTCMinutes())}:${p(t.getUTCSeconds())}+07:00`;
}

/** โหลด state_broker.gs กับ root (โฟลเดอร์ RMB_AutoFlow) คืน sandbox ที่มี handle_ / doPost */
function loadBroker(codePath, props) {
  const PROPS = Object.assign({}, props);
  const sandbox = {
    console,
    DriveApp: { getFolderById: id => new MFolder(id.replace(/^d:/, '')), getFileById: id => new MFile(id.replace(/^f:/, '')) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => PROPS[k] || null, setProperty: (k, v) => { PROPS[k] = v; }, deleteProperty: k => { delete PROPS[k]; } }) },
    Utilities: {
      formatDate: fmt,
      newBlob: (data, mime, name) => {
        const bytes = Buffer.isBuffer(data) ? data : Buffer.from(Array.isArray(data) ? data.map(b => b & 255) : String(data), Array.isArray(data) ? undefined : 'utf8');
        return { isBlob: true, bytes, name, getBytes: () => bytes };
      },
      computeHmacSha256Signature: (msg, key) => Array.from(crypto.createHmac('sha256', key).update(msg, 'utf8').digest()).map(b => (b > 127 ? b - 256 : b)),
    base64Decode: b64 => Array.from(Buffer.from(b64, 'base64')).map(b => (b > 127 ? b - 256 : b)),
      getUuid: () => crypto.randomUUID(),
      DigestAlgorithm: { SHA_256: 'sha256' },
      Charset: { UTF_8: 'utf8' },
      computeDigest: (alg, text) => Array.from(crypto.createHash('sha256').update(text, 'utf8').digest()).map(b => (b > 127 ? b - 256 : b))
    },
    ContentService: { createTextOutput: t => ({ setMimeType: () => t }), MimeType: { JSON: 'json' } },
    Logger: { log: () => {} }
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(codePath, 'utf8'), sandbox, { filename: 'state_broker.gs' });
  sandbox.PROPS = PROPS;
  return sandbox;
}

module.exports = { loadBroker, MFile, MFolder };
