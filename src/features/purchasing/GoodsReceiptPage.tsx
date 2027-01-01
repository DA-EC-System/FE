import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useBlocker, useNavigate, useParams } from 'react-router-dom';
import { useForm, useWatch, type Resolver } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { ArrowLeft, Save } from 'lucide-react';
import { PageHeader } from '@/components/common/PageHeader';
import { AlertMessage } from '@/components/common/AlertMessage';
import type { EditableGridApi } from '@/components/common/EditableGrid';
import { AttachmentField, type AttachmentItem } from '@/components/common/AttachmentField';
import { ActionButton } from '@/components/common/ActionButton';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { LifecycleSteps } from '@/components/common/LifecycleSteps';
import { ReasonDialog } from '@/components/common/ReasonDialog';
import { SecondPersonDialog } from '@/components/common/SecondPersonDialog';
import { StatusBadge } from '@/components/common/StatusBadge';
import { StatusTimeline } from '@/components/common/StatusTimeline';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useFocusInvalidOnSubmit } from '@/components/ui/form';
import { focusFirstInvalid } from '@/lib/formFocus';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Textarea } from '@/components/ui/textarea';
import {
  useGoodsReceipt,
  useGoodsReceiptAction,
  usePurchaseRequest,
  useShortResolution,
  useUpdateGoodsReceipt,
} from '@/api/purchasing.api';
import { getErrorMessage, getProblem } from '@/api/client';
import { codeMessage, problemMessage } from '@/api/problemMessages';
import { conflictCurrent } from '@/features/identity/shared';
import { useAuth } from '@/hooks/useAuth';
import { useCan, useTransitionActor } from '@/hooks/usePermission';
import { goodsReceiptMachine, type GoodsReceiptRecord } from '@/lib/machines/purchasing';
import { ROUTES } from '@/router/routes';
import { PERMISSIONS } from '@/utils/permissions';
import { formatDateTime } from '@/utils/format';
import { cn } from '@/lib/utils';
import type { DeliveryMode, GoodsReceipt, GoodsReceiptAction, GoodsReceiptStatus, ShortResolutionKind } from '@/types/purchasing';
import {
  DELIVERY_LABELS,
  RECEIPT_STATUS,
  RESOLUTION_LABELS,
  formatQty,
  newProductConfirmText,
  newProductPlan,
  prefillFullDelivery,
  receiptLineName,
  receiptReasonError,
  receiptFormSchema,
  type ReceiptFormInput,
  type ReceiptFormOutput,
  type ReceiptLineDraft,
} from './shared';
import { countRow, lockReturns, normalizeAccepted, restoreReturns, savedCount, toCountDraft, type MovedReturn, type RowCount } from './receiptCount';
import { ReceiptLinesTable, type ReceiptCell } from './ReceiptLinesTable';
import { DetailGrid, DocLink, Info, PageError, PageLoading, beforeUnloadGuard } from './parts';
import { useBreadcrumb } from '@/hooks/useBreadcrumb';
import { usePageGuide } from '@/guides/usePageGuide';

const toForm = (r: GoodsReceipt): ReceiptFormInput => ({
  deliveryMode: r.deliveryMode,
  note: r.note,
  lines: r.lines.map((l) => ({
    lineId: l.lineId,
    sku: l.sku,
    isNew: l.isNew,
    productName: l.productName,
    attributesLabel: l.attributesLabel,
    outstanding: l.outstanding,
    ...toCountDraft(l),
    reason: l.reason,
  })),
});

/** Đường chính trên thanh tiến trình (PATHS.gr của Test_UI) */
const RECEIPT_PATH: GoodsReceiptStatus[] = ['counting', 'matched'];

/** Ô của bảng theo tên số trong lỗi BE trả */
const SERVER_CELL: Record<string, ReceiptCell> = {
  announced: 'announced',
  accepted: 'accepted',
  defectKept: 'defect',
  returnedOnSpot: 'returnedOnSpot',
  reason: 'reason',
};

/** Vì sao lần bấm Lưu hoặc Nhập kho gần nhất bị chặn ở FE */
interface Blocked {
  verb: 'lưu' | 'nhập kho';
  why: 'rows' | 'nothing' | 'evidence';
}

/**
 * Phiếu nhập kho (sơ đồ A2). Kho lập từ đề nghị đã đặt nhà cung cấp, nhập SL NCC giao, hàng lỗi, trả ngay; SL đạt, giữ lại, thiếu tự tính (`receiptCount.ts`).
 * Người ghi sổ khác người lập đề nghị. Có thiếu thì Mua hàng ghi kết quả: giao bù, đóng thiếu, nhà cung cấp nhận sai.
 */
