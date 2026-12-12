import type { MeStudent } from '@/api/me';

/** Рядок контексту під заголовком: «4КІ1, 1 підгрупа», «4КІ1, підгрупи 1 і 2» або лише код групи. */
export function studentContext(student: Pick<MeStudent, 'groupCode' | 'subgroups'>): string {
  const { groupCode, subgroups } = student;
  if (subgroups.length === 0) return groupCode;
  if (subgroups.length === 1) return `${groupCode}, ${subgroups[0]} підгрупа`;
  const head = subgroups.slice(0, -1).join(', ');
  return `${groupCode}, підгрупи ${head} і ${subgroups[subgroups.length - 1]}`;
}
