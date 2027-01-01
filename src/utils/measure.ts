/**
 * Ô cân nặng (g), kích thước gói (cm) của SKU. DB và API giữ gram, milimét (commerio-backend#434, Documents/21 §17.5); người
 * bán nhập cạnh bằng cm như trên sàn nên chỉ tệp này đổi đơn vị. Không bỏ dấu chấm, phẩy như ô giá: "0,25" (kg) mà ghép
 * thành 25 g là sai lặng lẽ. Cạnh nhận một số lẻ ("12,5" cm là 125 mm).
 */
export const WEIGHT_MAX_G = 50_000;
export const EDGE_MAX_MM = 2_000;

export type MeasureField = 'weightG' | 'lengthMm' | 'widthMm' | 'heightMm';

const RULES: Record<MeasureField, { max: number; notNumber: string; tooBig: string }> = {
  weightG: { max: WEIGHT_MAX_G, notNumber: 'Nhập số gam nguyên, vd 250', tooBig: 'Cân nặng tối đa 50 kg' },
  lengthMm: { max: EDGE_MAX_MM, notNumber: 'Nhập số cm, vd 30 hoặc 12,5', tooBig: 'Chiều dài tối đa 200 cm' },
  widthMm: { max: EDGE_MAX_MM, notNumber: 'Nhập số cm, vd 30 hoặc 12,5', tooBig: 'Chiều rộng tối đa 200 cm' },
  heightMm: { max: EDGE_MAX_MM, notNumber: 'Nhập số cm, vd 30 hoặc 12,5', tooBig: 'Chiều cao tối đa 200 cm' },
};

export const isMeasureField = (key: string): key is MeasureField => key in RULES;

/** Đọc chữ trong ô ra gram hoặc milimét; ô trống là chưa có (null) */
export function parseMeasure(field: MeasureField, raw: string): { ok: true; value: number | null } | { ok: false; error: string } {
  const text = raw.trim();
  if (!text) return { ok: true, value: null };
  const rule = RULES[field];
  const weight = field === 'weightG';
  if (!(weight ? /^\d+$/ : /^\d+([.,]\d)?$/).test(text)) return { ok: false, error: rule.notNumber };
  const value = weight ? Number(text) : Math.round(Number(text.replace(',', '.')) * 10);
  if (value === 0) return { ok: false, error: weight ? 'Nhập số nguyên lớn hơn 0' : 'Nhập số lớn hơn 0' };
  if (value > rule.max) return { ok: false, error: rule.tooBig };
  return { ok: true, value };
}

/** Chữ điền sẵn vào ô từ số đã lưu: 125 mm là "12,5"; trường khác giữ nguyên số */
export const measureText = (field: string, value: number | null | undefined) =>
  value === null || value === undefined ? '' : isMeasureField(field) && field !== 'weightG' ? String(value / 10).replace('.', ',') : String(value);

/** Số để hiện: gram có ngăn nghìn, cạnh ra cm */
export const showMeasure = (field: MeasureField, value: number) => (field === 'weightG' ? value : value / 10).toLocaleString('vi-VN', { maximumFractionDigits: 1 });

/** "200 g · 30 × 20 × 2,5 cm"; phần chưa có là gạch ngang */
export function packageText(v: Record<MeasureField, number | null>): string {
  const sides = [v.lengthMm, v.widthMm, v.heightMm];
  const dims = sides.some((x) => x === null) ? '— cm' : `${sides.map((x) => showMeasure('lengthMm', x!)).join(' × ')} cm`;
  return `${v.weightG === null ? '—' : showMeasure('weightG', v.weightG)} g · ${dims}`;
}

/** Số lớn hiếm gặp với hàng bán lẻ, thường do nhầm đơn vị. Chỉ nhắc kiểm lại, vẫn cho lưu */
export function measureWarning(field: MeasureField, value: number | null): string | null {
  if (value === null) return null;
  if (field === 'weightG') return value >= 5_000 ? `Kiểm lại: gói nặng ${(value / 1000).toLocaleString('vi-VN')} kg` : null;
  return value >= 1_000 ? `Kiểm lại: cạnh dài ${showMeasure(field, value)} cm` : null;
}
