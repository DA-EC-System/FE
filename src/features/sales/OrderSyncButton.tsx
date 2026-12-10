import { RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { usePullOrder } from '@/api/shops.api';
import { problemCode, problemMessage } from '@/api/problemMessages';
import { useAuth } from '@/hooks/useAuth';
import { useCan } from '@/hooks/usePermission';
import { ROUTES } from '@/router/routes';
import { PERMISSIONS } from '@/utils/permissions';
import { cn } from '@/lib/utils';
import type { OrderShopRef, OrderSource } from '@/types/sales';

/**
 * Nút "Đồng bộ đơn" ở chi tiết đơn và chi tiết kiện (commerio-backend#611): kéo lại riêng đơn này từ sàn kèm kiện,
 * `POST /channel/orders/:id/pull`. Chỉ đơn từ sàn, người có `channel.shop.sync`; gian hàng mất kết nối thì toast có nút
 * mở gian hàng để kết nối lại.
 */
export function OrderSyncButton({ orderId, source, shop }: { orderId: string; source: OrderSource; shop: OrderShopRef | null }) {
  const can = useCan();
  const navigate = useNavigate();
  const { companyContext } = useAuth();
  const companyId = companyContext?.companyId ?? '';
  const pull = usePullOrder();
  if (source !== 'marketplace' || !can(PERMISSIONS.shopSync)) return null;

  const run = async () => {
    if (pull.isPending) return;
    try {
      const r = await pull.mutateAsync(orderId);
      toast.success(r.updated ? 'Đã cập nhật đơn theo sàn' : 'Đơn đã khớp với sàn, không có gì mới');
    } catch (err) {
      const openShop =
        problemCode(err) === 'shop_not_connected' && shop && can(PERMISSIONS.shopView)
          ? { label: 'Mở gian hàng', onClick: () => navigate(ROUTES.company.shop(companyId, shop.id)) }
          : undefined;
      toast.error(problemMessage(err), openShop ? { action: openShop } : undefined);
    }
  };
  return (
    <Button variant="outline" onClick={() => void run()} disabled={pull.isPending} title={pull.isPending ? 'Đang đồng bộ...' : undefined}>
      <RefreshCw className={cn(pull.isPending && 'animate-spin')} />
      Đồng bộ đơn
    </Button>
  );
}
