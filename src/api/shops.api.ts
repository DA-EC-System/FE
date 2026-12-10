/**
 * API gian hàng của công ty đang làm việc (module channel, UC-CH-01, UC-CH-02).
 * Không truyền companyId lên URL: BE lấy công ty từ token đã chọn (RLS theo company_id).
 * companyId chỉ nằm trong query key để cache không lẫn giữa các công ty.
 * Hợp đồng Documents/21 §18.1: danh sách không phân trang, FE lọc tại client.
 */

import { useCallback, useMemo } from 'react';
import { queryOptions, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMutation } from './useMutation';
import { apiClient } from './client';
import { invalidateCompanyData } from './tasks.api';
import { onboardingKey } from './onboarding.api';
import { salesKeys } from './sales.api';
import { fulfillmentKeys } from './fulfillment.api';
import { syncRunActive } from '@/lib/machines/channel';
import { useAuthStore } from '@/stores/authStore';
import { useCan, useModuleEnabled } from '@/hooks/usePermission';
import { PERMISSIONS } from '@/utils/permissions';
import type {
  ApplyCategoryResult,
  CascadeOptionList,
  CategorySuggestionList,
  ChannelListing,
  OutsideChangeAction,
  MappingDecision,
  ListingMatchInput,
  ListingMatchPreview,
  CreateVariantResult,
  MatchBulkPair,
  MatchBulkResult,
  ListingRow,
  Marketplace,
  ListingSyncResult,
  SyncRun,
  PlatformCategoryDetail,
  PlatformCategoryList,
  PlatformCategorySyncResult,
  ProductSpecInput,
  ProductSpecResult,
  PriceQuoteItem,
  PriceQuoteRow,
  PushListingsInput,
  PushResult,
  RemoteSkuList,
  Shop,
  ShopList,
  ShopPlatformList,
  ShopAuthorizeUrl,
  ShopCallbackInput,
  ShopCallbackResult,
  ShopConnectInput,
  ShopDeleteInput,
  ProductListingsResponse,
  ShopDeleteResult,
  ShopDisconnectInput,
  ShopOpeningStocktakeRestart,
  ShopTokenInput,
  ShopUpdateInput,
} from '@/types/shop';

export const shopKeys = {
  all: (companyId: string) => ['company', companyId, 'shops'] as const,
  list: (companyId: string) => [...shopKeys.all(companyId), 'list'] as const,
  platforms: (companyId: string) => [...shopKeys.all(companyId), 'platforms'] as const,
  detail: (companyId: string, id: string) => [...shopKeys.all(companyId), 'detail', id] as const,
  listings: (companyId: string, id: string) => [...shopKeys.all(companyId), 'listings', id] as const,
  remoteSkus: (companyId: string, id: string) => [...shopKeys.all(companyId), 'remote-skus', id] as const,
  syncRun: (companyId: string, shopId: string, runId: string) => [...shopKeys.all(companyId), 'sync-run', shopId, runId] as const,
  remoteSkusRefresh: (companyId: string, id: string) => [...shopKeys.all(companyId), 'remote-skus-refresh', id] as const,
  setup: (companyId: string, id: string) => [...shopKeys.all(companyId), 'setup', id] as const,
  platformCategories: (companyId: string, platform: string) =>
    [...shopKeys.all(companyId), 'platform-categories', platform] as const,
  platformCategoryList: (companyId: string, platform: string, params: PlatformCategoryParams) =>
    [...shopKeys.platformCategories(companyId, platform), 'list', params.search ?? '', params.parentId ?? ''] as const,
  platformCategory: (companyId: string, platform: string, externalId: string) =>
    [...shopKeys.platformCategories(companyId, platform), 'detail', externalId] as const,
  cascade: (companyId: string, platform: string, externalId: string, code: string, path: string) =>
    [...shopKeys.platformCategories(companyId, platform), 'cascade', externalId, code, path] as const,
  suggestions: (companyId: string, shopId: string, productId: string) =>
    [...shopKeys.all(companyId), 'category-suggestions', shopId, productId] as const,
  productSpec: (companyId: string, productId: string, platform: string) =>
    [...shopKeys.all(companyId), 'product-spec', productId, platform] as const,
  productListings: (companyId: string, productId: string) => [...shopKeys.all(companyId), 'product-listings', productId] as const,
};

/** `search` (≥ 2 ký tự) hoặc `parentId`; không gửi gì là cấp gốc (Documents/21 §18.5) */
export interface PlatformCategoryParams {
  search?: string;
  parentId?: string;
}

function useCompanyId(): string {
  return useAuthStore((s) => s.companyContext?.companyId ?? '');
}

/** Gian hàng, số SKU đã ghép và SKU sàn liên quan nhau → làm mới cả nhóm */
/**
 * Nối, ngắt gian hàng đổi cả tiến độ thiết lập (`GET /onboarding`, bước Kết nối gian hàng): đọc lại cả hai, không thì
 * wizard giữ bản cũ trong `staleTime` và nút Tiếp còn khoá sau khi uỷ quyền xong
 */
