import { describe, expect, it } from 'vitest';
import { rangeLabel } from './pagination';

describe('підпис під списком', () => {
  it.each([
    [21, 'групи'],
    [22, 'груп'],
    [25, 'груп'],
    [101, 'групи'],
    [111, 'груп'],
    [112, 'груп'],
  ])('з %i %s', (total, word) => {
    expect(rangeLabel(0, 20, total, 'груп')).toBe(`1–20 з ${total} ${word}`);
  });

  it.each([
    ['записів', 'запису'],
    ['викладачів', 'викладача'],
    ['аудиторій', 'аудиторії'],
    ['дисциплін', 'дисципліни'],
    ['рядків', 'рядка'],
  ] as const)('51 %s → «%s», остання сторінка — до кінця', (noun, word) => {
    expect(rangeLabel(2, 20, 51, noun)).toBe(`41–51 з 51 ${word}`);
  });

  it('усе на одній сторінці — без «1–1 з 1»; порожньо — «Немає»', () => {
    for (const total of [1, 2, 5, 11, 14]) expect(rangeLabel(0, 20, total, 'груп')).toBe(`Усього: ${total}`);
    expect(rangeLabel(0, 20, 0, 'груп')).toBe('Немає груп');
  });
});
