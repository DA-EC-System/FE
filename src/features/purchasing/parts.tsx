import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Loader2 } from 'lucide-react';
import { AlertMessage } from '@/components/common/AlertMessage';
import { Button } from '@/components/ui/button';
import { codeMessage } from '@/api/problemMessages';
import { docRefPath } from '@/router/routes';
import type { OwnedRecord, StateMachine, TransitionOption } from '@/lib/stateMachine';
import type { DocRef } from '@/types/inventory';

export function Info({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1">
      <p className="text-xs text-muted-foreground">{label}</p>
      <div className="text-sm">{children}</div>
    </div>
  );
}

export { DetailGrid } from '@/components/common/DetailGrid';

/** Thao tác duyệt: luôn hiện nút khi phiếu đang chờ duyệt, thiếu quyền thì nút mờ kèm lý do */
const APPROVAL_ACTIONS = new Set(['approve', 'approve_send']);
const APPROVAL_REASON: Record<string, string> = {
  forbidden: 'Bạn không có quyền này.',
  second_person_required: 'Người duyệt phải khác người lập phiếu.',
};

/** Lý do nút bị khoá; nút duyệt dùng câu ngắn của Test_UI, nút khác giữ câu chung theo mã lỗi */
export function blockedText(action: string, code: string | null): string | null {
  if (!code) return null;
  return (APPROVAL_ACTIONS.has(action) && APPROVAL_REASON[code]) || codeMessage(code);
}

/**
 * Thêm nút duyệt mờ cho người thiếu quyền duyệt (máy trạng thái ẩn thao tác thiếu quyền).
 * Chỉ áp cho thao tác duyệt, không đổi quyền: bấm vẫn không được.
 */
export function withApprovalHint<S extends string, A extends string, R extends OwnedRecord>(
  machine: StateMachine<S, A, R>,
  from: S,
  options: TransitionOption<S, A, R>[],
): TransitionOption<S, A, R>[] {
  const shown = new Set<string>(options.map((o) => o.transition.action));
  const extra = machine.transitions
    .filter(
      (t) =>
        APPROVAL_ACTIONS.has(t.action) &&
        !t.system &&
        !shown.has(t.action) &&
        (Array.isArray(t.from) ? t.from : [t.from]).includes(from),
    )
    .map((t) => ({ transition: t, blocked: 'forbidden' }));
  return [...options, ...extra];
}

/** Link tới chứng từ gốc hoặc chứng từ sinh tiếp */
export function DocLink({ companyId, docRef }: { companyId: string; docRef: DocRef }) {
  const to = docRefPath(companyId, docRef);
  if (!to) return <span>{docRef.number}</span>;
  return (
    <Link className="text-primary underline-offset-4 hover:underline" to={to}>
      {docRef.number}
    </Link>
  );
}

/** Lỗi tải phiếu hoặc không có quyền: hiện thông báo kèm nút về danh sách */
export function PageError({
  message,
  severity = 'error',
  onBack,
  backLabel = 'Về danh sách',
}: {
  message: string;
  severity?: 'error' | 'warning';
  onBack: () => void;
  /** Chữ nút quay lại, mặc định "Về danh sách" */
  backLabel?: string;
}) {
  return (
    <div className="grid justify-items-start gap-4">
      <AlertMessage severity={severity}>{message}</AlertMessage>
      <Button variant="outline" onClick={onBack}>
        <ArrowLeft />
        {backLabel}
      </Button>
    </div>
  );
}

export function PageLoading() {
  return (
    <div className="flex justify-center py-16">
      <Loader2 className="size-6 animate-spin text-muted-foreground" />
    </div>
  );
}

/** Chặn rời trang khi form còn thay đổi chưa lưu (trình duyệt đóng tab, tải lại) */
export function beforeUnloadGuard(active: boolean) {
  if (!active) return undefined;
  const handler = (e: BeforeUnloadEvent) => {
    e.preventDefault();
    e.returnValue = '';
  };
  window.addEventListener('beforeunload', handler);
  return () => window.removeEventListener('beforeunload', handler);
}
