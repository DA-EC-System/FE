// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { focusFirstInvalid } from '@/lib/formFocus';
import { VariationEditor } from './VariationEditor';
import type { VariantDraft } from './variantDraft';

afterEach(cleanup);

it('tên và giá trị thuộc tính biến thể có dấu sao; bấm Tạo khi thiếu thì tới ô tên', async () => {
  render(
    <VariationEditor
      attributes={[]}
      settings={undefined}
      value={{ axes: [{ key: 'a', attributeId: null, name: '', values: [] }], excluded: [] }}
      onChange={() => undefined}
      error="Sửa lỗi ở thuộc tính biến thể"
      submitted
    />,
  );
  expect(document.querySelectorAll('[data-slot="required-mark"]')).toHaveLength(2);
  focusFirstInvalid();
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('combobox')));
});

it('góc ô chép xuống các biến thể còn tick, không còn dòng điền chung; Ctrl+D và dán nhiều dòng', () => {
  function Form() {
    const [value, setValue] = useState<VariantDraft>({
      axes: [{ key: 'a', attributeId: null, name: 'Màu', values: ['Đen', 'Trắng', 'Đỏ'] }],
      excluded: ['trắng'],
      facts: { 'đen': { weightG: '250' }, 'đỏ': { weightG: '900' } },
    });
    return <VariationEditor attributes={[]} settings={undefined} value={value} onChange={setValue} withFacts />;
  }
  render(<Form />);
  expect(screen.queryByText('Áp dụng')).toBeNull();
  const input = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
  const weight = input('Cân nặng cả gói Đen');
  fireEvent.doubleClick(weight.parentElement!.querySelector('[data-fill-handle]')!);
  expect(input('Cân nặng cả gói Đỏ').value).toBe('250');

  fireEvent.change(input('Dài Đen'), { target: { value: '30' } });
  fireEvent.keyDown(input('Dài Đỏ'), { key: 'd', ctrlKey: true });
  expect(input('Dài Đỏ').value).toBe('30');

  fireEvent.paste(input('Rộng Đen'), { clipboardData: { getData: () => '10\n11\n12\n' } });
  expect([input('Rộng Đen').value, input('Rộng Đỏ').value]).toEqual(['10', '12']);
});