export function GoodsReceiptPage() {
  const navigate = useNavigate();
  const { receiptId = '' } = useParams();
  const { companyContext } = useAuth();
  const companyId = companyContext?.companyId ?? '';
  const can = useCan();
  const canManage = can(PERMISSIONS.goodsReceiptManage);
  const canResolve = can(PERMISSIONS.purchaseRequestManage);
  const canCloseShort = can(PERMISSIONS.purchaseRequestApprove);
  const actor = useTransitionActor();

  const query = useGoodsReceipt(receiptId);
  const receipt = query.data;
  useBreadcrumb(receipt?.number);
  const { startTour } = usePageGuide('goods-receipt', { ready: Boolean(receipt) });
  const editable = canManage && receipt?.status === 'counting';
  // Dòng sản phẩm mới: đọc đề nghị để biết cha mới hay cha có sẵn, dòng đã có SKU chưa (câu trong hộp Nhập kho)
  const requestQuery = usePurchaseRequest(editable ? receipt?.request.id : undefined);

  const updateMut = useUpdateGoodsReceipt();
  const actionMut = useGoodsReceiptAction();
  const resolveMut = useShortResolution();
  const [uploading, setUploading] = useState(false);
  const busy = updateMut.isPending || actionMut.isPending || resolveMut.isPending || uploading;

  const {
    control,
    register,
    handleSubmit,
    reset,
    setError,
    setValue,
    getValues,
    formState: { errors, isDirty },
  } = useForm<ReceiptFormInput, unknown, ReceiptFormOutput>({
    resolver: zodResolver(receiptFormSchema) as unknown as Resolver<ReceiptFormInput, unknown, ReceiptFormOutput>,
    defaultValues: { deliveryMode: 'waiting', note: '', lines: [] },
  });
  useFocusInvalidOnSubmit(control);
  const lines = useWatch({ control, name: 'lines' }) ?? [];
  const deliveryMode = useWatch({ control, name: 'deliveryMode' });

  const [attachments, setAttachments] = useState<AttachmentItem[]>([]);
  const [attachmentsDirty, setAttachmentsDirty] = useState(false);
  const [version, setVersion] = useState(0);
  const [notice, setNotice] = useState<{ severity: 'warning' | 'error'; msg: ReactNode } | null>(null);
  const [confirm, setConfirm] = useState<GoodsReceiptAction | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [reasonError, setReasonError] = useState<string | null>(null);
  /** Lỗi cả dòng BE trả lúc nhập kho (`errors["lines.<i>"]`, vd 409 `new_product_name_taken`), theo chỉ số dòng phiếu */
  const [rowErrors, setRowErrors] = useState<Record<number, string>>({});
  /** Lỗi theo ô BE trả, khoá "<dòng>.<cột>"; sửa dòng nào thì bỏ lỗi của dòng đó */
  const [cellErrors, setCellErrors] = useState<Record<string, string>>({});
  const [blockedBy, setBlockedBy] = useState<Blocked | null>(null);
  /** Đã bấm Lưu hoặc Nhập kho mà còn ô sai: từ đó báo cả ô bắt buộc còn trống */
  const [tried, setTried] = useState(false);
  /** Số trả ngay trước khi chọn Kiểm sau, để chọn lại thì trả về */
  const [moved, setMoved] = useState<MovedReturn[]>([]);
  const [modeNote, setModeNote] = useState<ReactNode>(null);
  const gridRef = useRef<EditableGridApi>(null);
  const loaded = useRef<string | null>(null);

  const [prefilled, setPrefilled] = useState(false);

  /** Người giao đã đi: Trả ngay về 0, phần đó tự nằm ở Giữ lại */
  const moveReturnsToKept = (rows: readonly ReceiptLineDraft[]) => {
    const list = lockReturns(rows);
    rows.forEach((l, i) => {
      if (l.returnedOnSpot.trim() && l.returnedOnSpot.trim() !== '0') setValue(`lines.${i}.returnedOnSpot`, '0', { shouldDirty: true });
    });
    setMoved(list);
    const shown = list.filter((m) => m.moved > 0);
    const nameOf = (id: string) => receiptLineName(rows.find((l) => l.lineId === id)!);
    setModeNote(
      shown.length > 0 && (
        <>
          <b>Đã chuyển {formatQty(shown.reduce((s, m) => s + m.moved, 0))} hàng trả ngay sang Giữ lại</b> (
          {shown.map((m) => `${nameOf(m.lineId)}: ${formatQty(m.moved)}`).join(', ')}). Người giao đã đi nên không trả tại chỗ được; nhập
          kho xong có phiếu trả hàng NCC nháp cho số này.
        </>
      ),
    );
  };

  const changeMode = (mode: DeliveryMode) => {
    if (mode === getValues('deliveryMode')) return;
    setValue('deliveryMode', mode, { shouldDirty: true });
    const rows = getValues('lines');
    if (mode === 'left') return moveReturnsToKept(rows);
    const back = restoreReturns(rows, moved);
    for (const m of back) {
      setValue(`lines.${rows.findIndex((l) => l.lineId === m.lineId)}.returnedOnSpot`, m.returnedOnSpot, { shouldDirty: true });
    }
    setMoved([]);
    setModeNote(back.length > 0 && 'Đã đưa số trả ngay về như trước khi chọn Kiểm sau.');
  };

  const load = (latest: GoodsReceipt) => {
    loaded.current = latest.id;
    const values = toForm(latest);
    reset(values);
    // Phiếu vừa lập, chưa đếm dòng nào: điền sẵn như hàng về đủ, người dùng chỉ sửa dòng lệch (KB3 3.7). Đánh dấu đã sửa
    // để Lưu, Nhập kho gửi số này lên
    const fill = canManage && latest.status === 'counting' ? prefillFullDelivery(values.lines) : null;
    fill?.forEach((f, i) => setValue(`lines.${i}.announced`, f.announced, { shouldDirty: true }));
    setMoved([]);
    setModeNote(null);
    // Phiếu cũ lưu Kiểm sau mà còn số trả ngay: ô đã khoá nên chuyển luôn sang Giữ lại
    if (canManage && latest.status === 'counting' && latest.deliveryMode === 'left') moveReturnsToKept(values.lines);
    setPrefilled(Boolean(fill));
    setAttachments(latest.attachments);
    setAttachmentsDirty(false);
    setVersion(latest.version);
    setRowErrors({});
    setCellErrors({});
    setBlockedBy(null);
    setTried(false);
  };

  useEffect(() => {
    if (receipt && loaded.current !== receipt.id) load(receipt);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [receipt]);

  const dirty = isDirty || attachmentsDirty;
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) => Boolean(editable) && dirty && currentLocation.pathname !== nextLocation.pathname,
  );
  useEffect(() => beforeUnloadGuard(Boolean(editable) && dirty), [editable, dirty]);

  const rows: ReceiptLineDraft[] = editable || !receipt ? lines : toForm(receipt).lines;
  const counts: RowCount[] = editable || !receipt ? lines.map(countRow) : receipt.lines.map(savedCount);
  const total = (pick: (c: RowCount) => number | null) => counts.reduce((s, c) => s + (pick(c) ?? 0), 0);
  const short = editable ? total((c) => c.short) : (receipt?.shortQty ?? 0);
  const kept = total((c) => c.kept);
  const later = total((c) => c.later);
  const badRows = counts.filter((c, i) => Object.keys(c.errors).length > 0 || receiptReasonError(rows[i]!, c)).length;
  const nothing = counts.every((c) => c.announced === 0);
  // Kiểm sau mà có hàng giữ lại hoặc thiếu thì BE đòi ảnh mở thùng (`evidence_required`, Documents/25 mục 4.1)
  const needsEvidence = editable && deliveryMode === 'left' && counts.some((c) => (c.kept ?? 0) > 0 || (c.short ?? 0) > 0);
  const missingEvidence = needsEvidence && attachments.length === 0;
  /** Lý do chặn còn đúng thì còn hiện; sửa xong tự mất */
  const stillBlocked = blockedBy && { rows: badRows > 0, nothing, evidence: missingEvidence }[blockedBy.why] ? blockedBy : null;
  const record: GoodsReceiptRecord = { createdBy: receipt?.requestCreatedById ?? '', short };
  const options = receipt ? goodsReceiptMachine.options(receipt.status, actor, record) : [];

  const handleError = (e: unknown) => {
    // Tự chờ React vẽ xong lỗi (ô, dòng hoặc thông báo đầu trang) rồi mới cuộn tới
    focusFirstInvalid();
    const problem = getProblem(e);
    const latest = conflictCurrent<GoodsReceipt>(e);
    if (problem?.code === 'version_conflict' && latest) {
      load(latest);
      setNotice({
        severity: 'warning',
        msg: 'Phiếu vừa được người khác sửa hoặc nhập kho. Trang đã hiện bản mới nhất, thay đổi của bạn chưa được lưu.',
      });
      return;
    }
    if (problem?.code === 'invalid_transition') {
      loaded.current = null;
      void query.refetch();
    }
    const fieldErrors = problem?.errors ?? {};
    let placed = 0;
    const rowErrs: Record<number, string> = {};
    const cells: Record<string, string> = {};
    for (const [path, message] of Object.entries(fieldErrors)) {
      const row = /^lines\.(\d+)$/.exec(path);
      if (row) {
        rowErrs[Number(row[1])] = message;
        continue;
      }
      const m = /^lines\.(\d+)\.(announced|accepted|defectKept|returnedOnSpot|reason)$/.exec(path);
      if (m) {
        cells[`${m[1]}.${SERVER_CELL[m[2]!]}`] = message;
        placed++;
      } else if (path === 'note') {
        setError('note', { message });
        placed++;
      }
    }
    setCellErrors(cells);
    const rowIdx = Object.keys(rowErrs).map(Number).sort((a, b) => a - b);
    // Tên sản phẩm mới trùng sản phẩm khác (409, Documents/21 §16.3): báo một lần, kèm link tới sản phẩm trùng tên và ai
    // sửa được; dòng chỉ gạch đỏ kèm nhãn ngắn (kiểm người bán KB2 2.3)
    if (problem?.code === 'new_product_name_taken' && rowIdx.length) {
      const names = [...new Set(rowIdx.map((i) => receipt?.lines[i]?.productName).filter((n): n is string => Boolean(n)))];
      setRowErrors(Object.fromEntries(rowIdx.map((i) => [i, 'Trùng tên sản phẩm khác'])));
      setNotice({
        severity: 'error',
        msg: (
          <>
            Tên {names.map((n) => `«${n}»`).join(', ')} đã là tên của một sản phẩm khác trong danh sách sản phẩm (dòng{' '}
            {rowIdx.map((i) => i + 1).join(', ')}). Người quản lý sản phẩm đổi tên sản phẩm đó, rồi bấm Nhập kho lại. Phiếu vẫn
            Đang kiểm.{' '}
            {names.map((n) => (
              <Link
                key={n}
                to={`${ROUTES.company.catalog(companyId)}?${new URLSearchParams({ search: n })}`}
                className="font-medium text-primary underline-offset-4 hover:underline"
              >
                Xem sản phẩm tên «{n}»
              </Link>
            ))}
          </>
        ),
      });
      return;
    }
    setRowErrors(rowErrs);
    if (rowIdx.length) {
      // Cùng một câu cho nhiều dòng thì gộp, không lặp lại
      const byMsg = new Map<string, number[]>();
      for (const i of rowIdx) byMsg.set(rowErrs[i]!, [...(byMsg.get(rowErrs[i]!) ?? []), i + 1]);
      const text = [...byMsg].map(([m, rows]) => `Dòng ${rows.join(', ')}: ${m}`).join(' ');
      setNotice({ severity: 'error', msg: `${text} Phiếu vẫn Đang kiểm.` });
      return;
    }
    setNotice({
      severity: 'error',
      msg: fieldErrors.attachmentIds ?? (placed ? `${problem?.title ?? 'Dữ liệu không hợp lệ'}. Xem các ô báo đỏ.` : problemMessage(e)),
    });
  };

  const save = async (values: ReceiptFormOutput): Promise<GoodsReceipt | null> => {
    if (!receipt) return null;
    setNotice(null);
    setBlockedBy(null);
    if (!dirty) return { ...receipt, version };
    try {
      const saved = await updateMut.mutateAsync({
        id: receipt.id,
        deliveryMode: values.deliveryMode,
        note: values.note,
        attachmentIds: attachments.map((a) => a.fileId),
        lines: values.lines.map((l) => ({
          lineId: l.lineId,
          announced: l.announced,
          accepted: l.accepted,
          defectKept: l.defectKept,
          returnedOnSpot: l.returnedOnSpot,
          reason: l.reason,
        })),
        version,
      });
      load(saved);
      return saved;
    } catch (e) {
      handleError(e);
      return null;
    }
  };

  /** Form sai: `useFocusInvalidOnSubmit` đưa con trỏ tới ô đỏ đầu tiên */
  const blockRows = (verb: Blocked['verb']) => () => {
    setNotice(null);
    setTried(true);
    setBlockedBy({ verb, why: 'rows' });
  };

  const onSave = handleSubmit(async (values) => {
    const saved = await save(values);
    if (saved) toast.success(`Đã lưu ${saved.number}`);
  }, blockRows('lưu'));

  /** Kiểm trước khi mở hộp xác nhận, để lỗi hiện ngay trên bảng */
  const askPost = (action: GoodsReceiptAction) =>
    void handleSubmit(() => {
      setNotice(null);
      if (nothing) {
        setBlockedBy({ verb: 'nhập kho', why: 'nothing' });
        if (rows[0]) gridRef.current?.focusCell(rows[0].lineId, 'announced');
      } else if (missingEvidence) {
        setBlockedBy({ verb: 'nhập kho', why: 'evidence' });
        focusFirstInvalid();
      } else {
        setBlockedBy(null);
        setConfirm(action);
      }
    }, blockRows('nhập kho'))();

  const onCell = (i: number, cell: ReceiptCell, text: string) => {
    const value = cell === 'accepted' ? normalizeAccepted({ ...getValues(`lines.${i}`), accepted: text }) : text;
    setValue(`lines.${i}.${cell}`, value, { shouldDirty: true });
    setCellErrors((all) => Object.fromEntries(Object.entries(all).filter(([k]) => !k.startsWith(`${i}.`))));
  };

  const runAction = async (target: GoodsReceipt, action: GoodsReceiptAction, reason?: string) => {
    try {
      const next = await actionMut.mutateAsync({ id: target.id, action, version: target.version, reason });
      load(next);
      toast.success(`${next.number}: ${RECEIPT_STATUS[next.status].label.toLowerCase()}`);
      return true;
    } catch (e) {
      if (reason !== undefined) setReasonError(problemMessage(e));
      else handleError(e);
      return false;
    }
  };

  const onConfirmAction = (action: GoodsReceiptAction) => {
    setConfirm(null);
    void handleSubmit(async (values) => {
      const saved = await save(values);
      if (saved) await runAction(saved, action);
    })();
  };

  const onCancel = async (reason: string) => {
    if (!receipt) return;
    setReasonError(null);
    if (await runAction({ ...receipt, version }, 'cancel', reason)) setCancelling(false);
  };

  const backToList = () => navigate(ROUTES.company.purchasing(companyId, 'receipts'));

  if (query.isError) return <PageError message={getErrorMessage(query.error)} onBack={backToList} />;
  if (!receipt) return <PageLoading />;

  const posting = confirm === 'post' || confirm === 'post_short';
  const plan = newProductPlan(
    editable ? lines.map((l, i) => ({ ...l, received: (counts[i]!.accepted ?? 0) + (counts[i]!.kept ?? 0) })) : [],
    requestQuery.data?.lines,
  );
  const planText = posting ? newProductConfirmText(plan) : null;
  const pendingNew = editable ? lines.filter((l) => l.isNew && l.sku === null).length : 0;
  // Sau nhập kho: dòng sản phẩm mới đã có SKU, gộp theo tên sản phẩm để mở trang hoàn thiện (Documents/29 bước 3)
  const madeNames =
    receipt.status === 'counting' || receipt.status === 'cancelled'
      ? []
      : [...new Set(receipt.lines.filter((l) => l.isNew && l.sku).map((l) => l.productName))];
  const confirmLabel = options.find((o) => o.transition.action === confirm)?.transition.label ?? '';

  return (
    <div>
      <PageHeader
        title={`Phiếu nhập kho ${receipt.number}`}
        subtitle={
          receipt.status === 'counting' ? 'Đếm hàng từng dòng rồi bấm Nhập kho.' : receipt.status === 'cancelled' ? 'Phiếu đã huỷ, chỉ xem.' : 'Phiếu đã nhập kho, chỉ xem.'
        }
        help="Dòng có hàng lỗi, thiếu hoặc chưa đúng có vạch vàng ở mép trái. Có thiếu thì chọn cách xử lý hàng thiếu: NCC giao bù, đóng phần thiếu hoặc kho đếm sai."
        onTour={startTour}
        action={
          <div className="flex flex-wrap gap-2" data-guide="gr-actions">
            <Button variant="outline" onClick={backToList}>
              <ArrowLeft />
              Danh sách
            </Button>
            {editable && (
              <Button variant="outline" disabled={busy || !dirty} onClick={onSave}>
                <Save />
                Lưu
              </Button>
            )}
            {options.map(({ transition: t, blocked }) => (
              <ActionButton
                key={t.action}
                variant={t.action === 'cancel' ? 'outline' : 'default'}
                className={cn(t.action === 'cancel' && 'text-destructive hover:text-destructive')}
                blockedReason={blocked && codeMessage(blocked)}
                disabled={busy}
                onClick={() => (t.action === 'cancel' ? setCancelling(true) : askPost(t.action))}
              >
                {t.label}
              </ActionButton>
            ))}
          </div>
        }
      />

      {notice && (
        <div data-form-error>
          <AlertMessage severity={notice.severity} className="mb-4" onClose={() => setNotice(null)}>
            {notice.msg}
          </AlertMessage>
        </div>
      )}
      {stillBlocked && (
        <div data-form-error>
          <AlertMessage severity="error" className="mb-4" onClose={() => setBlockedBy(null)}>
            {stillBlocked.why === 'rows' && (
              <>
                <b>
                  Chưa {stillBlocked.verb} được: {badRows} dòng chưa đúng.
                </b>{' '}
                Chọn ô viền đỏ để xem cách sửa.
              </>
            )}
            {stillBlocked.why === 'nothing' && (
              <>
                <b>Chưa nhập kho được: mọi SKU đều giao 0.</b> Hàng chưa tới thì để phiếu ở Đang kiểm hàng. Lập nhầm thì bấm Huỷ phiếu.
              </>
            )}
            {stillBlocked.why === 'evidence' && <b>Chưa nhập kho được: thiếu ảnh mở thùng.</b>}
          </AlertMessage>
        </div>
      )}
      {receipt.status === 'counting' && !canManage && (
        <AlertMessage severity="info" className="mb-4">
          Bạn chỉ xem được phiếu này. Người có quyền kiểm và nhập kho mới sửa được số.
        </AlertMessage>
      )}
      {prefilled && editable && (
        <AlertMessage severity="info" className="mb-4" onClose={() => setPrefilled(false)}>
          Đã điền sẵn SL NCC giao bằng số còn phải nhận. Sửa theo số ghi trên phiếu giao của NCC. Đếm được ít hơn phiếu giao thì sửa
          SL đạt.
        </AlertMessage>
      )}
      {pendingNew > 0 && (
        <AlertMessage severity="info" className="mb-4">
          Phiếu có {pendingNew} dòng là sản phẩm mới. Bấm Nhập kho thì dòng có SL đạt hoặc Giữ lại tạo biến thể; dòng chưa
          về hàng để lần nhập sau.
        </AlertMessage>
      )}
      {madeNames.length > 0 && (
        <AlertMessage severity="success" className="mb-4">
          Sản phẩm mới đã vào danh sách sản phẩm, còn thiếu thông tin thì ở bộ lọc Chờ hoàn thiện:{' '}
          {madeNames.map((name, k) => (
            <span key={name}>
              {k > 0 && ', '}
              <Link
                to={`${ROUTES.company.catalog(companyId)}?${new URLSearchParams({ readiness: 'incomplete', search: name })}`}
                className="font-medium text-primary underline-offset-4 hover:underline"
              >
                Hoàn thiện {name}
              </Link>
            </span>
          ))}
        </AlertMessage>
      )}
      {receipt.status === 'counting' && (editable ? deliveryMode : receipt.deliveryMode) === 'left' && (
        <AlertMessage severity="warning" className="mb-4">
          Người giao đã đi: kiểm và nhập kho trong 24 giờ kể từ khi lập phiếu ({formatDateTime(receipt.createdAt)}).
        </AlertMessage>
      )}

      <Card className="mb-4 py-4">
        <CardContent>
          <LifecycleSteps
            path={RECEIPT_PATH}
            current={receipt.status}
            history={receipt.statusHistory}
            statuses={RECEIPT_STATUS}
            isFinal={goodsReceiptMachine.isFinal}
            blocked={options.flatMap(({ transition: t, blocked }) =>
              blocked === 'second_person_required' ? [{ label: t.label, reason: codeMessage(blocked) }] : [],
            )}
          />
        </CardContent>
      </Card>

      <DetailGrid
        history={
          receipt.statusHistory.length > 0 ? (
            <StatusTimeline history={receipt.statusHistory} statuses={RECEIPT_STATUS} />
            ) : undefined
          }
        >
        <Card className="py-4">
          <CardContent className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <Info label="Trạng thái">
              <div data-testid="receipt-status">
                <StatusBadge status={receipt.status} statuses={RECEIPT_STATUS} />
              </div>
            </Info>
            <Info label="Đề nghị nhập hàng">
              <DocLink companyId={companyId} docRef={{ type: 'purchase_request', ...receipt.request }} />
              {' · '}
              {receipt.supplier.name}
            </Info>
            <Info label="Người lập">
              {receipt.createdBy} · {formatDateTime(receipt.createdAt)}
            </Info>
            <Info label="Người nhập kho">{receipt.postedAt ? `${receipt.postedBy} · ${formatDateTime(receipt.postedAt)}` : '—'}</Info>
            {receipt.followsUp && (
              <Info label="Giao bù cho phiếu">
                <DocLink companyId={companyId} docRef={receipt.followsUp} />
              </Info>
            )}
            {receipt.followUps.length > 0 && (
              <Info label="Phiếu giao bù">
                <div className="flex flex-wrap gap-x-3">
                  {receipt.followUps.map((f) => (
                    <DocLink key={f.id} companyId={companyId} docRef={f} />
                  ))}
                </div>
              </Info>
            )}
            {receipt.shortResolution && (
              <Info label="Xử lý hàng thiếu">
                {RESOLUTION_LABELS[receipt.shortResolution.kind]}
                {receipt.shortResolution.followUp && (
                  <>
                    {' · '}
                    <DocLink companyId={companyId} docRef={receipt.shortResolution.followUp} />
                  </>
                )}
                {receipt.shortResolution.note && (
                  <p className="text-xs text-muted-foreground">{receipt.shortResolution.note}</p>
                )}
              </Info>
            )}
          </CardContent>
        </Card>

        {receipt.status === 'short' && !receipt.shortResolution && canResolve && (
          <ShortResolutionCard
            receipt={receipt}
            canCloseShort={canCloseShort}
            loading={resolveMut.isPending}
            onSubmit={async (input, setFieldError) => {
              try {
                const next = await resolveMut.mutateAsync({ id: receipt.id, ...input, version });
                load(next);
                toast.success(`${next.number}: đã lưu cách xử lý hàng thiếu`);
              } catch (e) {
                const problem = getProblem(e);
                const errs = problem?.errors ?? {};
                if (errs.followUpNumber || errs.note) setFieldError(errs.followUpNumber ?? null, errs.note ?? null);
                else handleError(e);
              }
            }}
          />
        )}

        <Card className="py-4">
          <CardContent className="grid gap-4">
            <div className="grid gap-4 md:grid-cols-2">
              <div className="grid gap-1.5">
                <Label>Cách kiểm hàng</Label>
                {editable ? (
                  <RadioGroup
                    value={deliveryMode}
                    onValueChange={(v) => changeMode(v as DeliveryMode)}
                    className="grid gap-1"
                  >
                    {(Object.keys(DELIVERY_LABELS) as DeliveryMode[]).map((m) => (
                      <label key={m} className="flex items-center gap-2 text-sm">
                        <RadioGroupItem value={m} aria-label={DELIVERY_LABELS[m]} />
                        {DELIVERY_LABELS[m]}
                      </label>
                    ))}
                  </RadioGroup>
                ) : (
                  <p className="text-sm">{DELIVERY_LABELS[receipt.deliveryMode]}</p>
                )}
                {editable && (
                  <p className="text-xs text-muted-foreground">
                    {deliveryMode === 'left'
                      ? 'Ô "Trong đó trả ngay" bị khoá vì người giao đã đi. Hàng lỗi được giữ lại để trả NCC sau.'
                      : 'Người giao còn ở đây: hàng lỗi trả luôn được thì ghi vào "Trong đó trả ngay".'}
                  </p>
                )}
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="receipt-note">Ghi chú</Label>
                {editable ? (
                  <Textarea id="receipt-note" rows={2} aria-invalid={Boolean(errors.note)} {...register('note')} />
                ) : (
                  <p className="text-sm whitespace-pre-line">{receipt.note || '—'}</p>
                )}
                {errors.note && <p className="text-sm text-destructive">{errors.note.message}</p>}
              </div>
            </div>

            {modeNote && editable && (
              <AlertMessage severity="info" onClose={() => setModeNote(null)}>
                {modeNote}
              </AlertMessage>
            )}
            <div className="grid gap-2">
              <ReceiptLinesTable
                apiRef={gridRef}
                lines={rows}
                counts={counts}
                editable={Boolean(editable)}
                counting={receipt.status === 'counting'}
                driverLeft={editable ? deliveryMode === 'left' : false}
                showMissing={tried}
                serverErrors={cellErrors}
                rowErrors={rowErrors}
                onCell={onCell}
              />
              <p className="text-xs text-muted-foreground">
                Giữ lại = Hàng lỗi − Trả ngay. SL đạt tự tính = SL NCC giao − Hàng lỗi; đếm được ít hơn phiếu giao thì sửa SL đạt. Thiếu = SL
                NCC giao − Hàng lỗi − SL đạt.
              </p>
              {receipt.status === 'counting' && later > 0 && (
                <p className="text-xs text-muted-foreground" data-testid="receipt-later">
                  NCC còn giao sau: {formatQty(later)}. Chỉ để xem, không tính là thiếu.
                </p>
              )}
            </div>

            <div className="grid gap-1.5" data-field-error={stillBlocked?.why === 'evidence' ? '' : undefined}>
              <Label required={needsEvidence}>Ảnh, biên bản giao nhận</Label>
              {needsEvidence && (
                <p className="text-xs text-muted-foreground">
                  Kiểm sau mà có hàng lỗi giữ lại hoặc thiếu: phải có ít nhất một ảnh mở thùng.
                </p>
              )}
              {editable ? (
                <AttachmentField
                  value={attachments}
                  onChange={(next) => {
                    setAttachments(next);
                    setAttachmentsDirty(true);
                  }}
                  onBusyChange={setUploading}
                  disabled={busy && !uploading}
                  error={
                    stillBlocked?.why === 'evidence'
                      ? 'Người giao đã đi mà phiếu có hàng lỗi hoặc thiếu: đính ảnh mở thùng trước khi nhập kho'
                      : undefined
                  }
                />
              ) : attachments.length ? (
                <div className="flex flex-wrap gap-2">
                  {attachments.map((a) => (
                    <a
                      key={a.fileId}
                      href={a.url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-sm text-primary underline-offset-4 hover:underline"
                    >
                      {a.name}
                    </a>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">Không có đính kèm.</p>
              )}
            </div>
          </CardContent>
        </Card>
      </DetailGrid>

      <SecondPersonDialog
        open={posting}
        title={`${confirmLabel} ${receipt.number}?`}
        // API chưa trả tên người lập đề nghị nhập hàng (chỉ có requestCreatedById); hiện số đề nghị với nhãn đúng thay vì gắn số vào nhãn "Người lập"
        ownerLabel="Đề nghị nhập hàng"
        createdByName={receipt.request.number}
        selfApproval={receipt.requestCreatedById === actor.accountId}
        confirmLabel={confirmLabel}
        loading={busy}
        onConfirm={() => confirm && onConfirmAction(confirm)}
        onClose={() => setConfirm(null)}
      >
        <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 rounded-md border bg-table-head px-3 py-2.5 text-foreground [&_dd]:text-end [&_dd]:font-semibold [&_dd]:tabular-nums">
          <dt>SL đạt, vào tồn kho</dt>
          <dd>{formatQty(total((c) => c.accepted))}</dd>
          <dt>Hàng lỗi giữ lại</dt>
          <dd>{formatQty(kept)}</dd>
          <dt>Trả ngay cho người giao</dt>
          <dd>{formatQty(total((c) => c.returnedOnSpot))}</dd>
          <dt>Thiếu</dt>
          <dd className={cn(short > 0 && 'text-destructive-text')}>{formatQty(short)}</dd>
        </dl>
        <p>
          Hàng đạt cộng vào tồn kho.
          {kept > 0 && ' Hàng lỗi giữ lại chuyển vào khu Hàng lỗi/chờ kiểm, kèm sẵn phiếu trả hàng NCC nháp.'}
          {short > 0 && ' Đề nghị nhập hàng được đánh dấu "Nhà cung cấp giao thiếu" đến khi có cách xử lý phần thiếu.'} Sau khi nhập kho,
          phiếu không sửa được.
        </p>
        {planText && <p>{planText}</p>}
      </SecondPersonDialog>
      <ReasonDialog
        open={cancelling}
        title={`Huỷ phiếu ${receipt.number}`}
        message="Phiếu chưa nhập kho nên tồn không đổi; đề nghị nhập hàng vẫn còn chờ nhận như cũ."
        confirmLabel="Huỷ phiếu"
        destructive
        loading={busy}
        error={reasonError}
        onConfirm={onCancel}
        onClose={() => {
          setCancelling(false);
          setReasonError(null);
        }}
      />
      <ConfirmDialog
        open={blocker.state === 'blocked'}
        title="Rời trang khi chưa lưu?"
        message="Số đếm và đính kèm chưa lưu sẽ bị bỏ."
        confirmLabel="Rời trang"
        cancelLabel="Ở lại"
        destructive
        onConfirm={() => blocker.proceed?.()}
        onClose={() => blocker.reset?.()}
      />
    </div>
  );
}

function ShortResolutionCard({
  receipt,
  canCloseShort,
  loading,
  onSubmit,
}: {
  receipt: GoodsReceipt;
  canCloseShort: boolean;
  loading: boolean;
  onSubmit: (
    input: { kind: ShortResolutionKind; followUpNumber?: string; note: string },
    setFieldError: (followUp: string | null, note: string | null) => void,
  ) => void;
}) {
  const kinds = (Object.keys(RESOLUTION_LABELS) as ShortResolutionKind[]).filter(
    (k) => k !== 'close_short' || canCloseShort,
  );
  const [kind, setKind] = useState<ShortResolutionKind>('follow_up');
  const [followUp, setFollowUp] = useState('');
  const [note, setNote] = useState('');
  const [followUpError, setFollowUpError] = useState<string | null>(null);
  const [noteError, setNoteError] = useState<string | null>(null);

  const submit = () => {
    const f = followUp.trim();
    const n = note.trim();
    const fe = kind === 'follow_up' && !f ? 'Nhập số phiếu nhập kho giao bù' : null;
    const ne = kind !== 'follow_up' && !n ? (kind === 'close_short' ? 'Nhập lý do đóng thiếu' : 'Ghi rõ kho đếm sai thế nào') : n.length > 500 ? 'Tối đa 500 ký tự' : null;
    setFollowUpError(fe);
    setNoteError(ne);
    if (fe || ne) {
      focusFirstInvalid();
      return;
    }
    onSubmit({ kind, followUpNumber: kind === 'follow_up' ? f : undefined, note: n }, (a, b) => {
      setFollowUpError(a);
      setNoteError(b);
      focusFirstInvalid();
    });
  };

  return (
    <Card className="border-destructive/40 py-4" data-testid="short-resolution">
      <CardHeader>
        <CardTitle className="text-base">Xử lý hàng thiếu ({formatQty(receipt.shortQty)})</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        <RadioGroup value={kind} onValueChange={(v) => setKind(v as ShortResolutionKind)} className="grid gap-1">
          {kinds.map((k) => (
            <label key={k} className="flex items-center gap-2 text-sm">
              <RadioGroupItem value={k} aria-label={RESOLUTION_LABELS[k]} />
              {RESOLUTION_LABELS[k]}
            </label>
          ))}
        </RadioGroup>
        {kind === 'follow_up' && (
          <div className="grid gap-1.5 md:max-w-xs">
            <Label htmlFor="follow-up-number" required>Số phiếu nhập kho giao bù</Label>
            <Input
              id="follow-up-number"
              placeholder="NH-000123"
              value={followUp}
              aria-required
              aria-invalid={Boolean(followUpError)}
              onChange={(e) => setFollowUp(e.target.value)}
            />
            {followUpError && <p className="text-sm text-destructive">{followUpError}</p>}
            <p className="text-xs text-muted-foreground">Khi hàng bù tới, lập phiếu nhập kho mới từ đề nghị nhập hàng rồi ghi số phiếu đó ở đây.</p>
          </div>
        )}
        <div className="grid gap-1.5">
          <Label htmlFor="resolution-note" required={kind !== 'follow_up'}>{kind === 'follow_up' ? 'Ghi chú' : 'Lý do'}</Label>
          <Textarea
            id="resolution-note"
            rows={2}
            value={note}
            aria-required={kind !== 'follow_up' || undefined}
            aria-invalid={Boolean(noteError)}
            onChange={(e) => setNote(e.target.value)}
          />
          {noteError && <p className="text-sm text-destructive">{noteError}</p>}
        </div>
        <div>
          <Button disabled={loading} onClick={submit}>
            {loading ? 'Đang lưu...' : 'Lưu cách xử lý'}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
