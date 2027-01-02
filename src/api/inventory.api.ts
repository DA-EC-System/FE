/**
 * Kho của công ty đang làm việc (UC-IN-01..03, commerio-backend#16).
 * BE lấy công ty từ token; companyId chỉ nằm trong query key.
 */

import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMutation } from './useMutation';
import { apiClient } from './client';
import { refreshTasksInBackground } from './tasks.api';
import type { PageResult } from './types';
import { useAuthStore } from '@/stores/authStore';
import type {
  RejectDecision,
  PostedOpeningDoc,
  ReorderRuleInput,
  StockDetail,
  StockDoc,
  StockDocAction,
  StockDocCreateInput,
  StockDocListParams,
  StockDocSummary,
  StockDocUpdateInput,
  StockLevel,
  StockListParams,
  StockListResult,
  ThresholdInput,
} from '@/types/inventory';

export const inventoryKeys = {
  all: (companyId: string) => ['company', companyId, 'inventory'] as const,
  stock: (companyId: string, params: StockListParams) =>
    [...inventoryKeys.all(companyId), 'stock', params] as const,
  stockDetail: (companyId: string, variantId: string) =>
    [...inventoryKeys.all(companyId), 'stock-detail', variantId] as const,
  docs: (companyId: string, params: StockDocListParams) =>
    [...inventoryKeys.all(companyId), 'docs', params] as const,
  doc: (companyId: string, id: string) => [...inventoryKeys.all(companyId), 'doc', id] as const,
};

function useCompanyId(): string {
  return useAuthStore((s) => s.companyContext?.companyId ?? '');
}

/** Ghi sổ đổi tồn, thẻ kho, danh sách phiếu, việc cần làm và yêu cầu trả → làm mới cả nhóm */
function useInvalidateInventory() {
  const qc = useQueryClient();
  const companyId = useCompanyId();
  return () => {
    refreshTasksInBackground(qc, companyId);
    return Promise.all([
      qc.invalidateQueries({ queryKey: inventoryKeys.all(companyId) }),
      // Kiểm hàng về ghi sổ thì yêu cầu trả đóng, đơn hết cờ Có yêu cầu trả (FE#60)
      qc.invalidateQueries({ queryKey: ['company', companyId, 'returns'] }),
      qc.invalidateQueries({ queryKey: ['company', companyId, 'sales'] }),
      // Phiếu kiểm kê đầu kỳ đổi trạng thái thì banner và tiến độ thiết lập gian hàng đổi theo (§18.6.11)
      qc.invalidateQueries({ queryKey: ['company', companyId, 'shops'] }),
    ]);
  };
}

/**
 * Phiếu BE trả về sau khi tạo, lưu, chuyển trạng thái là bản mới nhất: huỷ lần đọc phiếu đang chạy, ghi thẳng vào cache
 * rồi mới làm mới cả nhóm. Không huỷ thì lần đọc bắt đầu trước lệnh (vd vừa tạo phiếu đã gửi duyệt) có thể trả bản cũ
 * sau cùng: query chưa có data nên invalidate dùng lại request đó thay vì gọi lại (FE#147).
 */
function useSaveStockDoc() {
  const qc = useQueryClient();
  const companyId = useCompanyId();
  const invalidate = useInvalidateInventory();
  return async (doc: StockDoc) => {
    const key = inventoryKeys.doc(companyId, doc.id);
    await qc.cancelQueries({ queryKey: key, exact: true });
    qc.setQueryData(key, doc);
    await invalidate();
  };
}

// ---------- Tồn kho, ngưỡng (UC-IN-01, UC-IN-02) ----------

export function useStock(params: StockListParams, options: { enabled?: boolean } = {}) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: inventoryKeys.stock(companyId, params),
    enabled: Boolean(companyId) && options.enabled !== false,
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const { data } = await apiClient.get<StockListResult>('/inventory/stock', { params });
      return data;
    },
  });
}

