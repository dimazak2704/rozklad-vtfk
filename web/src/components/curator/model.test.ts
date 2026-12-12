import { describe, expect, it } from 'vitest';
import { compareByRisk, hoursLevel, type CuratorOverviewDto, type CuratorStudentLineDto } from '@/api/curator';
import { hoursSentence, levelWord } from './labels';
import { factsOf, groupByDay, heatStep } from './model';

const student = (lastName: string) => ({ id: lastName, lastName, firstName: 'Іван', middleName: null, fullName: `${lastName} Іван`, shortName: `${lastName} І.` });
const line = (lastName: string, unexcused: number, level: CuratorStudentLineDto['level']): CuratorStudentLineDto => ({
  student: student(lastName),
  hours: { total: unexcused, excused: 0, unexcused },
  level,
});

function overview(patch: Partial<CuratorOverviewDto> = {}): CuratorOverviewDto {
  return {
    group: { id: 'g', code: '4КІ1', course: 4 },
    semester: { id: 's', name: 'I семестр', startsOn: '2026-09-01', endsOn: '2026-12-30' },
    asOf: '2026-11-19',
    studentCount: 25,
    thresholds: { warnHours: 20, criticalHours: 40, scope: 'SEMESTER' },
    hours: { total: 0, excused: 0, unexcused: 0 },
    month: { month: '2026-11', hours: { total: 0, excused: 0, unexcused: 0 } },
    attention: [],
    excuses: { count: 0, activeToday: 0 },
    ...patch,
  };
}

describe('пороги пропусків', () => {
  it('поріг досягнуто — рівень вищий (межі 20 і 40 включно)', () => {
    const t = { warnHours: 20, criticalHours: 40 };
    expect(hoursLevel(19, t)).toBe('OK');
    expect(hoursLevel(20, t)).toBe('WARN');
    expect(hoursLevel(39, t)).toBe('WARN');
    expect(hoursLevel(40, t)).toBe('CRITICAL');
    expect(levelWord('CRITICAL', t)).toBe('від 40 год');
    expect(levelWord('OK', t)).toBeNull();
  });

  it('найгірші першими: рівень, години, прізвище', () => {
    const sorted = [line('Бондар', 22, 'WARN'), line('Ткач', 44, 'CRITICAL'), line('Антонюк', 22, 'WARN'), line('Гнатюк', 30, 'WARN')].sort(compareByRisk);
    expect(sorted.map((l) => l.student.lastName)).toEqual(['Ткач', 'Гнатюк', 'Антонюк', 'Бондар']);
  });

  it('насиченість клітинки: порожньо, пара, кілька пар, тиждень', () => {
    expect([0, 2, 3, 6, 7, 40].map(heatStep)).toEqual([0, 1, 2, 2, 3, 3]);
  });
});

describe('факти огляду', () => {
  it('нулі сказано словами, без цифри 0', () => {
    const facts = factsOf(overview());
    expect(facts.every((fact) => fact.figure === null)).toBe(true);
    expect(facts.map((fact) => fact.noun)).toEqual(['Пропусків ще немає', 'Ніхто не дійшов до порогу', 'За листопад без прогулів', 'Довідок ще немає']);
  });

  it('числа з іменниками; червоним лише коли хтось перейшов другий поріг', () => {
    const facts = factsOf(
      overview({
        hours: { total: 270, excused: 74, unexcused: 196 },
        month: { month: '2026-11', hours: { total: 70, excused: 6, unexcused: 64 } },
        attention: [line('Ткач', 44, 'CRITICAL'), line('Бондар', 22, 'WARN')],
        excuses: { count: 2, activeToday: 1 },
      }),
    );
    expect(facts.map((f) => [f.figure, f.noun])).toEqual([
      ['196', 'годин без причини'],
      ['2', 'студенти від 20 год'],
      ['64', 'години за листопад'],
      ['2', 'довідки'],
    ]);
    expect(facts[1]?.tone).toBe('danger');
    expect(facts[1]?.caption).toBe('З них 1 — від 40 год за семестр.');
    expect(factsOf(overview({ attention: [line('Бондар', 22, 'WARN')] }))[1]?.tone).toBeUndefined();
  });

  it('речення про години студента', () => {
    expect(hoursSentence({ total: 0, excused: 0, unexcused: 0 })).toBe('Пропусків немає.');
    expect(hoursSentence({ total: 6, excused: 0, unexcused: 6 })).toBe('6 годин без поважної причини.');
    expect(hoursSentence({ total: 4, excused: 4, unexcused: 0 })).toBe('4 години, усі з поважної причини.');
    expect(hoursSentence({ total: 56, excused: 12, unexcused: 44 })).toBe('44 години без поважної причини, ще 12 — поважні.');
  });

  it('пропуски студента групуються за днями в порядку сервера', () => {
    const item = (date: string, pair: number) => ({ date, pair, discipline: null, mark: 'н', hours: 2, excusedBy: null, excuseId: null });
    const days = groupByDay([item('2026-11-11', 1), item('2026-11-11', 2), item('2026-11-05', 3)]);
    expect(days.map((d) => [d.date, d.items.length])).toEqual([
      ['2026-11-11', 2],
      ['2026-11-05', 1],
    ]);
  });
});
