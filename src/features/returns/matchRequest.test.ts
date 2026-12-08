import { describe, expect, it } from 'vitest';
import { matchRequest } from './matchRequest';

const req = (code: string, orderCode: string, externalOrderId: string | null, returnTrackingCode: string | null) => ({
  code,
  returnTrackingCode,
  order: { id: code, code: orderCode, externalOrderId },
});

describe('matchRequest (commerio-backend#363)', () => {
  const tiktok = req('YCT-000027', 'DH-000101', '577012345678901234', 'TRRET171101');
  const lazada = req('YCT-000028', 'DH-000102', '480123456789', 'JNTCR0012345678');
  const items = [tiktok, lazada];

  it('khớp mã yêu cầu', () => {
    expect(matchRequest(items, 'YCT-000028')).toBe(lazada);
  });

  it('khớp mã vận đơn chiều về của TikTok và Lazada, không phân biệt hoa thường, bỏ khoảng trắng', () => {
    expect(matchRequest(items, 'TRRET171101')).toBe(tiktok);
    expect(matchRequest(items, ' jntcr0012345678 ')).toBe(lazada);
  });

  it('khớp mã đơn và mã đơn sàn', () => {
    expect(matchRequest(items, 'dh-000101')).toBe(tiktok);
    expect(matchRequest(items, '480123456789')).toBe(lazada);
  });

  it('mã rỗng hoặc không khớp thì null; trường null không khớp với gì', () => {
    expect(matchRequest(items, '  ')).toBeNull();
    expect(matchRequest(items, 'KH-000001')).toBeNull();
    expect(matchRequest([req('YCT-1', 'DH-1', null, null)], 'null')).toBeNull();
  });

  it('một đơn có hai yêu cầu chờ thì lấy yêu cầu đầu danh sách (mới tạo trước), như BE', () => {
    const newer = req('YCT-000030', 'DH-000101', '577012345678901234', null);
    expect(matchRequest([newer, tiktok], 'DH-000101')).toBe(newer);
  });
});
