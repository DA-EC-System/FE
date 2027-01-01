import { MAX_QTY, formatQty, qtyText } from '@/features/inventory/shared';
import type { GoodsReceiptLine } from '@/types/purchasing';

/**
 * Phép tính của bảng kiểm đếm phiếu nhập kho (Thành chốt 02/01/2027, Documents/25 mục 4.1). Người dùng nhập tổng Hàng
 * lỗi và phần trả ngay; SL đạt tự tính tới khi gõ số khác. API vẫn nhận bốn số: báo giao, đạt, lỗi giữ lại, trả ngay.
 */

/** Chữ trong các ô của một dòng. `accepted` rỗng: SL đạt tự tính */
export interface CountDraft {
  announced: string;
  /** Tổng hàng lỗi, gồm phần trả ngay */
  defect: string;
  returnedOnSpot: string;
  accepted: string;
}

export type CountKey = keyof CountDraft;

export const COUNT_LABELS: Record<CountKey, string> = {
  announced: 'SL NCC giao',
  defect: 'Hàng lỗi',
  returnedOnSpot: 'Trả ngay',
  accepted: 'SL đạt',
};

/** Mọi số của một dòng; null khi ô gõ sai hoặc số suy ra từ ô gõ sai */
export interface RowCount {
  announced: number | null;
  defect: number | null;
  returnedOnSpot: number | null;
  /** Giữ lại = lỗi − trả ngay */
  kept: number | null;
  accepted: number | null;
  /** SL đạt tự tính = giao − lỗi */
  auto: number | null;
  /** SL đạt do người dùng gõ */
  hand: boolean;
  /** Thiếu = giao − lỗi − đạt */
  short: number | null;
  /** Chưa có trên phiếu giao lần này, NCC còn giao sau; chỉ để xem */
  later: number | null;
  /** Giao dư: SL NCC giao lớn nhất nhận được và số dư; null khi không dư */
  max: number | null;
  over: number | null;
  /** Có hàng lỗi hoặc thiếu thì phải ghi lý do */
  needsReason: boolean;
  errors: Partial<Record<CountKey, string>>;
}

type Read = { value: number | null; error?: string };

function read(key: CountKey, text: string): Read {
  const parsed = qtyText(0, MAX_QTY, COUNT_LABELS[key]).safeParse(text);
  return parsed.success ? { value: parsed.data } : { value: null, error: parsed.error.issues[0]?.message };
}
/** Ô trống tính là 0 */
const readOrZero = (key: CountKey, text: string): Read => (text.trim() ? read(key, text) : { value: 0 });

export function countRow(l: CountDraft & { outstanding: number }): RowCount {
  const errors: RowCount['errors'] = {};
  const announced = read('announced', l.announced);
  const defect = readOrZero('defect', l.defect);
  const returned = readOrZero('returnedOnSpot', l.returnedOnSpot);

  if (announced.error) errors.announced = announced.error;
  if (defect.error) errors.defect = defect.error;
  else if (announced.value !== null && defect.value! > announced.value) errors.defect = `Không được quá SL NCC giao (${formatQty(announced.value)})`;
  if (returned.error) errors.returnedOnSpot = returned.error;
  else if (defect.value !== null && returned.value! > defect.value) errors.returnedOnSpot = `Không được quá Hàng lỗi (${formatQty(defect.value)})`;

  const kept = errors.defect || errors.returnedOnSpot ? null : defect.value! - returned.value!;
  const auto = errors.announced || errors.defect ? null : announced.value! - defect.value!;
  const hand = Boolean(l.accepted.trim());
  const typed: Read = hand ? read('accepted', l.accepted) : { value: auto };
  let accepted = typed.value;
  if (typed.error) errors.accepted = typed.error;
  else if (hand && auto !== null && accepted! > auto) errors.accepted = `Không được quá ${formatQty(auto)} (SL NCC giao trừ Hàng lỗi)`;

  // Ràng buộc của BE: đạt + lỗi giữ lại không vượt số còn phải nhận
  let max: number | null = null;
  let over: number | null = null;
  if (!errors.accepted && accepted !== null && kept !== null && accepted + kept > l.outstanding) {
    const extra = accepted + kept - l.outstanding;
    if (hand) errors.accepted = `Nhận dư ${formatQty(extra)}: phiếu chỉ nhận được ${formatQty(l.outstanding)}`;
    else {
      over = extra;
      max = l.outstanding + returned.value!;
      errors.announced = `Giao dư ${formatQty(extra)}, tối đa ${formatQty(max)}.`;
      accepted = null;
    }
  }
  if (errors.accepted) accepted = null;

  const short = accepted !== null && auto !== null ? auto - accepted : null;
  return {
    announced: announced.value,
    defect: defect.value,
    returnedOnSpot: returned.value,
    kept,
    accepted,
    auto,
    hand,
    short,
    later: announced.value === null ? null : Math.max(0, l.outstanding - announced.value),
    max,
    over,
    needsReason: (defect.value ?? 0) > 0 || (short ?? 0) > 0,
    errors,
  };
}

