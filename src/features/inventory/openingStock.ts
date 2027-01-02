/**
 * Dòng của bảng đếm tồn đầu kỳ trong wizard (Thành duyệt 02/01/2027, design 01-ton-dau-ky.html). Hàm thuần: phiếu thành
 * dòng, lỗi từng ô, dữ liệu gửi đi, ngưỡng tồn đổi. Ô giữ nguyên chữ người dùng gõ, sai thì báo lỗi chứ không chặn gõ.
 */
import type { StockDoc, StockDocLineInput, StockLevel, ThresholdInput } from '@/types/inventory';
import { formatMoneyInput, parseMoney } from '@/utils/price';
import { draftNumber, formatQty, MAX_OPENING_COST, MAX_QTY, minQtySchema, OPENING_COST_REQUIRED, qtyText } from './shared';
import { countSourceOf, type CountSource, type SheetRow } from './stocktakeSheet';

export type OpeningField = 'counted' | 'cost' | 'minQty';

export interface OpeningRow {
  variantId: string;
  sku: string;
  productName: string;
  attributesLabel: string;
  book: number;
  platformStock: number | null;
  countSource: CountSource | null;
  counted: string;
  cost: string;
  minQty: string;
  /** Ngưỡng đang lưu ở BE lúc nạp; `version` gửi kèm khi đặt lại */
  savedMin: { value: number | null; version: number };
  /** Cờ của BE trên dòng đã lưu: đếm > 0 mà chưa có giá vốn (người không xem được giá cũng thấy) */
  costMissing: boolean;
}

const minText = (n: number | null | undefined) => (n === null || n === undefined ? '' : formatQty(n));

export const openingRows = (doc: StockDoc): OpeningRow[] =>
  doc.lines.map((l) => ({
    variantId: l.variantId,
    sku: l.sku,
    productName: l.productName,
    attributesLabel: l.attributesLabel,
    book: l.bookQty ?? 0,
    platformStock: l.platformStock ?? null,
    countSource: l.countSource ?? null,
    counted: l.counted === null || l.counted === undefined ? '' : String(l.counted),
    cost: formatMoneyInput(l.unitCost),
    minQty: minText(l.minQty),
    savedMin: { value: l.minQty ?? null, version: l.reorderVersion ?? 0 },
    costMissing: l.costMissing,
  }));

export const rowFromLevel = (level: StockLevel): OpeningRow => ({
  variantId: level.variantId,
  sku: level.sku,
  productName: level.productName,
  attributesLabel: level.attributesLabel,
  book: level.onHand,
  platformStock: null,
  countSource: null,
  counted: '',
  cost: level.avgCost ? formatMoneyInput(level.avgCost) : '',
  minQty: minText(level.minQty),
  savedMin: { value: level.minQty, version: level.reorderVersion },
  costMissing: false,
});

const parseMin = (text: string) => minQtySchema.safeParse(text);

/** Ngưỡng đang gõ khác ngưỡng đã lưu, kể cả chữ sai */
export const minChanged = (r: OpeningRow): boolean => {
  const parsed = parseMin(r.minQty);
  return !parsed.success || parsed.data !== r.savedMin.value;
};

/**
 * Nạp phiếu mới từ BE mà giữ ngưỡng đang gõ: ngưỡng không lưu cùng nháp nên không có trong phiếu trả về. Ngưỡng ở BE vẫn
 * như lúc nạp thì theo `version` mới (tồn đổi cũng tăng version); bị người khác đổi thì giữ version cũ để BE báo lệch.
 */
export function mergeDoc(doc: StockDoc, prev: readonly OpeningRow[]): OpeningRow[] {
  const typed = new Map(prev.filter(minChanged).map((r) => [r.variantId, r]));
  return openingRows(doc).map((r) => {
    const old = typed.get(r.variantId);
    if (!old) return r;
    return { ...r, minQty: old.minQty, savedMin: r.savedMin.value === old.savedMin.value ? r.savedMin : old.savedMin };
  });
}

/**
 * Sau khi ghi sổ: SKU chưa lưu được ngưỡng (`failed`) giữ chữ đã gõ và nhận version mới nhất để "Lưu lại ngưỡng tồn" ghi
 * được; ngưỡng gõ sai bỏ, hiện ngưỡng đang lưu.
 */
