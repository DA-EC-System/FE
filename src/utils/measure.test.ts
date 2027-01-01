import { describe, expect, it } from 'vitest';
import { measureText, measureWarning, packageText, parseMeasure, type MeasureField } from './measure';

// commerio-backend#434: ô cân nặng, kích thước không tự ghép số ("0,25" từng lưu thành 25 g); trần như BE
describe('parseMeasure', () => {
  it.each<[MeasureField, string, number | null]>([
    ['weightG', '250', 250],
    ['weightG', ' 250 ', 250],
    ['weightG', '', null],
    ['weightG', '   ', null],
    ['weightG', '1', 1],
    ['weightG', '50000', 50_000],
    ['lengthMm', '200', 2_000],
    ['heightMm', '12', 120],
    ['heightMm', '12,5', 125],
    ['heightMm', '12.5', 125],
  ])('%s "%s" → %s', (field, raw, value) => {
    expect(parseMeasure(field, raw)).toEqual({ ok: true, value });
  });

  it.each<[MeasureField, string, string]>([
    ['weightG', '0,25', 'Nhập số gam nguyên, vd 250'],
    ['weightG', '0.25', 'Nhập số gam nguyên, vd 250'],
    ['weightG', '50.000', 'Nhập số gam nguyên, vd 250'],
    ['weightG', '2 50', 'Nhập số gam nguyên, vd 250'],
    ['weightG', '-5', 'Nhập số gam nguyên, vd 250'],
    ['weightG', '1,5kg', 'Nhập số gam nguyên, vd 250'],
    ['weightG', '0', 'Nhập số nguyên lớn hơn 0'],
    ['weightG', '50001', 'Cân nặng tối đa 50 kg'],
    ['lengthMm', '30.55', 'Nhập số cm, vd 30 hoặc 12,5'],
    ['lengthMm', '1.000', 'Nhập số cm, vd 30 hoặc 12,5'],
    ['lengthMm', '0', 'Nhập số lớn hơn 0'],
    ['lengthMm', '200,1', 'Chiều dài tối đa 200 cm'],
    ['widthMm', '200,1', 'Chiều rộng tối đa 200 cm'],
    ['heightMm', '200,1', 'Chiều cao tối đa 200 cm'],
  ])('%s "%s" → lỗi "%s"', (field, raw, error) => {
    expect(parseMeasure(field, raw)).toEqual({ ok: false, error });
  });
});

describe('hiện số đo', () => {
  it('chữ điền sẵn đọc lại ra đúng số đã lưu', () => {
    expect(measureText('lengthMm', 125)).toBe('12,5');
    expect(parseMeasure('lengthMm', measureText('lengthMm', 125))).toEqual({ ok: true, value: 125 });
    expect(measureText('weightG', 250)).toBe('250');
    expect(measureText('minQty', 3)).toBe('3');
    expect(measureText('widthMm', null)).toBe('');
  });
  it('gói của áo thun 7 kg, 100 cm thì nhắc kiểm lại; 250 g, 30 cm thì không', () => {
    expect(measureWarning('weightG', 7000)).toContain('7 kg');
    expect(measureWarning('lengthMm', 1000)).toContain('100 cm');
    expect(measureWarning('weightG', 250)).toBeNull();
    expect(measureWarning('lengthMm', 300)).toBeNull();
  });
  it('tóm tắt gói', () => {
    expect(packageText({ weightG: 200, lengthMm: 300, widthMm: 200, heightMm: 25 })).toMatch(/^200 g · 30 × 20 × 2[.,]5 cm$/);
    expect(packageText({ weightG: null, lengthMm: 300, widthMm: null, heightMm: 25 })).toBe('— g · — cm');
  });
});