/** SL đạt vừa gõ: trống hoặc đúng số tự tính thì về tự tính (''), để số còn chạy theo SL NCC giao và Hàng lỗi */
export function normalizeAccepted(l: CountDraft & { outstanding: number }): string {
  if (!l.accepted.trim()) return '';
  const typed = read('accepted', l.accepted).value;
  return typed !== null && typed === countRow({ ...l, accepted: '' }).auto ? '' : l.accepted;
}

type SavedCount = Pick<GoodsReceiptLine, 'announced' | 'accepted' | 'defectKept' | 'returnedOnSpot'>;

/** Mở lại phiếu đã lưu: SL đạt là số gõ tay chỉ khi khác SL NCC giao − Hàng lỗi */
export function toCountDraft(l: SavedCount): CountDraft {
  const defect = l.defectKept + l.returnedOnSpot;
  return {
    announced: String(l.announced),
    defect: String(defect),
    returnedOnSpot: String(l.returnedOnSpot),
    accepted: l.accepted === l.announced - defect ? '' : String(l.accepted),
  };
}

/** Phiếu chỉ xem: lấy số BE trả. Phiếu đã nhập kho thì "còn phải nhận" đã trừ chính phiếu này nên không so với nó */
export function savedCount(l: SavedCount & Pick<GoodsReceiptLine, 'outstanding' | 'short'>): RowCount {
  const defect = l.defectKept + l.returnedOnSpot;
  return {
    announced: l.announced,
    defect,
    returnedOnSpot: l.returnedOnSpot,
    kept: l.defectKept,
    accepted: l.accepted,
    auto: l.announced - defect,
    hand: false,
    short: l.short,
    later: Math.max(0, l.outstanding - l.announced),
    max: null,
    over: null,
    needsReason: defect > 0 || l.short > 0,
    errors: {},
  };
}

/** Số trả ngay của một dòng trước khi chuyển sang Kiểm sau; `moved` là số chuyển sang Giữ lại */
export interface MovedReturn {
  lineId: string;
  returnedOnSpot: string;
  moved: number;
}

/** Người giao đã đi nên không trả tại chỗ được: các dòng có số trả ngay, để chuyển sang Giữ lại và trả về khi chọn nhầm */
export function lockReturns(lines: readonly (Pick<CountDraft, 'defect' | 'returnedOnSpot'> & { lineId: string })[]): MovedReturn[] {
  return lines.flatMap((l) => {
    const returned = readOrZero('returnedOnSpot', l.returnedOnSpot).value ?? 0;
    const defect = readOrZero('defect', l.defect).value ?? 0;
    return returned > 0 ? [{ lineId: l.lineId, returnedOnSpot: l.returnedOnSpot, moved: Math.min(returned, defect) }] : [];
  });
}

/** Chọn lại Kiểm cùng người giao: các dòng trả lại được số cũ, bỏ dòng có hàng lỗi đã sửa xuống thấp hơn */
export function restoreReturns(lines: readonly (Pick<CountDraft, 'defect'> & { lineId: string })[], moved: readonly MovedReturn[]): MovedReturn[] {
  return moved.filter((m) => {
    const line = lines.find((l) => l.lineId === m.lineId);
    return Boolean(line) && (readOrZero('defect', line!.defect).value ?? 0) >= (read('returnedOnSpot', m.returnedOnSpot).value ?? 0);
  });
}
