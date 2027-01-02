import { z } from 'zod';
import { MAX_QTY, qtyText } from '@/features/inventory/shared';
import { MAX_COST } from './shared';
import { moneySchema, parseMoney } from '@/utils/price';

/** Một SKU trong pop-up gợi ý nhập hàng: chữ đang gõ */
export interface RestockLine {
  quantity: string;
  unitCost: string;
}

/** Bản đang soạn: còn nguyên khi bấm Để sau rồi mở lại, mất khi tải lại trang */
export interface RestockDraft {
  supplierId: string;
  /** Theo `variantId` */
  lines: Record<string, RestockLine>;
}

export const EMPTY_RESTOCK: RestockDraft = { supplierId: '', lines: {} };
export const EMPTY_LINE: RestockLine = { quantity: '', unitCost: '' };

const quantity = qtyText(1, MAX_QTY);
// Gửi duyệt cần giá nhập lớn hơn 0 (Documents/21)
const unitCost = moneySchema({ label: 'Giá nhập', max: MAX_COST }).pipe(z.number().min(1, 'Giá nhập phải lớn hơn 0'));
const message = (r: { success: boolean; error?: z.ZodError }) => (r.success ? undefined : r.error?.issues[0]?.message);

export interface RestockResult {
  /** Trống số lượng thì SKU không đưa vào đề nghị, giá đã gõ bỏ qua */
  included: boolean;
  errors: { quantity?: string; unitCost?: string };
  quantity: number;
  unitCost: number;
  /** null khi dòng còn lỗi */
  total: number | null;
}

export function restockLine(line: RestockLine = EMPTY_LINE): RestockResult {
  if (!line.quantity.trim()) {
    const cost = parseMoney(line.unitCost);
    return { included: false, errors: cost.ok ? {} : { unitCost: cost.error }, quantity: 0, unitCost: 0, total: null };
  }
  const q = quantity.safeParse(line.quantity);
  const c = unitCost.safeParse(line.unitCost);
  const errors: RestockResult['errors'] = {};
  if (!q.success) errors.quantity = Number(line.quantity.trim()) === 0 ? 'Số lượng tối thiểu 1. Không nhập SKU này thì để trống' : message(q);
  if (!c.success) errors.unitCost = message(c);
  return { included: true, errors, quantity: q.data ?? 0, unitCost: c.data ?? 0, total: q.success && c.success ? q.data * c.data : null };
}

/** Tổng của các dòng đưa vào đề nghị; `invalid`: số dòng đó còn lỗi */
export function restockTotals(variantIds: readonly string[], draft: RestockDraft) {
  const lines = variantIds.map((id) => restockLine(draft.lines[id])).filter((l) => l.included);
  return {
    count: lines.length,
    quantity: lines.reduce((n, l) => n + l.quantity, 0),
    amount: lines.reduce((n, l) => n + (l.total ?? 0), 0),
    invalid: lines.filter((l) => l.errors.quantity || l.errors.unitCost).length,
  };
}
