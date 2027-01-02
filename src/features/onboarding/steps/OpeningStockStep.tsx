import { useEffect, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Info, ListRestart, RotateCcw, ShieldCheck, TriangleAlert, UserRound } from 'lucide-react';
import { AlertMessage } from '@/components/common/AlertMessage';
import { PageSpinner } from '@/components/common/PageSpinner';
import { Button } from '@/components/ui/button';
import { useStockDoc, useStockDocs } from '@/api/inventory.api';
import { onboardingKey } from '@/api/onboarding.api';
import { useRestartOpeningStocktake, useShops } from '@/api/shops.api';
import { problemCode, problemMessage } from '@/api/problemMessages';
import { useCan } from '@/hooks/usePermission';
import { useAuthStore } from '@/stores/authStore';
import { PERMISSIONS } from '@/utils/permissions';
import { OpeningStockSheet } from '@/features/inventory/OpeningStockSheet';
import { canRedoStocktake, STOCKTAKE_STATUS_TEXT } from '@/features/channel/shopSchemas';
import type { WizardStep } from '../wizardState';
import { InviteWarehouseActions } from './InviteWarehouseButton';

/**
 * Bước 8 Tồn đầu kỳ (Thành duyệt 02/01/2027, design 01-ton-dau-ky.html; Documents/21 §18.6.2): bảng đếm của phiếu kiểm
 * kho đầu kỳ. CEO hoặc công ty một người tự đếm thì xác nhận một lần là ghi sổ; Nhân viên kho đếm thì gửi CEO duyệt.
 * `countOnly`: người xem chỉ có bước này (được mời để đếm, BE lọc bước theo quyền, mục 23). Phiếu bị từ chối, hoặc đã huỷ
 * (BE thôi trả `ref`) thì lập lại phiếu ngay tại bước (§18.6.11). `onOwnsAction`: nút ở chân wizard là của bước này.
 */
export function OpeningStockStep({
  step,
  companyName,
  countOnly,
  slot,
  onOwnsAction,
}: {
  step: WizardStep;
  companyName: string;
  countOnly: boolean;
  slot: HTMLElement | null;
  onOwnsAction: (owns: boolean) => void;
}) {
  const canSelfApprove = useAuthStore((s) => Boolean(s.companyContext?.canSelfApprove));
  const can = useCan();
  const openId = step.ref?.type === 'stock_document' ? step.ref.id : null;
  // Ghi sổ xong BE thôi trả `ref`: giữ phiếu vừa làm để hiện kết quả; tải lại trang thì tìm phiếu đầu kỳ đã ghi sổ
  const [lastId, setLastId] = useState(openId);
  if (openId && openId !== lastId) setLastId(openId);
  const posted = useStockDocs({ page: 1, pageSize: 20, type: 'stocktake', status: 'posted' }, { enabled: step.done && !openId && !lastId });
  const foundId = posted.data?.items.find((d) => d.kind === 'auto' && d.lineCount > 0)?.id ?? null;
  const docId = openId ?? (step.done ? (lastId ?? foundId) : null);
  const docQuery = useStockDoc(docId ?? undefined);
  const doc = docQuery.data;
  const status = doc?.status;

  // Nút Tiếp của wizard chỉ hiện khi đã ghi sổ; người được mời chỉ để đếm thì không còn bước nào để tiếp
  const owns = doc ? status !== 'posted' || countOnly : Boolean(docId);
  useEffect(() => {
    onOwnsAction(owns);
    return () => onOwnsAction(false);
  }, [owns, onOwnsAction]);

  if (!docId) {
    if (step.done && posted.isLoading) return <PageSpinner />;
    if (step.done) return <Note icon={<Info className="text-primary" />}>Phiếu kiểm kho đầu kỳ đã ghi sổ.</Note>;
    return (
      <Note icon={<Info className="text-primary" />}>
        <div className="grid justify-items-start gap-2">
          <span>
            Chưa có phiếu kiểm kho đầu kỳ đang mở. Phiếu được lập khi hoàn tất thiết lập gian hàng với lựa chọn kiểm kho trước khi đồng
            bộ; phiếu đã huỷ thì lập lại phiếu kiểm kho để đếm.
          </span>
          <RedoStocktake docId={null} />
        </div>
      </Note>
    );
  }

  if (docQuery.isError) {
    return (
      <div className="grid justify-items-start gap-4">
        <AlertMessage severity="error">{problemMessage(docQuery.error)}</AlertMessage>
        <Button variant="outline" disabled={docQuery.isFetching} onClick={() => void docQuery.refetch()}>
          <ListRestart />
          Tải lại phiếu
        </Button>
      </div>
    );
  }
  if (!doc) return <PageSpinner />;

  const approver = can(PERMISSIONS.stockDocApprove);
  const confirms = canSelfApprove && approver && can(PERMISSIONS.stockDocManage);
  let lead: ReactNode;
  if (status === 'rejected' || status === 'cancelled') {
    lead = (
      <Note icon={<TriangleAlert className="text-warning" />} tone="warning">
        <div className="grid justify-items-start gap-2">
          <span>
            Phiếu kiểm kho đầu kỳ {STOCKTAKE_STATUS_TEXT[status]}, không đi tiếp được. Lập lại phiếu kiểm kho để đếm lại; phiếu mới điền
            sẵn tồn hiện tại.
          </span>
          <RedoStocktake docId={docId} />
        </div>
      </Note>
    );
  } else if (status === 'pending') {
    lead = (
      <Note icon={<ShieldCheck className="text-primary" />}>
        {approver ? (
          <>
            <b className="font-semibold">Phiếu đã gửi duyệt.</b> Xem số đếm rồi Duyệt để ghi sổ, hoặc Từ chối để đếm lại.
            {can(PERMISSIONS.reorderManage) && ' Ngưỡng tồn đặt luôn được ở đây.'}
          </>
        ) : (
          <>
            <b className="font-semibold">Phiếu đã gửi duyệt, chờ CEO duyệt.</b> Tồn kho chỉ đổi khi phiếu được duyệt và ghi sổ.
          </>
        )}
      </Note>
    );
  } else if (countOnly) {
    lead = (
      <Note icon={<UserRound className="text-primary" />}>
        <b className="font-semibold">Bạn được mời để đếm tồn đầu kỳ cho {companyName}.</b> Nhập số đếm từng dòng rồi Gửi duyệt. CEO duyệt
        thì tồn mới ghi sổ và Commerio bắt đầu bán. Các bước trước CEO đã làm xong.
      </Note>
    );
  } else {
    lead = (
      <Note icon={<ShieldCheck className="text-primary" />}>
        <div className="grid gap-2">
          <p>
            {confirms ? (
              <>
                <b className="font-semibold">Đếm xong bấm Xác nhận tồn đầu kỳ là ghi sổ ngay, không phải gửi duyệt.</b> Nhân viên kho đếm
                thì gửi bạn duyệt.
              </>
            ) : (
              <>
                <b className="font-semibold">Bạn hoặc nhân viên kho đếm và gửi duyệt, CEO duyệt.</b> Người duyệt khác người gửi. Tồn kho chỉ
                đổi khi phiếu được duyệt và ghi sổ.
              </>
            )}
          </p>
          <InviteWarehouseActions label="Nhờ người khác đếm?" showRequests />
        </div>
      </Note>
    );
  }

  const intro = (
    <div className="grid gap-3">
      {!countOnly && (status === 'draft' || status === 'pending') && (
        <Note icon={<TriangleAlert className="text-warning" />} tone="warning">
          Trong lúc chờ phiếu ghi sổ, Commerio chưa cập nhật tồn lên sàn và chưa giữ hàng cho đơn. Sàn giữ số đang có.
        </Note>
      )}
      {lead}
    </div>
  );

  return <OpeningStockSheet doc={doc} intro={intro} slot={slot} countOnly={countOnly} />;
}

