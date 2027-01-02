import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Check, ChevronLeft, ChevronRight, ListRestart, Save, Search, Trash2 } from 'lucide-react';
import { AlertMessage } from '@/components/common/AlertMessage';
import { ActionButton } from '@/components/common/ActionButton';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { EditableGrid, type EditableGridApi, type GridColumn } from '@/components/common/EditableGrid';
import { LifecycleSteps } from '@/components/common/LifecycleSteps';
import { ReasonDialog } from '@/components/common/ReasonDialog';
import { RequiredMark } from '@/components/common/RequiredMark';
import { RowAction } from '@/components/common/RowAction';
import { SecondPersonDialog } from '@/components/common/SecondPersonDialog';
import { SelfApprovedTag } from '@/components/common/SelfApprovedTag';
import { StatusTimeline } from '@/components/common/StatusTimeline';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { usePostOpeningStock, useSetReorderRule, useStockDocAction, useUpdateStockDoc } from '@/api/inventory.api';
import { onboardingKey } from '@/api/onboarding.api';
import { getProblem } from '@/api/client';
import { codeMessage, problemMessage } from '@/api/problemMessages';
import { conflictCurrent } from '@/features/identity/shared';
import { useCan, useTransitionActor } from '@/hooks/usePermission';
import { useLeaveGuard } from '@/hooks/useLeaveGuard';
import { focusAfterDialogs, focusFirstInvalid } from '@/lib/formFocus';
import { adjustmentMachine } from '@/lib/machines/stockDocument';
import { cn } from '@/lib/utils';
import { useAuthStore } from '@/stores/authStore';
import type { StockDoc, StockDocStatus, StockLevel } from '@/types/inventory';
import { formatCurrency, formatDateTime } from '@/utils/format';
import { formatMoneyText } from '@/utils/price';
import { PERMISSIONS } from '@/utils/permissions';
import { DOC_STATUS, draftNumber, formatDelta, formatQty, openingCostBlockedMessage } from './shared';
import { countSourceOf, fillFromPlatform, nextEmpty, pageOf, sheetCounts, visibleRows, type SheetFilter } from './stocktakeSheet';
import {
  cellErrorOf,
  docSignature,
  mergeDoc,
  minChanged,
  openingLines,
  openingSummary,
  postedRows,
  rowFromLevel,
  thresholdInputs,
  toSheetRow,
  type OpeningField,
  type OpeningRow,
} from './openingStock';
import { VariantPicker } from './VariantPicker';

const FILTERS: { key: SheetFilter; label: string }[] = [
  { key: 'all', label: 'Tất cả' },
  { key: 'empty', label: 'Chưa nhập' },
  { key: 'platform', label: 'Theo tồn sàn' },
  { key: 'diff', label: 'Có chênh lệch' },
];
const DOC_PATH: StockDocStatus[] = ['draft', 'pending', 'posted'];
/** Phiếu có thể hàng nghìn SKU: chia trang. Kéo chép và dán chạy trong một trang nên trang rộng hơn bảng của màn Kho */
const PAGE_SIZE = 100;
/** Ngưỡng tồn sai không chặn ghi sổ nên không phải chỗ cần đưa con trỏ tới */
const SKIP_MIN = { skip: '[data-col-id="minQty"]' };

type Attempt = 'save' | 'confirm' | 'submit';
const BLOCKED_TITLE: Record<Attempt, string> = {
  save: 'Chưa lưu nháp được',
  confirm: 'Chưa ghi sổ được',
  submit: 'Chưa gửi duyệt được',
};

/**
 * Bảng đếm tồn đầu kỳ của bước 8 wizard (Thành duyệt 02/01/2027, design 01-ton-dau-ky.html): bảng kiểu Excel kèm cột
 * Ngưỡng tồn. Người được tự duyệt bấm "Xác nhận tồn đầu kỳ" là ghi sổ ngay; người khác gửi duyệt. Nút nằm ở chân wizard
 * (`slot`). Cùng phiếu này mở ở màn Kho thì vẫn là `StockDocPage` với đủ bước duyệt.
 */
