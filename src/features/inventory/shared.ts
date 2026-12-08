import { z } from 'zod';
import type { StatusMeta } from '@/components/common/StatusBadge';
import { formatMoneyInput, parseMoney } from '@/utils/price';
import type {
  RejectDecision,
  StockArea,
  StockDocKind,
  StockDocLineInput,
  StockDocStatus,
  StockDocType,
  StockMoveDocType,
  StockState,
} from '@/types/inventory';

export const MAX_QTY = 1_000_000;

/** Chữ thường cho câu "Nhập …", giữ nguyên từ viết tắt in hoa (SL, NCC) */
const lowerLabel = (label: string) =>
  label
    .split(' ')
    .map((w) => (/^\p{Lu}{2,}$/u.test(w) ? w : w.toLowerCase()))
    .join(' ');

/** Ô số lượng nhập chữ: số nguyên trong [min, max], cho phép dấu phân cách nghìn */
export const qtyText = (min: number, max: number, label = 'Số lượng') =>
  z.string().transform((raw, ctx): number => {
    const trimmed = raw.trim();
    // "1.200" hay "1 200" là một nghìn hai trăm; "1.5" không phải số nguyên
    const text = /^-?\d{1,3}([.,\s]\d{3})+$/.test(trimmed) ? trimmed.replace(/[\s.,]/g, '') : trimmed;
    const fail = (message: string) => {
      ctx.addIssue({ code: 'custom', message });
      return z.NEVER;
    };
    if (!text) return fail(`Nhập ${lowerLabel(label)}`);
    if (/^-\d+$/.test(text)) return fail(`${label} không được âm`);
    if (!/^\d+$/.test(text)) return fail(`${label} là số nguyên`);
    const value = Number(text);
    if (value < min) return fail(`${label} tối thiểu ${min}`);
    if (value > max) return fail(`${label} tối đa ${max.toLocaleString('vi-VN')}`);
    return value;
  });

/** UC-IN-02: tồn tối thiểu; ô trống là bỏ ngưỡng */
export const minQtySchema = z.string().transform((raw, ctx): number | null => {
  if (!raw.trim()) return null;
  const parsed = qtyText(0, MAX_QTY, 'Ngưỡng tồn').safeParse(raw);
  if (parsed.success) return parsed.data;
  ctx.addIssue({ code: 'custom', message: parsed.error.issues[0].message });
  return z.NEVER;
});

// ---------- Phiếu kho (sơ đồ B3) ----------

const blank = z.string().transform((): number | undefined => undefined);

/** Ô trống là chưa nhập (undefined); có chữ thì kiểm như `qtyText`, giữ đúng câu lỗi */
const optionalQty = (label: string) =>
  z.string().transform((raw, ctx): number | undefined => {
    if (!raw.trim()) return undefined;
    const parsed = qtyText(0, MAX_QTY, label).safeParse(raw);
    if (parsed.success) return parsed.data;
    ctx.addIssue({ code: 'custom', message: parsed.error.issues[0].message });
    return z.NEVER;
  });
const isInspection = (type: StockDocType) => type === 'return_inspection';

/** Trần giá vốn đầu kỳ, như BE (`DocLineInput.unitCost`) */
export const MAX_OPENING_COST = 1_000_000_000_000;

/**
 * Giá vốn đầu kỳ (Documents/21 mục 15.2): ô vắng (phiếu khác, không có quyền xem giá vốn) là không gửi, BE giữ giá
 * đang lưu; ô trống là xoá (null), lưu nháp được; bắt buộc khi gửi duyệt do `missingOpeningCosts` và BE kiểm.
 */
const openingCost = z
  .string()
  .optional()
  .transform((raw, ctx): number | null | undefined => {
    if (raw === undefined) return undefined;
    const parsed = parseMoney(raw);
    if (!parsed.ok) {
      ctx.addIssue({ code: 'custom', message: parsed.error });
      return z.NEVER;
    }
    if (parsed.value !== null && parsed.value > MAX_OPENING_COST) {
      ctx.addIssue({ code: 'custom', message: `Giá vốn tối đa ${formatMoneyInput(MAX_OPENING_COST)} đồng` });
      return z.NEVER;
    }
    return parsed.value;
  });

