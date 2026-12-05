// Đồng bộ qua Google Apps Script (dữ liệu nằm trong Google Drive của chủ app).
//
// Cách gộp: mỗi bản ghi (khoản thu/chi, trả góp, danh mục, tháng, cài đặt) có dấu thời gian `u`
// = lần sửa cuối. Bản ghi bị xoá để lại "bia mộ" trong `deleted`. Khi 2 máy cùng sửa,
// gộp theo từng bản ghi: bản nào sửa sau thắng, xoá sau khi sửa thì mất. Không bao giờ
// ghi đè cả khối dữ liệu.
import { migrate } from './store.js';

// ---------------- Dấu thời gian & bia mộ ----------------

function entities(d) {
  const out = new Map();
  out.set('settings', d.settings);
  d.settings.allocations.forEach((a) => out.set('a:' + a.id, a));
  d.installments.forEach((i) => out.set('i:' + i.id, i));
  for (const [k, m] of Object.entries(d.months)) {
    out.set('m:' + k, m);
    m.incomes.forEach((x) => out.set('x:' + x.id, x));
    m.expenses.forEach((x) => out.set('x:' + x.id, x));
  }
  return out;
}

const hashOf = (key, o) =>
  key === 'settings' ? JSON.stringify([o.fixedSource, o.incomeSources, o.sourceNotes, o.essentialNote])
  : key.startsWith('m:') ? ''
  : JSON.stringify(o, (k, v) => (k === 'u' ? undefined : v));

/** Ảnh chụp "nội dung" hiện tại, dùng để phát hiện thay đổi lần sau. */
export function hashes(d) {
  const out = new Map();
  for (const [k, o] of entities(d)) out.set(k, hashOf(k, o));
  return out;
}

/** So với ảnh chụp trước: bản ghi mới/sửa → gắn u = now; bản ghi biến mất → ghi bia mộ. */
export function stamp(prev, d, now = Date.now()) {
  d.deleted ||= {};
  const cur = new Map();
  for (const [k, o] of entities(d)) {
    const h = hashOf(k, o);
    cur.set(k, h);
    if (prev.get(k) !== h || !prev.has(k)) o.u = now;
  }
  for (const k of prev.keys()) if (!cur.has(k)) d.deleted[k] = now;
  return cur;
}

// ---------------- Gộp ----------------

const clone = (o) => JSON.parse(JSON.stringify(o));

export function merge(L, R) {
  const del = { ...(R.deleted || {}) };
  for (const [k, t] of Object.entries(L.deleted || {})) del[k] = Math.max(del[k] || 0, t);
  const alive = (key, o) => del[key] == null || del[key] < (o.u || 0);
  const newer = (a, b) => ((b?.u || 0) > (a?.u || 0) ? b : a);
  const mergeList = (prefix, a = [], b = []) => {
    const map = new Map();
    const order = [];
    for (const x of a) { map.set(x.id, x); order.push(x.id); }
    for (const x of b) {
      if (map.has(x.id)) map.set(x.id, newer(map.get(x.id), x));
      else { map.set(x.id, x); order.push(x.id); }
    }
    return order.map((id) => map.get(id)).filter((x) => alive(prefix + x.id, x)).map(clone);
  };

  const sBase = newer(L.settings, R.settings);
  const settings = { ...clone(sBase), allocations: mergeList('a:', L.settings.allocations, R.settings.allocations) };

  const months = {};
  const keys = [...new Set([...Object.keys(L.months), ...Object.keys(R.months)])].sort();
  for (const k of keys) {
    const a = L.months[k], b = R.months[k];
    const u = Math.max(a?.u || 0, b?.u || 0);
    const m = { incomes: mergeList('x:', a?.incomes, b?.incomes), expenses: mergeList('x:', a?.expenses, b?.expenses), u };
    const t = del['m:' + k];
    if (t != null && t >= u && !m.incomes.length && !m.expenses.length) continue;
    months[k] = m;
  }

  return {
    version: L.version,
    settings,
    installments: mergeList('i:', L.installments, R.installments),
    months,
    deleted: del,
  };
}

/** So sánh nội dung, không phụ thuộc thứ tự khoá. */
export function sameData(a, b) {
  const norm = (v) => Array.isArray(v) ? v.map(norm)
    : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, norm(v[k])]))
    : v;
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
}

// ---------------- Cấu hình (lưu riêng, không nằm trong file sao lưu) ----------------

