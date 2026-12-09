/**
 * Form phí sàn và thuế của thiết lập ban đầu (onboarding bán được, đợt 09/12/2026). Hàm thuần: điền sẵn từ biểu phí mẫu,
 * đọc chữ trong ô thành `payload` của `POST /finance/configs/quick` (Documents/21 §21.4), dòng tổng phí, so với mẫu.
 * Ô % là chữ ("14", "0,5"); ô tiền là chữ kiểu vi-VN ("3.000") đọc bằng `parseMoney`.
 */
import { formatMoneyInput, parseMoney } from '@/utils/price';

/** Bốn ô phí % theo `PAYLOAD_SCHEMAS.fee` của BE (`finance/finance/domain/config-version.ts`) */
export const FEE_PCT_KEYS = ['fixedPct', 'transactionPct', 'servicePct', 'optionalPct'] as const;
/** Ô tiền: phí mỗi món, phí khi hàng hoàn, bậc và đuôi làm tròn giá */
export const FEE_MONEY_KEYS = ['perItemFee', 'returnFee', 'roundStep', 'roundEnding'] as const;
export type FeeKey = (typeof FEE_PCT_KEYS)[number] | (typeof FEE_MONEY_KEYS)[number];
export type FeeFormValues = Record<FeeKey, string>;
export type FeeFormErrors = Partial<Record<FeeKey, string>>;

/** Bậc làm tròn mặc định của BE khi bản lưu không có (`DEFAULT_ROUND_STEP`) */
export const DEFAULT_ROUND_STEP = 1000;

/** Biểu phí mẫu của nền tảng (`GET /finance/fee-templates`, §21.6) */
export interface FeeTemplate {
  id: string;
  platform: string;
  shopType: string;
  shopTypeLabel: string;
  payload: Record<string, unknown>;
  effectiveFrom: string;
  note: string | null;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const pctText = (v: number | null) => (v === null ? '' : String(v).replace('.', ','));

/**
 * Giá trị ô từ một `payload` phí (mẫu hoặc bản đang áp dụng). Không có payload thì form trống (sàn chưa có mẫu); ô làm
 * tròn vắng thì lấy mặc định của BE (bậc 1.000, đuôi 0). Số 0 hiện là "0".
 */
export function feeFormFrom(payload: Record<string, unknown> | null | undefined): FeeFormValues {
  const p = payload ?? {};
  const has = Boolean(payload);
  const money = (k: FeeKey, fallback: number | null) => formatMoneyInput(num(p[k]) ?? (has ? fallback : null));
  return {
    fixedPct: pctText(num(p.fixedPct)),
    transactionPct: pctText(num(p.transactionPct)),
    servicePct: pctText(num(p.servicePct)),
    optionalPct: pctText(num(p.optionalPct)),
    perItemFee: money('perItemFee', 0),
    returnFee: money('returnFee', 0),
    roundStep: formatMoneyInput(num(p.roundStep) ?? DEFAULT_ROUND_STEP),
    roundEnding: formatMoneyInput(num(p.roundEnding) ?? 0),
  };
}

/** Đọc một ô %: "14", "0,5", "0.5"; trống là null. Lỗi theo `lifecycleShared.ts` (0–100%, tối đa hai số lẻ) */
export function parsePct(raw: string): { ok: true; value: number | null } | { ok: false; error: string } {
  const t = raw.trim().replace(',', '.');
  if (!t) return { ok: true, value: null };
  if (!/^\d+(\.\d+)?$/.test(t)) return { ok: false, error: 'Nhập số hợp lệ' };
  const value = Number(t);
  if (value > 100) return { ok: false, error: 'Từ 0 đến 100%' };
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return { ok: false, error: 'Tối đa hai chữ số thập phân' };
  return { ok: true, value };
}

const LABELS: Record<FeeKey, string> = {
  fixedPct: 'phí hoa hồng',
  transactionPct: 'phí thanh toán',
  servicePct: 'phí dịch vụ',
  optionalPct: 'phí tham gia chương trình',
  perItemFee: 'phí cố định mỗi món',
  returnFee: 'phí khi hàng hoàn',
  roundStep: 'bậc làm tròn giá',
  roundEnding: 'đuôi giá',
};

/**
 * `payload` cho `POST /finance/configs/quick {kind:'fee'}`, hoặc lỗi từng ô. Mọi ô bắt buộc. Trường form không có (vd
 * `categoryRates` của mẫu) giữ nguyên từ `base` để không làm mất hoa hồng theo category.
 */
export function feePayload(
  values: FeeFormValues,
  base?: Record<string, unknown> | null,
): { ok: true; payload: Record<string, unknown> } | { ok: false; errors: FeeFormErrors } {
  const errors: FeeFormErrors = {};
  const out: Record<string, unknown> = { ...(base ?? {}) };
  for (const k of FEE_PCT_KEYS) {
    const r = parsePct(values[k]);
    if (!r.ok) errors[k] = r.error;
    else if (r.value === null) errors[k] = `Nhập ${LABELS[k]}`;
    else out[k] = r.value;
  }
  for (const k of FEE_MONEY_KEYS) {
    const r = parseMoney(values[k]);
    if (!r.ok) errors[k] = r.error;
    else if (r.value === null) errors[k] = `Nhập ${LABELS[k]}`;
    else out[k] = r.value;
  }
  if (!errors.roundStep && out.roundStep === 0) errors.roundStep = 'Bậc làm tròn giá ít nhất 1 đồng';
  if (!errors.roundStep && !errors.roundEnding && (out.roundEnding as number) >= (out.roundStep as number)) {
    errors.roundEnding = 'Đuôi giá phải nhỏ hơn bậc làm tròn';
  }
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, payload: out };
}

