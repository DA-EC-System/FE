// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompanyProfile } from '@/types/companySettings';
import { ProfileForm } from './CompanyProfilePage';

const mutate = vi.fn();
vi.mock('@/api/companySettings.api', () => ({
  useCompanyProfile: vi.fn(),
  useUpdateCompanyProfile: () => ({ mutate, isPending: false }),
}));

const profile: CompanyProfile = {
  id: 'c1',
  name: 'Công ty A',
  taxCode: '0312',
  address: null,
  responsibleName: null,
  responsibleAddress: null,
  effectiveResponsible: { name: 'Công ty A', address: null },
  version: 3,
};
const address = () => screen.getByLabelText('Địa chỉ đăng ký');

beforeEach(() => mutate.mockReset());
afterEach(cleanup);

describe('ProfileForm: địa chỉ đăng ký bắt buộc', () => {
  it('chỉ nhãn địa chỉ có dấu sao', () => {
    render(<ProfileForm profile={profile} />);
    const marks = document.querySelectorAll('[data-slot="required-mark"]');
    expect(marks).toHaveLength(1);
    expect(marks[0].closest('label')?.textContent).toBe('Địa chỉ đăng ký');
  });

  it('để trống thì không lưu, báo dưới ô và đưa con trỏ tới ô', async () => {
    render(<ProfileForm profile={profile} />);
    fireEvent.change(address(), { target: { value: '   ' } });
    fireEvent.click(screen.getByText('Lưu'));
    await screen.findByText('Nhập địa chỉ đăng ký');
    await waitFor(() => expect(document.activeElement).toBe(address()));
    expect(mutate).not.toHaveBeenCalled();
  });

  it('phần ngoài form (Thuế) sai thì không lưu hồ sơ dù địa chỉ đã đủ', async () => {
    const validateExtra = vi.fn(() => false);
    render(
      <>
        <ProfileForm profile={{ ...profile, address: '1 Lê Lợi' }} validateExtra={validateExtra} />
        <input aria-label="Thuế" aria-invalid="true" />
      </>,
    );
    fireEvent.click(screen.getByText('Lưu'));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Thuế')));
    expect(validateExtra).toHaveBeenCalledOnce();
    expect(mutate).not.toHaveBeenCalled();
  });

  it('đủ cả hai phần thì lưu', async () => {
    render(<ProfileForm profile={{ ...profile, address: '1 Lê Lợi' }} validateExtra={() => true} />);
    fireEvent.click(screen.getByText('Lưu'));
    await waitFor(() => expect(mutate).toHaveBeenCalledOnce());
  });
});
