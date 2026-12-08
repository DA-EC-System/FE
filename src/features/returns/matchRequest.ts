import type { ReturnRequestSummary } from '@/types/returns';

type Matchable = Pick<ReturnRequestSummary, 'code' | 'returnTrackingCode' | 'order'>;

/**
 * Yêu cầu chờ hàng hoàn về khớp mã kho quét, theo đúng các mã `POST /returns/receive` nhận (commerio-backend#363):
 * mã yêu cầu, mã vận đơn chiều về (TRRET… của TikTok, JNTCR… của Lazada), mã đơn, mã đơn sàn. Không phân biệt hoa
 * thường. Nhiều yêu cầu cùng khớp (vd một đơn có hai yêu cầu chờ) thì lấy yêu cầu đầu danh sách (mới tạo trước), như BE.
 */
export function matchRequest<T extends Matchable>(items: readonly T[], raw: string): T | null {
  const code = raw.trim().toUpperCase();
  if (!code) return null;
  const same = (v: string | null | undefined) => !!v && v.trim().toUpperCase() === code;
  return items.find((r) => same(r.code) || same(r.returnTrackingCode) || same(r.order.code) || same(r.order.externalOrderId)) ?? null;
}
