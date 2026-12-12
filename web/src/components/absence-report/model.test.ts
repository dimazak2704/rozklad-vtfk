import { describe, expect, it } from 'vitest';
import type { AbsenceLineDto, GroupAbsenceReportDto } from '@/api/absence-report';
import { monthBounds } from '@/api/absence-report';
import { barShares, byMissed, disciplineLine, hoursOf, membershipNote, periodWords, splitWords, summary } from './model';

const NBSP = ' ';
const STP = { id: 'd1', shortName: 'СТП', name: 'Сучасні технології проєктування', color: null };
const BD = { id: 'd2', shortName: 'БД', name: 'Бази даних', color: null };

function line(id: string, total: number, excused: number, extra: Partial<AbsenceLineDto> = {}): AbsenceLineDto {
  return {
    student: { id, fullName: `Студент ${id}`, shortName: `Студент ${id}.` },
    joined: null,
    left: null,
    hours: { total, excused, unexcused: total - excused },
    disciplines: total > 0 ? [{ disciplineId: 'd1', total, excused, unexcused: total - excused }] : [],
    ...extra,
  };
}

function report(overrides: Partial<GroupAbsenceReportDto> = {}): GroupAbsenceReportDto {
  return {
    group: { id: 'g1', code: '4КІ1', course: 4 },
    curator: null,
    from: '2026-10-01',
    to: '2026-10-31',
    today: '2026-11-20',
    month: true,
    disciplines: [BD, STP],
    students: [line('a', 6, 2), line('b', 0, 0)],
    totals: { hours: { total: 6, excused: 2, unexcused: 4 }, disciplines: [], students: 25, studentsWithAbsences: 12 },
    ...overrides,
  };
}

describe('звіт про пропуски словами', () => {
  it('головне речення й поділ на поважні та неповажні', () => {
    expect(summary(report())).toEqual({
      title: `У жовтні 4КІ1 пропустила 6${NBSP}год`,
      detail: `Поважні — 2${NBSP}год, неповажні — 4${NBSP}год. Пропуски у 12 з 25${NBSP}студентів.`,
    });
    const allUnexcused = report({ totals: { hours: { total: 4, excused: 0, unexcused: 4 }, disciplines: [], students: 21, studentsWithAbsences: 1 } });
    expect(summary(allUnexcused).detail).toBe(`Усі без поважної причини. Пропуски у 1 з 21${NBSP}студента.`);
    const allExcused = report({ totals: { hours: { total: 4, excused: 4, unexcused: 0 }, disciplines: [], students: 2, studentsWithAbsences: 1 } });
    expect(summary(allExcused).detail).toMatch(/^Усі з поважної причини\./);
  });

  it('нулі — словами, без чисел', () => {
    const none = report({ totals: { hours: { total: 0, excused: 0, unexcused: 0 }, disciplines: [], students: 25, studentsWithAbsences: 0 } });
    expect(summary(none)).toEqual({ title: 'У жовтні у 4КІ1 пропусків немає.', detail: null });
    const empty = report({ totals: { hours: { total: 0, excused: 0, unexcused: 0 }, disciplines: [], students: 0, studentsWithAbsences: 0 } });
    expect(summary(empty).title).toBe('У жовтні у групі 4КІ1 не було студентів.');
  });

  it('довільний період — датами', () => {
    expect(periodWords({ from: '2026-10-01', to: '2026-10-15', month: false })).toBe('з 01.10.2026 по 15.10.2026');
  });

  it('позначка про неповний період у групі', () => {
    expect(membershipNote({ joined: null, left: null })).toBeNull();
    expect(membershipNote({ joined: '2026-10-12', left: null })).toBe('у групі з 12.10.2026');
    expect(membershipNote({ joined: null, left: '2026-10-20' })).toBe('у групі до 20.10.2026');
    expect(membershipNote({ joined: '2026-10-05', left: '2026-10-20' })).toBe('у групі з 05.10.2026 до 20.10.2026');
  });

  it('дисципліни рядка, поділ словами, години дисципліни', () => {
    const l = line('a', 6, 2, {
      disciplines: [
        { disciplineId: 'd2', total: 2, excused: 0, unexcused: 2 },
        { disciplineId: 'd1', total: 4, excused: 2, unexcused: 2 },
      ],
    });
    expect(disciplineLine(l, [BD, STP])).toBe(`БД${NBSP}2 · СТП${NBSP}4`);
    expect(hoursOf(l.disciplines, 'd1')).toBe(4);
    expect(hoursOf(l.disciplines, 'x')).toBeNull();
    expect(splitWords({ total: 0, excused: 0, unexcused: 0 })).toBe('без пропусків');
    expect(splitWords({ total: 4, excused: 0, unexcused: 4 })).toBe('усі неповажні');
    expect(splitWords({ total: 4, excused: 4, unexcused: 0 })).toBe('усі поважні');
    expect(splitWords({ total: 6, excused: 2, unexcused: 4 })).toBe('2 поважні, 4 неповажні');
  });

  it('смужка — частки від найбільшого, порожня для нулів', () => {
    expect(barShares({ excused: 2, unexcused: 4 }, 12)).toEqual({ unexcused: (4 / 12) * 100, excused: (2 / 12) * 100 });
    expect(barShares({ excused: 0, unexcused: 0 }, 0)).toEqual({ unexcused: 0, excused: 0 });
  });

  it('на телефоні спершу найбільше годин, за рівних — більше неповажних', () => {
    const ordered = byMissed([line('a', 4, 4), line('b', 6, 2), line('c', 0, 0), line('d', 4, 0), line('e', 4, 0)]);
    expect(ordered.map((l) => l.student.id)).toEqual(['b', 'd', 'e', 'a', 'c']);
    expect(byMissed([line('x', 4, 0), line('y', 8, 8)]).map((l) => l.student.id)).toEqual(['y', 'x']);
  });

  it('межі місяця', () => {
    expect(monthBounds('2026-10')).toEqual({ from: '2026-10-01', to: '2026-10-31' });
    expect(monthBounds('2028-02')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
  });
});
