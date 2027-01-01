const INVALID = '[aria-invalid="true"], [data-field-error]';
const FOCUSABLE = 'input,textarea,select,button,[role=combobox],[tabindex]';
const OPEN_DIALOG = '[data-slot="dialog-content"], [data-slot="alert-dialog-content"], [data-slot="sheet-content"]';

/** Cuộn tới ô, focus phần nhập được đầu tiên và nháy viền (tắt nháy khi người dùng giảm chuyển động) */
export function focusElement(el: HTMLElement) {
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  // `center`: ô không nằm khuất dưới chân trang dính đáy
  el.scrollIntoView?.({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
  const target = el.matches(FOCUSABLE) ? el : el.querySelector<HTMLElement>(FOCUSABLE);
  // Dòng báo lỗi không có ô nhập bên trong: cho focus được để trình đọc màn hình đọc câu lỗi
  if (!target) el.tabIndex = -1;
  (target ?? el).focus({ preventScroll: true });
  el.classList.remove('field-flash');
  void el.offsetWidth;
  el.classList.add('field-flash');
  window.setTimeout(() => el.classList.remove('field-flash'), 1300);
}

/** Bỏ ô ở tab đang ẩn; jsdom không có `checkVisibility` nên coi là hiện */
const visible = (el: HTMLElement) => !el.closest('[hidden]') && (el.checkVisibility?.() ?? true);

let timer = 0;

/**
 * Đưa người dùng tới ô lỗi đầu tiên theo thứ tự trên màn hình. Gọi ngay sau khi đặt lỗi: hàm tự chờ React vẽ xong, gọi
 * nhiều lần trong một lượt thì chỉ chạy một lần. Chỉ tìm trong hộp thoại trên cùng nếu đang mở.
 * - Ô lỗi: `aria-invalid="true"`; lỗi không gắn với một ô nhập (ảnh, bảng) thì đặt `data-field-error` ở dòng báo lỗi.
 * - Không có ô nào thì tới thông báo chung của form, đánh dấu `data-form-error`.
 */
export function focusFirstInvalid() {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    const root: ParentNode = [...document.querySelectorAll<HTMLElement>(OPEN_DIALOG)].at(-1) ?? document;
    const first = (selector: string) => [...root.querySelectorAll<HTMLElement>(selector)].find(visible);
    const el = first(INVALID) ?? first('[data-form-error]');
    if (el) focusElement(el);
  }, 0);
}
