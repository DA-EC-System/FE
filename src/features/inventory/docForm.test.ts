import { describe, expect, it } from 'vitest';
import {
  docFormSchema,
  draftNumber,
  emptyLine,
  firstFormError,
  missingOpeningCosts,
  openingCostBlockedMessage,
  openingCostErrorCount,
  openingCostMissingCount,
  toLineInputs,
} from './shared';

const form = (counted: string, extra: Partial<ReturnType<typeof emptyLine>> = {}) => ({
  area: 'stock' as const,
  note: '',
  lines: [emptyLine({ variantId: 'v1', sku: 'A', counted, ...extra })],
});

describe('phiếu kiểm kê: ô Thực tế (FE#468, commerio-backend#575)', () => {
  const schema = docFormSchema('stocktake');

  it('ô trống là chưa đếm: hợp lệ, không gửi counted', () => {
    const r = schema.safeParse(form('  '));
    expect(r.success).toBe(true);
    expect(toLineInputs(r.data!)).toEqual([{ variantId: 'v1' }]);
  });

  it('nhận số có dấu phân cách nghìn', () => {
    const r = schema.safeParse(form('1.200'));
    expect(r.data?.lines[0].counted).toBe(1200);
  });

  it('giữ câu lỗi cụ thể của ô số', () => {
    const msg = (v: string) => schema.safeParse(form(v)).error?.issues[0].message;
    expect(msg('-1')).toBe('Thực tế không được âm');
    expect(msg('1.5')).toBe('Thực tế là số nguyên');
    expect(msg('abc')).toBe('Thực tế là số nguyên');
  });

  it('countSource: điền theo sàn mà số còn khớp thì platform, gõ đè thì manual', () => {
    const same = schema.safeParse(form('30', { platformStock: 30, countSource: 'platform' }));
    expect(toLineInputs(same.data!)[0]).toMatchObject({ counted: 30, countSource: 'platform' });
    const typed = schema.safeParse(form('29', { platformStock: 30, countSource: 'platform' }));
    expect(toLineInputs(typed.data!)[0]).toMatchObject({ counted: 29, countSource: 'manual' });
  });

  it('tối đa 200 dòng chỉ khi tạo; sửa phiếu đầu kỳ không giới hạn', () => {
    const many = { ...form('1'), lines: Array.from({ length: 201 }, (_, i) => emptyLine({ variantId: `v${i}`, sku: `S${i}`, counted: '1' })) };
    expect(docFormSchema('stocktake', true).safeParse(many).success).toBe(false);
    expect(docFormSchema('stocktake', false).safeParse(many).success).toBe(true);
  });
});

describe('draftNumber', () => {
  it('đọc số nguyên, kể cả có dấu phân cách nghìn; chữ sai là null', () => {
    expect(draftNumber(' 12 ')).toBe(12);
    expect(draftNumber('1.200')).toBe(1200);
    expect(draftNumber('1 200')).toBe(1200);
    expect(draftNumber('1.5')).toBeNull();
    expect(draftNumber('')).toBeNull();
  });
});

describe('phiếu kiểm kê đầu kỳ: ô giá vốn đầu kỳ (Documents/21 mục 15.2)', () => {
  const schema = docFormSchema('stocktake');

  it('ô vắng thì không gửi unitCost (BE giữ giá đang lưu)', () => {
    const r = schema.safeParse(form('5'));
    expect(toLineInputs(r.data!)).toEqual([{ variantId: 'v1', counted: 5, countSource: 'manual' }]);
  });

  it('đọc số tiền có dấu phân cách nghìn; ô trống gửi null để xoá', () => {
    const filled = schema.safeParse(form('5', { unitCost: '1.500.000' }));
    expect(toLineInputs(filled.data!)[0].unitCost).toBe(1_500_000);
    const blank = schema.safeParse(form('5', { unitCost: '' }));
    expect(blank.success).toBe(true);
    expect(toLineInputs(blank.data!)[0].unitCost).toBeNull();
  });

  it('báo lỗi số tiền sai dạng hoặc vượt trần', () => {
    const msg = (v: string) => schema.safeParse(form('5', { unitCost: v })).error?.issues[0].message;
    expect(msg('150.5')).toBe('Số tiền là số nguyên đồng, ví dụ 1.500.000');
    expect(msg('2000000000000')).toContain('Giá vốn tối đa');
  });

  it('phiếu khác bỏ qua ô giá vốn', () => {
    const r = docFormSchema('write_off').safeParse({
      area: 'stock',
      note: 'hỏng',
      lines: [emptyLine({ variantId: 'v1', sku: 'A', quantity: '2', unitCost: '1000' })],
    });
    expect(toLineInputs(r.data!)).toEqual([{ variantId: 'v1', quantity: 2 }]);
  });

  // Dòng thêm từ ô chọn biến thể không có khoá unitCost: zod 4 coi `unknown().transform()` là bắt buộc
  it.each(['write_off', 'to_quarantine'] as const)('phiếu %s: dòng không có khoá unitCost vẫn hợp lệ', (type) => {
    const r = docFormSchema(type).safeParse({
      area: 'stock',
      note: 'hỏng',
      lines: [emptyLine({ variantId: 'v1', sku: 'A', quantity: '2' })],
    });
    expect(r.error?.issues).toBeUndefined();
    expect(toLineInputs(r.data!)).toEqual([{ variantId: 'v1', quantity: 2 }]);
  });
});

