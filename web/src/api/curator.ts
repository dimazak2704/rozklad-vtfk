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

// ───────────────────────── Успішність, ризики, картка, нотатки, мітки (C-04…C-06, лейни 2-5a/2-5b) ─────────────────────────

/** Дисципліна у відповідях куратора — без кольору каталогу. */
export type CuratorDiscipline = Pick<DisciplineRef, 'id' | 'shortName' | 'name'>;
// Форма відповідей — як `CuratorInsightDtos` у core; рівень пропусків перекладаємо в `HoursLevel`, решта — як є.

export type GradeScale = 'FIVE' | 'TWELVE' | 'HUNDRED';
export type RiskRule = 'TWOS' | 'NOT_CERTIFIED' | 'AVERAGE' | 'ABSENCES' | 'DEBTS';
export const RISK_RULES: readonly RiskRule[] = ['TWOS', 'NOT_CERTIFIED', 'AVERAGE', 'ABSENCES', 'DEBTS'];

/** Стовпець зведення: журнал дисципліни групи у своїй шкалі. */
export interface GradeDisciplineDto {
  gradebookId: Uuid;
  disciplineId: Uuid;
  shortName: string;
  name: string;
  scale: GradeScale;
}

/** Клітинка зведення: середній у шкалі журналу і в п'ятибальній, останній КП, двійки й «на». */
export interface GradeCellDto {
  average: Nullable<number>;
  averageFive: Nullable<number>;
  gradedCount: number;
  lastControlPeriod: Nullable<number>;
  twos: number;
  notCertified: number;
}

export interface GradesRowDto {
  student: CuratorStudent;
  active: boolean;
  /** У порядку `disciplines`; null — студент не в цьому журналі (інша підгрупа). */
  cells: Array<GradeCellDto | null>;
  averageFive: Nullable<number>;
  twos: number;
  notCertified: number;
}

/** `GET /api/me/curator/groups/{groupId}/grades?semesterId` (ETag). */
export interface GroupGradesDto {
  group: GroupRef;
  semester: SemesterRef;
  asOf: IsoDate;
  disciplines: GradeDisciplineDto[];
  rows: GradesRowDto[];
  disciplineAverages: Array<number | null>;
  averageFive: Nullable<number>;
}

/** Причина ризику з готовим реченням сервера: «СТП: 2 незадовільні оцінки (поріг — 2)». */
export interface RiskReasonDto {
  rule: RiskRule;
  discipline: Nullable<CuratorDiscipline>;
  value: number;
  threshold: number;
  text: string;
}

export interface LabelChipDto {
  id: Uuid;
  labelId: Uuid;
  name: string;
  colorToken: Nullable<string>;
  groupWide: boolean;
}

export interface StudentRiskDto {
  student: CuratorStudent;
  active: boolean;
  atRisk: boolean;
  reasons: RiskReasonDto[];
  measuredHours: number;
  level: HoursLevel;
  noteCount: number;
  labels: LabelChipDto[];
}

export interface RiskRulesInfo {
  version: number;
  thresholds: CuratorThresholds;
  risk: CuratorRiskParams;
  /** Борги ще не рахуються (до 4-2a): правило «борги» не застосовується. */
  debtsKnown: boolean;
}

/** `GET /api/me/curator/groups/{groupId}/risks?semesterId` — усі студенти семестру, «ризик» = `atRisk`. */
export interface GroupRisksDto {
  group: GroupRef;
  semester: SemesterRef;
  asOf: IsoDate;
  rules: RiskRulesInfo;
  students: number;
  atRisk: number;
  byRule: Partial<Record<RiskRule, number>>;
  rows: StudentRiskDto[];
}

export interface NoteDto {
  id: Uuid;
  studentId: Uuid;
  groupId: Uuid;
  body: string;
  createdBy: Nullable<string>;
  createdAt: string;
  updatedBy: Nullable<string>;
  updatedAt: Nullable<string>;
  /** Мою нотатку можу змінити; адміністратор — будь-яку. */
  mine: boolean;
  version: number;
}

export interface LabelOptionDto {
  id: Uuid;
  name: string;
  meaning: Nullable<string>;
  colorToken: Nullable<string>;
  visibleToStudent: boolean;
  own: boolean;
}

