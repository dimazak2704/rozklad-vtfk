import { describe, expect, it } from 'vitest';
import type { DayDto, LessonView } from '@/api/types';
import { mySubgroupDay, studentContext } from './today';

const lesson = (id: string, subgroup: number) => ({ id, pair: 1, subgroup }) as unknown as LessonView;
const day = { date: '2026-11-10', studyDay: true, lessons: [lesson('all', 0), lesson('first', 1), lesson('second', 2)] } as unknown as DayDto;

describe('день моєї підгрупи', () => {
  it('лишає пари всієї групи й моєї підгрупи', () => {
    expect(mySubgroupDay(day, [1]).lessons.map((l) => l.id)).toEqual(['all', 'first']);
    expect(mySubgroupDay(day, [2]).lessons.map((l) => l.id)).toEqual(['all', 'second']);
  });

  it('кілька підгруп (різні дисципліни) — пари кожної з них', () => {
    expect(mySubgroupDay(day, [1, 2]).lessons).toHaveLength(3);
  });

  it('без підгруп у профілі — увесь день групи, а не порожній', () => {
    expect(mySubgroupDay(day, [])).toBe(day);
  });

  it('не змінює вихідний день', () => {
    mySubgroupDay(day, [1]);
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
