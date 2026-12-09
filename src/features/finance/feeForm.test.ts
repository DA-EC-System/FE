import { describe, expect, it } from 'vitest';
import {
  feeEditedFrom,
  feeFormFrom,
  feePayload,
  feeTotalText,
  parsePct,
  samePayload,
  taxFieldsOf,
  taxFormFrom,
  taxPayloads,
} from './feeForm';

// Biểu phí mẫu TikTok trên staging (finance.fee_templates, đợt 09/12/2026)
const STANDARD = { fixedPct: 14, transactionPct: 6, servicePct: 0, optionalPct: 0, perItemFee: 3000, returnFee: 0 };
const MALL = { ...STANDARD, fixedPct: 16 };

describe('feeFormFrom: điền sẵn từ biểu phí mẫu', () => {
  it('số 0 hiện là "0", tiền có phân cách nghìn, ô làm tròn vắng lấy mặc định của BE', () => {
    expect(feeFormFrom(STANDARD)).toEqual({
      fixedPct: '14',
      transactionPct: '6',
      servicePct: '0',
      optionalPct: '0',
      perItemFee: '3.000',
      returnFee: '0',
      roundStep: '1.000',
      roundEnding: '0',
    });
  });

  it('sàn chưa có mẫu: các ô phí trống, ô làm tròn vẫn có mặc định', () => {
    const v = feeFormFrom(null);
    expect([v.fixedPct, v.transactionPct, v.servicePct, v.optionalPct, v.perItemFee, v.returnFee]).toEqual(['', '', '', '', '', '']);
    expect([v.roundStep, v.roundEnding]).toEqual(['1.000', '0']);
  });

  it('số lẻ hiện dấu phẩy', () => {
    expect(feeFormFrom({ ...STANDARD, transactionPct: 5.5 }).transactionPct).toBe('5,5');
  });
});

describe('parsePct', () => {
  it('nhận dấu phẩy hoặc chấm; trống là null', () => {
    expect(parsePct('0,5')).toEqual({ ok: true, value: 0.5 });
    expect(parsePct('14')).toEqual({ ok: true, value: 14 });
    expect(parsePct(' ')).toEqual({ ok: true, value: null });
  });
  it('báo lỗi ngoài 0–100, quá hai số lẻ, chữ lạ', () => {
    expect(parsePct('101')).toEqual({ ok: false, error: 'Từ 0 đến 100%' });
    expect(parsePct('1,234')).toEqual({ ok: false, error: 'Tối đa hai chữ số thập phân' });
    expect(parsePct('-1')).toEqual({ ok: false, error: 'Nhập số hợp lệ' });
  });
});

describe('feePayload: payload cho POST /finance/configs/quick', () => {
  it('đọc đủ tám trường, tiền bỏ phân cách nghìn', () => {
    const r = feePayload(feeFormFrom(STANDARD));
    expect(r).toEqual({ ok: true, payload: { ...STANDARD, roundStep: 1000, roundEnding: 0 } });
  });

  it('giữ trường form không có của mẫu (hoa hồng theo category)', () => {
    const rates = [{ externalCategoryId: '1', path: 'A', fixedPct: 10 }];
    const r = feePayload(feeFormFrom(STANDARD), { ...STANDARD, categoryRates: rates });
    expect(r.ok && r.payload.categoryRates).toEqual(rates);
  });

  it('ô trống báo thiếu theo tên ô; đuôi giá không nhỏ hơn bậc thì báo ở ô đuôi', () => {
    const empty = feePayload(feeFormFrom(null));
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.errors.fixedPct).toBe('Nhập phí hoa hồng');
    const r = feePayload({ ...feeFormFrom(STANDARD), roundEnding: '1.000' });
    expect(r).toEqual({ ok: false, errors: { roundEnding: 'Đuôi giá phải nhỏ hơn bậc làm tròn' } });
    const zero = feePayload({ ...feeFormFrom(STANDARD), roundStep: '0' });
    expect(zero).toEqual({ ok: false, errors: { roundStep: 'Bậc làm tròn giá ít nhất 1 đồng' } });
  });
});

