import { describe, expect, it } from 'vitest';
import type { DayDto, LessonView } from '@/api/types';
import { mySubgroupDay, studentContext } from './today';

const lesson = (id: string, subgroup: number, discipline = 'd-math') => ({ id, pair: 1, subgroup, discipline: { id: discipline } }) as unknown as LessonView;
const day = { date: '2026-11-10', studyDay: true, lessons: [lesson('all', 0), lesson('first', 1), lesson('second', 2)] } as unknown as DayDto;
const general = (...numbers: number[]) => numbers.map((number) => ({ disciplineId: null, number }));

describe('день моєї підгрупи', () => {
  it('лишає пари всієї групи й моєї підгрупи', () => {
    expect(mySubgroupDay(day, general(1)).lessons.map((l) => l.id)).toEqual(['all', 'first']);
    expect(mySubgroupDay(day, general(2)).lessons.map((l) => l.id)).toEqual(['all', 'second']);
  });

  it('поділ дисципліни переважає поділ за замовчуванням: на англійській — своя підгрупа', () => {
    const english = {
      date: '2026-11-10',
      studyDay: true,
      lessons: [lesson('math-1', 1), lesson('math-2', 2), lesson('eng-1', 1, 'd-english'), lesson('eng-2', 2, 'd-english')],
    } as unknown as DayDto;
    const assignments = [...general(1), { disciplineId: 'd-english', number: 2 }];
    expect(mySubgroupDay(english, assignments).lessons.map((l) => l.id)).toEqual(['math-1', 'eng-2']);
  });

  it('лише поділ однієї дисципліни — пари інших поділених дисциплін не ховаємо', () => {
    const mixed = {
      date: '2026-11-10',
      studyDay: true,
      lessons: [lesson('math-1', 1), lesson('math-2', 2), lesson('eng-1', 1, 'd-english'), lesson('eng-2', 2, 'd-english')],
    } as unknown as DayDto;
    expect(mySubgroupDay(mixed, [{ disciplineId: 'd-english', number: 2 }]).lessons.map((l) => l.id)).toEqual(['math-1', 'math-2', 'eng-2']);
  });

  it('без підгруп у профілі — увесь день групи, а не порожній', () => {
    expect(mySubgroupDay(day, [])).toBe(day);
  });

  it('не змінює вихідний день', () => {
    mySubgroupDay(day, general(1));
    expect(day.lessons).toHaveLength(3);
  });
});

describe('рядок контексту під заголовком', () => {
  it('група й підгрупа реченням, без «·»', () => {
    expect(studentContext({ groupCode: '4КІ1', subgroups: [1] })).toBe('4КІ1, 1 підгрупа');
    expect(studentContext({ groupCode: '4КІ1', subgroups: [1, 2] })).toBe('4КІ1, підгрупи 1 і 2');
    expect(studentContext({ groupCode: '4КІ1', subgroups: [1, 2, 3] })).toBe('4КІ1, підгрупи 1, 2 і 3');
    expect(studentContext({ groupCode: '4КІ1', subgroups: [] })).toBe('4КІ1');
  });
});