/** Câu lỗi của ô giá vốn đầu kỳ còn trống trên dòng đếm > 0 */
export const OPENING_COST_REQUIRED = 'Nhập giá vốn đầu kỳ';

/** Người nhập được giá vốn đầu kỳ: vai trò có quyền xem giá vốn (`inventory.cost.view`) */
export const OPENING_COST_OWNERS = 'CEO hoặc Nhân viên kho';

/** Số dòng thiếu giá vốn đầu kỳ theo cờ `costMissing` của BE (dòng đã lưu) */
export const openingCostMissingCount = (lines: readonly { costMissing?: boolean }[]): number =>
  lines.filter((l) => l.costMissing).length;

/** Số dòng thiếu giá vốn đầu kỳ trong lỗi 422 của BE (`errors["lines.<i>.unitCost"]`, Documents/21 mục 15.2) */
export const openingCostErrorCount = (errors: Record<string, string>): number =>
  Object.keys(errors).filter((path) => /^lines\.\d+\.unitCost$/.test(path)).length;

/**
 * Câu báo khi người không xem được giá vốn gửi duyệt phiếu đầu kỳ còn thiếu giá: họ không có ô để sửa, nên chỉ ra ai
 * điền được (Thành chọn 08/12/2026, phương án a)
 */
export const openingCostBlockedMessage = (count: number): string =>
  `Chưa gửi duyệt được: ${count} dòng đếm được hàng còn thiếu giá vốn đầu kỳ. Cần ${OPENING_COST_OWNERS} điền giá vốn đầu kỳ cho các dòng này rồi gửi duyệt lại.`;

/**
 * Dòng phiếu đầu kỳ đếm > 0 mà ô giá vốn trống (luật của BE `missingOpeningCosts`). Dòng không có ô (vắng) bỏ qua:
 * người không xem được giá vốn không nhập ở đây, BE vẫn chặn khi gửi duyệt.
 */
export const missingOpeningCosts = (lines: Pick<DocLineDraft, 'counted' | 'unitCost'>[]): number[] =>
  lines.flatMap((l, i) => {
    if (l.unitCost === undefined || (draftNumber(l.counted) ?? 0) <= 0) return [];
    const parsed = parseMoney(l.unitCost);
    return parsed.ok && parsed.value === null ? [i] : [];
  });

export const docLineSchema = (type: StockDocType) =>
  z
    .object({
      variantId: z.string().min(1, 'Chọn SKU'),
      quantity: type === 'write_off' || type === 'to_quarantine' ? qtyText(1, MAX_QTY) : blank,
      // Kiểm kê: ô trống là chưa đếm, lưu nháp được; gửi duyệt khi còn ô trống bị chặn (commerio-backend#575)
      counted: type === 'stocktake' ? optionalQty('Thực tế') : blank,
      platformStock: z.number().nullable().optional(),
      countSource: z.enum(['manual', 'platform']).nullable().optional(),
      // Phiếu khác không có ô giá vốn: dòng thường không có khoá này, zod 4 cần `optional()` trước `transform` mới cho vắng
      unitCost: type === 'stocktake' ? openingCost : z.unknown().optional().transform((): undefined => undefined),
      scanned: isInspection(type) ? qtyText(0, MAX_QTY, 'Đã quét') : blank,
      resell: isInspection(type) ? qtyText(0, MAX_QTY, 'Bán lại') : blank,
      damaged: isInspection(type) ? qtyText(0, MAX_QTY, 'Hỏng') : blank,
      toSupplier: isInspection(type) ? qtyText(0, MAX_QTY, 'Trả hàng NCC') : blank,
    })
    .superRefine((l, ctx) => {
      if (isInspection(type) && (l.resell ?? 0) + (l.damaged ?? 0) + (l.toSupplier ?? 0) !== l.scanned) {
        ctx.addIssue({ code: 'custom', path: ['resell'], message: 'Bán lại + hỏng + trả hàng NCC phải bằng số đã quét' });
      }
    });

