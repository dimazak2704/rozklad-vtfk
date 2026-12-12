/**
 * Student cabinet API (core `cabinet`, lanes 2-3a and 2-3b): my schedule by subgroup, my grades with the
 * «як вийшла оцінка» explanation, my absences in hours and the private calendar (ICS) address. Every address is
 * under `/api/student/me/**`: the server takes the student from the token, a request never names a student.
 *
 * DTO shapes follow core `GradesDtos` (2-3a) and `StudentScheduleDtos` / `CalendarTokenService` (2-3b) literally;
 * nullable fields come as `null`. Grades and averages are JSON numbers (averages with two decimals).
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import { isApiError } from './errors';
import type {
  ControlPeriodStatus,
  DisciplineRef,
  GradebookColumnKind,
  GradeScale,
  IsoDate,
  IsoInstant,
  IsoTime,
  LessonKind,
  LessonOriginal,
  LessonViewKind,
  MarkAverageMode,
  Nullable,
  Parity,
  PracticeDto,
  RoomRef,
  TeacherRef,
  Uuid,
  WeekParity,
  Weekday,
} from './types';

// ───────────────────────── Grades (2-3a) ─────────────────────────

export interface StudentSemesterDto {
  id: Uuid;
  name: string;
  startsOn: IsoDate;
  endsOn: IsoDate;
  active: boolean;
}

export interface StudentScaleDto {
  name: GradeScale;
  min: number;
  max: number;
  /** The highest unsatisfactory grade (2 on the five-point scale). */
  unsatisfactoryMax: number;
}

export interface StudentSummaryDto {
  average: Nullable<number>;
  gradedCount: number;
  twos: number;
  notCertified: number;
  lastControlPeriod: Nullable<number>;
}

export interface StudentControlPeriodDto {
  columnId: Uuid;
  number: number;
  /** «КП1». */
  title: string;
  startsOn: Nullable<IsoDate>;
  endsOn: Nullable<IsoDate>;
  value: Nullable<number>;
  status: ControlPeriodStatus;
  overridden: boolean;
  detached: boolean;
}

export interface DisciplineGradesDto {
  gradebookId: Uuid;
  discipline: DisciplineRef;
  group: { id: Uuid; code: string };
  scale: StudentScaleDto;
  memberFrom: Nullable<IsoDate>;
  memberTo: Nullable<IsoDate>;
  summary: StudentSummaryDto;
  controlPeriods: StudentControlPeriodDto[];
}

/** `GET /api/student/me/grades?semesterId`. */
export interface StudentGradesDto {
  semester: StudentSemesterDto;
  asOf: IsoDate;
  disciplines: DisciplineGradesDto[];
}

export interface StudentCellDto {
  grade: Nullable<number>;
  markId: Nullable<Uuid>;
  /** Only a comment the teacher marked «бачить студент». */
  comment: Nullable<string>;
  labelId: Nullable<Uuid>;
  updatedAt: Nullable<IsoInstant>;
}

export interface StudentColumnDto {
  id: Uuid;
  kind: GradebookColumnKind;
  date: Nullable<IsoDate>;
  pair: Nullable<number>;
  /** 0 — the whole group. */
  subgroupNumber: number;
  lessonKind: Nullable<LessonKind>;
  title: Nullable<string>;
  shortTitle: Nullable<string>;
  countsInAverage: boolean;
  labelId: Nullable<Uuid>;
  topic: Nullable<string>;
  /** null — an empty cell. */
  cell: Nullable<StudentCellDto>;
  /** КП columns carry the computed value here (a hand-set КП also shows `cell.grade`). */
  controlPeriod: Nullable<StudentControlPeriodDto>;
}

export interface StudentMarkDto {
  id: Uuid;
  code: string;
  meaning: string;
  absence: boolean;
  excused: boolean;
  averageMode: MarkAverageMode;
  numericValue: Nullable<number>;
  colorToken: Nullable<string>;
}

export interface StudentLabelDto {
  id: Uuid;
  target: 'STUDENT' | 'CELL' | 'COLUMN';
  name: string;
  meaning: Nullable<string>;
  colorToken: Nullable<string>;
}

