import type { StatusChange } from '@/lib/stateMachine';
import type { DocRef } from './inventory';

/** purchasing.suppliers */
export interface Supplier {
  id: string;
  name: string;
  phone: string;
  email: string;
  address: string;
  note: string;
  active: boolean;
  version: number;
  createdAt: string;
}

export interface SupplierInput {
  name: string;
  phone: string;
  email: string;
  address: string;
  note: string;
  active: boolean;
  version?: number;
}

/** Kỳ báo cáo theo ngày ghi sổ phiếu nhận, yyyy-mm-dd giờ VN, tính cả hai đầu */
export interface SupplierReportParams {
  from?: string;
  to?: string;
}

/** Báo cáo theo nhà cung cấp (sơ đồ A2): số phiếu từng giao thiếu, tỉ lệ hàng lỗi */
export interface SupplierReport {
  supplierId: string;
  supplierName: string;
  receiptCount: number;
  shortReceiptCount: number;
  /** Tổng số nhận đạt + lỗi giữ lại + trả tại chỗ */
  deliveredQty: number;
  defectQty: number;
  /** defectQty / deliveredQty, null khi chưa nhận gì */
  defectRate: number | null;
}

// ---------- Đề nghị nhập (sơ đồ A1) ----------

export type PurchaseRequestStatus =
  | 'draft'
  | 'pending_approval'
  | 'changes_requested'
  | 'approved'
  | 'rejected'
  | 'ordered'
  | 'partially_received'
  | 'received'
  | 'closed_short'
  | 'cancelled';

export type PurchaseRequestAction =
  | 'submit'
  | 'withdraw'
  | 'resubmit'
  | 'approve'
  | 'request_changes'
  | 'reject'
  | 'order'
  | 'receive_partial'
  | 'receive_all'
  | 'close_short'
  | 'cancel';

/**
 * Dòng sản phẩm mới (Documents/21 §16.3, 25 §3.2, §4.2): chưa có SKU; mỗi dòng sinh một SKU khi ghi sổ phiếu nhập kho lần
 * đầu có SL đạt hoặc lỗi giữ > 0 (đổi 22/11/2026, trước là lúc duyệt).
 * `parentId` là sản phẩm cha có sẵn (giá trị phân loại theo trục của cha đó); `parentId = null` thì `parentName` là
 * cha mới, các dòng cùng `parentName` gộp một cha, trục lấy từ các dòng (tối đa 2, 422 `too_many_axes`).
 * `optionValues` là tên trục → giá trị (tên trục ≤ 15 ký tự, giá trị ≤ 20), thứ tự khoá là thứ tự trục. `groupId` chỉ
 * cần cho cha mới, cha có sẵn gửi null. BE nhận `.strict()` (commerio-backend#243).
 */
export interface NewProductInput {
  parentId: string | null;
  parentName: string | null;
  groupId: string | null;
  optionValues: Record<string, string>;
}

/** Dòng sản phẩm mới BE trả: `name` là tên hiển thị (tên cha + giá trị phân loại); sau duyệt `parentId` là cha của SKU */
export interface NewProductView extends NewProductInput {
  name: string;
  groupName: string;
  /** Bản soạn trước của cha mới (Documents/21 §16.3); dòng thêm vào cha có sẵn: null */
  draftId: string | null;
}

export interface PurchaseRequestLine {
  id: string;
  /** null khi là sản phẩm mới chưa nhập kho */
  variantId: string | null;
  sku: string | null;
  productName: string;
  attributesLabel: string;
  newProduct: NewProductView | null;
  quantity: number;
  /** Giá nhập dự kiến, chốt khi duyệt; null khi người xem không có quyền xem giá */
  unitCost: number | null;
  /** CEO loại dòng khi duyệt */
  excluded: boolean;
  /** Lý do CEO loại dòng (BE#243) */
  excludedReason: string | null;
  received: number;
  /** Lỗi giữ lại: đã trừ còn chờ, nằm ở chờ xử lý */
  defective: number;
  closedShort: number;
  /** Còn chờ = đặt − nhận − lỗi giữ − đóng thiếu */
  outstanding: number;
}

