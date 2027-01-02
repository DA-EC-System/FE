import { parseCell, type CellParse } from '@/components/common/editableGrid/cellParse';
import { parseMeasure } from '@/utils/measure';
import { parsePrice } from '@/utils/price';
import type { RowSaveResult } from '@/components/common/EditableGrid';
import type { BulkField, BulkSaveResult, BulkSaveRow, ProductVariant } from '@/types/catalog';

/**
 * Đọc chữ trong một ô số của SKU (bảng sửa hàng loạt và bảng biến thể, FE#475): giá theo ô giá; cân nặng, cạnh theo
 * `parseMeasure` (commerio-backend#434); ngưỡng tồn cho phép 0
 */
export function parseVariantField(field: BulkField, raw: string): CellParse {
  switch (field) {
    case 'targetNetPrice': {
      const p = parsePrice(raw);
      if (p.ok && p.value === 0) return { ok: false, error: 'Nhập số lớn hơn 0' };
      return p;
    }
    case 'weightG':
    case 'lengthMm':
    case 'widthMm':
    case 'heightMm':
      return parseMeasure(field, raw);
    case 'minQty':
      return parseCell(raw, { allowZero: true });
  }
}

/** Ô nên mở khi đi tới một SKU còn thiếu thông tin (`?spec=`, nút "Cần xử lý"): ô thiếu đầu tiên */
export function firstMissingField(v: Pick<ProductVariant, 'missing' | BulkField>): BulkField {
  if (v.missing.includes('price')) return 'targetNetPrice';
  if (v.missing.includes('weight')) return 'weightG';
  if (v.missing.includes('dimensions')) return (['lengthMm', 'widthMm', 'heightMm'] as const).find((f) => v[f] === null) ?? 'lengthMm';
  if (v.missing.includes('minQty')) return 'minQty';
  return 'targetNetPrice';
}

const BULK_FIELDS: readonly string[] = ['targetNetPrice', 'minQty', 'weightG', 'lengthMm', 'widthMm', 'heightMm'];
/** Đọc `?field=` trên URL */
export const isBulkField = (v: string | null): v is BulkField => v !== null && BULK_FIELDS.includes(v);

/**
 * Version gửi kèm khi lưu một ô SKU (FE#475): `version` của SKU và `reorderVersion` của ngưỡng tồn. `reorderVersion`
 * undefined là chưa đọc được (trang sản phẩm đang tải bảng ngưỡng): không gửi ngưỡng tồn, tránh ghi đè mù
 */
export interface SkuVersions {
  version: number;
  reorderVersion: number | null | undefined;
}

export const REORDER_UNKNOWN = 'Chưa đọc được ngưỡng tồn hiện tại, thử lại sau giây lát';

/** Một dòng PATCH /catalog/variants/bulk từ các ô vừa kéo chép, dán; ngưỡng tồn gửi kèm `reorderVersion` */
export function bulkSaveRow(variantId: string, values: Partial<Record<BulkField, unknown>>, version: SkuVersions): BulkSaveRow {
  const row: BulkSaveRow = { variantId, version: version.version, ...(values as Partial<Record<BulkField, number | null>>) };
  if ('minQty' in values) row.reorderVersion = version.reorderVersion;
  return row;
}

/** Lỗi cả dòng của PATCH bulk đổi sang lỗi từng ô của bảng */
export function bulkRowError(failed: BulkSaveResult['failed'][number]): RowSaveResult<SkuVersions> {
  if (failed.code === 'version_conflict') {
    return { ok: false, conflict: true, error: 'Người khác vừa sửa SKU này. Bấm Tải lại dòng rồi lưu lại.' };
  }
  const named = Object.keys(failed.errors ?? {}).length > 0;
  return { ok: false, error: named ? 'Chưa lưu vì ô khác cùng dòng đang lỗi' : failed.message, errors: failed.errors };
}
