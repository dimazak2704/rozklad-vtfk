/**
 * «Мій табель» (ROADMAP D-04, lane 2-7b): години, які викладач провів за місяць, з обліку годин ядра
 * (`AccountingQueries.ledgerLessons` → `reports/internal/TeacherTimesheetBuilder`). `GET /api/me/reports/timesheet`
 * дає дані сторінки; той самий табель документом — звіт `teacher-timesheet` родини `me` (XLSX, DOCX, PDF).
 *
 * `held` — пари, що вже минули (це «факт» обліку), `planned` — пари місяця, які ще попереду за розкладом. Рядок —
 * група × дисципліна × підгрупа; потокова пара рахується в кожній групі потоку, як в обліку годин.
 */
import { useQuery } from '@tanstack/react-query';
import { api } from './client';
import type { ReportCatalogEntryDto } from './reports';
import type { AccountingStatus, DisciplineRef, GroupRef, IsoDate, TeacherRef } from './types';

/** Години одного дня місяця; `pairs` — номери пар за порядком. */
export interface TimesheetDayDto {
  day: number;
  heldHours: number;
  plannedHours: number;
  totalHours: number;
  pairs: number[];
}

/** План / факт / прогноз семестру групи × дисципліни з обліку годин (уся група, усі викладачі). */
export interface TimesheetProgressDto {
  plan: number;
  fact: number;
  forecast: number;
  status: AccountingStatus;
}

export interface TimesheetRowDto {
  group: GroupRef;
  discipline: DisciplineRef;
  /** 0 — уся група. */
  subgroup: number;
  days: TimesheetDayDto[];
  lessons: number;
  heldHours: number;
  plannedHours: number;
  totalHours: number;
  /** Пари за розпорядженням (заміна, перенесення, зміна аудиторії). */
  changeLessons: number;
  /** Додаткові пари розпорядження. */
  additionalLessons: number;
  /** Серед пар є потокові. */
  stream: boolean;
  /** `null` — дисципліни немає в навантаженні групи. */
  progress: TimesheetProgressDto | null;
}

export interface TimesheetTotalsDto {
  lessons: number;
  heldHours: number;
  plannedHours: number;
  totalHours: number;
  changeLessons: number;
  additionalLessons: number;
  days: TimesheetDayDto[];
}

/** `GET /api/me/reports/timesheet?month=`. */
export interface TeacherTimesheetDto {
  /** `2026-11`. */
  month: string;
  /** День, на який поділено «проведено / попереду» (Київ). */
  today: IsoDate;
  teacher: TeacherRef;
  daysInMonth: number;
  hoursPerPair: number;
  rows: TimesheetRowDto[];
  totals: TimesheetTotalsDto;
}

/** Код 403, коли обліковий запис не повʼязано з викладачем. */
export const NOT_LINKED_TO_TEACHER = 'ACCOUNT_NOT_LINKED_TO_TEACHER';

/**
 * Опис звіту `teacher-timesheet` (як `TeacherTimesheetBuilder.DEFINITION`): сторінка формує документ без
 * каталогу, бо параметри їй відомі — місяць сторінки й сам викладач.
 */
export const TIMESHEET_REPORT: ReportCatalogEntryDto = {
  kind: 'teacher-timesheet',
  title: 'Табель викладача',
  description: 'Години, проведені викладачем за місяць, по днях і групах, як в обліку годин.',
  scope: 'TEACHER',
  formats: ['xlsx', 'docx', 'pdf'],
  params: [
    { name: 'teacherId', type: 'TEACHER', required: false, label: 'Викладач' },
    { name: 'month', type: 'MONTH', required: false, label: 'Місяць' },
  ],
  async: false,
};

export const timesheetKeys = {
  all: ['timesheet'] as const,
  month: (month: string) => ['timesheet', 'me', month] as const,
};

export const TIMESHEET_PATH = '/me/reports/timesheet';

/**
 * Мій табель за місяць `2026-11`. `enabled: false`, поки не відомо «сьогодні» стенду: інакше перший запит пішов би
 * за місяць годинника браузера, а не стенду.
 */
export function useMyTimesheet(month: string, { enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: timesheetKeys.month(month),
    queryFn: ({ signal }) => api.get<TeacherTimesheetDto>(TIMESHEET_PATH, { month }, { signal }),
    staleTime: 60_000,
    enabled,
  });
}
