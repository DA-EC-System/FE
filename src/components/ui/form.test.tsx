// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useForm } from 'react-hook-form';
import { afterEach, expect, it } from 'vitest';
import { FormTextField } from '@/components/common/FormTextField';
import { Form } from './form';

afterEach(cleanup);

function Demo({ onValid }: { onValid?: (setError: (m: string) => void) => void }) {
  const form = useForm({ defaultValues: { a: 'x', b: '' } });
  return (
    <Form {...form}>
      <form noValidate onSubmit={form.handleSubmit(() => onValid?.((message) => form.setError('a', { message })))}>
        <FormTextField control={form.control} name="a" label="Ô A" />
        <FormTextField control={form.control} name="b" label="Ô B" required />
        {!onValid && <NeedB form={form} />}
        <button type="submit">Lưu</button>
      </form>
    </Form>
  );
}
// Ô chọn không nhận ref: react-hook-form không tự focus được
function NeedB({ form }: { form: ReturnType<typeof useForm<{ a: string; b: string }>> }) {
  form.register('b', { required: 'Nhập B' });
  const invalid = Boolean(form.formState.errors.b);
  return <button type="button" role="combobox" aria-label="Chọn B" aria-controls="x" aria-expanded={false} aria-invalid={invalid || undefined} />;
}

it('ô required có dấu sao, tên đọc của ô không đổi', () => {
  render(<Demo />);
  expect(screen.getByLabelText('Ô B')).toBeTruthy();
  expect(document.querySelectorAll('[data-slot="required-mark"]')).toHaveLength(1);
});

it('gửi thiếu thì focus ô lỗi đầu tiên theo thứ tự trên màn hình', async () => {
  render(<Demo />);
  fireEvent.click(screen.getByText('Lưu'));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Ô B')));
});

it('lỗi BE đặt trong lúc gửi cũng được focus', async () => {
  render(<Demo onValid={(setError) => setError('Trùng')} />);
  fireEvent.click(screen.getByText('Lưu'));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Ô A')));
});
