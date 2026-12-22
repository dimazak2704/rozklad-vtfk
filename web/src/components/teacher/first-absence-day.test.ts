import { describe, expect, it } from 'vitest';
import type { DayDto, LessonView } from '@/api/types';
import { awaitingDecisionNote, firstAbsenceDay } from './my-day';

function lesson(pair: number, endsAt: string | null, teacherId = 'me', kind: LessonView['kind'] = 'REGULAR'): LessonView {
  return {
    id: `l-${pair}-${teacherId}`,
    pair,
    startsAt: '08:30',
    endsAt,
    discipline: { id: 'd1', shortName: 'СТП', name: 'Сучасні технології проєктування', color: null },
    teacher: { id: teacherId, shortName: 'Т', displayName: 'Т' },
    room: { id: 'r1', name: '14', type: 'CLASSROOM' },
    group: { id: 'g1', code: '4КІ2', course: 4 },
    subgroup: 0,
    kind,
    online: false,
    original: null,
    reasonText: null,
    changeId: null,
  };
}

const day = (date: string, lessons: LessonView[]): DayDto => ({ date, weekday: 1, weekdayLabel: '', parity: 'NUMERATOR', studyDay: true, note: null, lessons });
const NOON = 12 * 60;

describe('firstAbsenceDay: з якого дня починає форма відсутності', () => {
  it('попереду чи саме зараз є моя пара — сьогодні', () => {
    expect(firstAbsenceDay([day('2026-11-19', [lesson(1, '09:30'), lesson(4, '13:10')])], '2026-11-19', 'me', NOON)).toBe('2026-11-19');
    expect(firstAbsenceDay([day('2026-11-19', [lesson(3, '12:01')])], '2026-11-19', 'me', NOON)).toBe('2026-11-19');
  });

  it('остання пара скінчилася — наступний навчальний день; після пʼятниці це понеділок', () => {
    expect(firstAbsenceDay([day('2026-11-19', [lesson(1, '09:30'), lesson(3, '12:00')])], '2026-11-19', 'me', NOON)).toBe('2026-11-20');
    expect(firstAbsenceDay([day('2026-11-20', [lesson(1, '09:30')])], '2026-11-20', 'me', NOON)).toBe('2026-11-23');
  });

  it('сьогодні моїх пар немає: чужа й скасована не рахуються — наступний навчальний день', () => {
    const lessons = [lesson(5, '14:30', 'other'), lesson(6, '15:40', 'me', 'CANCELLED')];
    expect(firstAbsenceDay([day('2026-11-19', lessons)], '2026-11-19', 'me', NOON)).toBe('2026-11-20');
  });

  it('вихідний — понеділок; розклад невідомий чи пара без дзвінка — сьогодні', () => {
    expect(firstAbsenceDay(undefined, '2026-11-21', 'me', NOON)).toBe('2026-11-23');
    expect(firstAbsenceDay(undefined, '2026-11-19', 'me', NOON)).toBe('2026-11-19');
    expect(firstAbsenceDay([day('2026-11-19', [lesson(2, null)])], '2026-11-19', 'me', NOON)).toBe('2026-11-19');
  });

  it('без пар — далі, до першого дня з моєю парою, а не просто наступний навчальний', () => {
    const days = [day('2026-11-23', [lesson(2, '10:40')]), day('2026-11-19', []), day('2026-11-20', [lesson(1, '09:30', 'other')])];
    expect(firstAbsenceDay(days, '2026-11-19', 'me', NOON)).toBe('2026-11-23');
  });

  it('дні, на які відсутність уже внесено (і на окремі пари), минаємо', () => {
    const days = ['2026-11-19', '2026-11-20', '2026-11-23', '2026-11-24'].map((date) => day(date, [lesson(4, '13:10')]));
    const whole = { dateFrom: '2026-11-18', dateTo: '2026-11-20', pairs: null };
    const partly = { dateFrom: '2026-11-23', dateTo: '2026-11-23', pairs: [1] };
    expect(firstAbsenceDay(days, '2026-11-19', 'me', NOON, [whole])).toBe('2026-11-23');
    expect(firstAbsenceDay(days, '2026-11-19', 'me', NOON, [whole, partly])).toBe('2026-11-24');
    // розклад невідомий — однаково не на зайнятий день; вихідні після нього теж минаємо
    expect(firstAbsenceDay(undefined, '2026-11-19', 'me', NOON, [whole])).toBe('2026-11-23');
  });
});

describe('awaitingDecisionNote: дні, на які я відсутній, а рішення ще немає', () => {
  const absence = (dateFrom: string, dateTo: string, pairs: number[] | null = null) => ({ dateFrom, dateTo, pairs });
  const week = [
    day('2026-12-14', [lesson(1, '09:30'), lesson(2, '10:40')]),
    day('2026-12-15', [lesson(3, '12:00')]),
    day('2026-12-17', [lesson(3, '12:00'), lesson(5, '14:30')]),
  ];
  const note = (absences: Parameters<typeof awaitingDecisionNote>[1], today = '2026-12-10', days = week, minutes = NOON) =>
    awaitingDecisionNote(days, absences, 'me', today, minutes)?.replaceAll('\u00a0', ' ') ?? null;

  it('одне речення на всі відсутності тижня; окремі пари — з номерами', () => {
    expect(note([absence('2026-12-17', '2026-12-17', [3, 4]), absence('2026-12-14', '2026-12-15')])).toBe(
      'Ви відсутні 14–15 грудня і 17 грудня (3 пара). Що буде з вашими парами, вирішить диспетчер.',
    );
    expect(note([absence('2026-12-15', '2026-12-15')])).toBe('Ви відсутні 15 грудня. Що буде з вашою парою, вирішить диспетчер.');
  });

  it('сьогоднішні пари, що вже скінчилися, не чекають рішення', () => {
    const today = [absence('2026-12-14', '2026-12-14')];
    expect(note(today, '2026-12-14', week, 10 * 60)).toBe('Ви відсутні 14 грудня. Що буде з вашою парою, вирішить диспетчер.');
    expect(note(today, '2026-12-14', week, 18 * 60)).toBeNull();
  });

  it('минулі дні, дні без моїх пар і вже вирішені — без рядка', () => {
    expect(note([absence('2026-12-14', '2026-12-14')], '2026-12-15')).toBeNull();
    expect(note([absence('2026-12-16', '2026-12-16')])).toBeNull();
    expect(note([])).toBeNull();
    // пару скасовано чи віддано іншому в опублікованому розпорядженні
    const decided = [day('2026-12-14', [lesson(1, '09:30', 'me', 'CANCELLED'), lesson(2, '10:40', 'other')])];
    expect(note([absence('2026-12-14', '2026-12-14')], '2026-12-10', decided)).toBeNull();
  });
});
