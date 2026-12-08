import { AxiosError, AxiosHeaders } from 'axios';
import { describe, expect, it } from 'vitest';
import type { ProblemDetails } from './client';
import { shouldFetchTasks } from './tasks.api';

const loi = (data: ProblemDetails) =>
  new AxiosError('Request failed', 'ERR_BAD_REQUEST', undefined, undefined, {
    status: data.status ?? 500,
    statusText: '',
    headers: {},
    config: { headers: new AxiosHeaders() },
    data,
  });

describe('shouldFetchTasks', () => {
  it('chưa chọn công ty thì không gọi', () => {
    expect(shouldFetchTasks('', undefined)).toBe(false);
  });

  it('chưa gọi lần nào hoặc lần trước thành công thì gọi', () => {
    expect(shouldFetchTasks('c1', undefined)).toBe(true);
    expect(shouldFetchTasks('c1', null)).toBe(true);
  });

  it('BE chưa có route GET /tasks (commerio-backend#209) thì ngừng gọi', () => {
    const routeMissing = loi({ status: 404, title: 'Not Found', code: 'not_found', detail: 'Không có đường dẫn GET /api/v1/tasks' });
    expect(shouldFetchTasks('c1', routeMissing)).toBe(false);
  });

  it('lỗi khác (500, mạng, 404 bản ghi) vẫn gọi lại', () => {
    expect(shouldFetchTasks('c1', loi({ status: 500, title: 'Internal Server Error' }))).toBe(true);
    expect(shouldFetchTasks('c1', new Error('mạng'))).toBe(true);
    expect(shouldFetchTasks('c1', loi({ status: 404, title: 'Not Found', code: 'not_found', detail: 'Không tìm thấy' }))).toBe(true);
  });
});
