import { describe, expect, it } from 'vitest';
import { maskTokenLabel, splitMasked } from './masking';

describe('позначки маскування', () => {
  it('розбиває текст на шматки й позначки core, зокрема на краях і поспіль', () => {
    expect(splitMasked('[S1] пропустив 4 год, пише з [EMAIL][PHONE]')).toEqual([
      { kind: 'token', value: 'S1' },
      { kind: 'text', value: ' пропустив 4 год, пише з ' },
      { kind: 'token', value: 'EMAIL' },
      { kind: 'token', value: 'PHONE' },
    ]);
  });

  it('звичайні квадратні дужки й малі літери не вважає позначками', () => {
    expect(splitMasked('оцінки [5, 4] і [s1]')).toEqual([{ kind: 'text', value: 'оцінки [5, 4] і [s1]' }]);
    expect(splitMasked('')).toEqual([]);
  });

  it('називає позначки людською мовою, невідому лишає як є', () => {
    expect(maskTokenLabel('S12')).toBe('студент 12');
    expect(maskTokenLabel('RECORD_BOOK')).toBe('номер заліковки');
    expect(maskTokenLabel('DATA')).toBe('приховані дані');
    expect(maskTokenLabel('GROUP')).toBe('GROUP');
  });
});
