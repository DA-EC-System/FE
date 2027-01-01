import { focusElement } from '@/lib/formFocus';

/** Cuộn tới ô có `id`, focus và nháy viền */
export function focusField(id: string) {
  const el = document.getElementById(id);
  if (el) focusElement(el);
}

/**
 * Chờ ô xuất hiện (tab sàn còn đang tải) rồi `focusField`; quá `timeoutMs` thì thôi. Trả hàm huỷ để effect dọn khi đổi
 * trang. Dùng cho `?focus=` của trang sản phẩm (FE#462: nút sửa của lỗi đẩy mở đúng ô)
 */
export function focusWhenReady(id: string, onDone?: (found: boolean) => void, timeoutMs = 8000): () => void {
  let stopped = false;
  const started = Date.now();
  let timer = 0;
  const tick = () => {
    if (stopped) return;
    if (document.getElementById(id)) {
      focusField(id);
      onDone?.(true);
      return;
    }
    if (Date.now() - started >= timeoutMs) {
      onDone?.(false);
      return;
    }
    timer = window.setTimeout(tick, 150);
  };
  timer = window.setTimeout(tick, 0);
  return () => {
    stopped = true;
    window.clearTimeout(timer);
  };
}