export interface PurchaseRequestLineInput {
  variantId?: string | null;
  newProduct?: NewProductInput | null;
  quantity: number;
  unitCost: number;
}

export interface PurchaseRequestSummary {
  id: string;
  number: string;
  status: PurchaseRequestStatus;
  supplier: { id: string; name: string };
  note: string;
  lineCount: number;
  totalQty: number;
  totalCost: number | null;
  outstanding: number;
  /** Suy ra: còn phiếu nhận ở trạng thái giao thiếu */
  supplierShort: boolean;
  createdBy: string;
  createdById: string;
  createdAt: string;
  version: number;
}

export interface PurchaseRequest extends PurchaseRequestSummary {
  lines: PurchaseRequestLine[];
  receipts: (DocRef & { status: GoodsReceiptStatus })[];
  /** Phiếu trả nhà cung cấp bù hàng sinh ra đề nghị này */
  sourceReturn: DocRef | null;
  /** Ngày nhà cung cấp hẹn giao (yyyy-mm-dd), có từ lúc đặt; mã đơn bên nhà cung cấp (BE#243) */
  expectedDeliveryDate: string | null;
  supplierOrderCode: string | null;
  /** Còn phiếu nhận đang kiểm: chặn đóng thiếu */
  countingReceipts: number;
  /** Bản soạn trước của các cha mới trên đề nghị (Documents/21 §16.3) */
  productDrafts: ProductDraftSummary[];
  statusHistory: StatusChange<PurchaseRequestStatus>[];
}

export interface PurchaseRequestInput {
  supplierId: string;
  note: string;
  lines: PurchaseRequestLineInput[];
  /** Lập từ phiếu trả nhà cung cấp bù hàng */
  sourceReturnId?: string | null;
  version?: number;
}

/** Thêm một dòng từ gợi ý nhập lại: vào đề nghị nháp có sẵn, hoặc lập nháp mới với nhà cung cấp */
export interface AddRequestLineInput {
  requestId: string | null;
  supplierId: string | null;
  variantId: string;
  quantity: number;
}

export interface PurchaseRequestListParams {
  page?: number;
  pageSize?: number;
  search?: string;
  status?: PurchaseRequestStatus;
  supplierId?: string;
}

// ---------- Phiếu nhận (sơ đồ A2) ----------

export type GoodsReceiptStatus = 'counting' | 'matched' | 'short' | 'resolved' | 'cancelled';
export type GoodsReceiptAction = 'post' | 'post_short' | 'auto_resolve' | 'cancel' | 'resolve';

/** Kết quả khi Kho hoặc CEO chuyển phiếu Giao thiếu sang Đã xử lý (25 §4.1) */
export type GoodsReceiptResolution = 'backfilled' | 'closed_short' | 'supplier_wrong_receipt';

/** Người giao đứng chờ kiểm, hoặc đã đi (kiểm trong 24 giờ) */
export type DeliveryMode = 'waiting' | 'left';

/** Kết quả giao thiếu */
export type ShortResolutionKind = 'follow_up' | 'close_short' | 'supplier_wrong';

export interface GoodsReceiptLine {
  /** Dòng đề nghị nhập */
  lineId: string;
  /** null khi dòng sản phẩm mới chưa ghi sổ: SKU sinh lúc nhập kho (Documents/21 §16.3) */
  variantId: string | null;
  sku: string | null;
  /** Dòng đề nghị là sản phẩm mới (cha mới hoặc thêm biến thể vào cha có sẵn) */
  isNew: boolean;
  /** Tên sản phẩm; dòng sản phẩm mới là tên cha */
  productName: string;
  /** Dòng sản phẩm mới chưa có SKU: giá trị phân loại dự kiến */
  attributesLabel: string;
  /** Còn chờ của dòng đề nghị lúc này */
  outstanding: number;
  announced: number;
  accepted: number;
  defectKept: number;
  returnedOnSpot: number;
  /** Thiếu = báo giao − nhận − lỗi giữ − trả tại chỗ */
  short: number;
  reason: string;
}

