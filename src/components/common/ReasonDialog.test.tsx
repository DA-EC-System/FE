// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ReasonDialog } from './ReasonDialog';

afterEach(cleanup);

it('gửi khi lý do còn trống thì focus ô lý do, có dấu sao và câu lỗi', async () => {
  const onConfirm = vi.fn();
  render(<ReasonDialog open title="Từ chối" onConfirm={onConfirm} onClose={() => {}} />);
  const reason = screen.getByLabelText('Lý do') as HTMLTextAreaElement;
  expect(reason.required).toBe(true);
  expect(document.querySelector('[data-slot="required-mark"]')).toBeTruthy();

  // Bỏ focus tự động lúc mở hộp để chắc chắn là lượt gửi đưa con trỏ về ô
  screen.getByText('Xác nhận').focus();
  fireEvent.click(screen.getByText('Xác nhận'));

  await waitFor(() => expect(document.activeElement).toBe(reason));
  expect(reason.getAttribute('aria-invalid')).toBe('true');
  expect(screen.getByText('Nhập lý do')).toBeTruthy();
  expect(onConfirm).not.toHaveBeenCalled();
});
