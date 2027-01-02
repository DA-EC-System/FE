import { useRef, type Ref } from 'react';
import { Lock } from 'lucide-react';
import { EditableGrid, type EditableGridApi, type GridColumn } from '@/components/common/EditableGrid';
import { RequiredMark } from '@/components/common/RequiredMark';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { COUNT_LABELS, type CountKey, type RowCount } from './receiptCount';
import { MAX_RECEIPT_REASON, REASON_REQUIRED, formatQty, receiptLineName, receiptReasonError, type ReceiptLineDraft } from './shared';

export type ReceiptCell = CountKey | 'reason';

interface Row {
  i: number;
  line: ReceiptLineDraft;
  count: RowCount;
}

const qty = (v: number | null) => (v === null ? '—' : formatQty(v));
/** Ô người dùng gõ: số đúng thì ngăn nghìn, chữ sai hoặc ô trống giữ nguyên */
const typed = (text: string, v: number | null) => (v === null || !text.trim() ? text : formatQty(v));

const NUMBER = 'w-[57px] min-w-[57px] px-1.5 2xl:w-[84px]';

/** Bảng kiểm đếm của phiếu nhập kho: ô kiểu Excel, số suy ra tính ở `receiptCount.ts` */
export function ReceiptLinesTable({
  lines,
  counts,
  editable,
  counting,
  driverLeft,
  showMissing,
  serverErrors,
  rowErrors,
  onCell,
  apiRef,
}: {
  lines: readonly ReceiptLineDraft[];
  counts: readonly RowCount[];
  editable: boolean;
  /** Phiếu đang kiểm: dòng sản phẩm mới chưa có SKU */
  counting: boolean;
  /** Người giao đã đi: khoá ô Trả ngay */
  driverLeft: boolean;
  /** Đã bấm Lưu hoặc Nhập kho: báo cả ô bắt buộc còn trống */
  showMissing: boolean;
  /** Lỗi theo ô BE trả, khoá "<chỉ số dòng>.<cột>" */
  serverErrors: Readonly<Record<string, string>>;
  /** Lỗi cả dòng BE trả, theo chỉ số dòng */
  rowErrors: Readonly<Record<number, string>>;
  onCell: (index: number, cell: ReceiptCell, text: string) => void;
  apiRef?: Ref<EditableGridApi>;
}) {
  const grid = useRef<EditableGridApi | null>(null);
  const setGrid = (api: EditableGridApi | null) => {
    grid.current = api;
    if (typeof apiRef === 'function') apiRef(api);
    else if (apiRef) apiRef.current = api;
  };

  const rows: Row[] = lines.map((line, i) => ({ i, line, count: counts[i]! }));
  // Nhiều sản phẩm mà có sản phẩm nhiều biến thể: gom theo sản phẩm. Còn lại ghi tên sản phẩm ngay dưới SKU
  const products = new Set(lines.map((l) => l.productName)).size;
  const grouped = products > 1 && products < lines.length;

  const cellError = ({ i, line, count }: Row, columnId: string): string | undefined => {
    if (!editable) return undefined;
    const server = serverErrors[`${i}.${columnId}`];
    if (columnId === 'reason') {
      const error = receiptReasonError(line, count);
      return (error === REASON_REQUIRED && !showMissing ? undefined : error) ?? server;
    }
    if (columnId === 'announced' && !line.announced.trim() && !showMissing) return server;
    return count.errors[columnId as CountKey] ?? server;
  };

  const text = (key: CountKey) => ({ raw: (r: Row) => r.line[key], parse: (raw: string) => ({ ok: true as const, value: raw }) });

  const columns: GridColumn<Row>[] = [
    {
      id: 'sku',
      header: 'SKU',
      sticky: true,
      className: 'min-w-[100px]',
      render: ({ i, line }) => (
        <div className="min-w-0 py-0.5">
          <p className="font-medium break-words">
            {line.sku ?? line.productName}
            {line.isNew && ' '}
            {line.isNew && (
              <Badge variant="info" className="align-middle">
                Sản phẩm mới
              </Badge>
            )}
          </p>
          <p className="text-xs text-muted-foreground">
            {line.sku === null
              ? [line.attributesLabel, counting ? 'SKU tạo khi nhập kho' : 'Chưa về hàng'].filter(Boolean).join(' · ')
              : products > 1 && !grouped
                ? [line.productName, line.attributesLabel].filter(Boolean).join(' · ')
                : line.attributesLabel || line.productName}
          </p>
          {rowErrors[i] && (
            <p data-field-error className="mt-1 text-xs text-destructive" role="alert">
              {rowErrors[i]}
            </p>
          )}
        </div>
      ),
    },
    { id: 'outstanding', header: 'Còn phải nhận', numeric: true, className: NUMBER, render: ({ line }) => formatQty(line.outstanding) },
    {
      id: 'announced',
      header: COUNT_LABELS.announced,
      headerContent: (
        <span>
          {COUNT_LABELS.announced}
          {editable && <RequiredMark />}
        </span>
      ),
      numeric: true,
      className: NUMBER,
      render: ({ line, count }) => typed(line.announced, count.announced),
      edit: {
        ...text('announced'),
        errorAction: ({ line, count }) =>
          count.max !== null && (
            <span className="grid justify-items-start gap-2">
              <span>
                Phiếu chỉ nhận được {formatQty(line.outstanding)}.{' '}
                {driverLeft
                  ? `Để riêng ${qty(count.over)} cái dư, báo NCC lấy lại, rồi sửa SL NCC giao.`
                  : `Trả ${qty(count.over)} cái dư cho người giao rồi sửa SL NCC giao.`}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  grid.current?.saveCell(line.lineId, 'announced', String(count.max));
                  grid.current?.focusCell(line.lineId, 'announced');
                }}
              >
                Sửa thành {formatQty(count.max)}
              </Button>
            </span>
          ),
      },
    },
    {
      id: 'defect',
      header: COUNT_LABELS.defect,
      numeric: true,
      className: NUMBER,
      render: ({ line, count }) => typed(line.defect, count.defect),
      edit: text('defect'),
    },
    {
      id: 'returnedOnSpot',
      header: 'Trong đó trả ngay',
      headerContent: (
        <span>
          {editable && driverLeft && <Lock aria-hidden className="me-1 inline size-3 align-[-1px]" />}
          Trong đó trả ngay
        </span>
      ),
      numeric: true,
      className: NUMBER,
      render: ({ line, count }) => typed(line.returnedOnSpot, count.returnedOnSpot),
      edit: {
        ...text('returnedOnSpot'),
        readOnly: () => driverLeft && 'Đã khoá: người giao đã đi nên không trả ngay được. Hàng lỗi nằm ở Giữ lại.',
      },
    },
    { id: 'kept', header: 'Giữ lại', numeric: true, className: NUMBER, render: ({ count }) => qty(count.kept) },
    {
      id: 'accepted',
      header: COUNT_LABELS.accepted,
      numeric: true,
      className: NUMBER,
      render: ({ line, count }) =>
        count.errors.accepted ? line.accepted : count.accepted === null ? '—' : <span className="font-medium text-success-text">{formatQty(count.accepted)}</span>,
      edit: {
        raw: ({ line, count }) => (line.accepted.trim() ? line.accepted : count.accepted === null ? '' : String(count.accepted)),
        parse: (raw) => ({ ok: true, value: raw }),
        // Ô tự tính: dòng nhận cũng tự tính theo số của dòng đó
        copy: ({ line }) => line.accepted,
      },
    },
    {
      id: 'short',
      header: 'Thiếu',
      numeric: true,
      className: NUMBER,
      render: ({ count }) => <span className={cn((count.short ?? 0) > 0 && 'font-semibold text-destructive-text')}>{qty(count.short)}</span>,
    },
    {
      id: 'reason',
      header: 'Lý do',
      headerContent: <span data-guide="gr-reason">Lý do</span>,
      className: 'w-[164px] max-w-[164px] min-w-[164px] 2xl:w-[180px] 2xl:max-w-[180px]',
      render: ({ line, count }) =>
        line.reason.trim() ||
        (editable && count.needsReason && (
          <span className="text-muted-foreground">
            Ghi lý do
            <RequiredMark />
          </span>
        )),
      edit: {
        raw: ({ line }) => line.reason,
        parse: (raw) => ({ ok: true, value: raw }),
        multiline: { maxLength: MAX_RECEIPT_REASON },
      },
    },
  ];

  const sum = (pick: (c: RowCount) => number | null) => counts.reduce((s, c) => s + (pick(c) ?? 0), 0);
  const short = sum((c) => c.short);
  const totals = [
    lines.reduce((s, l) => s + l.outstanding, 0),
    sum((c) => c.announced),
    sum((c) => c.defect),
    sum((c) => c.returnedOnSpot),
    sum((c) => c.kept),
    sum((c) => c.accepted),
    short,
  ];

  return (
    <div className="overflow-hidden rounded-md border" data-guide="gr-lines" data-testid="receipt-lines">
      <EditableGrid<Row, number>
        apiRef={setGrid}
        gridId="purchasing-receipt-lines"
        mode="form"
        aria-label="Bảng kiểm đếm"
        columns={columns}
        rows={rows}
        getRowId={(r) => r.line.lineId}
        rowLabel={(r) => receiptLineName(r.line)}
        getVersion={() => 0}
        canEdit={editable}
        cellError={cellError}
        rowGroup={grouped ? (r) => ({ key: r.line.productName, label: r.line.productName }) : undefined}
        rowClassName={(r) =>
          cn(
            (r.count.needsReason || Object.keys(r.count.errors).length > 0) && 'chg',
            rowErrors[r.i] && '[&>td]:border-b-2 [&>td]:border-b-destructive',
          )
        }
        empty="Phiếu không có dòng nào."
        save={(r, columnId, value) => {
          onCell(r.i, columnId as ReceiptCell, String(value ?? ''));
          return Promise.resolve({ ok: true, version: 0 });
        }}
        footer={
          <tr className="[&>td]:bg-table-head [&>td]:px-1.5 [&>td]:py-2 [&>td]:font-semibold" data-testid="receipt-totals">
            <td className="sticky left-0 z-10 !px-2">Tổng</td>
            {totals.map((v, k) => (
              <td key={k} className={cn('text-end tabular-nums', k === totals.length - 1 && v > 0 && 'text-destructive-text')}>
                {formatQty(v)}
              </td>
            ))}
            <td />
          </tr>
        }
      />
    </div>
  );
}
