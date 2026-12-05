import {
  ESSENTIAL, summarize, fmt, fmtShort, pct, parseAmount,
  monthKeyOf, shiftMonth, monthLabel, todayISO,
} from './calc.js';
import { load, save, seed, migrate, createMonth, uid, PALETTE } from './store.js';
import {
  hashes, stamp, createSync, getConfig, setConfig, pendingToken, cleanToken, testConnection,
  connectLink, readConnectLink, scriptCode, SCRIPT_VERSION,
} from './sync.js';
import { scanBill, scanInfo } from './scan.js';

// ---------------- State ----------------
const state = {
  data: load() || seed(),
  tab: 'overview',
  month: null,
  filter: 'all',
};
{
  const now = monthKeyOf();
  const keys = Object.keys(state.data.months).sort();
  state.month = state.data.months[now] ? now : (keys.filter((k) => k <= now).pop() || now);
}
let undoSnapshot = null;
let baseline = hashes(state.data); // để phát hiện bản ghi nào vừa thay đổi
let pendingRender = false;
const syncUI = { state: 'off', detail: '', token: pendingToken() };

const persist = () => {
  baseline = stamp(baseline, state.data);
  if (!save(state.data)) toast('⚠️ Không lưu được vào trình duyệt');
  sync.schedule();
};

const sync = createSync({
  getData: () => state.data,
  applyData: (merged) => {
    state.data = merged;
    save(state.data);
    baseline = hashes(state.data);
    undoSnapshot = null;
    if (dlg().open) pendingRender = true; else render();
  },
  onStatus: (s, detail = '') => {
    syncUI.state = s;
    syncUI.detail = detail;
    renderSyncBadge();
    if (state.tab === 'settings' && !dlg().open && !document.activeElement?.matches('input, textarea')) render();
  },
});

function renderSyncBadge() {
  const b = document.getElementById('sync-btn');
  const cfg = getConfig();
  const st = cfg ? syncUI.state : 'off';
  b.dataset.state = st;
  const labels = { off: 'Chưa đồng bộ', syncing: 'Đang đồng bộ…', ok: 'Đã đồng bộ', error: 'Lỗi đồng bộ' };
  b.querySelector('.sync-txt').textContent = { off: '', syncing: '', ok: '', error: '!' }[st];
  b.title = labels[st] + (syncUI.detail ? ' – ' + syncUI.detail : '') + (cfg?.lastSync ? ` (lần cuối ${fmtTime(cfg.lastSync)})` : '');
}
const fmtTime = (ts) => new Date(ts).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' });
const settings = () => state.data.settings;
const curMonth = () => state.data.months[state.month];
const ensureMonth = () => curMonth() || createMonth(state.data, state.month);

// ---------------- Helpers ----------------
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const catName = (id) => id === ESSENTIAL ? 'Thiết yếu' : !id ? 'Chưa phân loại' : (settings().allocations.find((a) => a.id === id)?.name || 'Không rõ');
const catColor = (id) => id === ESSENTIAL ? 'var(--essential)' : (settings().allocations.find((a) => a.id === id)?.color || 'var(--muted)');
const catNote = (id) => id === ESSENTIAL ? (settings().essentialNote || '') : !id ? 'Chưa xếp vào danh mục nào — không tính vào ngân sách danh mục.' : (settings().allocations.find((a) => a.id === id)?.note || '');
const sourceNote = (src) => settings().sourceNotes?.[src] || '';
const fmtDate = (iso) => { if (!iso) return ''; const [, m, d] = iso.split('-'); return `${Number(d)}/${Number(m)}`; };
const amountCls = (n) => (n < 0 ? 'neg' : '');

function toast(msg, undo = false) {
  const el = $('#toast');
  el.innerHTML = esc(msg) + (undo ? ' <button data-action="undo">Hoàn tác</button>' : '');
  el.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove('show'), undo ? 6000 : String(msg).startsWith('⚠️') ? 8000 : 2400);
}
function snapshot() { undoSnapshot = JSON.stringify(state.data); }

// ---------------- Render ----------------
function render() {
  $('#month-label').textContent = monthLabel(state.month);
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === state.tab));
  const view = $('#view');
  const views = { overview: viewOverview, expenses: viewExpenses, incomes: viewIncomes, budget: viewBudget, settings: viewSettings };
  view.innerHTML = views[state.tab]();
  document.body.dataset.tab = state.tab;
}

function emptyMonthView() {
  const prev = Object.keys(state.data.months).filter((k) => k < state.month).sort().pop();
  return `<section class="empty">
    <h2>${monthLabel(state.month)} chưa có dữ liệu</h2>
    <p>${prev ? `Tạo tháng mới sẽ chép các khoản <b>lặp lại hàng tháng</b> (lương, tiền nhà, điện, trả góp…) từ ${monthLabel(prev).toLowerCase()}, ở trạng thái <i>chưa thanh toán</i>.` : 'Bắt đầu bằng cách tạo tháng này, hoặc nhập file sao lưu từ máy khác.'}</p>
    <button class="btn primary" data-action="create-month">Tạo ${monthLabel(state.month).toLowerCase()}</button>
    ${prev ? '' : '<button class="btn" data-action="import-json">⬆ Nhập sao lưu (.json)</button>'}
  </section>`;
}

function kpi(title, value, sub, extra = '', tone = '') {
  return `<div class="kpi ${tone}"><div class="kpi-title">${title}</div><div class="kpi-value num ${amountCls(value)}">${fmt(value)}</div>${extra}<div class="kpi-sub">${sub}</div></div>`;
}
const bar = (ratio, color, over = false) => `<div class="bar"><span style="width:${Math.min(100, Math.max(0, ratio * 100))}%;background:${over ? 'var(--danger)' : color}"></span></div>`;