describe('dòng tổng phí', () => {
  it('cộng bốn ô % và phí mỗi món', () => {
    expect(feeTotalText(feeFormFrom(STANDARD))).toBe('20% + 3.000 đ/món');
    expect(feeTotalText(feeFormFrom(MALL))).toBe('22% + 3.000 đ/món');
  });
  it('ô đang trống hoặc sai tính là 0; không có phí mỗi món thì chỉ phần %', () => {
    expect(feeTotalText({ ...feeFormFrom(null), fixedPct: '4,5', transactionPct: 'x' })).toBe('4,5%');
  });
  it('không lệch số lẻ khi cộng', () => {
    expect(feeTotalText({ ...feeFormFrom(null), fixedPct: '0,1', transactionPct: '0,2' })).toBe('0,3%');
  });
});

describe('feeEditedFrom, samePayload', () => {
  it('chỉ coi là đã sửa khi số khác, không theo cách gõ', () => {
    const t = feeFormFrom(STANDARD);
    expect(feeEditedFrom({ ...t, perItemFee: '3000' }, t)).toBe(false);
    expect(feeEditedFrom({ ...t, fixedPct: '15' }, t)).toBe(true);
  });
  it('bản đang áp dụng trùng form thì cùng nội dung (không lưu lại)', () => {
    expect(samePayload({ ...STANDARD }, { ...STANDARD, roundStep: 1000, roundEnding: 0 })).toBe(true);
    expect(samePayload({ ...STANDARD }, { ...MALL, roundStep: 1000, roundEnding: 0 })).toBe(false);
    expect(samePayload(null, STANDARD)).toBe(false);
  });
});

describe('thuế ở bước 1', () => {
  it('ô theo loại hình', () => {
    expect(taxFieldsOf('company')).toEqual(['outputVatPct']);
    expect(taxFieldsOf('household')).toEqual(['vatPct', 'pitPct']);
    expect(taxFieldsOf('individual')).toEqual(['vatPct', 'pitPct']);
    expect(taxFieldsOf('')).toEqual([]);
  });

  it('chưa có cấu hình: ô trống, không có số mặc định', () => {
    expect(taxFormFrom(null, null)).toEqual({ regime: '', vatPct: '', pitPct: '', outputVatPct: '' });
  });

  it('hộ kinh doanh: gửi hai ô, ô GTGT đầu ra là 0, ngưỡng rỗng', () => {
    const r = taxPayloads({ regime: 'household', vatPct: '1', pitPct: '0,5', outputVatPct: '' });
    expect(r).toEqual({ ok: true, regime: { regime: 'household' }, rules: { vatPct: 1, pitPct: 0.5, outputVatPct: 0, milestones: [] } });
  });

  it('doanh nghiệp: chỉ thuế suất đầu ra; ô sàn khấu trừ gửi 0 dù còn chữ cũ; giữ ngưỡng của bản đang áp', () => {
    const r = taxPayloads({ regime: 'company', vatPct: '1', pitPct: '0,5', outputVatPct: '10' }, { milestones: [500000000] });
    expect(r).toEqual({ ok: true, regime: { regime: 'company' }, rules: { vatPct: 0, pitPct: 0, outputVatPct: 10, milestones: [500000000] } });
  });

  it('thiếu loại hình hoặc ô đang hiện thì báo lỗi ở ô đó', () => {
    expect(taxPayloads({ regime: '', vatPct: '', pitPct: '', outputVatPct: '' })).toEqual({ ok: false, errors: { regime: 'Chọn loại hình kinh doanh' } });
    expect(taxPayloads({ regime: 'company', vatPct: '', pitPct: '', outputVatPct: '' })).toEqual({
      ok: false,
      errors: { outputVatPct: 'Nhập thuế suất GTGT đầu ra' },
    });
  });
});
