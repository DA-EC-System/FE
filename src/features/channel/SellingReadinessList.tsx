import { CircleCheck, CircleX, ExternalLink, RefreshCw, TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useRecheckReadiness } from '@/api/shops.api';
import { problemMessage } from '@/api/problemMessages';
import { useCan } from '@/hooks/usePermission';
import { PERMISSIONS } from '@/utils/permissions';
import type { Shop } from '@/types/shop';

/**
 * Mục "Sẵn sàng bán trên sàn" của một gian hàng (onboarding 09/12/2026, design onboarding-8-buoc.html màn s2): mỗi điều
 * kiện sàn kiểm một dòng, câu là `message` BE trả. Chưa đạt: "Mở Seller Center" (`fixUrl`) và "Kiểm tra lại"; không hỏi được
 * sàn: cảnh báo kèm "Kiểm tra lại", không chặn. Sàn chưa có API kiểm (`checks` rỗng, không lỗi) thì không hiện gì.
 */
export function SellingReadinessList({ shop }: { shop: Shop }) {
  const r = shop.sellingReadiness;
  const recheck = useRecheckReadiness(shop.id);
  const canRecheck = useCan()(PERMISSIONS.shopConnect);
  if (!r || (!r.checks.length && !r.error)) return null;

  const run = async () => {
    try {
      const fresh = await recheck.mutateAsync();
      const failed = fresh.sellingReadiness?.checks.filter((c) => !c.ok).length ?? 0;
      if (fresh.sellingReadiness?.error) toast.warning('Chưa kiểm được: sàn chưa trả lời. Thử lại sau ít phút.');
      else if (failed) toast.warning(`Còn ${failed} điều kiện chưa đạt trên sàn.`);
      else toast.success('Gian hàng đã đủ điều kiện bán trên sàn.');
    } catch (e) {
      toast.error(`Chưa kiểm lại được. ${problemMessage(e)}`);
    }
  };
  const recheckButton = canRecheck && (
    <Button size="sm" variant="outline" onClick={() => void run()} disabled={recheck.isPending}>
      <RefreshCw className={recheck.isPending ? 'animate-spin motion-reduce:animate-none' : undefined} />
      {recheck.isPending ? 'Đang kiểm tra...' : 'Kiểm tra lại'}
    </Button>
  );

  return (
    <div className="grid gap-1" data-testid="selling-readiness">
      <span className="text-sm font-semibold">Sẵn sàng bán trên sàn</span>
      <ul className="divide-y border-t" aria-live="polite">
        {r.checks.map((c) => (
          <li key={c.code} className="flex flex-wrap items-start gap-x-3 gap-y-2 py-2.5 text-sm" data-code={c.code} data-ok={c.ok}>
            {c.ok ? (
              <CircleCheck className="mt-0.5 size-4 shrink-0 text-success-text" aria-hidden />
            ) : (
              <CircleX className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
            )}
            <span className="min-w-0 flex-1">{c.message}</span>
            <span className="flex flex-wrap items-center gap-2">
              <Badge variant={c.ok ? 'success' : 'destructive'}>{c.ok ? 'Đạt' : 'Chưa đạt'}</Badge>
              {!c.ok && c.fixUrl && (
                <Button size="sm" variant="outline" asChild>
                  <a href={c.fixUrl} target="_blank" rel="noreferrer noopener">
                    <ExternalLink />
                    Mở Seller Center
                  </a>
                </Button>
              )}
              {!c.ok && recheckButton}
            </span>
          </li>
        ))}
        {r.error && (
          <li className="flex flex-wrap items-start gap-x-3 gap-y-2 py-2.5 text-sm" data-code="error">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning-text" aria-hidden />
            <span className="grid min-w-0 flex-1 gap-0.5">
              <span>Chưa kiểm được điều kiện bán trên sàn</span>
              <span className="text-muted-foreground">
                {r.error.message} Bạn vẫn đi tiếp được; Commerio kiểm lại khi hoàn tất thiết lập.
              </span>
            </span>
            <span className="flex flex-wrap items-center gap-2">
              <Badge variant="warning">Không kiểm được</Badge>
              {recheckButton}
            </span>
          </li>
        )}
      </ul>
    </div>
  );
}
