import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';

/**
 * Hộp nhỏ cạnh một ô của bảng (câu lỗi, chữ bị cắt, nút trên điện thoại). Vẽ ngoài bảng nên không làm dòng cao lên và
 * không bị khung cuộn cắt. `over`: đè lên chính ô đó (ô nhiều dòng đang sửa)
 */
export function CellPopover({ anchor, over, className, children }: { anchor: () => HTMLElement | null; over?: boolean; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const anchorRef = useRef(anchor);
  anchorRef.current = anchor;
  useLayoutEffect(() => {
    const place = () => {
      const box = ref.current;
      const cell = anchorRef.current();
      if (!box || !cell) return;
      const r = cell.getBoundingClientRect();
      const left = Math.max(8, Math.min(r.left, window.innerWidth - box.offsetWidth - 8));
      const below = over ? r.top : r.bottom + 4;
      const fits = below + box.offsetHeight <= window.innerHeight - 4;
      box.style.left = `${left}px`;
      box.style.top = `${fits ? below : Math.max(4, (over ? r.bottom : r.top - 4) - box.offsetHeight)}px`;
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  });
  return createPortal(
    // Hộp thoại modal của Radix tắt con trỏ ở phần ngoài nó: bật lại cho hộp này
    <div
      ref={ref}
      className={cn('pointer-events-auto fixed z-[60]', className)}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => {
        // Bấm nút trong hộp không lấy focus khỏi ô: mất focus thì hộp đóng trước khi nút nhận click
        if (!(e.target as HTMLElement).closest('input, textarea')) e.preventDefault();
      }}
    >
      {children}
    </div>,
    document.body,
  );
}
