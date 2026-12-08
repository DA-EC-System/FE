// @vitest-environment jsdom
// Lần ghi cũ xong muộn không được đóng hộp của thao tác sau (nightly 07/12/2026: bấm "Duyệt" ngay sau "Gửi duyệt" thì hộp
// duyệt vừa mở đã bị đóng bởi `onClose` của hộp gửi duyệt đã rời trang).
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LifecycleActionDialog } from './LifecycleActionDialog';

const api = vi.hoisted(() => ({ resolve: null as null | (() => void) }));
vi.mock('@/api/financeLifecycle.api', () => ({
  useFinanceWrite: () => ({
    isPending: false,
    mutateAsync: () => new Promise<void>((r) => (api.resolve = () => r())),
  }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn() } }));

afterEach(cleanup);

/** Trang giả: mở hộp theo `action`; `drop` gỡ hộp mà không qua onClose (như trang tải lại thấy thao tác hết hợp lệ) */
function Owner({ reuse }: { reuse: boolean }) {
  const [action, setAction] = useState<string | null>('submit');
  const [shown, setShown] = useState(true);
  return (
    <>
      <button onClick={() => setShown(false)}>drop</button>
      <button onClick={() => { setShown(true); setAction('approve'); }}>open-approve</button>
      {action && (shown || reuse) && (
        <LifecycleActionDialog key={reuse ? 'same' : action} path={`/finance/configs/x/${action}`} title={action} onClose={() => setAction(null)} />
      )}
    </>
  );
}

const flush = () => act(async () => { await Promise.resolve(); });

describe('LifecycleActionDialog: lần ghi cũ không đóng hộp của thao tác sau', () => {
  it('hộp đã rời trang rồi hộp mới mở: ghi cũ xong thì hộp mới vẫn mở', async () => {
    render(<Owner reuse={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'submit' }));
    fireEvent.click(screen.getByText('drop', { selector: 'button' }), { bubbles: true });
    await flush();
    fireEvent.click(screen.getByText('open-approve', { selector: 'button' }));
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    await act(async () => api.resolve?.());
    await flush();
    expect(screen.queryByRole('alertdialog')).toBeTruthy();
  });

  it('cùng một hộp đổi sang thao tác khác: ghi cũ xong thì không đóng', async () => {
    render(<Owner reuse />);
    fireEvent.click(screen.getByRole('button', { name: 'submit' }));
    fireEvent.click(screen.getByText('open-approve', { selector: 'button' }));
    await act(async () => api.resolve?.());
    await flush();
    expect(screen.queryByRole('alertdialog')).toBeTruthy();
  });
});
