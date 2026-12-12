/**
 * «Моя група» куратора (ROADMAP C-01…C-03, лейни 1-5a/1-5b): огляд групи, пропуски в годинах за місяцями чи
 * дисциплінами, пропуски одного студента за днями, довідки (curator excuses) і правила порогів для адміністратора.
 *
 * Куратор — похідна роль (`student_group.curator_teacher_id`, DEC-05): API під `/api/me/curator/**`, чужа група — 404.
 * Пропуск поважний, якщо так позначено в журналі або він припадає на довідку (DEC-14). Пороги — 20 і 40 годин без
 * поважної причини за семестр (DEC-20), їх змінює адміністратор (`/api/admin/curator/rules`, версія рядка).
 * Довідки змінюються з `If-Match: "<version>"`; застаріла версія — 409, тоді перечитуємо дані.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notify } from '@/components/ui';
import { api } from './client';
import { isApiError, STALE_DATA_MESSAGE } from './errors';
import {
  attendanceByToWire,
  attendanceFromWire,
  curatedGroupFromWire,
  excuseCreateToWire,
  excuseFromWire,
  excuseUpdateToWire,
  overviewFromWire,
  rulesFromWire,
  rulesToWire,
  studentAbsencesFromWire,
  type WireAttendance,
  type WireCuratedGroup,
  type WireExcuse,
  type WireExcuses,
  type WireOverview,
  type WireRules,
  type WireStudentAbsences,
} from './curator-wire';
import type { DisciplineRef, GroupRef, IsoDate, Nullable, SemesterRef, StudentRef, Uuid } from './types';

// ───────────────────────── Типи сторінок ─────────────────────────
// Сервер віддає їх у своїй формі (`curator-wire.ts`, `CuratorDtos` у core); хуки нижче перетворюють.

/** Рівень пропусків без поважної причини відносно порогів: до першого, від першого, від другого. */
export type HoursLevel = 'OK' | 'WARN' | 'CRITICAL';

/** За який проміжок рахуються пороги: увесь семестр (за замовчуванням, DEC-20) чи найгірший місяць. */
export type ThresholdScope = 'SEMESTER' | 'MONTH';

export interface CuratorThresholds {
  warnHours: number;
  criticalHours: number;
  scope: ThresholdScope;
}

/** Години пропусків: усього, з них поважні (позначка журналу або довідка) і без поважної причини. */
export interface AbsenceHours {
  total: number;
  excused: number;
  unexcused: number;
}

/** Студент у відповідях куратора: лише імена для показу. */
export type CuratorStudent = Pick<StudentRef, 'id' | 'shortName' | 'fullName'>;

/** `GET /api/me/curator/groups` — групи, де я куратор (адміністратор — усі активні). */
export interface CuratedGroupDto extends GroupRef {
  studentCount: number;
  /** Я куратор цієї групи (для адміністратора — лише свої). */
  mine: boolean;
}

/** Студент від першого порогу: години без поважної причини за проміжок порогів і рівень. */
export interface CuratorStudentLineDto {
  student: CuratorStudent;
  unexcusedHours: number;
  level: HoursLevel;
}

/** `GET /api/me/curator/groups/{groupId}/overview?semesterId` (ETag). */
export interface CuratorOverviewDto {
  group: GroupRef;
  semester: SemesterRef;
  /** Дата, на яку пораховано (сьогодні в межах семестру). */
  asOf: IsoDate;
  studentCount: number;
  /** Студенти з пропуском сьогодні (0, коли `asOf` — не сьогодні). */
  absentToday: number;
  thresholds: CuratorThresholds;
  /** Від початку семестру до `asOf`. */
  hours: AbsenceHours;
  overWarn: number;
  overCritical: number;
  studentsWithTwos: number;
  /** Клітинок «на» в групі за семестр. */
  notCertified: number;
  /** Довідок, що діють на `asOf`. */
  activeExcuses: number;
  /** Студенти від першого порогу, найгірші першими. */
  attention: CuratorStudentLineDto[];
}

