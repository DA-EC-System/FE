import { useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';
import { rowAtY } from './gridFill';

export interface FillDrag {
  /** Cột đang kéo */
  key: string;
  from: number;
  to: number;
}

const EDGE = 28;
const SCROLL_STEP = 10;

/**
 * Kéo ô vuông ở góc ô để chép giá trị sang các dòng kề, như Excel. Dòng lấy theo tung độ con trỏ nên lệch sang cột khác
 * vẫn đúng; kéo sát mép thì cuộn. Esc huỷ.
 */
export function useFillDrag({
  scrollRef,
  getRows,
  onFill,
}: {
  /** Vùng cuộn chứa bảng */
  scrollRef: RefObject<HTMLElement | null>;
  /** Các dòng theo đúng thứ tự chỉ số */
  getRows: () => HTMLElement[];
  onFill: (drag: FillDrag) => void;
}) {
  const [drag, setDrag] = useState<FillDrag | null>(null);
  const latest = useRef({ getRows, onFill });
  latest.current = { getRows, onFill };
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  const start = (e: PointerEvent, key: string, from: number) => {
    if (e.button !== 0) return;
    // Không bôi đen chữ, không lấy focus khỏi ô
    e.preventDefault();
    e.stopPropagation();
    stop.current?.();

    let current: FillDrag = { key, from, to: from };
    let y = e.clientY;
    let frame = 0;
    setDrag(current);

    const visible = () => {
      const box = scrollRef.current?.getBoundingClientRect();
      return { top: Math.max(0, box?.top ?? 0), bottom: Math.min(window.innerHeight, box?.bottom ?? window.innerHeight) };
    };
    const update = () => {
      const { top, bottom } = visible();
      const bottoms = latest.current.getRows().map((r) => r.getBoundingClientRect().bottom);
      const to = rowAtY(bottoms, Math.min(Math.max(y, top), bottom - 1));
      if (to === current.to) return;
      current = { ...current, to };
      setDrag(current);
    };
    const tick = () => {
      const { top, bottom } = visible();
      const by = y > bottom - EDGE ? SCROLL_STEP : y < top + EDGE ? -SCROLL_STEP : 0;
      const box = scrollRef.current;
      if (by && box) {
        const before = box.scrollTop;
        box.scrollTop += by;
        // Bảng đã hết chỗ cuộn mà con trỏ sát mép màn hình thì cuộn trang
        if (box.scrollTop === before && (y > window.innerHeight - EDGE || y < EDGE)) window.scrollBy(0, by);
        update();
      }
      frame = window.requestAnimationFrame(tick);
    };
    const onMove = (ev: globalThis.PointerEvent) => {
      y = ev.clientY;
      update();
      // Chỉ cuộn khi đã kéo, không cuộn lúc mới bấm vào góc ô nằm sát mép
      if (!frame) frame = window.requestAnimationFrame(tick);
    };
    const end = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', end);
      window.removeEventListener('keydown', onKey, true);
      window.cancelAnimationFrame(frame);
      stop.current = null;
      setDrag(null);
    };
    const onUp = () => {
      end();
      if (current.to !== current.from) latest.current.onFill(current);
    };
    const onKey = (ev: globalThis.KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      ev.preventDefault();
      ev.stopPropagation();
      end();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', end);
    window.addEventListener('keydown', onKey, true);
    stop.current = end;
  };

  /** Dòng `row` ở cột `key` có nằm trong vùng đang kéo không */
  const inRange = (key: string, row: number) =>
    drag !== null && drag.key === key && row >= Math.min(drag.from, drag.to) && row <= Math.max(drag.from, drag.to);

  return { drag, start, inRange };
}