function useInvalidateShops() {
  const qc = useQueryClient();
  const companyId = useCompanyId();
  return () =>
    Promise.all([qc.invalidateQueries({ queryKey: shopKeys.all(companyId) }), qc.invalidateQueries({ queryKey: onboardingKey(companyId) })]);
}

export function useShops(options: { enabled?: boolean } = {}) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: shopKeys.list(companyId),
    enabled: Boolean(companyId) && (options.enabled ?? true),
    queryFn: async (): Promise<ShopList> => {
      const { data } = await apiClient.get<ShopList>('/channel/shops');
      return data;
    },
  });
}

/** Tên của gian hàng theo id; `fallback` là tên BE gửi kèm (thường là tên trên sàn) */
export type ShopLabel = (shopId: string | null | undefined, fallback: string) => string;

/**
 * Tên hiển thị của gian hàng theo id (FE#464). Object lồng của BE (đơn, yêu cầu trả, quyết toán, readiness…) chỉ có
 * `shopName` là tên trên sàn, có khi là mã thô `SANDBOX_VN…`: tra tên hiển thị trong danh sách gian hàng.
 * Người không có quyền `channel.shop.view` (hoặc phân hệ Kênh bán tắt) thì không gọi danh sách, giữ `fallback`.
 */
export function useShopLabel(): ShopLabel {
  const can = useCan();
  const on = useModuleEnabled('channel') && can(PERMISSIONS.shopView);
  const items = useShops({ enabled: on }).data?.items;
  return useMemo(() => {
    const names = new Map((on && items ? items : []).map((s) => [s.id, s.displayName?.trim() || s.shopName]));
    return (shopId, fallback) => (shopId ? names.get(shopId) : undefined) || fallback;
  }, [on, items]);
}

export function useShopPlatforms(options: { enabled?: boolean } = {}) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: shopKeys.platforms(companyId),
    enabled: Boolean(companyId) && (options.enabled ?? true),
    retry: false,
    queryFn: async (): Promise<ShopPlatformList> => {
      const { data } = await apiClient.get<ShopPlatformList>('/channel/shops/platforms');
      return data;
    },
  });
}

/**
 * `poll` trả số ms giữa hai lần đọc lại, false để dừng; dùng cho tiến độ thiết lập (§18.7.7).
 * Tab ẩn thì ngừng đọc, hiện lại thì đọc ngay.
 */
export function useShop(id: string, poll?: (shop: Shop | undefined) => number | false) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: shopKeys.detail(companyId, id),
    enabled: Boolean(companyId && id),
    ...(poll
      ? {
          refetchInterval: (query: { state: { data?: Shop } }) => poll(query.state.data),
          refetchIntervalInBackground: false,
          refetchOnWindowFocus: 'always' as const,
        }
      : {}),
    queryFn: async () => {
      const { data } = await apiClient.get<Shop>(`/channel/shops/${id}`);
      return data;
    },
  });
}

/** Bắt đầu OAuth: BE sinh state và trả trang uỷ quyền của sàn (§18.4) */
export function useConnectShop() {
  return useMutation({
    mutationFn: async ({ platform, shopId }: ShopConnectInput) => {
      const { data } = await apiClient.get<ShopAuthorizeUrl>(`/channel/shops/${platform}/authorize-url`, {
        params: shopId ? { shopId } : undefined,
      });
      return data;
    },
  });
}

/** Sàn chuyển về FE kèm code và state; BE đổi code lấy token và lưu gian hàng */
export function useShopCallback() {
  const invalidate = useInvalidateShops();
  return useMutation({
    mutationFn: async ({ platform, ...input }: ShopCallbackInput & { platform: Marketplace }) => {
      const { data } = await apiClient.post<ShopCallbackResult>(`/channel/shops/${platform}/callback`, input);
      return data;
    },
    onSuccess: invalidate,
  });
}

/** Shop thử không đi OAuth được: dán token, BE lấy thông tin shop rồi tạo (201) hoặc nối lại (200) */
export function useConnectShopByToken() {
  const invalidate = useInvalidateShops();
  return useMutation({
    mutationFn: async ({ platform, ...input }: ShopTokenInput & { platform: string }) => {
      const { data } = await apiClient.post<ShopCallbackResult>(`/channel/shops/${platform}/token`, input);
      return data;
    },
    onSuccess: invalidate,
  });
}

/** Sửa hạn trả hàng của gian hàng (§18.4, FE#273); trả Shop mới */
export function useUpdateShop() {
  const qc = useQueryClient();
  const companyId = useCompanyId();
  const invalidate = useInvalidateShops();
  return useMutation({
    mutationFn: async ({ id, ...input }: ShopUpdateInput & { id: string }) => {
      const { data } = await apiClient.patch<Shop>(`/channel/shops/${id}`, input);
      return data;
    },
    onSuccess: (shop) => {
      qc.setQueryData(shopKeys.detail(companyId, shop.id), shop);
      return invalidate();
    },
  });
}

