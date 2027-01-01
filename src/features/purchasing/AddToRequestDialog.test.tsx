// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StockLevel } from '@/types/inventory';
import { AddToRequestDialog } from './AddToRequestDialog';

const mutateAsync = vi.hoisted(() => vi.fn());
vi.mock('@/api/purchasing.api', () => ({
  usePurchaseRequests: () => ({ data: { items: [] }, isLoading: false }),
  useSuppliers: () => ({ data: [{ id: 's1', name: 'NCC A', active: true }], isLoading: false }),
  useAddRequestLine: () => ({ isPending: false, mutateAsync }),
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ companyContext: { companyId: 'c1' } }) }));

afterEach(cleanup);

const level = { variantId: 'v1', sku: 'SKU1', available: 0, incoming: 0, minQty: 5 } as StockLevel;

describe('AddToRequestDialog: ô bắt buộc', () => {
  it('có dấu sao; gửi thiếu thì focus ô sai đầu tiên theo thứ tự trên hộp', async () => {
    render(<AddToRequestDialog level={level} onClose={() => {}} onDone={() => {}} />);
    expect(document.querySelectorAll('[data-slot="required-mark"]')).toHaveLength(2);
    const qty = screen.getByLabelText('Số lượng');
    fireEvent.change(qty, { target: { value: '' } });
    const submit = screen.getByRole('button', { name: 'Thêm vào đề nghị' });

    fireEvent.click(submit);
    const supplier = screen.getByRole('combobox', { name: 'Nhà cung cấp' });
    await waitFor(() => expect(document.activeElement).toBe(supplier));
    expect(qty.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('Nhập số lượng')).toBeTruthy();
    expect(mutateAsync).not.toHaveBeenCalled();
  });
});
