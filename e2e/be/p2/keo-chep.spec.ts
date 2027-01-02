// P2 · Kéo góc ô để chép, dán, hoàn tác như Excel (FE#523) trên BE thật: bảng biến thể lúc tạo sản phẩm, trang sản phẩm,
// Sửa hàng loạt, dòng đề nghị nhập hàng. Sau mỗi bước đọc lại số qua API. Một công ty giả riêng (e2e/be/congTyGia.ts).
import { type Locator, type Page, expect, test } from '@playwright/test';
import { type CongTyGia, taoCongTyGia } from '../congTyGia';

test.describe.configure({ mode: 'serial' });

interface Variant {
  id: string;
  sku: string;
  targetNetPrice: number | null;
  weightG: number | null;
  lengthMm: number | null;
  widthMm: number | null;
  heightMm: number | null;
  minQty?: number | null;
}

let cty: CongTyGia;
let page: Page;
let productId: string;
let ids: string[];
const danhMuc = 'Áo kéo chép';
const mau = ['Đen', 'Trắng', 'Đỏ', 'Xanh'];

const variants = async (): Promise<Variant[]> => {
  const res = await cty.api.get(`/api/v1/catalog/products/${productId}`);
  expect(res.status(), await res.text()).toBe(200);
  const all = ((await res.json()) as { variants: Variant[] }).variants;
  return ids ? ids.map((id) => all.find((v) => v.id === id)!) : all;
};
const cot = async (key: keyof Variant) => (await variants()).map((v) => v[key]);

/** Kéo ô vuông ở góc ô nguồn tới giữa ô đích */
const keo = async (handle: Locator, toi: Locator) => {
  // Đưa ô nguồn ra giữa màn hình để ô đích vài dòng dưới cũng nhìn thấy: thả chuột ngoài màn hình thì bảng dừng ở dòng cuối còn thấy
  await handle.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const a = (await handle.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  const b = (await toi.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 6 });
  await page.mouse.up();
};
const goc = () => page.locator('[role=grid] [data-fill-handle]');
const o = (rowId: string, col: string) => page.locator(`tr[data-row-id="${rowId}"] [data-col-id="${col}"]`);
const moKhoa = async () => {
  const khoa = page.getByRole('button', { name: 'Khoá sửa', exact: true });
  if ((await khoa.getAttribute('aria-pressed')) === 'true') await khoa.click();
  await expect(khoa).toHaveAttribute('aria-pressed', 'false');
};
const suaO = async (cell: Locator, text: string) => {
  await cell.click();
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-grid-editor]')).toHaveCount(0);
};
const toast = (text: string | RegExp) => page.locator('[data-sonner-toast]').filter({ hasText: text });

test.beforeAll(async ({ browser }) => {
  cty = await taoCongTyGia(browser, { ten: 'keo-chep' });
  page = cty.page;
  const res = await cty.api.post('/api/v1/catalog/groups', { data: { name: danhMuc } });
  expect(res.status(), await res.text()).toBe(201);
});

test.afterAll(async () => {
  await cty?.dispose();
});