/** Ngắt mềm; zeroStock: đặt tồn trên sàn về 0 trước khi ngắt */
export function useDisconnectShop() {
  const invalidate = useInvalidateShops();
  return useMutation({
    mutationFn: async ({ id, ...input }: ShopDisconnectInput & { id: string }) => {
      const { data } = await apiClient.post<Shop>(`/channel/shops/${id}/disconnect`, input);
      return data;
    },
    onSuccess: invalidate,
  });
}

/**
 * Xoá hẳn gian hàng đã ngắt cùng đơn, kiện, sổ tiền (commerio-backend#398). Xong thì làm mới mọi truy vấn của công ty:
 * đơn, kiện, yêu cầu trả, sổ tiền, đối soát, báo cáo, tổng quan đều mất phần của gian hàng
 */
export function useDeleteShop() {
  const qc = useQueryClient();
  const companyId = useCompanyId();
  return useMutation({
    mutationFn: async ({ id, ...input }: ShopDeleteInput & { id: string }) => {
      const { data } = await apiClient.delete<ShopDeleteResult>(`/channel/shops/${id}`, { data: input });
      return data;
    },
    onSuccess: () => invalidateCompanyData(qc, companyId),
  });
}

/** Lập lại phiếu kiểm kê đầu kỳ khi phiếu cũ bị từ chối hoặc đã huỷ (§18.6.11) */
export function useRestartOpeningStocktake() {
  const qc = useQueryClient();
  const companyId = useCompanyId();
  const invalidate = useInvalidateShops();
  return useMutation({
    mutationFn: async (id: string) => {
      const { data } = await apiClient.post<ShopOpeningStocktakeRestart>(`/channel/shops/${id}/opening-stocktake`);
      return data;
    },
    onSuccess: (data) => {
      qc.setQueryData(shopKeys.detail(companyId, data.shop.id), data.shop);
      return invalidate();
    },
  });
}

/**
 * Kiểm lại gian hàng đã bán được trên sàn chưa (onboarding 09/12/2026, `POST /channel/shops/:id/readiness/recheck`,
 * cần `channel.shop.connect`): trả `Shop` kèm `sellingReadiness` mới; ghi vào cache chi tiết rồi đọc lại danh sách.
 */
export function useRecheckReadiness(shopId: string) {
  const qc = useQueryClient();
  const companyId = useCompanyId();
  const invalidate = useInvalidateShops();
  return useMutation({
    mutationFn: async () => (await apiClient.post<Shop>(`/channel/shops/${shopId}/readiness/recheck`)).data,
    onSuccess: (shop) => {
      qc.setQueryData(shopKeys.detail(companyId, shopId), shop);
      void invalidate();
    },
  });
}

export function useSyncShop() {
  const invalidate = useInvalidateShops();
  const qc = useQueryClient();
  const companyId = useCompanyId();
  return useMutation({
    mutationFn: async (id: string) => {
      // Documents/21 §14: kéo đơn ngay, trả số đơn đã lấy chi tiết, số đơn mới, số đơn đổi
      const { data } = await apiClient.post<{ pulled: number; created: number; updated: number }>(
        `/channel/shops/${id}/orders/pull`,
      );
      return data;
    },
    onSuccess: () => {
      void invalidate();
      // Đơn mới, đơn đổi hiện ngay ở trang Đơn hàng và Kiện hàng (commerio-backend#611)
      void qc.invalidateQueries({ queryKey: salesKeys.all(companyId) });
      void qc.invalidateQueries({ queryKey: fulfillmentKeys.all(companyId) });
    },
  });
}

/**
 * Kéo lại riêng một đơn sàn kèm kiện (commerio-backend#611, Documents/21 "Lấy đơn"), cho nút ở chi tiết đơn và chi tiết
 * kiện. Đơn đổi có thể chạm tồn, thanh toán: làm mới mọi dữ liệu công ty như thao tác kiện.
 */
export function usePullOrder() {
  const qc = useQueryClient();
  const companyId = useCompanyId();
  return useMutation({
    mutationFn: async (orderId: string) => (await apiClient.post<{ updated: boolean }>(`/channel/orders/${orderId}/pull`)).data,
    onSuccess: () => invalidateCompanyData(qc, companyId),
  });
}

/** Mọi biến thể đang bán kèm giá theo gian hàng và ghép SKU; lọc, phân trang phía client */
/**
 * `poll` trả số ms giữa hai lần đọc lại, false để dừng; dùng theo dõi listing đang đẩy (§18.6.4).
 * Tab ẩn thì ngừng đọc, hiện lại thì đọc ngay một lần.
 */
