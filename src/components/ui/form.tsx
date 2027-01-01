import * as React from 'react';
import {
  Controller,
  FormProvider,
  useFormContext,
  useFormState,
  type Control,
  type ControllerProps,
  type FieldPath,
  type FieldValues,
  type FormProviderProps,
} from 'react-hook-form';
import { Slot } from '@radix-ui/react-slot';
import { focusFirstInvalid } from '@/lib/formFocus';
import { cn } from '@/lib/utils';
import { Label } from '@/components/ui/label';
import { HelpTip } from '@/components/common/HelpTip';

/**
 * Bấm gửi mà còn lỗi (kiểm ở form, hoặc BE trả về trước khi lượt gửi xong) thì cuộn tới ô lỗi đầu tiên. Chỉ theo
 * `submitCount` để không giật con trỏ khi người dùng đang gõ. Lỗi đặt sau đó (callback của `mutate`) hay nằm ngoài
 * react-hook-form thì nơi gọi tự gọi `focusFirstInvalid`.
 */
export function useFocusInvalidOnSubmit<T extends FieldValues, C, O>(control: Control<T, C, O>) {
  const { submitCount, errors } = useFormState<T, O>({ control: control as Control<T, unknown, O> });
  const seen = React.useRef(submitCount);
  React.useEffect(() => {
    if (submitCount === seen.current) return;
    seen.current = submitCount;
    if (submitCount > 0 && Object.keys(errors).length) focusFirstInvalid();
  }, [submitCount, errors]);
}

function FocusInvalidOnSubmit() {
  useFocusInvalidOnSubmit(useFormContext().control);
  return null;
}

function Form<TFieldValues extends FieldValues, TContext, TTransformedValues>({
  children,
  ...props
}: FormProviderProps<TFieldValues, TContext, TTransformedValues>) {
  return (
    <FormProvider {...props}>
      {children}
      <FocusInvalidOnSubmit />
    </FormProvider>
  );
}

type FormFieldContextValue<
  TFieldValues extends FieldValues = FieldValues,
  TName extends FieldPath<TFieldValues> = FieldPath<TFieldValues>,
> = {
  name: TName;
};

const FormFieldContext = React.createContext<FormFieldContextValue>({} as FormFieldContextValue);

const FormField = <
  TFieldValues extends FieldValues = FieldValues,
  TName extends FieldPath<TFieldValues> = FieldPath<TFieldValues>,
>({
  ...props
}: ControllerProps<TFieldValues, TName>) => {
  return (
    <FormFieldContext.Provider value={{ name: props.name }}>
      <Controller {...props} />
    </FormFieldContext.Provider>
  );
};

const useFormField = () => {
  const fieldContext = React.useContext(FormFieldContext);
  const itemContext = React.useContext(FormItemContext);
  const { getFieldState } = useFormContext();
  const formState = useFormState({ name: fieldContext.name });
  const fieldState = getFieldState(fieldContext.name, formState);

  if (!fieldContext) {
    throw new Error('useFormField should be used within <FormField>');
  }

  const { id } = itemContext;

  return {
    id,
    name: fieldContext.name,
    formItemId: `${id}-form-item`,
    formDescriptionId: `${id}-form-item-description`,
    formMessageId: `${id}-form-item-message`,
    ...fieldState,
  };
};

type FormItemContextValue = {
  id: string;
};

const FormItemContext = React.createContext<FormItemContextValue>({} as FormItemContextValue);

function FormItem({ className, ...props }: React.ComponentProps<'div'>) {
  const id = React.useId();

  return (
    <FormItemContext.Provider value={{ id }}>
      <div data-slot="form-item" className={cn('grid gap-2', className)} {...props} />
    </FormItemContext.Provider>
  );
}

function FormLabel({
  className,
  hint,
  ...props
}: React.ComponentProps<typeof Label> & {
  /** Gợi ý cách điền, hiện sau nút "?" cạnh nhãn (HelpTip) thay cho đoạn mô tả dưới ô (FE#131) */
  hint?: React.ReactNode;
}) {
  const { error, formItemId } = useFormField();

  const label = (
    <Label
      data-slot="form-label"
      data-error={!!error}
      className={cn('data-[error=true]:text-destructive', className)}
      htmlFor={formItemId}
      {...props}
    />
  );
  if (!hint) return label;
  // Nút "?" đứng ngoài <label> để tên đọc của ô nhập vẫn chỉ là nhãn
  return (
    <div className="flex items-center gap-1">
      {label}
      <HelpTip content={hint} topic={props.children} />
    </div>
  );
}

function FormControl({
  withCounter,
  'aria-describedby': extraDescribedBy,
  ...props
}: React.ComponentProps<typeof Slot> & { withCounter?: boolean }) {
  const { error, formItemId, formDescriptionId, formMessageId } = useFormField();
  // `aria-describedby` truyền vào (ghi chú riêng dưới ô) gộp thêm, không thay phần của ô
  const describedBy = [formDescriptionId, error && formMessageId, withCounter && `${formItemId}-counter`, extraDescribedBy]
    .filter(Boolean)
    .join(' ');

  return (
    <Slot
      data-slot="form-control"
      id={formItemId}
      aria-describedby={describedBy}
      aria-invalid={!!error}
      {...props}
    />
  );
}

function FormDescription({ className, ...props }: React.ComponentProps<'p'>) {
  const { formDescriptionId } = useFormField();

  return (
    <p
      data-slot="form-description"
      id={formDescriptionId}
      className={cn('text-sm text-muted-foreground', className)}
      {...props}
    />
  );
}

function FormMessage({ className, ...props }: React.ComponentProps<'p'>) {
  const { error, formMessageId } = useFormField();
  const body = error ? String(error?.message ?? '') : props.children;

  if (!body) {
    return null;
  }

  return (
    <p
      data-slot="form-message"
      id={formMessageId}
      className={cn('text-sm text-destructive', className)}
      {...props}
    >
      {body}
    </p>
  );
}

/** Bộ đếm ký tự dưới ô; ô nhập trỏ tới qua `<FormControl withCounter>`. Không đặt aria-live để khỏi đọc sau mỗi phím. */
function FormCounter({ className, ...props }: React.ComponentProps<'span'>) {
  const { formItemId } = useFormField();
  return (
    <span
      data-slot="form-counter"
      id={`${formItemId}-counter`}
      className={cn('shrink-0 text-xs text-muted-foreground tabular-nums', className)}
      {...props}
    />
  );
}

export {
  useFormField,
  FormCounter,
  Form,
  FormItem,
  FormLabel,
  FormControl,
  FormDescription,
  FormMessage,
  FormField,
};
