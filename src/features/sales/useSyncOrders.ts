import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { useShops, useSyncShop } from '@/api/shops.api';
import { problemMessage } from '@/api/problemMessages';
import { useCan } from '@/hooks/usePermission';
import { PERMISSIONS } from '@/utils/permissions';
import { shopDisplayName } from '@/features/channel/shopList';

/**
 * Nút "Đồng bộ đơn" ở danh sách đơn và danh sách kiện (Documents/21 "Lấy đơn", commerio-backend#611): kéo đơn ngay của
 * gian hàng đang lọc, không lọc thì mọi gian hàng đang hoạt động. `reason` khác undefined thì khoá nút, hiện ở title.
 */
export function useSyncOrders(shopId: string) {
  const can = useCan();
  const canSync = can(PERMISSIONS.shopView) && can(PERMISSIONS.shopSync);
  const shopsQuery = useShops({ enabled: canSync });
  const syncMut = useSyncShop();
  const [syncing, setSyncing] = useState(false);
  // Khoá bấm đúp (FE#247): lần bấm thứ hai tới trước khi React vẽ nút khoá thì không chạy gì
  const syncingRef = useRef(false);

  const targets = (shopsQuery.data?.items ?? []).filter((s) => s.status === 'active' && (!shopId || s.id === shopId));
  const run = async () => {
    if (syncingRef.current) return;
    syncingRef.current = true;
    setSyncing(true);
    let results: PromiseSettledResult<Awaited<ReturnType<typeof syncMut.mutateAsync>>>[];
    try {
      results = await Promise.allSettled(targets.map((s) => syncMut.mutateAsync(s.id)));
    } finally {
      syncingRef.current = false;
      setSyncing(false);
    }
    let created = 0;
    let updated = 0;
    const failed: { name: string; error: unknown }[] = [];
    results.forEach((r, i) => {
      if (r.status === 'fulfilled') {
        created += r.value.created;
        updated += r.value.updated;
      } else failed.push({ name: shopDisplayName(targets[i]), error: r.reason });
    });
    const ok = results.length - failed.length;
    if (ok > 0) toast.success(`Đã đồng bộ ${ok} gian hàng: ${created} đơn mới, ${updated} đơn cập nhật`);
    if (failed.length === 1) toast.error(`${failed[0].name}: ${problemMessage(failed[0].error)}`);
    else if (failed.length > 1) toast.error(`Không đồng bộ được ${failed.map((x) => x.name).join(', ')}`);
  };
  const reason = syncing
    ? 'Đang đồng bộ...'
    : shopsQuery.isLoading
      ? 'Đang tải danh sách gian hàng...'
      : targets.length === 0
        ? 'Chưa có gian hàng nào đang kết nối'
        : undefined;
  const label = shopId ? 'Đồng bộ đơn gian hàng này' : 'Đồng bộ đơn';
  return { canSync, syncing, reason, run, label };
}