/** `limitLines`: tối đa 200 dòng khi tạo phiếu tay; sửa phiếu đầu kỳ không giới hạn (BE kiểm khi sửa, #278) */
export const docFormSchema = (type: StockDocType, limitLines = true) =>
  z.object({
    area: z.enum(['stock', 'quarantine']),
    note:
      type === 'write_off' || type === 'to_quarantine'
        ? z.string().trim().min(1, 'Nhập lý do').max(500, 'Ghi chú tối đa 500 ký tự')
        : z.string().trim().max(500, 'Ghi chú tối đa 500 ký tự'),
    lines: z
      .array(docLineSchema(type))
      .min(isInspection(type) ? 0 : 1, 'Thêm ít nhất một dòng')
      .max(limitLines ? 200 : Number.MAX_SAFE_INTEGER, 'Tối đa 200 dòng một phiếu')
      .superRefine((lines, ctx) => {
        const seen = new Set<string>();
        lines.forEach((l, i) => {
          if (seen.has(l.variantId)) {
            ctx.addIssue({ code: 'custom', path: [i, 'variantId'], message: 'SKU đã có trên phiếu' });
          }
          seen.add(l.variantId);
        });
      }),
  });

/** Giá trị ô trên form (chữ), trước khi zod đổi sang số */
export interface DocLineDraft {
  variantId: string;
  /** Để hiện trên dòng, không gửi đi */
  sku: string;
  productName: string;
  attributesLabel: string;
  /** Kiểm kê: tồn sổ theo khu vực; lưu thì BE chụp lại */
  bookStock?: number;
  bookQuarantine?: number;
  /** Kiểm kê đầu kỳ: tồn trên sàn, nguồn số đếm (FE#468) */
  platformStock?: number | null;
  countSource?: 'manual' | 'platform' | null;
  /** Kiểm kê đầu kỳ, người xem được giá vốn: ô giá vốn đầu kỳ (chữ, "1.500.000"); vắng thì không gửi */
  unitCost?: string;
  /** Kiểm hàng về: số dự kiến; 0 là dòng sai mẫu */
  expected?: number;
  quantity: string;
  counted: string;
  scanned: string;
  resell: string;
  damaged: string;
  toSupplier: string;
}
export interface DocFormInput {
  area: StockArea;
  note: string;
  lines: DocLineDraft[];
}
export type DocFormOutput = z.output<ReturnType<typeof docFormSchema>>;

export const emptyLine = (patch: Partial<DocLineDraft> & Pick<DocLineDraft, 'variantId' | 'sku'>): DocLineDraft => ({
  productName: '',
  attributesLabel: '',
  quantity: '',
  counted: '',
  scanned: '',
  resell: '',
  damaged: '',
  toSupplier: '',
  ...patch,
});

export const toLineInputs = (values: DocFormOutput): StockDocLineInput[] =>
  values.lines.map((l) => {
    const line: StockDocLineInput = { variantId: l.variantId };
    for (const key of ['quantity', 'counted', 'scanned', 'resell', 'damaged', 'toSupplier'] as const) {
      if (l[key] !== undefined) line[key] = l[key];
    }
    if (l.unitCost !== undefined) line.unitCost = l.unitCost;
    if (l.counted !== undefined) {
      line.countSource = l.countSource === 'platform' && l.counted === l.platformStock ? 'platform' : 'manual';
    }
    return line;
  });

/** Số ô chữ hiện tại (để tính Δ, phần thiếu khi đang gõ); ô sai thì null */
export const draftNumber = (text: string): number | null => {
  const t = text.trim();
  // "1.200" hay "1 200" là một nghìn hai trăm, như ô nhập nhận (qtyText)
  const digits = /^\d{1,3}([.,\s]\d{3})+$/.test(t) ? t.replace(/[\s.,]/g, '') : t;
  return /^\d+$/.test(digits) ? Number(digits) : null;
};

// ---------- Nhãn ----------

