import { describe, expect, it } from 'vitest';
import { fillRange, parseClipboard, rowAtY } from './gridFill';

describe('gridFill', () => {
  it('dòng nhận giá trị không gồm dòng nguồn, kéo lên hay xuống đều được', () => {
    expect(fillRange(1, 4)).toEqual([2, 3, 4]);
    expect(fillRange(3, 1)).toEqual([2, 1]);
    expect(fillRange(2, 2)).toEqual([]);
  });

  it('dòng theo tung độ, ngoài bảng thì lấy dòng đầu hoặc cuối', () => {
    expect([-5, 10, 30, 65, 500].map((y) => rowAtY([30, 60, 90], y))).toEqual([0, 0, 1, 2, 2]);
  });

  it('đọc chữ chép từ Excel, bỏ dòng trống cuối, giữ ô trống ở giữa', () => {
    expect(parseClipboard('1\t2\r\n\t4\r\n')).toEqual([['1', '2'], ['', '4']]);
    expect(parseClipboard('5')).toEqual([['5']]);
  });
});
