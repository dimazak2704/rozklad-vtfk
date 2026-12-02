/**
 * Смужка «Розклад дня» біля варіанта заміни: пари 1–8 однієї дати з публічного розкладу викладача чи групи.
 * Чиста функція, щоб її легко тестувати.
 */
import type { LessonView, ScheduleDto } from '@/api/types';

/** Пар у смужці: 1–8, як у дзвінках коледжу; пізніша пара (рідко) розширює смужку. */
export const DAY_PAIRS = 8;

export interface DayCell {
  pair: number;
  /** Коротко для клітинки: група (у викладача) чи дисципліна (у групи); null — пари немає. */
  text: string | null;
  /** Повністю для читача екрана й підказки миші. */
  full: string | null;
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

/** Підгрупа пари словами: «1 п/г»; уся група — нічого. */
function subgroupNote(lesson: Pick<LessonView, 'subgroup'>): string | null {
  return lesson.subgroup > 0 ? `${lesson.subgroup} п/г` : null;
}

/**
 * Клітинки дня: для викладача — коди груп його пар, для групи — дисципліни. Скасовані пари не займають клітинку.
 * Для пари підгрупи група показує пари всієї групи і цієї підгрупи (іншої підгрупи ця пара не стосується).
 */
export function dayCells(schedule: ScheduleDto | undefined, owner: 'teacher' | 'group', { subgroup = 0 }: { subgroup?: number } = {}): DayCell[] {
  const lessons = (schedule?.days ?? [])
    .flatMap((day) => day.lessons)
    .filter((lesson) => lesson.kind !== 'CANCELLED')
    .filter((lesson) => owner === 'teacher' || subgroup === 0 || lesson.subgroup === 0 || lesson.subgroup === subgroup);
  const last = Math.max(DAY_PAIRS, ...lessons.map((lesson) => lesson.pair));
  return Array.from({ length: last }, (_, index) => {
    const pair = index + 1;
    const at = lessons.filter((lesson) => lesson.pair === pair);
    if (at.length === 0) return { pair, text: null, full: null };
    const text = unique(at.map((lesson) => (owner === 'teacher' ? lesson.group.code : lesson.discipline.shortName))).join('/');
    const full = at
      .map((lesson) =>
        [owner === 'teacher' ? lesson.group.code : null, subgroupNote(lesson), lesson.discipline.shortName, lesson.room ? `ауд. ${lesson.room.name}` : null]
          .filter(Boolean)
          .join(' · '),
      )
      .join('; ');
    return { pair, text, full };
  });
}