export interface StudentLabelDto {
  id: Uuid;
  student: CuratorStudent;
  labelId: Uuid;
  name: string;
  meaning: Nullable<string>;
  colorToken: Nullable<string>;
  visibleToStudent: boolean;
  /** У всіх журналах групи (ставить куратор); false — мітка одного журналу, лише для читання. */
  groupWide: boolean;
  discipline: Nullable<CuratorDiscipline>;
  validFrom: Nullable<IsoDate>;
  validTo: Nullable<IsoDate>;
  editable: boolean;
  version: number;
}

export interface GroupLabelsDto {
  group: GroupRef;
  semester: SemesterRef;
  options: LabelOptionDto[];
  items: StudentLabelDto[];
}

/** `GET /api/me/curator/students/{studentId}?semesterId` (no-store). */
export interface StudentCardDto {
  student: CuratorStudent;
  group: GroupRef;
  semester: SemesterRef;
  asOf: IsoDate;
  thresholds: CuratorThresholds;
  attendance: { hours: AbsenceHours; measuredHours: number; level: HoursLevel };
  grades: Array<{ discipline: GradeDisciplineDto; grades: GradeCellDto | null }>;
  risk: { atRisk: boolean; reasons: RiskReasonDto[]; debtsKnown: boolean };
  labels: StudentLabelDto[];
  notes: NoteDto[];
}

export interface LabelAssignRequest {
  studentId: Uuid;
  labelId: Uuid;
  semesterId?: Uuid;
  validFrom: Nullable<IsoDate>;
  validTo: Nullable<IsoDate>;
}

/** `POST /api/admin/curator/rules/preview` — скільки студентів зачеплять правила, нічого не зберігаючи. */
export interface RulesPreviewDto {
  semester: Nullable<SemesterRef>;
  asOf: Nullable<IsoDate>;
  groups: number;
  students: number;
  atRisk: number;
  byRule: Partial<Record<RiskRule, number>>;
  debtsKnown: boolean;
}

type WireLevelOf<T> = Omit<T, 'level'> & { level: 'NONE' | 'WARN' | 'CRITICAL' };
type WireRisks = Omit<GroupRisksDto, 'rows' | 'rules'> & {
  rows: Array<WireLevelOf<StudentRiskDto>>;
  rules: Omit<RiskRulesInfo, 'thresholds'> & { thresholds: CuratorThresholds };
};
type WireCard = Omit<StudentCardDto, 'attendance'> & { attendance: WireLevelOf<StudentCardDto['attendance']> };

const toLevel = (level: 'NONE' | 'WARN' | 'CRITICAL'): HoursLevel => (level === 'NONE' ? 'OK' : level);
export const risksFromWire = (dto: WireRisks): GroupRisksDto => ({ ...dto, rows: dto.rows.map((row) => ({ ...row, level: toLevel(row.level) })) });
export const cardFromWire = (dto: WireCard): StudentCardDto => ({ ...dto, attendance: { ...dto.attendance, level: toLevel(dto.attendance.level) } });

export const insightPaths = {
  grades: (groupId: Uuid) => `${groupPath(groupId)}/grades`,
  risks: (groupId: Uuid) => `${groupPath(groupId)}/risks`,
  card: (studentId: Uuid) => `/me/curator/students/${encodeURIComponent(studentId)}`,
  notes: (groupId: Uuid, studentId: Uuid) => `${groupPath(groupId)}/students/${encodeURIComponent(studentId)}/notes`,
  note: (groupId: Uuid, noteId: Uuid) => `${groupPath(groupId)}/notes/${encodeURIComponent(noteId)}`,
  labels: (groupId: Uuid) => `${groupPath(groupId)}/labels`,
  label: (groupId: Uuid, id: Uuid) => `${groupPath(groupId)}/labels/${encodeURIComponent(id)}`,
  rulesPreview: '/admin/curator/rules/preview',
} as const;

export const insightKeys = {
  grades: (groupId: Uuid, semesterId: Uuid) => ['curator', 'group', groupId, 'grades', semesterId] as const,
  risks: (groupId: Uuid, semesterId: Uuid) => ['curator', 'group', groupId, 'risks', semesterId] as const,
  card: (groupId: Uuid, studentId: Uuid, semesterId: Uuid) => ['curator', 'group', groupId, 'card', studentId, semesterId] as const,
  labels: (groupId: Uuid, semesterId: Uuid) => ['curator', 'group', groupId, 'labels', semesterId] as const,
  preview: (draft: unknown) => ['curator', 'rules', 'preview', draft] as const,
};

export function useCuratorGrades(groupId: Uuid | undefined, semesterId: Uuid | undefined) {
  return useQuery({
    queryKey: insightKeys.grades(groupId ?? '', semesterId ?? ''),
    queryFn: ({ signal }) => api.get<GroupGradesDto>(insightPaths.grades(groupId as Uuid), { semesterId }, { signal }),
    enabled: Boolean(groupId && semesterId),
  });
}

