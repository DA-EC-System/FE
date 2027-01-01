import { type ComponentProps, useId } from 'react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { unitPadding } from './unitPadding';

type UnitInputProps = ComponentProps<typeof Input> & {
  /** Đơn vị bên phải ô: "đ", "%", "đ/kiện". Không có thì là ô nhập thường */
  unit?: string;
};

/** Ô nhập có đơn vị bên phải; `className` là của `input`, đơn vị nối vào `aria-describedby` */
export function UnitInput({ unit, className, style, 'aria-describedby': describedBy, ...props }: UnitInputProps) {
  const unitId = useId();
  if (!unit) return <Input {...props} className={className} style={style} aria-describedby={describedBy} />;
  return (
    <div className="relative w-full">
      <Input
        {...props}
        className={cn('tabular-nums', className)}
        style={{ ...style, paddingRight: unitPadding(unit) }}
        aria-describedby={describedBy ? `${describedBy} ${unitId}` : unitId}
      />
      <span
        id={unitId}
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted-foreground"
      >
        {unit}
      </span>
    </div>
  );
}