export type AttendanceBy = 'month' | 'discipline';

/** Стовпець матриці: місяць (`key` = `YYYY-MM`) або дисципліна (`key` = id). */
export interface AttendanceColumnDto {
  key: string;
  /** Короткий підпис у заголовку: «вер.», «СТП». */
  label: string;
  /** Повна назва для підказки: «вересень 2026», «Сучасні технології проєктування». */
  title: string;
}

export interface AttendanceRowDto {
  student: CuratorStudent;
  /** У групі на `asOf`; false — вибув протягом семестру (`memberTo`). */
  active: boolean;
  memberTo: Nullable<IsoDate>;
  /** У порядку `columns`. */
  cells: AbsenceHours[];
  /** За семестр. */
  hours: AbsenceHours;
  /** Години без причини, за якими визначено рівень (семестр або найгірший місяць). */
  measuredHours: number;
  level: HoursLevel;
}

/** `GET /api/me/curator/groups/{groupId}/attendance?semesterId&by=MONTH|DISCIPLINE`. */
export interface CuratorAttendanceDto {
  group: GroupRef;
  semester: SemesterRef;
  asOf: IsoDate;
  by: AttendanceBy;
  thresholds: CuratorThresholds;
  columns: AttendanceColumnDto[];
  rows: AttendanceRowDto[];
  /** Підсумок групи за стовпцями, у порядку `columns`. */
  totals: AbsenceHours[];
}

/** Чому пропуск поважний: позначка в журналі чи довідка куратора. */
export type ExcusedBy = 'MARK' | 'EXCUSE';

export interface StudentAbsenceItemDto {
  date: IsoDate;
  pair: number;
  discipline: Nullable<DisciplineRef>;
  hours: number;
  excusedBy: Nullable<ExcusedBy>;
  excuseId: Nullable<Uuid>;
}

/** `GET /api/me/curator/students/{studentId}/absences?semesterId` — найновіші першими. */
export interface StudentAbsencesDto {
  student: CuratorStudent;
  group: GroupRef;
  hours: AbsenceHours;
  measuredHours: number;
  level: HoursLevel;
  items: StudentAbsenceItemDto[];
  excuses: CuratorExcuseDto[];
}

export type ExcuseKind = 'MEDICAL' | 'FAMILY' | 'OFFICIAL' | 'OTHER';

/** Довідка: дні, коли пропуски студента поважні. Примітка видна лише куратору й адміністратору, у журнали не пишеться. */
export interface CuratorExcuseDto {
  id: Uuid;
  groupId: Uuid;
  student: CuratorStudent;
  dateFrom: IsoDate;
  dateTo: IsoDate;
  kind: ExcuseKind;
  note: Nullable<string>;
  /** Довідку внесли в цій групі: змінити її може лише куратор цієї групи й адміністратор. */
  editable: boolean;
  /** Скільки годин пропусків ця довідка зробила поважними. */
  hoursCovered: number;
  createdAt: string;
  createdBy: Nullable<string>;
  version: number;
}

/** Тіло POST; PUT — те саме без `studentId` (студента довідки не змінюють). */
export interface ExcuseRequest {
  studentId: Uuid;
  dateFrom: IsoDate;
  dateTo: IsoDate;
  kind: ExcuseKind;
  note: Nullable<string>;
}

export type ExcuseUpdate = Omit<ExcuseRequest, 'studentId'>;

/** Параметри ризиків (їх читає 2-5a); сторінка змінює середній бал і кількість двійок, решту зберігає як є. */
export interface CuratorRiskParams {
  twosMin: number;
  notCertifiedMin: number;
  /** Середній бал нижче (5-бальна шкала після перерахунку) — ризик. */
  averageBelow: number;
  absenceLevel: 'WARN' | 'CRITICAL';
  debtsMin: number;
}

