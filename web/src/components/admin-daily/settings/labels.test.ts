import { describe, expect, it } from 'vitest';
import type { BellProfileDto } from '@/api/types';
import { APPROVAL_OPTIONS, profileSummary } from './labels';

/** Профіль дзвінків: `monday` пар з понеділка по четвер і `friday` у пʼятницю. */
const profile = (monday: number, friday: number): BellProfileDto => ({
  id: 'p',
  name: 'Профіль',
  active: true,
  defaultProfile: true,
  version: 0,
  slots: ([1, 5] as const).flatMap((weekday) =>
    Array.from({ length: weekday === 1 ? monday : friday }, (_, index) => ({ weekday, pair: index + 1, startsAt: '08:30', endsAt: '09:30' })),
  ),
});

describe('profileSummary', () => {
  it.each([
    [1, 1, 'Пн–Пт: 1 пара з 08:30'],
    [4, 4, 'Пн–Пт: 4 пари з 08:30'],
    [8, 8, 'Пн–Пт: 8 пар з 08:30'],
    [4, 3, 'Пн–Чт: 4 пари з 08:30, пт: 3'],
  ])('%i пар у понеділок, %i у пʼятницю', (monday, friday, text) => {
    expect(profileSummary(profile(monday, friday)).replaceAll('\u00a0', ' ')).toBe(text);
  });
});

it('відповідь викладача названо так, щоб вона збігалася і з кабінетом («Підтверджую»), і з ботом («Добре»)', () => {
  const notify = APPROVAL_OPTIONS.find((option) => option.value === 'NOTIFY');
  expect(notify?.description).toBe('Заміна діє одразу. Викладач може підтвердити її або відповісти «Не можу».');
});