/** `GET /api/student/me/grades/{gradebookId}`; a gradebook that is not mine → 404. */
export interface StudentGradebookDto {
  gradebookId: Uuid;
  semesterId: Uuid;
  discipline: DisciplineRef;
  groupId: Uuid;
  scale: StudentScaleDto;
  summary: StudentSummaryDto;
  columns: StudentColumnDto[];
  marks: StudentMarkDto[];
  labels: StudentLabelDto[];
  studentLabels: Array<{ labelId: Uuid; validFrom: Nullable<IsoDate>; validTo: Nullable<IsoDate> }>;
}

export type ExplainCounting = 'COUNTED' | 'MARK_IGNORED' | 'NO_VALUE' | 'EMPTY' | 'COLUMN_NOT_COUNTED' | 'CONTROL_PERIOD';
export type ExplainSourceNote = 'MARK_IGNORED' | 'NO_VALUE' | 'OUTSIDE_PERIOD' | 'KIND_EXCLUDED' | 'NOT_COUNTED' | 'UNTICKED' | 'NOT_TICKED';
export type ExplainRounding = 'HALF_UP' | 'FLOOR' | 'CEIL';

export interface ExplainSourceDto {
  columnId: Uuid;
  kind: GradebookColumnKind;
  date: Nullable<IsoDate>;
  pair: Nullable<number>;
  lessonKind: Nullable<LessonKind>;
  title: Nullable<string>;
  shortTitle: Nullable<string>;
  grade: Nullable<number>;
  markId: Nullable<Uuid>;
  /** The value that entered the average (a grade or a mark's value). */
  value: Nullable<number>;
  note: Nullable<ExplainSourceNote>;
}

export interface ExplainBreakdownDto {
  number: number;
  title: string;
  startsOn: Nullable<IsoDate>;
  endsOn: Nullable<IsoDate>;
  detached: boolean;
  mode: 'PERIOD_AUTO' | 'EXPLICIT';
  includeKinds: GradebookColumnKind[];
  rounding: ExplainRounding;
  decimals: number;
  minGrades: number;
  status: ControlPeriodStatus;
  value: Nullable<number>;
  computed: Nullable<number>;
  average: Nullable<number>;
  overridden: boolean;
  overrideReason: Nullable<string>;
  /** «(5 + 4) / 2 = 4,50 → 5». */
  formula: Nullable<string>;
  used: ExplainSourceDto[];
  skipped: ExplainSourceDto[];
  excluded: ExplainSourceDto[];
}

/** `GET /api/student/me/grades/{gid}/columns/{cid}/explain`. */
export interface StudentExplainDto {
  gradebookId: Uuid;
  scale: StudentScaleDto;
  column: StudentColumnDto;
  mark: Nullable<StudentMarkDto>;
  counting: ExplainCounting;
  countedValue: Nullable<number>;
  controlPeriod: Nullable<ExplainBreakdownDto>;
}

// ───────────────────────── Absences (2-3a) ─────────────────────────

export interface StudentHoursDto {
  hours: number;
  excusedHours: number;
  unexcusedHours: number;
  pairs: number;
}

export type ExcuseReason = 'MEDICAL' | 'FAMILY' | 'OFFICIAL' | 'OTHER';

export interface StudentAbsenceDto {
  date: IsoDate;
  pair: number;
  disciplineId: Nullable<Uuid>;
  hours: number;
  excused: boolean;
  excusedBy: Nullable<'MARK' | 'EXCUSE'>;
}

/** `GET /api/student/me/absences?semesterId`; items newest first. */
export interface StudentAbsencesDto {
  semester: StudentSemesterDto;
  asOf: IsoDate;
  total: StudentHoursDto;
  byDiscipline: Array<{ discipline: DisciplineRef; hours: StudentHoursDto }>;
  /** `month` — «2026-10». */
  byMonth: Array<{ month: string; hours: StudentHoursDto }>;
  items: StudentAbsenceDto[];
  excuses: Array<{ from: IsoDate; to: IsoDate; reason: ExcuseReason }>;
}

