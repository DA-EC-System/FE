import { useState, type Dispatch, type SetStateAction } from 'react';
import { toast } from 'sonner';
import { Loader2, Plus } from 'lucide-react';
import { AlertMessage } from '@/components/common/AlertMessage';
import { EditableGrid, type GridColumn, type SaveResult } from '@/components/common/EditableGrid';
import { RequiredMark } from '@/components/common/RequiredMark';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useSavePurchaseRequest, useSaveSupplier, useSuppliers } from '@/api/purchasing.api';
import { getProblem } from '@/api/client';
import { problemMessage } from '@/api/problemMessages';
import { focusFirstInvalid } from '@/lib/formFocus';
import { formatCurrency } from '@/utils/format';
import { formatMoneyText } from '@/utils/price';
import type { ProductVariant } from '@/types/catalog';
import type { PurchaseRequest } from '@/types/purchasing';
import { EMPTY_LINE, restockLine, restockTotals, type RestockDraft, type RestockLine } from './restock';
import { formatQty, supplierSchema } from './shared';

interface RestockDialogProps {
  open: boolean;
  productName: string;
  variants: readonly ProductVariant[];
  draft: RestockDraft;
  onDraftChange: Dispatch<SetStateAction<RestockDraft>>;
  /** Để sau, nút đóng, Esc: số đã gõ vẫn giữ trong `draft` */
  onLater: () => void;
  onCreated: (request: PurchaseRequest) => void;
  /** Hộp đóng xong thì đưa focus về đâu */
  onCloseFocus: () => void;
}

/**
 * Gợi ý nhập hàng cho sản phẩm vừa tạo tay: gõ số lượng, giá nhập từng SKU ngay trong hộp, tạo một đề nghị nhập hàng nháp
 * mới (không gộp vào nháp cũ). Tạo bằng một lần gọi API nên không có ca tạo được nửa chừng.
 */
