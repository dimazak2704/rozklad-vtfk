import type { DayDto } from '@/api/types';
import type { MeStudent, MeSubgroupAssignment } from '@/api/me';

/**
 * День лише з парами моєї підгрупи: заняття всієї групи (підгрупа 0) і моїх підгруп. Для кожної пари діє поділ
 * її дисципліни, якщо він є, інакше поділ за замовчуванням (як у core, StudentProfileContributor). Немає жодного —
 * пару лишаємо: краще показати зайву, ніж сховати ту, на яку студент таки має йти. Без підгруп у профілі (core ще не
 * розподілив) — увесь день групи.
 */
export function mySubgroupDay(day: DayDto, assignments: readonly MeSubgroupAssignment[]): DayDto {
  if (assignments.length === 0) return day;
  const general = assignments.filter((a) => a.disciplineId === null).map((a) => a.number);
  const mine = (disciplineId: string): readonly number[] => {
    const own = assignments.filter((a) => a.disciplineId === disciplineId).map((a) => a.number);
    return own.length > 0 ? own : general;
  };
  return {
    ...day,
    lessons: day.lessons.filter((lesson) => {
      if (lesson.subgroup === 0) return true;
      const numbers = mine(lesson.discipline.id);
      return numbers.length === 0 || numbers.includes(lesson.subgroup);
    }),
  };
}

/** Рядок контексту під заголовком: «4КІ1, 1 підгрупа», «4КІ1, підгрупи 1 і 2» або лише код групи. */
export function studentContext(student: Pick<MeStudent, 'groupCode' | 'subgroups'>): string {
  const { groupCode, subgroups } = student;
  if (subgroups.length === 0) return groupCode;
  if (subgroups.length === 1) return `${groupCode}, ${subgroups[0]} підгрупа`;
  const head = subgroups.slice(0, -1).join(', ');
  return `${groupCode}, підгрупи ${head} і ${subgroups[subgroups.length - 1]}`;
}
