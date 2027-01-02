// P2 · Bảng kiểm đếm phiếu nhập kho kiểu Excel trên BE thật: SL đạt tự tính, Thiếu so với phiếu giao, Kiểm sau khoá ô
// Trả ngay, kéo chép lý do. API vẫn nhận bốn số cũ. Một công ty giả riêng (e2e/be/congTyGia.ts).
import { type Page, expect, test } from '@playwright/test';
import { type CongTyGia, taoCongTyGia } from '../congTyGia';

test.describe.configure({ mode: 'serial' });

interface Receipt {
  id: string;
  status: string;
  lines: { announced: number; accepted: number; defectKept: number; returnedOnSpot: number; reason: string }[];
}

let cty: CongTyGia;
let page: Page;
let receiptId: string;

const goi = async <T>(path: string, data: object, status = 200): Promise<T> => {
  const res = await cty.api.post(`/api/v1${path}`, { data });
  expect(res.status(), await res.text()).toBe(status);
  return (await res.json()) as T;
};
const doc = async (): Promise<Receipt> => (await (await cty.api.get(`/api/v1/purchasing/goods-receipts/${receiptId}`)).json()) as Receipt;
const so = (r: Receipt) => r.lines.map((l) => [l.announced, l.accepted, l.defectKept, l.returnedOnSpot, l.reason]);

const o = (i: number, col: string) => page.getByTestId('receipt-lines').locator('tbody tr[data-row-id]').nth(i).locator(`[data-col-id="${col}"]`);
const go = async (i: number, col: string, text: string) => {
  await o(i, col).dblclick();
  await page.locator('[data-grid-editor]').fill(text);
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-grid-editor]')).toHaveCount(0);
};
const nut = (name: string) => page.getByRole('button', { name, exact: true });

test.beforeAll(async ({ browser }) => {
  cty = await taoCongTyGia(browser, { ten: 'phieu-nhap' });
  page = cty.page;
  const group = await goi<{ id: string }>('/catalog/groups', { name: 'Áo phiếu nhập giả' }, 201);
  const lines = [];
  for (const [i, quantity] of [22, 20, 15].entries()) {
    const p = await goi<{ variants: { id: string }[] }>(
      '/catalog/products',
      { name: `Áo kiểm thử phiếu nhập kho mẫu số ${i + 1}`, groupId: group.id, axes: [], variants: [{ options: [] }] },
      201,
    );
    lines.push({ variantId: p.variants[0]!.id, quantity, unitCost: 50000 });
  }
  const { id: supplierId } = await goi<{ id: string }>('/purchasing/suppliers', { name: 'NCC phiếu nhập giả' }, 201);
  type Req = { id: string; version: number };
  let req = await goi<Req>('/purchasing/requests', { supplierId, note: '', lines }, 201);
  req = await goi<Req>(`/purchasing/requests/${req.id}/submit`, { version: req.version });
  req = await goi<Req>(`/purchasing/requests/${req.id}/approve`, { version: req.version });
  await goi<Req>(`/purchasing/requests/${req.id}/order`, { version: req.version, expectedDeliveryDate: '2030-01-15' });
  ({ id: receiptId } = await goi<Receipt>('/purchasing/goods-receipts', { requestId: req.id, deliveryMode: 'waiting', note: '' }, 201));
});

test.afterAll(async () => {
  await cty?.dispose();
});

test('SL đạt tự tính theo hàng lỗi; giao dư sửa bằng một nút; Kiểm sau chuyển trả ngay sang giữ lại', async () => {
  await page.goto(`/c/${cty.companyId}/purchasing/receipts/${receiptId}`);
  await expect(o(0, 'accepted')).toHaveText('22');

  await go(0, 'defect', '7');
  await go(0, 'returnedOnSpot', '6');
  await expect(o(0, 'kept')).toHaveText('1');
  await expect(o(0, 'accepted')).toHaveText('15');
  await expect(o(0, 'short')).toHaveText('0');

  await go(1, 'announced', '25');
  await o(1, 'announced').click();
  await nut('Sửa thành 20').click();
  await expect(o(1, 'announced')).toHaveText('20');

  await page.getByRole('radio', { name: /Kiểm sau/ }).click();
  await expect(page.getByText('Đã chuyển 6 hàng trả ngay sang Giữ lại')).toBeVisible();
  await expect(o(0, 'kept')).toHaveText('7');
  await page.getByRole('radio', { name: 'Kiểm cùng người giao' }).click();
  await expect(o(0, 'returnedOnSpot')).toHaveText('6');
});

test('giao một phần không tính là thiếu; đếm thiếu thì phải ghi lý do; lưu và mở lại đúng số', async () => {
  await go(1, 'announced', '12');
  await expect(page.getByTestId('receipt-later')).toContainText('NCC còn giao sau: 8');
  await expect(o(1, 'short')).toHaveText('0');
  await go(1, 'accepted', '10');
  await expect(o(1, 'short')).toHaveText('2');

  await nut('Nhập kho, báo thiếu').click();
  await expect(page.getByText('Chưa nhập kho được: 2 dòng chưa đúng.')).toBeVisible();
  await expect(o(0, 'reason')).toBeFocused();

  await go(0, 'reason', 'Hàng lỗi và thiếu ở thùng 2');
  await o(0, 'reason').click();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Control+d');
  await expect(o(1, 'reason')).toHaveText('Hàng lỗi và thiếu ở thùng 2');

  const luu = page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().endsWith(`/goods-receipts/${receiptId}`));
  await nut('Lưu').click();
  expect((await luu).status()).toBe(200);
  const lyDo = 'Hàng lỗi và thiếu ở thùng 2';
  expect(so(await doc())).toEqual([
    [22, 15, 1, 6, lyDo],
    [12, 10, 0, 0, lyDo],
    [15, 15, 0, 0, ''],
  ]);
  await page.reload();
  await expect(o(0, 'defect')).toHaveText('7');
  await expect(o(1, 'accepted')).toHaveText('10');
});

test('nhập kho, báo thiếu: hộp xác nhận tóm tắt đúng, phiếu sang Thiếu hàng', async () => {
  await nut('Nhập kho, báo thiếu').click();
  const hop = page.getByRole('alertdialog');
  await expect(hop.locator('dd')).toHaveText(['40', '1', '6', '2']);
  await hop.getByRole('button', { name: 'Nhập kho, báo thiếu', exact: true }).click();
  await expect.poll(async () => (await doc()).status).toBe('short');
  await expect(page.getByText('Phiếu đã nhập kho, chỉ xem.')).toBeVisible();
  await expect(o(1, 'short')).toHaveText('2');
});
