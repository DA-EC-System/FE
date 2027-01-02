import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, CircleCheck, LogOut, RefreshCw } from 'lucide-react';
import { AlertMessage } from '@/components/common/AlertMessage';
import { BrandLogo } from '@/components/common/BrandLogo';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useCompleteOnboarding, useOnboarding } from '@/api/onboarding.api';
import { useCompanyProfile } from '@/api/companySettings.api';
import { useActiveConfig, useQuickConfig } from '@/api/financeLifecycle.api';
import { useShop } from '@/api/shops.api';
import { getProblem } from '@/api/client';
import { problemMessage } from '@/api/problemMessages';
import { useAuth, useLogout } from '@/hooks/useAuth';
import { focusFirstInvalid } from '@/lib/formFocus';
import { ROUTES } from '@/router/routes';
import type { Onboarding } from '@/types/onboarding';
import { ProfileForm } from '@/features/company/CompanyProfilePage';
import { OptionalTodoList } from '@/features/company/OnboardingCard';
import { onboardingSteps, optionalSteps } from '@/features/company/onboardingSteps';
import { clearWelcome } from '@/features/company/welcomeFlow';
import { FeeConfigStep } from '@/features/finance/FeeConfigStep';
import { taxFormFrom, taxPayloads, type TaxFormErrors, type TaxFormValues } from '@/features/finance/feeForm';
import { TaxSection } from './steps/TaxSection';
import { ConnectStep } from './steps/ConnectStep';
import { OpeningStockStep } from './steps/OpeningStockStep';
import { InviteWarehouseActions } from './steps/InviteWarehouseButton';
import { ShopSetupWizardStep, type ShopSetupKey } from './steps/ShopSetupWizardStep';
import { WizardStepper } from './WizardStepper';
import {
  SHOP_SETUP_KEYS,
  WIZARD_STEP_LABELS,
  resolveView,
  viewAfter,
  viewBefore,
  wizardSteps,
  type WizardKey,
  type WizardStep,
  type WizardView,
} from './wizardState';

/** Câu dẫn dưới tiêu đề và lý do cạnh nút Tiếp khi bước chưa xong (design v2.html; WelcomePage FE#419) */
const STEP_TEXT: Record<WizardKey, { lead: string; why: string }> = {
  company_profile: {
    lead: 'Địa chỉ và tên tổ chức in trên phiếu nhập kho, phiếu trả NCC và các chứng từ khác. Loại hình và biểu thuế dùng để tính giá bán và lãi.',
    why: 'Nhập địa chỉ đăng ký, chọn loại hình và nhập biểu thuế để sang bước tiếp.',
  },
  connect_shop: {
    lead: 'Chọn sàn rồi đăng nhập tài khoản người bán trên trang của sàn để cho phép Commerio đọc sản phẩm, đơn, cập nhật tồn và giá.',
    why: 'Kết nối một gian hàng để sang bước tiếp.',
  },
  link_skus: {
    lead: 'Nối từng SKU đang bán trên sàn với biến thể (SKU kho) trong Commerio.',
    why: 'Hoàn tất thiết lập gian hàng để sang bước tiếp.',
  },
  assign_groups: {
    lead: 'Chọn danh mục cho các sản phẩm sẽ tạo từ SKU sàn.',
    why: 'Hoàn tất thiết lập gian hàng để sang bước tiếp.',
  },
  stock_sync: {
    lead: 'Chọn cách đưa tồn của Commerio lên sàn lần đầu.',
    why: 'Hoàn tất thiết lập gian hàng để sang bước tiếp.',
  },
  fee_config: {
    lead: 'Phí sàn thu trên mỗi đơn. Commerio dùng để tính giá bán và lãi, và cần có trước khi đăng sản phẩm lên sàn.',
    why: 'Lưu phí sàn để sang bước tiếp.',
  },
  order_cutoff: {
    lead: 'Commerio chưa lấy đơn và chưa cập nhật tồn lên sàn cho tới khi xong.',
    why: 'Hoàn tất thiết lập gian hàng để sang bước tiếp.',
  },
  opening_stock: {
    lead: 'Đếm số hàng đang có trong kho. Thời điểm đếm là mốc Commerio bắt đầu tính tồn và lấy đơn cho gian hàng đầu tiên.',
    why: 'Ghi sổ phiếu kiểm kho đầu kỳ để hoàn tất.',
  },
};

