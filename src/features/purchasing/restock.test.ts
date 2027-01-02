import { describe, expect, it } from 'vitest';
import { restockLine, restockTotals } from './restock';

describe('gợi ý nhập hàng sau khi tạo sản phẩm', () => {
  it('trống số lượng thì không đưa vào, dù đã gõ giá', () => {
    expect(restockLine({ quantity: ' ', unitCost: '90.000' })).toMatchObject({ included: false, errors: {} });
    expect(restockLine(undefined).included).toBe(false);
  });

  it('dòng đủ: tính thành tiền', () => {
    expect(restockLine({ quantity: '20', unitCost: '85.000' })).toMatchObject({ included: true, errors: {}, total: 1_700_000 });
  });

  it('số lượng, giá sai: câu lỗi của đúng ô', () => {
    expect(restockLine({ quantity: '0', unitCost: '85.000' }).errors).toEqual({ quantity: 'Số lượng tối thiểu 1. Không nhập SKU này thì để trống' });
    expect(restockLine({ quantity: '1,5', unitCost: '85.000' }).errors.quantity).toBe('Số lượng là số nguyên');
    expect(restockLine({ quantity: '20', unitCost: '' }).errors).toEqual({ unitCost: 'Nhập giá nhập' });
    expect(restockLine({ quantity: '10', unitCost: '0' }).errors.unitCost).toBe('Giá nhập phải lớn hơn 0');
    expect(restockLine({ quantity: '10', unitCost: '150.5' }).errors.unitCost).toBe('Số tiền là số nguyên đồng, ví dụ 1.500.000');
  });

  it('tổng chỉ gồm dòng đưa vào', () => {
    const lines = { a: { quantity: '20', unitCost: '85.000' }, b: { quantity: '', unitCost: '1' }, c: { quantity: '5', unitCost: '' } };
    expect(restockTotals(['a', 'b', 'c', 'd'], { supplierId: '', lines })).toEqual({ count: 2, quantity: 25, amount: 1_700_000, invalid: 1 });
  });
});
