import { describe, expect, it } from 'vitest';
import type { CalendarPeriod, CalendarWeek } from '@/api/calendar';
import type { PeriodEffect } from '@/api/types';
import { addDays } from '@/lib/date';
import {
  barLabel,
  barSpan,
  buildGantt,
  compactAudience,
  groupsByCourseOf,
  kindCodes,
  packLanes,
  periodTiming,
  semesterDays,
  semesterNowSentence,
  timingLabel,
  todayPosition,
  workingDays,
} from './semester-gantt';

/** 18 тижнів з 31.08.2026: 14-й — 30.11–04.12, знаменник. */
const weeks: CalendarWeek[] = Array.from({ length: 18 }, (_, i) => ({
  weekNumber: i + 1,
  weekStart: addDays('2026-08-31', i * 7),
  weekEnd: addDays('2026-08-31', i * 7 + 4),
  parity: i % 2 === 0 ? 'NUMERATOR' : 'DENOMINATOR',
  computedParity: i % 2 === 0 ? 'NUMERATOR' : 'DENOMINATOR',
  overridden: false,
})) as unknown as CalendarWeek[];

const G = {
  ki1: { id: 'g-4ki1', code: '4КІ1', course: 4 },
  ki2: { id: 'g-4ki2', code: '4КІ2', course: 4 },
  ki3: { id: 'g-4ki3', code: '4КІ3', course: 4 },
  ve3: { id: 'g-3ve', code: '3ВЕ', course: 3 },
  ea3: { id: 'g-3ea', code: '3ЕА', course: 3 },
};
const catalog = Object.values(G);

const KINDS: Record<string, { name: string; effect: PeriodEffect }> = {
  НС: { name: 'Національний спротив', effect: 'SUSPEND' },
  НП: { name: 'Практика', effect: 'SUSPEND' },
  І: { name: 'Сесія', effect: 'SUSPEND' },
  К: { name: 'Канікули', effect: 'DAY_OFF' },
  ФН: { name: 'Форма навчання', effect: 'ONLINE' },
};

let nextId = 1;
function period(code: string, startsOn: string, endsOn: string, audience: Partial<CalendarPeriod>): CalendarPeriod {
  const kind = KINDS[code] ?? { name: code, effect: 'INFO' as PeriodEffect };
  return {
    id: `p-${nextId++}`,
    semesterId: 's',
    kind: 'PRACTICE',
    title: kind.name,
    startsOn,
    endsOn,
    studyMode: null,
    orderNote: null,
    scope: 'GROUPS',
    courses: null,
    groupIds: null,
    groups: [],
    periodKind: { id: `k-${code}`, code, name: kind.name, color: null, effect: kind.effect },
    version: 0,
    ...audience,
  };
}
const groupsOf = (...groups: Array<(typeof G)[keyof typeof G]>) => ({ scope: 'GROUPS' as const, groups, groupIds: groups.map((g) => g.id) });

describe('графік семестру: дні й смуги', () => {
  const days = semesterDays(weeks);

  it('колонки — лише пн–пт: 18 тижнів дають 90 днів', () => {
    expect(days).toHaveLength(90);
    expect(days.slice(0, 6)).toEqual(['2026-08-31', '2026-09-01', '2026-09-02', '2026-09-03', '2026-09-04', '2026-09-07']);
  });

  it('період із середи стоїть із середи, а не з понеділка', () => {
    expect(barSpan({ startsOn: '2026-09-02', endsOn: '2026-09-08' }, days)).toEqual({ start: 2, end: 6 });
  });

  it('канікули 28–30.12 — три дні, а не цілий тиждень; вихідні обрізано до пт/пн', () => {
    expect(barSpan({ startsOn: '2026-12-28', endsOn: '2026-12-30' }, days)).toEqual({ start: 85, end: 87 });
    expect(barSpan({ startsOn: '2026-09-05', endsOn: '2026-09-13' }, days)).toEqual({ start: 5, end: 9 });
    expect(barSpan({ startsOn: '2026-09-05', endsOn: '2026-09-06' }, days)).toBeNull();
    expect(workingDays('2026-11-30', '2026-12-11')).toBe(10);
  });

  it('лінія «сьогодні»: середина дня, у вихідні — на початку понеділка, поза семестром — немає', () => {
    expect(todayPosition(days, '2026-12-03')).toBe(68.5);
    expect(todayPosition(days, '2026-12-05')).toBe(70);
    expect(todayPosition(days, '2027-02-01')).toBeNull();
    expect(todayPosition(days, '2026-08-01')).toBeNull();
  });

  it('смуги, що не перетинаються, ділять доріжку', () => {
    const { bars, lanes } = packLanes([
      { id: 'a', span: { start: 0, end: 9 } },
      { id: 'b', span: { start: 5, end: 14 } },
      { id: 'c', span: { start: 10, end: 19 } },
      { id: 'd', span: { start: 15, end: 20 } },
    ]);
    expect(lanes).toBe(2);
    expect(Object.fromEntries(bars.map((b) => [b.id, b.lane]))).toEqual({ a: 0, b: 1, c: 0, d: 1 });
  });
});