export function useCuratorRisks(groupId: Uuid | undefined, semesterId: Uuid | undefined) {
  return useQuery({
    queryKey: insightKeys.risks(groupId ?? '', semesterId ?? ''),
    queryFn: ({ signal }) => api.get<WireRisks>(insightPaths.risks(groupId as Uuid), { semesterId }, { signal }).then(risksFromWire),
    enabled: Boolean(groupId && semesterId),
  });
}

/** Картка студента; ключ під групою, тож зміна нотатки, мітки чи довідки групи її перечитує. */
export function useStudentCard(groupId: Uuid | undefined, studentId: Uuid | undefined, semesterId: Uuid | undefined) {
  return useQuery({
    queryKey: insightKeys.card(groupId ?? '', studentId ?? '', semesterId ?? ''),
    queryFn: ({ signal }) => api.get<WireCard>(insightPaths.card(studentId as Uuid), { semesterId }, { signal }).then(cardFromWire),
    enabled: Boolean(groupId && studentId && semesterId),
  });
}

export function useGroupLabels(groupId: Uuid | undefined, semesterId: Uuid | undefined) {
  return useQuery({
    queryKey: insightKeys.labels(groupId ?? '', semesterId ?? ''),
    queryFn: ({ signal }) => api.get<GroupLabelsDto>(insightPaths.labels(groupId as Uuid), { semesterId }, { signal }),
    enabled: Boolean(groupId && semesterId),
    staleTime: 60_000,
  });
}

export type SaveNoteVariables = { id?: undefined; studentId: Uuid; body: string } | { id: Uuid; version: number; body: string };

/** Нова нотатка (POST) або зміна своєї (PUT з `If-Match`). Помилки (поле, 409) показує форма. */
export function useSaveNote(groupId: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (variables: SaveNoteVariables): Promise<NoteDto> =>
      variables.id === undefined
        ? api.post<NoteDto>(insightPaths.notes(groupId, variables.studentId), { body: variables.body })
        : api.put<NoteDto>(insightPaths.note(groupId, variables.id), { body: variables.body }, { headers: ifMatch(variables.version) }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: curatorKeys.group(groupId) }),
  });
}

export function useDeleteNote(groupId: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (note: Pick<NoteDto, 'id' | 'version'>) => api.delete(insightPaths.note(groupId, note.id), { headers: ifMatch(note.version) }),
    onSuccess: () => notify.success('Нотатку видалено'),
    onError: (error) => {
      if (isApiError(error) && error.status === 409) notify.error(STALE_DATA_MESSAGE);
      else notify.error(error, 'Не вдалося видалити нотатку');
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: curatorKeys.group(groupId) }),
  });
}

/** Мітка в усіх журналах групи. Після зміни перечитуємо групу куратора й журнали (легенда кожного журналу). */
export function useAssignLabel(groupId: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: LabelAssignRequest) => api.post<StudentLabelDto>(insightPaths.labels(groupId), body),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: curatorKeys.group(groupId) });
      void queryClient.invalidateQueries({ queryKey: ['gradebook'] });
    },
  });
}

export function useRemoveLabel(groupId: Uuid, semesterId: Uuid | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (label: Pick<StudentLabelDto, 'id' | 'version'>) =>
      api.delete(insightPaths.label(groupId, label.id), { headers: ifMatch(label.version), query: semesterId ? { semesterId } : undefined }),
    onSuccess: () => notify.success('Мітку знято'),
    onError: (error) => {
      if (isApiError(error) && error.status === 409) notify.error(STALE_DATA_MESSAGE);
      else notify.error(error, 'Не вдалося зняти мітку');
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: curatorKeys.group(groupId) });
      void queryClient.invalidateQueries({ queryKey: ['gradebook'] });
    },
  });
}

/** Живий підрахунок для редактора правил: чернетка без версії, нічого не зберігає. Невалідну чернетку не шлемо. */
export function useRulesPreview(draft: CuratorRuleSetRequest | null) {
  return useQuery({
    queryKey: insightKeys.preview(draft),
    queryFn: ({ signal }) => {
      const { version: _version, ...body } = rulesToWire(draft as CuratorRuleSetRequest);
      return api.post<RulesPreviewDto>(insightPaths.rulesPreview, body, { signal });
    },
    enabled: draft !== null,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
}
