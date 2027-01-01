import { useEffect, useId, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Calculator, ChevronRight, Store } from 'lucide-react';
import { AlertMessage } from '@/components/common/AlertMessage';
import { MoneyInput } from '@/components/common/MoneyInput';
import { RequiredMark } from '@/components/common/RequiredMark';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useActiveConfig, useFeeTemplates, useQuickConfig } from '@/api/financeLifecycle.api';
import { getProblem } from '@/api/client';
import { problemMessage } from '@/api/problemMessages';
import { useAuth } from '@/hooks/useAuth';
import { PLATFORMS } from '@/lib/platforms';
import { ROUTES } from '@/router/routes';
import { formatDate } from '@/utils/format';
import { focusFirstInvalid } from '@/lib/formFocus';
import { cn } from '@/lib/utils';
import type { Shop } from '@/types/shop';
import {
  FEE_PCT_KEYS,
  feeEditedFrom,
  feeFormFrom,
  feePayload,
  feeTotalText,
  samePayload,
  type FeeFormErrors,
  type FeeFormValues,
  type FeeKey,
  type FeeTemplate,
} from './feeForm';
import { PAYLOAD_HINTS } from './lifecycleShared';

/** Nhãn ô theo `PAYLOAD_FIELDS.fee` (lifecycleShared.ts) và BE `PAYLOAD_SCHEMAS.fee` (perItemFee, roundStep, roundEnding) */
const LABEL: Record<FeeKey, string> = {
  fixedPct: 'Phí hoa hồng',
  transactionPct: 'Phí thanh toán',
  servicePct: 'Phí dịch vụ',
  optionalPct: 'Phí tham gia chương trình',
  perItemFee: 'Phí cố định mỗi món',
  returnFee: 'Phí khi hàng hoàn',
  roundStep: 'Bậc làm tròn giá',
  roundEnding: 'Đuôi giá',
};
const UNIT: Partial<Record<FeeKey, string>> = { perItemFee: 'đ/món', returnFee: 'đ/kiện', roundStep: 'đ', roundEnding: 'đ' };

/** Câu dưới ô; tên phí trên bảng kê theo sàn của gian hàng (`platforms.ts` feeNames), không liệt kê mọi sàn */
function helpOf(key: FeeKey, platform: string): string {
  const p = PLATFORMS.find((x) => x.code === platform);
  if ((key === 'fixedPct' || key === 'transactionPct') && p?.feeNames) {
    return `Trên bảng kê, ${p.label} ghi ${p.feeNames[key]}. Hạch toán vào chi phí bán hàng.`;
  }
  if (key === 'perItemFee') return 'Sàn thu cố định trên mỗi món bán ra.';
  if (key === 'roundStep') return 'Giá bán đề xuất làm tròn lên theo bậc này.';
  if (key === 'roundEnding') return 'Ví dụ bậc 1.000, đuôi 900: giá ra 129.900 đ. Đuôi phải nhỏ hơn bậc.';
  return PAYLOAD_HINTS[key] ?? '';
}

/** Mẫu mặc định khi gian hàng chưa có phí: "standard" (Shop thường) nếu có, không thì mẫu đầu */
const defaultTemplate = (items: FeeTemplate[]) => items.find((t) => t.shopType === 'standard') ?? items[0] ?? null;

/**
 * Bước Phí sàn (onboarding 09/12/2026, design onboarding-8-buoc.html màn s6): dùng chung cho wizard `/welcome` và trang
 * thiết lập gian hàng. Chọn loại gian hàng theo biểu phí mẫu của sàn (§21.6), form điền sẵn, dòng tổng phí tính ngay,
 * làm tròn giá gập sẵn. Nút gửi nằm ở chân trang (`formId`): "Lưu và tiếp" gọi `POST /finance/configs/quick`, lưu ngay
 * (không vào nháp thiết lập); số trùng bản đang áp dụng thì đi tiếp, không tạo phiên bản mới.
 */
