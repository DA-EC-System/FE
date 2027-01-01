import { describe, expect, it } from 'vitest';
import {
  hasActiveSupplier,
  newProductConfirmText,
  axisChoices,
  newLineFromPrevious,
  newProductPlan,
  prefillFullDelivery,
  receiptFormSchema,
  returnFormSchema,
  type ReceiptLineDraft,
} from './shared';

const line = (over: Partial<ReceiptLineDraft> = {}): ReceiptLineDraft => ({
  lineId: 'l1',
  sku: 'SKU-1',
  isNew: false,
  productName: 'Áo',
  attributesLabel: '',
  outstanding: 10,
  announced: '10',
  accepted: '',
  defect: '0',
  returnedOnSpot: '0',
  reason: '',
  ...over,
});

const receipt = (l: ReceiptLineDraft) => receiptFormSchema.safeParse({ deliveryMode: 'waiting', note: '', lines: [l] });
const issues = (r: ReturnType<typeof receipt>) =>
  r.success ? [] : r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);

describe('Phiếu nhận: kiểm đếm (sơ đồ A2)', () => {
  it('gửi bốn số API: báo giao, đạt, giữ lại = lỗi − trả ngay, trả ngay', () => {
    const r = receipt(line({ defect: '3', returnedOnSpot: '2', reason: ' Rách ' }));
    expect(r.success && r.data.lines[0]).toEqual({ lineId: 'l1', announced: 10, accepted: 7, defectKept: 1, returnedOnSpot: 2, reason: 'Rách' });
  });

  it('SL đạt gõ tay thấp hơn: gửi số đã gõ, phần còn lại là thiếu', () => {
    const r = receipt(line({ accepted: '8', reason: 'Nhà cung cấp giao thiếu 2' }));
    expect(r.success && r.data.lines[0]).toMatchObject({ announced: 10, accepted: 8, defectKept: 0, returnedOnSpot: 0 });
  });

  it('đủ hàng, hoặc NCC giao một phần, thì không cần lý do', () => {
    expect(receipt(line()).success).toBe(true);
    expect(receipt(line({ announced: '4' })).success).toBe(true);
  });

  it('có hàng lỗi hoặc thiếu thì bắt buộc lý do', () => {
    expect(issues(receipt(line({ accepted: '8' })))).toEqual(['lines.0.reason: Ghi lý do khi có hàng lỗi hoặc thiếu']);
    expect(issues(receipt(line({ defect: '1', returnedOnSpot: '1' })))).toEqual(['lines.0.reason: Ghi lý do khi có hàng lỗi hoặc thiếu']);
  });

  it('lỗi của ô gắn đúng ô', () => {
    expect(issues(receipt(line({ announced: '' })))).toEqual(['lines.0.announced: Nhập SL NCC giao']);
    expect(issues(receipt(line({ outstanding: 5, announced: '8' })))).toEqual(['lines.0.announced: Giao dư 3, tối đa 5.']);
    expect(issues(receipt(line({ defect: '11', reason: 'x' })))).toEqual(['lines.0.defect: Không được quá SL NCC giao (10)']);
  });
});

describe('Phiếu trả nhà cung cấp (sơ đồ B4)', () => {
  it('số trả không vượt hàng lỗi/chờ kiểm, phải có ít nhất một dòng', () => {
    const parse = (quantity: string) =>
      returnFormSchema.safeParse({ supplierId: 's1', note: '', lines: [{ variantId: 'v1', quarantine: 3, quantity }] });
    expect(parse('3').success).toBe(true);
    const over = parse('4');
    expect(over.success ? '' : over.error.issues[0]?.message).toBe('Chỉ còn 3 hàng lỗi/chờ kiểm');
    const empty = returnFormSchema.safeParse({ supplierId: '', note: '', lines: [] });
    expect(empty.success ? '' : empty.error.issues[0]?.message).toBe('Thêm ít nhất một dòng');
  });
});

describe('hasActiveSupplier: chặn Lập đề nghị khi chưa có nhà cung cấp', () => {
  it('chưa tải xong danh sách thì không chặn', () => {
    expect(hasActiveSupplier(undefined)).toBeUndefined();
  });
  it('chưa có nhà cung cấp nào, hoặc tất cả đã ngừng giao dịch, thì chặn', () => {
    expect(hasActiveSupplier([])).toBe(false);
    expect(hasActiveSupplier([{ active: false }])).toBe(false);
  });
  it('có ít nhất một nhà cung cấp đang giao dịch thì cho lập', () => {
    expect(hasActiveSupplier([{ active: false }, { active: true }])).toBe(true);
  });
});

