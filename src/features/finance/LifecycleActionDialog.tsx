import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { AlertMessage } from '@/components/common/AlertMessage';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { useFinanceWrite } from '@/api/financeLifecycle.api';
import { getProblem } from '@/api/client';
import { problemMessage } from '@/api/problemMessages';
import { focusFirstInvalid } from '@/lib/formFocus';
import { bankRefSchema, reasonSchema } from './lifecycleShared';

/**
 * `confirmLabel`: chữ nút xác nhận, mặc định `title`. `successMessage`: toast khi xong, mặc định "<title> thành công".
 * `fieldLabel`: nhãn ô nhập, mặc định theo `field`.
 * `confirmMessage`: thân hộp khi không có ô nhập; không truyền mà có `description` thì chỉ hiện `description`.
 */
export function LifecycleActionDialog({ path, title, version, field, description, fieldLabel, confirmLabel, successMessage, confirmMessage, onDone, onClose }: {
  path: string; title: string; version?: number; field?: 'reason' | 'bankRef'; description?: string; fieldLabel?: string; confirmLabel?: string;
  successMessage?: string; confirmMessage?: string; onDone?: () => void; onClose: () => void;
}) {
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [invalid, setInvalid] = useState(false);
  const mutation = useFinanceWrite<unknown, { version?: number; reason?: string; bankRef?: string }>('post', path);
  // Lần ghi xong muộn (chờ tải lại dữ liệu) khi hộp đã rời trang hoặc đã đổi sang thao tác khác thì không đóng, không báo lỗi
  // vào hộp: `onClose` lúc đó đóng nhầm hộp của thao tác người dùng vừa mở (nightly 07/12/2026)
  const live = useRef({ mounted: true, path });
  live.current.path = path;
  useEffect(() => {
    const state = live.current;
    state.mounted = true;
    return () => { state.mounted = false; };
  }, []);
  const submit = async () => {
    const started = path;
    const current = () => live.current.mounted && live.current.path === started;
    const parsed = field ? (field === 'reason' ? reasonSchema : bankRefSchema).safeParse(value) : null;
    if (parsed && !parsed.success) { setError(parsed.error.issues[0].message); setInvalid(true); focusFirstInvalid(); return; }
    setInvalid(false);
    try {
      await mutation.mutateAsync({ ...(version !== undefined ? { version } : {}), ...(field ? { [field]: parsed?.data } : {}) });
      toast.success(successMessage ?? `${title} thành công`); onDone?.();
      if (current()) onClose();
    } catch (e) {
      if (!current()) return;
      setError(problemMessage(e));
      if (field && getProblem(e)?.errors?.[field]) { setInvalid(true); focusFirstInvalid(); }
    }
  };
  return <ConfirmDialog open title={title} confirmLabel={confirmLabel ?? title} loading={mutation.isPending} onClose={onClose} onConfirm={() => void submit()}
    message={<div className="grid gap-3">{description && <p className="text-sm text-muted-foreground">{description}</p>}{field ? <div><Label htmlFor="action-value" required>{fieldLabel ?? (field === 'reason' ? 'Lý do' : 'Mã giao dịch ngân hàng')}</Label><Input id="action-value" aria-required aria-invalid={invalid || undefined} value={value} onChange={(e) => setValue(e.target.value)} maxLength={field === 'reason' ? 500 : 100} /></div> : (confirmMessage ?? (description ? null : 'Xác nhận thực hiện thao tác này?'))}
      {error && <AlertMessage severity="error">{error}</AlertMessage>}</div>} />;
}
