// Các hàm tính toán — bám theo công thức trong sheet "THÁNG 11 (MAIN)".
// Giữ file này thuần (không đụng DOM) để dễ mở rộng / test sau này.

export const ESSENTIAL = 'essential'; // id danh mục "Chi phí thiết yếu"

const sum = (arr, f = (x) => x.amount || 0) => arr.reduce((s, x) => s + (Number(f(x)) || 0), 0);

/**
 * Tóm tắt một tháng.
 * Sheet tương ứng:
 *  - Tổng thu nhập            J22 = SUM(J12:J18)
 *  - Chi thiết yếu (hạn mức)  SUM(D12:D19)
 *  - Thiết yếu đã trả         E5  = SUMIFS(D12:D19, E12:E19, "Đã thanh toán")
 *  - Thu nhập khả dụng X      H25 = (Lương - thiết yếu) + SUMIF(nguồn <> "Lương")
 *  - Hụt thiết yếu            IF(Lương < thiết yếu, thiết yếu - Lương, 0)
 *  - Ngân sách danh mục       J28 = X * %
 *  - Đã chi danh mục          K28 = SUMIFS(số tiền, danh mục, "Đã thanh toán")
 *  - Dòng tiền ròng           E8  = Tổng thu - tổng đã thanh toán
 *  - Tỷ lệ tích luỹ           (Tổng thu - đã tiêu) / Tổng thu
 */
export function summarize(month, settings) {
  const incomes = month?.incomes || [];
  const expenses = month?.expenses || [];
  const fixedSource = settings.fixedSource;

  const totalIncome = sum(incomes);
  const fixedIncome = sum(incomes.filter((i) => i.source === fixedSource));
  const variableIncome = totalIncome - fixedIncome;
  const variablePct = totalIncome > 0 ? variableIncome / totalIncome : 0;

  const essentials = expenses.filter((e) => e.category === ESSENTIAL);
  const essentialLimit = sum(essentials);
  const essentialPaid = sum(essentials.filter((e) => e.paid));
  const essentialLeft = essentialLimit - essentialPaid;
  const essentialShortfall = Math.max(0, essentialLimit - fixedIncome);

  const X = fixedIncome - essentialLimit + variableIncome;

  const totalPaid = sum(expenses.filter((e) => e.paid));
  const totalPending = sum(expenses.filter((e) => !e.paid));
  const net = totalIncome - totalPaid;
  const savingsRate = totalIncome > 0 ? net / totalIncome : 0;

  const known = new Set([ESSENTIAL, ...settings.allocations.map((a) => a.id)]);
  const categories = settings.allocations.map((a) => {
    const budget = X * (a.pct || 0);
    const spent = sum(expenses.filter((e) => e.paid && e.category === a.id));
    return { ...a, budget, spent, remaining: budget - spent, ratio: budget > 0 ? spent / budget : spent > 0 ? Infinity : 0 };
  });
  const pctTotal = settings.allocations.reduce((s, a) => s + (a.pct || 0), 0);
  const allocated = sum(categories, (c) => c.budget);
  const uncategorized = expenses.filter((e) => !known.has(e.category));
  const uncategorizedPaid = sum(uncategorized.filter((e) => e.paid));

  const bySource = {};
  for (const i of incomes) bySource[i.source] = (bySource[i.source] || 0) + (i.amount || 0);

  return {
    totalIncome, fixedIncome, variableIncome, variablePct,
    essentialLimit, essentialPaid, essentialLeft, essentialShortfall,
    X, allocated, pctTotal, pctOk: Math.round(pctTotal * 10000) === 10000,
    totalPaid, totalPending, net, savingsRate,
    categories, uncategorized, uncategorizedPaid, bySource,
  };
}

// ---------- Định dạng & nhập số tiền ----------

const nf = new Intl.NumberFormat('vi-VN');
export const fmt = (n) => (Number.isFinite(n) ? nf.format(Math.round(n)) : '0') + ' ₫';
export const fmtShort = (n) => {
  const a = Math.abs(n), s = n < 0 ? '-' : '';
  if (a >= 1e9) return s + trim(a / 1e9) + ' tỷ';
  if (a >= 1e6) return s + trim(a / 1e6) + 'tr';
  if (a >= 1e3) return s + trim(a / 1e3) + 'k';
  return s + a;
};
const trim = (v) => (Math.round(v * 10) / 10).toString().replace('.', ',');
export const pct = (r, d = 0) => (Number.isFinite(r) ? (r * 100).toFixed(d).replace('.', ',') : '∞') + '%';

/**
 * Cho phép gõ nhanh: "500k", "1tr2", "1.5tr", "2m", "1,500,000", "2500000".
 * Trả về NaN nếu không hiểu.
 */
export function parseAmount(input) {
  if (typeof input === 'number') return input;
  let s = String(input ?? '').trim().toLowerCase().replace(/\s|₫|đ|vnd/g, '');
  if (!s) return NaN;
  const m = s.match(/^(\d+(?:[.,]\d+)?)(tr|m|k|n|ng|nghìn|ngàn|ty|tỷ|b)(\d+)?$/);
  if (m) {
    const unit = /^(k|n|ng|nghìn|ngàn)$/.test(m[2]) ? 1e3 : /^(ty|tỷ|b)$/.test(m[2]) ? 1e9 : 1e6;
    let v = parseFloat(m[1].replace(',', '.')) * unit;
    if (m[3]) v += parseFloat('0.' + m[3]) * unit;
    return Math.round(v);
  }
  const digits = s.replace(/[.,]/g, '');
  return /^\d+$/.test(digits) ? parseInt(digits, 10) : NaN;
}

// ---------- Tháng ----------

export const monthKeyOf = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
export function shiftMonth(key, delta) {
  const [y, m] = key.split('-').map(Number);
  return monthKeyOf(new Date(y, m - 1 + delta, 1));
}
export const monthLabel = (key) => {
  const [y, m] = key.split('-');
  return `Tháng ${Number(m)}/${y}`;
};
export const todayISO = () => {
  const d = new Date();
  return `${monthKeyOf(d)}-${String(d.getDate()).padStart(2, '0')}`;
};