export const DOC_TYPE_LABELS: Record<StockDocType, string> = {
  stocktake: 'Kiểm kho',
  write_off: 'Xuất huỷ',
  to_quarantine: 'Chuyển hàng lỗi/chờ kiểm',
  return_inspection: 'Kiểm hàng hoàn',
  shipment: 'Xuất kho giao hàng',
  shipment_reversal: 'Nhập lại do huỷ bàn giao',
};

/** Loại chứng từ trên thẻ kho */
export const MOVE_DOC_LABELS: Record<StockMoveDocType, string> = {
  ...DOC_TYPE_LABELS,
  goods_receipt: 'Phiếu nhập kho',
  supplier_return: 'Trả hàng NCC',
};

export const DOC_TYPE_HELP: Record<StockDocType, string> = {
  stocktake: 'Đếm hàng theo khu. Chênh lệch = thực tế − tồn hệ thống. Tồn kho chỉ đổi khi CEO duyệt.',
  write_off: 'Hàng hỏng, mất không bán được. Gửi duyệt thì hàng bị tạm khoá, CEO duyệt mới trừ tồn.',
  to_quarantine: 'Hàng lỗi phát hiện trên kệ: chuyển sang khu hàng lỗi/chờ kiểm, không bán được nữa. Cần CEO duyệt.',
  return_inspection:
    'Quét hàng hoàn và chia: bán lại, hỏng, trả hàng NCC. Đủ hàng thì hoàn thành ngay; thiếu hàng thì cần người khác duyệt.',
  shipment: 'Tự tạo khi bàn giao kiện cho ĐVVC: trừ tồn kho theo từng món trong kiện.',
  shipment_reversal: 'Tự tạo khi huỷ bàn giao nhầm: cộng lại tồn kho và số tạm giữ cho kiện.',
};

export const DOC_KIND_LABELS: Record<StockDocKind, string> = {
  manual: 'Tạo thủ công',
  purchase: 'Nhập hàng từ NCC',
  order: 'Xuất kho theo đơn',
  auto: 'Tự động',
};

export const DOC_STATUS: Record<StockDocStatus, StatusMeta> = {
  draft: { label: 'Nháp', variant: 'warning' },
  pending: { label: 'Chờ duyệt', variant: 'info' },
  posted: { label: 'Đã ghi sổ', variant: 'success' },
  rejected: { label: 'Bị từ chối', variant: 'destructive' },
  cancelled: { label: 'Đã huỷ', variant: 'secondary' },
};

export const AREA_LABELS: Record<StockArea, string> = {
  stock: 'Tồn kho',
  quarantine: 'Hàng lỗi/chờ kiểm',
};

export const DECISION_LABELS: Record<RejectDecision, string> = {
  restock: 'Đưa về kho bán',
  supplier_return: 'Trả hàng NCC',
};

export const STOCK_STATE: Record<StockState, StatusMeta> = {
  in_stock: { label: 'Còn hàng', variant: 'success' },
  low: { label: 'Sắp hết', variant: 'warning' },
  out: { label: 'Hết hàng', variant: 'destructive' },
};

export const formatQty = (n: number) => n.toLocaleString('vi-VN');

/** Δ có dấu: +3, −2, 0 */
export const formatDelta = (n: number) => (n > 0 ? `+${formatQty(n)}` : n < 0 ? `−${formatQty(-n)}` : '0');

/**
 * Lỗi đầu tiên trong cây lỗi của react-hook-form (theo thứ tự ô, dòng): đường dẫn kiểu `lines.0.quantity` và câu lỗi.
 * Dùng để báo trên trang khi form không qua kiểm tra, kể cả lỗi ở ô không hiện (không có chỗ báo đỏ).
 */
export function firstFormError(errors: unknown, path: string[] = []): { path: string; message: string } | null {
  if (!errors || typeof errors !== 'object') return null;
  const node = errors as Record<string, unknown>;
  if (typeof node.message === 'string' && node.message) return { path: path.join('.'), message: node.message };
  for (const [key, child] of Object.entries(node)) {
    if (key === 'ref' || key === 'root') continue;
    const found = firstFormError(child, [...path, key]);
    if (found) return found;
  }
  return null;
}
