// D4.2–D4.4: tạo công ty giả riêng qua API công khai (e2e/be/congTyGia.ts), không cần seed SQL. Một register, một login.
// Dựng và xoá công ty ở beforeAll/afterAll như mọi spec BE thật: đặt trong thân test thì đăng ký, đăng nhập, xoá ăn vào
// 30 giây của test, chạy từ CI (xa staging) là hết giờ giữa chừng (nightly 07/12/2026).
import { expect, test } from '@playwright/test';
import { type CongTyGia, taoCongTyGia } from '../congTyGia';

test.describe.configure({ mode: 'serial' });

let cty: CongTyGia;

test.beforeAll(async ({ browser }) => {
  cty = await taoCongTyGia(browser, { ten: 'finance' });
});

test.afterAll(async () => {
  await cty?.dispose();
});

test('BE thật: cấu hình nháp → chạy thử → gửi → tự duyệt', async () => {
  const { page, companyId } = cty;
  await page.goto(`/c/${companyId}/finance/configs`);
  await page.getByRole('button', { name: 'Thêm phiên bản', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Loại cấu hình', { exact: true }).selectOption('min_margin');
  await dialog.getByLabel('Lãi tối thiểu trên giá vốn (%)', { exact: true }).fill('10');
  await dialog.getByRole('button', { name: 'Lưu nháp', exact: true }).click();
  await page.getByRole('button', { name: 'Tính thử', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Kết quả tính thử', exact: true })).toBeVisible();
  // Mỗi bước chờ trạng thái mới hiện rồi mới bấm bước sau: không bấm vào hộp thoại lúc trang còn vẽ lại sau lần ghi trước
  for (const [name, status] of [
    ['Gửi duyệt', 'pending_approval'],
    ['Duyệt', 'active'],
  ] as const) {
    await page.getByRole('button', { name, exact: true }).click();
    const hop = page.getByRole('alertdialog');
    await hop.getByRole('button', { name, exact: true }).click();
    await expect(hop).toBeHidden();
    await expect(page.locator(`[data-status=${status}]`).first()).toBeVisible();
  }
  // Nhãn hiện ở dòng phiên bản và ở lịch sử trạng thái.
  await expect(page.getByText('Tự duyệt', { exact: true }).first()).toBeVisible();
  await page.reload();
  await expect(page.locator('[data-status=active]').first()).toBeVisible();
});

test('BE thật: danh sách tiền của công ty mới rỗng, đúng hợp đồng', async () => {
  const { page, api, companyId } = cty;
  for (const path of ['payments', 'settlement-runs', 'bank-matching']) {
    const response = await api.get(`/api/v1/finance/${path}`);
    expect(response.status()).toBe(200);
    const body = await response.json();
    expect(body.items).toEqual([]);
    expect(body.total).toBe(0);
  }
  await page.goto(`/c/${companyId}/finance/settlements`);
  await expect(page.getByText('Chưa có trạng thái thanh toán', { exact: true })).toBeVisible();
});
