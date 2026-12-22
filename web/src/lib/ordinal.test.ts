import { describe, expect, it } from 'vitest';
import { pairOrdinal, pairOrdinalAccusative, pairOrdinalGenitive, pairOrdinalLabel, plainHyphens, weekOrdinal } from './ordinal';

describe('порядкові числівники', () => {
  it('пари: 1-ша … 8-ма', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8].map(pairOrdinal)).toEqual(['1\u2011ша', '2\u2011га', '3\u2011тя', '4\u2011та', '5\u2011та', '6\u2011та', '7\u2011ма', '8\u2011ма']);
    expect(pairOrdinal(11)).toBe('11\u2011та');
    expect(pairOrdinalLabel(2)).toBe('2\u2011га пара');
  });

  it('знахідний відмінок: «перенесено на 3-тю пару»', () => {
    expect([1, 2, 3, 5, 7].map(pairOrdinalAccusative)).toEqual(['1\u2011шу', '2\u2011гу', '3\u2011тю', '5\u2011ту', '7\u2011му']);
  });

  it('дефіс нерозривний, щоб «3-» і «ї» не розійшлися по рядках; для копіювання й диктора — звичайний', () => {
    expect(pairOrdinalGenitive(3)).not.toContain('-');
    expect(plainHyphens(`з ${pairOrdinalGenitive(3)} пари`)).toBe('з 3-ї пари');
  });

  it('родовий відмінок і тиждень', () => {
    expect(`з ${pairOrdinalGenitive(4)} пари`).toBe('з 4\u2011ї пари');
    expect(weekOrdinal(10)).toBe('10\u2011й тиждень');
  });
});