export function FeeConfigStep({
  shop,
  formId,
  onSaved,
  onBusyChange,
}: {
  shop: Pick<Shop, 'id' | 'platform'>;
  formId: string;
  /** Gian hàng đã có phí đang áp dụng (vừa lưu hoặc không đổi) */
  onSaved: () => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const { companyContext } = useAuth();
  const companyId = companyContext?.companyId ?? '';
  const templates = useFeeTemplates(shop.platform);
  const active = useActiveConfig('fee', shop.id);
  const quick = useQuickConfig();
  const ids = useId();
  const [values, setValues] = useState<FeeFormValues | null>(null);
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [asking, setAsking] = useState<FeeTemplate | null>(null);
  const [errors, setErrors] = useState<FeeFormErrors>({});
  const [failure, setFailure] = useState<{ text: string; pendingId?: string } | null>(null);

  const items = templates.data?.items ?? [];
  const current = active.data?.items[0] ?? null;
  const loading = templates.isPending || active.isPending;

  // Điền form một lần khi đã tải: bản đang áp dụng nếu có, không thì mẫu mặc định, không có mẫu thì trống
  useEffect(() => {
    if (values || loading) return;
    if (current) {
      setValues(feeFormFrom(current.payload));
      return;
    }
    const t = defaultTemplate(items);
    setTemplateId(t?.id ?? null);
    setValues(feeFormFrom(t?.payload ?? null));
  }, [values, loading, current, items]);

  useEffect(() => onBusyChange?.(quick.isPending), [quick.isPending, onBusyChange]);

  if (loading || !values) return <Skeleton className="h-64 w-full" />;
  if (templates.isError || active.isError) {
    return (
      <div className="grid justify-items-start gap-2">
        <AlertMessage severity="error">{problemMessage(templates.error ?? active.error)}</AlertMessage>
        <Button variant="outline" size="sm" onClick={() => void Promise.all([templates.refetch(), active.refetch()])}>
          Thử lại
        </Button>
      </div>
    );
  }

  const template = items.find((t) => t.id === templateId) ?? null;
  const platformName = PLATFORMS.find((p) => p.code === shop.platform)?.label ?? shop.platform;
  const set = (k: FeeKey, v: string) => {
    setValues({ ...values, [k]: v });
    if (errors[k]) setErrors({ ...errors, [k]: undefined });
  };
  const applyTemplate = (t: FeeTemplate) => {
    setTemplateId(t.id);
    setValues(feeFormFrom(t.payload));
    setErrors({});
    setAsking(null);
  };
  // Đổi loại gian hàng: số đang khác mẫu hiện tại (sửa tay) thì hỏi trước khi ghi đè (Thành duyệt 09/12/2026)
  const pick = (t: FeeTemplate) => {
    if (t.id === templateId) return;
    const base = template ? feeFormFrom(template.payload) : current ? feeFormFrom(current.payload) : null;
    if (base && feeEditedFrom(values, base)) setAsking(t);
    else applyTemplate(t);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setFailure(null);
    const out = feePayload(values, template?.payload ?? current?.payload);
    if (!out.ok) {
      setErrors(out.errors);
      focusFirstInvalid();
      return;
    }
    if (current && samePayload(current.payload, out.payload)) return onSaved();
    try {
      const saved = await quick.mutateAsync({ kind: 'fee', shopId: shop.id, payload: out.payload, templateId: template?.id });
      if (saved.status === 'active') return onSaved();
      // Wizard không có bước duyệt (Thành 09/12/2026); BE vẫn có thể dừng ở chờ duyệt nếu người gọi không tự duyệt được
      setFailure({ text: 'Đã lưu nhưng cấu hình phí đang chờ duyệt nên chưa áp dụng.', pendingId: saved.id });
    } catch (err) {
      const p = getProblem(err);
      if (p?.code === 'config_pending') setFailure({ text: 'Gian hàng đang có một bản phí sàn chờ duyệt.', pendingId: (p.current as { id?: string } | undefined)?.id });
      else setFailure({ text: problemMessage(err) });
    }
  };

  const field = (k: FeeKey) => {
    const id = `${ids}-${k}`;
    const helpId = `${id}-help`;
    const errId = `${id}-err`;
    const money = k in UNIT;
    const common = {
      id,
      'aria-invalid': Boolean(errors[k]) || undefined,
      'aria-required': true,
      'aria-describedby': errors[k] ? `${helpId} ${errId}` : helpId,
      disabled: quick.isPending,
    };
    return (
      <div key={k} className="grid content-start gap-1.5">
        <label htmlFor={id} className="text-sm font-medium">
          {LABEL[k]}
          <RequiredMark />
        </label>
        {money ? (
          <MoneyInput {...common} value={values[k]} onChange={(v) => set(k, v)} suffix={UNIT[k]} />
        ) : (
          <div className="relative w-full">
            <Input
              {...common}
              inputMode="decimal"
              autoComplete="off"
              className="pr-8 text-right tabular-nums"
              placeholder={template ? undefined : 'Nhập'}
              value={values[k]}
              onChange={(e) => set(k, e.target.value)}
            />
            <span aria-hidden className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted-foreground">
              %
            </span>
          </div>
        )}
        <span id={helpId} className="text-xs text-muted-foreground">
          {helpOf(k, shop.platform)}
        </span>
        {errors[k] && (
          <span id={errId} className="text-xs text-destructive" role="alert">
            {errors[k]}
          </span>
        )}
      </div>
    );
  };

  return (
    <form id={formId} onSubmit={(e) => void submit(e)} noValidate className="grid gap-4" data-testid="fee-config-step">
      {failure && (
        <AlertMessage severity={failure.pendingId ? 'warning' : 'error'}>
          {failure.text}{' '}
          {failure.pendingId && (
            <Link className="font-medium text-primary underline-offset-4 hover:underline" to={ROUTES.company.financeConfig(companyId, failure.pendingId)}>
              Mở bản cấu hình ở Tài chính
            </Link>
          )}
        </AlertMessage>
      )}
      {current && (
        <AlertMessage severity="success">
          Gian hàng đã có phí sàn đang áp dụng. Sửa số rồi bấm Lưu và tiếp để tạo phiên bản mới, hoặc giữ nguyên để đi tiếp.
        </AlertMessage>
      )}

      {items.length > 0 ? (
        <div className="grid gap-1.5">
          <span className="text-sm font-medium" id={`${ids}-type`}>
            Loại gian hàng trên sàn
          </span>
          <div role="radiogroup" aria-labelledby={`${ids}-type`} className="inline-flex w-fit overflow-hidden rounded-md border">
            {items.map((t, i) => (
              <button
                key={t.id}
                type="button"
                role="radio"
                aria-checked={t.id === templateId}
                disabled={quick.isPending}
                onClick={() => pick(t)}
                className={cn(
                  'min-h-9 px-3.5 text-sm transition-colors',
                  i > 0 && 'border-s',
                  t.id === templateId ? 'bg-primary text-primary-foreground' : 'bg-card hover:bg-muted',
                )}
              >
                {t.shopTypeLabel}
              </button>
            ))}
          </div>
          <span className="text-xs text-muted-foreground">
            {template
              ? `Theo biểu phí mẫu ${platformName} · ${template.shopTypeLabel}, hiệu lực ${formatDate(template.effectiveFrom)}. `
              : current
                ? 'Đang hiện số của bản đang áp dụng. Chọn một loại để điền theo biểu phí mẫu. '
                : ''}
            Số trên sàn của bạn khác thì sửa lại theo bảng kê phí trên Seller Center.
          </span>
        </div>
      ) : (
        !current && (
          <AlertMessage severity="info">
            Commerio chưa có biểu phí mẫu cho {platformName}. Nhập theo bảng kê phí trên Seller Center của gian hàng.
          </AlertMessage>
        )
      )}

      {asking && (
        <div role="alertdialog" aria-labelledby={`${ids}-ask`} className="grid gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm">
          <b id={`${ids}-ask`} className="font-semibold">
            Thay số đã sửa bằng số của mẫu {asking.shopTypeLabel}?
          </b>
          <p>Bạn đã sửa số so với mẫu. Đổi loại gian hàng sẽ điền lại các ô phí theo mẫu {asking.shopTypeLabel}.</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" type="button" onClick={() => applyTemplate(asking)}>
              Điền theo {asking.shopTypeLabel}
            </Button>
            <Button size="sm" type="button" variant="outline" onClick={() => setAsking(null)}>
              Giữ số đã sửa
            </Button>
          </div>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-3">
        {[...FEE_PCT_KEYS, 'perItemFee' as const, 'returnFee' as const].map(field)}
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border bg-muted px-4 py-3 text-sm" aria-live="polite" data-testid="fee-total">
        <Calculator className="size-4 shrink-0" aria-hidden />
        <span>Tổng phí sàn</span>
        <b className="text-base tabular-nums">{feeTotalText(values)}</b>
        <span className="text-xs text-muted-foreground">trên giá bán, chưa gồm phí khi hàng hoàn</span>
      </div>

      <details className="group rounded-lg border px-4 py-3" open={Boolean(errors.roundStep || errors.roundEnding) || undefined}>
        <summary className="flex cursor-pointer list-none items-center gap-2 font-medium">
          <ChevronRight className="size-4 transition-transform group-open:rotate-90 motion-reduce:transition-none" aria-hidden />
          Làm tròn giá
          <span className="text-xs font-normal text-muted-foreground">
            · Bậc {values.roundStep || '—'} đ, đuôi {values.roundEnding || '—'} đ
          </span>
        </summary>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">{(['roundStep', 'roundEnding'] as const).map(field)}</div>
      </details>

      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Store className="size-3.5" aria-hidden />
        Bấm "Lưu và tiếp" là lưu ngay, không chờ hoàn tất thiết lập. Mỗi lần đổi số là một phiên bản cấu hình phí, có lịch sử ở
        Tài chính.
      </p>
    </form>
  );
}
