// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { MoneyInput } from './MoneyInput';
import { unitPadding } from './unitPadding';

afterEach(cleanup);

it('chỗ chừa bên phải rộng theo đơn vị', () => {
  expect(unitPadding('đ')).toBe('calc(1ch + 1.5rem)');
  expect(unitPadding('đ/kiện')).toBe('calc(6ch + 1.5rem)');
});
it('suffix rỗng thì không có đơn vị', () => {
  const { container } = render(<MoneyInput aria-label="Giá" value="1.000" suffix="" onChange={() => undefined} />);
  expect(screen.getByLabelText('Giá')).toBeTruthy();
  expect(container.querySelectorAll('span')).toHaveLength(0);
});