/** `GET/PUT /api/admin/curator/rules` — один рядок правил з версією. */
export interface CuratorRuleSetDto extends CuratorThresholds {
  version: number;
  risk: CuratorRiskParams;
  updatedAt: Nullable<string>;
  updatedBy: Nullable<string>;
}

export type CuratorRuleSetRequest = CuratorThresholds & { version: number; risk: CuratorRiskParams };

// ───────────────────────── Адреси й ключі ─────────────────────────

const groupPath = (groupId: Uuid) => `/me/curator/groups/${encodeURIComponent(groupId)}`;

export const curatorPaths = {
  groups: '/me/curator/groups',
  overview: (groupId: Uuid) => `${groupPath(groupId)}/overview`,
  attendance: (groupId: Uuid) => `${groupPath(groupId)}/attendance`,
  studentAbsences: (studentId: Uuid) => `/me/curator/students/${encodeURIComponent(studentId)}/absences`,
  excuses: (groupId: Uuid) => `${groupPath(groupId)}/excuses`,
  excuse: (groupId: Uuid, id: Uuid) => `${groupPath(groupId)}/excuses/${encodeURIComponent(id)}`,
  rules: '/admin/curator/rules',
} as const;

export const curatorKeys = {
  all: ['curator'] as const,
  groups: () => ['curator', 'groups'] as const,
  /** Усе про одну групу: інвалідується після зміни довідки. */
  group: (groupId: Uuid) => ['curator', 'group', groupId] as const,
  overview: (groupId: Uuid, semesterId: Uuid) => ['curator', 'group', groupId, 'overview', semesterId] as const,
  attendance: (groupId: Uuid, semesterId: Uuid, by: AttendanceBy) => ['curator', 'group', groupId, 'attendance', semesterId, by] as const,
  studentAbsences: (groupId: Uuid, studentId: Uuid, semesterId: Uuid) =>
    ['curator', 'group', groupId, 'student', studentId, semesterId] as const,
  excuses: (groupId: Uuid, semesterId: Uuid) => ['curator', 'group', groupId, 'excuses', semesterId] as const,
  rules: () => ['curator', 'rules'] as const,
};

/** Значення `If-Match` для версії рядка (сильний ETag, як віддає core). */
export const ifMatch = (version: number) => ({ 'If-Match': `"${version}"` });

// ───────────────────────── Читання ─────────────────────────

export function useCuratedGroups() {
  return useQuery({
    queryKey: curatorKeys.groups(),
    queryFn: ({ signal }) => api.get<WireCuratedGroup[]>(curatorPaths.groups, undefined, { signal }).then((list) => list.map(curatedGroupFromWire)),
    staleTime: 5 * 60_000,
  });
}

export function useCuratorOverview(groupId: Uuid | undefined, semesterId: Uuid | undefined) {
  return useQuery({
    queryKey: curatorKeys.overview(groupId ?? '', semesterId ?? ''),
    queryFn: ({ signal }) => api.get<WireOverview>(curatorPaths.overview(groupId as Uuid), { semesterId }, { signal }).then(overviewFromWire),
    enabled: Boolean(groupId && semesterId),
  });
}

export function useCuratorAttendance(groupId: Uuid | undefined, semesterId: Uuid | undefined, by: AttendanceBy) {
  return useQuery({
    queryKey: curatorKeys.attendance(groupId ?? '', semesterId ?? '', by),
    queryFn: async ({ signal }): Promise<CuratorAttendanceDto> =>
      attendanceFromWire(
        await api.get<WireAttendance>(curatorPaths.attendance(groupId as Uuid), { semesterId, by: attendanceByToWire(by) }, { signal }),
      ),
    enabled: Boolean(groupId && semesterId),
    // перемикач «за місяцями / за дисциплінами» не блимає порожньою сторінкою
    placeholderData: keepPreviousData,
  });
}