function viewOverview() {
  const m = curMonth();
  if (!m) return emptyMonthView();
  const s = summarize(m, settings());
  let html = `<section class="kpis">
    ${kpi('💰 Tổng thu nhập', s.totalIncome, `Cố định: ${fmt(s.fixedIncome)}<br>Gia tăng: ${fmt(s.variableIncome)} (${pct(s.variablePct)})`)}
    ${kpi('🛡️ Thiết yếu đã trả', s.essentialPaid, `Hạn mức: ${fmt(s.essentialLimit)}<br>Còn lại: ${fmt(s.essentialLeft)}`, bar(s.essentialLimit ? s.essentialPaid / s.essentialLimit : 0, 'var(--essential)'))}
    ${kpi('⚡ Thu nhập khả dụng (X)', s.X, `Đã phân bổ: ${fmt(s.allocated)}<br>Hụt thiết yếu: ${fmt(s.essentialShortfall)}`, '', s.essentialShortfall > 0 ? 'warn' : '')}
    ${kpi('📈 Dòng tiền ròng', s.net, `Đã tiêu: ${fmt(s.totalPaid)}<br>Tích luỹ: ${pct(s.savingsRate)}${s.totalPending ? ` · Chờ trả: ${fmt(s.totalPending)}` : ''}`, '', s.net < 0 ? 'bad' : 'good')}
  </section>`;

  html += `<section class="card"><div class="card-head"><h3>Phân bổ X theo danh mục</h3>
    <span class="badge ${s.pctOk ? 'ok' : 'warn'}">${s.pctOk ? '✓ Tỷ lệ 100%' : `⚠ Tổng ${pct(s.pctTotal, 1)}`}</span></div>
    <div class="cats">${s.categories.map((c) => `
      <button class="cat-row" data-action="filter-cat" data-cat="${c.id}">
        <div class="cat-top"><span class="dot" style="background:${c.color}"></span><span class="cat-name">${esc(c.name)}</span><span class="muted">${pct(c.pct)}</span>
          <span class="num cat-amt">${fmtShort(c.spent)} / ${fmtShort(c.budget)}</span></div>
        ${c.note ? `<div class="cat-note">${esc(c.note)}</div>` : ''}
        ${bar(c.budget ? c.spent / c.budget : (c.spent ? 1 : 0), c.color, c.remaining < 0)}
        <div class="cat-sub ${c.remaining < 0 ? 'neg' : 'muted'}">${c.remaining < 0 ? 'Vượt ' + fmt(-c.remaining) : 'Còn ' + fmt(c.remaining)}</div>
      </button>`).join('')}
    </div>
    ${s.uncategorized.length ? `<button class="note-row" data-action="filter-cat" data-cat="">⚠ ${s.uncategorized.length} khoản chưa phân loại (${fmt(s.uncategorizedPaid)} đã trả) — chạm để xem</button>` : ''}
  </section>`;

  if (state.data.installments.length) {
    html += `<section class="card"><div class="card-head"><h3>Trả góp</h3><span class="muted num">${fmt(state.data.installments.filter((i) => i.paid < i.total).reduce((a, i) => a + i.amount, 0))}/tháng</span></div>
      ${state.data.installments.map((i) => `<button class="inst-row" data-action="edit-inst" data-id="${i.id}">
        <div class="cat-top"><span class="cat-name">${esc(i.name)}</span><span class="muted">${i.dueDay ? 'ngày ' + i.dueDay : ''}</span><span class="num cat-amt">${i.paid}/${i.total} kỳ</span></div>
        ${bar(i.total ? i.paid / i.total : 0, 'var(--accent)')}
        <div class="cat-sub muted">${fmt(i.amount)}/kỳ · còn ${fmt(Math.max(0, i.total - i.paid) * i.amount)}</div></button>`).join('')}
    </section>`;
  }

  html += historyCard();

  const recent = [...m.expenses].sort((a, b) => (b.date || '').localeCompare(a.date || '')).filter((e) => e.category !== ESSENTIAL).slice(0, 6);
  if (recent.length) html += `<section class="card"><div class="card-head"><h3>Chi tiêu gần đây</h3><button class="link" data-tab-go="expenses">Xem tất cả</button></div>
    <ul class="list">${recent.map(expenseRow).join('')}</ul></section>`;
  return html;
}

function historyCard() {
  const keys = Object.keys(state.data.months).sort().filter((k) => k <= state.month).slice(-6);
  if (keys.length < 2) return '';
  const rows = keys.map((k) => ({ k, s: summarize(state.data.months[k], settings()) }));
  const max = Math.max(1, ...rows.flatMap((r) => [r.s.totalIncome, r.s.totalPaid]));
  return `<section class="card"><div class="card-head"><h3>Xu hướng</h3>
    <span class="legend"><i style="background:var(--good)"></i>Thu <i style="background:var(--danger)"></i>Chi</span></div>
    <div class="hist">${rows.map(({ k, s }) => `<div class="hist-col" title="${monthLabel(k)}: thu ${fmt(s.totalIncome)}, chi ${fmt(s.totalPaid)}">
      <div class="hist-bars"><span style="height:${(s.totalIncome / max) * 100}%;background:var(--good)"></span><span style="height:${(s.totalPaid / max) * 100}%;background:var(--danger)"></span></div>
      <div class="hist-lbl">T${Number(k.slice(5))}</div><div class="hist-net num ${amountCls(s.net)}">${fmtShort(s.net)}</div></div>`).join('')}</div></section>`;
}

function expenseRow(e) {
  return `<li class="row ${e.paid ? '' : 'pending'}">
    <button class="check ${e.paid ? 'on' : ''}" data-action="toggle-paid" data-id="${e.id}" aria-label="${e.paid ? 'Đánh dấu chưa trả' : 'Đánh dấu đã trả'}">${e.paid ? '✓' : ''}</button>
    <button class="row-main" data-action="edit-expense" data-id="${e.id}">
      <span class="row-name">${esc(e.name)}${e.recurring ? ' <span class="rec" title="Lặp lại hàng tháng">↻</span>' : ''}</span>
      <span class="row-meta"><span class="chip" style="--c:${catColor(e.category)}">${esc(catName(e.category))}</span>${e.date ? `<span>${fmtDate(e.date)}</span>` : ''}${e.note ? `<span class="muted">${esc(e.note)}</span>` : ''}${e.paid ? '' : '<span class="pending-lbl">Chưa trả</span>'}</span>
    </button>
    <span class="row-amt num">${fmt(e.amount)}</span>
  </li>`;
}

function viewExpenses() {
  const m = curMonth();
  if (!m) return emptyMonthView();
  const f = state.filter;
  const chips = [['all', 'Tất cả'], ['pending', 'Chưa trả'], [ESSENTIAL, 'Thiết yếu'], ...settings().allocations.map((a) => [a.id, a.name]), ['', 'Chưa phân loại']];
  const match = (e) => f === 'all' ? true : f === 'pending' ? !e.paid : e.category === f;
  const items = m.expenses.filter(match);
  const paid = items.filter((e) => e.paid).reduce((a, e) => a + e.amount, 0);
  const pend = items.filter((e) => !e.paid).reduce((a, e) => a + e.amount, 0);
  const groups = f === 'all'
    ? [['Chi phí thiết yếu', items.filter((e) => e.category === ESSENTIAL)], ['Chi tiêu khác', items.filter((e) => e.category !== ESSENTIAL)]]
    : [[null, items]];
  return `<div class="chips">${chips.map(([id, n]) => `<button class="fchip ${f === id ? 'on' : ''}" data-action="set-filter" data-cat="${id}">${esc(n)}</button>`).join('')}</div>
    ${!['all', 'pending'].includes(f) && catNote(f) ? `<p class="note-box"><b>${esc(catName(f))}:</b> ${esc(catNote(f))}</p>` : ''}
    <div class="summary-line"><span>${items.length} khoản</span><span>Đã trả <b class="num">${fmt(paid)}</b></span>${pend ? `<span>Chờ trả <b class="num">${fmt(pend)}</b></span>` : ''}</div>
    ${groups.map(([title, list]) => list.length ? `<section class="card">${title ? `<div class="card-head"><h3>${title}</h3><span class="muted num">${fmt(list.reduce((a, e) => a + e.amount, 0))}</span></div>` : ''}
      <ul class="list">${list.map(expenseRow).join('')}</ul></section>` : '').join('') || '<p class="empty-small">Không có khoản nào.</p>'}
    <button class="btn wide" data-action="add-expense">＋ Thêm chi tiêu</button>`;
}

