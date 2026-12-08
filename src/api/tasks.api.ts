/**
 * Việc cần làm theo hạn (FE#55). Hợp đồng ở Documents/21; BE gom từ các phân hệ.
 */

import { useQuery, useQueryClient } from '@tanstack/react-query';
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

export function useTasks() {
  const companyId = useAuthStore((s) => s.companyContext?.companyId ?? '');
  const queryKey = ['company', companyId, 'tasks'];
  const lastError = useQueryClient().getQueryState(queryKey)?.error;
  return useQuery({
    queryKey,
    enabled: shouldFetchTasks(companyId, lastError),
    queryFn: async () => {
      const { data } = await apiClient.get<{ items: TaskItem[] }>('/tasks');
      return data.items;
    },
  });
}