/** Chi tiết tồn một SKU; dùng chung cho trang Tồn kho và thông báo chạm ngưỡng để cùng dạng cache */
export const stockDetailQuery = (companyId: string, variantId: string) => ({
  queryKey: inventoryKeys.stockDetail(companyId, variantId),
  queryFn: async () => (await apiClient.get<StockDetail>(`/inventory/stock/${variantId}`)).data,
});

export function useStockDetail(variantId: string | null) {
  const companyId = useCompanyId();
  return useQuery({ ...stockDetailQuery(companyId, variantId ?? ''), enabled: Boolean(companyId && variantId) });
}

export function useSetReorderRule() {
  const invalidate = useInvalidateInventory();
  return useMutation({
    mutationFn: async ({ variantId, ...body }: ReorderRuleInput & { variantId: string }) => {
      const { data } = await apiClient.put<StockLevel>(`/inventory/stock/${variantId}/reorder-rule`, body);
      return data;
    },
    onSuccess: invalidate,
  });
}

// ---------- Phiếu kho (sơ đồ B3) ----------

export function useStockDocs(params: StockDocListParams, options: { enabled?: boolean } = {}) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: inventoryKeys.docs(companyId, params),
    enabled: Boolean(companyId) && options.enabled !== false,
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const { data } = await apiClient.get<PageResult<StockDocSummary>>('/inventory/documents', { params });
      return data;
    },
  });
}

export function useStockDoc(id: string | undefined) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: inventoryKeys.doc(companyId, id ?? ''),
    enabled: Boolean(companyId && id),
    queryFn: async () => {
      const { data } = await apiClient.get<StockDoc>(`/inventory/documents/${id}`);
      return data;
    },
  });
}

export function useCreateStockDoc() {
  const saveDoc = useSaveStockDoc();
  return useMutation({
    mutationFn: async (body: StockDocCreateInput) => {
      const { data } = await apiClient.post<StockDoc>('/inventory/documents', body);
      return data;
    },
    onSuccess: saveDoc,
  });
}

export function useUpdateStockDoc() {
  const saveDoc = useSaveStockDoc();
  return useMutation({
    mutationFn: async ({ id, ...body }: StockDocUpdateInput & { id: string }) => {
      const { data } = await apiClient.put<StockDoc>(`/inventory/documents/${id}`, body);
      return data;
    },
    onSuccess: saveDoc,
  });
}

/** Chuyển trạng thái phiếu: gửi duyệt, duyệt, từ chối (kèm lý do), ghi sổ, huỷ */
export function useStockDocAction() {
  const saveDoc = useSaveStockDoc();
  return useMutation({
    mutationFn: async ({
      id,
      action,
      ...body
    }: {
      id: string;
      action: StockDocAction;
      version: number;
      reason?: string;
    }) => {
      const { data } = await apiClient.post<StockDoc>(`/inventory/documents/${id}/${action}`, body);
      return data;
    },
    onSuccess: saveDoc,
  });
}

/**
 * Ghi sổ phiếu đầu kỳ kèm ngưỡng tồn trong một giao dịch. `confirm`: người được tự duyệt ghi sổ thẳng từ nháp;
 * `approve`: duyệt phiếu người khác gửi.
 */
export function usePostOpeningStock() {
  const saveDoc = useSaveStockDoc();
  return useMutation({
    mutationFn: async ({ id, action, ...body }: { id: string; action: 'confirm' | 'approve'; version: number; thresholds: ThresholdInput[] }) => {
      const { data } = await apiClient.post<PostedOpeningDoc>(`/inventory/documents/${id}/${action}`, body);
      return data;
    },
    onSuccess: saveDoc,
  });
}

/** Xuất huỷ hàng chờ xử lý bị từ chối: nhập lại tồn hoặc trả nhà cung cấp */
export function useDecideStockDoc() {
  const saveDoc = useSaveStockDoc();
  return useMutation({
    mutationFn: async ({ id, ...body }: { id: string; decision: RejectDecision; version: number }) => {
      const { data } = await apiClient.post<StockDoc>(`/inventory/documents/${id}/decide`, body);
      return data;
    },
    onSuccess: saveDoc,
  });
}
