import { describe, expect, it } from 'vitest';
import type { CalendarPeriod } from '@/api/calendar';
import { parityActionLabel, parityConfirmation, parityConfirmationLines } from './parity-confirmation';

const week = {
  weekNumber: 12,
  weekStart: '2026-11-16',
  weekEnd: '2026-11-20',
  parity: 'NUMERATOR',
  computedParity: 'NUMERATOR',
} as const;

const ns = {
  id: 'p1',
  title: 'Основи національного спротиву',
  startsOn: '2026-11-09',
  endsOn: '2026-11-18',
  scope: 'GROUPS',
  courses: null,
  groupIds: ['g1'],
  groups: [{ id: 'g1', code: '4КІ2', course: 4 }],
  kind: 'PRACTICE',
  studyMode: null,
  periodKind: { id: 'k', code: 'НС', name: 'Національний спротив', color: null, effect: 'SUSPEND' },
} as unknown as CalendarPeriod;

describe('ручна парність тижня', () => {
  it('дія меню називає, що станеться', () => {
    expect(parityActionLabel(week)).toBe('Зробити знаменником…');
    expect(parityActionLabel({ parity: 'DENOMINATOR', computedParity: 'NUMERATOR' })).toBe('Повернути до чергування (чисельник)…');
  });

  it('майбутній тиждень: було → стане, увесь тиждень перебудується, як повернути', () => {
    const ask = parityConfirmation(week, '2026-11-10');
    expect(ask.title).toBe('Зробити 12\u2011й тиждень знаменником?');
    expect(ask.confirmLabel).toBe('Зробити знаменником');
    expect(ask.cancelLabel).toBe('Не змінювати');
    const { change, lines } = parityConfirmationLines(week, '2026-11-10');
    expect(change).toBe('Зараз: чисельник (за чергуванням) → стане: знаменник (вручну)');
    expect(lines[0]).toBe('Перебудується розклад усіх груп на 16–20 листопада: пари «чисельник» зникнуть, а «знаменник» зʼявляться. Студенти й викладачі побачать це одразу.');
    expect(lines.at(-1)).toBe('Повернути — Ctrl+Z або з журналу дій.');
  });

  it('посеред тижня називає дні, що перебудуються, і ті, що вже минули', () => {
    expect(parityConfirmationLines(week, '2026-11-19').lines[0]).toContain('на чт 19 і пт 20 листопада; пн–ср уже минули');
    expect(parityConfirmationLines(week, '2026-11-20').lines[0]).toContain('на пт 20 листопада; пн–чт уже минули');
    expect(parityConfirmationLines(week, '2026-11-17').lines[0]).toContain('на вт 17 – пт 20 листопада; пн уже минув');
    const crossMonth = { ...week, weekStart: '2026-09-28', weekEnd: '2026-10-02' } as const;
    expect(parityConfirmationLines(crossMonth, '2026-09-30').lines[0]).toContain('на ср 30 вересня – пт 2 жовтня');
  });

  it('повернення до чергування — своїми словами', () => {
    const back = parityConfirmation({ ...week, parity: 'DENOMINATOR', overridden: true }, '2026-11-18');
    expect(back.title).toBe('Повернути 12\u2011й тиждень до чергування?');
    expect(back.confirmLabel).toBe('Повернути до чергування');
    expect(parityConfirmationLines({ ...week, parity: 'DENOMINATOR', overridden: true }, '2026-11-18').change).toBe(
      'Зараз: знаменник (вручну) → стане: чисельник (за чергуванням)',
    );
  });

  it('тиждень, що вже минув: розклад не перебудовується — так і пишемо', () => {
    const { lines } = parityConfirmationLines(week, '2026-11-25');
    expect(lines[0]).toBe('Тиждень уже минув: розклад цих днів не зміниться, лише позначка тижня в календарі.');
    expect(lines.join(' ')).not.toContain('Перебудується');
  });

  it('називає періоди цього тижня — вони не зміняться', () => {
    expect(parityConfirmationLines(week, '2026-11-10', [ns]).lines).toContain('Періоди цього тижня не зміняться: Національний спротив (4КІ2).');
    expect(parityConfirmationLines({ ...week, weekStart: '2026-11-23', weekEnd: '2026-11-27' }, '2026-11-10', [ns]).lines.join(' ')).not.toContain('Періоди');
  });
});
