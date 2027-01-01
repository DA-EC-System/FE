// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { focusFirstInvalid } from '@/lib/formFocus';
import { VariationEditor } from './VariationEditor';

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