/** Bước tự đặt nút ở chân wizard */
const SLOT_KEYS: readonly WizardKey[] = [...SHOP_SETUP_KEYS, 'opening_stock'];

const PROFILE_FORM_ID = 'wizard-profile-form';
const FEE_FORM_ID = 'wizard-fee-form';

/**
 * Wizard thiết lập ban đầu `/c/:id/welcome?step=<key>` (US-CT-12, FE#468, Documents/21 mục 23). Khung riêng: logo,
 * tên công ty, Đăng xuất; không menu, không lối ra khi `mustWizard`. Bước và dấu tích đọc từ `GET /onboarding`; bước
 * đứng trên URL để tải lại vẫn ở đúng chỗ. Hết bước thì trang "Sẵn sàng bán" gọi `POST /onboarding/complete`.
 */
export function WelcomePage() {
  const navigate = useNavigate();
  const { companyContext } = useAuth();
  const companyId = companyContext?.companyId ?? '';
  const onboarding = useOnboarding({ refetchOnWindowFocus: true });
  const [params, setParams] = useSearchParams();
  const [busy, setBusy] = useState(false);
  // Chân wizard chừa một ô cho nút của bước thiết lập gian hàng (Tiếp, Hoàn tất) và bước Tồn đầu kỳ; `ownsAction` bật khi bước đang giữ nút
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [ownsAction, setOwnsAction] = useState(false);
  // Gian hàng vừa thiết lập: hoàn tất xong BE trả các bước gian hàng `ref: null`, wizard vẫn cần id để hiện tiến độ việc nền
  const [lastShopId, setLastShopId] = useState<string | null>(null);
  const home = ROUTES.company.root(companyId);
  // Vào /welcome không kèm ?step= mà đang ở Tồn đầu kỳ: ghi bước lên URL, để ghi sổ xong vẫn đứng lại xem kết quả
  const pinStep = onboarding.data && !params.get('step') && resolveView(onboarding.data, null) === 'opening_stock';
  useEffect(() => {
    if (pinStep) setParams({ step: 'opening_stock' }, { replace: true });
  }, [pinStep, setParams]);

  if (!companyContext) return null;
  const data = onboarding.data;

  if (onboarding.isPending) {
    return (
      <Frame companyName={companyContext.companyName}>
        <div className="grid gap-3" aria-busy="true">
          <span className="sr-only">Đang tải các bước thiết lập...</span>
          <Skeleton className="h-6 w-40" />
          <Skeleton className="h-9 w-2/3" />
          <Skeleton className="h-40 w-full" />
        </div>
      </Frame>
    );
  }
  if (!data) {
    return (
      <Frame companyName={companyContext.companyName}>
        <div className="grid gap-3" data-testid="welcome-load-error">
          <AlertMessage severity="error">
            <b className="font-semibold">Chưa tải được các bước thiết lập.</b> {problemMessage(onboarding.error)}
          </AlertMessage>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => void onboarding.refetch()} disabled={onboarding.isFetching}>
              <RefreshCw />
              Thử lại
            </Button>
            <LogoutButton variant="outline" />
          </div>
        </div>
      </Frame>
    );
  }

  const steps = wizardSteps(data);
  // Người không có bước bắt buộc nào và không bị ép (Sale): không có wizard (US-CT-12 ca 6)
  if (!steps.length && !data.mustWizard) return <Navigate to={home} replace />;

  const view = resolveView(data, params.get('step'));
  const go = (next: WizardView) => setParams({ step: next });
  const step = steps.find((s) => s.key === view);
  const back = viewBefore(data, view);
  const liveShopId = steps.find((s) => SHOP_SETUP_KEYS.includes(s.key) && s.ref?.type === 'shop')?.ref?.id ?? null;
  if (liveShopId && liveShopId !== lastShopId) setLastShopId(liveShopId);
  // Bước đã xong mà BE không còn trỏ gian hàng: dùng gian hàng vừa thiết lập (bước 6 ở lại hiện tiến độ, FE#468)
  const setupShopId = step?.ref?.type === 'shop' ? step.ref.id : step?.done ? lastShopId : null;
  // Bước Phí sàn (09/12/2026): gian hàng đang thiết lập theo `ref`; bước đã xong mà BE không còn trỏ thì không có form
  const feeShopId = step?.key === 'fee_config' && step.ref?.type === 'shop' ? step.ref.id : null;
  /** Xong bước: đọc lại tiến độ rồi sang bước kế (đọc trước để bước kế đã mở được) */
  const advance = async (key: WizardKey) => {
    const fresh = (await onboarding.refetch()).data ?? data;
    go(viewAfter(fresh, key));
  };

  return (
    <Frame
      companyName={companyContext.companyName}
      exitTo={data.mustWizard ? undefined : home}
      onExit={() => clearWelcome(companyId)}
      stepper={<WizardStepper steps={steps} view={view} onPick={go} />}
      footer={
        <>
          <Button variant="outline" disabled={!back || busy} onClick={() => back && go(back)}>
            <ArrowLeft />
            Quay lại
          </Button>
          <span className="ms-auto text-sm text-muted-foreground" data-testid="welcome-why" aria-live="polite">
            {step && !step.done && !ownsAction && !SHOP_SETUP_KEYS.includes(step.key) ? STEP_TEXT[step.key].why : ''}
          </span>
          {step && SLOT_KEYS.includes(step.key) && <span ref={setSlot} className="contents" />}
          {view === 'ready' ? (
            <CompleteButton
              data={data}
              onMissing={go}
              onDone={() => {
                clearWelcome(companyId);
                navigate(home, { replace: true });
              }}
            />
          ) : view === 'company_profile' ? (
            <Button type="submit" form={PROFILE_FORM_ID} disabled={busy}>
              {busy ? 'Đang lưu…' : 'Lưu và tiếp'}
              <ArrowRight />
            </Button>
          ) : view === 'fee_config' && feeShopId ? (
            <Button type="submit" form={FEE_FORM_ID} disabled={busy}>
              {busy ? 'Đang lưu…' : 'Lưu và tiếp'}
              <ArrowRight />
            </Button>
          ) : step && SLOT_KEYS.includes(step.key) && ownsAction ? null : (
            <Button disabled={!step?.done} onClick={() => step && go(viewAfter(data, step.key))}>
              Tiếp
              <ArrowRight />
            </Button>
          )}
        </>
      }
    >
      <div data-testid="welcome-step" data-step={view}>
        {view === 'ready' || !step ? (
          <ReadyScreen data={data} companyId={companyId} total={steps.length} />
        ) : (
          <StepBody step={step} total={steps.length}>
            {step.key === 'company_profile' && (
              <ProfileStep onBusyChange={setBusy} onSaved={() => void advance('company_profile')} />
            )}
            {step.key === 'connect_shop' && (
              <ConnectStep
                companyId={companyId}
                shopId={steps.find((s) => s.key === 'link_skus')?.ref?.id ?? null}
                onConnected={() => void advance('connect_shop')}
              />
            )}
            {SHOP_SETUP_KEYS.includes(step.key) && !setupShopId && !step.done && (
              <AlertMessage severity="warning">
                Chưa có gian hàng đang thiết lập. Quay lại bước Kết nối gian hàng để nối một gian hàng, hoặc tải lại trang.
              </AlertMessage>
            )}
            {setupShopId && SHOP_SETUP_KEYS.includes(step.key) && (
              <ShopSetupWizardStep
                shopId={setupShopId}
                stepKey={step.key as ShopSetupKey}
                slot={slot}
                onAdvance={advance}
                onGoStep={go}
                onOwnsAction={setOwnsAction}
                onRefresh={() => onboarding.refetch()}
              />
            )}
            {step.key === 'fee_config' &&
              (feeShopId ? (
                <FeeStep shopId={feeShopId} onBusyChange={setBusy} onSaved={() => void advance('fee_config')} />
              ) : step.done ? (
                <AlertMessage severity="success">Gian hàng đã có phí sàn đang áp dụng. Bấm Tiếp để sang bước sau.</AlertMessage>
              ) : (
                <AlertMessage severity="warning">
                  Chưa có gian hàng đang thiết lập. Quay lại bước Kết nối gian hàng để nối một gian hàng, hoặc tải lại trang.
                </AlertMessage>
              ))}
            {/* Bước 5 (FE#468): mời Nhân viên kho sớm để họ đếm ở bước Tồn đầu kỳ */}
            {step.key === 'stock_sync' && (
              <InviteWarehouseActions label="Nhờ người khác đếm tồn đầu kỳ ở bước sau?" className="mt-3" />
            )}
            {step.key === 'opening_stock' && (
              <OpeningStockStep
                step={step}
                companyName={companyContext.companyName}
                countOnly={steps.every((s) => s.key === 'opening_stock')}
                slot={slot}
                onOwnsAction={setOwnsAction}
              />
            )}
          </StepBody>
        )}
      </div>
    </Frame>
  );
}

