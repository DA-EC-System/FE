import type { PointerEvent } from 'react';
import { cn } from '@/lib/utils';

/** Ô vuông nhỏ ở góc dưới phải ô: kéo để chép, bấm đúp để chép tới dòng cuối. Bàn phím dùng Ctrl+D nên ẩn với trình đọc */
export function FillHandle({ onStart, onFillToEnd, className }: { onStart: (e: PointerEvent) => void; onFillToEnd: () => void; className?: string }) {
  return (
    <span
      aria-hidden
      data-fill-handle=""
      title="Kéo để chép sang các dòng khác. Bấm đúp để chép tới dòng cuối."
      className={cn(
        'absolute right-0 bottom-0 z-[2] size-2 cursor-crosshair touch-none border border-card bg-primary before:absolute before:-top-1.5 before:-left-1.5 before:right-0 before:bottom-0',
        className,
      )}
      onPointerDown={onStart}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onFillToEnd();
      }}
    />
  );
}
