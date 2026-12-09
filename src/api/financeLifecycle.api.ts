import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMutation } from './useMutation';
import { apiClient } from './client';
import { invalidateCompanyData } from './tasks.api';
import { useAuthStore } from '@/stores/authStore';
import type { PageResult } from './types';
import type { OrderPayment, OrderPaymentDetail, OrderPaymentPage, SettlementLedgerLine, SettlementRun } from '@/types/settlement';
import type { CreateFinanceConfig, FinanceConfig, FinanceConfigSummary } from '@/types/finance';
import type { FeeTemplate } from '@/features/finance/feeForm';
import { onboardingKey } from './onboarding.api';

export function useFinanceList<T>(path: string, params: Record<string, unknown> = {}, enabled = true, poll = false) {
  const companyId = useAuthStore((s) => s.companyContext?.companyId ?? '');
  return useQuery({ queryKey: ['company', companyId, 'finance-lifecycle', path, params], enabled: Boolean(companyId) && enabled,
    queryFn: async ({ signal }) => (await apiClient.get<T>(path, { params, signal })).data,
    refetchInterval: poll ? (query) => (query.state.data as { items?: { status: string }[] } | undefined)?.items?.some((row) => row.status === 'running') ? 2000 : false : false });
}
export function useFinanceWrite<T, I>(method: 'post' | 'put', path: string) {
  const companyId = useAuthStore((s) => s.companyContext?.companyId ?? '');
  const qc = useQueryClient();
  return useMutation({ mutationFn: async (input: I) => (await apiClient[method]<T>(path, input)).data,
    onSettled: () => invalidateCompanyData(qc, companyId) });
}
export const useOrderPayments = (params: Record<string, unknown>) => useFinanceList<OrderPaymentPage>('/finance/payments', params);
export const useOrderPayment = (id: string) => useFinanceList<OrderPaymentDetail>(`/finance/payments/${id}`, {}, Boolean(id));
export const useResolvePayment = (id: string) => useFinanceWrite<OrderPayment, { version: number; reason: string }>('post', `/finance/payments/${id}/resolve`);
export const useApprovePayment = (id: string) => useFinanceWrite<OrderPayment, { version: number }>('post', `/finance/payments/${id}/ceo-approve`);
export function useSettlementRuns(params: Record<string, unknown>, enabled = true) {
  return useFinanceList<PageResult<SettlementRun>>('/finance/settlement-runs', params, enabled, true);
}
export const useStartSettlement = () => useFinanceWrite<SettlementRun, { shopId: string }>('post', '/finance/settlement-runs');
export const useBankMatching = (params: Record<string, unknown>, enabled = true) => useFinanceList<PageResult<SettlementLedgerLine>>('/finance/bank-matching', params, enabled);
export const useBankMatch = (id: string) => useFinanceWrite<SettlementLedgerLine, { bankRef: string }>('post', `/finance/ledger/${id}/bank-match`);
export const useFinanceConfigs = (params: Record<string, unknown>) => useFinanceList<PageResult<FinanceConfigSummary>>('/finance/configs', params);
export const useFinanceConfig = (id: string) => useFinanceList<FinanceConfig>(`/finance/configs/${id}`, {}, Boolean(id));
export const useCreateConfig = () => useFinanceWrite<FinanceConfig, CreateFinanceConfig>('post', '/finance/configs');
/** Biểu phí mẫu của nền tảng cho một sàn (§21.6, `GET /finance/fee-templates?platform=`); bước Phí sàn điền sẵn từ đây */
export const useFeeTemplates = (platform: string | undefined) =>
  useFinanceList<{ items: FeeTemplate[] }>('/finance/fee-templates', { platform }, Boolean(platform));

export interface QuickConfigInput {
  kind: 'fee' | 'tax_regime' | 'tax_rules';
  shopId?: string;
  payload: Record<string, unknown>;
  templateId?: string;
}
/**
 * Tạo nhanh cấu hình hiệu lực hôm nay (`POST /finance/configs/quick`, §21.4, thiết lập ban đầu): BE đi đủ nháp → gửi
 * duyệt → duyệt trong một giao dịch. Trả bản cấu hình; `status` là `active` khi người gọi tự duyệt được. Xong thì đọc lại
 * tiến độ onboarding (dấu tích của bước thuế, Phí sàn).
 */
export function useQuickConfig() {
  const companyId = useAuthStore((s) => s.companyContext?.companyId ?? '');
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: QuickConfigInput) => (await apiClient.post<FinanceConfig>('/finance/configs/quick', input)).data,
    onSettled: async () => {
      await invalidateCompanyData(qc, companyId);
      await qc.invalidateQueries({ queryKey: onboardingKey(companyId) });
    },
  });
}

/** Cấu hình đang áp dụng hôm nay của một ô (`GET /finance/configs?status=active`), để điền lại form khi quay lại bước */
export const useActiveConfig = (kind: 'fee' | 'tax_regime' | 'tax_rules', shopId?: string, enabled = true) =>
  useFinanceList<PageResult<FinanceConfigSummary>>('/finance/configs', { kind, status: 'active', ...(shopId ? { shopId } : {}), page: 1, pageSize: 1 }, enabled);