export function postedRows(doc: StockDoc, prev: readonly OpeningRow[], failed: readonly string[]): OpeningRow[] {
  const typed = new Map(prev.map((r) => [r.variantId, r.minQty]));
  return openingRows(doc).map((r) => (failed.includes(r.variantId) ? { ...r, minQty: typed.get(r.variantId) ?? r.minQty } : r));
}

export const toSheetRow = (r: OpeningRow): SheetRow => ({ ...r });

/** Lỗi của một ô. `tried`: đã bấm xác nhận hoặc gửi duyệt, lúc đó ô trống mới là lỗi */
export function cellErrorOf(r: OpeningRow, field: OpeningField, tried: boolean): string | undefined {
  if (field === 'minQty') {
    const parsed = parseMin(r.minQty);
    return parsed.success ? undefined : `${parsed.error.issues[0].message}. Ngưỡng này sẽ không được lưu.`;
  }
  if (field === 'counted') {
    if (!r.counted.trim()) return tried ? 'Nhập số đếm, đếm không thấy thì ghi 0' : undefined;
    const parsed = qtyText(0, MAX_QTY, 'Thực tế').safeParse(r.counted);
    return parsed.success ? undefined : parsed.error.issues[0].message;
  }
  const counted = draftNumber(r.counted);
  if (counted === 0) return undefined;
  const parsed = parseMoney(r.cost);
  if (!parsed.ok) return parsed.error;
  if (parsed.value === null) return tried && counted !== null ? OPENING_COST_REQUIRED : undefined;
  return parsed.value > MAX_OPENING_COST ? `Giá vốn tối đa ${formatMoneyInput(MAX_OPENING_COST)} đồng` : undefined;
}

/** Dữ liệu `PUT`; chỉ gọi khi không còn ô sai. Người không xem được giá vốn thì không gửi giá, BE giữ giá đang lưu */
export const openingLines = (rows: readonly OpeningRow[], withCost: boolean): StockDocLineInput[] =>
  rows.map((r) => {
    const line: StockDocLineInput = { variantId: r.variantId };
    const counted = draftNumber(r.counted);
    if (counted !== null) {
      line.counted = counted;
      line.countSource = countSourceOf(r) ?? 'manual';
    }
    const cost = parseMoney(r.cost);
    // Dòng đếm 0 khoá ô giá vốn: chữ sai gõ trước đó thì bỏ, không thì BE từ chối mà người dùng không sửa được
    if (withCost && cost.ok) line.unitCost = cost.value !== null && cost.value > MAX_OPENING_COST ? null : cost.value;
    return line;
  });

/** Chữ ký phần thuộc phiếu (không gồm ngưỡng tồn), để biết có gì chưa lưu */
export const docSignature = (rows: readonly OpeningRow[], note: string) =>
  JSON.stringify([note.trim(), rows.map((r) => [r.variantId, r.counted.trim(), r.cost.trim(), countSourceOf(r)])]);

/** Ngưỡng gửi kèm lúc ghi sổ: chỉ SKU đổi và gõ đúng */
export const thresholdInputs = (rows: readonly OpeningRow[]): ThresholdInput[] =>
  rows.flatMap((r) => {
    const parsed = parseMin(r.minQty);
    if (!parsed.success || parsed.data === r.savedMin.value) return [];
    return [{ variantId: r.variantId, minQty: parsed.data, version: r.savedMin.version }];
  });

export function openingSummary(rows: readonly OpeningRow[]) {
  const min = rows.map((r) => parseMin(r.minQty));
  return {
    skus: rows.length,
    total: rows.reduce((s, r) => s + (draftNumber(r.counted) ?? 0), 0),
    value: rows.reduce((s, r) => {
      const cost = parseMoney(r.cost);
      return s + (draftNumber(r.counted) ?? 0) * ((cost.ok && cost.value) || 0);
    }, 0),
    withMin: min.filter((m) => m.success && m.data !== null).length,
    badMin: min.filter((m) => !m.success).length,
  };
}
