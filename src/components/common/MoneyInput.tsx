import { type ComponentProps, useLayoutEffect, useRef } from 'react';
import type { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { editMoneyInput } from './moneyInputEdit';
import { UnitInput } from './UnitInput';

type MoneyInputProps = Omit<ComponentProps<typeof Input>, 'value' | 'onChange' | 'type'> & {
  /** Chữ trong ô ("1.500.000"); đọc ra số bằng `parseMoney` hoặc `moneySchema` */
  value: string;
  onChange: (text: string) => void;
  /** Đơn vị bên phải ô, mặc định "đ"; chuỗi rỗng là không hiện (bảng đã ghi đơn vị ở tiêu đề cột) */
  suffix?: string;
};

/**
 * Ô nhập số tiền dùng chung (FE#385): phân cách nghìn kiểu vi-VN khi gõ, giữ vị trí con trỏ khi chèn hoặc xoá giữa
 * chuỗi, chỉ số nguyên đồng. Chữ dán vào mà mơ hồ ("150.5") thì giữ nguyên để báo lỗi khi lưu. Props
 * giống `UnitInput`.
 */
export function MoneyInput({
  value,
  onChange,
  suffix = 'đ',
  className,
  ref,
  ...props
}: MoneyInputProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const pendingCaret = useRef<number | null>(null);

  // Đặt con trỏ sau khi React ghi chữ đã định dạng vào ô
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (pendingCaret.current === null || !el || document.activeElement !== el) return;
    el.setSelectionRange(pendingCaret.current, pendingCaret.current);
    pendingCaret.current = null;
  });

  return (
    <UnitInput
      {...props}
      unit={suffix}
      ref={(el) => {
        inputRef.current = el;
        if (typeof ref === 'function') ref(el);
        else if (ref) ref.current = el;
      }}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      value={value}
      className={cn('text-right tabular-nums', className)}
      onChange={(e) => {
        const el = e.target;
        const inputType = (e.nativeEvent as InputEvent).inputType;
        const next = editMoneyInput(value, el.value, el.selectionStart ?? el.value.length, inputType);
        pendingCaret.current = next.caret;
        onChange(next.text);
      }}
    />
  );
}
