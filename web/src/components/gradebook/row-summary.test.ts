import { describe, expect, it } from 'vitest';
import { entriesByKey } from '@/api/gradebook';
import type { GradebookMarkDto } from '@/api/types';
import { TEST_MARK_ABSENT, testColumn, testEntry, testStudent } from '@/test/gradebook';
import {
  highlightRules,
  LATE_MARK_ID,
  nextSort,
  parseSort,
  passedLessonHours,
  searchStudents,
  sortParam,
  sortStudents,
  statsByStudent,
  summaryText,
  type RowStats,
} from './row-summary';

const LATE: GradebookMarkDto = { ...TEST_MARK_ABSENT, id: LATE_MARK_ID, code: 'в', meaning: 'Запізнився', absence: false };
const EXCUSED: GradebookMarkDto = { ...TEST_MARK_ABSENT, id: 'mark-ill', code: 'хв', meaning: 'Хворів', excused: true, absenceHours: 1 };
const MARKS = [TEST_MARK_ABSENT, LATE, EXCUSED];

describe('підсумок рядка', () => {
  it('середнє, кількість оцінок, години пропусків (з поважними окремо) і запізнення', () => {
    const columns = [0, 1, 2, 3, 4].map((i) => testColumn(i));
    const entries = entriesByKey([
      testEntry(0, 0, { grade: 5 }),
      testEntry(1, 0, { grade: 4 }),
      testEntry(2, 0, { markId: TEST_MARK_ABSENT.id }),
      testEntry(3, 0, { markId: EXCUSED.id }),
      testEntry(4, 0, { grade: 3, markId: LATE_MARK_ID }),
    ]);
    const stats = statsByStudent([testStudent(0)], columns, entries, MARKS, 2).get('student-0');
    expect(stats).toMatchObject({ average: 4, gradedCount: 3, absenceHours: 3, excusedHours: 1, lates: 1 });
  });

  it('пропуски не рахуються в прихованих, без пари, власних стовпцях і поза членством у групі', () => {
    const columns = [
      testColumn(0, { state: 'HIDDEN' }),
      testColumn(1, { state: 'ORPHANED' }),
      testColumn(2, { kind: 'CUSTOM' }),
      testColumn(3),
      testColumn(4),
    ];
    const student = testStudent(0, { memberFrom: '2026-09-05' });
    const entries = entriesByKey([0, 1, 2, 3, 4].map((i) => testEntry(i, 0, { markId: TEST_MARK_ABSENT.id })));
    expect(statsByStudent([student], columns, entries, MARKS, 2).get('student-0')?.absenceHours).toBe(2);
  });
});

const stat = (average: number | null, absenceHours = 0): RowStats => ({
  average,
  gradedCount: average === null ? 0 : 1,
  lastControlPeriod: null,
  twos: 0,
  notCertified: 0,
  absenceHours,
  excusedHours: 0,
  lates: 0,
});

describe('сортування за підсумком', () => {
  const students = [testStudent(0), testStudent(1), testStudent(2), testStudent(3)];
  const stats = new Map([
    ['student-0', stat(4.5, 2)],
    ['student-1', stat(null, 8)],
    ['student-2', stat(3.2, 8)],
    ['student-3', stat(4.5, 0)],
  ]);

  it('пропуски спершу найбільші, рівні — за списком групи', () => {
    expect(sortStudents(students, stats, { key: 'absences', direction: 'desc' }).map((s) => s.position)).toEqual([2, 3, 1, 4]);
  });

  it('без середнього — завжди внизу, в обидва боки', () => {
    expect(sortStudents(students, stats, { key: 'average', direction: 'asc' }).map((s) => s.position)).toEqual([3, 1, 4, 2]);
    expect(sortStudents(students, stats, { key: 'average', direction: 'desc' }).map((s) => s.position)).toEqual([1, 4, 3, 2]);
  });

  it('клік по заголовку: перший напрямок → протилежний → порядок списку; параметр адреси туди й назад', () => {
    expect(nextSort(null, 'absences')).toEqual({ key: 'absences', direction: 'desc' });
    expect(nextSort({ key: 'absences', direction: 'desc' }, 'absences')).toEqual({ key: 'absences', direction: 'asc' });
    expect(nextSort({ key: 'absences', direction: 'asc' }, 'absences')).toBeNull();
    expect(nextSort({ key: 'absences', direction: 'asc' }, 'average')).toEqual({ key: 'average', direction: 'asc' });
    expect(parseSort(sortParam({ key: 'lates', direction: 'desc' }))).toEqual({ key: 'lates', direction: 'desc' });
    expect(parseSort('name-desc')).toBeNull();
    expect(parseSort('average')).toBeNull();
    expect(parseSort(null)).toBeNull();
  });
});

describe('правила підсвітки', () => {
  it('середній нижче «задовільно» і чверть пропущених годин', () => {
    expect(highlightRules(stat(2.99), 2, 20)).toEqual(['risk']);
    expect(highlightRules(stat(3), 2, 20)).toEqual([]);
    expect(highlightRules(stat(3.5, 5), 2, 20)).toEqual(['absences']);
    expect(highlightRules(stat(2.5, 6), 2, 20)).toEqual(['risk', 'absences']);
    expect(highlightRules(stat(null, 0), 2, 0)).toEqual([]);
    expect(highlightRules(stat(4.5, 5), 3, 20)).toEqual(['absences']);
    expect(highlightRules(stat(3.9), 3, 20)).toEqual(['risk']);
  });

  it('минулі години — лише пари до сьогодні включно', () => {
    const columns = [testColumn(0), testColumn(1, { kind: 'CUSTOM' }), testColumn(2), testColumn(9)];
    expect(passedLessonHours(columns, '2026-09-03', 2)).toBe(4);
  });
});

describe('текст і пошук', () => {
  it('середнє з комою, порожньо — тире', () => {
    expect(summaryText(stat(4.375), 'average')).toBe('4,38');
    expect(summaryText(stat(null), 'average')).toBe('—');
    expect(summaryText(stat(4, 6), 'absences')).toBe('6');
  });

  it('пошук без огляду на регістр і апостроф, за повним і коротким імʼям', () => {
    const students = [testStudent(0), testStudent(1, { student: { ...testStudent(1).student, fullName: 'Мʼякота Ольга Іванівна', shortName: 'Мʼякота О. І.' } })];
    expect(searchStudents(students, 'мяк')).toEqual(['student-1']);
    expect(searchStudents(students, 'СТУДЕНТ01')).toEqual(['student-0']);
    expect(searchStudents(students, '  ')).toEqual([]);
  });
});