describe('missingOpeningCosts: dòng đếm > 0 thiếu giá vốn đầu kỳ', () => {
  it('chỉ chọn dòng có ô, đếm > 0 và ô trống', () => {
    const lines = [
      { counted: '60', unitCost: '' },
      { counted: '12', unitCost: '50.000' },
      { counted: '0', unitCost: '' },
      { counted: '', unitCost: '' },
      { counted: '35', unitCost: undefined },
      { counted: '1.200', unitCost: ' ' },
    ];
    expect(missingOpeningCosts(lines)).toEqual([0, 5]);
  });

  it('ô sai dạng không tính là thiếu (để zod báo lỗi dạng)', () => {
    expect(missingOpeningCosts([{ counted: '3', unitCost: 'abc' }])).toEqual([]);
  });
});

describe('phiếu đầu kỳ, người không xem được giá vốn (Thành chọn 08/12/2026)', () => {
  it('đếm số dòng thiếu giá vốn trong lỗi 422 của BE, bỏ lỗi ô khác', () => {
    expect(
      openingCostErrorCount({
        'lines.0.unitCost': 'Nhập giá vốn đầu kỳ',
        'lines.12.unitCost': 'Nhập giá vốn đầu kỳ',
        'lines.3.counted': 'Thực tế là số nguyên',
        lines: 'Còn dòng chưa đếm',
      }),
    ).toBe(2);
    expect(openingCostErrorCount({})).toBe(0);
  });

  it('câu báo nói số dòng và ai điền được giá vốn', () => {
    const msg = openingCostBlockedMessage(3);
    expect(msg).toContain('3 dòng');
    expect(msg).toContain('CEO hoặc Nhân viên kho');
  });
});

describe('openingCostMissingCount: cờ costMissing của BE (Thành chốt 08/12/2026)', () => {
  it('đếm dòng có cờ, bỏ dòng không có cờ hoặc cờ false', () => {
    expect(openingCostMissingCount([{ costMissing: true }, { costMissing: false }, {}, { costMissing: true }])).toBe(2);
    expect(openingCostMissingCount([])).toBe(0);
  });
});

describe('firstFormError: lỗi đầu tiên của form để báo trên trang', () => {
  it('lấy lỗi đầu tiên theo thứ tự, kèm đường dẫn dòng', () => {
    const errors = { lines: [undefined, { unitCost: { type: 'invalid_type', message: 'Sai kiểu' } }] };
    expect(firstFormError(errors)).toEqual({ path: 'lines.1.unitCost', message: 'Sai kiểu' });
  });

  it('lỗi cả mảng (ví dụ thiếu dòng) và lỗi ô ngoài bảng', () => {
    expect(firstFormError({ lines: { message: 'Thêm ít nhất một dòng', type: 'too_small' } })).toEqual({
      path: 'lines',
      message: 'Thêm ít nhất một dòng',
    });
    expect(firstFormError({ note: { message: 'Nhập lý do', ref: { name: 'note' } } })).toEqual({ path: 'note', message: 'Nhập lý do' });
  });

  it('không có lỗi thì null', () => {
    expect(firstFormError({})).toBeNull();
  });
});
