// P2 · Tạo sản phẩm xong chuyển sang trang sửa của đúng sản phẩm đó (FE#463): URL /catalog/products/:id, chỉ một
// toast, tiêu đề được focus, khung "Đã tạo sản phẩm · Tiếp theo" hiện tới khi đóng. Kèm redirect /catalog/products → /catalog
// (FE#464). Một công ty giả riêng (e2e/be/congTyGia.ts), danh mục dựng qua API công khai.
import { type Page, expect, test } from '@playwright/test';
import { type CongTyGia, taoCongTyGia } from '../congTyGia';

test.describe.configure({ mode: 'serial' });

let cty: CongTyGia;
let page: Page;
const tenDanhMuc = 'Mũ kiểm thử';
const tenSanPham = 'Mũ lưỡi trai kiểm thử chuyển trang';

test.beforeAll(async ({ browser }) => {
  cty = await taoCongTyGia(browser, { ten: 'tao-sp' });
  page = cty.page;
  const res = await cty.api.post('/api/v1/catalog/groups', { data: { name: tenDanhMuc } });
  expect(res.status(), await res.text()).toBe(201);
});

test.afterAll(async () => {
  await cty?.dispose();
});

test('tạo sản phẩm: chuyển sang trang sửa, một toast, gợi ý nhập hàng, khung Tiếp theo', async () => {
  await page.goto(`/c/${cty.companyId}/catalog/products/new`);
  // Tên tối thiểu 25 ký tự: bộ đếm gắn với ô qua aria-describedby; bấm tạo khi tên ngắn thì lỗi cũng gắn với ô (không dùng role=alert để khỏi đọc lại sau mỗi phím)
  const oTen = page.getByLabel('Tên sản phẩm');
  await oTen.fill('Mũ ngắn');
  await expect(oTen).toHaveAccessibleDescription(/7\/200 · tối thiểu 25/);
  await page.getByRole('button', { name: 'Tạo sản phẩm', exact: true }).click();
  await expect(oTen).toHaveAccessibleDescription(/Tên sản phẩm cần ít nhất 25 ký tự \(hiện 7\)/);
  await oTen.fill(tenSanPham);
  await page.getByRole('combobox', { name: 'Danh mục sản phẩm' }).click();
  await page.getByPlaceholder('Gõ để tìm hoặc tạo danh mục…').fill(tenDanhMuc);
  await page.getByRole('option', { name: tenDanhMuc, exact: true }).click();

  const post = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1/catalog/products');
  await page.getByRole('button', { name: 'Tạo sản phẩm', exact: true }).click();
  const res = await post;
  expect(res.status(), await res.text()).toBe(201);
  const { id } = (await res.json()) as { id: string };

  await expect(page).toHaveURL(new RegExp(`/catalog/products/${id}\\?created=1$`));
  const next = page.getByTestId('created-next-steps');
  await expect(next).toBeVisible();
  // Gợi ý nhập hàng hiện một lần ngay sau khi tạo; Để sau thì còn nút Nhập hàng trong khung, con trỏ về nút đó
  const nhapHang = page.getByRole('dialog', { name: 'Sản phẩm mới chưa có hàng' });
  await expect(nhapHang).toBeVisible();
  await nhapHang.getByRole('button', { name: 'Để sau', exact: true }).click();
  await expect(nhapHang).toHaveCount(0);
  await expect(next.getByRole('button', { name: 'Nhập hàng', exact: true })).toBeFocused();
  await expect(next.getByRole('heading', { name: 'Đã tạo sản phẩm · Tiếp theo' })).toBeVisible();
  // Form giữ nguyên instance, tên đã lưu hiện ngay
  await expect(page.getByLabel('Tên sản phẩm')).toHaveValue(tenSanPham);
  // Chỉ một toast, hiện sau khi xong
  const toasts = page.locator('[data-sonner-toast]');
  await expect(toasts.filter({ hasText: `Đã tạo ${tenSanPham}` })).toHaveCount(1);
  await expect(toasts).toHaveCount(1);
  // Bước đăng sản phẩm có trong khung
  await expect(next.getByText('Đăng sản phẩm').first()).toBeVisible();
});

test('F5 thì khung còn nhưng không cuộn, không focus lại tiêu đề, không hiện lại gợi ý nhập hàng; breadcrumb không đọc dấu "/"', async () => {
  await page.getByLabel('Tên sản phẩm').focus();
  await page.reload();
  await expect(page.getByTestId('created-next-steps')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByLabel('Tên sản phẩm')).toHaveValue(tenSanPham);
  await expect(page.getByRole('heading', { level: 1 })).not.toBeFocused();
  // Dấu "/" vẽ bằng ::before có alt rỗng: không nằm trong cây truy cập
  const snap = await page.getByRole('navigation', { name: 'Vị trí' }).ariaSnapshot();
  const names = snap
    .split('\n')
    .filter((l) => !l.trim().startsWith('- /url:'))
    .join(' ');
  expect(names).toContain(tenSanPham);
  expect(names).not.toContain('/');
});

test('từ trang sản phẩm mở /new, gõ dở rồi Back: trang sản phẩm không dùng lại form /new', async () => {
  const url = page.url();
  await page.keyboard.press('Control+k');
  await page.getByRole('dialog').getByPlaceholder(/./).fill('Thêm sản phẩm');
  await page.getByRole('option', { name: /Thêm sản phẩm/ }).first().click();
  await expect(page).toHaveURL(/\/catalog\/products\/new$/);
  await page.getByLabel('Ngưỡng tồn (áp cho mọi biến thể)').fill('5');
  await page.goBack();
  await expect(page).toHaveURL(url);
  await expect(page.getByLabel('Tên sản phẩm')).toHaveValue(tenSanPham);
  await expect(page.getByLabel('Ngưỡng tồn (áp cho mọi biến thể)')).not.toHaveValue('5');
  await expect(page.getByRole('heading', { level: 1 })).not.toBeFocused();
});

test('đóng khung Tiếp theo: bỏ ?created=1, tải lại không hiện lại', async () => {
  await page.getByRole('button', { name: 'Đóng hướng dẫn tiếp theo' }).click();
  await expect(page.getByTestId('created-next-steps')).toHaveCount(0);
  await expect(page).not.toHaveURL(/created=1/);
  await page.reload();
  await expect(page.getByLabel('Tên sản phẩm')).toHaveValue(tenSanPham);
  await expect(page.getByTestId('created-next-steps')).toHaveCount(0);
});

test('gõ /catalog/products thì về danh sách /catalog', async () => {
  await page.goto(`/c/${cty.companyId}/catalog/products`);
  await expect(page).toHaveURL(new RegExp(`/c/${cty.companyId}/catalog$`));
  await expect(page.getByText(tenSanPham)).toBeVisible();
});
