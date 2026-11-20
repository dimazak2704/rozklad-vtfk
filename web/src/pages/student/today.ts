import type { DayDto } from '@/api/types';
import type { MeStudent } from '@/api/me';

/**
 * День лише з парами моєї підгрупи: заняття всієї групи (підгрупа 0) і моїх підгруп. Без підгруп у профілі
 * (core ще не розподілив) — увесь день групи, щоб не сховати пару, на яку студент таки має йти.
 */
export function mySubgroupDay(day: DayDto, subgroups: readonly number[]): DayDto {
  if (subgroups.length === 0) return day;
  return { ...day, lessons: day.lessons.filter((lesson) => lesson.subgroup === 0 || subgroups.includes(lesson.subgroup)) };
}

/** Рядок контексту під заголовком: «4КІ1, 1 підгрупа», «4КІ1, підгрупи 1 і 2» або лише код групи. */
export function studentContext(student: Pick<MeStudent, 'groupCode' | 'subgroups'>): string {
  const { groupCode, subgroups } = student;
  if (subgroups.length === 0) return groupCode;
  if (subgroups.length === 1) return `${groupCode}, ${subgroups[0]} підгрупа`;
  const head = subgroups.slice(0, -1).join(', ');
  return `${groupCode}, підгрупи ${head} і ${subgroups[subgroups.length - 1]}`;
}
