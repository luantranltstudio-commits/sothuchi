// Lưu trữ cục bộ (localStorage) + cấu hình mặc định.
import { shiftMonth } from './calc.js';

const KEY = 'sothuchi.v1';
export const VERSION = 1;

export const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);

export const PALETTE = ['#2f7d5b', '#3b6fd4', '#c2652a', '#b0408a', '#7a5cc9', '#1f8fa3', '#a68a1f', '#5d6b78'];

export function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return migrate(JSON.parse(raw));
  } catch (e) { console.warn('Không đọc được dữ liệu', e); }
  return null;
}

export function save(data) {
  try { localStorage.setItem(KEY, JSON.stringify(data)); return true; }
  catch (e) { console.warn('Không lưu được', e); return false; }
}

export function migrate(d) {
  if (!d || typeof d !== 'object' || !d.settings || !d.months) throw new Error('File không đúng định dạng');
  d.version = VERSION;
  d.installments ||= [];
  d.deleted ||= {};
  d.settings.incomeSources ||= ['Lương', 'Dạy học', 'Studio', 'Khác'];
  // Chú thích lấy từ ghi chú trong sheet (chỉ điền khi chưa có)
  d.settings.sourceNotes ??= { ...DEFAULT_SOURCE_NOTES };
  d.settings.essentialNote ??= DEFAULT_ESSENTIAL_NOTE;
  for (const a of d.settings.allocations) if (a.note === undefined && DEFAULT_ALLOC_NOTES[a.id]) a.note = DEFAULT_ALLOC_NOTES[a.id];
  return d;
}

export const DEFAULT_ALLOC_NOTES = {
  wealth: 'Tích lũy và đầu tư tài sản dài hạn, hướng đến tự do tài chính.',
  career: 'Nâng cao kiến thức, kỹ năng và năng lực tạo thu nhập.',
  health: 'Đầu tư vào sức khỏe, khả năng phục hồi và hiệu suất làm việc.',
  relation: 'Nuôi dưỡng các mối quan hệ thông qua quà tặng và trải nghiệm chung.',
  enjoy: 'Dành cho sở thích, đam mê và những trải nghiệm mang lại niềm vui.',
  opportunity: 'Dự phòng vốn để nắm bắt các cơ hội đầu tư, kinh doanh hoặc phát triển bất ngờ.',
};
export const DEFAULT_SOURCE_NOTES = {
  'Lương': 'Thu nhập cố định hàng tháng.',
  'Dạy học': 'Theo dõi danh sách học viên.',
  'Studio': 'Theo dõi danh sách Mix & Master.',
  'Khác': 'Theo dõi danh sách bán đồ.',
};
export const DEFAULT_ESSENTIAL_NOTE = 'Khoản bắt buộc hàng tháng (nhà, điện, nước, trả góp, sinh hoạt cơ bản, phần mềm) — trừ vào thu nhập trước khi tính X.';

export function emptyMonth() { return { incomes: [], expenses: [] }; }

/** Tạo tháng mới: chép các khoản "lặp lại hàng tháng" từ tháng gần nhất trước đó. */
export function createMonth(data, key) {
  const prevKey = Object.keys(data.months).filter((k) => k < key).sort().pop();
  const m = emptyMonth();
  if (prevKey) {
    const prev = data.months[prevKey];
    m.incomes = prev.incomes.filter((i) => i.recurring).map((i) => ({ ...i, id: uid() }));
    m.expenses = prev.expenses
      .filter((e) => e.recurring)
      .filter((e) => {
        if (!e.installmentId) return true;
        const inst = data.installments.find((x) => x.id === e.installmentId);
        return inst && inst.paid < inst.total;
      })
      .map((e) => ({ ...e, id: uid(), paid: false, date: null }));
  }
  data.months[key] = m;
  return m;
}

/** Dữ liệu khởi đầu: chỉ có cấu hình mặc định, chưa có tháng nào. */
export function seed() {
  const allocations = [
    { id: 'wealth', name: 'Wealth Building', pct: 0.5 },
    { id: 'career', name: 'Career & Education', pct: 0.15 },
    { id: 'health', name: 'Health & Productivity', pct: 0.1 },
    { id: 'relation', name: 'Relationships', pct: 0.1 },
    { id: 'enjoy', name: 'Personal Enjoyment', pct: 0.1 },
    { id: 'opportunity', name: 'Opportunity Fund', pct: 0.05 },
  ].map((a, i) => ({ ...a, color: PALETTE[i] }));

  return migrate({
    version: VERSION,
    settings: { fixedSource: 'Lương', incomeSources: ['Lương', 'Dạy học', 'Studio', 'Khác'], allocations },
    installments: [],
    months: {},
  });
}

export { shiftMonth };
