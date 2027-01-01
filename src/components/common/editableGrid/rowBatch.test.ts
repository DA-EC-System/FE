import { describe, expect, it, vi } from 'vitest';
import { RowBatch } from './rowBatch';

describe('RowBatch', () => {
  it('đủ mọi dòng mới gọi một lần, trả đúng kết quả từng dòng', async () => {
    const send = vi.fn(async (items: number[]) => items.map((n) => n * 10));
    const batch = new RowBatch(2, send);
    const first = batch.add(1);
    await Promise.resolve();
    expect(send).not.toHaveBeenCalled();
    expect(await Promise.all([first, batch.add(2)])).toEqual([10, 20]);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('gọi lỗi thì mọi dòng đều lỗi', async () => {
    const batch = new RowBatch<number, number>(2, () => Promise.reject(new Error('mất mạng')));
    const jobs = await Promise.allSettled([batch.add(1), batch.add(2)]);
    expect(jobs.map((j) => j.status)).toEqual(['rejected', 'rejected']);
  });
});
