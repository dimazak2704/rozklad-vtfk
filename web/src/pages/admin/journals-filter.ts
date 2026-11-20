import type { GradebookSummaryDto } from '@/api/types';
import { formatTeacherName } from '@/lib/teacher-name';

/** Пошук без регістру й апострофів: «обʼєкт» і «об'єкт» — те саме. */
function normalize(value: string): string {
  return value.toLocaleLowerCase('uk').replace(/[’'ʼ`]/g, '');
}

/** Чи підходить журнал під пошук за дисципліною або викладачем. */
export function matchesQuery(gradebook: GradebookSummaryDto, query: string): boolean {
  const needle = normalize(query.trim());
  if (!needle) return true;
  const haystack = [gradebook.discipline.name, ...gradebook.teachers.map((teacher) => formatTeacherName(teacher, 'grid'))];
  return haystack.some((text) => normalize(text).includes(needle));
}