// ───────────────────────── Schedule and calendar (2-3b) ─────────────────────────

export interface StudentLessonDto {
  id: Uuid;
  pair: number;
  startsAt: Nullable<IsoTime>;
  endsAt: Nullable<IsoTime>;
  discipline: DisciplineRef;
  teacher: Nullable<TeacherRef>;
  room: Nullable<RoomRef>;
  /** 0 — the whole group. */
  subgroup: number;
  /** The discipline has no split for me yet: the pair stays shown rather than hidden. */
  subgroupUnknown: boolean;
  parity: Nullable<Parity>;
  kind: LessonViewKind;
  online: boolean;
  original: Nullable<LessonOriginal>;
  reasonText: Nullable<string>;
  changeId: Nullable<Uuid>;
  /** A substitution, cancellation, added pair or room change. */
  changed: boolean;
  /** Changed since I last opened «Сьогодні». */
  unseen: boolean;
}

export interface StudentDayDto {
  date: IsoDate;
  weekday: Weekday;
  weekdayLabel: string;
  parity: Nullable<WeekParity>;
  studyDay: boolean;
  note: Nullable<string>;
  group: { id: Uuid; code: string };
  lessons: StudentLessonDto[];
  practices: PracticeDto[];
}

/** `GET /api/student/me/schedule?from&to` (at most 31 days). */
export interface StudentScheduleDto {
  from: IsoDate;
  to: IsoDate;
  seenAt: Nullable<IsoInstant>;
  unseenChanges: number;
  days: StudentDayDto[];
}

/** `GET /api/student/me/calendar-token`: whether an address exists; the token itself is never shown again. */
export interface CalendarTokenStateDto {
  active: boolean;
  issuedAt: Nullable<IsoInstant>;
  version: Nullable<number>;
}

/** `POST /api/student/me/calendar-token`: the new address, shown once. */
export interface IssuedCalendarTokenDto {
  token: string;
  /** `/api/public/ics/{token}.ics`. */
  path: string;
  issuedAt: IsoInstant;
  version: number;
}

export type CabinetArea = 'schedule' | 'grades' | 'absences';

// ───────────────────────── Keys and hooks ─────────────────────────

export const studentKeys = {
  all: ['student'] as const,
  grades: (semesterId?: Uuid) => ['student', 'grades', semesterId ?? null] as const,
  gradebook: (gradebookId: Uuid) => ['student', 'gradebook', gradebookId] as const,
  explain: (gradebookId: Uuid, columnId: Uuid) => ['student', 'explain', gradebookId, columnId] as const,
  absences: (semesterId?: Uuid) => ['student', 'absences', semesterId ?? null] as const,
  schedule: (from: IsoDate, to: IsoDate) => ['student', 'schedule', from, to] as const,
  calendarToken: () => ['student', 'calendar-token'] as const,
};

/** A 404 is an answer (not mine or gone), never worth a retry. */
const retryUnlessNotFound = (failures: number, error: unknown) => !(isApiError(error) && (error.status === 404 || error.status === 403 || error.status === 422)) && failures < 2;

export function useStudentGrades(semesterId?: Uuid) {
  return useQuery({
    queryKey: studentKeys.grades(semesterId),
    queryFn: ({ signal }) => api.get<StudentGradesDto>('/student/me/grades', { semesterId }, { signal, auth: 'required' }),
    retry: retryUnlessNotFound,
  });
}

export function useStudentGradebook(gradebookId: Uuid | undefined) {
  return useQuery({
    queryKey: studentKeys.gradebook(gradebookId ?? ''),
    queryFn: ({ signal }) =>
      api.get<StudentGradebookDto>(`/student/me/grades/${encodeURIComponent(gradebookId ?? '')}`, undefined, { signal, auth: 'required' }),
    enabled: Boolean(gradebookId),
    retry: retryUnlessNotFound,
  });
}

