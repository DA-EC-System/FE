/**
 * Report types — số liệu kinh doanh của trang chủ: tổng quan, chuỗi theo ngày (UC-RP-01).
 * Hợp đồng theo Documents/21 mục 12.7, 12.8, BE ở commerio-backend#29 (PR #60).
 */

/** Tiền là số nguyên đồng. `cogs`, `profit` là `null` khi người xem thiếu `inventory.cost.view` */
export interface ReportFigures {
  revenue: number;
  cashCollected: number;
  platformFee: number;
  paymentFee: number;
  shippingFee: number;
  cogs: number | null;
  profit: number | null;
  /** Lãi của đơn sàn đã quyết toán (số thật); `null` như `profit` (Documents/21 mục 21.5) */
  profitSettled: number | null;
  /** Lãi của đơn còn dòng ước tính; `profitSettled + profitEstimated = profit` */
  profitEstimated: number | null;
  /** Có ngày chưa đối soát nên phí sàn đang tính 0 */
  feesPending: boolean;
}

interface ReportHead {
  /** yyyy-mm-dd giờ VN, khoảng BE thực dùng (mặc định 30 ngày tới hôm nay) */
  from: string;
  to: string;
  /** Lần tính lại gần nhất; `null` khi khoảng chưa có số */
  asOf: string | null;
}

export type ReportOverview = ReportHead & ReportFigures;

export interface DailyFigures extends ReportFigures {
  day: string;
}

export interface ReportDaily extends ReportHead {
  items: DailyFigures[];
}

export type ReportKind = 'overview' | 'daily';
