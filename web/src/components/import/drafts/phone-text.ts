/** Тексти й вибір для телефонних подань чернеток імпорту (M-01): окремо від компонентів, щоб їх тестувати. */
import type { CurriculumDraftRow, OrderDraftRow, TimetableDraftLesson } from '@/api/import';
import type { Weekday } from '@/api/types';
import { CONTROL_FORM_LABEL } from '@/components/load/labels';

export const WEEKDAYS: readonly Weekday[] = [1, 2, 3, 4, 5];

/** Перший день тижня, у який група має заняття: з нього починається подання одного дня на телефоні. */
export function firstBusyDay(lessons: readonly Pick<TimetableDraftLesson, 'weekday'>[]): Weekday {
  return WEEKDAYS.find((day) => lessons.some((l) => l.weekday === day)) ?? 1;
}

/** Одна сторона рядка («За розкладом» чи «По заміні») словами: «ІМД (Масловата)». */
function side(discipline?: string | null, teacher?: string | null): string {
  if (discipline && teacher) return `${discipline} (${teacher})`;
  return discipline ?? teacher ?? '';
}

/**
 * Рядок розпорядження для вузького екрана: що було → що буде. Типи рядків ті самі, що на аркуші:
 * «ДОДАТКОВО», «За розкладом», «Пари не буде».
 */
export function phoneRowText(row: OrderDraftRow): { from: string; to: string } {
  const from =
    row.rowType === 'ADDITIONAL' && !row.fromDiscipline ? 'ДОДАТКОВО' : row.rowType === 'AS_SCHEDULED' ? 'За розкладом' : side(row.fromDiscipline, row.fromTeacher);
  const to = row.rowType === 'CANCELLATION' ? 'Пари не буде' : side(row.toDiscipline, row.toTeacher);
  return { from, to };
}

/** Лекції, лабораторні й контроль одним рядком — під назвою дисципліни на телефоні. */
export function curriculumDetails(row: CurriculumDraftRow): string {
  return [
    row.lectures !== null && row.lectures !== undefined ? `лекції ${row.lectures}` : null,
    row.labs !== null && row.labs !== undefined ? `лаб. ${row.labs}` : null,
    row.controlForm === 'UNKNOWN' ? 'контроль не розпізнано' : CONTROL_FORM_LABEL[row.controlForm],
  ]
    .filter(Boolean)
    .join(' · ');
}
