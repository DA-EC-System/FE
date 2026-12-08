/**
 * Việc cần làm theo hạn (FE#55). Hợp đồng ở Documents/21; BE gom từ các phân hệ.
 */

import { type QueryClient, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from './client';
import { isRouteMissing } from './problemMessages';
import { useAuthStore } from '@/stores/authStore';
import type { TaskItem } from '@/types/tasks';

/**
 * Có gọi `GET /tasks` không. BE chưa có route (404 "Không có đường dẫn", commerio-backend#209) thì ngừng gọi
 * tới hết phiên: không gọi lại khi component khác mount hay khi mutation làm mới khoá `tasks`.
 * Chuông vẫn báo "chưa có nhắc việc" từ lỗi đã lưu. Lỗi khác vẫn gọi lại như thường.
 */
export function shouldFetchTasks(companyId: string, lastError: unknown): boolean {
  return Boolean(companyId) && !isRouteMissing(lastError);
}

/** Body của `GET /tasks`: `failedSources` là `kind` của các nguồn nhắc đọc lỗi (Documents/21 §14.2, commerio-backend#209). */
interface TaskList {
  items: TaskItem[];
  failedSources?: string[];
}

export const tasksKey = (companyId: string) => ['company', companyId, 'tasks'];

function useTaskQuery<T>(select: (list: TaskList) => T) {
  const companyId = useAuthStore((s) => s.companyContext?.companyId ?? '');
  const queryKey = tasksKey(companyId);
  const lastError = useQueryClient().getQueryState(queryKey)?.error;
  return useQuery({
    queryKey,
    enabled: shouldFetchTasks(companyId, lastError),
    queryFn: async () => (await apiClient.get<TaskList>('/tasks')).data,
    select,
  });
}

const selectItems = (list: TaskList) => list.items;
const selectFailed = (list: TaskList) => (list.failedSources?.length ?? 0) > 0;

export function useTasks() {
  return useTaskQuery(selectItems);
}

/** Có nguồn nhắc đọc lỗi: danh sách thiếu một phần, màn hiện "Một số nhắc việc chưa tải được". Cùng khoá, không gọi thêm. */
export function useSomeTasksFailed(): boolean {
  return useTaskQuery(selectFailed).data ?? false;
}

/**
 * Làm mới việc cần làm mà không bắt bên gọi chờ: `GET /tasks` gom mọi nguồn nhắc nên chậm (vài giây trên staging), chỉ
 * nuôi chuông và danh sách việc. Lần ghi trả promise này từ `onSuccess` thì `mutateAsync` phải chờ nó, trang đứng yên.
 */
export function refreshTasksInBackground(qc: QueryClient, companyId: string): void {
  void qc.invalidateQueries({ queryKey: tasksKey(companyId) });
}

/** Làm mới mọi dữ liệu của công ty: chờ phần trang đang dùng, việc cần làm chạy nền (`refreshTasksInBackground`) */
export function invalidateCompanyData(qc: QueryClient, companyId: string): Promise<void> {
  refreshTasksInBackground(qc, companyId);
  return qc.invalidateQueries({ queryKey: ['company', companyId], predicate: (q) => q.queryKey[2] !== 'tasks' });
}