/** Khung wizard: thanh trên (logo, tên công ty, Đăng xuất), thanh bước, thân, chân dính đáy */
function Frame({
  companyName,
  exitTo,
  onExit,
  stepper,
  footer,
  children,
}: {
  companyName: string;
  /** Chỉ khi không bị ép (`mustWizard = false`): lối về Tổng quan */
  exitTo?: string;
  onExit?: () => void;
  stepper?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="flex items-center gap-3 border-b bg-card px-4 py-3 sm:px-6">
        <BrandLogo size={28} />
        <span className="font-semibold">Commerio</span>
        <span className="hidden truncate text-sm text-muted-foreground sm:inline">{companyName}</span>
        <span className="ms-auto flex gap-2">
          {exitTo && (
            <Button variant="ghost" size="sm" asChild>
              <Link to={exitTo} onClick={onExit}>
                Về Tổng quan
              </Link>
            </Button>
          )}
          <LogoutButton variant="ghost" size="sm" />
        </span>
      </header>
      {stepper}
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6">
        <div className="rounded-xl border bg-card p-5 sm:p-6">{children}</div>
      </main>
      {footer && (
        <footer className="sticky bottom-0 z-40 border-t bg-card">
          <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-3 px-4 py-3 sm:px-6">{footer}</div>
        </footer>
      )}
    </div>
  );
}