export function useStudentExplain(gradebookId: Uuid, columnId: Uuid | null) {
  return useQuery({
    queryKey: studentKeys.explain(gradebookId, columnId ?? ''),
    queryFn: ({ signal }) =>
      api.get<StudentExplainDto>(
        `/student/me/grades/${encodeURIComponent(gradebookId)}/columns/${encodeURIComponent(columnId ?? '')}/explain`,
        undefined,
        { signal, auth: 'required' },
      ),
    enabled: columnId !== null,
    retry: retryUnlessNotFound,
  });
}

export function useStudentAbsences(semesterId?: Uuid) {
  return useQuery({
    queryKey: studentKeys.absences(semesterId),
    queryFn: ({ signal }) => api.get<StudentAbsencesDto>('/student/me/absences', { semesterId }, { signal, auth: 'required' }),
    retry: retryUnlessNotFound,
  });
}

export function useStudentSchedule(from: IsoDate | null, to: IsoDate | null) {
  return useQuery({
    queryKey: studentKeys.schedule(from ?? '', to ?? ''),
    queryFn: ({ signal }) => api.get<StudentScheduleDto>('/student/me/schedule', { from, to }, { signal, auth: 'required' }),
    enabled: Boolean(from && to),
    placeholderData: keepPreviousData,
    retry: retryUnlessNotFound,
  });
}

/** `POST /api/student/me/seen/{area}`: the «нове» badge of the area starts counting from now. */
export function useMarkCabinetSeen() {
  return useMutation({
    mutationKey: ['student', 'seen'],
    mutationFn: (area: CabinetArea) => api.post<{ area: string; seenAt: IsoInstant; version: number }>(`/student/me/seen/${area}`),
  });
}

export function useCalendarToken() {
  return useQuery({
    queryKey: studentKeys.calendarToken(),
    queryFn: ({ signal }) => api.get<CalendarTokenStateDto>('/student/me/calendar-token', undefined, { signal, auth: 'required' }),
    retry: retryUnlessNotFound,
  });
}

const ifMatch = (version: Nullable<number> | undefined): Record<string, string> | undefined =>
  version === null || version === undefined ? undefined : { 'If-Match': `"${version}"` };

/** A new calendar address; the old one stops working at once. Stale `version` → 409. */
export function useIssueCalendarToken() {
  const client = useQueryClient();
  return useMutation({
    mutationKey: [...studentKeys.calendarToken(), 'issue'],
    mutationFn: (version: Nullable<number>) =>
      api.post<IssuedCalendarTokenDto>('/student/me/calendar-token', undefined, { headers: ifMatch(version) }),
    onSuccess: (issued) =>
      client.setQueryData<CalendarTokenStateDto>(studentKeys.calendarToken(), { active: true, issuedAt: issued.issuedAt, version: issued.version }),
    onError: () => void client.invalidateQueries({ queryKey: studentKeys.calendarToken() }),
  });
}

/** Switches the calendar address off (204 also when there is none). */
export function useRevokeCalendarToken() {
  const client = useQueryClient();
  return useMutation({
    mutationKey: [...studentKeys.calendarToken(), 'revoke'],
    mutationFn: (version: Nullable<number>) => api.delete('/student/me/calendar-token', { headers: ifMatch(version) }),
    onSuccess: () => client.setQueryData<CalendarTokenStateDto>(studentKeys.calendarToken(), { active: false, issuedAt: null, version: null }),
    onError: () => void client.invalidateQueries({ queryKey: studentKeys.calendarToken() }),
  });
}

/** Full ICS address for the calendar app: the API path served from this origin. */
export function calendarFeedUrl(path: string, origin: string = window.location.origin): string {
  const clean = path.startsWith('/api/') ? path : `/api${path.startsWith('/') ? '' : '/'}${path}`;
  return `${origin}${clean}`;
}

/** `webcal://` form of the address: phone calendars open «Підписатися» from it. */
export function webcalUrl(httpsUrl: string): string {
  return httpsUrl.replace(/^https?:\/\//, 'webcal://');
}

export function isNotFound(error: unknown): boolean {
  return isApiError(error) && error.status === 404;
}
