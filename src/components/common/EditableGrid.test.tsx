// @vitest-environment jsdom
import { createRef, useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import { EditableGrid, type EditableGridApi, type GridColumn, type SaveResult } from './EditableGrid';
import { parseCell } from './editableGrid/cellParse';

interface Row {
  id: string;
  sku: string;
  price: number | null;
  weight: number | null;
  version: number;
}

const numberColumn = (id: 'price' | 'weight', header: string): GridColumn<Row> => ({
  id,
  header,
  numeric: true,
  testId: `col-${id}`,
  render: (r) => (r[id] === null ? '—' : String(r[id])),
  edit: {
    raw: (r) => (r[id] === null ? '' : String(r[id])),
    parse: (raw) => parseCell(raw, { max: 50000, tooBig: 'Quá lớn' }),
  },
});
const columns: GridColumn<Row>[] = [
  { id: 'sku', header: 'SKU', render: (r) => r.sku },
  numberColumn('price', 'Giá'),
  numberColumn('weight', 'Khối lượng'),
];
const A: Row = { id: 'a', sku: 'SKU-A', price: 100, weight: 200, version: 1 };
const B: Row = { id: 'b', sku: 'SKU-B', price: 300, weight: null, version: 7 };

type SaveFn = (row: Row, columnId: string, value: unknown, version: number) => Promise<SaveResult<number>>;

const setup = (opts: { rows?: Row[]; save?: SaveFn; reloadRow?: (row: Row) => Promise<void>; unlocked?: boolean } = {}) => {
  if (opts.unlocked) window.localStorage.setItem('editable-grid:test-grid:unlocked', '1');
  const save = vi.fn<SaveFn>(opts.save ?? (async (_r, _c, _v, version) => ({ ok: true, version: version + 1 })));
  const apiRef = createRef<EditableGridApi>();
  const props = (rows: Row[]) => (
    <EditableGrid
      gridId="test-grid"
      aria-label="Bảng thử"
      apiRef={apiRef}
      columns={columns}
      rows={rows}
      getRowId={(r) => r.id}
      rowLabel={(r) => r.sku}
      getVersion={(r) => r.version}
      save={save}
      reloadRow={opts.reloadRow}
      canEdit
    />
  );
  const utils = render(props(opts.rows ?? [A, B]));
  return { ...utils, save, apiRef, rerenderRows: (rows: Row[]) => utils.rerender(props(rows)) };
};

const cell = (rowId: string, colId: string) =>
  document.querySelector<HTMLElement>(`tr[data-row-id="${rowId}"] [data-col-id="${colId}"]`)!;
const editor = () => document.querySelector<HTMLInputElement>('[data-grid-editor]');
const lockButton = () => screen.getByRole('button', { name: 'Khoá sửa' });

beforeEach(() => window.localStorage.clear());
afterEach(cleanup);

describe('EditableGrid: khoá sửa', () => {
  it('mặc định khoá: bấm đúp hay gõ vào ô không mở ô sửa, không gửi', async () => {
    const user = userEvent.setup();
    const { save } = setup();
    expect(lockButton()).toHaveProperty('ariaPressed', 'true');
    expect(cell('a', 'price').getAttribute('aria-readonly')).toBe('true');
    await user.dblClick(cell('a', 'price'));
    expect(editor()).toBeNull();
    cell('a', 'price').focus();
    await user.keyboard('5');
    expect(editor()).toBeNull();
    expect(save).not.toHaveBeenCalled();
  });

  it('mở ô qua focusCell (lối ?spec=) chỉ mở khoá trong phiên, không ghi nhớ', () => {
    const { apiRef } = setup();
    act(() => apiRef.current!.focusCell('b', 'weight', { edit: true }));
    expect(editor()).not.toBeNull();
    expect(lockButton().getAttribute('aria-pressed')).toBe('false');
    expect(window.localStorage.getItem('editable-grid:test-grid:unlocked')).toBeNull();
  });

  it('Ctrl+E khi ô đang có chữ sai: đóng ô sửa, khoá bảng, không gửi, giữ chữ và lỗi trên ô', async () => {
    const user = userEvent.setup();
    const { save } = setup({ unlocked: true });
    await user.dblClick(cell('a', 'weight'));
    await user.clear(editor()!);
    await user.type(editor()!, 'abc');
    await user.keyboard('{Control>}e{/Control}');
    expect(editor()).toBeNull();
    expect(lockButton().getAttribute('aria-pressed')).toBe('true');
    expect(save).not.toHaveBeenCalled();
    expect(cell('a', 'weight').textContent).toContain('abc');
    expect(within(cell('a', 'weight')).getByTestId('cell-error').textContent).toBe('Nhập số lớn hơn 0');
  });
});

describe('EditableGrid: lưu từng ô', () => {
  it('Enter rồi blur ngay (cùng một lượt) chỉ gửi một lần', async () => {
    const user = userEvent.setup();
    const { save } = setup({ unlocked: true });
    await user.dblClick(cell('a', 'price'));
    await user.clear(editor()!);
    await user.type(editor()!, '150');
    const input = editor()!;
    act(() => {
      fireEvent.keyDown(input, { key: 'Enter' });
      fireEvent.blur(input);
    });
    await waitFor(() => expect(within(cell('a', 'price')).getByTestId('cell-saved')).toBeTruthy());
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(A, 'price', 150, 1);
  });

  it('rời ô với chữ sai: không gửi; lỗi nối qua aria-describedby, không role="alert"', async () => {
    const user = userEvent.setup();
    const { save } = setup({ unlocked: true });
    await user.dblClick(cell('a', 'weight'));
    await user.clear(editor()!);
    await user.type(editor()!, '60000');
    act(() => fireEvent.blur(editor()!));
    expect(editor()).toBeNull();
    expect(save).not.toHaveBeenCalled();
    const td = cell('a', 'weight');
    const error = within(td).getByTestId('cell-error');
    expect(error.textContent).toBe('Quá lớn');
    expect(td.getAttribute('aria-invalid')).toBe('true');
    expect(td.getAttribute('aria-describedby')).toBe(error.id);
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });

  it('dòng xê dịch giữa hai lượt cùng dòng: lượt sau vẫn gửi đúng SKU, version lượt trước trả về', async () => {
    const user = userEvent.setup();
    let release!: (r: SaveResult<number>) => void;
    const first = new Promise<SaveResult<number>>((resolve) => (release = resolve));
    const { save, rerenderRows } = setup({
      unlocked: true,
      save: async (_r, _c, _v, version) => (version === 1 ? first : { ok: true, version: version + 1 }),
    });
    await user.dblClick(cell('a', 'price'));
    await user.clear(editor()!);
    await user.type(editor()!, '150{Enter}');
    await user.dblClick(cell('a', 'weight'));
    await user.clear(editor()!);
    await user.type(editor()!, '250{Enter}');
    expect(save).toHaveBeenCalledTimes(1);

    // Đổi bộ lọc/trang: A sang dòng thứ hai, dòng đầu là SKU khác cùng version dễ trùng
    const C: Row = { id: 'c', sku: 'SKU-C', price: 1, weight: 1, version: 2 };
    rerenderRows([C, A]);
    await act(async () => release({ ok: true, version: 2 }));

    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    const [row, columnId, value, version] = save.mock.calls[1]!;
    expect(row.id).toBe('a');
    expect([columnId, value, version]).toEqual(['weight', 250, 2]);
  });

  it('dòng đã rời bảng khi tới lượt: vẫn gửi đúng SKU theo bản chụp lúc xếp lượt', async () => {
    const user = userEvent.setup();
    let release!: (r: SaveResult<number>) => void;
    const first = new Promise<SaveResult<number>>((resolve) => (release = resolve));
    const { save, rerenderRows } = setup({
      unlocked: true,
      save: async (_r, _c, _v, version) => (version === 1 ? first : { ok: true, version: version + 1 }),
    });
    await user.dblClick(cell('a', 'price'));
    await user.type(editor()!, '9{Enter}');
    await user.dblClick(cell('a', 'weight'));
    await user.type(editor()!, '9{Enter}');
    rerenderRows([B]);
    await act(async () => release({ ok: true, version: 2 }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(save.mock.calls[1]![0].id).toBe('a');
    expect(save.mock.calls[1]![3]).toBe(2);
  });
});

describe('EditableGrid: xung đột version', () => {
  const conflict: SaveResult<number> = { ok: false, conflict: true, error: 'Người khác vừa sửa SKU này' };

  it('nút Tải lại dòng: nạp lại dòng rồi mở lại ô với số đã gõ', async () => {
    const user = userEvent.setup();
    const reloadRow = vi.fn(async () => {});
    setup({ unlocked: true, save: async () => conflict, reloadRow });
    await user.dblClick(cell('b', 'price'));
    await user.clear(editor()!);
    await user.type(editor()!, '310{Enter}');
    const reload = await within(cell('b', 'price')).findByRole('button', { name: 'Tải lại dòng' });
    // Ô xung đột không mở sửa được tới khi tải lại
    expect(cell('b', 'price').getAttribute('aria-readonly')).toBe('true');
    await user.click(reload);
    expect(reloadRow).toHaveBeenCalledWith(B);
    await waitFor(() => expect(editor()?.value).toBe('310'));
  });

  it('Enter trên ô xung đột bấm Tải lại dòng, bỏ qua nút đang tắt trong ô', async () => {
    const user = userEvent.setup();
    const reloadRow = vi.fn(async () => {});
    const chip = vi.fn();
    const withChip: GridColumn<Row>[] = columns.map((c) =>
      c.id === 'price'
        ? {
            ...c,
            edit: {
              ...c.edit!,
              extra: (_row, { locked }) => (
                <button type="button" disabled={locked} onClick={chip}>
                  gợi ý
                </button>
              ),
            },
          }
        : c,
    );
    window.localStorage.setItem('editable-grid:test-grid:unlocked', '1');
    render(
      <EditableGrid
        gridId="test-grid"
        aria-label="Bảng thử"
        columns={withChip}
        rows={[A, B]}
        getRowId={(r) => r.id}
        rowLabel={(r) => r.sku}
        getVersion={(r) => r.version}
        save={async () => conflict}
        reloadRow={reloadRow}
        canEdit
      />,
    );
    await user.dblClick(cell('a', 'price'));
    await user.clear(editor()!);
    await user.type(editor()!, '120{Enter}');
    await within(cell('a', 'price')).findByRole('button', { name: 'Tải lại dòng' });
    cell('a', 'price').focus();
    await user.keyboard('{Enter}');
    expect(chip).not.toHaveBeenCalled();
    expect(reloadRow).toHaveBeenCalledWith(A);
  });
});

describe('EditableGrid: lỗi từ ngoài bảng, ô có ô nhập riêng (FE#476)', () => {
  const renderGrid = (opts: { error?: string; save?: SaveFn; onInvalidChange?: (v: boolean) => void } = {}) => {
    const apiRef = createRef<EditableGridApi>();
    window.localStorage.setItem('editable-grid:test-grid:unlocked', '1');
    const save = vi.fn<SaveFn>(opts.save ?? (async () => ({ ok: true, version: 0 })));
    const cols: GridColumn<Row>[] = [
      { id: 'sku', header: 'SKU', interactive: true, render: (r) => <input aria-label={`Tên ${r.sku}`} defaultValue={r.sku} /> },
      numberColumn('price', 'Giá'),
    ];
    render(
      <EditableGrid
        gridId="test-grid"
        aria-label="Bảng thử"
        columns={cols}
        rows={[A]}
        getRowId={(r) => r.id}
        rowLabel={(r) => r.sku}
        getVersion={() => 0}
        save={save}
        cellError={(_r, columnId) => (columnId === 'price' ? opts.error : undefined)}
        onInvalidChange={opts.onInvalidChange}
        apiRef={apiRef}
        canEdit
      />,
    );
    return { save, apiRef };
  };

  it('lỗi kiểm form hiện trên ô, nối qua aria-describedby, không role="alert"; lưu ô xong thì nhường trạng thái lưu', async () => {
    const user = userEvent.setup();
    const { save } = renderGrid({ error: 'Nhập giá nhập' });
    const c = cell('a', 'price');
    const id = c.getAttribute('aria-describedby');
    expect(id).toBeTruthy();
    expect(document.getElementById(id!)?.textContent).toBe('Nhập giá nhập');
    expect(c.getAttribute('aria-invalid')).toBe('true');
    expect(document.querySelector('[role="alert"]')).toBeNull();
    await user.dblClick(c);
    await user.clear(editor()!);
    await user.type(editor()!, '150{Enter}');
    await waitFor(() => expect(cell('a', 'price').getAttribute('data-status')).toBe('saved'));
    expect(save).toHaveBeenCalledWith(A, 'price', 150, 0);
    expect(cell('a', 'price').getAttribute('aria-describedby')).toBeNull();
  });

  it('ô interactive: ô nhập trong ô vẫn nhận Tab; Enter trên ô đưa focus vào ô nhập', async () => {
    const user = userEvent.setup();
    renderGrid();
    const input = screen.getByRole('textbox', { name: 'Tên SKU-A' });
    expect(input.tabIndex).toBe(0);
    cell('a', 'sku').focus();
    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(input);
    await user.keyboard('X');
    expect((input as HTMLInputElement).value).toBe('SKU-AX');
  });

  it('chữ sai chưa lưu: firstInvalid chỉ ô, onInvalidChange báo; focusCell mở lại với chữ đã gõ; sửa đúng thì hết', async () => {
    const user = userEvent.setup();
    const onInvalidChange = vi.fn();
    const { save, apiRef } = renderGrid({ onInvalidChange });
    expect(apiRef.current!.firstInvalid()).toBeNull();
    await user.dblClick(cell('a', 'price'));
    await user.clear(editor()!);
    await user.type(editor()!, 'abc');
    // Rời ô (vd bấm nút Lưu của trang): không gửi, ô giữ chữ và báo lỗi
    act(() => editor()!.blur());
    expect(editor()).toBeNull();
    expect(save).not.toHaveBeenCalled();
    expect(apiRef.current!.firstInvalid()).toMatchObject({ rowId: 'a', columnId: 'price' });
    expect(onInvalidChange).toHaveBeenLastCalledWith(true);
    act(() => apiRef.current!.focusCell('a', 'price', { edit: true }));
    expect(editor()!.value).toBe('abc');
    await user.clear(editor()!);
    await user.type(editor()!, '150{Enter}');
    await waitFor(() => expect(onInvalidChange).toHaveBeenLastCalledWith(false));
    expect(apiRef.current!.firstInvalid()).toBeNull();
    expect(save).toHaveBeenCalledWith(A, 'price', 150, 0);
  });
});

describe('EditableGrid: ô tiền', () => {
  it('gõ 12412 hiện 12.412 ngay trong ô, lưu đúng số', async () => {
    const save = vi.fn(async () => ({ ok: true as const, version: 2 }));
    const price = numberColumn('price', 'Giá');
    const user = userEvent.setup();
    render(
      <EditableGrid
        gridId="money"
        aria-label="Bảng tiền"
        columns={[{ id: 'sku', header: 'SKU', render: (r: Row) => r.sku }, { ...price, edit: { ...price.edit!, money: true } }]}
        rows={[{ id: 'a', sku: 'SKU-A', price: 1000, weight: null, version: 1 }]}
        getRowId={(r) => r.id}
        rowLabel={(r) => r.sku}
        getVersion={(r) => r.version}
        save={save}
        canEdit
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Khoá sửa' }));
    await user.dblClick(screen.getByTestId('col-price'));
    const input = screen.getByRole('textbox') as HTMLInputElement;
    expect(input.value).toBe('1.000');
    await user.clear(input);
    await user.type(input, '12412');
    expect(input.value).toBe('12.412');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.anything(), 'price', 12412, 1));
  });
});

describe('EditableGrid: kéo chép, dán như Excel', () => {
  const C: Row = { id: 'c', sku: 'SKU-C', price: null, weight: null, version: 3 };
  const rows = [A, B, C];
  /** jsdom không dựng hình: mỗi dòng cao 30, dòng đầu từ 0 */
  const layout = () =>
    document.querySelectorAll<HTMLElement>('tr[data-row-id]').forEach((tr, i) => {
      tr.getBoundingClientRect = () => ({ top: i * 30, bottom: (i + 1) * 30 }) as DOMRect;
    });
  const mockScrollBox = () => {
    const box = screen.getByRole('grid').parentElement!;
    box.getBoundingClientRect = () => ({ top: 0, bottom: 300 }) as DOMRect;
  };
  const handle = () => document.querySelector<HTMLElement>('[data-fill-handle]');
  // jsdom không có PointerEvent: dùng MouseEvent cùng tên để có `button`, `clientY`
  const pointer = (target: Element | Window, type: string, clientY: number) =>
    fireEvent(target, new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientY }));
  const drag = (toY: number) => {
    layout();
    mockScrollBox();
    pointer(handle()!, 'pointerdown', 29);
    pointer(window, 'pointermove', toY);
  };
  const calls = (save: ReturnType<typeof setup>['save']) => save.mock.calls.map(([r, c, v]) => [r.id, c, v]);

  it('đang khoá hoặc ô không sửa được thì không có góc kéo', () => {
    setup({ rows });
    act(() => cell('a', 'price').focus());
    expect(handle()).toBeNull();
    fireEvent.click(lockButton());
    expect(handle()).not.toBeNull();
    act(() => cell('a', 'sku').focus());
    expect(handle()).toBeNull();
  });

  it('kéo xuống chép nguyên giá trị cho các dòng, gửi lần lượt từng dòng', async () => {
    let release: (() => void)[] = [];
    const { save } = setup({
      rows,
      unlocked: true,
      save: (_r, _c, _v, version) => new Promise((resolve) => release.push(() => resolve({ ok: true, version: version + 1 }))),
    });
    act(() => cell('a', 'price').focus());
    drag(75);
    expect(cell('c', 'price').hasAttribute('data-filling')).toBe(true);
    fireEvent.pointerUp(window);
    // Hiện số mới ở mọi ô ngay, nhưng dòng sau đợi dòng trước lưu xong
    expect(cell('c', 'price').textContent).toBe('100');
    await waitFor(() => expect(calls(save)).toEqual([['b', 'price', 100]]));
    act(() => release[0]!());
    await waitFor(() => expect(calls(save)).toEqual([['b', 'price', 100], ['c', 'price', 100]]));
    expect(save.mock.calls[1]![3]).toBe(3);
    await act(async () => release[1]!());
    release = [];
  });

  it('Esc khi đang kéo thì không chép', () => {
    const { save } = setup({ rows, unlocked: true });
    act(() => cell('a', 'price').focus());
    drag(75);
    expect(cell('c', 'price').hasAttribute('data-filling')).toBe(true);
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.pointerUp(window);
    expect(save).not.toHaveBeenCalled();
  });

  it('bấm đúp góc ô chép tới dòng cuối, không mở ô sửa', async () => {
    const { save } = setup({ rows, unlocked: true });
    act(() => cell('a', 'weight').focus());
    fireEvent.doubleClick(handle()!);
    expect(editor()).toBeNull();
    await waitFor(() => expect(calls(save)).toEqual([['b', 'weight', 200], ['c', 'weight', 200]]));
  });

  it('Ctrl+D chép ô ngay trên', async () => {
    const { save } = setup({ rows, unlocked: true });
    act(() => cell('b', 'price').focus());
    fireEvent.keyDown(cell('b', 'price'), { key: 'd', ctrlKey: true });
    await waitFor(() => expect(calls(save)).toEqual([['b', 'price', 100]]));
  });

  it('dán nhiều dòng nhiều cột từ Excel; ô sai báo đỏ, không gửi', async () => {
    const error = vi.spyOn(toast, 'error');
    const { save } = setup({ rows, unlocked: true });
    act(() => cell('a', 'price').focus());
    fireEvent.paste(cell('a', 'price'), { clipboardData: { getData: () => '1.000\t10\r\nabc\t20\r\n' } });
    await waitFor(() => expect(calls(save)).toEqual([['a', 'price', 1000], ['a', 'weight', 10], ['b', 'weight', 20]]));
    expect(cell('b', 'price').getAttribute('aria-invalid')).toBe('true');
    await waitFor(() => expect(error).toHaveBeenCalledWith(expect.stringContaining('1 ô chưa lưu được'), expect.anything()));
  });

  it('Ctrl+Z trả các ô về số cũ, ô cũ trống gửi null kể cả khi cột không nhận chữ trống; ô sửa tiếp thì giữ', async () => {
    window.localStorage.setItem('editable-grid:undo:unlocked', '1');
    const required: GridColumn<Row>[] = [
      columns[0]!,
      {
        ...columns[1]!,
        edit: { raw: columns[1]!.edit!.raw, parse: (raw) => (raw.trim() ? parseCell(raw) : { ok: false, error: 'Nhập giá' }) },
      },
    ];
    let data = [A, B, C, { ...C, id: 'd', sku: 'SKU-D' }];
    const sent: unknown[] = [];
    const view = () => (
      <EditableGrid
        gridId="undo"
        aria-label="Bảng thử"
        columns={required}
        rows={data}
        getRowId={(r) => r.id}
        rowLabel={(r) => r.sku}
        getVersion={(r) => r.version}
        canEdit
        save={async (row, _c, value, version) => {
          sent.push([row.id, value]);
          data = data.map((r) => (r.id === row.id ? { ...r, price: value as number | null, version: version + 1 } : r));
          return { ok: true, version: version + 1 };
        }}
      />
    );
    const { rerender } = render(view());
    act(() => cell('a', 'price').focus());
    fireEvent.doubleClick(handle()!);
    await waitFor(() => expect(sent).toHaveLength(3));
    data = data.map((r) => (r.id === 'd' ? { ...r, price: 555 } : r));
    rerender(view());
    sent.length = 0;
    fireEvent.keyDown(cell('a', 'price'), { key: 'z', ctrlKey: true });
    await waitFor(() => expect(sent).toEqual([['b', 300], ['c', null]]));
  });
});