/** Lối duy nhất rời wizard trước khi xong; đăng nhập lại thì về đúng bước */
function LogoutButton(props: { variant: 'ghost' | 'outline'; size?: 'sm' }) {
  const logout = useLogout();
  return (
    <Button {...props} onClick={() => void logout()}>
      <LogOut />
      Đăng xuất
    </Button>
  );
}

function StepBody({ step, total, children }: { step: WizardStep; total: number; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="grid gap-1">
        <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          Bước {step.index} trên {total}
        </span>
        <h1 className="text-xl font-semibold">{step.label}</h1>
        <p className="max-w-prose text-sm text-muted-foreground">{STEP_TEXT[step.key].lead}</p>
      </div>
      {/* Tồn đầu kỳ ghi sổ rồi không sửa được: bước tự hiện kết quả */}
      {step.done && step.key !== 'opening_stock' && (
        <AlertMessage severity="success">Bước này đã xong. Bấm Tiếp để sang bước sau, hoặc sửa lại nếu cần.</AlertMessage>
      )}
      {children}
    </div>
  );
}

/**
 * Bước 1: hồ sơ công ty kèm Thuế (onboarding 09/12/2026). "Lưu và tiếp" kiểm ô thuế trước, lưu hồ sơ, rồi lưu loại hình và
 * biểu thuế qua `POST /finance/configs/quick` (chỉ khi khác bản đang áp dụng, tránh sinh phiên bản mới mỗi lần bấm).
 */