function viewIncomes() {
  const m = curMonth();
  if (!m) return emptyMonthView();
  const s = summarize(m, settings());
  const sources = [...new Set([...settings().incomeSources, ...m.incomes.map((i) => i.source)])];
  return `<section class="kpis two">
      ${kpi('Tổng thu nhập', s.totalIncome, `Cố định (${esc(settings().fixedSource)}): ${fmt(s.fixedIncome)}`)}
      ${kpi('Thu nhập khả dụng (X)', s.X, `= Tổng thu − thiết yếu (${fmt(s.essentialLimit)})`)}
    </section>
    ${sources.map((src) => {
      const list = m.incomes.filter((i) => i.source === src);
      return `<section class="card"><div class="card-head"><h3>${esc(src)}${src === settings().fixedSource ? ' <span class="badge">cố định</span>' : ''}</h3>
        <span class="num"><b>${fmt(s.bySource[src] || 0)}</b></span></div>
        ${sourceNote(src) ? `<p class="cat-note src-note">${esc(sourceNote(src))}</p>` : ''}
        ${list.length ? `<ul class="list">${list.map((i) => `<li class="row"><button class="row-main" data-action="edit-income" data-id="${i.id}">
          <span class="row-name">${esc(i.name)}${i.recurring ? ' <span class="rec" title="Lặp lại hàng tháng">↻</span>' : ''}</span>
          ${i.note ? `<span class="row-meta muted">${esc(i.note)}</span>` : ''}</button><span class="row-amt num">${fmt(i.amount)}</span></li>`).join('')}</ul>` : ''}
        <button class="link add-in" data-action="add-income" data-source="${esc(src)}">＋ Thêm vào ${esc(src)}</button></section>`;
    }).join('')}`;
}

function viewBudget() {
  const m = curMonth();
  const s = summarize(m || { incomes: [], expenses: [] }, settings());
  return `<section class="card">
    <div class="card-head"><h3>Phân bổ thu nhập khả dụng</h3><span class="num">X = <b>${fmt(s.X)}</b></span></div>
    <p class="muted small">Ngân sách mỗi danh mục = X × %. "Đã chi" chỉ tính các khoản đã thanh toán. Tổng % nên bằng 100%.</p>
    <div class="alloc-table">
      <div class="alloc-head"><span></span><span>Danh mục</span><span>%</span><span class="r">Ngân sách</span><span class="r">Đã chi</span><span class="r">Còn lại</span><span></span></div>
      ${s.categories.map((c) => `<div class="alloc-row" data-id="${c.id}">
        <input type="color" value="${c.color}" data-field="color" aria-label="Màu">
        <input type="text" value="${esc(c.name)}" data-field="name" aria-label="Tên danh mục">
        <input type="number" value="${Math.round(c.pct * 1000) / 10}" step="0.5" min="0" max="100" data-field="pct" aria-label="Phần trăm" inputmode="decimal">
        <span class="num r">${fmt(c.budget)}</span><span class="num r">${fmt(c.spent)}</span><span class="num r ${amountCls(c.remaining)}">${fmt(c.remaining)}</span>
        <button class="icon-btn danger" data-action="del-alloc" data-id="${c.id}" aria-label="Xoá">✕</button>
        <input type="text" class="alloc-note" value="${esc(c.note || '')}" data-field="note" placeholder="Chú thích: danh mục này dùng cho việc gì…" aria-label="Chú thích ${esc(c.name)}"></div>`).join('')}
      <div class="alloc-row total"><span></span><span>Tổng cộng</span><span class="${s.pctOk ? 'ok-txt' : 'neg'}">${pct(s.pctTotal, 1)}</span>
        <span class="num r">${fmt(s.allocated)}</span><span class="num r">${fmt(s.categories.reduce((a, c) => a + c.spent, 0))}</span><span class="num r">${fmt(s.categories.reduce((a, c) => a + c.remaining, 0))}</span><span></span></div>
    </div>
    <button class="link" data-action="add-alloc">＋ Thêm danh mục</button>
  </section>
  <section class="card">
    <div class="card-head"><h3>Chi phí thiết yếu</h3><span class="num muted">${fmt(s.essentialLimit)}</span></div>
    <label class="field"><span>Chú thích</span><input type="text" id="essential-note" value="${esc(settings().essentialNote || '')}" placeholder="Những khoản nào được tính là thiết yếu…"></label>
  </section>`;
}