describe('EditableGrid: lưu nhiều dòng một lượt (saveRows)', () => {
  const C: Row = { id: 'c', sku: 'SKU-C', price: null, weight: null, version: 3 };
  const mount = (saveRows: NonNullable<Parameters<typeof EditableGrid<Row, number>>[0]['saveRows']>) => {
    window.localStorage.setItem('editable-grid:batch:unlocked', '1');
    const save = vi.fn<SaveFn>(async (_r, _c, _v, version) => ({ ok: true, version: version + 1 }));
    render(
      <EditableGrid gridId="batch" aria-label="Bảng thử" columns={columns} rows={[A, B, C]} getRowId={(r) => r.id} rowLabel={(r) => r.sku} getVersion={(r) => r.version} save={save} saveRows={saveRows} canEdit />,
    );
    return save;
  };
  const paste = (rowId: string, text: string) => {
    act(() => cell(rowId, 'price').focus());
    fireEvent.paste(cell(rowId, 'price'), { clipboardData: { getData: () => text } });
  };

  it('gom ô cùng dòng, gọi một lần với version từng dòng; lượt sau dùng version mới', async () => {
    const saveRows = vi.fn(async (changes: { version: number }[]) => changes.map((c) => ({ ok: true as const, version: c.version + 10 })));
    const save = mount(saveRows);
    paste('a', '5\t6\n7\t8');
    paste('a', '9');
    await waitFor(() => expect(saveRows).toHaveBeenCalledTimes(2));
    const sent = saveRows.mock.calls.map(([changes]) => (changes as unknown as { row: Row; values: unknown; version: number }[]).map((c) => [c.row.id, c.values, c.version]));
    expect(sent).toEqual([
      [['a', { price: 5, weight: 6 }, 1], ['b', { price: 7, weight: 8 }, 7]],
      [['a', { price: 9 }, 11]],
    ]);
    expect(save).not.toHaveBeenCalled();
  });

  it('một dòng lỗi: báo đúng ô, ô cùng dòng báo chưa lưu, dòng khác vẫn lưu', async () => {
    mount(async (changes) =>
      changes.map((c) => (c.row.id === 'b' ? { ok: false, error: 'Chưa lưu', errors: { price: 'Giá sai' } } : { ok: true, version: c.version + 1 })),
    );
    paste('a', '5\t6\n7\t8');
    await waitFor(() => expect(cell('b', 'price').textContent).toContain('Giá sai'));
    expect(cell('b', 'weight').textContent).toContain('Chưa lưu');
    expect(cell('a', 'price').getAttribute('data-status')).toBe('saved');
  });
});