function ProfileStep({ onSaved, onBusyChange }: { onSaved: () => void; onBusyChange: (busy: boolean) => void }) {
  const profile = useCompanyProfile();
  const regime = useActiveConfig('tax_regime');
  const rules = useActiveConfig('tax_rules');
  const quick = useQuickConfig();
  const [tax, setTax] = useState<TaxFormValues | null>(null);
  const [taxErrors, setTaxErrors] = useState<TaxFormErrors>({});
  const [taxFailure, setTaxFailure] = useState<string | null>(null);
  const [formBusy, setFormBusy] = useState(false);
  const currentRegime = regime.data?.items[0]?.payload ?? null;
  const currentRules = rules.data?.items[0]?.payload ?? null;

  useEffect(() => {
    if (tax || regime.isPending || rules.isPending) return;
    setTax(taxFormFrom(currentRegime, currentRules));
  }, [tax, regime.isPending, rules.isPending, currentRegime, currentRules]);
  useEffect(() => onBusyChange(formBusy || quick.isPending), [formBusy, quick.isPending, onBusyChange]);
  const onFormBusy = useCallback((b: boolean) => setFormBusy(b), []);

  if (profile.isPending || !tax) return <Skeleton className="h-64 w-full" />;
  if (profile.isError) return <AlertMessage severity="error">{problemMessage(profile.error)}</AlertMessage>;

  // Ô thuế sai thì không lưu cả hồ sơ; form hồ sơ gọi hàm này lúc bấm gửi rồi tự đưa tới ô lỗi đầu tiên của cả hai phần
  const checkTax = () => {
    const out = taxPayloads(tax, currentRules);
    setTaxErrors(out.ok ? {} : out.errors);
    return out.ok;
  };

  const saveTax = async () => {
    setTaxFailure(null);
    const out = taxPayloads(tax, currentRules);
    if (!out.ok) return setTaxErrors(out.errors);
    try {
      const results: Awaited<ReturnType<typeof quick.mutateAsync>>[] = [];
      if (currentRegime?.regime !== out.regime.regime) results.push(await quick.mutateAsync({ kind: 'tax_regime', payload: out.regime }));
      const r = currentRules ?? {};
      const sameRules =
        currentRules !== null &&
        (['vatPct', 'pitPct', 'outputVatPct'] as const).every((k) => r[k] === out.rules[k]) &&
        JSON.stringify(r.milestones ?? []) === JSON.stringify(out.rules.milestones);
      if (!sameRules) results.push(await quick.mutateAsync({ kind: 'tax_rules', payload: out.rules }));
      // Wizard không có bước duyệt (Thành 09/12/2026); BE vẫn có thể dừng ở chờ duyệt nếu người gọi không tự duyệt được
      if (results.some((c) => c.status !== 'active')) {
        setTaxFailure('Đã lưu nhưng cấu hình thuế đang chờ duyệt nên chưa áp dụng. Xem ở Tài chính › Cấu hình phí sàn và thuế.');
        focusFirstInvalid();
        return;
      }
      onSaved();
    } catch (e) {
      const p = getProblem(e);
      setTaxFailure(
        p?.code === 'config_pending' ? 'Đang có một bản cấu hình thuế chờ duyệt. Xem ở Tài chính › Cấu hình phí sàn và thuế.' : `Chưa lưu được thuế. ${problemMessage(e)}`,
      );
      focusFirstInvalid();
    }
  };

  return (
    <div className="grid gap-4">
      <ProfileForm
        profile={profile.data}
        onSaved={() => void saveTax()}
        formId={PROFILE_FORM_ID}
        hideActions
        onBusyChange={onFormBusy}
        validateExtra={checkTax}
      />
      {taxFailure && (
        <div data-form-error className="outline-none">
          <AlertMessage severity="error" alert>
            {taxFailure}
          </AlertMessage>
        </div>
      )}
      <TaxSection
        values={tax}
        errors={taxErrors}
        disabled={quick.isPending}
        onChange={(next, changed) => {
          setTax(next);
          if (taxErrors[changed] || changed === 'regime') setTaxErrors({});
        }}
      />
    </div>
  );
}

/** Bước Phí sàn trong wizard: đọc sàn của gian hàng đang thiết lập rồi dùng form chung `FeeConfigStep` */
function FeeStep({ shopId, onSaved, onBusyChange }: { shopId: string; onSaved: () => void; onBusyChange: (busy: boolean) => void }) {
  const shop = useShop(shopId);
  if (shop.isPending) return <Skeleton className="h-64 w-full" />;
  if (!shop.data) return <AlertMessage severity="error">{problemMessage(shop.error)}</AlertMessage>;
  return <FeeConfigStep shop={shop.data} formId={FEE_FORM_ID} onSaved={onSaved} onBusyChange={onBusyChange} />;
}

