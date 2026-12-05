// Quét bill bằng Gemini (qua Google Apps Script của chủ app).
// Câu lệnh cho AI nằm ở đây → chỉnh được mà không cần cập nhật lại script.
import { call, SCRIPT_VERSION } from './sync.js';
import { ESSENTIAL } from './calc.js';

/** Thu nhỏ ảnh (cạnh dài tối đa 1600px, JPEG) để gửi nhanh, trả về base64. */
export async function prepareImage(file) {
  const bmp = await createImageBitmap(file);
  const s = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * s);
  c.height = Math.round(bmp.height * s);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.82));
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result).split(',')[1]);
    fr.onerror = () => reject(new Error('Không đọc được ảnh'));
    fr.readAsDataURL(blob);
  });
}

function categoriesOf(settings) {
  return [
    { id: ESSENTIAL, name: 'Thiết yếu', note: settings.essentialNote || '' },
    ...settings.allocations.map((a) => ({ id: a.id, name: a.name, note: a.note || '' })),
  ];
}

export function buildPrompt(settings, today) {
  const cats = categoriesOf(settings).map((c) => `- ${c.id}: ${c.name}${c.note ? ' — ' + c.note : ''}`).join('\n');
  return `Bạn là trợ lý nhập chi tiêu cá nhân (người dùng ở Việt Nam). Đọc ảnh: hoá đơn, biên lai, bill nhiệt, hoá đơn điện/nước, hoặc ảnh chụp màn hình chuyển khoản (ngân hàng, MoMo, ZaloPay…). Trả về JSON:
- ok: false nếu ảnh không phải hoá đơn/giao dịch hoặc không đọc được số tiền; còn lại true.
- amount: tổng số tiền THỰC TRẢ, số nguyên VND, không dấu phân cách. Ưu tiên dòng "Tổng cộng", "Tổng thanh toán", "Thanh toán", "Khách phải trả", "Total"; đã trừ giảm giá, đã gồm VAT/phí. Với chuyển khoản: số tiền đã chuyển. Lưu ý "1.250.000" = 1250000; "125,000đ" = 125000.
- name: tên khoản chi ngắn gọn tiếng Việt, tối đa 40 ký tự, kiểu "Ăn trưa – Phở Thìn", "Tiền điện T11", "Grab đi Q1". Với chuyển khoản: dùng nội dung chuyển khoản hoặc tên người nhận.
- merchant: tên cửa hàng / người nhận ("" nếu không có).
- date: ngày giao dịch dạng YYYY-MM-DD ("" nếu không thấy). Hôm nay là ${today}; bill ghi ngày kiểu Việt Nam (ngày/tháng/năm).
- category: chọn đúng 1 id phù hợp nhất trong danh sách dưới, dựa vào chú thích. Khoản bắt buộc hàng tháng (điện, nước, nhà, internet, trả góp, ăn uống sinh hoạt cơ bản) → "${ESSENTIAL}". Không chắc thì chọn gần nhất.
${cats}
- note: tóm tắt món/dịch vụ chính, tối đa 80 ký tự ("" nếu không cần).`;
}

export function buildSchema(settings) {
  return {
    type: 'OBJECT',
    properties: {
      ok: { type: 'BOOLEAN' },
      amount: { type: 'NUMBER' },
      name: { type: 'STRING' },
      merchant: { type: 'STRING' },
      date: { type: 'STRING' },
      category: { type: 'STRING', enum: categoriesOf(settings).map((c) => c.id) },
      note: { type: 'STRING' },
    },
    required: ['ok', 'amount', 'name', 'merchant', 'date', 'category', 'note'],
  };
}

/** 125000 | "125000" | "1.250.000" | "125,000đ" | "125000.0" → số nguyên VND */
function toVnd(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v) : 0;
  const s = String(v ?? '').trim();
  if (/^\d+[.,]\d{1,2}$/.test(s)) return Math.round(parseFloat(s.replace(',', '.'))); // phần thập phân
  const digits = s.replace(/\D/g, '');
  return digits ? parseInt(digits, 10) : 0;
}

/** Làm sạch kết quả AI trả về. */
export function normalizeResult(raw, settings) {
  let r = raw;
  if (typeof r === 'string') {
    try { r = JSON.parse(r.replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch { throw new Error('AI trả kết quả không đọc được, thử chụp lại'); }
  }
  const amount = toVnd(r.amount);
  if (r.ok === false || amount <= 0) throw new Error('Không đọc được số tiền trên ảnh — thử chụp rõ hơn, đủ dòng "Tổng cộng"');
  const ids = new Set(categoriesOf(settings).map((c) => c.id));
  const date = /^\d{4}-\d{2}-\d{2}$/.test(r.date || '') ? r.date : '';
  return {
    amount,
    name: String(r.name || r.merchant || 'Chi tiêu').trim().slice(0, 60),
    merchant: String(r.merchant || '').trim(),
    date,
    category: ids.has(r.category) ? r.category : '',
    note: String(r.note || '').trim().slice(0, 120),
  };
}

export async function scanBill(cfg, file, settings, today) {
  const image = await prepareImage(file);
  let res;
  try {
    res = await call(cfg, { action: 'gemini', prompt: buildPrompt(settings, today), image, mime: 'image/jpeg', schema: buildSchema(settings) });
  } catch (e) {
    if (/Lệnh không hợp lệ/.test(e.message)) throw new Error(`Script Google đang là bản cũ — vào Cài đặt → Quét bill để cập nhật lên phiên bản ${SCRIPT_VERSION}`);
    throw e;
  }
  return normalizeResult(res.text, settings);
}

export async function scanInfo(cfg) {
  try {
    const r = await call(cfg, { action: 'info' });
    return { version: r.version || 1, gemini: !!r.gemini };
  } catch (e) {
    if (/Lệnh không hợp lệ/.test(e.message)) return { version: 1, gemini: false };
    throw e;
  }
}