describe('графік семестру: рядки й підписи', () => {
  const byCourse = groupsByCourseOf(catalog, []);
  const ns = period('НС', '2026-11-30', '2026-12-11', groupsOf(G.ki2));
  const session = period('І', '2026-12-14', '2026-12-25', groupsOf(G.ve3, G.ea3, G.ki1));
  const online = period('ФН', '2026-09-01', '2026-10-31', { scope: 'COURSES', courses: [3], studyMode: 'ONLINE' });
  const offline = period('ФН', '2026-09-01', '2026-10-31', { ...groupsOf(G.ki1, G.ki2, G.ki3), studyMode: 'OFFLINE' });
  const holidays = period('К', '2026-12-28', '2026-12-30', { scope: 'ALL' });
  const model = buildGantt({ weeks, periods: [ns, session, online, offline, holidays], groupsByCourse: byCourse, today: '2026-12-03' });

  it('період груп — у рядку кожного курсу, який він зачіпає; «для всіх» — у рядку «Увесь коледж» і штрихуванням', () => {
    const course = (n: number) => model.courses.find((c) => c.course === n);
    expect(course(3)?.row.bars.map((b) => b.period.id)).toEqual([online.id, session.id]);
    expect(course(4)?.row.bars.map((b) => b.period.id).sort()).toEqual([ns.id, session.id, offline.id].sort());
    expect(course(4)?.row.caption).toBe('3 групи');
    expect(course(4)?.groups.find((g) => g.label === '4КІ2')?.bars.map((b) => b.period.id).sort()).toEqual([ns.id, offline.id].sort());
    expect(model.all.bars.map((b) => b.period.id)).toEqual([holidays.id]);
    expect(model.dayOff).toEqual([{ start: 85, end: 87 }]);
    expect(model.denominator[0]).toEqual({ start: 5, end: 9 });
  });

  it('у курсі: назва виду, якщо охоплено весь курс, інакше коди груп (не більше двох) і код виду', () => {
    expect(barLabel(session, { kind: 'course', course: 3 }, byCourse).label).toBe('Сесія');
    expect(barLabel(session, { kind: 'course', course: 4 }, byCourse).label).toBe('4КІ1 · І');
    expect(barLabel(ns, { kind: 'course', course: 4 }, byCourse).label).toBe('4КІ2 · НС');
    const many = period('НП', '2026-09-07', '2026-09-18', groupsOf(G.ki3, G.ki1));
    const byCourseWithMore = groupsByCourseOf([...catalog, { id: 'g-4x', code: '4РТ1', course: 4 }], []);
    expect(barLabel({ ...many, groups: [G.ki3, G.ki1, G.ki2], groupIds: [G.ki3.id, G.ki1.id, G.ki2.id] }, { kind: 'course', course: 4 }, byCourseWithMore).label).toBe(
      '4КІ1, 4КІ2 +1 · НП',
    );
  });

  it('форма навчання каже режим; «Очно» — нейтральна смуга', () => {
    const course4 = model.courses.find((c) => c.course === 4);
    const bar = course4?.row.bars.find((b) => b.period.id === offline.id);
    expect(bar).toMatchObject({ label: 'Очно', neutral: true, past: true });
    expect(model.courses.find((c) => c.course === 3)?.row.bars[0]).toMatchObject({ label: 'Дистанційно', neutral: false });
  });

  it('коротко «кого»: перелік, що збирає весь курс, — це курс', () => {
    expect(compactAudience(session, byCourse)).toBe('3 курс, 4КІ1');
    expect(compactAudience(ns, byCourse)).toBe('4КІ2');
    expect(compactAudience(holidays, byCourse)).toBe('усі групи');
  });

  it('час періоду: іде (ще N навчальних днів), минув, почнеться через N днів', () => {
    expect(timingLabel(periodTiming(ns, '2026-12-03'))).toBe('Іде зараз, ще 7 навчальних днів');
    expect(timingLabel(periodTiming(offline, '2026-12-03'))).toBe('Минув');
    expect(timingLabel(periodTiming(session, '2026-12-03'))).toBe('Почнеться через 11 днів');
  });

  it('речення про зараз: тиждень і парність, що триває, що далі', () => {
    expect(semesterNowSentence({ weeks, periods: [ns, session, online, holidays], groupsByCourse: byCourse, today: '2026-12-03' })).toBe(
      'Зараз 14\u2011й тиждень, знаменник. Триває: Національний спротив (4КІ2) до 11 грудня. Далі з 14 грудня: Сесія (3 курс, 4КІ1).',
    );
    expect(semesterNowSentence({ weeks, periods: [], groupsByCourse: byCourse, today: '2027-02-01' })).toBe('Семестр завершився.');
    expect(semesterNowSentence({ weeks, periods: [], groupsByCourse: byCourse, today: '2026-08-20' })).toBe('Семестр почнеться 31 серпня.');
  });
});

describe('коди видів для легенди', () => {
  const period = (code: string, name: string) =>
    ({ kind: 'PRACTICE', periodKind: { id: code, code, name, color: null, effect: 'SUSPEND' } }) as unknown as CalendarPeriod;

  it('кожен код один раз, за абеткою; код, що збігається з назвою, не потрібен', () => {
    expect(kindCodes([period('І', 'Сесія'), period('ЗУ', 'Збори'), period('І', 'Сесія'), period('Практика', 'Практика')])).toEqual([
      { code: 'ЗУ', name: 'Збори' },
      { code: 'І', name: 'Сесія' },
    ]);
    expect(kindCodes([])).toEqual([]);
  });
});
