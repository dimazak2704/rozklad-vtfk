import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';
import { useAbsences, useAffectedLessons, useChangesForDates } from '@/api/admin-daily';
import { qk } from '@/api/queryKeys';
import type { AbsenceDto, ChangeDto, IsoDate, Uuid } from '@/api/types';
import { useSteadyFailure } from '@/components/ui';
import { addDays, compareIsoDates, endOfStudyWeek, isWeekend, startOfWeek } from '@/lib/date';
import { groupByTeacher, toEntries, type LessonEntry, type TeacherGroup } from '../model';
import { waitsForNetwork } from '../network';

export type Period = 'day' | 'week';

export function periodRange(date: IsoDate, period: Period): { from: IsoDate; to: IsoDate } {
  return period === 'day' ? { from: date, to: date } : { from: startOfWeek(date), to: endOfStudyWeek(date) };
}

function studyDates(from: IsoDate, to: IsoDate): IsoDate[] {
  const dates: IsoDate[] = [];
  for (let date = from; compareIsoDates(date, to) <= 0; date = addDays(date, 1)) {
    if (!isWeekend(date)) dates.push(date);
  }
  return dates;
}

const NO_ABSENCES: AbsenceDto[] = [];

/** Пари відсутності ще не відомі: запит у дорозі (`pending`) чи впав (`failed`). Відомі — ключа немає. */
export type LessonsStatus = 'pending' | 'failed';

export interface ChangesWorkspace {
  from: IsoDate;
  to: IsoDate;
  absences: AbsenceDto[];
  entries: LessonEntry[];
  groups: TeacherGroup[];
  changesById: ReadonlyMap<Uuid, ChangeDto>;
  /** Дані періоду ще не всі (перше завантаження чи нова дата): силуети, адресну ціль ще не шукаємо. */
  loading: boolean;
  /** Відсутніх цього періоду ще не знаємо, і сказати про це нічого: ні збою, ні «немає звʼязку» — лише силует. */
  unanswered: boolean;
  /**
   * Відсутності, чиї пари (чи стани рішень) ще не відомі. Поки ключ є, «пар немає» і «вирішено 0 з 0» —
   * неправда: показуємо силует або «не вдалося завантажити».
   */
  lessonsStatus: ReadonlyMap<Uuid, LessonsStatus>;
  /** Відомі всі відсутні, їхні пари й зміни: лише тоді загальне «вирішено» — правда. */
  complete: boolean;
  /** Відсутності, за якими є рішення в опублікованому розпорядженні, — будь-якого їхнього дня, не лише на екрані. */
  publishedAbsences: ReadonlySet<Uuid>;
  /** Даних періоду ще немає, а запити чекають мережі: замість силуетів — стан «немає зв'язку». */
  offline: boolean;
  /** Остання невдача періоду: лишається й на час повтору, доки не прийде відповідь чи не зникне мережа. */
  error: unknown;
  retry: () => void;
}

/**
 * Дані екрана «Заміни» за період: відсутності, їхні зачеплені пари з рішеннями і зміни кожної дати
 * (для строків підтвердження й історії). Пари поза періодом відкидаються.
 */
export function useChangesWorkspace(date: IsoDate, period: Period): ChangesWorkspace {
  const queryClient = useQueryClient();
  const { from, to } = periodRange(date, period);
  const absencesQuery = useAbsences(from, to);
  const rangeKey = `${from}|${to}`;
  // відсутні попереднього періоду (keepPreviousData) — ще не відповідь про цей
  const known = absencesQuery.isPlaceholderData ? undefined : absencesQuery.data;
  const waiting = waitsForNetwork(absencesQuery);
  const listed = useSteadyFailure(
    { isError: absencesQuery.isError, error: absencesQuery.error, data: known, refetch: absencesQuery.refetch },
    rangeKey,
    known !== undefined || waiting,
  );
  // доки їде перша відповідь, за попередніми відсутніми сторінка впізнає обраного; після збою вони тут чужі, хоч TanStack
  // і підставляє їх знову: під час повтору чи коли повернулася мережа
  const [failedRange, setFailedRange] = useState<string | null>(null);
  if (absencesQuery.isError && known === undefined && failedRange !== rangeKey) setFailedRange(rangeKey);
  const absences = (failedRange === rangeKey ? known : absencesQuery.data) ?? NO_ABSENCES;
  const affected = useAffectedLessons(absences);
  const dates = useMemo(() => studyDates(from, to), [from, to]);
  const changes = useChangesForDates(dates);

  const changesById = useMemo(() => {
    const map = new Map<Uuid, ChangeDto>();
    for (const list of changes.data) for (const change of list ?? []) map.set(change.id, change);
    return map;
  }, [changes.data]);

  const entries = useMemo(() => {
    const result: LessonEntry[] = [];
    absences.forEach((absence, index) => {
      const items = (affected.data[index] ?? []).filter(
        (item) => compareIsoDates(item.date, from) >= 0 && compareIsoDates(item.date, to) <= 0,
      );
      result.push(...toEntries(absence, items, changesById));
    });
    return result;
  }, [absences, affected.data, changesById, from, to]);

  const groups = useMemo(() => groupByTeacher(entries), [entries]);

  const lessonsStatus = useMemo(() => {
    const map = new Map<Uuid, LessonsStatus>();
    absences.forEach((absence, index) => {
      // без змін дати стани пар ще невідомі: «вирішено» порахувалося б неправильно
      if ((affected.data[index] === undefined && affected.pending) || changes.pending) map.set(absence.id, 'pending');
      else if (affected.data[index] === undefined) map.set(absence.id, 'failed');
    });
    return map;
  }, [absences, affected.data, affected.pending, changes.pending]);

  const publishedAbsences = useMemo(() => {
    // рішення, яке вже змінюють виправленням, опублікованим лишається: воно в `replaced` свого рядка
    const ids = new Set(entries.filter((entry) => entry.replaced && !entry.item.asSubstitute).map((entry) => entry.absence.id));
    absences.forEach((absence, index) => {
      // іншого дня опубліковане рішення могли вже почати змінювати: про нього знає лише сервер (старіший прапорця не має)
      if (absence.hasPublishedChanges) ids.add(absence.id);
      if (affected.data[index]?.some((item) => item.decision?.status === 'APPLIED' && !item.asSubstitute)) ids.add(absence.id);
    });
    return ids;
  }, [absences, affected.data, entries]);

  const retry = useCallback(() => {
    void queryClient.refetchQueries({ queryKey: qk.admin.absences.all });
    void queryClient.refetchQueries({ queryKey: qk.admin.changes.all });
  }, [queryClient]);

  // з відсутніми попереднього періоду пари й ціль з адреси цього ще невідомі
  const loading = absencesQuery.isPending || absencesQuery.isPlaceholderData || affected.pending || changes.pending;
  const complete = known !== undefined && !affected.data.includes(undefined) && !changes.data.includes(undefined);
  const offline = waiting || affected.paused || changes.paused;
  const error = absencesQuery.error ?? affected.error ?? changes.error ?? null;
  const failure = useSteadyFailure(
    { isError: error !== null, error, data: complete ? entries : undefined, refetch: retry },
    rangeKey,
    !loading || offline,
  );

  return {
    from,
    to,
    absences,
    entries,
    groups,
    changesById,
    loading,
    unanswered: known === undefined && !listed.isError && !waiting,
    lessonsStatus,
    complete,
    publishedAbsences,
    offline,
    error: failure.isError ? failure.error : null,
    retry,
  };
}
