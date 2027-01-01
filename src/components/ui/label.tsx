'use client';

import * as React from 'react';
import * as LabelPrimitive from '@radix-ui/react-label';
import { RequiredMark } from '@/components/common/RequiredMark';
import { cn } from '@/lib/utils';

function Label({
  className,
  required,
  children,
  ...props
}: React.ComponentProps<typeof LabelPrimitive.Root> & {
  /** Ô bắt buộc: thêm dấu sao đỏ sau nhãn */
  required?: boolean;
}) {
  return (
    <LabelPrimitive.Root
      data-slot="label"
      className={cn(
        'flex items-center gap-2 text-sm leading-none font-medium select-none group-data-[disabled=true]:pointer-events-none group-data-[disabled=true]:opacity-50 peer-disabled:cursor-not-allowed peer-disabled:opacity-50',
        className,
      )}
      {...props}
    >
      {children}
      {/* Nhãn là flex gap-2: kéo dấu sao sát chữ */}
      {required && <RequiredMark className="-ms-1.5" />}
    </LabelPrimitive.Root>
  );
}

export { Label };