/** Xong hết bước bắt buộc của người xem: việc tuỳ chọn (chỉ nhãn, không lối ra) */
function ReadyScreen({ data, companyId, total }: { data: Onboarding; companyId: string; total: number }) {
  const optional = optionalSteps(onboardingSteps(data, companyId));
  // Không bị ép mà công ty chưa hoàn tất: phần còn lại (bước của người khác, hoặc nút hoàn tất) không phải của người xem
  const waiting = !data.mustWizard && data.completedAt === null;
  return (
    <div className="grid gap-4">
      <div className="grid justify-items-start gap-2">
        <Badge variant="success">
          <CircleCheck className="size-3.5" aria-hidden />
          Đã xong {total}/{total} bước bắt buộc
        </Badge>
        <h1 className="text-xl font-semibold">Sẵn sàng bán</h1>
        <p className="max-w-prose text-sm text-muted-foreground">
          {waiting
            ? data.next
              ? `Bạn đã xong phần của mình. Bước "${WIZARD_STEP_LABELS[data.next.key as WizardKey] ?? data.next.key}" do người có quyền trong công ty làm.`
              : 'Bạn đã xong phần của mình. Chờ CEO bấm hoàn tất thiết lập, sau đó Commerio bắt đầu lấy đơn và cập nhật tồn.'
            : 'Commerio đang lấy đơn và cập nhật tồn của gian hàng. Các việc dưới đây không bắt buộc, làm lúc nào cũng được ở Tổng quan.'}
        </p>
      </div>
      {optional.length > 0 && <OptionalTodoList steps={optional} className="rounded-lg border" readOnly />}
    </div>
  );
}

/**
 * "Vào Tổng quan": gọi `POST /onboarding/complete`. 409 `onboarding_incomplete` thì báo bước còn thiếu kèm nút tới
 * bước đó (luật "lỗi phải chỉ chỗ sửa"). Công ty còn bước của người khác (`next` khác null) thì không có nút.
 */
function CompleteButton({ data, onMissing, onDone }: { data: Onboarding; onMissing: (view: WizardView) => void; onDone: () => void }) {
  const complete = useCompleteOnboarding();
  const visible = new Set<WizardKey>(wizardSteps(data).map((s) => s.key));
  const [missing, setMissing] = useState<WizardKey[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Chỉ người được gọi POST /onboarding/complete: BE ép ở trang này (`mustWizard`), hoặc công ty đã hoàn tất (gọi lại trả 200)
  if (!data.mustWizard && data.completedAt === null) return null;
  const submit = async () => {
    setMissing(null);
    setError(null);
    // Công ty đã hoàn tất: không gọi lại (người thiếu quyền sẽ nhận 403), vào thẳng Tổng quan
    if (data.completedAt !== null) return onDone();
    try {
      await complete.mutateAsync();
      onDone();
    } catch (e) {
      const problem = getProblem(e);
      if (problem?.code === 'onboarding_incomplete' && problem.missing?.length) {
        setMissing(problem.missing.filter((k): k is WizardKey => k in WIZARD_STEP_LABELS));
        // Bước người xem không thấy (thiếu quyền) thì không có nút tới bước
      } else {
        setError(problemMessage(e));
      }
    }
  };
  return (
    <>
      {(missing || error) && (
        <div className="basis-full" role="alert" data-testid="complete-error">
          <AlertMessage severity="error">
            {error ?? (
              <>
                <b className="font-semibold">Còn bước chưa xong nên chưa vào Tổng quan được.</b>
                <ul className="mt-1 grid gap-1">
                  {missing!.map((k) => (
                    <li key={k}>
                      {WIZARD_STEP_LABELS[k]}.{' '}
                      {visible.has(k) ? (
                        <button type="button" className="font-medium text-primary underline-offset-4 hover:underline" onClick={() => onMissing(k)}>
                          Tới bước này
                        </button>
                      ) : (
                        'Bước này do người có quyền trong công ty làm.'
                      )}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </AlertMessage>
        </div>
      )}
      <Button onClick={() => void submit()} disabled={complete.isPending}>
        {complete.isPending ? 'Đang hoàn tất…' : 'Vào Tổng quan'}
        <ArrowRight />
      </Button>
    </>
  );
}