/**
 * Dòng "Tổng phí sàn": cộng bốn ô % (như `feePctOf` của BE) và phí mỗi món. Ô trống hoặc sai tính là 0 để dòng vẫn
 * hiện khi đang gõ.
 */
export function feeTotal(values: FeeFormValues): { pct: number; perItem: number } {
  const pct = FEE_PCT_KEYS.reduce((sum, k) => {
    const r = parsePct(values[k]);
    return sum + (r.ok && r.value !== null ? Math.round(r.value * 100) : 0);
  }, 0);
  const item = parseMoney(values.perItemFee);
  return { pct: pct / 100, perItem: item.ok && item.value !== null ? item.value : 0 };
}

/** Chữ của dòng tổng: "20% + 3.000 đ/món"; không có phí mỗi món thì chỉ phần % */
export function feeTotalText(values: FeeFormValues): string {
  const t = feeTotal(values);
  const pct = `${String(t.pct).replace('.', ',')}%`;
  return t.perItem > 0 ? `${pct} + ${formatMoneyInput(t.perItem)} đ/món` : pct;
}

/** Form đã khác số của mẫu đang chọn (để hỏi trước khi điền mẫu khác đè lên). So theo số đã đọc, không theo chữ */
export function feeEditedFrom(values: FeeFormValues, template: FeeFormValues): boolean {
  const same = (a: string, b: string, money: boolean) => {
    if (money) {
      const x = parseMoney(a);
      const y = parseMoney(b);
      return x.ok && y.ok ? x.value === y.value : a.trim() === b.trim();
    }
    const x = parsePct(a);
    const y = parsePct(b);
    return x.ok && y.ok ? x.value === y.value : a.trim() === b.trim();
  };
  return (
    FEE_PCT_KEYS.some((k) => !same(values[k], template[k], false)) ||
    FEE_MONEY_KEYS.some((k) => !same(values[k], template[k], true))
  );
}

/** Hai payload phí cùng nội dung (bản đang áp dụng trùng form thì không lưu lại, tránh sinh phiên bản mới) */
export function samePayload(a: Record<string, unknown> | null | undefined, b: Record<string, unknown>): boolean {
  if (!a) return false;
  return [...FEE_PCT_KEYS, ...FEE_MONEY_KEYS].every((k) => {
    const x = num(a[k]) ?? (k === 'roundStep' ? DEFAULT_ROUND_STEP : 0);
    const y = num(b[k]) ?? (k === 'roundStep' ? DEFAULT_ROUND_STEP : 0);
    return x === y;
  });
}

// ===== Thuế (bước 1) =====

export type TaxRegime = 'company' | 'household' | 'individual';
export interface TaxFormValues {
  regime: TaxRegime | '';
  vatPct: string;
  pitPct: string;
  outputVatPct: string;
}
export type TaxFormErrors = Partial<Record<keyof TaxFormValues, string>>;

/** Ô thuế hiện theo loại hình (dot-09-12 #2): doanh nghiệp chỉ thuế suất GTGT đầu ra; hộ, cá nhân hai ô sàn khấu trừ */
export const taxFieldsOf = (regime: TaxRegime | ''): ('vatPct' | 'pitPct' | 'outputVatPct')[] =>
  regime === 'company' ? ['outputVatPct'] : regime ? ['vatPct', 'pitPct'] : [];

/** Giá trị ô từ bản đang áp dụng; chưa có thì trống (không có số mặc định của nền tảng) */
export function taxFormFrom(
  regime: Record<string, unknown> | null | undefined,
  rules: Record<string, unknown> | null | undefined,
): TaxFormValues {
  const r = regime?.regime;
  return {
    regime: r === 'company' || r === 'household' || r === 'individual' ? r : '',
    vatPct: pctText(num(rules?.vatPct)),
    pitPct: pctText(num(rules?.pitPct)),
    outputVatPct: pctText(num(rules?.outputVatPct)),
  };
}

const TAX_LABELS = { vatPct: 'thuế GTGT sàn khấu trừ', pitPct: 'thuế TNCN sàn khấu trừ', outputVatPct: 'thuế suất GTGT đầu ra' };

/**
 * Hai payload cho `quick` (`tax_regime`, `tax_rules`). BE ép `tax_rules` đủ bốn trường (strictObject): ô bị ẩn theo loại
 * hình gửi 0; ngưỡng doanh thu năm giữ của bản đang áp dụng, chưa có thì rỗng (sửa sau ở Tài chính).
 */
export function taxPayloads(
  values: TaxFormValues,
  currentRules?: Record<string, unknown> | null,
):
  | { ok: true; regime: { regime: TaxRegime }; rules: { vatPct: number; pitPct: number; outputVatPct: number; milestones: number[] } }
  | { ok: false; errors: TaxFormErrors } {
  const errors: TaxFormErrors = {};
  if (!values.regime) return { ok: false, errors: { regime: 'Chọn loại hình kinh doanh' } };
  const shown = taxFieldsOf(values.regime);
  const rules = { vatPct: 0, pitPct: 0, outputVatPct: 0 };
  for (const k of shown) {
    const r = parsePct(values[k]);
    if (!r.ok) errors[k] = r.error;
    else if (r.value === null) errors[k] = `Nhập ${TAX_LABELS[k]}`;
    else rules[k] = r.value;
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  const m = currentRules?.milestones;
  const milestones = Array.isArray(m) ? m.filter((x): x is number => typeof x === 'number') : [];
  return { ok: true, regime: { regime: values.regime }, rules: { ...rules, milestones } };
}
