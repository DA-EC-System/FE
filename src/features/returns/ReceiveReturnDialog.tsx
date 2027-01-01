import { useEffect, useMemo, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { AlertMessage } from '@/components/common/AlertMessage';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useReceiveReturn, useReturn, useReturns } from '@/api/returns.api';
import { getProblem } from '@/api/client';
import { problemMessage } from '@/api/problemMessages';
import { ScannedLines } from '@/features/fulfillment/ScannedLines';
import { checkScanRows, scanErrorsOf, scanRowsFrom, type ScanRow } from '@/features/fulfillment/scanLines';
import type { ReceiveResult } from '@/types/returns';
import { focusFirstInvalid } from '@/lib/formFocus';
import { useDebounce } from '@/hooks/useDebounce';
import { matchRequest } from './matchRequest';
import { MAX_REASON, receiveSchema, type ReceiveForm } from './shared';

/**
 * Kho quét mã trên kiện hàng hoàn (mã yêu cầu, mã vận đơn hoàn hoặc mã đơn), nhập số quét thật từng món (FE#212).
 * Chưa tìm được yêu cầu thì kiện sang tab Hàng hoàn chưa rõ đơn, gắn cờ cho người xử lý sau.
 */
export function ReceiveReturnDialog({
  open,
  onClose,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  onDone: (result: ReceiveResult) => void;
}) {
  const receive = useReceiveReturn();
  const form = useForm<ReceiveForm>({ resolver: zodResolver(receiveSchema), defaultValues: { code: '', note: '' } });
  const { reset, setError } = form;
  const [rows, setRows] = useState<ScanRow[]>([]);
  const [scanErrors, setScanErrors] = useState<Record<string, string> | null>(null);
  const scanRef = useRef<HTMLInputElement>(null);
  const code = form.watch('code');
  // Tìm trên BE theo mã đang gõ (search khớp mã yêu cầu, mã vận đơn chiều về, mã đơn, mã đơn sàn; commerio-backend#363)
  // thay cho lọc 100 yêu cầu đầu trên máy, rồi khớp đúng nguyên mã như `POST /returns/receive`
  const searchCode = useDebounce(code.trim(), 300);
  const awaiting = useReturns({ status: 'awaiting_return', search: searchCode, page: 1, pageSize: 20 }, { enabled: open && searchCode.length > 0 });
  const searching = code.trim() !== searchCode || awaiting.isFetching;
  const match = useMemo(() => (searching ? null : matchRequest(awaiting.data?.items ?? [], searchCode)), [searching, awaiting.data, searchCode]);
  const detail = useReturn(match?.id ?? '');
  const matchedLines = match && detail.data?.id === match.id ? detail.data.lines : null;

  useEffect(() => {
    if (open) {
      reset({ code: '', note: '' });
      receive.reset();
      setRows([]);
      setScanErrors(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, reset]);

  // Đổi yêu cầu khớp thì bảng lấy lại dòng của yêu cầu đó, số quét bắt đầu từ 0: kho quét từng món (#363)
  useEffect(() => {
    setRows(matchedLines ? scanRowsFrom(matchedLines, { fromZero: true }) : []);
    setScanErrors(null);
  }, [matchedLines]);

  /** Lỗi bảng quét không nằm ở ô số lượng nào thì đưa tới cả bảng */
  const showScanErrors = (errors: Record<string, string> | null) => {
    setScanErrors(errors);
    focusFirstInvalid();
  };

  const submit = async (v: ReceiveForm) => {
    // Còn đang tìm yêu cầu, hoặc khớp yêu cầu mà chưa tải xong các món: gửi lúc này BE sẽ báo thiếu `lines`
    if (searching) return showScanErrors({ lines: 'Đang tìm yêu cầu khớp mã, chờ một chút rồi bấm Nhận hàng' });
    if (match && !matchedLines) return showScanErrors({ lines: 'Đang tải các món của yêu cầu, chờ một chút rồi quét' });
    const checked = checkScanRows(rows);
    if (Object.keys(checked.errors).length) return showScanErrors(checked.errors);
    setScanErrors(null);
    try {
      // Không khớp yêu cầu nào trên máy và kho không thêm món: để BE tự khớp (vd mã vận đơn chiều về); khớp yêu cầu thì BE
      // bắt quét từng món (422 `errors.lines`, hiện dưới bảng)
      const lines = matchedLines || rows.length ? checked.lines : undefined;
      const r = await receive.mutateAsync({ code: v.code, note: v.note || undefined, lines });
      if (r.kind === 'matched') toast.success(`Đã nhận hàng hoàn ${r.request.code}, đã tạo phiếu kiểm hàng hoàn`);
      else toast.warning(`Mã ${r.parcel.code} chưa tìm được yêu cầu trả hàng. Kiện đã chuyển sang tab Hàng hoàn chưa rõ đơn.`);
      onDone(r);
    } catch (e) {
      const errors = getProblem(e)?.errors;
      if (errors?.code) setError('code', { message: errors.code });
      if (errors?.note) setError('note', { message: errors.note });
      showScanErrors(scanErrorsOf(errors));
    }
  };

  const problem = getProblem(receive.error);
  const formError = receive.error && !problem?.errors ? problemMessage(receive.error) : null;

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !receive.isPending && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Quét nhận hàng hoàn</DialogTitle>
          <DialogDescription>Nhập số lượng thực nhận của từng món. Số này được cộng vào khu Hàng lỗi/chờ kiểm, chưa vào tồn kho.</DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form
            onSubmit={form.handleSubmit(submit)}
            noValidate
            className="grid gap-4"
            // Súng quét gửi Enter sau mỗi mã: Enter trong ô nhập không nộp form, chỉ nút Nhận hàng nộp (#363)
            onKeyDown={(e) => {
              if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.preventDefault();
            }}
          >
            {formError && (
              <div data-form-error>
                <AlertMessage severity="error">{formError}</AlertMessage>
              </div>
            )}
            <FormField
              control={form.control}
              name="code"
              render={({ field }) => (
                <FormItem>
                  <FormLabel required>Mã yêu cầu, mã vận đơn hoàn hoặc mã đơn</FormLabel>
                  <FormControl>
                    <Input
                      required
                      autoFocus
                      maxLength={100}
                      data-testid="receive-code"
                      {...field}
                      onKeyDown={(e) => {
                        if (e.key !== 'Enter') return;
                        e.preventDefault();
                        scanRef.current?.focus();
                      }}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <p className="text-sm text-muted-foreground" data-testid="receive-match">
              {match
                ? `Khớp yêu cầu ${match.code} (đơn ${match.order.code}). Quét từng món (mỗi lần cộng 1) hoặc sửa số quét.`
                : code.trim()
                  ? searching
                    ? 'Đang tìm yêu cầu khớp mã…'
                    : 'Chưa có yêu cầu chờ hàng hoàn về khớp mã này. Tìm SKU để thêm các món có trong kiện.'
                  : 'Quét mã để hiện các món của yêu cầu.'}
            </p>
            <div data-field-error={scanErrors && !Object.keys(scanErrors).some((k) => k.endsWith('.quantity')) ? true : undefined}>
              <ScannedLines
                id="receive-lines"
                rows={rows}
                onChange={setRows}
                errors={scanErrors}
                disabled={receive.isPending}
                scanSku
                scanRef={scanRef}
              />
            </div>
            <FormField
              control={form.control}
              name="note"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Tình trạng kiện (móp, rách, thiếu tem...)</FormLabel>
                  <FormControl>
                    <Textarea rows={2} maxLength={MAX_REASON} {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={receive.isPending}>
                Đóng
              </Button>
              <Button type="submit" disabled={receive.isPending}>
                Nhận hàng
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
