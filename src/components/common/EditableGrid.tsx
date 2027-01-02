import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  Fragment,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from 'react';
import { getCoreRowModel, useReactTable, type ColumnDef } from '@tanstack/react-table';
import { Check, Loader2, Lock, LockOpen, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { getErrorMessage } from '@/api/client';
import { cn } from '@/lib/utils';
import { formatMoneyText } from '@/utils/price';
import { EmptyState } from './EmptyState';
import { HeaderLabel, PaginationBar, type ServerPagination } from './DataTable';
import { cellKey, statusReducer, type CellStatus } from './editableGrid/cellStatus';
import { FillHandle } from './editableGrid/FillHandle';
import { CellPopover } from './editableGrid/CellPopover';
import { RowBatch } from './editableGrid/rowBatch';
import { fillRange, parseClipboard } from './editableGrid/gridFill';
import { afterCommit, editKeyAction, idleKeyAction, isToggleLock, type CellPos } from './editableGrid/gridKeys';
import { readLocked, writeLocked } from './editableGrid/gridLock';
import { RowSaveQueue, type SaveResult } from './editableGrid/rowSaveQueue';
import { useFillDrag } from './editableGrid/useFillDrag';
import { editMoneyInput } from './moneyInputEdit';

/** Một dòng trong lượt lưu nhiều dòng: các ô của cùng dòng gửi chung */
export interface RowChange<T, V> {
  row: T;
  values: Record<string, unknown>;
  version: V;
}
/** `errors`: lỗi theo cột khi cả dòng không lưu được */
export type RowSaveResult<V> = SaveResult<V> & { errors?: Record<string, string | undefined> };

export type { SaveResult } from './editableGrid/rowSaveQueue';

/** Đọc chữ trong ô thành giá trị gửi đi; sai thì không gửi, ô giữ chế độ sửa */
export type ParseResult = { ok: true; value: unknown } | { ok: false; error: string };

export interface GridColumn<T> {
  id: string;
  header: string;
  /** Tên ô cho trình đọc màn hình, ghép với nhãn dòng: "Giá chuẩn SP00008-123-100G". Mặc định là `header` */
  label?: string;
  /** Nội dung tiêu đề thay cho chữ `header`, vd ô chọn mọi dòng */
  headerContent?: ReactNode;
  help?: ReactNode;
  className?: string;
  numeric?: boolean;
  /** Cột định danh: dính bên trái khi cuộn ngang */
  sticky?: boolean;
  testId?: string;
  /**
   * Ô có ô nhập riêng (vd thông tin sản phẩm mới trên đề nghị nhập hàng): ô nhập trong ô vẫn nhận Tab, Enter trên ô đưa
   * focus vào ô nhập đầu tiên
   */
  interactive?: boolean;
  /** Nội dung ô khi không sửa */
  render: (row: T) => ReactNode;
  edit?: {
    /** Ô tiền: chữ trong ô sửa có ngăn nghìn khi gõ, như `MoneyInput` */
    money?: boolean;
    /** Chữ đặt sẵn trong ô sửa (giá trị đang lưu) */
    raw: (row: T) => string;
    parse: (raw: string) => ParseResult;
    /** Chữ đem đi khi kéo chép, Ctrl+D; mặc định là chữ đang hiện. Ô tự tính trả '' để dòng nhận cũng tự tính */
    copy?: (row: T) => string;
    /** Ô ghi chú: sửa trong hộp nhiều dòng đè lên bảng */
    multiline?: { maxLength: number };
    /** `mode="form"`: nút sửa nhanh dưới câu lỗi của ô */
    errorAction?: (row: T) => ReactNode;
    /** Dòng này không sửa được ô này; chuỗi là lý do (hiện khi rê chuột) */
    readOnly?: (row: T) => boolean | string;
    /** Phần thêm dưới giá trị, vd chip gợi ý. `save` lưu ngay một chữ như khi gõ rồi Enter */
    extra?: (row: T, ctx: { locked: boolean; save: (raw: string) => void }) => ReactNode;
  };
}

export interface EditableGridApi {
  /** Mở khoá, chọn ô, cuộn tới; `edit` mở luôn ô sửa */
  focusCell: (rowId: string, columnId: string, options?: { edit?: boolean }) => void;
  /** Lưu một chữ vào ô như người dùng gõ rồi Enter (qua hàng đợi của dòng) */
  saveCell: (rowId: string, columnId: string, raw: string) => void;
  /** Lưu nhiều ô một lượt như khi kéo chép: có thông báo kết quả và Hoàn tác. `verb`: "Đã điền" */
  saveCells: (cells: { rowId: string; columnId: string; raw: string }[], verb: string) => void;
  /** Báo lỗi từ một lần lưu bên ngoài bảng, vd áp gợi ý cho nhiều dòng */
  setCellError: (rowId: string, columnId: string, message: string, draft: string, conflict?: boolean) => void;
  markSaved: (rowId: string, columnId: string) => void;
  /**
   * Ô đầu tiên (theo thứ tự dòng, cột) còn chữ chưa lưu được: ô sửa đang mở báo lỗi, hoặc ô báo lỗi giữ chữ đã gõ.
   * Trang ghi ô vào form (không gọi API theo ô) dựa vào đây để chặn Lưu cả phiếu khi chữ sai chưa vào form (FE#476)
   */
  firstInvalid: () => { rowId: string; columnId: string; message: string } | null;
}

interface EditableGridProps<T, V> {
  /** Khoá nhớ trạng thái khoá sửa trong localStorage */
  gridId: string;
  'aria-label': string;
  columns: GridColumn<T>[];
  rows: T[];
  getRowId: (row: T) => string;
  /** Nhãn dòng ghép vào tên ô, thường là mã SKU */
  rowLabel: (row: T) => string;
  getVersion: (row: T) => V;
  /**
   * Gửi một ô; trả version mới để lượt sau cùng dòng dùng. Không ném lỗi thì tốt; ném thì ô hiện câu lỗi chung.
   * Hoàn tác kéo chép về ô trống thì `value` là null, kể cả cột mà `parse('')` báo lỗi (ô bắt buộc lúc đầu chưa điền)
   */
  save: (row: T, columnId: string, value: unknown, version: V) => Promise<SaveResult<V>>;
  /**
   * Lưu nhiều dòng trong một lần gọi API, dùng khi kéo chép, dán, hoàn tác; trả kết quả theo đúng thứ tự `changes`.
   * Không có thì gọi `save` lần lượt từng ô
   */
  saveRows?: (changes: RowChange<T, V>[]) => Promise<RowSaveResult<V>[]>;
  /**
   * `form`: bảng là một phần của form, `save` chỉ ghi vào form. Luôn sửa được khi `canEdit` (không có Khoá sửa), không
   * hiện đang lưu/đã lưu, lỗi nằm trong hộp nhỏ cạnh ô nên dòng không cao lên, Tab đi tiếp các ô sửa được, Delete xoá ô
   */
  mode?: 'live' | 'form';
  /** Gom các dòng liền nhau dưới một dòng tiêu đề, vd theo sản phẩm */
  rowGroup?: (row: T) => { key: string; label: ReactNode };
  /** Các `<tr>` cuối bảng, vd dòng Tổng */
  footer?: ReactNode;
  /**
   * Lỗi từ ngoài bảng của một ô, vd kiểm form khi bấm Lưu cả phiếu. Hiện khi ô không có trạng thái lưu riêng; nối qua
   * aria-describedby như lỗi lưu ô
   */
  cellError?: (row: T, columnId: string) => string | undefined;
  /** Nạp lại một dòng sau xung đột version */
  reloadRow?: (row: T) => Promise<void>;
  /** Không có quyền sửa: không hiện nút khoá, bảng luôn chỉ đọc */
  canEdit: boolean;
  /** Hành động phụ trên thanh công cụ */
  actions?: ReactNode;
  selectedCount?: number;
  isRowSelected?: (row: T) => boolean;
  rowClassName?: (row: T) => string | undefined;
  loading?: boolean;
  fetching?: boolean;
  empty?: ReactNode;
  pagination?: ServerPagination;
  onBusyChange?: (busy: boolean) => void;
  /** Có hay hết ô còn chữ chưa lưu được (xem `firstInvalid`): trang tính là còn thay đổi để hỏi trước khi rời */
  onInvalidChange?: (invalid: boolean) => void;
  apiRef?: Ref<EditableGridApi>;
  /** Chiều cao tối đa vùng cuộn, đầu bảng dính trong vùng này */
  maxHeightClass?: string;
}

interface Editing {
  rowId: string;
  columnId: string;
  value: string;
  error?: string;
  /** Mở bằng gõ đè: đặt con trỏ cuối thay vì chọn hết */
  typed: boolean;
}

/** Một ô sắp ghi khi kéo chép, dán */
interface CellWrite {
  row: number;
  col: number;
  raw: string;
}

/** Một ô đã đọc xong, chờ gửi */
interface CellSave {
  rowId: string;
  columnId: string;
  value: unknown;
  draft: string;
  before: string;
}

/** Ô đã ghi trong một lần sửa, kéo chép, dán: chữ cũ để hoàn tác, giá trị mới để biết ô có bị sửa tiếp không */
interface UndoCell {
  rowId: string;
  columnId: string;
  before: string;
  after: unknown;
}

const SAVED_MS = 1200;
/** Số lần ghi nhớ để Ctrl+Z */
const UNDO_MAX = 50;
const INNER_FOCUSABLE = 'a[href], button, input, select, textarea, [tabindex]:not([role="gridcell"])';

/**
 * Bảng sửa trực tiếp từng ô có khoá (FE#475, kiểu Next Engine). Ô hiện chữ; mở sửa bằng bấm đúp, Enter, F2 hoặc gõ đè;
 * lưu ngay từng ô qua hàng đợi theo dòng. Mặc định khoá. Lỗi theo ô chỉ nối qua aria-describedby, không role="alert".
 */
export function EditableGrid<T, V>(props: EditableGridProps<T, V>) {
  const {
    gridId,
    columns,
    rows,
    getRowId,
    rowLabel,
    canEdit,
    actions,
    selectedCount,
    isRowSelected,
    rowClassName,
    loading,
    fetching,
    empty = 'Không có dữ liệu',
    pagination,
    apiRef,
    maxHeightClass = 'max-h-[70vh]',
  } = props;
  const form = props.mode === 'form';
  const latest = useRef(props);
  latest.current = props;

  const [lockedPref, setLockedPref] = useState(() => readLocked(gridId));
  const locked = !canEdit || (lockedPref && !form);
  // `mode="form"`: chưa chọn ô nào thì Tab vào bảng tới ô sửa được đầu tiên
  const [active, setActive] = useState<CellPos | null>(form ? null : { row: 0, col: 0 });
  const [editing, setEditingState] = useState<Editing | null>(null);
  const editingRef = useRef<Editing | null>(null);
  const setEditing = (next: Editing | null) => {
    editingRef.current = next;
    setEditingState(next);
  };
  const [statuses, dispatch] = useReducer(statusReducer, {});
  const statusesRef = useRef(statuses);
  statusesRef.current = statuses;
  const [announce, setAnnounce] = useState('');
  const tableRef = useRef<HTMLTableElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const undoStack = useRef<Promise<UndoCell[]>[]>([]);
  const [focused, setFocused] = useState(false);
  const [hover, setHover] = useState<CellPos | null>(null);
  const pendingFocus = useRef(false);

  const [queue] = useState(
    () =>
      new RowSaveQueue<V>((busy) => {
        latest.current.onBusyChange?.(busy);
      }),
  );

  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  // Luôn tìm theo id trên danh sách mới nhất: lượt lưu chạy sau một lần await, lúc đó bảng có thể đã đổi trang, đổi bộ
  // lọc hay tải lại làm dòng xê dịch, chỉ số dòng của lần vẽ cũ trỏ sang SKU khác
  const indexOfRow = (rowId: string) => rowsRef.current.findIndex((r) => latest.current.getRowId(r) === rowId);
  const findRow = (rowId: string): T | undefined => rowsRef.current[indexOfRow(rowId)];
  const colIndex = (columnId: string) => columns.findIndex((c) => c.id === columnId);

  // Dữ liệu đổi (đổi trang, lọc) thì giữ ô chọn trong bảng
  const rowCount = rows.length;
  const colCount = columns.length;
  const chosen = active ?? { row: 0, col: Math.max(0, columns.findIndex((c) => c.edit)) };
  const pos = { row: Math.min(chosen.row, Math.max(0, rowCount - 1)), col: Math.min(chosen.col, Math.max(0, colCount - 1)) };

  const readOnlyReason = (row: T, col: GridColumn<T>): boolean | string => (col.edit ? (col.edit.readOnly?.(row) ?? false) : true);
  const statusOf = (rowId: string, columnId: string): CellStatus | undefined => statuses[cellKey(rowId, columnId)];
  const isEditable = (row: T | undefined, col: GridColumn<T> | undefined) => {
    if (!row || !col?.edit || locked || readOnlyReason(row, col)) return false;
    // Ô xung đột phải tải lại dòng trước, sửa tiếp thì lại vấp version cũ
    const st = statusOf(getRowId(row), col.id);
    return !(st?.kind === 'error' && st.conflict);
  };

  const cellEl = (p: CellPos) => tableRef.current?.querySelector<HTMLElement>(`[data-cell="${p.row}:${p.col}"]`) ?? null;

  const moveTo = (p: CellPos) => {
    pendingFocus.current = true;
    setActive(p);
  };

  // Đưa focus tới ô chọn (hoặc ô sửa) sau khi vẽ lại
  useLayoutEffect(() => {
    if (!pendingFocus.current || editing) return;
    pendingFocus.current = false;
    const el = cellEl(pos);
    el?.focus();
    el?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  });

  // Nút, link, ô chọn trong ô không nhận Tab: Tab vào bảng một lần (roving tabindex), Enter trên ô mới bấm tới
  useLayoutEffect(() => {
    tableRef.current?.querySelectorAll<HTMLElement>(`tbody [role="gridcell"]:not([data-interactive]) :is(${INNER_FOCUSABLE})`).forEach((el) => {
      if (!el.hasAttribute('data-grid-editor')) el.tabIndex = -1;
    });
  });

  const toggleLock = useCallback(
    (next?: boolean) => {
      if (!latest.current.canEdit || latest.current.mode === 'form') return;
      setLockedPref((prev) => {
        const value = next ?? !prev;
        writeLocked(gridId, value);
        return value;
      });
    },
    [gridId],
  );

  const timers = useRef(new Set<number>());
  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach((t) => window.clearTimeout(t));
  }, []);
  /** Tắt dấu đã lưu sau khoảng 1 giây */
  const expireLater = (rowId: string, columnId: string) => {
    const t = window.setTimeout(() => {
      timers.current.delete(t);
      dispatch({ type: 'expire', rowId, columnId });
    }, SAVED_MS);
    timers.current.add(t);
  };

  /** Trả true khi lưu được. `after`: đợi lượt này xong mới gửi */
  const runSave = (rowId: string, col: GridColumn<T>, value: unknown, draft: string, after?: Promise<unknown>): Promise<boolean> => {
    // Bản chụp của chính dòng này lúc xếp lượt: dòng đã rời bảng (đổi trang, lọc) vẫn gửi đúng SKU
    const snapshot = findRow(rowId);
    if (!snapshot) return Promise.resolve(false);
    if (form) {
      // Ghi thẳng vào form: số mới hiện ngay, không cần trạng thái đang lưu
      return latest.current.save(snapshot, col.id, value, latest.current.getVersion(snapshot)).then((result) => {
        dispatch(result.ok ? { type: 'clear', rowId, columnId: col.id } : { type: 'error', rowId, columnId: col.id, message: result.error, draft });
        return result.ok;
      });
    }
    dispatch({ type: 'saving', rowId, columnId: col.id, draft });
    const label = `${col.label ?? col.header} ${latest.current.rowLabel(snapshot)}`;
    return queue
      .run(
        rowId,
        () => latest.current.getVersion(findRow(rowId) ?? snapshot),
        (version) => latest.current.save(findRow(rowId) ?? snapshot, col.id, value, version),
        after,
      )
      .then(
        (result) => {
          if (result.ok) {
            dispatch({ type: 'saved', rowId, columnId: col.id });
            setAnnounce(`Đã lưu ${label}`);
            expireLater(rowId, col.id);
          } else {
            dispatch({ type: 'error', rowId, columnId: col.id, message: result.error, draft, conflict: result.conflict });
          }
          return result.ok;
        },
        (e: unknown) => {
          dispatch({ type: 'error', rowId, columnId: col.id, message: getErrorMessage(e), draft });
          return false;
        },
      );
  };

  /** Lưu chữ `raw` vào ô; chữ sai thì báo lỗi ở ô, không gửi. Trả false khi chữ sai */
  const submitRaw = (rowId: string, col: GridColumn<T>, raw: string): boolean | string => {
    const row = findRow(rowId);
    if (!row || !col.edit) return true;
    const parsed = col.edit.parse(raw);
    if (!parsed.ok) return parsed.error;
    const before = storedText(col, row);
    if (holds(col, row, parsed.value)) dispatch({ type: 'clear', rowId, columnId: col.id });
    else pushUndo(runSave(rowId, col, parsed.value, raw).then((ok) => (ok ? [{ rowId, columnId: col.id, before, after: parsed.value }] : [])));
    return true;
  };

  const pushUndo = (batch: Promise<UndoCell[]>) => {
    undoStack.current = [...undoStack.current.slice(1 - UNDO_MAX), batch];
  };

  /**
   * Gửi nhiều ô. Có `saveRows` thì gom thành một lần gọi API; không thì gửi lần lượt, vì trang ghi cả sản phẩm vào cache
   * sau mỗi lượt, gửi song song mà câu trả lời về lệch thứ tự thì số cũ hiện lại. Trả các ô lưu được
   */
  const sendCells = async (cells: CellSave[]): Promise<CellSave[]> => {
    const colOf = (c: CellSave) => columns[colIndex(c.columnId)]!;
    if (form || !latest.current.saveRows) {
      let previous: Promise<unknown> = Promise.resolve();
      const jobs = cells.map((c) => {
        const job = runSave(c.rowId, colOf(c), c.value, c.draft, previous);
        previous = job;
        return job;
      });
      const ok = await Promise.all(jobs);
      return cells.filter((_, i) => ok[i]);
    }
    const byRow = new Map<string, CellSave[]>();
    for (const c of cells) byRow.set(c.rowId, [...(byRow.get(c.rowId) ?? []), c]);
    const batch = new RowBatch<RowChange<T, V>, RowSaveResult<V>>(byRow.size, (changes) => latest.current.saveRows!(changes));
    const saved = await Promise.all(
      [...byRow].map(async ([rowId, own]) => {
        const snapshot = findRow(rowId)!;
        for (const c of own) dispatch({ type: 'saving', rowId, columnId: c.columnId, draft: c.draft });
        const values = Object.fromEntries(own.map((c) => [c.columnId, c.value]));
        const fail = (message: (c: CellSave) => string, conflict?: boolean) =>
          own.forEach((c) => dispatch({ type: 'error', rowId, columnId: c.columnId, message: message(c), draft: c.draft, conflict }));
        try {
          const result: RowSaveResult<V> = await queue.run(
            rowId,
            () => latest.current.getVersion(findRow(rowId) ?? snapshot),
            (version) => batch.add({ row: findRow(rowId) ?? snapshot, values, version }),
          );
          if (!result.ok) {
            // Cả dòng không lưu: ô không có lỗi riêng vẫn phải báo là chưa lưu
            fail((c) => result.errors?.[c.columnId] ?? result.error, result.conflict);
            return [];
          }
          for (const c of own) {
            dispatch({ type: 'saved', rowId, columnId: c.columnId });
            expireLater(rowId, c.columnId);
          }
          return own;
        } catch (e) {
          fail(() => getErrorMessage(e));
          return [];
        }
      }),
    );
    return saved.flat();
  };

  /** Ghi nhiều ô một lần (kéo chép, dán). Ô không sửa được thì bỏ qua */
  const writeCells = (writes: CellWrite[], verb: string) => {
    const cells: CellSave[] = [];
    let skipped = 0;
    let invalidCount = 0;
    for (const w of writes) {
      const row = rows[w.row];
      const col = columns[w.col];
      if (!row || !col?.edit || !isEditable(row, col)) {
        skipped++;
        continue;
      }
      const rowId = getRowId(row);
      const parsed = col.edit.parse(w.raw);
      if (!parsed.ok) {
        invalidCount++;
        dispatch({ type: 'error', rowId, columnId: col.id, message: parsed.error, draft: w.raw });
        continue;
      }
      const before = storedText(col, row);
      // Ô đang có lượt chờ thì số trong bảng chưa phải số cuối, vẫn gửi
      if (!queue.pending(rowId) && holds(col, row, parsed.value)) {
        dispatch({ type: 'clear', rowId, columnId: col.id });
        continue;
      }
      cells.push({ rowId, columnId: col.id, value: parsed.value, draft: w.raw, before });
    }
    const skippedText = skipped ? ` Bỏ qua ${skipped} ô không sửa được.` : '';
    if (!cells.length) {
      if (invalidCount) toast.error(`${invalidCount} ô có giá trị chưa hợp lệ, xem các ô báo đỏ.${skippedText}`);
      else if (skipped) toast.warning(`Không có ô nào sửa được để ${verb.replace(/^Đã /, '')}.`);
      return;
    }
    const batch = sendCells(cells).then((done) => done.map((c) => ({ rowId: c.rowId, columnId: c.columnId, before: c.before, after: c.value })));
    pushUndo(batch);
    void batch.then((done) => {
      const failed = cells.length - done.length + invalidCount;
      const action = done.length ? { label: 'Hoàn tác', onClick: () => void undo(batch) } : undefined;
      if (failed) toast.error(`${verb} ${done.length} ô, ${failed} ô chưa lưu được, xem các ô báo đỏ.${skippedText}`, { action });
      else toast.success(`${verb} ${done.length} ô.${skippedText}`, { action });
    });
  };

  /** Trả các ô của một lần ghi về chữ cũ. Ô đã sửa tiếp sau đó, hay dòng không còn trên trang, thì giữ nguyên */
  const undo = async (batch: Promise<UndoCell[]>) => {
    undoStack.current = undoStack.current.filter((b) => b !== batch);
    const cells = await batch;
    // Để bảng vẽ xong số vừa lưu rồi mới so
    await new Promise((resolve) => window.setTimeout(resolve));
    const back: CellSave[] = [];
    for (const cell of cells) {
      const row = findRow(cell.rowId);
      const col = latest.current.columns.find((c) => c.id === cell.columnId);
      const old = col?.edit?.parse(cell.before);
      if (!row || !col?.edit || readOnlyReason(row, col) || !holds(col, row, cell.after)) continue;
      if (!old?.ok && cell.before.trim()) continue;
      back.push({ rowId: cell.rowId, columnId: cell.columnId, value: old?.ok ? old.value : null, draft: cell.before, before: '' });
    }
    const done = (await sendCells(back)).length;
    const failed = back.length - done;
    const kept = cells.length - back.length;
    const keptText = kept ? ` Giữ nguyên ${kept} ô đã sửa tiếp hoặc không còn trên trang.` : '';
    if (failed) toast.error(`Đã hoàn tác ${done} ô, ${failed} ô chưa lưu được, xem các ô báo đỏ.${keptText}`);
    else toast.success(`Đã hoàn tác ${done} ô.${keptText}`);
  };
  /** Ctrl+Z: lần ghi gần nhất có ô lưu được */
  const undoLast = async () => {
    for (let batch = undoStack.current.at(-1); batch; batch = undoStack.current.at(-1)) {
      if ((await batch).length) return undo(batch);
      undoStack.current = undoStack.current.filter((b) => b !== batch);
    }
  };

  /** Chữ đang hiện ở ô: chữ vừa gõ nếu chưa lưu xong, không thì số đã lưu */
  const cellText = (p: CellPos) => {
    const row = rows[p.row];
    const col = columns[p.col];
    if (!row || !col?.edit) return null;
    const st = statusOf(getRowId(row), col.id);
    return st && st.kind !== 'saved' ? st.draft : editText(col, row);
  };

  /** Chép nguyên giá trị ô `from` sang các dòng tới `to`, không tự tăng số */
  const fillFrom = (col: number, from: number, to: number) => {
    const source = rows[from];
    const raw = (source && columns[col]?.edit?.copy?.(source)) ?? cellText({ row: from, col });
    const parsed = raw === null ? undefined : columns[col]?.edit?.parse(raw);
    if (raw === null || !parsed) return;
    if (!parsed.ok) {
      toast.error(`Chưa chép được: ${parsed.error}`);
      return;
    }
    writeCells(
      fillRange(from, to).map((row) => ({ row, col, raw })),
      'Đã chép',
    );
  };
  const fill = useFillDrag({
    scrollRef,
    getRows: () => Array.from(tableRef.current?.querySelectorAll<HTMLElement>('tbody tr[data-row-id]') ?? []),
    onFill: ({ key, from, to }) => fillFrom(colIndex(key), from, to),
  });

  /**
   * Nghe ở document: khi không bôi đen chữ, trình duyệt gửi copy, paste tới chỗ con trỏ chữ nằm lần cuối chứ không tới ô
   * đang focus. Chỉ nhận khi đang chọn ô; đang gõ trong ô nhập thì để trình duyệt lo
   */
  const clipboard = useRef<(e: globalThis.ClipboardEvent) => void>(() => undefined);
  clipboard.current = (e) => {
    const focused = document.activeElement;
    if (!e.clipboardData || editingRef.current || focused?.getAttribute('role') !== 'gridcell' || !tableRef.current?.contains(focused)) return;
    if (e.type === 'copy') {
      const text = window.getSelection()?.toString() ? null : cellText(pos);
      if (text === null) return;
      e.preventDefault();
      e.clipboardData.setData('text/plain', text);
      return;
    }
    const text = locked ? '' : e.clipboardData.getData('text/plain');
    if (!text) return;
    e.preventDefault();
    // Bảng trong form: dán nhiều cột thì đi qua các cột sửa được, bỏ cột tự tính nằm giữa
    const targets = form ? [pos.col, ...columns.flatMap((c, i) => (i > pos.col && c.edit ? [i] : []))] : columns.map((_, i) => pos.col + i);
    const writes = parseClipboard(text).flatMap((line, r) => line.map((raw, c) => ({ row: pos.row + r, col: targets[c] ?? colCount, raw })));
    writeCells(writes, 'Đã dán');
  };
  useEffect(() => {
    const on = (e: globalThis.ClipboardEvent) => clipboard.current(e);
    document.addEventListener('copy', on);
    document.addEventListener('paste', on);
    return () => {
      document.removeEventListener('copy', on);
      document.removeEventListener('paste', on);
    };
  }, []);

  /** Ô sửa được kế tiếp theo Tab, hết dòng thì sang dòng sau */
  const nextEditable = (from: CellPos, step: 1 | -1): CellPos | null => {
    for (let k = from.row * colCount + from.col + step; k >= 0 && k < rowCount * colCount; k += step) {
      const p = { row: Math.floor(k / colCount), col: k % colCount };
      if (isEditable(rows[p.row], columns[p.col])) return p;
    }
    return null;
  };

  const openEditor = (p: CellPos, initial: string | null) => {
    const row = rows[p.row];
    const col = columns[p.col];
    if (!row || !col?.edit || !isEditable(row, col)) return;
    const rowId = getRowId(row);
    const st = statusOf(rowId, col.id);
    const current = st && st.kind !== 'saved' ? st.draft : editText(col, row);
    setActive(p);
    setEditing({ rowId, columnId: col.id, value: initial ?? current, typed: initial !== null });
  };

  const commit = (then: 'down' | 'right' | 'left' | 'stay' | 'blur') => {
    const ed = editingRef.current;
    if (!ed) return;
    const c = colIndex(ed.columnId);
    const col = columns[c];
    const result = submitRaw(ed.rowId, col, ed.value);
    if (result !== true) {
      if (then === 'blur') {
        // Rời ô với chữ sai: không gửi, giữ chữ và câu lỗi trên ô để sửa tiếp
        setEditing(null);
        dispatch({ type: 'error', rowId: ed.rowId, columnId: ed.columnId, message: String(result), draft: ed.value });
      } else {
        setEditing({ ...ed, error: String(result) });
      }
      return;
    }
    setEditing(null);
    if (then === 'blur') return;
    const i = indexOfRow(ed.rowId);
    const at = { row: i < 0 ? pos.row : i, col: c };
    const tab = form && (then === 'right' || then === 'left') ? nextEditable(at, then === 'right' ? 1 : -1) : null;
    moveTo(tab ?? afterCommit(at, then, rowCount, colCount));
  };

  const cancel = () => {
    setEditing(null);
    moveTo(pos);
  };

  const onEditorKey = (key: { key: string; shiftKey: boolean }) => {
    const action = editKeyAction(key);
    if (action.type === 'commit') commit(action.then);
    else if (action.type === 'cancel') cancel();
    return action.type !== 'none';
  };

  const activateInner = (p: CellPos) => {
    const cell = cellEl(p);
    if (!cell) return;
    const el =
      cell.querySelector<HTMLElement>('[data-grid-reload]') ??
      Array.from(cell.querySelectorAll<HTMLElement>(INNER_FOCUSABLE)).find(
        (x) => !(x as HTMLButtonElement).disabled && x.getAttribute('aria-disabled') !== 'true',
      );
    if (!el) return;
    if (el.matches('input, textarea, select')) {
      el.focus();
    } else if (el.getAttribute('aria-haspopup')) {
      // Menu của Radix mở bằng phím trên nút: chuyển focus vào nút rồi gửi Enter
      el.focus();
      el.dispatchEvent(new globalThis.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    } else {
      el.click();
    }
  };

  const onWrapperKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!isToggleLock(e)) return;
    e.preventDefault();
    if (editingRef.current) {
      // Như rời ô: chữ đúng thì lưu, chữ sai thì đóng ô sửa, giữ chữ và câu lỗi trên ô, không gửi. Không để ô sửa mở khi bảng khoá
      commit('blur');
      moveTo(pos);
    }
    toggleLock();
  };

  const onGridKeyDown = (e: KeyboardEvent<HTMLTableElement>) => {
    if (editingRef.current || isToggleLock(e)) return;
    const target = e.target as HTMLElement;
    if (target.getAttribute('role') !== 'gridcell') {
      // Đang ở nút trong ô: Esc quay về ô
      if (e.key === 'Escape') {
        const cell = target.closest<HTMLElement>('[role="gridcell"]');
        if (cell) {
          e.preventDefault();
          cell.focus();
        }
      }
      return;
    }
    const ctrl = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey;
    const key = e.key.toLowerCase();
    if (ctrl && key === 'd' && !locked) {
      // Ctrl+D chép ô trên xuống; chặn cả khi ô không sửa được để trình duyệt không mở hộp đánh dấu trang
      e.preventDefault();
      if (pos.row > 0 && isEditable(rows[pos.row], columns[pos.col])) fillFrom(pos.col, pos.row - 1, pos.row);
      return;
    }
    if (ctrl && key === 'z' && !locked && undoStack.current.length) {
      e.preventDefault();
      void undoLast();
      return;
    }
    if (form && e.key === 'Tab') {
      const next = nextEditable(pos, e.shiftKey ? -1 : 1);
      if (!next) return;
      e.preventDefault();
      moveTo(next);
      return;
    }
    if (form && (e.key === 'Delete' || e.key === 'Backspace') && isEditable(rows[pos.row], columns[pos.col])) {
      e.preventDefault();
      const result = submitRaw(getRowId(rows[pos.row]!), columns[pos.col]!, '');
      if (result !== true) dispatch({ type: 'error', rowId: getRowId(rows[pos.row]!), columnId: columns[pos.col]!.id, message: String(result), draft: '' });
      return;
    }
    const action = idleKeyAction(e, { pos, rows: rowCount, cols: colCount, editable: isEditable(rows[pos.row], columns[pos.col]) });
    if (action.type === 'none') return;
    e.preventDefault();
    if (action.type === 'move') moveTo(action.to);
    else if (action.type === 'edit') openEditor(pos, action.initial);
    else if (action.type === 'activate') activateInner(pos);
  };

  const reload = async (rowId: string, columnId: string) => {
    const row = findRow(rowId);
    const reloadRow = latest.current.reloadRow;
    const st = statusOf(rowId, columnId);
    if (!row || !reloadRow) return;
    try {
      await reloadRow(row);
    } catch (e) {
      dispatch({ type: 'error', rowId, columnId, message: getErrorMessage(e), draft: st && st.kind !== 'saved' ? st.draft : '', conflict: true });
      return;
    }
    dispatch({ type: 'clearRow', rowId });
    // Mở lại ô với số đã gõ để lưu lại bằng version mới; tải lại có thể làm dòng đổi chỗ nên tìm lại theo id
    const draft = st && st.kind !== 'saved' ? st.draft : null;
    const r = indexOfRow(rowId);
    const c = colIndex(columnId);
    if (r < 0 || c < 0) return;
    const col = columns[c];
    setActive({ row: r, col: c });
    if (col.edit && draft !== null && !locked) setEditing({ rowId, columnId, value: draft, typed: true });
    else moveTo({ row: r, col: c });
  };

  /** Ô còn chữ chưa lưu được; ô sửa đang mở có lỗi tính trước. Đọc ref nên đúng cả ngay sau khi ô sửa vừa rời */
  const firstInvalid = () => {
    const ed = editingRef.current;
    if (ed?.error) return { rowId: ed.rowId, columnId: ed.columnId, message: ed.error };
    for (const row of rowsRef.current) {
      const rowId = latest.current.getRowId(row);
      for (const col of columns) {
        const st = statusesRef.current[cellKey(rowId, col.id)];
        if (st?.kind === 'error') return { rowId, columnId: col.id, message: st.message };
      }
    }
    return null;
  };
  // Chỉ tính dòng còn trên bảng: dòng bị bỏ (vd Bỏ dòng ở đề nghị) mang theo ô lỗi thì không còn gì để sửa
  const invalid =
    Boolean(editing?.error) ||
    rows.some((row) => {
      const rowId = getRowId(row);
      return columns.some((col) => statuses[cellKey(rowId, col.id)]?.kind === 'error');
    });
  useEffect(() => {
    latest.current.onInvalidChange?.(invalid);
  }, [invalid]);

  useImperativeHandle(apiRef, () => ({
    focusCell: (rowId, columnId, options) => {
      const r = indexOfRow(rowId);
      const c = colIndex(columnId);
      if (r < 0 || c < 0) return;
      const row = rowsRef.current[r];
      const col = columns[c];
      const canOpen = options?.edit && latest.current.canEdit && col.edit && !readOnlyReason(row, col);
      if (canOpen) {
        // Chỉ mở khoá trong phiên này; lần sau vào trang vẫn theo lựa chọn đã nhớ (mặc định khoá)
        setLockedPref(false);
        setActive({ row: r, col: c });
        // Ô đang báo lỗi: mở lại với chữ đã gõ và câu lỗi, không lấy số cũ đè lên
        const st = statusOf(rowId, columnId);
        const draft = st && st.kind !== 'saved' ? st.draft : null;
        setEditing({
          rowId,
          columnId,
          value: draft ?? editText(col, row),
          typed: draft !== null,
          error: st?.kind === 'error' ? st.message : undefined,
        });
        window.requestAnimationFrame(() => cellEl({ row: r, col: c })?.scrollIntoView?.({ block: 'center', inline: 'nearest' }));
      } else {
        moveTo({ row: r, col: c });
      }
    },
    saveCell: (rowId, columnId, raw) => {
      const col = columns[colIndex(columnId)];
      if (!col) return;
      const result = submitRaw(rowId, col, raw);
      if (result !== true) dispatch({ type: 'error', rowId, columnId, message: String(result), draft: raw });
    },
    saveCells: (cells, verb) =>
      writeCells(
        cells.map((c) => ({ row: indexOfRow(c.rowId), col: colIndex(c.columnId), raw: c.raw })),
        verb,
      ),
    setCellError: (rowId, columnId, message, draft, conflict) =>
      dispatch({ type: 'error', rowId, columnId, message, draft, conflict }),
    markSaved: (rowId, columnId) => {
      dispatch({ type: 'saved', rowId, columnId });
      expireLater(rowId, columnId);
    },
    firstInvalid,
  }));

  // TanStack lo mô hình dòng và tiêu đề; ô tự vẽ để điều khiển focus, chế độ sửa
  const tableColumns = useMemo<ColumnDef<T>[]>(() => columns.map((c) => ({ id: c.id, header: c.header })), [columns]);
  const table = useReactTable({ data: rows, columns: tableColumns, getRowId: (r) => getRowId(r), getCoreRowModel: getCoreRowModel(), manualPagination: true });

  /**
   * `mode="form"`: hộp nhỏ cạnh ô đang rê chuột hoặc đang chọn: câu lỗi kèm nút sửa, chữ ghi chú bị cắt; màn cảm ứng thêm
   * nút Sửa và Chép xuống
   */
  const renderTip = () => {
    const errorAt = (p: CellPos) => {
      const row = rows[p.row];
      const col = columns[p.col];
      if (!row || !col) return undefined;
      const rowId = getRowId(row);
      if (editing && editing.rowId === rowId && editing.columnId === col.id && editing.error) return editing.error;
      const st = statusOf(rowId, col.id);
      return st?.kind === 'error' ? st.message : props.cellError?.(row, col.id);
    };
    const clipped = (p: CellPos) => {
      const el = cellEl(p)?.querySelector('[data-cell-text]');
      return el && el.scrollWidth > el.clientWidth ? el.textContent : null;
    };
    // Hộp vẽ trên mọi lớp: hộp thoại khác đang mở đè lên bảng thì không hiện
    if (document.querySelector('[role="alertdialog"][data-state="open"]')) return null;
    const p = hover && (errorAt(hover) || clipped(hover)) ? hover : focused || editing ? pos : null;
    const row = p && rows[p.row];
    const col = p && columns[p.col];
    if (!p || !row || !col) return null;
    // Hộp sửa nhiều dòng đã đè lên chỗ này
    if (editing && col.edit?.multiline && p === pos) return null;
    const error = errorAt(p);
    const full = error || editing ? null : clipped(p);
    const touch = !editing && p === pos && isEditable(row, col) && window.matchMedia?.('(pointer: coarse)').matches;
    if (!error && !full && !touch) return null;
    return (
      <CellPopover
        anchor={() => cellEl(p)}
        className={cn('grid w-max max-w-72 gap-2 rounded-md border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-md', error && 'border-destructive')}
      >
        {/* Ô đã nối câu lỗi qua aria-describedby */}
        {error && (
          <span aria-hidden className="text-destructive-text">
            {error}
          </span>
        )}
        {error && col.edit?.errorAction?.(row)}
        {full && <span aria-hidden>{full}</span>}
        {touch && (
          <span className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => openEditor(p, null)}>
              Sửa
            </Button>
            {p.row < rowCount - 1 && (
              <Button type="button" variant="outline" size="sm" onClick={() => fillFrom(p.col, p.row, rowCount - 1)}>
                Chép xuống các dòng dưới
              </Button>
            )}
          </span>
        )}
      </CellPopover>
    );
  };

  const lockId = `${gridId}-lock-state`;

  return (
    <div onKeyDown={onWrapperKeyDown}>
      <div className={cn('flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-2', form && !canEdit && !actions && 'hidden')} data-testid="grid-toolbar">
        {canEdit && form && rowCount > 0 && (
          <span className="text-xs text-muted-foreground">
            <span className="pointer-coarse:hidden">Kéo ô vuông ở góc ô để chép xuống các dòng dưới. Gõ để thay, bấm đúp hoặc F2 để sửa.</span>
            <span className="hidden pointer-coarse:inline">Chạm ô để chọn, chạm lần nữa để sửa. Kéo ô vuông ở góc ô để chép xuống các dòng dưới.</span>
          </span>
        )}
        {canEdit && !form && (
          <>
            <Button
              type="button"
              variant={locked ? 'outline' : 'secondary'}
              size="sm"
              aria-pressed={locked}
              aria-keyshortcuts="Control+E"
              aria-describedby={lockId}
              onClick={() => toggleLock()}
            >
              {locked ? <Lock /> : <LockOpen />}
              Khoá sửa
            </Button>
            <span id={lockId} className="text-xs text-muted-foreground" data-testid="grid-lock-state">
              {locked ? 'Đang khoá. Bấm nút hoặc Ctrl+E để sửa.' : 'Đang cho sửa: bấm đúp, Enter hoặc gõ vào ô; Enter lưu, Esc huỷ. Kéo góc ô để chép.'}
            </span>
          </>
        )}
        {selectedCount ? <span className="text-sm text-muted-foreground">Đã chọn {selectedCount} dòng</span> : null}
        {actions && <div className="flex flex-wrap items-center gap-2 md:ml-auto">{actions}</div>}
      </div>
      <div ref={scrollRef} className={cn('overflow-auto transition-opacity', maxHeightClass, fetching && !loading && 'opacity-60')}>
        <table
          ref={tableRef}
          role="grid"
          aria-label={props['aria-label']}
          aria-rowcount={pagination ? pagination.total + 1 : rowCount + 1}
          className="w-full caption-bottom border-separate border-spacing-0 text-sm"
          onKeyDown={onGridKeyDown}
          onFocus={form ? () => setFocused(true) : undefined}
          onBlur={form ? (e) => setFocused(e.currentTarget.contains(e.relatedTarget)) : undefined}
          onPointerLeave={form ? () => setHover(null) : undefined}
        >
          <thead>
            {table.getHeaderGroups().map((group) => (
              <tr key={group.id}>
                {group.headers.map((header, c) => {
                  const col = columns[c];
                  return (
                    <th
                      key={header.id}
                      scope="col"
                      className={cn(
                        'sticky top-0 z-20 h-9 border-b bg-table-head px-2 text-start align-middle text-xs font-medium whitespace-nowrap text-muted-foreground',
                        col.numeric && 'text-end',
                        form && 'border-e whitespace-normal last:border-e-0',
                        col.sticky && 'left-0 z-30',
                        col.className,
                      )}
                    >
                      {col.headerContent ?? (
                        <HeaderLabel help={col.help} topic={col.header}>
                          {col.header}
                        </HeaderLabel>
                      )}
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody>
            {loading && rowCount === 0 ? (
              Array.from({ length: 5 }, (_, i) => (
                <tr key={i}>
                  <td colSpan={colCount} className="border-b px-2 py-1.5">
                    <Skeleton className="h-6 w-full" />
                  </td>
                </tr>
              ))
            ) : rowCount === 0 ? (
              <tr>
                <td colSpan={colCount} className="border-b px-2 py-2 text-center">
                  {typeof empty === 'string' ? <EmptyState title={empty} compact /> : empty}
                </td>
              </tr>
            ) : (
              table.getRowModel().rows.map((tableRow, r) => {
                const row = tableRow.original;
                const rowId = tableRow.id;
                const selected = isRowSelected?.(row);
                const group = props.rowGroup?.(row);
                const startsGroup = group && (r === 0 || props.rowGroup!(rows[r - 1]!).key !== group.key);
                return (
                  <Fragment key={rowId}>
                  {startsGroup && (
                    <tr>
                      <td colSpan={colCount} className="border-b bg-muted/50 px-2 py-1.5 text-xs font-medium">
                        {group.label}
                      </td>
                    </tr>
                  )}
                  <tr
                    data-row-id={rowId}
                    data-state={selected ? 'selected' : undefined}
                    className={cn('group/row', rowClassName?.(row))}
                  >
                    {columns.map((col, c) => {
                      const isActive = pos.row === r && pos.col === c;
                      const ed = editing && editing.rowId === rowId && editing.columnId === col.id ? editing : null;
                      const st = statusOf(rowId, col.id);
                      const ro = readOnlyReason(row, col);
                      const editable = isEditable(row, col);
                      const filling = editable && fill.inRange(col.id, r);
                      const errId = `${gridId}-err-${rowId}-${col.id}`;
                      const errorText = ed?.error ?? (st ? (st.kind === 'error' ? st.message : undefined) : props.cellError?.(row, col.id));
                      const name = col.edit ? `${col.label ?? col.header} ${rowLabel(row)}` : undefined;
                      return (
                        <td
                          key={col.id}
                          role="gridcell"
                          data-cell={`${r}:${c}`}
                          data-col-id={col.id}
                          data-testid={col.testId}
                          data-status={st?.kind}
                          data-filling={filling ? '' : undefined}
                          data-interactive={col.interactive ? '' : undefined}
                          tabIndex={ed ? -1 : isActive ? 0 : -1}
                          aria-label={col.edit && !ed ? `${name}: ${displayText(st, editText(col, row))}` : undefined}
                          aria-readonly={col.edit ? !editable : undefined}
                          aria-invalid={errorText ? true : undefined}
                          aria-describedby={errorText ? errId : undefined}
                          aria-selected={selected ? true : undefined}
                          title={typeof ro === 'string' ? ro : undefined}
                          onFocus={() => {
                            if (!isActive || !active) setActive({ row: r, col: c });
                          }}
                          onPointerEnter={form ? () => setHover({ row: r, col: c }) : undefined}
                          onPointerUp={(e) => {
                            // Chạm lần đầu chọn ô, chạm lần nữa để sửa
                            if (form && e.pointerType === 'touch' && isActive && focused && editable && !ed) openEditor({ row: r, col: c }, null);
                          }}
                          onDoubleClick={() => {
                            if (editable) openEditor({ row: r, col: c }, null);
                          }}
                          className={cn(
                            'h-8 border-b px-2 py-1 align-middle outline-none',
                            'focus:relative focus:z-[1] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
                            col.numeric && 'text-end tabular-nums whitespace-nowrap',
                            col.sticky && 'sticky left-0 z-10 bg-card group-data-[state=selected]/row:bg-accent',
                            editable && 'cursor-text hover:bg-accent/60 focus:bg-accent/60',
                            editable && isActive && !ed && 'ring-1 ring-primary ring-inset',
                            editable && isActive && !col.sticky && 'relative',
                            form && 'border-e last:border-e-0',
                            form && canEdit && !editable && !col.sticky && 'bg-muted/50',
                            filling && 'bg-primary/10 hover:bg-primary/10 focus:bg-primary/10',
                            errorText && 'ring-1 ring-destructive ring-inset',
                            col.className,
                          )}
                        >
                          {ed && col.edit?.multiline ? (
                            <NoteEditor
                              anchor={() => cellEl({ row: r, col: c })}
                              label={name ?? col.header}
                              value={ed.value}
                              typed={ed.typed}
                              maxLength={col.edit.multiline.maxLength}
                              onChange={(value) => setEditing({ ...ed, value, error: undefined })}
                              onKey={onEditorKey}
                              onBlur={() => commit('blur')}
                            />
                          ) : ed && col.edit ? (
                            <CellEditor
                              label={name ?? col.header}
                              value={ed.value}
                              typed={ed.typed}
                              numeric={col.numeric}
                              money={col.edit.money}
                              compact={form}
                              error={ed.error}
                              errId={errId}
                              onChange={(value) => setEditing({ ...ed, value, error: undefined })}
                              onKey={onEditorKey}
                              onBlur={() => commit('blur')}
                            />
                          ) : (
                            <>
                              <div className={cn('flex items-center gap-1', col.numeric && 'justify-end')}>
                                {st?.kind === 'saving' && <Loader2 aria-hidden className="size-3 shrink-0 animate-spin text-muted-foreground" />}
                                {st?.kind === 'saved' && <Check aria-hidden className="size-3 shrink-0 text-success-text" data-testid="cell-saved" />}
                                {st && st.kind !== 'saved' ? (
                                  <span className={cn(st.kind === 'error' && 'text-destructive-text')}>{st.draft.trim() || 'Trống'}</span>
                                ) : col.edit?.multiline ? (
                                  <span className="min-w-0 flex-1 truncate" data-cell-text="">
                                    {col.render(row)}
                                  </span>
                                ) : (
                                  col.render(row)
                                )}
                              </div>
                              {col.edit?.extra?.(row, {
                                locked: !editable,
                                save: (raw) => {
                                  const result = submitRaw(rowId, col, raw);
                                  if (result !== true) dispatch({ type: 'error', rowId, columnId: col.id, message: String(result), draft: raw });
                                },
                              })}
                            </>
                          )}
                          {editable && isActive && !ed && rowCount > 1 && (
                            <FillHandle
                              onStart={(e) => {
                                cellEl({ row: r, col: c })?.focus();
                                fill.start(e, col.id, r);
                              }}
                              onFillToEnd={() => fillFrom(c, r, rowCount - 1)}
                            />
                          )}
                          {errorText && form && (
                            <span id={errId} className="sr-only" data-testid="cell-error">
                              {errorText}
                            </span>
                          )}
                          {errorText && !ed && !form && (
                            <div className="mt-0.5 grid justify-items-end gap-0.5 text-start whitespace-normal">
                              <span id={errId} className="text-xs text-destructive-text" data-testid="cell-error">
                                {errorText}
                              </span>
                              {st?.kind === 'error' && st.conflict && props.reloadRow && (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  className="h-6 px-2 text-xs"
                                  data-grid-reload=""
                                  onClick={() => void reload(rowId, col.id)}
                                >
                                  <RotateCcw className="size-3" />
                                  Tải lại dòng
                                </Button>
                              )}
                            </div>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                  </Fragment>
                );
              })
            )}
          </tbody>
          {props.footer && rowCount > 0 && <tfoot>{props.footer}</tfoot>}
        </table>
      </div>
      {form && !fill.drag && renderTip()}
      <span className="sr-only" aria-live="polite">
        {announce}
      </span>
      {pagination && <PaginationBar pageSizes={[25, 50, 100]} {...pagination} />}
    </div>
  );
}

const sameValue = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Chữ ô đang giữ: ô tự tính giữ '' (`edit.copy`), dù `raw` là số đang hiện */
const storedText = <T,>(col: GridColumn<T>, row: T) => col.edit?.copy?.(row) ?? col.edit?.raw(row) ?? '';

/** Ô đang giữ hoặc đang hiện đúng giá trị này. So cả hai vì gõ đúng số tự tính thì ô trở về tự tính */
const holds = <T,>(col: GridColumn<T>, row: T, value: unknown) =>
  [storedText(col, row), col.edit?.raw(row) ?? ''].some((text) => {
    const parsed = col.edit?.parse(text);
    return parsed?.ok === true && sameValue(parsed.value, value);
  });

/** Chữ đặt sẵn trong ô sửa: ô tiền thì có ngăn nghìn */
const editText = <T,>(col: GridColumn<T>, row: T) => {
  const raw = col.edit?.raw(row) ?? '';
  return col.edit?.money ? formatMoneyText(raw) : raw;
};

const displayText = (st: CellStatus | undefined, raw: string) => {
  const text = st && st.kind !== 'saved' ? st.draft : raw;
  return text.trim() || 'trống';
};

function CellEditor({
  label,
  value,
  typed,
  numeric,
  money,
  compact,
  error,
  errId,
  onChange,
  onKey,
  onBlur,
}: {
  label: string;
  value: string;
  typed: boolean;
  numeric?: boolean;
  money?: boolean;
  /** Ô sửa vừa đúng cột, không đẩy cột rộng ra */
  compact?: boolean;
  error?: string;
  errId: string;
  onChange: (value: string) => void;
  /** Trả true khi phím đã được bảng xử lý */
  onKey: (e: { key: string; shiftKey: boolean }) => boolean;
  onBlur: () => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const pendingCaret = useRef<number | null>(null);
  // Ô tiền: đặt lại con trỏ sau khi React ghi chữ đã thêm dấu ngăn nghìn
  useLayoutEffect(() => {
    if (pendingCaret.current === null) return;
    ref.current?.setSelectionRange(pendingCaret.current, pendingCaret.current);
    pendingCaret.current = null;
  });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    if (typed) el.setSelectionRange(el.value.length, el.value.length);
    else el.select();
    // Chỉ khi mở ô
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="grid gap-0.5">
      <input
        ref={ref}
        data-grid-editor=""
        aria-label={label}
        aria-readonly={false}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errId : undefined}
        inputMode={numeric ? 'numeric' : undefined}
        autoComplete="off"
        className={cn(
          'h-7 w-full rounded-sm border border-primary bg-background text-sm outline-none',
          compact ? 'min-w-0 px-1' : 'min-w-20 px-1.5',
          numeric && 'text-end tabular-nums',
          error && 'border-destructive',
        )}
        value={value}
        onChange={(e) => {
          if (!money) return onChange(e.target.value);
          const el = e.target;
          const next = editMoneyInput(value, el.value, el.selectionStart ?? el.value.length, (e.nativeEvent as InputEvent).inputType);
          pendingCaret.current = next.caret;
          onChange(next.text);
        }}
        onKeyDown={(e) => {
          if (onKey(e)) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
        onBlur={onBlur}
      />
      {error && (
        <span id={errId} className="text-start text-xs whitespace-normal text-destructive-text" data-testid="cell-error">
          {error}
        </span>
      )}
    </div>
  );
}

/** Ô ghi chú dài: sửa trong hộp nhiều dòng đè lên ô, Enter lưu như ô thường */
function NoteEditor({
  anchor,
  label,
  value,
  typed,
  maxLength,
  onChange,
  onKey,
  onBlur,
}: {
  anchor: () => HTMLElement | null;
  label: string;
  value: string;
  typed: boolean;
  maxLength: number;
  onChange: (value: string) => void;
  onKey: (e: { key: string; shiftKey: boolean }) => boolean;
  onBlur: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    if (typed) el.setSelectionRange(el.value.length, el.value.length);
    else el.select();
    // Chỉ khi mở ô
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <CellPopover anchor={anchor} over>
      <textarea
        ref={ref}
        data-grid-editor=""
        aria-label={label}
        rows={3}
        maxLength={maxLength}
        className="w-72 max-w-[calc(100vw-1rem)] rounded-sm border border-primary bg-background px-2 py-1.5 text-sm shadow-md outline-none"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          // Đang gõ dấu tiếng Việt: Enter là chốt chữ của bộ gõ
          if (e.nativeEvent.isComposing) return;
          if (onKey(e)) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
        onBlur={onBlur}
      />
    </CellPopover>
  );
}
