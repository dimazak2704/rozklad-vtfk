/**
 * Ключі кешу відмітки присутності й реакція на `journal.changed` — окремо від `attendance.ts`, щоб `live.ts`
 * (макети кабінетів) не тягнув за собою офлайн-чергу й IndexedDB.
 */
import type { QueryClient } from '@tanstack/react-query';
import type { JournalNowView, JournalTodayDto, NowLessonDto } from './attendance';
import type { Uuid } from './types';

/** Під `['me', …]`: зміни розкладу (`change.updated`, `schedule.changed`) інвалідують `qk.me.all` — і пару теж. */
export const attendanceKeys = {
  all: ['me', 'journal-now'] as const,
  nowAll: ['me', 'journal-now', 'now'] as const,
  now: (columnId?: Uuid | null) => ['me', 'journal-now', 'now', columnId ? { columnId } : {}] as const,
  today: () => ['me', 'journal-now', 'today'] as const,
};

/**
 * `journal.changed` з ревізією, новішою за ту, що в парі (чи в «сьогодні»), або структурна зміна (`structural`):
 * перечитати. Подія про журнал, якого в парі немає, нічого не робить.
 */
export function invalidateNowOnJournalChange(queryClient: QueryClient, gradebookId: Uuid, revision: number, structural = false): void {
  const stale = (lessons: readonly NowLessonDto[] | undefined) =>
    (lessons ?? []).some((lesson) => lesson.gradebookId === gradebookId && (structural || lesson.revision < revision));
  for (const [queryKey, view] of queryClient.getQueriesData<JournalNowView>({ queryKey: attendanceKeys.nowAll })) {
    if (stale(view?.now.pair?.lessons)) void queryClient.invalidateQueries({ queryKey, exact: true });
  }
  const today = queryClient.getQueryData<JournalTodayDto>(attendanceKeys.today());
  if (today?.pairs.some((pair) => stale(pair.lessons))) void queryClient.invalidateQueries({ queryKey: attendanceKeys.today(), exact: true });
}
