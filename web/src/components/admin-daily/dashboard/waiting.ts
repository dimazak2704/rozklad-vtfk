import type { ChangeDto } from '@/api/types';
import { changePairNumbers } from '@/lib/change-pairs';
import { decisionsInRows, type LessonEntry, type ResolveTally } from '../model';

/**
 * Зміни поза парами відсутніх (додаткова пара, ручна заміна), що ще чекають відповіді викладача. Чий викладач
 * відсутній, сюди не входять: таку зміну треба скасувати, а не чекати (`strandedChanges`).
 */
export function waitingOutside(entries: readonly LessonEntry[], changes: Iterable<ChangeDto>): ChangeDto[] {
  const listed = decisionsInRows(entries);
  return [...changes].filter(
    (change) => change.status === 'PENDING_CONFIRMATION' && change.assignedTeacherAbsent !== true && !listed.has(change.id),
  );
}

/** Підсумок дня разом із ними: кожна їхня пара ще чекає, тож «Усі пари вирішено» — неправда. */
export function withWaiting(tally: ResolveTally, waiting: readonly ChangeDto[]): ResolveTally {
  const pairs = waiting.reduce((sum, change) => sum + changePairNumbers(change).length, 0);
  return { ...tally, waiting: tally.waiting + pairs, total: tally.total + pairs };
}