test('tạo sản phẩm: kéo giá, Ctrl+D cân nặng, dán một cột chiều dài; BE lưu đúng, cm đổi sang mm', async () => {
  await page.goto(`/c/${cty.companyId}/catalog/products/new`);
  await page.getByLabel('Tên sản phẩm').fill('Áo thun kiểm thử kéo chép như Excel');
  await page.getByRole('combobox', { name: 'Danh mục sản phẩm' }).click();
  await page.getByPlaceholder('Gõ để tìm hoặc tạo danh mục…').fill(danhMuc);
  await page.getByRole('option', { name: danhMuc, exact: true }).click();

  await page.getByRole('button', { name: 'Thêm thuộc tính biến thể', exact: true }).click();
  await page.getByRole('combobox', { name: /Chọn hoặc gõ tên/ }).or(page.getByText('Chọn hoặc gõ tên, vd Màu sắc')).first().click();
  await page.getByPlaceholder('Gõ để tìm hoặc đặt tên…').fill('Màu kéo chép');
  await page.getByRole('option', { name: /Dùng tên/ }).click();
  for (const v of mau) {
    await page.getByLabel('Thêm giá trị cho Màu kéo chép').fill(v);
    await page.keyboard.press('Enter');
  }
  await expect(page.getByText('Điền một lần cho mọi biến thể')).toHaveCount(0);

  const gia = (m: string) => page.getByRole('textbox', { name: `Giá muốn thực nhận ${m}`, exact: true });
  await gia('Đen').click();
  await page.keyboard.type('125000');
  await expect(gia('Đen')).toHaveValue('125.000');
  await keo(gia('Đen').locator('xpath=ancestor::*[.//*[@data-fill-handle]][1]').locator('[data-fill-handle]'), gia('Xanh'));
  for (const m of mau) await expect(gia(m)).toHaveValue('125.000');

  const nang = (m: string) => page.getByRole('textbox', { name: `Cân nặng cả gói ${m}`, exact: true });
  await nang('Đen').fill('250');
  await nang('Trắng').focus();
  await page.keyboard.press('Control+d');
  await expect(nang('Trắng')).toHaveValue('250');

  for (const [canh, so] of [['Rộng', '20'], ['Cao', '2,5']] as const) {
    const canhO = page.getByRole('textbox', { name: `${canh} Đen`, exact: true });
    await canhO.fill(so);
    await canhO.locator('xpath=ancestor::*[.//*[@data-fill-handle]][1]').locator('[data-fill-handle]').dblclick();
    await expect(page.getByRole('textbox', { name: `${canh} Xanh`, exact: true })).toHaveValue(so);
  }
  await page.getByRole('textbox', { name: 'Dài Đen', exact: true }).evaluate((el) => {
    const data = new DataTransfer();
    data.setData('text/plain', '30\r\n31\r\n32\r\n33\r\n');
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect(page.getByRole('textbox', { name: 'Dài Xanh', exact: true })).toHaveValue('33');

  const post = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1/catalog/products');
  await page.getByRole('button', { name: 'Tạo sản phẩm', exact: true }).click();
  const res = await post;
  expect(res.status(), await res.text()).toBe(201);
  productId = ((await res.json()) as { id: string }).id;
  await expect(page.getByTestId('created-next-steps')).toBeVisible();
  await page.getByRole('dialog', { name: 'Sản phẩm mới chưa có hàng' }).getByRole('button', { name: 'Để sau', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  ids = await page.locator('[role=grid] tbody tr[data-row-id]').evaluateAll((rows) => rows.map((r) => r.getAttribute('data-row-id')!));
  expect(ids).toHaveLength(4);
  expect(await cot('targetNetPrice')).toEqual([125000, 125000, 125000, 125000]);
  expect([...(await cot('lengthMm'))].sort()).toEqual([300, 310, 320, 330]);
  expect(await cot('widthMm')).toEqual([200, 200, 200, 200]);
  expect(await cot('heightMm')).toEqual([25, 25, 25, 25]);
  expect((await cot('weightG')).filter((n) => n === 250)).toHaveLength(2);
});

test('gợi ý nhập hàng: thêm nhà cung cấp ngay trong hộp, kéo số lượng và giá, bỏ trống một SKU; đề nghị nháp đúng số', async () => {
  await page.getByTestId('created-next-steps').getByRole('button', { name: 'Nhập hàng', exact: true }).click();
  const hop = page.getByRole('dialog', { name: 'Sản phẩm mới chưa có hàng' });
  const cell = (i: number, col: string) => hop.locator(`tr[data-row-id="${ids[i]}"] [data-col-id="${col}"]`);
  const gocHop = () => hop.locator('[data-fill-handle]');

  // Chưa điền gì: báo đủ các chỗ thiếu, con trỏ về ô đầu tiên
  await hop.getByRole('button', { name: 'Tạo đề nghị nhập hàng', exact: true }).click();
  await expect(hop.getByRole('alert')).toContainText('chưa có SKU nào có số lượng');
  await expect(hop.getByLabel('Tên nhà cung cấp')).toBeFocused();
  await hop.getByLabel('Tên nhà cung cấp').fill('Xưởng may kéo chép giả');
  await hop.getByRole('button', { name: 'Lưu nhà cung cấp', exact: true }).click();
  await expect(hop.getByRole('combobox', { name: /Nhà cung cấp/ })).toContainText('Xưởng may kéo chép giả');

  await suaO(cell(0, 'quantity'), '20');
  await cell(0, 'quantity').click();
  await keo(gocHop(), cell(3, 'quantity'));
  await expect(cell(3, 'quantity')).toContainText('20');
  await cell(3, 'quantity').click();
  await page.keyboard.press('Delete');
  await expect(hop.getByText('Không đưa vào', { exact: true })).toHaveCount(1);
  await suaO(cell(0, 'unitCost'), '85000');
  await cell(0, 'unitCost').click();
  await gocHop().dblclick();
  await expect(cell(2, 'total')).toContainText('1.700.000');

  // Esc khi đang sửa ô chỉ huỷ ô; Esc lần nữa đóng hộp, số đã gõ còn nguyên
  await cell(1, 'quantity').dblclick();
  await page.keyboard.press('Escape');
  await expect(hop).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(hop).toHaveCount(0);
  await expect(page.getByText('Đang nhập dở 3/4 SKU, chưa tạo đề nghị.')).toBeVisible();
  await page.getByTestId('created-next-steps').getByRole('button', { name: 'Nhập hàng', exact: true }).click();

  const post = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1/purchasing/requests');
  await hop.getByRole('button', { name: 'Tạo đề nghị nhập hàng', exact: true }).click();
  const res = await post;
  expect(res.status(), await res.text()).toBe(201);
  const dn = (await res.json()) as { number: string; status: string; lines: { variantId: string; quantity: number; unitCost: number }[] };
  expect(dn.status).toBe('draft');
  expect(dn.lines.map((l) => [l.variantId, l.quantity, l.unitCost])).toEqual(ids.slice(0, 3).map((id) => [id, 20, 85000]));
  await expect(hop).toHaveCount(0);
  await expect(page.getByRole('link', { name: `Mở ${dn.number}` })).toBeFocused();
});

test('trang sản phẩm: kéo giá xuống lưu từng dòng, tải lại còn; Ctrl+Z trả số cũ', async () => {
  await moKhoa();
  const gia = (i: number) => o(ids[i]!, 'targetNetPrice');
  await suaO(gia(0), '199000');
  await expect.poll(async () => (await cot('targetNetPrice'))[0]).toBe(199000);

  await gia(0).click();
  await keo(goc(), gia(3));
  await expect(toast('Đã chép 3 ô.')).toBeVisible();
  expect(await cot('targetNetPrice')).toEqual([199000, 199000, 199000, 199000]);
  await expect(page.locator('[role=grid] [data-status=error]')).toHaveCount(0);

  await gia(0).click();
  await page.keyboard.press('Control+z');
  await expect(toast('Đã hoàn tác 3 ô.')).toBeVisible();
  expect(await cot('targetNetPrice')).toEqual([199000, 125000, 125000, 125000]);

  await page.reload();
  await expect(gia(0)).toContainText('199.000');
  await expect(gia(3)).toContainText('125.000');
});

test('trang sản phẩm: bấm đúp góc ô điền ô trống rồi hoàn tác về trống', async () => {
  const nang = (i: number) => o(ids[i]!, 'weightG');
  const truoc = await cot('weightG');
  const nguon = truoc.indexOf(250);
  await nang(nguon).click();
  await goc().dblclick();
  await expect(toast(/Đã chép \d ô\./)).toBeVisible();
  const sau = await cot('weightG');
  expect(sau.slice(nguon)).toEqual(sau.slice(nguon).map(() => 250));
  await nang(nguon).click();
  await page.keyboard.press('Control+z');
  await expect(toast(/Đã hoàn tác \d ô\./)).toBeVisible();
  expect(await cot('weightG')).toEqual(truoc);
});

test('sửa hàng loạt: kéo ngưỡng tồn hai lần liền, không báo xung đột giả', async () => {
  await page.goto(`/c/${cty.companyId}/catalog?mode=bulk`);
  // Mặc định chỉ hiện SKU thiếu thông tin: tắt để thấy đủ 4 SKU
  await page.getByRole('switch', { name: 'Chỉ SKU thiếu thông tin' }).click();
  await expect(o(ids[0]!, 'minQty')).toBeVisible();
  await moKhoa();
  const thuTu = await page.locator('[role=grid] tbody tr[data-row-id]').evaluateAll((rows) => rows.map((r) => r.getAttribute('data-row-id')!));
  const nguong = (i: number) => o(thuTu[i]!, 'minQty');
  await suaO(nguong(0), '5');
  await expect(nguong(0)).toContainText('5');
  await nguong(0).click();
  await keo(goc(), nguong(3));
  await expect(toast('Đã chép 3 ô.')).toBeVisible();
  // Chép lần hai trên đúng các dòng vừa lưu: version phải là bản mới
  await suaO(nguong(0), '8');
  await nguong(0).click();
  await keo(goc(), nguong(3));
  // Số mới hiện ngay ở mọi ô, nhưng các dòng lưu lần lượt: chờ lưu xong rồi mới tải lại
  for (let i = 0; i < 4; i++) await expect(nguong(i)).toContainText('8');
  await expect(page.locator('[role=grid] [data-status=saving]')).toHaveCount(0);
  await expect(page.locator('[role=grid] [data-status=error]')).toHaveCount(0);

  await page.reload();
  await page.getByRole('switch', { name: 'Chỉ SKU thiếu thông tin' }).click();
  for (let i = 0; i < 4; i++) await expect(nguong(i)).toContainText('8');
});

test('đề nghị nhập hàng: kéo số lượng, giá nhập; hoàn tác về trống; lưu nháp đúng số', async () => {
  const ncc = await cty.api.post('/api/v1/purchasing/suppliers', { data: { name: 'NCC kéo chép giả' } });
  expect(ncc.status(), await ncc.text()).toBe(201);
  const { id: supplierId } = (await ncc.json()) as { id: string };
  const tao = await cty.api.post('/api/v1/purchasing/requests', {
    data: { supplierId, note: '', lines: ids.map((variantId) => ({ variantId, quantity: 1, unitCost: 1000 })) },
  });
  expect(tao.status(), await tao.text()).toBe(201);
  const { id } = (await tao.json()) as { id: string };
  await page.goto(`/c/${cty.companyId}/purchasing/requests/${id}`);
  await moKhoa();
  const dong = page.locator('[role=grid] tbody tr[data-row-id]');
  await expect(dong).toHaveCount(4);
  const cell = (i: number, col: string) => dong.nth(i).locator(`[data-col-id="${col}"]`);
  await suaO(cell(0, 'quantity'), '12');
  await cell(0, 'quantity').click();
  await keo(goc(), cell(3, 'quantity'));
  await suaO(cell(0, 'unitCost'), '65000');
  await cell(0, 'unitCost').click();
  await keo(goc(), cell(3, 'unitCost'));
  for (let i = 0; i < 4; i++) await expect(cell(i, 'unitCost')).toContainText('65.000');
  await cell(0, 'unitCost').click();
  await page.keyboard.press('Control+z');
  await expect(cell(3, 'unitCost')).toContainText('1.000');
  await cell(0, 'unitCost').click();
  await goc().dblclick();
  await expect(cell(3, 'unitCost')).toContainText('65.000');

  const luu = page.waitForResponse((r) => r.request().method() !== 'GET' && new URL(r.url()).pathname.endsWith(`/purchasing/requests/${id}`));
  await page.getByRole('button', { name: 'Lưu nháp', exact: true }).click();
  expect((await luu).status()).toBe(200);
  const saved = (await (await cty.api.get(`/api/v1/purchasing/requests/${id}`)).json()) as { lines: { quantity: number; unitCost: number }[] };
  expect(saved.lines.map((l) => [l.quantity, l.unitCost])).toEqual(ids.map(() => [12, 65000]));
});