describe('EditableGrid: ô tự tính (edit.copy)', () => {
  /** Cột Đạt tự tính = qty khi chưa gõ tay */
  function Auto({ initial }: { initial: { id: string; qty: string; ok: string }[] }) {
    const [rows, setRows] = useState(initial);
    return (
      <EditableGrid
        gridId="auto"
        mode="form"
        aria-label="Bảng thử"
        columns={[{ id: 'ok', header: 'Đạt', render: (r) => r.ok || r.qty, edit: { raw: (r) => r.ok || r.qty, copy: (r) => r.ok, parse: (raw) => ({ ok: true, value: raw }) } }]}
        rows={rows}
        getRowId={(r) => r.id}
        rowLabel={(r) => r.id}
        getVersion={() => 0}
        canEdit
        save={async (r, _c, v) => {
          setRows((all) => all.map((x) => (x.id === r.id ? { ...x, ok: v === x.qty ? '' : String(v ?? '') } : x)));
          return { ok: true, version: 0 };
        }}
      />
    );
  }

  it('chép ô tự tính: dòng nhận tự tính theo số của nó; Ctrl+Z trả số gõ tay', async () => {
    const user = userEvent.setup();
    render(<Auto initial={[{ id: '1', qty: '10', ok: '' }, { id: '2', qty: '20', ok: '15' }]} />);
    act(() => cell('2', 'ok').focus());
    await user.keyboard('{Control>}d{/Control}');
    await waitFor(() => expect(cell('2', 'ok').textContent).toBe('20'));
    await user.keyboard('{Control>}z{/Control}');
    await waitFor(() => expect(cell('2', 'ok').textContent).toBe('15'));
  });

  it('gõ đúng số tự tính rồi Ctrl+Z: trả số gõ tay trước đó', async () => {
    const user = userEvent.setup();
    render(<Auto initial={[{ id: '2', qty: '20', ok: '15' }]} />);
    act(() => cell('2', 'ok').focus());
    await user.keyboard('20{Enter}');
    await waitFor(() => expect(cell('2', 'ok').textContent).toBe('20'));
    await user.keyboard('{Control>}z{/Control}');
    await waitFor(() => expect(cell('2', 'ok').textContent).toBe('15'));
  });
});

