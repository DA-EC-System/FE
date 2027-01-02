// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useAuthStore } from '@/stores/authStore';
import type { CompanyContext } from '@/types/auth';
import type { StockDoc } from '@/types/inventory';
import { PERMISSIONS } from '@/utils/permissions';
import { OpeningStockSheet } from './OpeningStockSheet';

const api = vi.hoisted(() => ({ update: vi.fn(), action: vi.fn(), post: vi.fn(), rule: vi.fn() }));
vi.mock('@/api/inventory.api', () => {
  const mutation = (mutateAsync: unknown) => () => ({ mutateAsync, isPending: false });
  return {
    useUpdateStockDoc: mutation(api.update),
    useStockDocAction: mutation(api.action),
    usePostOpeningStock: mutation(api.post),
    useSetReorderRule: mutation(api.rule),
    useStock: () => ({ data: undefined, isFetching: false }),
  };
});

const line = (n: number, patch: object = {}) => ({
  variantId: `v${n}`,
  sku: `SKU-${n}`,
  productName: 'Áo',
  attributesLabel: 'Đen',
  quantity: 0,
  bookQty: 0,
  counted: n,
  platformStock: null,
  countSource: 'manual',
  unitCost: 1000,
  costMissing: false,
  minQty: null,
  reorderVersion: 0,
  ...patch,
});
const draft = (...lines: object[]) =>
  ({
    id: 'd1',
    number: 'KK-000001',
    type: 'stocktake',
    kind: 'auto',
    status: 'draft',
    note: '',
    version: 1,
    createdBy: 'Hệ thống',
    createdById: '',
    createdAt: '2027-01-02T01:00:00Z',
    postedBy: null,
    postedAt: null,
    statusHistory: [],
    lines,
  }) as unknown as StockDoc;
const CEO = [PERMISSIONS.stockDocManage, PERMISSIONS.stockDocApprove, PERMISSIONS.costView, PERMISSIONS.reorderManage];

let slot: HTMLElement;
function open(doc: StockDoc, permissions: string[], canSelfApprove: boolean) {
  useAuthStore.setState({
    account: { id: 'me' } as never,
    companyContext: { companyId: 'c1', permissions, enabledModules: ['inventory'], canSelfApprove } as unknown as CompanyContext,
  });
  const router = createMemoryRouter([{ path: '*', element: <OpeningStockSheet doc={doc} intro={<p>dẫn</p>} slot={slot} countOnly={false} /> }]);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <RouterProvider router={router} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
}
const type = async (name: RegExp, text: string) => {
  const cell = screen.getByRole('gridcell', { name });
  fireEvent.focus(cell);
  fireEvent.doubleClick(cell);
  const input = cell.querySelector('input')!;
  fireEvent.change(input, { target: { value: text } });
  await act(async () => void fireEvent.keyDown(input, { key: 'Enter' }));
};
const button = (name: string) => screen.getByRole('button', { name });

beforeEach(() => {
  slot = document.body.appendChild(document.createElement('div'));
  Object.values(api).forEach((f) => f.mockReset());
});
afterEach(() => {
  cleanup();
  slot.remove();
});

