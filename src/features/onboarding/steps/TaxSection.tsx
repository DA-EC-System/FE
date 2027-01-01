import { useId } from 'react';
import { Info } from 'lucide-react';
import { RequiredMark } from '@/components/common/RequiredMark';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { PAYLOAD_FIELDS, REGIMES } from '@/features/finance/lifecycleShared';
import { taxFieldsOf, type TaxFormErrors, type TaxFormValues, type TaxRegime } from '@/features/finance/feeForm';

/** Câu dưới từng loại hình (ý từ `PAYLOAD_HINTS.regime`; design onboarding-8-buoc.html màn s1, Thành duyệt 09/12/2026) */
const REGIME_TEXT: Record<TaxRegime, string> = {
  company: 'Công ty TNHH, cổ phần. Sàn không khấu trừ thuế, công ty tự kê khai thuế GTGT.',
  household: 'Sàn khấu trừ, nộp thay thuế GTGT và TNCN theo tỷ lệ % trên doanh thu.',
  individual: 'Như hộ kinh doanh: sàn khấu trừ, nộp thay theo tỷ lệ % trên doanh thu.',
};
const REGIME_ORDER: TaxRegime[] = ['company', 'household', 'individual'];

/**
 * Câu gợi ý dưới ô thuế: chỉ gợi ý, ô để trống, không có số mặc định của nền tảng (thuế là của từng khách thuê;
 * dot-09-12 #2). Tỷ lệ theo Nghị định 117/2025 chép từ `PAYLOAD_HINTS` ở màn Tài chính.
 */
const FIELD_HINT = {
  vatPct: 'Tỷ lệ % trên doanh thu mà sàn khấu trừ, nộp thay. Bán hàng hoá theo Nghị định 117/2025/NĐ-CP: 1%.',
  pitPct: 'Tỷ lệ % trên doanh thu mà sàn khấu trừ, nộp thay. Bán hàng hoá theo Nghị định 117/2025/NĐ-CP: 0,5%.',
  outputVatPct:
    'Chỉ dùng cho doanh nghiệp nộp thuế GTGT theo phương pháp khấu trừ. Giá bán trên sàn đã gồm thuế GTGT: doanh thu chưa thuế = giá bán / (1 + thuế suất), lợi nhuận tính trên doanh thu chưa thuế.',
};

/** Phần Thuế của bước Hồ sơ công ty (onboarding 09/12/2026): chọn loại hình, ô thuế theo loại hình */
export function TaxSection({
  values,
  errors,
  disabled,
  onChange,
}: {
  values: TaxFormValues;
  errors: TaxFormErrors;
  disabled?: boolean;
  onChange: (next: TaxFormValues, changed: keyof TaxFormValues) => void;
}) {
  const ids = useId();
  const labels = PAYLOAD_FIELDS.tax_rules;
  return (
    <section className="grid gap-4 border-t pt-5" aria-labelledby={`${ids}-h`} data-testid="tax-section">
      <div className="grid gap-1">
        <h2 id={`${ids}-h`} className="text-base font-semibold">
          Thuế
        </h2>
        <p className="max-w-prose text-sm text-muted-foreground">
          Commerio dùng loại hình và biểu thuế để tính giá bán trên sàn, ghi các khoản sàn khấu trừ và tính lãi. Chưa khai thì không
          tính đúng lãi.
        </p>
      </div>

      <fieldset className="grid gap-2" aria-invalid={Boolean(errors.regime) || undefined} id={`${ids}-regime`} tabIndex={-1}>
        <legend className="mb-1 text-sm font-medium">
          Loại hình kinh doanh<RequiredMark />
        </legend>
        <div className="grid gap-2.5 sm:grid-cols-3">
          {REGIME_ORDER.map((r) => (
            <label
              key={r}
              className={cn(
                'grid cursor-pointer grid-cols-[20px_1fr] gap-2 rounded-lg border p-3 text-sm transition-colors',
                values.regime === r ? 'border-primary bg-info-soft' : 'hover:border-primary/60',
              )}
            >
              <input
                type="radio"
                name={`${ids}-regime`}
                required
                className="mt-0.5 accent-primary"
                checked={values.regime === r}
                disabled={disabled}
                onChange={() => onChange({ ...values, regime: r }, 'regime')}
              />
              <span className="grid gap-0.5">
                <b className="font-semibold">{REGIMES[r]}</b>
                <span className="text-xs text-muted-foreground">{REGIME_TEXT[r]}</span>
              </span>
            </label>
          ))}
        </div>
        {errors.regime && (
          <span className="text-xs text-destructive" role="alert">
            {errors.regime}
          </span>
        )}
      </fieldset>

      {values.regime && (
        <div className="grid gap-4 sm:grid-cols-3">
          {taxFieldsOf(values.regime).map((k) => {
            const id = `${ids}-${k}`;
            return (
              <div key={k} className="grid content-start gap-1.5">
                <label htmlFor={id} className="text-sm font-medium">
                  {labels[k].replace(/ \(%\)$/, '')}
                  <RequiredMark />
                </label>
                <div className="relative">
                  <Input
                    id={id}
                    required
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="Nhập %"
                    className="pr-8 text-right tabular-nums"
                    value={values[k]}
                    disabled={disabled}
                    aria-invalid={Boolean(errors[k]) || undefined}
                    aria-describedby={`${id}-help${errors[k] ? ` ${id}-err` : ''}`}
                    onChange={(e) => onChange({ ...values, [k]: e.target.value }, k)}
                  />
                  <span aria-hidden className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted-foreground">
                    %
                  </span>
                </div>
                <span id={`${id}-help`} className="text-xs text-muted-foreground">
                  {FIELD_HINT[k]}
                </span>
                {errors[k] && (
                  <span id={`${id}-err`} className="text-xs text-destructive" role="alert">
                    {errors[k]}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}

      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Info className="size-3.5 shrink-0" aria-hidden />
        Ngưỡng doanh thu năm (đổi cách tính thuế khi doanh thu luỹ kế vượt ngưỡng) sửa sau ở Tài chính › Cấu hình phí sàn và thuế.
      </p>
    </section>
  );
}