function syncCard() {
  const cfg = getConfig();
  if (cfg) {
    const s = syncUI.state;
    const badge = { syncing: ['', 'Đang đồng bộ…'], ok: ['ok', 'Đang bật'], error: ['warn', 'Lỗi'], off: ['ok', 'Đang bật'] }[s];
    return `<section class="card"><div class="card-head"><h3>Đồng bộ Google Drive</h3><span class="badge ${badge[0]}">${badge[1]}</span></div>
      <p class="small">${cfg.lastSync ? `Lần đồng bộ cuối: <b>${fmtTime(cfg.lastSync)}</b>` : 'Chưa đồng bộ lần nào.'}
        ${s === 'error' ? `<br><span class="neg">${esc(syncUI.detail)}</span>` : ''}</p>
      <p class="muted small">Mỗi lần thêm/sửa/xoá, app tự gửi lên Google Drive và lấy thay đổi từ máy khác khi mở app. Dữ liệu trên Drive cũng là bản sao lưu tự động.</p>
      <div class="btn-grid">
        <button class="btn primary" data-action="sync-now">↻ Đồng bộ ngay</button>
        <button class="btn" data-action="sync-share">📲 Gửi link kết nối sang máy khác</button>
        <button class="btn danger" data-action="sync-disconnect">Ngắt kết nối trên máy này</button>
      </div>
      <p class="muted small" style="margin-top:10px">Link kết nối chứa mã bí mật — chỉ gửi cho chính ông (Zalo "Cloud của tôi", email…).</p>
    </section>`;
  }
  return `<section class="card"><div class="card-head"><h3>Đồng bộ Google Drive</h3><span class="badge">Chưa bật</span></div>
    <p class="small">Lưu dữ liệu vào Google Drive của ông để dùng chung điện thoại và laptop, kiêm luôn sao lưu tự động.</p>
    <p class="small" style="margin-top:12px"><b>Đã cài trên máy khác rồi?</b> Bên máy đó vào Cài đặt → <b>Gửi link kết nối</b>, sao chép link rồi dán vào đây:</p>
    <div class="paste-row"><input type="url" id="sync-paste" placeholder="Dán link kết nối…" autocomplete="off" aria-label="Link kết nối"><button class="btn primary" data-action="sync-paste">Kết nối</button></div>
    <details class="setup"><summary>Cài lần đầu (làm trên laptop, ~5 phút)</summary>
      <ol>
        <li>Mở <a href="https://script.google.com/home/projects/create" target="_blank" rel="noopener">script.google.com → Dự án mới</a> (đăng nhập Google).</li>
        <li>Xoá hết mã có sẵn, dán mã bên dưới vào (đã kèm mã bí mật riêng). <button class="link" data-action="copy-script">Sao chép mã</button></li>
        <li>Bấm <b>Triển khai → Lần triển khai mới</b> (Deploy → New deployment), bấm ⚙ chọn loại <b>Ứng dụng web</b>.<br>
          Thực thi dưới dạng: <b>Tôi</b> · Người có quyền truy cập: <b>Bất kỳ ai</b> → <b>Triển khai</b>.</li>
        <li>Cấp quyền cho script (Google sẽ cảnh báo "ứng dụng chưa xác minh" vì đây là script của chính ông: bấm <i>Nâng cao → Đi tới…</i>).</li>
        <li>Sao chép <b>URL ứng dụng web</b> (kết thúc bằng <code>/exec</code>), dán vào ô bên dưới rồi bấm Kết nối.</li>
      </ol>
      <pre class="code" id="script-code">${esc(scriptCode(syncUI.token))}</pre>
    </details>
    <label class="field"><span>URL ứng dụng web</span><input id="sync-url" inputmode="url" placeholder="https://script.google.com/macros/s/…/exec"></label>
    <label class="field"><span>Mã bí mật (phải giống dòng TOKEN trong mã script)</span><input id="sync-token" value="${esc(syncUI.token)}" autocapitalize="off" autocomplete="off" spellcheck="false"></label>
    <button class="btn primary" data-action="sync-connect" style="margin-top:10px">Kết nối</button>
  </section>`;
}