export function useShopListings(id: string, poll?: (items: ListingRow[] | undefined) => number | false) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: shopKeys.listings(companyId, id),
    enabled: Boolean(companyId && id),
    ...(poll
      ? {
          refetchInterval: (query: { state: { data?: ListingRow[] } }) => poll(query.state.data),
          refetchIntervalInBackground: false,
          refetchOnWindowFocus: 'always' as const,
        }
      : {}),
    queryFn: async () => {
      const { data } = await apiClient.get<{ items: ListingRow[] }>(`/channel/shops/${id}/listings`);
      return data.items;
    },
  });
}

/** Khoảng hỏi lại `GET remote-skus` khi lượt tải SKU sàn đang chạy (§18.3, BE#361) */
export const REMOTE_REFRESH_POLL_MS = 3000;

/** Hỏi lại khi lượt tải đang chạy, thôi khi `refresh.status` khác `running` (FE#315) */
export const remoteSkusPollMs = (data: RemoteSkuList | undefined): number | false =>
  data?.refresh?.status === 'running' ? REMOTE_REFRESH_POLL_MS : false;

/**
 * SKU đang có trên sàn, đọc bản sao BE lưu (§18.3). Lượt tải nền đang chạy thì hỏi lại tới khi xong: dữ liệu mới về cùng
 * lần hỏi cuối, bảng tự cập nhật
 */
export function useRemoteSkus(id: string, enabled: boolean) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: shopKeys.remoteSkus(companyId, id),
    enabled: Boolean(companyId && id) && enabled,
    retry: false,
    refetchInterval: (query: { state: { data?: RemoteSkuList } }) => remoteSkusPollMs(query.state.data),
    queryFn: async () => {
      const { data } = await apiClient.get<RemoteSkuList>(`/channel/shops/${id}/remote-skus`);
      return data;
    },
  });
}

/**
 * Nút Tải lại (§18.3, BE#361): POST trả cùng hình `GET remote-skus`, 202 khi xếp lượt nền (hoặc đang có lượt chạy), 200
 * khi lần đọc trọn trước còn trong 60 giây. Ghi thẳng vào bản sao; lượt chạy thì `useRemoteSkus` hỏi lại tới khi xong
 */
export function useRefreshRemoteSkus() {
  const companyId = useCompanyId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (shopId: string) => {
      const { data } = await apiClient.post<RemoteSkuList>(`/channel/shops/${shopId}/remote-skus/refresh`);
      return data;
    },
    onSuccess: (data, shopId) => queryClient.setQueryData(shopKeys.remoteSkus(companyId, shopId), data),
  });
}

/** Xem trước số sẽ đẩy khi chọn một cặp trong hộp ghép (§18.3, commerio-backend#460); không gọi sàn, không ghi */
export function useMatchPreview(shopId: string, pair: { externalSkuId: string; variantId: string } | null) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: [...shopKeys.all(companyId), 'match-preview', shopId, pair?.externalSkuId, pair?.variantId] as const,
    enabled: Boolean(companyId && shopId && pair),
    retry: false,
    staleTime: 30_000,
    queryFn: async () => {
      const { data } = await apiClient.get<ListingMatchPreview>(`/channel/shops/${shopId}/listings/match-preview`, {
        params: pair!,
      });
      return data;
    },
  });
}

/**
 * Ghép SKU sàn với biến thể hoặc "không quản tồn" (§18.6.5). `pending` (202): người làm không tự duyệt được, ghép chờ CEO
 * duyệt và ghép cũ giữ nguyên
 */
export function useMatchListing() {
  const invalidate = useInvalidateShops();
  return useMutation({
    mutationFn: async ({ shopId, ...input }: ListingMatchInput & { shopId: string }) => {
      const res = await apiClient.post<ChannelListing>(`/channel/shops/${shopId}/listings/match`, input);
      return { listing: res.data, pending: res.status === 202 };
    },
    onSuccess: invalidate,
  });
}

/** Gỡ khỏi sàn: giữ ghép để đẩy lại sau */
/**
 * Liên kết nhiều cặp SKU sàn ↔ SKU kho một lần (Documents/21 §18.9 R2, ≤ 100 cặp). HTTP 200 kể cả khi có cặp lỗi; kết quả
 * theo từng cặp. Chia lô 100 cặp
 */
export function useMatchBulk() {
  const invalidate = useInvalidateShops();
  return useMutation({
    mutationFn: async ({ shopId, pairs }: { shopId: string; pairs: MatchBulkPair[] }) => {
      const results: MatchBulkResult[] = [];
      for (let i = 0; i < pairs.length; i += 100) {
        const { data } = await apiClient.post<{ results: MatchBulkResult[] }>(`/channel/shops/${shopId}/listings/match-bulk`, {
          pairs: pairs.slice(i, i + 100),
        });
        results.push(...data.results);
      }
      return results;
    },
    onSettled: invalidate,
  });
}

