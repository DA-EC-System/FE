import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { ColumnDef } from '@tanstack/react-table';
import { toast } from 'sonner';
import { ClipboardList, Loader2, Printer, RefreshCw, Truck } from 'lucide-react';
import { PageHeader } from '@/components/common/PageHeader';
import { AlertMessage } from '@/components/common/AlertMessage';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { DataTable } from '@/components/common/DataTable';
import { FilterBar, FilterSelect, SearchInput } from '@/components/common/FilterBar';
import { FlagChips } from '@/components/common/FlagChips';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useHandOver, usePackageQueue, usePickList, usePrintPackageDocuments } from '@/api/fulfillment.api';
import { useShopLabel, useShops } from '@/api/shops.api';
import { problemMessage } from '@/api/problemMessages';
import { useAuth } from '@/hooks/useAuth';
import { useCan } from '@/hooks/usePermission';
import { useUrlFilters } from '@/hooks/useUrlFilters';
import { usePageGuide } from '@/guides/usePageGuide';
import { cn } from '@/lib/utils';
import { ROUTES } from '@/router/routes';
import { PERMISSIONS } from '@/utils/permissions';
import { formatDateTime } from '@/utils/format';
import type { PackageSummary, PackageTab } from '@/types/fulfillment';
import type { OrderSource } from '@/types/sales';
import { SOURCE_LABELS, sourceLabel } from '@/features/sales/shared';
import { useSyncOrders } from '@/features/sales/useSyncOrders';
import { PACKAGE_FLAGS, PACKAGE_STATUS, PACKAGE_TABS, canPrintLabel, handoverFailureLabel, isHotPackage, openPurposeLabel, pendingDropTotal } from './shared';
import { PendingDropBadge } from './PendingDropBadge';
import { shopDisplayName } from '@/features/channel/shopList';

const PAGE_SIZES = [25, 50, 100];
const MAX_HANDOVER = 50;