export function useStudentAbsences(groupId: Uuid | undefined, studentId: Uuid | null, semesterId: Uuid | undefined) {
  return useQuery({
    queryKey: curatorKeys.studentAbsences(groupId ?? '', studentId ?? '', semesterId ?? ''),
    queryFn: ({ signal }) =>
      api.get<WireStudentAbsences>(curatorPaths.studentAbsences(studentId as Uuid), { semesterId }, { signal }).then(studentAbsencesFromWire),
    enabled: Boolean(groupId && studentId && semesterId),
  });
}

export function useCuratorExcuses(groupId: Uuid | undefined, semesterId: Uuid | undefined) {
  return useQuery({
    queryKey: curatorKeys.excuses(groupId ?? '', semesterId ?? ''),
    queryFn: ({ signal }) => api.get<WireExcuses>(curatorPaths.excuses(groupId as Uuid), { semesterId }, { signal }).then((dto) => dto.items.map(excuseFromWire)),
    enabled: Boolean(groupId && semesterId),
  });
}

// ───────────────────────── Довідки ─────────────────────────

export type SaveExcuseVariables = { id?: undefined; body: ExcuseRequest } | { id: Uuid; version: number; body: ExcuseUpdate };

/**
 * Нова довідка (POST) або зміна наявної (PUT з `If-Match`). Після збереження перечитуємо все про групу: години в
 * огляді, матриці й картці студента залежать від довідок. Помилки показує форма (поля й 409), тож тут без тостів.
 */
export function useSaveExcuse(groupId: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (variables: SaveExcuseVariables): Promise<CuratorExcuseDto> => {
      if (variables.id === undefined) return excuseFromWire(await api.post<WireExcuse>(curatorPaths.excuses(groupId), excuseCreateToWire(variables.body)));
      const path = curatorPaths.excuse(groupId, variables.id);
      return excuseFromWire(await api.put<WireExcuse>(path, excuseUpdateToWire(variables.body), { headers: ifMatch(variables.version) }));
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: curatorKeys.group(groupId) }),
  });
}

/** Видалення довідки з `If-Match`; 409 — довідку вже змінив хтось інший: перечитуємо й кажемо про це. */
export function useDeleteExcuse(groupId: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (excuse: Pick<CuratorExcuseDto, 'id' | 'version'>) =>
      api.delete(curatorPaths.excuse(groupId, excuse.id), { headers: ifMatch(excuse.version) }),
    onSuccess: () => notify.success('Довідку видалено'),
    onError: (error) => {
      if (isApiError(error) && error.status === 409) notify.error(STALE_DATA_MESSAGE);
      else notify.error(error, 'Не вдалося видалити довідку');
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: curatorKeys.group(groupId) }),
  });
}

// ───────────────────────── Правила (адміністратор) ─────────────────────────

export function useCuratorRules() {
  return useQuery({
    queryKey: curatorKeys.rules(),
    queryFn: ({ signal }) => api.get<WireRules>(curatorPaths.rules, undefined, { signal }).then(rulesFromWire),
  });
}

/** PUT правил з версією; на 409 сторінка показує пояснення й перечитує правила. Огляди груп після цього застаріли. */
export function useSaveCuratorRules() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CuratorRuleSetRequest) => api.put<WireRules>(curatorPaths.rules, rulesToWire(body)).then(rulesFromWire),
    onSuccess: (saved) => {
      queryClient.setQueryData(curatorKeys.rules(), saved);
      void queryClient.invalidateQueries({ queryKey: ['curator', 'group'] });
    },
    onError: (error) => {
      if (isApiError(error) && error.status === 409) void queryClient.invalidateQueries({ queryKey: curatorKeys.rules() });
    },
  });
}

// Чисті функції — у curator-levels.ts (без залежностей від інтерфейсу: їх імпортує й мок-сервер)
export { compareByRisk, hoursLevel } from './curator-levels';
