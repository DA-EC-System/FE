import { cn } from '@/lib/utils';

/**
 * Dấu sao đỏ của ô bắt buộc. Chỉ để nhìn: ô nhập tự báo bắt buộc qua `required`/`aria-required`. Dấu vẽ bằng CSS nên
 * không lẫn vào chữ của nhãn (tên đọc của ô, `getByLabel` trong E2E).
 */
export function RequiredMark({ className }: { className?: string }) {
  return <span aria-hidden data-slot="required-mark" className={cn("ms-0.5 text-destructive after:content-['*']", className)} />;
}
