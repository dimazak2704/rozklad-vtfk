import { describe, expect, it } from 'vitest';
import type { BellSlotDto } from '@/api/types';
import { changePairNumbers, changePairs, changeTimes, changeTimeText } from './change-pairs';

const BELLS: BellSlotDto[] = [
  { pair: 1, startsAt: '08:30', endsAt: '09:30' },
  { pair: 2, startsAt: '09:40', endsAt: '10:40' },
  { pair: 3, startsAt: '11:00', endsAt: '12:00' },
];

describe('пари зміни', () => {
  it('одна пара чи кілька поспіль — словами й номерами', () => {
    expect(changePairs({ pairFrom: 2, pairTo: 2 })).toBe('2\u00a0пара');
    expect(changePairs({ pairFrom: 1, pairTo: 3 })).toBe('1–3\u00a0пари');
    expect(changePairNumbers({ pairFrom: 2, pairTo: 2 })).toEqual([2]);
    expect(changePairNumbers({ pairFrom: 1, pairTo: 3 })).toEqual([1, 2, 3]);
  });

  it('час — від початку першої до кінця останньої пари', () => {
    expect(changeTimes({ pairFrom: 2, pairTo: 2 }, BELLS)).toEqual({ startsAt: '09:40', endsAt: '10:40' });
    expect(changeTimes({ pairFrom: 1, pairTo: 3 }, BELLS)).toEqual({ startsAt: '08:30', endsAt: '12:00' });
  });

  it('час коротко: одна пара — початок, кілька — від і до, без дзвінків — нічого', () => {
    expect(changeTimeText({ pairFrom: 2, pairTo: 2 }, BELLS)).toBe('09:40');
    expect(changeTimeText({ pairFrom: 2, pairTo: 3 }, BELLS)).toBe('09:40–12:00');
    // останньої пари в профілі немає: лише початок, без вигаданого кінця
    expect(changeTimeText({ pairFrom: 3, pairTo: 4 }, BELLS)).toBe('11:00');
    expect(changeTimeText({ pairFrom: 2, pairTo: 3 })).toBeNull();
  });

  it('дзвінків ще немає або пари немає в профілі — без часу, а не з чужим', () => {
    expect(changeTimes({ pairFrom: 2, pairTo: 2 })).toEqual({ startsAt: null, endsAt: null });
    expect(changeTimes({ pairFrom: 3, pairTo: 4 }, BELLS)).toEqual({ startsAt: '11:00', endsAt: null });
  });
});
