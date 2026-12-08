// @vitest-environment jsdom
// Ghi xong thì không chờ tải lại việc cần làm (GET /tasks gom mọi nguồn, chậm vài giây trên staging): trang đổi trạng thái
// ngay theo phản hồi của lần ghi. Nightly 07/12/2026: phiếu trả NCC đứng "Nháp" ~10 giây sau khi bấm Gửi duyệt.
import { QueryClient, QueryClientProvider, QueryObserver } from '@tanstack/react-query';
import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from './client';
import { purchasingKeys, useSaveSupplierReturn, useSupplierReturnAction } from './purchasing.api';
import { invalidateCompanyData } from './tasks.api';
import { useAuthStore } from '@/stores/authStore';
import type { CompanyContext } from '@/types/auth';

const COMPANY = 'c1';
const ret = { id: 'r1', status: 'pending_approval', version: 2 };

/** Promise chưa xong sau `ms`: phân biệt "xong ngay" với "chờ GET /tasks treo" */
const within = <T,>(p: Promise<T>, ms = 200) =>
  Promise.race([p.then(() => 'xong'), new Promise((r) => setTimeout(() => r('còn chờ'), ms))]);

let qc: QueryClient;
let tasksFetches = 0;

beforeEach(() => {
  useAuthStore.setState({ companyContext: { companyId: COMPANY } as CompanyContext });
  qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  tasksFetches = 0;
  // GET /tasks đang có người xem (chuông việc cần làm): lần đầu xong ngay, lần làm mới treo mãi
  const tasks = new QueryObserver(qc, {
    queryKey: ['company', COMPANY, 'tasks'],
    queryFn: () => (tasksFetches++ === 0 ? Promise.resolve({ items: [] }) : new Promise(() => undefined)),
  });
  tasks.subscribe(() => undefined);
  vi.spyOn(apiClient, 'post').mockResolvedValue({ data: ret });
});

afterEach(() => {
  vi.restoreAllMocks();
  qc.clear();
});

const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;

describe('ghi xong không chờ tải lại việc cần làm', () => {
  it('lưu phiếu trả NCC: xong ngay dù GET /tasks đang treo; phiếu trong cache là bản server trả', async () => {
    await vi.waitFor(() => expect(tasksFetches).toBe(1));
    const { result } = renderHook(() => useSaveSupplierReturn(), { wrapper });
    expect(await within(result.current.mutateAsync({ supplierId: null, note: '', lines: [] }))).toBe('xong');
    expect(qc.getQueryData(purchasingKeys.return(COMPANY, 'r1'))).toEqual(ret);
    // Việc cần làm vẫn được làm mới, chỉ là chạy nền
    expect(tasksFetches).toBe(2);
  });

  it('thao tác trên phiếu trả NCC (gửi duyệt, duyệt): xong ngay, cache có trạng thái mới', async () => {
    await vi.waitFor(() => expect(tasksFetches).toBe(1));
    const { result } = renderHook(() => useSupplierReturnAction(), { wrapper });
    expect(await within(result.current.mutateAsync({ id: 'r1', action: 'submit', version: 1 }))).toBe('xong');
    expect(qc.getQueryData(purchasingKeys.return(COMPANY, 'r1'))).toEqual(ret);
  });

  it('làm mới mọi dữ liệu công ty: chờ phần còn lại, không chờ việc cần làm', async () => {
    await vi.waitFor(() => expect(tasksFetches).toBe(1));
    expect(await within(invalidateCompanyData(qc, COMPANY))).toBe('xong');
    expect(tasksFetches).toBe(2);
  });
});