/**
 * Tạo SKU kho từ SKU sàn rồi liên kết, ngoài thiết lập gian hàng (Documents/21 §18.9 R2): cùng luật dòng `create: true`
 * của `POST /setup`; `groupId` là danh mục sản phẩm của sản phẩm mới
 */
export function useCreateVariantFromRemote() {
  const invalidate = useInvalidateShops();
  return useMutation({
    mutationFn: async ({ shopId, externalSkuId, groupId }: { shopId: string; externalSkuId: string; groupId: string }) => {
      const { data } = await apiClient.post<CreateVariantResult>(
        `/channel/shops/${shopId}/remote-skus/${encodeURIComponent(externalSkuId)}/create-variant`,
        { groupId },
      );
      return data;
    },
    onSettled: invalidate,
  });
}

export function useDelistListing() {
  const invalidate = useInvalidateShops();
  return useMutation({
    mutationFn: async ({ shopId, variantId, version }: { shopId: string; variantId: string; version: number }) => {
      const { data } = await apiClient.post<ChannelListing>(
        `/channel/shops/${shopId}/listings/${variantId}/delist`,
        { version },
      );
      return data;
    },
    onSuccess: invalidate,
  });
}

/** CEO quyết thay đổi ngoài app của listing (§18.3, commerio-backend#360) */
/**
 * Ghi đè giá tay của listing (FE#274, BE#225, Documents/21 §18.6.7): `price` số nguyên đồng, null bỏ ghi đè. 422
 * `below_floor` khi dưới giá thấp nhất, 409 `version_conflict` khi listing vừa đổi
 */
export function useOverrideListingPrice() {
  const invalidate = useInvalidateShops();
  return useMutation({
    mutationFn: async ({
      shopId,
      listingId,
      version,
      price,
    }: {
      shopId: string;
      listingId: string;
      version: number;
      price: number | null;
    }) => {
      const { data } = await apiClient.put<ChannelListing>(`/channel/shops/${shopId}/listings/${listingId}/price`, {
        version,
        price,
      });
      return data;
    },
    onSuccess: invalidate,
  });
}

export function useResolveOutsideChange() {
  const invalidate = useInvalidateShops();
  return useMutation({
    mutationFn: async ({
      shopId,
      listingId,
      action,
      version,
    }: {
      shopId: string;
      listingId: string;
      action: OutsideChangeAction;
      version: number;
    }) => {
      const { data } = await apiClient.post<ChannelListing>(
        `/channel/shops/${shopId}/listings/${listingId}/outside-change/${action}`,
        { version },
      );
      return data;
    },
    onSuccess: invalidate,
  });
}

/**
 * Đưa tên, mô tả, thuộc tính mới của sản phẩm lên listing đang bán (§18.3, commerio-backend#293). BE gọi sàn ngay;
 * sàn vẫn bán bản cũ thì listing giữ `live` kèm `pendingRevision` đang duyệt, sàn ngừng bán để duyệt thì `under_review`
 */
export function useUpdateListingContent() {
  const invalidate = useInvalidateShops();
  return useMutation({
    mutationFn: async ({ shopId, listingId, version }: { shopId: string; listingId: string; version: number }) => {
      const { data } = await apiClient.post<ChannelListing>(
        `/channel/shops/${shopId}/listings/${listingId}/update-content`,
        { version },
      );
      return data;
    },
    onSuccess: invalidate,
  });
}

export interface MappingDecisionInput {
  shopId: string;
  listingId: string;
  action: MappingDecision;
  version: number;
  /** Bắt buộc khi từ chối */
  reason?: string;
}

/** CEO duyệt hoặc từ chối ghép chờ (§18.6.5): duyệt thì ghép mới có hiệu lực, từ chối thì giữ ghép cũ */
export function useDecideMapping() {
  const invalidate = useInvalidateShops();
  return useMutation({
    mutationFn: async ({ shopId, listingId, action, version, reason }: MappingDecisionInput) => {
      const { data } = await apiClient.post<ChannelListing>(
        `/channel/shops/${shopId}/listings/${listingId}/mapping/${action}`,
        action === 'reject' ? { version, reason } : { version },
      );
      return data;
    },
    onSuccess: invalidate,
  });
}

/** BE nhận tối đa 20 biến thể một lần đẩy (§18.5) */
export const PUSH_BATCH = 20;

/**
 * Đẩy sản phẩm lên sàn, chạy nền (§18.6.4): BE kiểm từng dòng, xếp việc rồi trả ngay.
 * Chọn hơn 20 biến thể thì gửi nhiều lần, gộp kết quả. Lô sau lỗi cả request thì ném lỗi, lô trước đã xếp việc vẫn giữ
 */
