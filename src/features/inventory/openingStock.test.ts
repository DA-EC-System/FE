import { describe, expect, it } from 'vitest';
import type { StockDoc } from '@/types/inventory';
import { cellErrorOf, docSignature, mergeDoc, openingLines, openingRows, openingSummary, postedRows, thresholdInputs, type OpeningRow } from './openingStock';

type Line = Partial<StockDoc['lines'][number]>;
const doc = (...lines: Line[]) =>
  ({
    note: '',
    lines: lines.map((l, i) => ({
      variantId: `v${i + 1}`,
      sku: `S${i + 1}`,
      productName: 'Áo',
      attributesLabel: '',
      quantity: 0,
      bookQty: 0,
      counted: null,
      platformStock: null,
      countSource: null,
      unitCost: null,
      costMissing: false,
      minQty: null,
      reorderVersion: 0,
      ...l,
    })),
  }) as unknown as StockDoc;
const typed = (rows: OpeningRow[], patch: Partial<OpeningRow>) => rows.map((r, i) => (i === 0 ? { ...r, ...patch } : r));

describe('bảng đếm tồn đầu kỳ', () => {
  it('điền sẵn ngưỡng đang đặt; chỉ gửi SKU đổi ngưỡng và gõ đúng, kèm version', () => {
    const rows = openingRows(doc({ minQty: 5, reorderVersion: 3 }, { minQty: 7, reorderVersion: 2 }, {}, {}));
    expect(rows.map((r) => r.minQty)).toEqual(['5', '7', '', '']);
    const edited = rows.map((r, i) => ({ ...r, minQty: ['1.200', '7', '2,5', ''][i] }));
    expect(thresholdInputs(edited)).toEqual([{ variantId: 'v1', minQty: 1200, version: 3 }]);
    expect(thresholdInputs(typed(rows, { minQty: '' }))).toEqual([{ variantId: 'v1', minQty: null, version: 3 }]);
  });

  it('lỗi từng ô: trống chỉ báo sau khi bấm; chữ sai báo ngay; đếm 0 không cần giá vốn; ngưỡng sai báo là không lưu', () => {
    const [r] = openingRows(doc({}));
    expect(cellErrorOf(r, 'counted', false)).toBeUndefined();
    expect(cellErrorOf(r, 'counted', true)).toBe('Nhập số đếm, đếm không thấy thì ghi 0');
    expect(cellErrorOf({ ...r, counted: '7 cái' }, 'counted', false)).toBe('Thực tế là số nguyên');
    expect(cellErrorOf({ ...r, counted: '3' }, 'cost', true)).toBe('Nhập giá vốn đầu kỳ');
    expect(cellErrorOf({ ...r, counted: '3', cost: '150.5' }, 'cost', false)).toBe('Số tiền là số nguyên đồng, ví dụ 1.500.000');
    expect(cellErrorOf({ ...r, counted: '0', cost: '150.5' }, 'cost', true)).toBeUndefined();
    expect(cellErrorOf({ ...r, minQty: '2,5' }, 'minQty', false)).toBe('Ngưỡng tồn là số nguyên. Ngưỡng này sẽ không được lưu.');
  });

  it('dữ liệu gửi: ô trống là chưa đếm; không thấy giá vốn thì không gửi giá; số theo sàn giữ nguồn', () => {
    const rows = openingRows(doc({ counted: 12, unitCost: 85000, platformStock: 12, countSource: 'platform' }, {}));
    expect(openingLines(rows, true)).toEqual([
      { variantId: 'v1', counted: 12, countSource: 'platform', unitCost: 85000 },
      { variantId: 'v2', unitCost: null },
    ]);
    expect(openingLines(rows, false)[0]).toEqual({ variantId: 'v1', counted: 12, countSource: 'platform' });
  });

  it('lưu nháp xong giữ ngưỡng đang gõ; tồn đổi thì theo version mới, người khác đổi ngưỡng thì giữ version cũ để BE báo', () => {
    const rows = typed(openingRows(doc({ minQty: 5, reorderVersion: 1 })), { minQty: '8' });
    expect(mergeDoc(doc({ counted: 1, minQty: 5, reorderVersion: 4 }), rows)[0]).toMatchObject({ counted: '1', minQty: '8', savedMin: { value: 5, version: 4 } });
    expect(mergeDoc(doc({ minQty: 6, reorderVersion: 4 }), rows)[0]).toMatchObject({ minQty: '8', savedMin: { value: 5, version: 1 } });
  });

  it('ghi sổ xong: SKU lỗi ngưỡng giữ chữ đã gõ kèm version mới, còn lại hiện số đã lưu', () => {
    const before = openingRows(doc({}, {})).map((r) => ({ ...r, minQty: '8' }));
    const after = postedRows(doc({ minQty: 6, reorderVersion: 9 }, { minQty: 8, reorderVersion: 2 }), before, ['v1']);
    expect(after.map((r) => [r.minQty, r.savedMin])).toEqual([
      ['8', { value: 6, version: 9 }],
      ['8', { value: 8, version: 2 }],
    ]);
    expect(thresholdInputs(after)).toEqual([{ variantId: 'v1', minQty: 8, version: 9 }]);
  });

  it('ngưỡng tồn không tính là phiếu có thay đổi', () => {
    const rows = openingRows(doc({}));
    expect(docSignature(typed(rows, { minQty: '9' }), '')).toBe(docSignature(rows, ''));
    expect(docSignature(typed(rows, { counted: '9' }), '')).not.toBe(docSignature(rows, ''));
  });

  it('tóm tắt: tổng món, giá trị, số SKU có ngưỡng, số ngưỡng sai', () => {
    const rows = openingRows(doc({ counted: 12, unitCost: 1000, minQty: 5 }, { counted: 0 })).map((r, i) => (i ? { ...r, minQty: 'x' } : r));
    expect(openingSummary(rows)).toEqual({ skus: 2, total: 12, value: 12000, withMin: 1, badMin: 1 });
  });
});
