// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { focusFirstInvalid } from './formFocus';

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});
const run = (html: string) => {
  document.body.innerHTML = html;
  focusFirstInvalid();
  vi.advanceTimersByTime(0);
  return document.activeElement?.id;
};

it('ô lỗi đầu tiên, bỏ ô ở phần đang ẩn', () => {
  expect(run('<div hidden><input id="a" aria-invalid="true"></div><input id="b"><input id="c" aria-invalid="true">')).toBe('c');
});
it('hộp thoại đang mở thì chỉ tìm trong hộp', () => {
  expect(run('<input id="a" aria-invalid="true"><div data-slot="dialog-content"><input id="b" aria-invalid="true"></div>')).toBe('b');
});
it('nhóm lựa chọn lỗi: focus ô đầu trong nhóm', () => {
  expect(run('<div aria-invalid="true"><input type="radio" id="r"></div>')).toBe('r');
});
it('lỗi không có ô nhập: focus dòng báo lỗi; ưu tiên hơn thông báo chung ở đầu form', () => {
  expect(run('<div id="f" data-form-error>Lỗi</div><p id="e" data-field-error>Thiếu ảnh</p>')).toBe('e');
});
it('chỉ có thông báo chung thì tới thông báo đó', () => {
  expect(run('<div id="f" data-form-error>Lỗi</div>')).toBe('f');
});