export function usePushListings() {
  const invalidate = useInvalidateShops();
  return useMutation({
    mutationFn: async ({ shopId, variantIds, listPrices }: PushListingsInput & { shopId: string }) => {
      const results: PushResult[] = [];
      for (let i = 0; i < variantIds.length; i += PUSH_BATCH) {
        const ids = variantIds.slice(i, i + PUSH_BATCH);
        const prices = listPrices && Object.fromEntries(ids.filter((id) => id in listPrices).map((id) => [id, listPrices[id]!]));
        const body: PushListingsInput = { variantIds: ids, ...(prices && Object.keys(prices).length ? { listPrices: prices } : {}) };
        const { data } = await apiClient.post<{ results: PushResult[] }>(`/channel/shops/${shopId}/listings/push`, body);
        results.push(...data.results);
      }
      return results;
    },
    onSettled: invalidate,
  });
}

/**
 * Tính thử giá niêm yết, thực nhận, cờ dưới giá thấp nhất cho giá người bán gõ thử (Documents/21 §18.9 R1). Không ghi
 * gì nên không làm mới cache; số mặc định đã có ở `GET /channel/products/:productId/listings`
 */
export function usePriceQuote() {
  return useMutation({
    mutationFn: async ({ productId, items }: { productId: string; items: PriceQuoteItem[] }) => {
      const { data } = await apiClient.post<{ items: PriceQuoteRow[] }>(`/channel/products/${productId}/price-quote`, { items });
      return data.items;
    },
  });
}

/** Hỏi lại lượt đồng bộ đang chạy (Documents/21 §18.5 gợi ý 2–3 giây) */
export const SYNC_RUN_POLL_MS = 2_500;

/**
 * Đồng bộ tay với sàn (§18.5): BE xếp một lượt chạy nền, trả 202 `{ queued, runId }` (quyền shop.sync). Kết quả đọc bằng
 * `useSyncRun`; listing tải lại khi lượt xong (ở nơi gọi).
 */
export function useSyncListings() {
  const invalidate = useInvalidateShops();
  return useMutation({
    mutationFn: async (shopId: string) => {
      const { data } = await apiClient.post<ListingSyncResult>(`/channel/shops/${shopId}/listings/sync`);
      return data;
    },
    onSuccess: () => void invalidate(),
  });
}

/** Một lượt đồng bộ; hỏi lại tới khi `done` hoặc `failed` */
export function useSyncRun(shopId: string, runId: string | null) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: shopKeys.syncRun(companyId, shopId, runId ?? ''),
    enabled: Boolean(companyId && shopId && runId),
    refetchInterval: (q) => (syncRunActive(q.state.data) ? SYNC_RUN_POLL_MS : false),
    queryFn: async () => {
      const { data } = await apiClient.get<SyncRun>(`/channel/shops/${shopId}/listings/sync-runs/${encodeURIComponent(runId ?? '')}`);
      return data;
    },
  });
}

/**
 * Lượt người bấm gần nhất của gian hàng, để quay lại trang vẫn thấy kết quả; hỏi lại khi còn chạy. Đã có `runId` thì
 * bên gọi tắt (`enabled`) để không hỏi trùng với `useSyncRun`
 */
export function useLatestSyncRun(shopId: string, enabled = true) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: shopKeys.syncRun(companyId, shopId, 'latest'),
    enabled: Boolean(companyId && shopId) && enabled,
    refetchInterval: (q) => (syncRunActive(q.state.data) ? SYNC_RUN_POLL_MS : false),
    queryFn: async () => {
      const { data } = await apiClient.get<SyncRun | null>(`/channel/shops/${shopId}/listings/sync-runs/latest`);
      return data;
    },
  });
}

// ---------- Category và attribute của sàn (commerio-backend#400, Documents/21 §18.5) ----------

export function usePlatformCategories(platform: string, params: PlatformCategoryParams, enabled = true) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: shopKeys.platformCategoryList(companyId, platform, params),
    enabled: Boolean(companyId) && enabled,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data } = await apiClient.get<PlatformCategoryList>(`/channel/platforms/${platform}/categories`, {
        params: params.search ? { search: params.search } : params.parentId ? { parentId: params.parentId } : undefined,
      });
      return data;
    },
  });
}

/**
 * Chi tiết leaf: BE có thể gọi sàn (lấy attribute khi chưa có hoặc quá 7 ngày) nên không thử lại khi lỗi.
 * `shopId`: gian hàng đang mở trang đẩy, TikTok gọi sàn bằng token của gian hàng đó
 */
export function usePlatformCategory(platform: string, externalId: string | null, shopId?: string | null) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: shopKeys.platformCategory(companyId, platform, externalId ?? ''),
    enabled: Boolean(companyId && externalId),
    staleTime: 5 * 60_000,
    retry: false,
    queryFn: async () => {
      const { data } = await apiClient.get<PlatformCategoryDetail>(
        `/channel/platforms/${platform}/categories/${encodeURIComponent(externalId ?? '')}`,
        { params: shopId ? { shopId } : undefined },
      );
      return data;
    },
  });
}

