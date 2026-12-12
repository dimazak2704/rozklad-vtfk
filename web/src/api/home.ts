/**
 * Домашні сторінки ролей (ROADMAP 3-6b, P-07, D-08): факти, з яких складається одне речення-підсумок
 * («Сьогодні 3 пари, 1 заміна, журнал за вчора заповнено»), і віджет «Журнали» диспетчера.
 *
 * - `GET /api/me/home` (викладач, диспетчер): мій день і групи, які я курую. Без привʼязаного викладача —
 *   `teacher: null` і порожній список груп.
 * - `GET /api/student/me/home` (студент): пари сьогодні й пропуски семестру проти порогів куратора (DEC-20).
 * - `GET /api/admin/journal/overview?date` (диспетчер): заповненість журналів за день і тиждень, пари без відмітки.
 *
 * Відповіді змінюються щохвилини (пара скінчилася — зʼявилась «пара без відмітки»), тож запит оновлюється сам.
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from './client';
import type { IsoDate, IsoTime, Nullable, Uuid } from './types';

/** Як часто оновлювати підсумок, поки сторінка відкрита. */
export const HOME_REFRESH_MS = 60_000;

export interface NextPairDto {
  pair: number;
  startsAt: Nullable<IsoTime>;
  endsAt: Nullable<IsoTime>;
  /** Пара вже йде. */
  ongoing: boolean;
  discipline: Nullable<string>;
  /** Коди груп пари (потік — кілька). */
  groups: string[];
  room: Nullable<string>;
}

/** Колонки журналу за останній день із парами (до тижня назад) і скільки з них має хоч одну відмітку. */
export interface LastDayDto {
  date: IsoDate;
  pairs: number;
  filledPairs: number;
}

export interface TeacherHomeDto {
  teacherId: Uuid;
  /** Пари сьогодні; потік кількох груп — одна пара. */
  pairs: number;
  /** Сьогоднішні пари, яких торкнулася заміна (зокрема скасовані). */
  changes: number;
  /** Пари, що вже скінчилися, а в журналі по них жодної відмітки. */
  unmarked: number;
  next: Nullable<NextPairDto>;
  lastDay: Nullable<LastDayDto>;
}

export interface CuratedGroupHomeDto {
  groupId: Uuid;
  code: string;
  absentStudents: number;
  absentHours: number;
  /** Студенти, чий сьогоднішній пропуск не покриває ні поважна позначка, ні довідка. */
  unexcusedStudents: number;
}

export interface StaffHomeDto {
  date: IsoDate;
  teacher: Nullable<TeacherHomeDto>;
  curator: CuratedGroupHomeDto[];
}

export type AbsenceLevel = 'NONE' | 'WARN' | 'CRITICAL';

export interface StudentAbsenceSummaryDto {
  from: IsoDate;
  to: IsoDate;
  hours: number;
  unexcusedHours: number;
  /** Рівень за правилами куратора: семестр чи найгірший місяць. */
  level: AbsenceLevel;
  warnHours: number;
  criticalHours: number;
}

export interface StudentHomeDto {
  date: IsoDate;
  studyDay: boolean;
  pairs: number;
  changes: number;
  unseenChanges: number;
  firstStartsAt: Nullable<IsoTime>;
  lastEndsAt: Nullable<IsoTime>;
  /** `null` — активного семестру немає. */
  absences: Nullable<StudentAbsenceSummaryDto>;
}

export interface FillDto {
  from: IsoDate;
  to: IsoDate;
  pairs: number;
  filledPairs: number;
}

export interface RefDto {
  id: Uuid;
  label: Nullable<string>;
}

export interface UnmarkedPairDto {
  columnId: Uuid;
  gradebookId: Uuid;
  pair: number;
  startsAt: Nullable<IsoTime>;
  endsAt: Nullable<IsoTime>;
  group: RefDto;
  discipline: RefDto;
  teacher: Nullable<RefDto>;
  /** 0 — уся група. */
  subgroup: number;
  fromChange: boolean;
}

export interface GroupFillDto {
  group: RefDto;
  pairs: number;
  filledPairs: number;
}

export interface JournalOverviewDto {
  date: IsoDate;
  day: FillDto;
  week: FillDto;
  unmarkedTotal: number;
  /** Перші 50 пар без відмітки, за парою й групою. */
  unmarked: UnmarkedPairDto[];
  /** До пʼяти груп із найнижчою заповненістю за тиждень (повністю заповнені не входять). */
  lowestGroups: GroupFillDto[];
}

export const homeKeys = {
  all: ['home'] as const,
  staff: () => ['home', 'staff'] as const,
  student: () => ['home', 'student'] as const,
  overview: (date: IsoDate) => ['home', 'journal-overview', date] as const,
};

export function useStaffHome({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: homeKeys.staff(),
    queryFn: ({ signal }) => api.get<StaffHomeDto>('/me/home', undefined, { signal }),
    staleTime: 30_000,
    refetchInterval: HOME_REFRESH_MS,
    enabled,
  });
}

export function useStudentHome({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: homeKeys.student(),
    queryFn: ({ signal }) => api.get<StudentHomeDto>('/student/me/home', undefined, { signal }),
    staleTime: 30_000,
    refetchInterval: HOME_REFRESH_MS,
    enabled,
  });
}

export function useJournalOverview(date: IsoDate) {
  return useQuery({
    queryKey: homeKeys.overview(date),
    queryFn: ({ signal }) => api.get<JournalOverviewDto>('/admin/journal/overview', { date }, { signal }),
    staleTime: 30_000,
    refetchInterval: HOME_REFRESH_MS,
    placeholderData: keepPreviousData,
  });
}