/** Hàng đợi kiện theo bước làm việc của kho (sơ đồ D2): lấy hàng, đóng gói, bàn giao hàng loạt */
export function PackageQueuePage() {
  const navigate = useNavigate();
  const { companyContext } = useAuth();
  const companyId = companyContext?.companyId ?? '';
  const canViewShops = useCan()(PERMISSIONS.shopView);
  const f = useUrlFilters(PAGE_SIZES);
  const tabParam = f.params.get('tab') as PackageTab | null;
  const tab = PACKAGE_TABS.some((t) => t.value === tabParam) ? (tabParam as PackageTab) : 'reserved';
  const source = (f.params.get('source') ?? '') as OrderSource | '';
  const shopId = f.params.get('shopId') ?? '';

  const query = usePackageQueue({
    tab,
    page: f.page,
    pageSize: f.pageSize,
    search: f.q || undefined,
    source: source || undefined,
    shopId: shopId || undefined,
  });
  // Kho không có quyền xem gian hàng nên chỉ lọc theo kênh bán
  const shops = useShops({ enabled: canViewShops });
  const shopLabel = useShopLabel();
  const handOver = useHandOver();
  const sync = useSyncOrders(shopId);
  const { startTour } = usePageGuide('packages');

  const [selected, setSelected] = useState<Map<string, PackageSummary>>(new Map());
  const [failed, setFailed] = useState<Map<string, string>>(new Map());
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [showPick, setShowPick] = useState(false);
  const picking = tab === 'reserved';
  const handing = tab === 'awaiting_pickup';
  // In phiếu giao hàng hàng loạt ở Đã đóng gói và Chờ lấy hàng (§19.3)
  const printing = tab === 'packed' || handing;
  const selectable = picking || printing;
  const printDocs = usePrintPackageDocuments();
  const pickList = usePickList([...selected.keys()], picking && showPick);
  const items = useMemo(() => query.data?.items ?? [], [query.data]);
  const counts = query.data?.counts;
  const filtered = Boolean(f.q || source || shopId);
  const tooMany = printing && selected.size > MAX_HANDOVER;

  const toggle = (p: PackageSummary, on: boolean) =>
    setSelected((prev) => {
      const next = new Map(prev);
      if (on) next.set(p.id, p);
      else next.delete(p.id);
      return next;
    });
  const allOnPage = items.length > 0 && items.every((p) => selected.has(p.id));
  const toggleAll = (on: boolean) =>
    setSelected((prev) => {
      const next = new Map(prev);
      for (const p of items) {
        if (on) next.set(p.id, p);
        else next.delete(p.id);
      }
      return next;
    });

  const printSelected = async () => {
    // Chỉ in kiện sàn đã cấp vận đơn; báo trước, không gọi BE (commerio-backend#239 KH-B03)
    const missing = [...selected.values()].filter((p) => !canPrintLabel(p)).map((p) => p.code);
    if (missing.length) {
      toast.error(`Kiện ${missing.join(', ')} chưa có vận đơn trên sàn. Bỏ chọn rồi in lại.`);
      return;
    }
    try {
      await printDocs.mutateAsync({ ids: [...selected.keys()] });
    } catch (e) {
      toast.error(problemMessage(e));
    }
  };

  const submitHandOver = async () => {
    setFailed(new Map());
    try {
      const r = await handOver.mutateAsync([...selected.values()].map((p) => ({ id: p.id, version: p.version })));
      if (r.handedOver.length) toast.success(`Đã bàn giao ${r.handedOver.length} kiện`);
      setFailed(new Map(r.failed.map((x) => [x.packageId, handoverFailureLabel(x.code)])));
      // Giữ chọn kiện lỗi để xem lại
      setSelected((prev) => new Map([...prev].filter(([id]) => r.failed.some((x) => x.packageId === id))));
    } catch (e) {
      toast.error(problemMessage(e));
    } finally {
      setConfirmOpen(false);
    }
  };

  const columns = useMemo<ColumnDef<PackageSummary>[]>(() => {
    const cols: ColumnDef<PackageSummary>[] = [
      {
        id: 'code',
        header: 'Mã kiện',
        meta: { className: 'w-32' },
        cell: ({ row }) => (
          <div className="grid gap-1">
            <span className="font-mono font-medium">{row.original.code}</span>
            {failed.has(row.original.id) && <Badge variant="destructive">{failed.get(row.original.id)}</Badge>}
          </div>
        ),
      },
      { id: 'order', header: 'Mã đơn', meta: { className: 'w-28' }, cell: ({ row }) => row.original.order.code },
      { id: 'source', header: 'Kênh bán', meta: { className: 'w-40' }, cell: ({ row }) => sourceLabel(row.original, shopLabel) },
      { id: 'customer', header: 'Người mua', meta: { className: 'min-w-36' }, cell: ({ row }) => row.original.customerName ?? '—' },
      {
        id: 'totalQty',
        header: 'Số lượng',
        meta: { className: 'w-28 text-right' },
        cell: ({ row }) => (
          <div className="flex flex-wrap items-center justify-end gap-1">
            <PendingDropBadge qty={pendingDropTotal(row.original.lines)} />
            {row.original.totalQty}
          </div>
        ),
      },
      {
        id: 'status',
        header: 'Trạng thái',
        meta: { className: 'w-48' },
        cell: ({ row }) => {
          const purpose = openPurposeLabel(row.original);
          return (
            <div className="flex flex-wrap gap-1">
              <StatusBadge status={row.original.status} statuses={PACKAGE_STATUS} />
              <FlagChips flags={row.original.flags} meta={PACKAGE_FLAGS} />
              {row.original.selfDelivery && <Badge variant="outline">Shop tự giao</Badge>}
              {/* Vì sao kiện chờ mở lại, nhất là ở tab Cần mở lại kiện */}
              {purpose && (
                <p className="w-full text-xs text-muted-foreground" data-testid="open-purpose">
                  {purpose}
                </p>
              )}
            </div>
          );
        },
      },
      {
        id: 'shipBy',
        header: 'Hạn bàn giao',
        meta: { className: 'w-40' },
        cell: ({ row }) =>
          row.original.shipBy ? (
            <span className={cn(isHotPackage(row.original) && 'font-medium text-destructive')} data-hot={isHotPackage(row.original) || undefined}>
              {formatDateTime(row.original.shipBy)}
            </span>
          ) : (
            '—'
          ),
      },
    ];
    if (selectable) {
      cols.unshift({
        id: 'select',
        meta: { className: 'w-10' },
        header: () => <Checkbox aria-label="Chọn cả trang" checked={allOnPage} onCheckedChange={(v) => toggleAll(v === true)} />,
        cell: ({ row }) => (
          <Checkbox
            aria-label={`Chọn ${row.original.code}`}
            checked={selected.has(row.original.id)}
            onClick={(e) => e.stopPropagation()}
            onCheckedChange={(v) => toggle(row.original, v === true)}
          />
        ),
      });
    }
    return cols;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectable, selected, failed, allOnPage, items, shopLabel]);

  const syncButton = sync.canSync ? (
    <Button variant="outline" onClick={() => void sync.run()} disabled={Boolean(sync.reason)} title={sync.reason}>
      <RefreshCw className={cn(sync.syncing && 'animate-spin')} />
      {sync.label}
    </Button>
  ) : null;
  const tabAction = picking ? (
    <Button variant="outline" data-guide="package-actions" onClick={() => setShowPick((v) => !v)}>
      <ClipboardList />
      Danh sách lấy hàng{selected.size > 0 ? ` (${selected.size} kiện)` : ''}
    </Button>
  ) : printing ? (
    <div className="flex flex-wrap gap-2" data-guide="package-actions">
      <Button variant="outline" disabled={selected.size === 0 || tooMany || printDocs.isPending} onClick={printSelected}>
        <Printer />
        In phiếu giao hàng{selected.size > 0 ? ` (${selected.size})` : ''}
      </Button>
      {handing && (
        <Button disabled={selected.size === 0 || tooMany} onClick={() => setConfirmOpen(true)}>
          <Truck />
          Bàn giao ĐVVC{selected.size > 0 ? ` (${selected.size})` : ''}
        </Button>
      )}
    </div>
  ) : null;
  const action =
    syncButton || tabAction ? (
      <div className="flex flex-wrap gap-2">
        {syncButton}
        {tabAction}
      </div>
    ) : undefined;

  return (
    <div>
      <PageHeader
        title="Kiện hàng"
        subtitle="Lấy hàng, đóng gói, bàn giao ĐVVC và theo dõi giao theo từng kiện."
        help="Chọn kiện ở Chờ đóng gói để in danh sách lấy hàng, bấm một kiện để vào đóng gói. Hạn bàn giao chữ đỏ là kiện đã quá hạn hoặc còn dưới 24 giờ."
        onTour={startTour}
        action={action}
      />
      <Tabs
        value={tab}
        onValueChange={(v) => {
          setSelected(new Map());
          setFailed(new Map());
          setShowPick(false);
          f.update({ tab: v === 'reserved' ? undefined : v, page: undefined });
        }}
      >
        <div className="mb-2 overflow-x-auto">
          <TabsList data-guide="package-tabs">
            {PACKAGE_TABS.map((t) => (
              <TabsTrigger key={t.value} value={t.value}>
                {t.label}
                {counts && (
                  <Badge variant="secondary" className="ms-1">
                    {counts[t.value]}
                  </Badge>
                )}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
      </Tabs>
      {tooMany && (
        <AlertMessage severity="warning" className="mb-4">
          Mỗi lần {handing ? 'bàn giao hoặc in' : 'in'} tối đa {MAX_HANDOVER} kiện
        </AlertMessage>
      )}
      {failed.size > 0 && (
        <AlertMessage severity="warning" className="mb-4" onClose={() => setFailed(new Map())}>
          {failed.size} kiện chưa bàn giao được, xem lý do ở từng kiện
        </AlertMessage>
      )}
      {query.isError && (
        <AlertMessage severity="error" className="mb-4">
          {problemMessage(query.error)}
        </AlertMessage>
      )}
      {picking && showPick && (
        <Card className="print-area mb-4">
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle>
              Danh sách lấy hàng · {pickList.data ? `${pickList.data.packageCount} kiện${selected.size > 0 ? ' đã chọn' : ''}` : selected.size > 0 ? `${selected.size} kiện đã chọn` : 'kiện chờ đóng gói'}
            </CardTitle>
            <Button variant="outline" size="sm" onClick={() => window.print()}>
              <Printer />
              In
            </Button>
          </CardHeader>
          <CardContent>
            {pickList.isError && <AlertMessage severity="error">{problemMessage(pickList.error)}</AlertMessage>}
            {pickList.data?.truncated && <p className="mb-2 text-sm text-muted-foreground">Danh sách chỉ gồm 500 kiện đầu tiên.</p>}
            <Table data-testid="pick-list">
              <TableHeader>
                <TableRow>
                  <TableHead className="w-36">SKU</TableHead>
                  <TableHead>Sản phẩm</TableHead>
                  <TableHead>Thuộc tính biến thể</TableHead>
                  <TableHead className="w-24 text-right">Số lượng</TableHead>
                  <TableHead className="w-20 text-right">Số kiện</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pickList.isLoading && (
                  <TableRow>
                    <TableCell colSpan={5} className="text-center text-muted-foreground" data-testid="pick-list-loading">
                      <Loader2 className="me-2 inline size-4 animate-spin" />
                      Đang tổng hợp danh sách lấy hàng…
                    </TableCell>
                  </TableRow>
                )}
                {(pickList.data?.items ?? []).map((l) => (
                  <TableRow key={l.variantId ?? `${l.untracked ? 'untracked' : 'sku'}:${l.sku}`} data-row-id={l.sku}>
                    <TableCell className="font-medium">{l.sku}</TableCell>
                    <TableCell className="whitespace-normal">
                      {l.productName}
                      {l.untracked ? (
                        <Badge variant="secondary" className="ms-2">
                          Không quản lý tồn
                        </Badge>
                      ) : (
                        !l.variantId && (
                          <Badge variant="destructive" className="ms-2">
                            Chưa liên kết SKU
                          </Badge>
                        )
                      )}
                    </TableCell>
                    <TableCell>{l.attributesLabel || '—'}</TableCell>
                    <TableCell className="text-right">{l.quantity}</TableCell>
                    <TableCell className="text-right">{l.packageCount}</TableCell>
                  </TableRow>
                ))}
                {pickList.data?.items.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={5} className="text-center text-muted-foreground">
                      Không có kiện cần lấy hàng
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
      <Card className="gap-0 py-0" data-guide="package-list">
        <FilterBar>
          <SearchInput value={f.searchInput} onChange={f.setSearchInput} placeholder="Tìm mã kiện, mã đơn, tên người mua" />
          <FilterSelect
            label="Kênh bán"
            value={source}
            onChange={(v) => f.update({ source: v, shopId: v === 'marketplace' ? shopId : undefined, page: undefined })}
            options={(Object.keys(SOURCE_LABELS) as OrderSource[]).map((s) => ({ value: s, label: SOURCE_LABELS[s] }))}
          />
          {canViewShops && (
            <FilterSelect loading={shops.isLoading}
              label="Gian hàng"
              value={shopId}
              onChange={f.setFilter('shopId')}
              options={(shops.data?.items ?? []).map((s) => ({ value: s.id, label: shopDisplayName(s) }))}
            />
          )}
        </FilterBar>
        <DataTable
          columns={columns}
          data={items}
          getRowId={(r) => r.id}
          loading={query.isLoading}
          fetching={query.isFetching}
          onRowClick={(p) => navigate(ROUTES.company.package(companyId, p.id))}
          empty={filtered ? 'Không tìm thấy kiện phù hợp' : 'Không có kiện nào'}
          pagination={{
            page: f.page,
            pageSize: f.pageSize,
            total: query.data?.total ?? 0,
            pageSizes: PAGE_SIZES,
            onChange: f.onPageChange,
          }}
        />
      </Card>
      <ConfirmDialog
        open={confirmOpen}
        title="Bàn giao cho ĐVVC"
        message={`Bàn giao ${selected.size} kiện cho đơn vị vận chuyển. Hàng rời kho, tồn kho giảm theo từng kiện.`}
        confirmLabel="Bàn giao ĐVVC"
        loading={handOver.isPending}
        onConfirm={submitHandOver}
        onClose={() => setConfirmOpen(false)}
      />
    </div>
  );
}