/** Xếp một lượt đồng bộ cây chạy nền; `queued = false` khi đã có lượt chờ */
export function useSyncPlatformCategories() {
  return useMutation({
    mutationFn: async (platform: string) => {
      const { data } = await apiClient.post<PlatformCategorySyncResult>(`/channel/platforms/${platform}/categories/sync`);
      return data;
    },
  });
}

/**
 * Gợi ý category của sàn cho một sản phẩm, gọi sàn bằng token của gian hàng (§18.5). Không thử lại: lỗi
 * `product_name_too_short`, `images_missing` không đổi khi gọi lại, sàn lỗi thì BE đã gọi lại một lần
 */
export function useCategorySuggestions(shopId: string | null, productId: string, enabled = true) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: shopKeys.suggestions(companyId, shopId ?? '', productId),
    enabled: Boolean(companyId && shopId && productId) && enabled,
    staleTime: 30 * 60_000,
    retry: false,
    queryFn: async () => {
      const { data } = await apiClient.get<CategorySuggestionList>(`/channel/shops/${shopId}/category-suggestions`, {
        params: { productId },
      });
      return data;
    },
  });
}

/** Thông tin sàn của sản phẩm: một bộ mỗi sàn, mọi gian hàng của sàn dùng chung (§18.5) */
const productSpecQuery = (companyId: string, productId: string, platform: string) =>
  queryOptions({
    queryKey: shopKeys.productSpec(companyId, productId, platform),
    queryFn: async () => {
      const { data } = await apiClient.get<ProductSpecResult>(`/channel/products/${productId}/specs/${platform}`);
      return data;
    },
  });

export function useProductSpec(productId: string, platform: string, enabled = true) {
  const companyId = useCompanyId();
  return useQuery({
    ...productSpecQuery(companyId, productId, platform),
    enabled: Boolean(companyId && productId && platform) && enabled,
  });
}

/**
 * Gợi ý trục và luật trục theo một leaf chưa lưu (`GET …/specs/:platform?categoryId=`, Documents/21 §18.8.3): BE tính
 * `suggestedAxisMap`, `suggestedValueMap`, `variantCapabilities` theo leaf truyền vào, không lưu gì
 */
export function useSpecForCategory(productId: string, platform: string, categoryId: string | null) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: [...shopKeys.productSpec(companyId, productId, platform), 'category', categoryId ?? ''],
    enabled: Boolean(companyId && productId && platform && categoryId),
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data } = await apiClient.get<ProductSpecResult>(`/channel/products/${productId}/specs/${platform}`, {
        params: { categoryId },
      });
      return data;
    },
  });
}

/** Thông tin sàn của sản phẩm ở nhiều sàn cùng lúc (thanh tab trang sản phẩm, FE#417); cùng cache với `useProductSpec` */
export function useProductSpecs(productId: string | undefined, platforms: readonly string[], enabled = true) {
  const companyId = useCompanyId();
  return useQueries({
    queries: platforms.map((platform) => ({
      ...productSpecQuery(companyId, productId ?? '', platform),
      enabled: Boolean(companyId && productId) && enabled,
    })),
  });
}

/** Lưu thông tin sàn; 409 `version_conflict` mang `current` (kiểu `ProductSpecResult`) để nạp lại */
export function useSaveProductSpec() {
  const companyId = useCompanyId();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ productId, platform, input }: { productId: string; platform: string; input: ProductSpecInput }) => {
      const { data } = await apiClient.put<ProductSpecResult>(`/channel/products/${productId}/specs/${platform}`, input);
      return data;
    },
    onSuccess: (data, { productId, platform }) => {
      qc.setQueryData(shopKeys.productSpec(companyId, productId, platform), data);
      // Danh sách "sản phẩm đang dùng" của leaf ở trang Nhóm hàng & thuộc tính đổi theo
      void qc.invalidateQueries({ queryKey: shopKeys.platformCategories(companyId, platform) });
    },
  });
}

/** Giá trị cấp kế của attribute `input = 'cascade'` (Lazada propCascade); BE gọi sàn, không lưu */
export function usePlatformCascade(
  platform: string,
  externalId: string,
  code: string,
  path: string,
  shopId: string | null,
  enabled = true,
) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: shopKeys.cascade(companyId, platform, externalId, code, path),
    enabled: Boolean(companyId && externalId && code) && enabled,
    staleTime: 30 * 60_000,
    retry: false,
    queryFn: async () => {
      const { data } = await apiClient.get<CascadeOptionList>(
        `/channel/platforms/${platform}/categories/${encodeURIComponent(externalId)}/cascade`,
        { params: { code, ...(path ? { path } : {}), ...(shopId ? { shopId } : {}) } },
      );
      return data;
    },
  });
}

/**
 * Dòng listing của một sản phẩm ở mọi gian hàng của sàn: không có route riêng theo sản phẩm nên đọc danh sách listing của
 * từng gian hàng (cùng khoá với `useShopListings`, dùng chung cache) rồi lọc theo `productId`. `poll` trả số ms hỏi lại
 * hoặc false (theo dõi `categoryChange.queued`, §18.5)
 */