function viewSettings() {
  const st = settings();
  return `${syncCard()}
    ${scanCard()}
    <section class="card"><div class="card-head"><h3>Trả góp</h3><button class="link" data-action="add-inst">＋ Thêm</button></div>
      <p class="muted small">Mỗi khoản góp tạo một khoản chi <i>thiết yếu</i> lặp hàng tháng. Đánh dấu khoản đó "đã trả" sẽ tự cộng 1 kỳ.</p>
      <ul class="list">${state.data.installments.map((i) => `<li class="row"><button class="row-main" data-action="edit-inst" data-id="${i.id}">
        <span class="row-name">${esc(i.name)}</span><span class="row-meta muted">${i.paid}/${i.total} kỳ${i.dueDay ? ' · ngày ' + i.dueDay : ''}${i.note ? ' · ' + esc(i.note) : ''}</span></button>
        <span class="row-amt num">${fmt(i.amount)}</span></li>`).join('') || '<li class="empty-small">Chưa có khoản góp.</li>'}</ul></section>

    <section class="card"><div class="card-head"><h3>Nguồn thu nhập</h3></div>
      <label class="field"><span>Danh sách nguồn (phân cách bằng dấu phẩy)</span>
        <input type="text" id="sources-input" value="${esc(st.incomeSources.join(', '))}"></label>
      <label class="field"><span>Nguồn thu cố định (dùng tính "Hụt thiết yếu")</span>
        <select id="fixed-source">${st.incomeSources.map((s) => `<option ${s === st.fixedSource ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></label>
      ${st.incomeSources.map((s) => `<label class="field"><span>Chú thích – ${esc(s)}</span>
        <input type="text" data-source-note="${esc(s)}" value="${esc(sourceNote(s))}" placeholder="Nguồn này gồm những gì…"></label>`).join('')}
    </section>

    <section class="card"><div class="card-head"><h3>Dữ liệu</h3></div>
      <p class="muted small">${getConfig() ? 'Dữ liệu được đồng bộ lên Google Drive. Vẫn có thể xuất file sao lưu để cất riêng.' : 'Dữ liệu chỉ lưu trong trình duyệt của máy này. Nên <b>xuất file sao lưu</b> định kỳ hoặc bật đồng bộ.'}</p>
      <div class="btn-grid">
        <button class="btn" data-action="export-json">⬇ Xuất sao lưu (.json)</button>
        <button class="btn" data-action="import-json">⬆ Nhập sao lưu</button>
        <button class="btn" data-action="export-csv">⬇ Xuất CSV ${monthLabel(state.month).toLowerCase()}</button>
        <button class="btn danger" data-action="delete-month">Xoá ${monthLabel(state.month).toLowerCase()}</button>
        <button class="btn danger" data-action="reset">Xoá toàn bộ dữ liệu</button>
      </div></section>`;
}

// ---------------- Dialogs ----------------
const dlg = () => $('#sheet');
let dlgSubmit = null;

function openDialog(title, body, { onSave, onDelete, noFocus = false } = {}) {
  const form = $('#sheet-form');
  form.innerHTML = `<header class="dlg-head"><h2>${title}</h2><button type="button" class="icon-btn" data-close aria-label="Đóng">✕</button></header>
    <div class="dlg-body">${body}</div>
    <footer class="dlg-foot">${onDelete ? '<button type="button" class="btn danger" data-del>Xoá</button>' : ''}<span class="sp"></span>
      <button type="button" class="btn" data-close>Huỷ</button><button type="submit" class="btn primary">Lưu</button></footer>`;
  dlgSubmit = onSave;
  form.querySelectorAll('[data-close]').forEach((b) => (b.onclick = () => dlg().close()));
  if (onDelete) form.querySelector('[data-del]').onclick = () => { dlg().close(); onDelete(); };
  form.querySelectorAll('[data-amount]').forEach(wireAmount);
  // Chú thích hiện dưới ô chọn danh mục / nguồn thu
  form.querySelectorAll('select[name=category], select[name=source]').forEach((sel) => {
    const hint = sel.parentElement.querySelector('.sel-hint');
    const upd = () => { hint.textContent = sel.name === 'category' ? catNote(sel.value) : sourceNote(sel.value); };
    sel.addEventListener('change', upd);
    upd();
  });
  dlg().showModal();
  form.querySelectorAll('[data-scan]').forEach((b) => { b.onclick = () => startScan(b.dataset.scan); });
  const first = form.querySelector('[autofocus]');
  if (first && !noFocus) setTimeout(() => first.focus(), 50);
}

function wireAmount(input) {
  const hint = input.parentElement.querySelector('.amt-hint');
  const upd = () => {
    const v = parseAmount(input.value);
    hint.textContent = input.value.trim() === '' ? 'Gõ nhanh: 500k · 1tr2 · 1.5tr · 2500000' : Number.isFinite(v) ? '= ' + fmt(v) : 'Không hiểu số tiền';
    hint.classList.toggle('neg', input.value.trim() !== '' && !Number.isFinite(v));
  };
  input.addEventListener('input', upd);
  upd();
}

$('#sheet-form').addEventListener('submit', (e) => {
  e.preventDefault();
  if (!dlgSubmit) return;
  const fd = Object.fromEntries(new FormData(e.target));
  e.target.querySelectorAll('input[type=checkbox]').forEach((c) => (fd[c.name] = c.checked));
  const err = dlgSubmit(fd);
  if (err) { toast('⚠️ ' + err); return; }
  dlg().close();
  persist();
  render();
});
dlg().addEventListener('click', (e) => { if (e.target === dlg()) dlg().close(); });

const amountField = (name, value, label = 'Số tiền') => `<label class="field"><span>${label}</span>
  <input name="${name}" data-amount value="${value ? value : ''}" inputmode="text" placeholder="vd: 250k" required ${'autofocus'}>
  <small class="amt-hint muted"></small></label>`;

function categoryOptions(sel) {
  const opts = [[ESSENTIAL, 'Thiết yếu'], ...settings().allocations.map((a) => [a.id, a.name]), ['', 'Chưa phân loại']];
  return opts.map(([id, n]) => `<option value="${id}" ${id === sel ? 'selected' : ''}>${esc(n)}</option>`).join('');
}

function expenseDialog(existing, { noFocus = false } = {}) {
  const e = existing || { name: '', amount: '', category: state.filter && !['all', 'pending'].includes(state.filter) ? state.filter : 'enjoy', paid: true, date: todayISO().startsWith(state.month) ? todayISO() : `${state.month}-01`, note: '', recurring: false };
  if (!settings().allocations.some((a) => a.id === e.category) && e.category !== ESSENTIAL && e.category !== '' && !existing) e.category = settings().allocations[0]?.id || '';
  openDialog(existing ? 'Sửa khoản chi' : 'Thêm chi tiêu', `
    ${existing ? '' : `<div class="scan-row"><button type="button" class="btn scan-btn" data-scan="camera">📷 Chụp bill</button><button type="button" class="btn scan-btn" data-scan="pick">🖼 Ảnh có sẵn</button><small class="scan-status"></small></div>`}
    ${amountField('amount', e.amount)}
    <label class="field"><span>Khoản chi</span><input name="name" value="${esc(e.name)}" required placeholder="vd: Ăn tối, Cáp XLR…"></label>
    <label class="field"><span>Danh mục</span><select name="category">${categoryOptions(e.category)}</select><small class="sel-hint"></small></label>
    <div class="field-row">
      <label class="field"><span>Ngày</span><input type="date" name="date" value="${e.date || ''}"></label>
      <label class="check-field"><input type="checkbox" name="paid" ${e.paid ? 'checked' : ''}><span>Đã thanh toán</span></label>
    </div>
    <label class="field"><span>Ghi chú</span><input name="note" value="${esc(e.note)}"></label>
    <label class="check-field"><input type="checkbox" name="recurring" ${e.recurring ? 'checked' : ''}><span>Lặp lại hàng tháng (tự chép sang tháng mới)</span></label>`, {
    onSave: (fd) => {
      const amount = parseAmount(fd.amount);
      if (!Number.isFinite(amount) || amount < 0) return 'Số tiền không hợp lệ';
      if (!fd.name.trim()) return 'Nhập tên khoản chi';
      const m = ensureMonth();
      const rec = { name: fd.name.trim(), amount, category: fd.category, date: fd.date || null, paid: fd.paid, note: fd.note.trim(), recurring: fd.recurring };
      if (rec.paid && !rec.date) rec.date = todayISO();
      if (existing) {
        const t = m.expenses.find((x) => x.id === existing.id);
        if (t.installmentId && t.paid !== rec.paid) bumpInstallment(t.installmentId, rec.paid ? 1 : -1);
        Object.assign(t, rec);
      } else {
        m.expenses.push({ id: uid(), ...rec });
      }
      toast(existing ? 'Đã cập nhật' : `Đã thêm ${fmt(amount)}`);
    },
    onDelete: existing && (() => {
      snapshot();
      const m = curMonth();
      const t = m.expenses.find((x) => x.id === existing.id);
      if (t?.installmentId && t.paid) bumpInstallment(t.installmentId, -1);
      m.expenses = m.expenses.filter((x) => x.id !== existing.id);
      persist(); render(); toast('Đã xoá khoản chi', true);
    }),
  });
}

function incomeDialog(existing, source) {
  const i = existing || { source: source || settings().incomeSources[0], name: '', amount: '', note: '', recurring: false };
  const sources = [...new Set([...settings().incomeSources, i.source])];
  openDialog(existing ? 'Sửa thu nhập' : 'Thêm thu nhập', `
    ${amountField('amount', i.amount)}
    <label class="field"><span>Nguồn</span><select name="source">${sources.map((s) => `<option ${s === i.source ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select><small class="sel-hint"></small></label>
    <label class="field"><span>Hạng mục / Học viên / Khách hàng</span><input name="name" value="${esc(i.name)}" required></label>
    <label class="field"><span>Ghi chú</span><input name="note" value="${esc(i.note)}" placeholder="vd: còn 14tr"></label>
    <label class="check-field"><input type="checkbox" name="recurring" ${i.recurring ? 'checked' : ''}><span>Lặp lại hàng tháng</span></label>`, {
    onSave: (fd) => {
      const amount = parseAmount(fd.amount);
      if (!Number.isFinite(amount) || amount < 0) return 'Số tiền không hợp lệ';
      if (!fd.name.trim()) return 'Nhập hạng mục';
      const m = ensureMonth();
      const rec = { source: fd.source, name: fd.name.trim(), amount, note: fd.note.trim(), recurring: fd.recurring };
      if (existing) Object.assign(m.incomes.find((x) => x.id === existing.id), rec);
      else m.incomes.push({ id: uid(), ...rec });
      toast(existing ? 'Đã cập nhật' : `Đã thêm thu nhập ${fmt(amount)}`);
    },
    onDelete: existing && (() => {
      snapshot();
      curMonth().incomes = curMonth().incomes.filter((x) => x.id !== existing.id);
      persist(); render(); toast('Đã xoá thu nhập', true);
    }),
  });
}

function installmentDialog(existing) {
  const i = existing || { name: '', amount: '', dueDay: '', paid: 0, total: 12, note: '' };
  openDialog(existing ? 'Sửa khoản góp' : 'Thêm khoản góp', `
    <label class="field"><span>Tên</span><input name="name" value="${esc(i.name)}" required placeholder="vd: Shinhan"></label>
    ${amountField('amount', i.amount, 'Số tiền mỗi kỳ').replace(' autofocus', '')}
    <div class="field-row three">
      <label class="field"><span>Ngày đến hạn</span><input type="number" name="dueDay" min="1" max="31" value="${i.dueDay || ''}"></label>
      <label class="field"><span>Đã trả (kỳ)</span><input type="number" name="paid" min="0" value="${i.paid}" required></label>
      <label class="field"><span>Tổng (kỳ)</span><input type="number" name="total" min="1" value="${i.total}" required></label>
    </div>
    <label class="field"><span>Ghi chú</span><input name="note" value="${esc(i.note)}"></label>`, {
    onSave: (fd) => {
      const amount = parseAmount(fd.amount);
      if (!Number.isFinite(amount)) return 'Số tiền không hợp lệ';
      const rec = { name: fd.name.trim(), amount, dueDay: Number(fd.dueDay) || null, paid: Number(fd.paid) || 0, total: Number(fd.total) || 1, note: fd.note.trim() };
      if (existing) {
        Object.assign(state.data.installments.find((x) => x.id === existing.id), rec);
        // đồng bộ số tiền vào khoản chi chưa trả của tháng đang xem
        curMonth()?.expenses.filter((e) => e.installmentId === existing.id && !e.paid).forEach((e) => (e.amount = amount));
      } else {
        const id = uid();
        state.data.installments.push({ id, ...rec });
        ensureMonth().expenses.push({ id: uid(), name: 'Góp ' + rec.name, amount, category: ESSENTIAL, paid: false, date: null, note: '', recurring: true, installmentId: id });
      }
      toast('Đã lưu khoản góp');
    },
    onDelete: existing && (() => {
      snapshot();
      state.data.installments = state.data.installments.filter((x) => x.id !== existing.id);
      Object.values(state.data.months).forEach((m) => m.expenses.forEach((e) => { if (e.installmentId === existing.id) { delete e.installmentId; e.recurring = false; } }));
      persist(); render(); toast('Đã xoá khoản góp', true);
    }),
  });
}

function bumpInstallment(id, d) {
  const inst = state.data.installments.find((x) => x.id === id);
  if (inst) inst.paid = Math.max(0, Math.min(inst.total, inst.paid + d));
}

// ---------------- Data import/export ----------------
function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function exportCSV() {
  const m = curMonth();
  if (!m) return toast('Tháng này chưa có dữ liệu');
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['Loại', 'Ngày', 'Tên', 'Danh mục/Nguồn', 'Số tiền', 'Trạng thái', 'Ghi chú']];
  m.incomes.forEach((i) => rows.push(['Thu', '', i.name, i.source, i.amount, '', i.note]));
  m.expenses.forEach((e) => rows.push(['Chi', e.date || '', e.name, catName(e.category), e.amount, e.paid ? 'Đã thanh toán' : 'Chưa trả', e.note]));
  download(`thu-chi-${state.month}.csv`, '﻿' + rows.map((r) => r.map(q).join(',')).join('\n'), 'text/csv');
}

// ---------------- Quét bill ----------------
// camera: mở thẳng máy ảnh (ảnh chụp không lưu vào thư viện); pick: chọn ảnh có sẵn (vd. ảnh chụp màn hình chuyển khoản)
function startScan(source = 'camera') {
  if (!getConfig()) {
    toast('Cần bật Đồng bộ Google Drive trước — quét bill dùng chung script đó');
    if (dlg().open) dlg().close();
    state.tab = 'settings'; render();
    return;
  }
  $(source === 'pick' ? '#scan-pick' : '#scan-file').click();
}

async function onScanFile(e) {
  const file = e.target.files[0];
  e.target.value = '';
  const cfg = getConfig();
  if (!file || !cfg) return;
  if (!dlg().open || !$('#sheet-form [data-scan]')) expenseDialog(null, { noFocus: true });
  const form = $('#sheet-form');
  const el = (n) => form.elements.namedItem(n);
  const btns = [...form.querySelectorAll('[data-scan]')];
  const btn = btns[0];
  const status = form.querySelector('.scan-status');
  btns.forEach((b) => { b.disabled = true; });
  status.className = 'scan-status';
  status.textContent = '⏳ Đang đọc bill… (khoảng 3–10 giây)';
  try {
    const r = await scanBill(cfg, file, settings(), todayISO());
    if (!dlg().open || !form.contains(btn)) return; // người dùng đã đóng hộp thoại
    el('amount').value = String(r.amount);
    el('amount').dispatchEvent(new Event('input'));
    el('name').value = r.name;
    if (r.category) { el('category').value = r.category; el('category').dispatchEvent(new Event('change')); }
    if (r.date) el('date').value = r.date;
    el('note').value = [r.merchant && !r.name.toLowerCase().includes(r.merchant.toLowerCase()) ? r.merchant : '', r.note].filter(Boolean).join(' · ');
    const otherMonth = r.date && !r.date.startsWith(state.month);
    status.textContent = '✓ Đã điền từ bill — kiểm tra lại rồi bấm Lưu' + (otherMonth ? ` (bill ngày ${fmtDate(r.date)}, sẽ lưu vào ${monthLabel(state.month).toLowerCase()})` : '');
    status.classList.add(otherMonth ? 'warn-txt' : 'ok-txt');
  } catch (err) {
    status.textContent = '⚠️ ' + (navigator.onLine === false ? 'Cần có mạng để quét bill' : err.message);
    status.classList.add('neg');
  } finally {
    btns.forEach((b) => { b.disabled = false; });
  }
}
$('#scan-file').addEventListener('change', onScanFile);
$('#scan-pick').addEventListener('change', onScanFile);

function scanCard() {
  const cfg = getConfig();
  if (!cfg) return '';
  const info = syncUI.scan;
  if (!info && !syncUI.scanLoading) loadScanInfo();
  const ready = info && info.version >= SCRIPT_VERSION && info.gemini;
  const status = !info ? (syncUI.scanError ? `<span class="neg">Không kiểm tra được: ${esc(syncUI.scanError)}</span>` : 'Đang kiểm tra…')
    : ready ? '✓ Sẵn sàng — trên điện thoại, bấm nút 📷 ở màn hình chính để quét.'
    : [info.version < SCRIPT_VERSION ? `Script đang là phiên bản ${info.version}, cần cập nhật lên ${SCRIPT_VERSION}.` : '',
       !info.gemini ? 'Chưa có khoá Gemini (GEMINI_API_KEY).' : ''].filter(Boolean).join(' ');
  return `<section class="card"><div class="card-head"><h3>📷 Quét bill (Gemini)</h3><span class="badge ${ready ? 'ok' : 'warn'}">${ready ? 'Đã bật' : info ? 'Chưa xong' : '…'}</span></div>
    <p class="small">${status}</p>
    <details class="setup" ${ready ? '' : 'open'}><summary>Cài đặt (làm trên laptop, ~5 phút)</summary>
      <ol>
        <li>Tạo khoá Gemini miễn phí: mở <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">aistudio.google.com/apikey</a> → <b>Create API key</b> → sao chép khoá.</li>
        <li>Mở script đồng bộ trên <a href="https://script.google.com/home" target="_blank" rel="noopener">script.google.com</a> → ⚙ <b>Cài đặt dự án</b> (Project Settings) → kéo xuống <b>Thuộc tính tập lệnh</b> (Script properties) → <b>Thêm</b>: tên <code>GEMINI_API_KEY</code>, giá trị là khoá vừa sao chép → <b>Lưu</b>.</li>
        <li>Quay lại trình soạn thảo (biểu tượng <code>&lt;&gt;</code>), xoá hết mã cũ, dán mã mới <button class="link" data-action="copy-script">Sao chép mã script mới</button> → 💾 Lưu.</li>
        <li><b>Triển khai → Quản lý các lần triển khai</b> (Deploy → Manage deployments) → ✏️ → Phiên bản: <b>Phiên bản mới</b> (New version) → <b>Triển khai</b>. Link giữ nguyên, không cần kết nối lại.</li>
        <li>Nếu Google hỏi cấp quyền thì bấm cho phép (script giờ cần quyền gọi Gemini). Nếu không thấy hỏi: trong trình soạn thảo chọn hàm <code>doGet</code> → <b>Chạy</b> (Run) → cấp quyền.</li>
        <li>Quay lại đây bấm <b>Kiểm tra lại</b>.</li>
      </ol>
    </details>
    <button class="btn" data-action="scan-check">↻ Kiểm tra lại</button>
    <p class="muted small" style="margin-top:10px">Ảnh bill được gửi cho Google Gemini để đọc rồi bỏ đi, app không lưu ảnh. Với gói miễn phí, Google có thể dùng dữ liệu gửi lên để cải thiện sản phẩm — đừng quét giấy tờ nhạy cảm (CCCD, sao kê…).</p>
  </section>`;
}

async function loadScanInfo() {
  const cfg = getConfig();
  if (!cfg) return;
  syncUI.scanLoading = true;
  syncUI.scanError = '';
  try { syncUI.scan = await scanInfo(cfg); }
  catch (e) { syncUI.scan = null; syncUI.scanError = e.message; }
  finally {
    syncUI.scanLoading = false;
    if (state.tab === 'settings' && !dlg().open && !document.activeElement?.matches('input, textarea')) render();
  }
}

$('#import-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const data = migrate(JSON.parse(await file.text()));
    if (!confirm(`Thay toàn bộ dữ liệu hiện tại bằng file "${file.name}" (${Object.keys(data.months).length} tháng)?`)) return;
    snapshot();
    state.data = data;
    persist(); render(); toast('Đã nhập dữ liệu', true);
  } catch (err) { toast('⚠️ ' + err.message); }
});