export interface GoodsReceiptLineInput {
  lineId: string;
  announced: number;
  accepted: number;
  defectKept: number;
  returnedOnSpot: number;
  reason: string;
}

export interface ShortResolution {
  kind: ShortResolutionKind;
  /** Giao bù: số phiếu nhận bù */
  followUp: DocRef | null;
  note: string;
  by: string;
  at: string;
}

export interface Attachment {
  fileId: string;
  name: string;
  url: string;
  contentType: string;
}

export interface GoodsReceiptSummary {
  id: string;
  number: string;
  status: GoodsReceiptStatus;
  request: { id: string; number: string };
  supplier: { id: string; name: string };
  deliveryMode: DeliveryMode;
  note: string;
  totalAnnounced: number;
  shortQty: number;
  createdBy: string;
  createdById: string;
  createdAt: string;
  postedBy: string | null;
  postedAt: string | null;
  version: number;
}

export interface GoodsReceipt extends GoodsReceiptSummary {
  lines: GoodsReceiptLine[];
  attachments: Attachment[];
  /** Người lập đề nghị: người ghi sổ phải khác */
  requestCreatedById: string;
  /** Phiếu giao thiếu mà phiếu này giao bù (BE#244) */
  followsUp: DocRef | null;
  shortResolution: ShortResolution | null;
  followUps: DocRef[];
  statusHistory: StatusChange<GoodsReceiptStatus>[];
}

export interface GoodsReceiptCreateInput {
  requestId: string;
  deliveryMode: DeliveryMode;
  note: string;
  /** Phiếu `short` của cùng đề nghị mà phiếu mới giao bù (BE#244) */
  followsUpReceiptId?: string;
}

export interface GoodsReceiptUpdateInput {
  deliveryMode: DeliveryMode;
  note: string;
  attachmentIds: string[];
  lines: GoodsReceiptLineInput[];
  version: number;
}

export interface ShortResolutionInput {
  kind: ShortResolutionKind;
  followUpNumber?: string;
  note: string;
  version: number;
}

export interface GoodsReceiptListParams {
  page?: number;
  pageSize?: number;
  search?: string;
  status?: GoodsReceiptStatus;
  requestId?: string;
}

// ---------- Phiếu trả nhà cung cấp (sơ đồ B4) ----------

export type SupplierReturnStatus =
  | 'draft'
  | 'pending_approval'
  | 'sent'
  | 'refunded'
  | 'replaced'
  | 'returned_to_us'
  | 'cancelled';

export type SupplierReturnAction =
  | 'submit'
  | 'send_back'
  | 'approve_send'
  | 'record_refund'
  | 'record_replaced'
  | 'record_rejected'
  | 'cancel';

/** CEO huỷ phiếu: hàng ở chờ xử lý nhập lại tồn hoặc lập phiếu xuất huỷ */
export type SupplierReturnCancelDecision = 'restock' | 'write_off';

export interface SupplierReturnLine {
  variantId: string;
  sku: string;
  productName: string;
  attributesLabel: string;
  quantity: number;
  /** Chờ xử lý hiện có của biến thể */
  quarantine: number;
  unitCost: number | null;
}

export interface SupplierReturnSummary {
  id: string;
  number: string;
  status: SupplierReturnStatus;
  supplier: { id: string; name: string } | null;
  source: DocRef | null;
  note: string;
  totalQty: number;
  createdBy: string;
  createdById: string;
  createdAt: string;
  sentAt: string | null;
  version: number;
}

export interface SupplierReturn extends SupplierReturnSummary {
  lines: SupplierReturnLine[];
  sentBy: string | null;
  sentById: string | null;
  refundAmount: number | null;
  replacementRequest: DocRef | null;
  cancelDecision: SupplierReturnCancelDecision | null;
  followUps: DocRef[];
  statusHistory: StatusChange<SupplierReturnStatus>[];
}