/**
 * Listing của sản phẩm ở mọi gian hàng chưa ngắt, mỗi biến thể chưa lưu trữ × gian hàng một dòng (Documents/21 §18.5,
 * commerio-backend#467). Trang sản phẩm dùng; cùng nhóm khoá `shops` nên thao tác listing làm mới luôn
 */
function productListingsQuery(companyId: string, productId: string | undefined, enabled: boolean) {
  return {
    queryKey: shopKeys.productListings(companyId, productId ?? ''),
    enabled: Boolean(companyId && productId) && enabled,
    queryFn: async () => {
      const { data } = await apiClient.get<ProductListingsResponse>(`/channel/products/${productId}/listings`);
      return data;
    },
  };
}

/** `poll`: trả số ms hỏi lại theo các dòng hiện có, hoặc false (màn Đăng sản phẩm theo dõi dòng đang đẩy) */
export function useProductListingRows(
  productId: string | undefined,
  enabled = true,
  poll?: (rows: ProductListingsResponse['items']) => number | false,
) {
  const companyId = useCompanyId();
  // Dòng listing mang tên trên sàn (có khi là mã thô SANDBOX_VN…): thay bằng tên hiển thị của gian hàng (FE#464).
  // Chung cache với danh sách gian hàng; chưa tải xong hoặc không có quyền xem gian hàng thì giữ tên trên sàn
  const shopLabel = useShopLabel();
  const select = useCallback(
    (d: ProductListingsResponse) =>
      d.items.map((r) => {
        const name = shopLabel(r.shopId, r.shopName);
        return name !== r.shopName ? { ...r, shopName: name } : r;
      }),
    [shopLabel],
  );
  return useQuery({
    ...productListingsQuery(companyId, productId, enabled),
    select,
    refetchInterval: poll ? (query) => poll(query.state.data?.items ?? []) : false,
    refetchIntervalInBackground: false,
  });
}

/** Gian hàng có SKU của sản phẩm đang là nhiều sản phẩm riêng trên sàn (§18.8.4); chung cache với danh sách listing */
export function useSeparateProducts(productId: string | undefined, enabled = true) {
  const companyId = useCompanyId();
  return useQuery({ ...productListingsQuery(companyId, productId, enabled), select: (d) => d.separateProducts ?? [] });
}

/**
 * Gom các sản phẩm sàn lẻ của sản phẩm thành một sản phẩm nhiều phân loại (Documents/21 §18.8.4, commerio-backend#295).
 * Chỉ CEO. 202 `{ queued: true }`; việc nền tạo sản phẩm mới rồi gỡ sản phẩm lẻ, FE tải lại danh sách sau khoảng 15 giây
 */
export function useRegroupProduct() {
  const invalidate = useInvalidateShops();
  return useMutation({
    mutationFn: async ({ shopId, productId }: { shopId: string; productId: string }) => {
      const { data } = await apiClient.post<{ queued: true }>(`/channel/shops/${shopId}/products/${productId}/regroup`, {});
      return data;
    },
    onSuccess: () => {
      void invalidate();
      setTimeout(() => void invalidate(), 15_000);
    },
  });
}

export function useProductListings(shopIds: string[], productId: string, poll?: (rows: ListingRow[]) => number | false) {
  const companyId = useCompanyId();
  const results = useQueries({
    queries: shopIds.map((id) => ({
      queryKey: shopKeys.listings(companyId, id),
      enabled: Boolean(companyId && id),
      refetchInterval: poll
        ? (query: { state: { data?: ListingRow[] } }) => poll((query.state.data ?? []).filter((r) => r.productId === productId))
        : false,
      refetchIntervalInBackground: false,
      queryFn: async () => {
        const { data } = await apiClient.get<{ items: ListingRow[] }>(`/channel/shops/${id}/listings`);
        return data.items;
      },
    })),
  });
  const rows = results.flatMap((r, k) =>
    (r.data ?? []).filter((row) => row.productId === productId).map((row) => ({ shopId: shopIds[k]!, row })),
  );
  return { rows, isLoading: results.some((r) => r.isLoading) };
}

/**
 * Đổi category của sản phẩm đã đăng lên sàn (TikTok), chạy nền: 202 kèm danh sách sản phẩm trên sàn sẽ đổi (§18.5
 * `apply-category`). Lỗi 409 `version_conflict` mang `current` để nạp lại spec
 */
export function useApplyCategory() {
  const invalidate = useInvalidateShops();
  return useMutation({
    mutationFn: async ({ productId, platform, version }: { productId: string; platform: string; version: number }) => {
      const { data } = await apiClient.post<ApplyCategoryResult>(
        `/channel/products/${productId}/specs/${platform}/apply-category`,
        { version },
      );
      return data;
    },
    onSettled: invalidate,
  });
}