function restartMessage(error: unknown) {
  if (problemCode(error) === 'shop_not_active') return 'Gian hàng chưa hoạt động nên chưa lập lại phiếu được.';
  return problemMessage(error);
}

/**
 * "Lập lại phiếu kiểm kho" ngay trong bước 7 (POST /channel/shops/:id/opening-stocktake, như OpeningStocktakeBanner).
 * Gian hàng lấy từ danh sách: phiếu đúng `docId`, hoặc (`docId` null: phiếu đã huỷ, BE thôi trả ref) gian hàng có phiếu
 * bị từ chối/đã huỷ. Lập xong đọc lại onboarding để bước nhận phiếu mới.
 */
function RedoStocktake({ docId }: { docId: string | null }) {
  const can = useCan();
  const companyId = useAuthStore((s) => s.companyContext?.companyId ?? '');
  const qc = useQueryClient();
  const allowed = can(PERMISSIONS.shopConnect);
  const shops = useShops({ enabled: allowed });
  const restart = useRestartOpeningStocktake();
  if (!allowed) return <span className="text-muted-foreground">Nhờ người quản lý gian hàng lập lại phiếu kiểm kho.</span>;
  const shop = shops.data?.items.find((s) => {
    const st = s.openingStocktake;
    return st && canRedoStocktake(st.status) && (docId === null || st.documentId === docId);
  });
  if (!shop) return null;

  const onRestart = () =>
    restart.mutate(shop.id, {
      onSuccess: ({ stocktakeNumber }) => {
        toast.success(`Đã lập phiếu kiểm kho ${stocktakeNumber}`);
        void qc.invalidateQueries({ queryKey: onboardingKey(companyId) });
      },
      onError: (e) => toast.error(restartMessage(e)),
    });

  return (
    <Button size="sm" variant="outline" disabled={restart.isPending} onClick={onRestart}>
      <RotateCcw />
      Lập lại phiếu kiểm kho
    </Button>
  );
}

function Note({ icon, tone, children }: { icon: ReactNode; tone?: 'warning'; children: ReactNode }) {
  return (
    <div
      className={
        tone === 'warning'
          ? 'flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2.5 text-sm'
          : 'flex items-start gap-2 rounded-lg border bg-muted/40 px-3 py-2.5 text-sm'
      }
    >
      <span className="mt-0.5 shrink-0 [&>svg]:size-4" aria-hidden>
        {icon}
      </span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