export function OpeningStockSheet({ doc, intro, slot, countOnly }: { doc: StockDoc; intro: ReactNode; slot: HTMLElement | null; countOnly: boolean }) {
  const can = useCan();
  const actor = useTransitionActor();
  const companyId = useAuthStore((s) => s.companyContext?.companyId ?? '');
  const qc = useQueryClient();
  const updateMut = useUpdateStockDoc();
  const actionMut = useStockDocAction();
  const postMut = usePostOpeningStock();
  const ruleMut = useSetReorderRule();

  const [rows, setRows] = useState<OpeningRow[]>(() => mergeDoc(doc, []));
  const [note, setNote] = useState(doc.note);
  const [loaded, setLoaded] = useState(() => ({ id: doc.id, version: doc.version, signature: docSignature(mergeDoc(doc, []), doc.note) }));
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  /** Lỗi BE trả theo ô (`<variantId>:<cột>`); sửa ô thì bỏ */
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<{ severity: 'warning' | 'error'; msg: string } | null>(null);
  /** SKU chưa lưu được ngưỡng lúc ghi sổ */
  const [failedMin, setFailedMin] = useState<string[]>([]);
  const [dialog, setDialog] = useState<'confirm' | 'submit' | 'approve' | 'reject' | null>(null);
  const [rejectError, setRejectError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [filter, setFilter] = useState<SheetFilter>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [goTo, setGoTo] = useState<string | null>(null);
  const grid = useRef<EditableGridApi>(null);
  const doneRef = useRef<HTMLDivElement>(null);

  const status = doc.status;
  const canApprove = can(PERMISSIONS.stockDocApprove);
  const withCost = can(PERMISSIONS.costView);
  const editable = status === 'draft' && can(PERMISSIONS.stockDocManage);
  const canConfirm = can(PERMISSIONS.stockDocManage) && canApprove && Boolean(actor.canSelfApprove);
  // Ngưỡng lưu cùng lúc ghi sổ, nên chỉ người ghi sổ được mới có cột này
  const withMin = can(PERMISSIONS.reorderManage) && (status === 'draft' ? canConfirm : canApprove);
  const minEditable = withMin && (editable || status === 'pending');
  const dirty = editable && docSignature(rows, note) !== loaded.signature;
  const minDirty = minEditable && rows.some(minChanged);

  const load = (next: StockDoc, nextRows: OpeningRow[]) => {
    setRows(nextRows);
    setNote(next.note);
    setLoaded({ id: next.id, version: next.version, signature: docSignature(nextRows, next.note) });
    setServerErrors({});
  };

  // Phiếu mới, hoặc người khác vừa đổi phiếu (SSE làm mới): nạp lại khi không có gì đang gõ dở trên nháp
  useEffect(() => {
    if (running || (doc.id === loaded.id && doc.version <= loaded.version)) return;
    if (doc.id === loaded.id && dirty && doc.status === 'draft') return;
    load(doc, mergeDoc(doc, doc.id === loaded.id ? rows : []));
    setAttempt(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, loaded, running, dirty]);

  const guard = useLeaveGuard(dirty || minDirty, {
    message: dirty
      ? 'Số đếm, giá vốn hoặc ngưỡng tồn chưa lưu sẽ bị bỏ.'
      : 'Ngưỡng tồn vừa nhập chỉ lưu khi phiếu ghi sổ; rời trang thì phải nhập lại.',
    includeSearch: true,
  });

  // ---------- Dòng đang hiện ----------
  const sheetRows = rows.map(toSheetRow);
  const ids = rows.map((r) => r.variantId).join(',');
  // Chụp thứ tự lúc đổi bộ lọc, tìm, số dòng; gõ số không làm dòng biến mất
  const order = useMemo(
    () => visibleRows(rows.map(toSheetRow), filter, search),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ids, filter, search],
  );
  const shown = pageOf(order, page, PAGE_SIZE);
  const counts = sheetCounts(sheetRows);
  const fills = editable ? fillFromPlatform(sheetRows) : [];

  useEffect(() => {
    if (!goTo) return;
    grid.current?.focusCell(goTo, 'counted');
    setGoTo(null);
  }, [goTo]);

  const showAll = (indexes: number[]) => {
    const all = visibleRows(sheetRows, 'all', '');
    const first = all.findIndex((i) => indexes.includes(i));
    setFilter('all');
    setSearch('');
    setPage(first < 0 ? 1 : Math.floor(first / PAGE_SIZE) + 1);
  };

  const goNextEmpty = () => {
    const active = document.activeElement?.closest('[data-row-id]')?.getAttribute('data-row-id');
    const at = rows.findIndex((r) => r.variantId === active);
    let list = order;
    let target = nextEmpty(sheetRows, list, at < 0 ? null : at);
    if (target === null) {
      list = visibleRows(sheetRows, 'empty', '');
      target = list[0] ?? null;
      if (target === null) return;
      setFilter('empty');
      setSearch('');
    }
    setPage(Math.floor(list.indexOf(target) / PAGE_SIZE) + 1);
    setGoTo(rows[target].variantId);
  };

  const fillPlatform = () => {
    const values = new Map(fills.map((f) => [f.index, String(f.value)]));
    setRows((prev) => prev.map((r, i) => (values.has(i) ? { ...r, counted: values.get(i)!, countSource: 'platform' } : r)));
    toast.success(`Đã điền ${formatQty(fills.length)} dòng theo tồn sàn. Lưu nháp để giữ lại.`);
  };

  // ---------- Kiểm ----------
  const tried = attempt === 'confirm' || attempt === 'submit';
  const errorAt = (r: OpeningRow, field: OpeningField, all = tried) => {
    if (field === 'minQty') {
      if (failedMin.includes(r.variantId)) {
        const now = r.savedMin.value === null ? 'bị người khác bỏ' : `được người khác đổi thành ${formatQty(r.savedMin.value)}`;
        return `Ngưỡng tồn vừa ${now}. Bấm Lưu lại ngưỡng tồn để ghi số của bạn.`;
      }
      return minEditable ? cellErrorOf(r, field, all) : undefined;
    }
    if (!editable || (field === 'cost' && !withCost)) return undefined;
    return serverErrors[`${r.variantId}:${field}`] ?? cellErrorOf(r, field, all);
  };
  const badRows = (all: boolean) => {
    const bad = (field: OpeningField) => rows.flatMap((r, i) => (errorAt(r, field, all) ? [i] : []));
    return { counted: bad('counted'), cost: bad('cost') };
  };
  const bad = badRows(tried);
  // Người không xem được giá vốn: BE trả cờ theo số đã lưu, dòng vừa sửa về 0 thì không tính
  const blindMissing = withCost || !editable ? 0 : rows.filter((r) => r.costMissing && draftNumber(r.counted) !== 0).length;

  const validate = (next: Attempt): boolean => {
    setNotice(null);
    setAttempt(next);
    const all = next !== 'save';
    const found = badRows(all);
    const indexes = [...found.counted, ...found.cost];
    if (rows.length && !indexes.length && !(all && blindMissing)) return true;
    if (indexes.length) showAll(indexes);
    focusFirstInvalid(SKIP_MIN);
    return false;
  };

  /** Lỗi 409, 422 của BE: nạp bản mới nhất, hoặc đặt lỗi vào đúng ô. Trả true khi phiếu đã ghi sổ bởi chính lần bấm trước */
  const handleError = (e: unknown, lineOrder: readonly OpeningRow[]) => {
    const problem = getProblem(e);
    const latest = conflictCurrent<StockDoc>(e);
    if ((problem?.code === 'version_conflict' || problem?.code === 'invalid_transition') && latest) {
      load(latest, mergeDoc(latest, rows));
      setAttempt(null);
      void qc.invalidateQueries({ queryKey: ['company', companyId, 'inventory'] });
      void qc.invalidateQueries({ queryKey: onboardingKey(companyId) });
      // Bấm hai lần, hoặc mạng đứt sau khi BE đã ghi sổ: việc đã xong, không báo là người khác sửa
      const last = latest.statusHistory.at(-1);
      if (latest.status === 'posted' && last?.by?.id === actor.accountId) {
        focusAfterDialogs(() => doneRef.current);
        return;
      }
      setNotice({
        severity: 'warning',
        msg: 'Phiếu vừa được người khác sửa, duyệt hoặc hoàn thành. Bảng đã hiện bản mới nhất, chưa có gì thay đổi.',
      });
      focusFirstInvalid(SKIP_MIN);
      return;
    }
    const placed: Record<string, string> = {};
    let costs = 0;
    for (const [path, message] of Object.entries(problem?.errors ?? {})) {
      const m = /^lines\.(\d+)\.(variantId|counted|unitCost)$/.exec(path);
      const row = m && lineOrder[Number(m[1])];
      if (!row) continue;
      if (m[2] === 'unitCost') costs++;
      if (m[2] === 'unitCost' && withCost) placed[`${row.variantId}:cost`] = message;
      if (m[2] === 'counted') placed[`${row.variantId}:counted`] = message;
      // SKU không còn bán: không có ô để sửa, chỉ còn cách bỏ dòng
      if (m[2] === 'variantId') placed[`${row.variantId}:counted`] = `${message}. Bỏ dòng này khỏi phiếu.`;
    }
    setServerErrors(placed);
    const indexes = rows.flatMap((r, i) => (placed[`${r.variantId}:counted`] || placed[`${r.variantId}:cost`] ? [i] : []));
    if (indexes.length) showAll(indexes);
    else setNotice({ severity: 'error', msg: costs ? openingCostBlockedMessage(costs) : (problem?.errors?.lines ?? problem?.errors?.note ?? problemMessage(e)) });
    focusFirstInvalid(SKIP_MIN);
  };

  // ---------- Lưu, ghi sổ ----------
  /** Lưu nháp nếu có gì đổi; ngưỡng tồn không thuộc phiếu nên giữ trên bảng */
  const saveDraft = async (): Promise<{ doc: StockDoc; rows: OpeningRow[] }> => {
    if (!dirty) return { doc: { ...doc, version: loaded.version }, rows };
    const saved = await updateMut.mutateAsync({ id: doc.id, area: 'stock', note: note.trim(), lines: openingLines(rows, withCost), version: loaded.version });
    const merged = mergeDoc(saved, rows);
    load(saved, merged);
    return { doc: saved, rows: merged };
  };

  const run = async (work: () => Promise<void>) => {
    setRunning(true);
    try {
      await work();
    } catch (e) {
      handleError(e, rows);
    } finally {
      setDialog(null);
      setRunning(false);
    }
  };

  const onSave = () => {
    if (!validate('save')) return;
    void run(async () => {
      await saveDraft();
      setAttempt(null);
      toast.success(`Đã lưu nháp ${doc.number}.${minDirty ? ' Ngưỡng tồn lưu khi xác nhận tồn đầu kỳ.' : ''}`);
    });
  };

  const finishPosting = (posted: StockDoc & { thresholdErrors?: { variantId: string }[] }, before: readonly OpeningRow[]) => {
    const conflicts = (posted.thresholdErrors ?? []).map((t) => t.variantId);
    const next = postedRows(posted, before, conflicts);
    load(posted, next);
    // Người khác đặt đúng số mình gõ thì không còn gì phải lưu lại
    setFailedMin(next.filter((r) => conflicts.includes(r.variantId) && minChanged(r)).map((r) => r.variantId));
    setAttempt(null);
    setNotice(null);
    setFilter('all');
    setSearch('');
    setPage(1);
    void qc.invalidateQueries({ queryKey: onboardingKey(companyId) });
    focusAfterDialogs(() => doneRef.current);
  };

  const onConfirm = () =>
    run(async () => {
      const draft = await saveDraft();
      const posted = await postMut.mutateAsync({
        id: doc.id,
        action: 'confirm',
        version: draft.doc.version,
        thresholds: withMin ? thresholdInputs(draft.rows) : [],
      });
      finishPosting(posted, draft.rows);
    });

  const onApprove = () =>
    run(async () => {
      const posted = await postMut.mutateAsync({ id: doc.id, action: 'approve', version: loaded.version, thresholds: withMin ? thresholdInputs(rows) : [] });
      finishPosting(posted, rows);
    });

  const onSubmit = () =>
    run(async () => {
      const draft = await saveDraft();
      const missing = withCost ? 0 : draft.doc.lines.filter((l) => l.costMissing).length;
      // Câu báo thiếu giá vốn hiện theo cờ trên dòng vừa lưu
      if (missing) return focusFirstInvalid(SKIP_MIN);
      const sent = await actionMut.mutateAsync({ id: doc.id, action: 'submit', version: draft.doc.version });
      load(sent, mergeDoc(sent, []));
      setAttempt(null);
      void qc.invalidateQueries({ queryKey: onboardingKey(companyId) });
      focusAfterDialogs(() => doneRef.current);
    });

  const onReject = async (reason: string) => {
    setRejectError(null);
    setRunning(true);
    try {
      const rejected = await actionMut.mutateAsync({ id: doc.id, action: 'reject', version: loaded.version, reason });
      load(rejected, mergeDoc(rejected, []));
      setDialog(null);
      void qc.invalidateQueries({ queryKey: onboardingKey(companyId) });
      focusAfterDialogs(() => doneRef.current);
    } catch (e) {
      setRejectError(problemMessage(e));
    } finally {
      setRunning(false);
    }
  };

  const onRetryMin = async () => {
    setRetrying(true);
    const left: string[] = [];
    let reason = '';
    for (const t of thresholdInputs(rows.filter((r) => failedMin.includes(r.variantId)))) {
      const setSaved = (value: number | null, version: number) =>
        setRows((prev) => prev.map((r) => (r.variantId === t.variantId ? { ...r, savedMin: { value, version } } : r)));
      try {
        const saved = await ruleMut.mutateAsync(t);
        setSaved(saved.minQty, saved.reorderVersion);
      } catch (e) {
        left.push(t.variantId);
        reason = problemMessage(e);
        const latest = conflictCurrent<StockLevel>(e);
        if (latest) setSaved(latest.minQty, latest.reorderVersion);
      }
    }
    const done = failedMin.length - left.length;
    setFailedMin(left);
    setRetrying(false);
    if (done) toast.success(`Đã lưu ngưỡng tồn cho ${formatQty(done)} SKU`);
    if (left.length) toast.error(`${formatQty(left.length)} SKU chưa lưu được ngưỡng tồn. ${reason}`);
  };

  // ---------- Bảng ----------
  const edit = (field: OpeningField) => ({
    raw: (r: OpeningRow) => r[field],
    // Chữ sai vẫn vào bảng để con trỏ đi tiếp; câu lỗi đi qua `cellError`
    parse: (raw: string) => ({ ok: true as const, value: raw }),
  });
  const columns: GridColumn<OpeningRow>[] = [
    {
      id: 'sku',
      header: 'SKU',
      sticky: true,
      className: 'min-w-36 sm:min-w-52',
      render: (r) => (
        <div className="min-w-0 leading-tight">
          <p className="font-medium break-all">{r.sku}</p>
          <p className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
            {r.attributesLabel}
            {countSourceOf(r) === 'platform' && (
              <Badge variant="outline" className="px-1 py-0 text-[11px] font-normal">
                Theo tồn sàn
              </Badge>
            )}
          </p>
        </div>
      ),
    },
    { id: 'platform', header: 'Tồn trên sàn', numeric: true, className: 'min-w-20', render: (r) => (r.platformStock === null ? '—' : formatQty(r.platformStock)) },
    { id: 'book', header: 'Tồn hệ thống', numeric: true, className: 'min-w-20', render: (r) => formatQty(r.book) },
    {
      id: 'counted',
      header: 'Thực tế',
      headerContent: (
        <span>
          Thực tế
          {editable && <RequiredMark />}
        </span>
      ),
      numeric: true,
      className: 'min-w-24',
      render: (r) => qtyDisplay(r.counted, errorAt(r, 'counted')),
      ...(editable && { edit: edit('counted') }),
    },
    {
      id: 'delta',
      header: 'Chênh lệch',
      numeric: true,
      className: 'min-w-20',
      render: (r) => {
        const n = draftNumber(r.counted);
        if (n === null) return '—';
        return <span className={cn(n < r.book && 'text-destructive-text')}>{formatDelta(n - r.book)}</span>;
      },
    },
    ...(withCost
      ? [
          {
            id: 'cost',
            header: 'Giá vốn đầu kỳ',
            headerContent: (
              <span title="Giá mua trung bình của số hàng đếm được, dùng để tính lãi của đơn bán từ hàng đang có.">
                Giá vốn đầu kỳ
                {editable && <RequiredMark />} (đ)
              </span>
            ),
            numeric: true,
            className: 'min-w-28',
            render: (r: OpeningRow) => {
              if (draftNumber(r.counted) === 0) return '—';
              return <span className={cn(errorAt(r, 'cost') && 'text-destructive-text')}>{formatMoneyText(r.cost) || (editable ? '' : '—')}</span>;
            },
            ...(editable && {
              edit: {
                ...edit('cost'),
                money: true,
                readOnly: (r: OpeningRow) => (draftNumber(r.counted) === 0 ? 'Không cần (đếm 0)' : false),
              },
            }),
          } satisfies GridColumn<OpeningRow>,
        ]
      : []),
    ...(withMin
      ? [
          {
            id: 'minQty',
            header: 'Ngưỡng tồn',
            headerContent: (
              <span>
                Ngưỡng tồn
                {minEditable && <span className="block font-normal">Không bắt buộc</span>}
              </span>
            ),
            numeric: true,
            className: 'min-w-24',
            render: (r: OpeningRow) => qtyDisplay(r.minQty, errorAt(r, 'minQty'), minEditable ? '' : '—'),
            ...(minEditable && { edit: edit('minQty') }),
          } satisfies GridColumn<OpeningRow>,
        ]
      : []),
    ...(editable
      ? [
          {
            id: 'drop',
            header: 'Thao tác',
            headerContent: <span className="sr-only">Thao tác</span>,
            className: 'w-10',
            render: (r: OpeningRow) => (
              <RowAction
                label={`Bỏ dòng ${r.sku}`}
                destructive
                reason={running ? 'Đang lưu' : null}
                onClick={() => {
                  setRows((prev) => prev.filter((x) => x.variantId !== r.variantId));
                  toast.success(`Đã bỏ dòng ${r.sku}`);
                }}
              >
                <Trash2 />
              </RowAction>
            ),
          } satisfies GridColumn<OpeningRow>,
        ]
      : []),
  ];

  const onCell = (r: OpeningRow, columnId: string, value: unknown) => {
    const field = columnId as OpeningField;
    const text = value === null ? '' : String(value);
    setServerErrors(({ [`${r.variantId}:${field}`]: _, ...rest }) => rest);
    setRows((prev) =>
      prev.map((x) => (x.variantId === r.variantId ? { ...x, [field]: text, ...(field === 'counted' && { countSource: 'manual' as const }) } : x)),
    );
    return Promise.resolve({ ok: true as const, version: 0 });
  };

  // ---------- Chân wizard ----------
  const approval = adjustmentMachine.options(status, actor, { createdBy: doc.createdById, lineCount: rows.length, missing: 0 });
  const optionOf = (action: 'approve' | 'reject') => approval.find((o) => o.transition.action === action);
  const approveOption = optionOf('approve');
  const rejectOption = optionOf('reject');
  let why = '';
  let actions: ReactNode = null;
  if (editable) {
    why = canConfirm ? 'Xác nhận tồn đầu kỳ để hoàn tất.' : 'Đếm đủ các dòng rồi gửi CEO duyệt.';
    actions = (
      <>
        <Button variant="outline" disabled={running || !dirty} onClick={onSave}>
          <Save />
          Lưu nháp
        </Button>
        {canConfirm ? (
          <Button disabled={running} onClick={() => validate('confirm') && setDialog('confirm')}>
            <Check />
            Xác nhận tồn đầu kỳ
          </Button>
        ) : (
          <Button disabled={running} onClick={() => validate('submit') && setDialog('submit')}>
            Gửi duyệt
          </Button>
        )}
      </>
    );
  } else if (status === 'pending' && approveOption) {
    actions = (
      <>
        <ActionButton
          variant="outline"
          className="text-destructive hover:text-destructive"
          blockedReason={rejectOption?.blocked && codeMessage(rejectOption.blocked)}
          disabled={running}
          onClick={() => setDialog('reject')}
        >
          Từ chối
        </ActionButton>
        <ActionButton blockedReason={approveOption.blocked && codeMessage(approveOption.blocked)} disabled={running} onClick={() => setDialog('approve')}>
          Duyệt
        </ActionButton>
      </>
    );
  } else if (status === 'pending') why = 'CEO duyệt và ghi sổ phiếu là hoàn tất.';
  else if (status === 'rejected' || status === 'cancelled') why = 'Cần phiếu kiểm kho mới để đếm lại.';

  const sum = openingSummary(rows);
  const summary = <Summary sum={sum} withCost={withCost} withMin={withMin} />;
  const last = doc.statusHistory.at(-1);
  const selfPosted = status === 'posted' && Boolean(last?.selfApproved);
  const problems = [
    bad.counted.length > 0 && `${formatQty(bad.counted.length)} dòng chưa có số đếm đúng`,
    bad.cost.length > 0 && `${formatQty(bad.cost.length)} dòng thiếu hoặc sai giá vốn đầu kỳ`,
  ].filter(Boolean);

  return (
    <div className="grid min-w-0 gap-4" data-testid="opening-stock-sheet" data-status={status}>
      <div ref={doneRef} tabIndex={-1} className="grid gap-3 outline-none">
        {status === 'posted' ? (
          <AlertMessage severity="success">
            <p>
              <b className="font-semibold">
                Đã ghi sổ tồn đầu kỳ: {formatQty(sum.skus)} SKU, {formatQty(sum.total)} món.
              </b>{' '}
              {countOnly ? 'Bạn đã xong phần của mình.' : 'Bấm Tiếp để sang bước sau.'}
            </p>
          </AlertMessage>
        ) : (
          intro
        )}
        {failedMin.length > 0 && (
          <AlertMessage severity="warning">
            <div className="grid justify-items-start gap-2" data-testid="min-failed">
              <p>
                <b className="font-semibold">Chưa lưu được ngưỡng tồn của {formatQty(failedMin.length)} SKU.</b> Tồn đầu kỳ vẫn ghi sổ xong.
                Lưu lại ngay ở đây, hoặc đặt sau ở Kho.
              </p>
              <Button size="sm" variant="outline" disabled={retrying} onClick={() => void onRetryMin()}>
                {retrying ? 'Đang lưu…' : 'Lưu lại ngưỡng tồn'}
              </Button>
            </div>
          </AlertMessage>
        )}
        {editable && !withCost && (
          <AlertMessage severity="info">
            <span data-testid="opening-cost-owner">
              Giá vốn đầu kỳ do CEO hoặc Nhân viên kho điền (vai trò xem được giá vốn). Bạn vẫn đếm và lưu nháp được; dòng đếm được hàng mà
              chưa có giá vốn đầu kỳ thì phiếu chưa gửi duyệt được.
              {blindMissing > 0 && ` Hiện còn ${formatQty(blindMissing)} dòng thiếu giá vốn đầu kỳ.`}
            </span>
          </AlertMessage>
        )}
      </div>

      {/* Người tự đếm tự xác nhận không có bước duyệt để theo dõi */}
      {!(editable && canConfirm) && (
        <div className="grid gap-4 rounded-lg border p-4" data-testid="opening-doc-info">
          {!selfPosted && (
            <LifecycleSteps path={DOC_PATH} current={status} history={doc.statusHistory} statuses={DOC_STATUS} isFinal={adjustmentMachine.isFinal} />
          )}
          <dl className="grid gap-4 text-sm sm:grid-cols-3">
            <Info label="Phiếu">Kiểm kho {doc.number}</Info>
            <Info label="Người lập" at={doc.createdAt}>
              {doc.createdBy}
            </Info>
            <Info label="Người duyệt" at={doc.postedAt}>
              {doc.postedAt ? doc.postedBy : '—'} {selfPosted && <SelfApprovedTag />}
            </Info>
            {status === 'rejected' && last?.reason && <Info label="Lý do từ chối">{last.reason}</Info>}
          </dl>
        </div>
      )}

      {editable && (
        <>
          <VariantPicker
            taken={new Set(rows.map((r) => r.variantId))}
            disabled={running}
            onPick={(level) => setRows((prev) => [...prev, rowFromLevel(level)])}
          />
          <div className="grid gap-3" data-testid="stocktake-toolbar">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
              <p className="min-w-0 flex-1 basis-64">
                <b className="font-semibold tabular-nums">
                  Đã nhập {formatQty(counts.all - counts.empty)}/{formatQty(counts.all)} dòng.
                </b>{' '}
                Chênh lệch = thực tế − tồn hệ thống. Tồn trên sàn chỉ để tham khảo khi đếm.{' '}
                {counts.empty > 0 && (
                  <button
                    type="button"
                    className="font-medium text-primary underline-offset-4 hover:underline"
                    // Giữ con trỏ ở ô đang chọn để tìm dòng trống sau dòng đó
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={goNextEmpty}
                  >
                    Tới dòng trống kế
                  </button>
                )}
              </p>
              {fills.length > 0 && (
                <Button size="sm" variant="outline" disabled={running} onClick={fillPlatform}>
                  <ListRestart />
                  Điền theo tồn sàn cho {formatQty(fills.length)} dòng trống
                </Button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="relative flex min-w-56 flex-1 items-center sm:max-w-xs">
                <Search className="pointer-events-none absolute start-2.5 size-4 text-muted-foreground" aria-hidden />
                <Input
                  type="search"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Tìm theo SKU, tên"
                  aria-label="Tìm dòng phiếu"
                  className="h-8 ps-8"
                />
              </label>
              {FILTERS.filter((f) => f.key !== 'platform' || counts.platform > 0 || filter === 'platform').map((f) => (
                <Button
                  key={f.key}
                  size="sm"
                  variant={filter === f.key ? 'default' : 'outline'}
                  aria-pressed={filter === f.key}
                  onClick={() => {
                    setFilter(f.key);
                    setPage(1);
                  }}
                >
                  {f.label} <span className="tabular-nums opacity-80">{formatQty(counts[f.key])}</span>
                </Button>
              ))}
            </div>
            {counts.platform > 0 && (
              <AlertMessage severity="warning">
                <p>
                  <b className="font-semibold">Dòng "Theo tồn sàn" chưa phải số đếm thật.</b> Hợp khi shop nhỏ tin số trên sàn. Sau khi bán ổn
                  định, nên kiểm kho lại các dòng này ở Kho.
                </p>
              </AlertMessage>
            )}
          </div>
        </>
      )}

      {notice && (
        <div data-form-error className="outline-none">
          <AlertMessage severity={notice.severity} onClose={() => setNotice(null)}>
            {notice.msg}
          </AlertMessage>
        </div>
      )}
      {attempt && editable && !rows.length && (
        <div data-form-error className="outline-none">
          <AlertMessage severity="error">Thêm ít nhất một dòng</AlertMessage>
        </div>
      )}
      {(attempt || Object.keys(serverErrors).length > 0) && problems.length > 0 && (
        <AlertMessage severity="error">
          <div data-testid="opening-errors">
            <p>
              <b className="font-semibold">
                {BLOCKED_TITLE[attempt ?? 'save']}: {problems.join(', ')}.
              </b>{' '}
              Chọn ô viền đỏ để xem cách sửa.
            </p>
            {bad.cost.length > 0 && (
              <p>Giá vốn đầu kỳ dùng để tính lãi của đơn bán từ hàng đang có. Nhập giá mua trung bình của số hàng đếm được.</p>
            )}
          </div>
        </AlertMessage>
      )}
      {tried && !problems.length && blindMissing > 0 && (
        <div data-form-error className="outline-none">
          <AlertMessage severity="error">{openingCostBlockedMessage(blindMissing)}</AlertMessage>
        </div>
      )}

      <div className="grid min-w-0 gap-1.5">
        <div className="min-w-0 overflow-hidden rounded-md border" data-testid="doc-lines">
          <EditableGrid<OpeningRow, number>
            gridId="opening-stock"
            mode="form"
            aria-label="Bảng đếm tồn đầu kỳ"
            columns={columns}
            rows={shown.items.map((i) => rows[i])}
            getRowId={(r) => r.variantId}
            rowLabel={(r) => r.sku}
            getVersion={() => 0}
            save={onCell}
            canEdit={!running && (editable || minEditable)}
            cellError={(r, columnId) =>
              columnId === 'counted' || columnId === 'cost' || columnId === 'minQty' ? errorAt(r, columnId) : undefined
            }
            rowGroup={(r) => ({ key: r.productName, label: r.productName })}
            empty={rows.length ? 'Không có dòng nào khớp bộ lọc.' : 'Tìm và thêm SKU vào phiếu.'}
            apiRef={grid}
            // Cả bảng cuộn theo trang, không lồng thêm vùng cuộn dọc; chừa chỗ cho chân wizard dính đáy
            maxHeightClass="max-h-none [&_td]:scroll-mt-24 [&_td]:scroll-mb-48"
          />
        </div>
        {minEditable && (
          <p className="text-xs text-muted-foreground">
            Ngưỡng tồn: số có thể bán xuống tới số này thì gợi ý nhập hàng. Để trống được.
          </p>
        )}
        {shown.pages > 1 && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm" data-testid="stocktake-pager">
            <span className="text-muted-foreground tabular-nums">
              {formatQty(shown.from)}–{formatQty(shown.to)} trên {formatQty(order.length)} dòng
            </span>
            <span className="flex items-center gap-2">
              <Button size="sm" variant="outline" aria-label="Trang trước" disabled={shown.page <= 1} onClick={() => setPage(shown.page - 1)}>
                <ChevronLeft />
              </Button>
              <span className="tabular-nums">
                {shown.page} / {shown.pages}
              </span>
              <Button size="sm" variant="outline" aria-label="Trang sau" disabled={shown.page >= shown.pages} onClick={() => setPage(shown.page + 1)}>
                <ChevronRight />
              </Button>
            </span>
          </div>
        )}
      </div>

      {editable && (
        <div className="grid gap-1.5">
          <Label htmlFor="opening-note">Ghi chú</Label>
          <Textarea id="opening-note" rows={2} maxLength={500} disabled={running} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
      )}

      {status === 'posted' && (
        <section className="grid gap-3 rounded-lg border p-4">
          <h2 className="text-base font-semibold">Lịch sử</h2>
          <StatusTimeline history={doc.statusHistory} statuses={DOC_STATUS} />
        </section>
      )}

      {slot &&
        createPortal(
          <>
            {why && (
              <span className="text-sm text-muted-foreground" data-testid="opening-why">
                {why}
              </span>
            )}
            {actions}
          </>,
          slot,
        )}

      <ConfirmDialog
        open={dialog === 'confirm'}
        title="Xác nhận tồn đầu kỳ?"
        confirmLabel={running ? 'Đang ghi sổ…' : 'Xác nhận và ghi sổ'}
        loading={running}
        onConfirm={() => void onConfirm()}
        onClose={() => setDialog(null)}
        message={
          <div className="grid gap-3">
            {summary}
            <ul className="list-disc space-y-1 ps-5">
              <li>Ghi sổ ngay phiếu {doc.number}. Lịch sử ghi bạn lập và tự duyệt.</li>
              <li>Commerio bắt đầu cập nhật tồn lên sàn và giữ hàng cho đơn.</li>
              <li>Ghi sổ rồi không sửa được. Đếm nhầm thì lập phiếu kiểm kho mới ở Kho.</li>
            </ul>
          </div>
        }
      />
      <ConfirmDialog
        open={dialog === 'submit'}
        title={`Gửi duyệt ${doc.number}?`}
        confirmLabel={running ? 'Đang gửi…' : 'Gửi duyệt'}
        loading={running}
        onConfirm={() => void onSubmit()}
        onClose={() => setDialog(null)}
        message={
          <div className="grid gap-3">
            {summary}
            <p>Hàng trên phiếu bị tạm khoá (không bán được) đến khi duyệt hoặc từ chối. Phiếu chờ duyệt không sửa được.</p>
          </div>
        }
      />
      <SecondPersonDialog
        open={dialog === 'approve'}
        title={`Duyệt ${doc.number}?`}
        createdByName={doc.createdBy}
        selfApproval={doc.createdById === actor.accountId}
        confirmLabel={running ? 'Đang ghi sổ…' : 'Duyệt'}
        loading={running}
        onConfirm={() => void onApprove()}
        onClose={() => setDialog(null)}
      >
        {summary}
        <p>Tồn kho thay đổi theo các dòng của phiếu. Phiếu đã duyệt không sửa, không huỷ được.</p>
      </SecondPersonDialog>
      <ReasonDialog
        open={dialog === 'reject'}
        title={`Từ chối ${doc.number}`}
        confirmLabel={running ? 'Đang lưu…' : 'Từ chối'}
        destructive
        loading={running}
        error={rejectError}
        onConfirm={(reason) => void onReject(reason)}
        onClose={() => {
          setDialog(null);
          setRejectError(null);
        }}
      />
      {guard.dialog}
    </div>
  );
}

/** Chữ trong ô số: đúng thì có ngăn nghìn, sai thì giữ nguyên chữ đã gõ, tô đỏ */
function qtyDisplay(text: string, error: string | undefined, empty = '') {
  const n = draftNumber(text);
  return <span className={cn(error && 'text-destructive-text')}>{n === null ? text || empty : formatQty(n)}</span>;
}

function Info({ label, at, children }: { label: string; at?: string | null; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd>
        {children}
        {at && <span className="block text-xs text-muted-foreground">{formatDateTime(at)}</span>}
      </dd>
    </div>
  );
}

/** Tóm tắt phiếu trong hộp xác nhận, gửi duyệt, duyệt */
function Summary({ sum, withCost, withMin }: { sum: ReturnType<typeof openingSummary>; withCost: boolean; withMin: boolean }) {
  const items: [string, string][] = [
    ['SKU đã đếm', formatQty(sum.skus)],
    ['Tổng số món', formatQty(sum.total)],
    ...(withCost ? [['Giá trị tồn theo giá vốn', formatCurrency(sum.value)] as [string, string]] : []),
    ...(withMin ? [['SKU có ngưỡng tồn', `${formatQty(sum.withMin)}/${formatQty(sum.skus)}`] as [string, string]] : []),
  ];
  return (
    <>
      <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 rounded-md border px-3 py-2 text-sm text-foreground" data-testid="opening-summary">
        {items.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="text-end font-medium tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {sum.total === 0 && (
        <AlertMessage severity="warning">
          <p>
            <b className="font-semibold">Mọi SKU đều đếm bằng 0.</b> Ghi sổ xong, Commerio cập nhật tồn lên sàn là 0 nên khách không đặt mua được.
          </p>
        </AlertMessage>
      )}
      {withMin && sum.badMin > 0 && (
        <AlertMessage severity="warning">
          <p>{formatQty(sum.badMin)} SKU có ngưỡng tồn chưa đúng nên không lưu ngưỡng của SKU đó. Đặt lại sau ở Kho.</p>
        </AlertMessage>
      )}
    </>
  );
}