const CFG_KEY = 'sothuchi.sync';
export function getConfig() {
  try { return JSON.parse(localStorage.getItem(CFG_KEY)) || null; } catch { return null; }
}
export function setConfig(c) {
  try { c ? localStorage.setItem(CFG_KEY, JSON.stringify(c)) : localStorage.removeItem(CFG_KEY); } catch { /* bỏ qua */ }
}
/** Mã bí mật cho lần cài đầu: giữ cố định qua các lần mở trang (để khớp với script đã dán). */
export function pendingToken() {
  const K = 'sothuchi.newtoken';
  let t = null;
  try { t = localStorage.getItem(K); } catch { /* bỏ qua */ }
  if (!t) { t = newToken(); try { localStorage.setItem(K, t); } catch { /* bỏ qua */ } }
  return t;
}
/** Người dùng có thể dán cả dòng `const TOKEN = '...';` → lấy phần mã. */
export function cleanToken(s) {
  const m = String(s).match(/TOKEN\s*=\s*['"]([^'"]+)['"]/);
  return (m ? m[1] : String(s)).trim().replace(/^['"]|['";]+$/g, '');
}
export function newToken() {
  const b = new Uint8Array(18);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(36).padStart(2, '0')).join('').slice(0, 28);
}

/** Link kết nối: thông tin nằm sau dấu # nên không gửi lên máy chủ GitHub. */
export function connectLink(cfg) {
  const base = location.href.split('#')[0];
  return `${base}#sync=${encodeURIComponent(btoa(JSON.stringify({ url: cfg.url, token: cfg.token })))}`;
}
export function readConnectLink(text = location.hash) {
  const m = String(text).trim().match(/#sync=([^\s#]+)/);
  if (!m) return null;
  try {
    const c = JSON.parse(atob(decodeURIComponent(m[1])));
    return c.url && c.token ? c : null;
  } catch { return null; }
}

// ---------------- Gọi máy chủ ----------------

export async function call(cfg, body) {
  let res;
  try {
    res = await fetch(cfg.url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // tránh preflight CORS với Apps Script
      body: JSON.stringify({ token: cfg.token, ...body }),
    });
  } catch {
    throw new Error(navigator.onLine === false ? 'Không có mạng'
      : 'Không gọi được script — kiểm tra lúc Triển khai đã chọn "Người có quyền truy cập: Bất kỳ ai" và URL kết thúc bằng /exec');
  }
  if (!res.ok) throw new Error('Máy chủ trả lỗi ' + res.status);
  let j;
  try { j = await res.json(); } catch { throw new Error('Link máy chủ không đúng (không phải Apps Script của app)'); }
  if (j.error === 'Sai mã bí mật') throw new Error('Sai mã bí mật — mở Apps Script, sao chép mã trong dòng const TOKEN = \'…\' rồi dán vào ô Mã bí mật');
  if (!j.ok && !j.conflict) throw new Error(j.error || 'Lỗi máy chủ');
  return j;
}

export async function testConnection(cfg) {
  const r = await call(cfg, { action: 'get' });
  return { rev: r.rev, hasData: !!r.data };
}

/**
 * getData(): dữ liệu hiện tại; applyData(d): thay dữ liệu bằng bản đã gộp;
 * onStatus(state, detail): 'off' | 'syncing' | 'ok' | 'error'.
 */
export function createSync({ getData, applyData, onStatus }) {
  let running = false, again = false, timer = null;

  async function syncNow() {
    const cfg = getConfig();
    if (!cfg) { onStatus('off'); return; }
    if (running) { again = true; return; }
    running = true;
    onStatus('syncing');
    try {
      let r = await call(cfg, { action: 'get' });
      for (let attempt = 0; ; attempt++) {
        if (attempt > 4) throw new Error('Xung đột liên tục, thử lại sau');
        const local = getData();
        const remote = r.data ? migrate(r.data) : null;
        const merged = remote ? merge(local, remote) : local;
        if (!sameData(merged, local)) applyData(merged);
        if (remote && sameData(merged, remote)) break; // máy chủ đã có đủ
        const p = await call(cfg, { action: 'put', baseRev: r.rev, data: merged });
        if (p.ok) break;
        r = p; // máy khác vừa ghi: gộp lại với bản mới nhất rồi thử lại
      }
      const c = getConfig();
      if (c) { c.lastSync = Date.now(); setConfig(c); }
      onStatus('ok');
    } catch (e) {
      onStatus('error', navigator.onLine === false ? 'Đang offline – sẽ đồng bộ khi có mạng' : e.message);
    } finally {
      running = false;
      if (again) { again = false; schedule(300); }
    }
  }

  function schedule(ms = 1500) {
    if (!getConfig()) return;
    clearTimeout(timer);
    timer = setTimeout(() => { timer = null; syncNow(); }, ms);
  }

  /** Gửi ngay nếu đang có thay đổi chờ (ví dụ khi người dùng thoát app). */
  function flush() {
    if (timer) { clearTimeout(timer); timer = null; syncNow(); }
  }

  return { syncNow, schedule, flush };
}

// ---------------- Mã cho Google Apps Script ----------------

export const SCRIPT_VERSION = 2;

export const scriptCode = (token) => `// Sổ Thu Chi – máy chủ đồng bộ + quét bill (Google Apps Script) – phiên bản ${SCRIPT_VERSION}
// Dữ liệu lưu trong file "so-thu-chi-data.json" ở Google Drive của bạn.
// Quét bill: thêm GEMINI_API_KEY trong Project Settings → Script properties.
const TOKEN = '${token}';
const FILE_NAME = 'so-thu-chi-data.json';
const SCRIPT_VERSION = ${SCRIPT_VERSION};

function doPost(e) {
  const body = JSON.parse(e.postData.contents);
  if (body.token !== TOKEN) return out_({ ok: false, error: 'Sai mã bí mật' });
  if (body.action === 'info') return out_(info_());
  if (body.action === 'gemini') return out_(gemini_(body));

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const state = read_();
    if (body.action === 'get') return out_({ ok: true, rev: state.rev, data: state.data });
    if (body.action === 'put') {
      if (body.baseRev !== state.rev) return out_({ ok: false, conflict: true, rev: state.rev, data: state.data });
      const next = { rev: state.rev + 1, updatedAt: new Date().toISOString(), data: body.data };
      file_().setContent(JSON.stringify(next));
      return out_({ ok: true, rev: next.rev });
    }
    return out_({ ok: false, error: 'Lệnh không hợp lệ' });
  } finally {
    lock.releaseLock();
  }
}

function doGet() {
  return out_({ ok: true, app: 'so-thu-chi', version: SCRIPT_VERSION });
}

function info_() {
  const props = PropertiesService.getScriptProperties();
  return { ok: true, version: SCRIPT_VERSION, gemini: !!props.getProperty('GEMINI_API_KEY') };
}

// Gọi Gemini (khoá API nằm trong Script properties, không bao giờ gửi về app)
function gemini_(body) {
  const props = PropertiesService.getScriptProperties();
  const key = props.getProperty('GEMINI_API_KEY');
  if (!key) return { ok: false, error: 'Chưa có GEMINI_API_KEY trong Script properties' };
  const model = props.getProperty('GEMINI_MODEL') || 'gemini-flash-latest';
  const parts = [{ text: body.prompt }];
  if (body.image) parts.push({ inline_data: { mime_type: body.mime || 'image/jpeg', data: body.image } });
  const payload = { contents: [{ role: 'user', parts: parts }], generationConfig: { temperature: 0, responseMimeType: 'application/json' } };
  if (body.schema) payload.generationConfig.responseSchema = body.schema;
  const res = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
    method: 'post',
    contentType: 'application/json',
    headers: { 'x-goog-api-key': key },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true,
  });
  let j = {};
  try { j = JSON.parse(res.getContentText()); } catch (err) {}
  if (res.getResponseCode() !== 200) {
    return { ok: false, error: 'Gemini lỗi ' + res.getResponseCode() + ': ' + ((j.error && j.error.message) || 'không rõ') };
  }
  const c = j.candidates && j.candidates[0];
  const text = c && c.content && c.content.parts && c.content.parts[0] && c.content.parts[0].text;
  if (!text) return { ok: false, error: 'Gemini không trả kết quả' };
  return { ok: true, text: text };
}

function file_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('FILE_ID');
  if (id) {
    try { return DriveApp.getFileById(id); } catch (err) {}
  }
  const f = DriveApp.createFile(FILE_NAME, JSON.stringify({ rev: 0, data: null }), 'application/json');
  props.setProperty('FILE_ID', f.getId());
  return f;
}

function read_() {
  return JSON.parse(file_().getBlob().getDataAsString());
}

function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
`;