export interface SupplierReturnInput {
  supplierId: string | null;
  note: string;
  lines: { variantId: string; quantity: number }[];
  version?: number;
}

export interface SupplierReturnActionInput {
  version: number;
  reason?: string | null;
  refundAmount?: number;
  cancelDecision?: SupplierReturnCancelDecision;
}

export interface SupplierReturnListParams {
  page?: number;
  pageSize?: number;
  search?: string;
  status?: SupplierReturnStatus;
}

// ---------- Bản soạn trước sản phẩm mới (Documents/21 §16.3 "Bản soạn trước", 29 bước 1) ----------

/** Giá, cân nặng, kích thước gói, ngưỡng tồn của biến thể; null là chưa đặt (ở `variants`: dùng `variantDefaults`) */
export interface VariantFacts {
  standardPrice: number | null;
  targetNetPrice: number | null;
  weightG: number | null;
  lengthMm: number | null;
  widthMm: number | null;
  heightMm: number | null;
  minQty: number | null;
}

/** Ô sửa được ở bản soạn; `standardPrice` không còn ô nhập (Thành chốt 02/01/2027) */
export type VariantFactKey = Exclude<keyof VariantFacts, 'standardPrice'>;

/** Không có giá nhập, số lượng: người có `catalog.product.manage` mà không có quyền nhập hàng vẫn mở được */
export interface ProductDraftSummary {
  id: string;
  requestId: string;
  requestNumber: string;
  requestStatus: PurchaseRequestStatus;
  supplierName: string;
  expectedDeliveryDate: string | null;
  parentName: string;
  groupId: string | null;
  groupName: string;
  /** Như độ hoàn thiện 17.1, tính trên bản soạn; khoá như `VariantMissing` */
  readiness: { missing: string[] };
  /** Có khi nhập kho đã tạo sản phẩm; từ đó phần sản phẩm chỉ đọc */
  productId: string | null;
  version: number;
}

/** Giá trị thuộc tính sản phẩm đã soạn, cùng dạng `SpecInput` gửi lên */
export interface DraftSpecValue {
  fieldId: string;
  optionIds?: string[];
  newValues?: string[];
  value?: string;
}

export interface ProductDraft extends ProductDraftSummary {
  description: string;
  brand: string | null;
  originCountry: string | null;
  images: { fileId: string; url: string }[];
  sizeChart: { fileId: string; url: string } | null;
  specs: DraftSpecValue[];
  /** Tên thuộc tính biến thể gắn ảnh */
  imageAxis: string | null;
  optionImages: { axis: string; value: string; fileId: string; url: string }[];
  variantDefaults: VariantFacts;
  /** Mọi tổ hợp của cha mới trên đề nghị; `variantId` có khi tổ hợp đó đã nhập kho */
  variants: ({ optionValues: Record<string, string>; variantId: string | null } & VariantFacts)[];
}

export type VariantFactsInput = Partial<Record<VariantFactKey, number | null>>;

/** PUT: trường vắng giữ nguyên. Sản phẩm đã tạo thì chỉ gửi `variants` của tổ hợp chưa có SKU */
export interface ProductDraftInput {
  description?: string;
  brand?: string | null;
  originCountry?: string | null;
  imageFileIds?: string[];
  sizeChartFileId?: string | null;
  specs?: DraftSpecValue[];
  imageAxis?: string | null;
  optionImages?: { axis: string; value: string; fileId: string }[];
  variantDefaults?: VariantFactsInput;
  variants?: ({ optionValues: Record<string, string> } & VariantFactsInput)[];
  version: number;
}

export interface ProductDraftListParams {
  /** Mặc định true: chỉ bản chưa tạo sản phẩm */
  pending?: boolean;
  page?: number;
  pageSize?: number;
}