describe('OpeningStockSheet', () => {
  it('CEO: một nút xác nhận; lưu số đếm rồi ghi sổ kèm ngưỡng tồn trong một lần gọi', async () => {
    const start = draft(line(1), line(2));
    open(start, CEO, true);
    expect(screen.queryByRole('button', { name: 'Gửi duyệt' })).toBeNull();
    expect(screen.queryByTestId('lifecycle')).toBeNull();
    await type(/^Thực tế SKU-1/, '12');
    await type(/^Ngưỡng tồn SKU-1/, '5');
    api.update.mockResolvedValue({ ...start, version: 2, lines: [line(1, { counted: 12 }), line(2)] });
    api.post.mockResolvedValue({ ...start, version: 3, status: 'posted', lines: [line(1, { counted: 12, minQty: 5 }), line(2)], thresholdErrors: [] });
    fireEvent.click(button('Xác nhận tồn đầu kỳ'));
    const box = within(screen.getByRole('alertdialog'));
    expect(box.getByTestId('opening-summary').textContent).toContain('Tổng số món14');
    fireEvent.click(box.getByRole('button', { name: 'Xác nhận và ghi sổ' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    expect(api.update.mock.calls[0][0].lines[0]).toEqual({ variantId: 'v1', counted: 12, countSource: 'manual', unitCost: 1000 });
    expect(api.post.mock.calls[0][0]).toEqual({ id: 'd1', action: 'confirm', version: 2, thresholds: [{ variantId: 'v1', minQty: 5, version: 0 }] });
    expect(api.action).not.toHaveBeenCalled();
  });

  it('chữ sai vẫn nằm trong ô; bấm xác nhận thì báo số dòng, đưa con trỏ tới ô sai đầu tiên, bỏ qua ngưỡng sai', async () => {
    open(draft(line(1), line(2, { counted: null }), line(3, { unitCost: null })), CEO, true);
    await type(/^Ngưỡng tồn SKU-1/, '2,5');
    await type(/^Thực tế SKU-3/, '7 cái');
    expect(screen.getByRole('gridcell', { name: 'Thực tế SKU-3: 7 cái' }).getAttribute('aria-invalid')).toBe('true');
    fireEvent.click(button('Xác nhận tồn đầu kỳ'));
    expect(screen.getByTestId('opening-errors').textContent).toContain('Chưa ghi sổ được: 2 dòng chưa có số đếm đúng.');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toBe('Thực tế SKU-2: trống'));
  });

  it('ngưỡng vừa bị người khác đổi: vẫn báo ghi sổ, lưu lại bằng version mới', async () => {
    const start = draft(line(1));
    open(start, CEO, true);
    await type(/^Ngưỡng tồn SKU-1/, '5');
    api.post.mockResolvedValue({
      ...start,
      version: 2,
      status: 'posted',
      lines: [line(1, { minQty: 9, reorderVersion: 4 })],
      thresholdErrors: [{ variantId: 'v1', code: 'version_conflict' }],
    });
    api.rule.mockResolvedValue({ minQty: 5, reorderVersion: 5 });
    fireEvent.click(button('Xác nhận tồn đầu kỳ'));
    fireEvent.click(button('Xác nhận và ghi sổ'));
    const box = await screen.findByTestId('min-failed');
    expect(api.update).not.toHaveBeenCalled();
    expect(box.textContent).toContain('Chưa lưu được ngưỡng tồn của 1 SKU.');
    // Hộp xác nhận đang đóng còn che phần sau với trình đọc màn hình
    fireEvent.click(within(box).getByText('Lưu lại ngưỡng tồn'));
    await waitFor(() => expect(screen.queryByTestId('min-failed')).toBeNull());
    expect(api.rule).toHaveBeenCalledWith({ variantId: 'v1', minQty: 5, version: 4 });
  });

  it('Nhân viên kho: gửi duyệt, thấy giá vốn, không có cột Ngưỡng tồn', async () => {
    const start = draft(line(1));
    open(start, [PERMISSIONS.stockDocManage, PERMISSIONS.costView], false);
    expect(screen.queryByRole('button', { name: 'Xác nhận tồn đầu kỳ' })).toBeNull();
    expect(screen.queryByRole('columnheader', { name: /Ngưỡng tồn/ })).toBeNull();
    expect(screen.getByRole('columnheader', { name: /Giá vốn đầu kỳ/ })).toBeTruthy();
    api.action.mockResolvedValue({ ...start, version: 2, status: 'pending' });
    fireEvent.click(button('Gửi duyệt'));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Gửi duyệt' }));
    await waitFor(() => expect(api.action).toHaveBeenCalledWith({ id: 'd1', action: 'submit', version: 1 }));
    expect(api.post).not.toHaveBeenCalled();
  });

  it('người không xem được giá vốn: không có cột giá; thiếu giá thì chỉ ra ai điền, không gửi', () => {
    open(draft(line(1, { unitCost: null, costMissing: true })), [PERMISSIONS.stockDocManage], false);
    expect(screen.queryByRole('columnheader', { name: /Giá vốn/ })).toBeNull();
    fireEvent.click(button('Gửi duyệt'));
    expect(screen.getByText(/^Chưa gửi duyệt được: 1 dòng đếm được hàng còn thiếu giá vốn/)).toBeTruthy();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('CEO duyệt phiếu kho gửi: số đếm khoá, ngưỡng tồn vẫn đặt được và gửi kèm lúc duyệt', async () => {
    const start = { ...draft(line(1)), status: 'pending', createdById: 'kho', createdBy: 'Trần Thị Bích' } as StockDoc;
    open(start, CEO, true);
    expect(screen.queryByRole('gridcell', { name: /^Thực tế SKU-1/ })).toBeNull();
    await type(/^Ngưỡng tồn SKU-1/, '4');
    api.post.mockResolvedValue({ ...start, version: 2, status: 'posted', thresholdErrors: [] });
    fireEvent.click(button('Duyệt'));
    const box = within(screen.getByRole('alertdialog'));
    expect(box.getByText('Trần Thị Bích')).toBeTruthy();
    fireEvent.click(box.getByRole('button', { name: 'Duyệt' }));
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith({ id: 'd1', action: 'approve', version: 1, thresholds: [{ variantId: 'v1', minQty: 4, version: 0 }] }),
    );
  });
});