describe('newProductPlan, newProductConfirmText (21 §16.3, chốt 21/11 câu 3)', () => {
  const fresh = (lineId: string, attributesLabel: string, received: number, productName = 'Áo thun basic') => ({
    ...line({ lineId, sku: null, isNew: true, productName, attributesLabel }),
    received,
  });
  const req = (id: string, parentId: string | null, variantId: string | null = null) => ({ id, variantId, newProduct: { parentId } });

  it('dòng có đạt hoặc lỗi giữ tạo biến thể, dòng 0 để lần sau; gộp theo tên cha', () => {
    const plan = newProductPlan(
      [{ ...line(), received: 10 }, fresh('a', 'Đen / M', 20), fresh('b', 'Đen / L', 0), fresh('c', 'Trắng / M', 1)],
      [req('a', null), req('b', null), req('c', null)],
    );
    expect(plan.productCount).toBe(1);
    expect(plan.variantCount).toBe(2);
    expect(newProductConfirmText(plan)).toBe(
      'Sẽ tạo 1 sản phẩm, 2 biến thể: Áo thun basic (Đen / M, Trắng / M). Chưa về hàng, để lần nhập sau: Áo thun basic (Đen / L).',
    );
  });

  it('thêm biến thể vào sản phẩm có sẵn không đếm là sản phẩm mới', () => {
    const plan = newProductPlan([fresh('a', 'Xanh / 32', 5, 'Quần jean slim')], [req('a', 'p1')]);
    expect(plan.productCount).toBe(0);
    expect(newProductConfirmText(plan)).toBe('Sẽ tạo 1 biến thể: Quần jean slim (Xanh / 32), thêm vào sản phẩm có sẵn.');
  });

  it('dòng đề nghị đã có SKU (phiếu khác ghi sổ trước) thì không tạo nữa; không có dòng mới thì không có câu', () => {
    const plan = newProductPlan([fresh('a', 'Đen / M', 3)], [req('a', null, 'v1')]);
    expect(plan.groups).toEqual([]);
    expect(newProductConfirmText(plan)).toBeNull();
  });

  it('chưa đọc được đề nghị thì chỉ đếm biến thể; chưa dòng nào có hàng thì nói rõ', () => {
    expect(newProductConfirmText(newProductPlan([fresh('a', 'Đen / M', 1)]))).toBe('Sẽ tạo 1 biến thể: Áo thun basic (Đen / M).');
    expect(newProductConfirmText(newProductPlan([fresh('a', 'Đen / M', 0)], [req('a', null)]))).toBe(
      'Chưa tạo sản phẩm mới nào: các dòng sản phẩm mới chưa có SL đạt hoặc Giữ lại. Chưa về hàng, để lần nhập sau: Áo thun basic (Đen / M).',
    );
  });
});

describe('newLineFromPrevious (KB2 2.1: dòng sau chép dòng trên)', () => {
  const base = { variantId: null, parentId: '', isNew: true } as const;
  it('chép tên, danh mục, thuộc tính; để trống giá trị', () => {
    const prev = { ...base, parentMode: 'new' as const, parentName: 'Điện thoại TD22 X1', groupId: 'g1', options: [{ axis: 'Màu sắc', value: 'Xanh' }, { axis: 'Dung lượng', value: '128GB' }] };
    expect(newLineFromPrevious([prev])).toEqual({
      isNew: true,
      parentMode: 'new',
      parentId: '',
      parentName: 'Điện thoại TD22 X1',
      groupId: 'g1',
      options: [{ axis: 'Màu sắc', value: '' }, { axis: 'Dung lượng', value: '' }],
    });
  });
  it('chưa có dòng sản phẩm mới: dòng trống đủ ô thuộc tính', () => {
    expect(newLineFromPrevious([{ ...base, isNew: false, variantId: 'v1', parentMode: 'existing', parentName: '', groupId: '', options: [] }])).toMatchObject({
      parentMode: 'new',
      parentName: '',
      options: [{ axis: '', value: '' }, { axis: '', value: '' }],
    });
  });
});

describe('axisChoices (chốt 21/11 mục 5)', () => {
  const attrs = [{ id: 'a1', name: 'Màu sắc' }, { id: 'a2', name: 'Hương vị' }, { id: 'a3', name: 'Dung lượng' }];
  it('hợp danh mục lên đầu theo thứ tự danh mục, còn lại ngoài danh mục', () => {
    expect(axisChoices(attrs, [{ attributeId: 'a3' }, { attributeId: 'a1' }])).toEqual({
      fits: [{ id: 'a3', name: 'Dung lượng' }, { id: 'a1', name: 'Màu sắc' }],
      others: [{ id: 'a2', name: 'Hương vị' }],
    });
  });
  it('danh mục chưa giới hạn: một nhóm', () => {
    expect(axisChoices(attrs, [])).toEqual({ fits: attrs, others: [] });
  });
});

describe('prefillFullDelivery (KB3 3.7: hàng về đủ thì điền sẵn)', () => {
  it('phiếu mới mọi dòng 0: điền SL NCC giao bằng còn phải nhận', () => {
    const lines = [line({ outstanding: 20, announced: '0' }), line({ outstanding: 5, announced: '' })];
    expect(prefillFullDelivery(lines)).toEqual([
      { announced: '20' },
      { announced: '5' },
    ]);
  });

  it('đã có số đếm hoặc không còn gì phải nhận thì không điền', () => {
    expect(prefillFullDelivery([line({ outstanding: 20, announced: '20' })])).toBeNull();
    expect(prefillFullDelivery([line({ outstanding: 0, announced: '0' })])).toBeNull();
    expect(prefillFullDelivery([])).toBeNull();
  });
});