export function RestockDialog({ open, productName, variants, draft, onDraftChange, onLater, onCreated, onCloseFocus }: RestockDialogProps) {
  const suppliersQuery = useSuppliers({}, { enabled: open });
  const suppliers = (suppliersQuery.data ?? []).filter((s) => s.active);
  const saveMut = useSavePurchaseRequest();
  const supplierMut = useSaveSupplier();

  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [supplierError, setSupplierError] = useState<string | undefined>();
  /** Lỗi BE theo `<variantId>.<ô>`; mất khi sửa ô đó */
  const [lineErrors, setLineErrors] = useState<Record<string, string>>({});
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [newErrors, setNewErrors] = useState<{ name?: string; phone?: string }>({});

  const noSupplier = suppliersQuery.isSuccess && suppliers.length === 0;
  const showNew = adding || noSupplier;
  const busy = saveMut.isPending || supplierMut.isPending;
  const totals = restockTotals(
    variants.map((v) => v.id),
    draft,
  );

  const later = () => {
    if (busy) return;
    setTried(false);
    setError(null);
    setSupplierError(undefined);
    setNewErrors({});
    onLater();
  };

  const saveSupplier = async () => {
    const parsed = supplierSchema.safeParse({ name, phone, email: '', address: '', note: '', active: true });
    if (!parsed.success) {
      const errors = parsed.error.flatten().fieldErrors;
      setNewErrors({ name: errors.name?.[0], phone: errors.phone?.[0] });
      focusFirstInvalid();
      return;
    }
    try {
      const saved = await supplierMut.mutateAsync(parsed.data);
      onDraftChange((d) => ({ ...d, supplierId: saved.id }));
      setAdding(false);
      setName('');
      setPhone('');
      setNewErrors({});
      setSupplierError(undefined);
      setError(null);
      toast.success(`Đã lưu ${saved.name}`);
    } catch (e) {
      const errors = getProblem(e)?.errors ?? {};
      setNewErrors(errors.name || errors.phone ? { name: errors.name, phone: errors.phone } : { name: problemMessage(e) });
      focusFirstInvalid();
    }
  };

  const create = async () => {
    setTried(true);
    setError(null);
    setLineErrors({});
    const problems: string[] = [];
    if (showNew) {
      problems.push('chưa có nhà cung cấp');
      setNewErrors({
        name: suppliers.length ? 'Lưu nhà cung cấp này, hoặc bấm Huỷ để chọn trong danh sách' : name.trim() ? 'Bấm Lưu nhà cung cấp trước khi tạo đề nghị' : 'Nhập tên nhà cung cấp',
      });
    } else if (!draft.supplierId) {
      problems.push('chưa chọn nhà cung cấp');
      setSupplierError('Chọn nhà cung cấp');
    }
    if (!totals.count) problems.push('chưa có SKU nào có số lượng');
    if (totals.invalid) problems.push(`${totals.invalid} dòng chưa đúng`);
    if (problems.length) {
      setError(`Chưa tạo được đề nghị: ${problems.join(', ')}.${totals.invalid ? ' Chọn ô viền đỏ để xem cách sửa.' : ''}`);
      focusFirstInvalid();
      return;
    }
    const included = variants.map((v) => ({ v, line: restockLine(draft.lines[v.id]) })).filter((x) => x.line.included);
    try {
      const request = await saveMut.mutateAsync({
        supplierId: draft.supplierId,
        note: '',
        lines: included.map(({ v, line }) => ({ variantId: v.id, quantity: line.quantity, unitCost: line.unitCost })),
      });
      toast.success(`Đã tạo đề nghị nhập hàng ${request.number}`);
      onCreated(request);
    } catch (e) {
      const errors = getProblem(e)?.errors ?? {};
      const placed: Record<string, string> = {};
      for (const [path, message] of Object.entries(errors)) {
        const m = /^lines\.(\d+)\.(quantity|unitCost)$/.exec(path);
        const row = m && included[Number(m[1])];
        if (row) placed[`${row.v.id}.${m[2]}`] = message;
      }
      setLineErrors(placed);
      if (errors.supplierId) setSupplierError(errors.supplierId);
      setError(`Chưa tạo được đề nghị nhập hàng. ${problemMessage(e)} Số đã nhập vẫn còn.`);
      focusFirstInvalid();
    }
  };

  const cell = (v: ProductVariant, key: keyof RestockLine) => draft.lines[v.id]?.[key] ?? '';
  const write = async (v: ProductVariant, columnId: string, value: unknown): Promise<SaveResult<number>> => {
    onDraftChange((d) => ({ ...d, lines: { ...d.lines, [v.id]: { ...EMPTY_LINE, ...d.lines[v.id], [columnId]: String(value ?? '') } } }));
    setLineErrors(({ [`${v.id}.${columnId}`]: _gone, ...rest }) => rest);
    return { ok: true, version: 0 };
  };
  const cellError = (v: ProductVariant, columnId: string) => {
    if (columnId !== 'quantity' && columnId !== 'unitCost') return undefined;
    const fromServer = lineErrors[`${v.id}.${columnId}`];
    if (fromServer) return fromServer;
    if (columnId === 'quantity' && tried && !totals.count && v.id === variants[0]?.id) return 'Nhập số lượng cho ít nhất một SKU';
    // Mới gõ số lượng thì chưa báo thiếu giá, tới khi bấm Tạo
    if (columnId === 'unitCost' && !tried && !cell(v, 'unitCost').trim()) return undefined;
    return restockLine(draft.lines[v.id]).errors[columnId];
  };
  // Chữ nào cũng nhận vào bản soạn, lỗi do `cellError` báo: gõ sai thì chữ còn đó, con trỏ vẫn đi tiếp
  const text = (raw: string) => ({ ok: true as const, value: raw });
  const columns: GridColumn<ProductVariant>[] = [
    {
      id: 'sku',
      header: 'SKU',
      sticky: true,
      className: 'min-w-36',
      render: (v) => (
        <div className="min-w-0">
          <div className="font-mono text-[13px]">{v.sku}</div>
          <div className="text-xs text-muted-foreground">{v.attributes.map((a) => a.value).join(' · ') || 'Mặc định'}</div>
        </div>
      ),
    },
    {
      id: 'quantity',
      header: 'Số lượng',
      numeric: true,
      className: 'w-28 min-w-24',
      render: (v) => cell(v, 'quantity'),
      edit: { raw: (v) => cell(v, 'quantity'), parse: text },
    },
    {
      id: 'unitCost',
      header: 'Giá nhập',
      headerContent: (
        <>
          Giá nhập
          <RequiredMark /> (đ)
        </>
      ),
      numeric: true,
      className: 'w-36 min-w-28',
      render: (v) => formatMoneyText(cell(v, 'unitCost')),
      edit: { money: true, raw: (v) => cell(v, 'unitCost'), parse: text },
    },
    {
      id: 'total',
      header: 'Thành tiền',
      numeric: true,
      className: 'w-36 min-w-28',
      render: (v) => {
        const line = restockLine(draft.lines[v.id]);
        if (!line.included) return <span className="text-xs text-muted-foreground">Không đưa vào</span>;
        return <span className="text-muted-foreground">{line.total === null ? '—' : formatCurrency(line.total)}</span>;
      },
    },
  ];

  return (
    <Dialog open={open} onOpenChange={(next) => !next && later()}>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-3xl"
        onEscapeKeyDown={(e) => {
          // Esc trong ô đang sửa là huỷ sửa ô, không đóng hộp
          if (document.activeElement?.hasAttribute('data-grid-editor')) e.preventDefault();
        }}
        onInteractOutside={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          onCloseFocus();
        }}
      >
        <DialogHeader>
          <DialogTitle>Sản phẩm mới chưa có hàng</DialogTitle>
          <DialogDescription>
            {productName} có {variants.length} SKU, tồn kho đang bằng 0. Nhập số lượng và giá nhập để tạo đề nghị nhập hàng nháp. SKU để trống số
            lượng thì không đưa vào đề nghị.
          </DialogDescription>
        </DialogHeader>
        {error && (
          <div data-form-error className="outline-none">
            <AlertMessage severity="error">{error}</AlertMessage>
          </div>
        )}
        {suppliersQuery.isError && (
          <AlertMessage severity="error">
            Không tải được nhà cung cấp: {problemMessage(suppliersQuery.error)}{' '}
            <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={() => suppliersQuery.refetch()}>
              Thử lại
            </Button>
          </AlertMessage>
        )}
        {showNew ? (
          <div className="grid gap-3">
            {noSupplier && (
              <p className="text-sm">
                <span className="font-medium">Chưa có nhà cung cấp.</span> Thêm một nhà cung cấp ngay ở đây, số đang nhập vẫn giữ.
              </p>
            )}
            <form
              className="grid items-start gap-3 rounded-md border p-3 sm:grid-cols-[1fr_12rem_auto]"
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                void saveSupplier();
              }}
            >
              <div className="grid gap-1.5">
                <Label htmlFor="restock-supplier-name" required>
                  Tên nhà cung cấp
                </Label>
                <Input
                  id="restock-supplier-name"
                  autoComplete="off"
                  maxLength={150}
                  aria-required
                  aria-invalid={Boolean(newErrors.name)}
                  aria-describedby={newErrors.name ? 'restock-supplier-name-error' : undefined}
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    setNewErrors((x) => ({ ...x, name: undefined }));
                  }}
                />
                {newErrors.name && (
                  <p id="restock-supplier-name-error" className="text-sm text-destructive">
                    {newErrors.name}
                  </p>
                )}
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="restock-supplier-phone">Điện thoại</Label>
                <Input
                  id="restock-supplier-phone"
                  inputMode="tel"
                  autoComplete="off"
                  aria-invalid={Boolean(newErrors.phone)}
                  aria-describedby={newErrors.phone ? 'restock-supplier-phone-error' : undefined}
                  value={phone}
                  onChange={(e) => {
                    setPhone(e.target.value);
                    setNewErrors((x) => ({ ...x, phone: undefined }));
                  }}
                />
                {newErrors.phone && (
                  <p id="restock-supplier-phone-error" className="text-sm text-destructive">
                    {newErrors.phone}
                  </p>
                )}
              </div>
              <div className="flex gap-2 sm:pt-5">
                <Button type="submit" variant="outline" disabled={busy}>
                  {supplierMut.isPending && <Loader2 className="animate-spin" />}
                  Lưu nhà cung cấp
                </Button>
                {!noSupplier && (
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => {
                      setAdding(false);
                      setNewErrors({});
                    }}
                  >
                    Huỷ
                  </Button>
                )}
              </div>
            </form>
          </div>
        ) : (
          <div className="grid gap-1.5">
            <Label htmlFor="restock-supplier" required>
              Nhà cung cấp
            </Label>
            <div className="flex flex-wrap gap-2">
              <Select
                value={draft.supplierId}
                disabled={suppliersQuery.isLoading}
                onValueChange={(supplierId) => {
                  onDraftChange((d) => ({ ...d, supplierId }));
                  setSupplierError(undefined);
                }}
              >
                <SelectTrigger
                  id="restock-supplier"
                  className="w-full sm:w-72"
                  aria-required
                  aria-invalid={Boolean(supplierError)}
                  aria-describedby={supplierError ? 'restock-supplier-error' : undefined}
                >
                  <SelectValue placeholder={suppliersQuery.isLoading ? 'Đang tải nhà cung cấp…' : 'Chọn nhà cung cấp'} />
                </SelectTrigger>
                <SelectContent>
                  {suppliers.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button type="button" variant="outline" disabled={suppliersQuery.isLoading} onClick={() => setAdding(true)}>
                <Plus />
                Thêm nhà cung cấp
              </Button>
            </div>
            {supplierError && (
              <p id="restock-supplier-error" className="text-sm text-destructive">
                {supplierError}
              </p>
            )}
          </div>
        )}
        <div className="overflow-hidden rounded-md border">
          <EditableGrid
            gridId="restock"
            mode="form"
            aria-label="SKU cần nhập"
            columns={columns}
            rows={variants as ProductVariant[]}
            getRowId={(v) => v.id}
            rowLabel={(v) => v.sku}
            getVersion={() => 0}
            save={write}
            cellError={cellError}
            canEdit={!busy}
            maxHeightClass="max-h-[45dvh]"
          />
        </div>
        <p className="text-end text-sm" aria-live="polite">
          {totals.count ? (
            <>
              {totals.count} SKU, {formatQty(totals.quantity)} món. Tạm tính <span className="font-semibold tabular-nums">{formatCurrency(totals.amount)}</span>
            </>
          ) : (
            <span className="text-muted-foreground">Chưa chọn SKU nào</span>
          )}
        </p>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={later}>
            Để sau
          </Button>
          <Button type="button" disabled={busy} onClick={() => void create()}>
            {saveMut.isPending && <Loader2 className="animate-spin" />}
            {saveMut.isPending ? 'Đang tạo…' : 'Tạo đề nghị nhập hàng'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