describe('EditableGrid: mode="form"', () => {
  const textColumns: GridColumn<Record<string, string>>[] = [
    { id: 'sku', header: 'SKU', render: (r) => r.sku },
    { id: 'qty', header: 'Số lượng', numeric: true, render: (r) => r.qty, edit: { raw: (r) => r.qty!, parse: (raw) => ({ ok: true, value: raw }) } },
    { id: 'total', header: 'Tổng', render: () => 'x' },
    { id: 'note', header: 'Lý do', render: (r) => r.note, edit: { raw: (r) => r.note!, parse: (raw) => ({ ok: true, value: raw }), multiline: { maxLength: 300 } } },
  ];
  function Form() {
    const [rows, setRows] = useState([
      { id: '1', sku: 'A', qty: '', note: '' },
      { id: '2', sku: 'B', qty: '', note: '' },
    ] as Record<string, string>[]);
    return (
      <EditableGrid
        gridId="f"
        mode="form"
        aria-label="Bảng thử"
        columns={textColumns}
        rows={rows}
        getRowId={(r) => r.id!}
        rowLabel={(r) => r.sku!}
        getVersion={() => 0}
        canEdit
        rowGroup={() => ({ key: 'g', label: 'Áo thun' })}
        footer={<tr><td>Cộng</td></tr>}
        cellError={(r, c) => (c === 'qty' && r.qty === 'abc' ? 'Nhập số' : undefined)}
        save={async (r, c, v) => {
          setRows((all) => all.map((x) => (x.id === r.id ? { ...x, [c]: v as string } : x)));
          return { ok: true, version: 0 };
        }}
      />
    );
  }

  it('không có Khoá sửa; Tab qua ô sửa được; lỗi trong hộp nhỏ; Ctrl+Z lùi ô gõ tay; Delete xoá', async () => {
    const user = userEvent.setup();
    render(<Form />);
    expect(screen.queryByRole('button', { name: 'Khoá sửa' })).toBeNull();
    expect(screen.getAllByText('Áo thun')).toHaveLength(1);
    expect(screen.getByText('Cộng')).not.toBeNull();
    act(() => cell('1', 'qty').focus());
    await user.keyboard('abc{Tab}');
    // Cột Tổng không sửa được: nhảy tới Lý do
    await waitFor(() => expect(document.activeElement).toBe(cell('1', 'note')));
    await user.keyboard('rách{Tab}');
    await waitFor(() => expect(document.activeElement).toBe(cell('2', 'qty')));
    expect(cell('1', 'note').textContent).toBe('rách');
    expect(cell('1', 'qty').getAttribute('aria-invalid')).toBe('true');
    act(() => cell('1', 'qty').focus());
    expect(screen.getAllByText('Nhập số').length).toBe(2);
    await user.keyboard('{Delete}');
    await waitFor(() => expect(cell('1', 'qty').textContent).toBe(''));
    await user.keyboard('{Control>}z{/Control}');
    await waitFor(() => expect(cell('1', 'qty').textContent).toContain('abc'));
  });
  it('Tab vào bảng tới ô sửa được đầu tiên; dán nhiều cột bỏ qua cột tự tính', async () => {
    render(<Form />);
    expect(cell('1', 'qty').tabIndex).toBe(0);
    expect(cell('1', 'sku').tabIndex).toBe(-1);
    act(() => cell('1', 'qty').focus());
    fireEvent.paste(cell('1', 'qty'), { clipboardData: { getData: () => '5\tố màu\n6\trách' } });
    await waitFor(() => expect(cell('2', 'note').textContent).toBe('rách'));
    expect(cell('1', 'qty').textContent).toBe('5');
  });
});
