import { describe, expect, it } from 'vitest';
import { countRow, lockReturns, normalizeAccepted, restoreReturns, savedCount, toCountDraft } from './receiptCount';

const row = (over: Partial<Parameters<typeof countRow>[0]> = {}) => ({
  outstanding: 22,
  announced: '22',
  defect: '0',
  returnedOnSpot: '0',
  accepted: '',
  ...over,
});

describe('countRow: số của một dòng kiểm đếm', () => {
  it('SL đạt tự tính = giao − lỗi; Giữ lại = lỗi − trả ngay', () => {
    expect(countRow(row({ defect: '7', returnedOnSpot: '6' }))).toMatchObject({
      announced: 22, defect: 7, returnedOnSpot: 6, kept: 1, accepted: 15, auto: 15, short: 0, later: 0, hand: false, needsReason: true, errors: {},
    });
  });

  it('gõ tay SL đạt ít hơn thì phần còn lại là Thiếu', () => {
    expect(countRow(row({ outstanding: 15, announced: '15', accepted: '12' }))).toMatchObject({ accepted: 12, short: 3, hand: true, needsReason: true });
  });

  it('NCC giao ít hơn còn phải nhận: chỉ là còn giao sau, không phải thiếu', () => {
    expect(countRow(row({ outstanding: 20, announced: '12' }))).toMatchObject({ accepted: 12, short: 0, later: 8, needsReason: false, errors: {} });
  });

  it('ô Hàng lỗi, Trả ngay trống tính là 0; SL NCC giao bắt buộc', () => {
    expect(countRow(row({ defect: '', returnedOnSpot: ' ' }))).toMatchObject({ defect: 0, returnedOnSpot: 0, accepted: 22, errors: {} });
    expect(countRow(row({ announced: '' }))).toMatchObject({ announced: null, accepted: null, short: null, errors: { announced: 'Nhập SL NCC giao' } });
  });

  it('chữ sai: báo ở đúng ô, số suy ra từ nó là null', () => {
    expect(countRow(row({ defect: 'abc' }))).toMatchObject({ kept: null, accepted: null, errors: { defect: 'Hàng lỗi là số nguyên' } });
    expect(countRow(row({ returnedOnSpot: '-1' })).errors).toEqual({ returnedOnSpot: 'Trả ngay không được âm' });
    expect(countRow(row({ outstanding: 2000, announced: '1.200' })).announced).toBe(1200);
  });

  it('lỗi không quá giao, trả ngay không quá lỗi, đạt không quá giao − lỗi', () => {
    expect(countRow(row({ defect: '25' })).errors).toEqual({ defect: 'Không được quá SL NCC giao (22)' });
    expect(countRow(row({ defect: '2', returnedOnSpot: '5' })).errors).toEqual({ returnedOnSpot: 'Không được quá Hàng lỗi (2)' });
    expect(countRow(row({ defect: '3', accepted: '20' }))).toMatchObject({
      accepted: null, short: null, errors: { accepted: 'Không được quá 19 (SL NCC giao trừ Hàng lỗi)' },
    });
  });

  it('giao dư: báo ở SL NCC giao kèm số tối đa; hàng trả ngay không chiếm số còn phải nhận', () => {
    expect(countRow(row({ outstanding: 20, announced: '25' }))).toMatchObject({ accepted: null, max: 20, over: 5, errors: { announced: 'Giao dư 5, tối đa 20.' } });
    expect(countRow(row({ outstanding: 20, announced: '22', defect: '2', returnedOnSpot: '2' })).errors).toEqual({});
    expect(countRow(row({ outstanding: 20, announced: '25', defect: '2', returnedOnSpot: '2' })).max).toBe(22);
  });

  it('SL đạt gõ tay vượt số còn phải nhận: báo ở SL đạt', () => {
    expect(countRow(row({ outstanding: 20, announced: '25', accepted: '21' }))).toMatchObject({ max: null, errors: { accepted: 'Nhận dư 1: phiếu chỉ nhận được 20' } });
    expect(countRow(row({ outstanding: 20, announced: '25', accepted: '20' }))).toMatchObject({ short: 5, errors: {} });
  });
});

describe('normalizeAccepted', () => {
  it('gõ đúng số tự tính hoặc xoá ô thì về tự tính, số khác giữ nguyên chữ', () => {
    expect(normalizeAccepted(row({ defect: '2', accepted: '20' }))).toBe('');
    expect(normalizeAccepted(row({ accepted: ' ' }))).toBe('');
    expect(normalizeAccepted(row({ accepted: '19' }))).toBe('19');
    expect(normalizeAccepted(row({ accepted: 'abc' }))).toBe('abc');
  });
});

describe('toCountDraft: mở lại phiếu đã lưu', () => {
  const saved = { announced: 22, accepted: 15, defectKept: 1, returnedOnSpot: 6 };
  it('Hàng lỗi = giữ lại + trả ngay; đạt bằng giao − lỗi là tự tính', () => {
    expect(toCountDraft(saved)).toEqual({ announced: '22', defect: '7', returnedOnSpot: '6', accepted: '' });
  });
  it('đạt khác giao − lỗi là gõ tay', () => {
    expect(toCountDraft({ ...saved, accepted: 12 }).accepted).toBe('12');
    expect(toCountDraft({ announced: 5, accepted: 0, defectKept: 0, returnedOnSpot: 0 }).accepted).toBe('0');
  });
});

describe('savedCount: phiếu chỉ xem lấy số BE', () => {
  it('không so với số còn phải nhận (đã trừ chính phiếu này)', () => {
    expect(savedCount({ outstanding: 0, announced: 22, accepted: 14, defectKept: 1, returnedOnSpot: 6, short: 1 })).toMatchObject({
      announced: 22, defect: 7, kept: 1, accepted: 14, short: 1, needsReason: true, errors: {},
    });
  });
});

describe('đổi cách kiểm', () => {
  const lines = [
    { lineId: 'a', defect: '7', returnedOnSpot: '6' },
    { lineId: 'b', defect: '2', returnedOnSpot: '0' },
    { lineId: 'c', defect: '3', returnedOnSpot: '2' },
  ];

  it('Kiểm sau: nhớ số trả ngay của từng dòng có số', () => {
    expect(lockReturns(lines)).toEqual([
      { lineId: 'a', returnedOnSpot: '6', moved: 6 },
      { lineId: 'c', returnedOnSpot: '2', moved: 2 },
    ]);
  });

  it('số trả ngay vượt hàng lỗi: chỉ tính phần nằm trong hàng lỗi', () => {
    expect(lockReturns([{ lineId: 'a', defect: '2', returnedOnSpot: '5' }])).toEqual([{ lineId: 'a', returnedOnSpot: '5', moved: 2 }]);
  });

  it('đổi lại: trả số cũ, trừ dòng có hàng lỗi đã sửa xuống thấp hơn', () => {
    const now = [{ lineId: 'a', defect: '4' }, { lineId: 'b', defect: '2' }, { lineId: 'c', defect: '3' }];
    expect(restoreReturns(now, lockReturns(lines)).map((m) => m.lineId)).toEqual(['c']);
  });
});