// ---------------- Events ----------------
const actions = {
  'prev-month': () => { state.month = shiftMonth(state.month, -1); },
  'next-month': () => { state.month = shiftMonth(state.month, 1); },
  'this-month': () => { state.month = monthKeyOf(); },
  'create-month': () => { createMonth(state.data, state.month); persist(); toast(`Đã tạo ${monthLabel(state.month).toLowerCase()}`); },
  'add-expense': () => expenseDialog(),
  'edit-expense': (el) => expenseDialog(curMonth().expenses.find((x) => x.id === el.dataset.id)),
  'toggle-paid': (el) => {
    const e = curMonth().expenses.find((x) => x.id === el.dataset.id);
    e.paid = !e.paid;
    if (e.paid && !e.date) e.date = todayISO();
    if (e.installmentId) bumpInstallment(e.installmentId, e.paid ? 1 : -1);
    persist();
  },
  'add-income': (el) => incomeDialog(null, el.dataset.source),
  'edit-income': (el) => incomeDialog(curMonth().incomes.find((x) => x.id === el.dataset.id)),
  'add-inst': () => installmentDialog(),
  'edit-inst': (el) => installmentDialog(state.data.installments.find((x) => x.id === el.dataset.id)),
  'set-filter': (el) => { state.filter = el.dataset.cat; },
  'filter-cat': (el) => { state.filter = el.dataset.cat; state.tab = 'expenses'; },
  'add-alloc': () => {
    const a = settings().allocations;
    a.push({ id: uid(), name: 'Danh mục mới', pct: 0, color: PALETTE[a.length % PALETTE.length] });
    persist();
  },
  'del-alloc': (el) => {
    const a = settings().allocations.find((x) => x.id === el.dataset.id);
    const used = Object.values(state.data.months).some((m) => m.expenses.some((e) => e.category === a.id));
    if (!confirm(`Xoá danh mục "${a.name}"?${used ? ' Các khoản chi thuộc danh mục này sẽ thành "Chưa phân loại".' : ''}`)) return;
    snapshot();
    settings().allocations = settings().allocations.filter((x) => x.id !== a.id);
    Object.values(state.data.months).forEach((m) => m.expenses.forEach((e) => { if (e.category === a.id) e.category = ''; }));
    persist(); toast('Đã xoá danh mục', true);
  },
  'export-json': () => download(`so-thu-chi-${todayISO()}.json`, JSON.stringify(state.data, null, 2), 'application/json'),
  'import-json': () => $('#import-file').click(),
  'export-csv': exportCSV,
  'delete-month': () => {
    if (!curMonth()) return toast('Tháng này chưa có dữ liệu');
    if (!confirm(`Xoá toàn bộ dữ liệu ${monthLabel(state.month).toLowerCase()}?`)) return;
    snapshot(); delete state.data.months[state.month]; persist(); toast('Đã xoá tháng', true);
  },
  reset: () => {
    if (!confirm(`Xoá TOÀN BỘ dữ liệu (mọi tháng, trả góp, cài đặt)?${getConfig() ? ' Việc xoá sẽ đồng bộ sang mọi máy đã kết nối.' : ''} Nên xuất sao lưu trước.`)) return;
    snapshot(); state.data = seed(); state.month = monthKeyOf(); persist(); toast('Đã xoá toàn bộ dữ liệu', true);
  },
  'sync-now': () => {
    if (!getConfig()) { state.tab = 'settings'; return; }
    sync.syncNow();
  },
  'sync-connect': async () => {
    const url = $('#sync-url').value.trim();
    const token = cleanToken($('#sync-token').value);
    if (!/^https:\/\/script\.google(usercontent)?\.com\/.+/.test(url)) return toast('⚠️ URL phải là link script.google.com/…/exec');
    if (token.length < 8) return toast('⚠️ Mã bí mật quá ngắn');
    toast('Đang kiểm tra kết nối…');
    try {
      await testConnection({ url, token });
    } catch (e) { return toast('⚠️ ' + e.message); }
    setConfig({ url, token });
    toast('✓ Đã kết nối Google Drive');
    render(); renderSyncBadge();
    sync.syncNow();
  },
  'sync-paste': async () => {
    const cfg = readConnectLink($('#sync-paste').value);
    if (!cfg) return toast('⚠️ Link không đúng — cần link có đoạn "#sync=…" gửi từ máy kia');
    toast('Đang kiểm tra kết nối…');
    try { await testConnection(cfg); } catch (e) { return toast('⚠️ ' + e.message); }
    setConfig({ url: cfg.url, token: cfg.token });
    toast('✓ Đã kết nối — đang tải dữ liệu…');
    render(); renderSyncBadge();
    sync.syncNow();
  },
  'sync-share': async () => {
    const link = connectLink(getConfig());
    if (navigator.share) {
      try { await navigator.share({ title: 'Kết nối Sổ Thu Chi', url: link }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(link); toast('Đã sao chép link — gửi sang máy kia rồi mở bằng Chrome'); }
    catch { prompt('Sao chép link này và mở trên máy kia:', link); }
  },
  'sync-disconnect': () => {
    if (!confirm('Ngắt đồng bộ trên máy này? Dữ liệu trên máy và trên Google Drive vẫn giữ nguyên.')) return;
    setConfig(null); syncUI.state = 'off'; syncUI.scan = null; renderSyncBadge(); toast('Đã ngắt đồng bộ');
  },
  'scan-bill': () => startScan(),
  'scan-check': () => { syncUI.scan = null; syncUI.scanError = ''; loadScanInfo(); },
  'copy-script': async () => {
    const code = scriptCode(getConfig()?.token || $('#sync-token')?.value.trim() || syncUI.token);
    try { await navigator.clipboard.writeText(code); toast('Đã sao chép mã script'); }
    catch { toast('Không sao chép được — hãy bôi đen đoạn mã và copy'); }
  },
  undo: () => {
    if (!undoSnapshot) return;
    state.data = JSON.parse(undoSnapshot); undoSnapshot = null; persist();
    $('#toast').classList.remove('show');
  },
};

document.addEventListener('click', (e) => {
  const tabBtn = e.target.closest('#tabs [data-tab], [data-tab-go]');
  if (tabBtn) {
    state.tab = tabBtn.dataset.tab || tabBtn.dataset.tabGo;
    if (state.tab !== 'expenses') state.filter = 'all';
    render(); window.scrollTo({ top: 0 });
    return;
  }
  const el = e.target.closest('[data-action]');
  if (!el || !actions[el.dataset.action]) return;
  const before = state.month + state.tab;
  actions[el.dataset.action](el);
  if (!dlg().open) render();
  if (before !== state.month + state.tab) window.scrollTo({ top: 0 });
});

// Ngân sách: sửa trực tiếp trong bảng
document.addEventListener('change', (e) => {
  const row = e.target.closest('.alloc-row[data-id]');
  if (row) {
    const a = settings().allocations.find((x) => x.id === row.dataset.id);
    const f = e.target.dataset.field;
    if (f === 'pct') a.pct = Math.max(0, Number(e.target.value) || 0) / 100;
    else if (f === 'name') a.name = e.target.value.trim() || a.name;
    else if (f === 'color') a.color = e.target.value;
    else if (f === 'note') a.note = e.target.value.trim();
    persist(); render();
    return;
  }
  if (e.target.id === 'essential-note') {
    settings().essentialNote = e.target.value.trim();
    persist(); render(); toast('Đã lưu chú thích');
    return;
  }
  if (e.target.dataset.sourceNote !== undefined) {
    settings().sourceNotes = { ...(settings().sourceNotes || {}), [e.target.dataset.sourceNote]: e.target.value.trim() };
    persist(); render(); toast('Đã lưu chú thích');
    return;
  }
  if (e.target.id === 'sources-input') {
    const list = [...new Set(e.target.value.split(',').map((s) => s.trim()).filter(Boolean))];
    if (!list.length) return render();
    settings().incomeSources = list;
    if (!list.includes(settings().fixedSource)) settings().fixedSource = list[0];
    persist(); render(); toast('Đã lưu nguồn thu');
  }
  if (e.target.id === 'fixed-source') { settings().fixedSource = e.target.value; persist(); render(); toast('Đã lưu'); }
});

// Phím tắt trên máy tính: N = thêm chi tiêu, ←/→ đổi tháng
document.addEventListener('keydown', (e) => {
  if (dlg().open || e.metaKey || e.ctrlKey || e.altKey || /input|select|textarea/i.test(e.target.tagName)) return;
  if (e.key === 'n' || e.key === 'N') { e.preventDefault(); expenseDialog(); }
  if (e.key === 'ArrowLeft') { state.month = shiftMonth(state.month, -1); render(); }
  if (e.key === 'ArrowRight') { state.month = shiftMonth(state.month, 1); render(); }
});

// Mã bí mật gõ tay → cập nhật đoạn mã script hiển thị
document.addEventListener('input', (e) => {
  if (e.target.id === 'sync-token') {
    syncUI.token = cleanToken(e.target.value);
    const pre = $('#script-code');
    if (pre) pre.textContent = scriptCode(syncUI.token);
  }
});
dlg().addEventListener('close', () => { if (pendingRender) { pendingRender = false; render(); } });

if (!load()) save(state.data);
render();
renderSyncBadge();

// Mở bằng link kết nối (#sync=...) → lưu cấu hình đồng bộ rồi xoá thông tin khỏi thanh địa chỉ
{
  const link = readConnectLink();
  if (link) {
    history.replaceState(null, '', location.pathname + location.search);
    const cur = getConfig();
    if (cur?.url === link.url && cur?.token === link.token) toast('Máy này đã được kết nối');
    else if (confirm('Kết nối máy này với dữ liệu trên Google Drive?\nDữ liệu hiện có trên máy sẽ được gộp chung.')) {
      setConfig({ url: link.url, token: link.token });
      toast('✓ Đã kết nối — đang tải dữ liệu…');
      renderSyncBadge();
      if (state.tab === 'settings') render();
    }
  }
}

// Đồng bộ khi mở app, khi quay lại app, khi có mạng lại, và định kỳ 2 phút lúc đang mở
sync.schedule(200);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') sync.schedule(200); else sync.flush();
});
window.addEventListener('online', () => sync.schedule(200));
setInterval(() => { if (document.visibilityState === 'visible') sync.schedule(0); }, 120000);

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
