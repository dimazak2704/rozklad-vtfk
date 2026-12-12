/**
 * Тіла запитів і відповідей core для «Моєї групи» (`curator/internal/CuratorDtos.java`, лейн 1-5a) і перетворення
 * в типи сторінок (`api/curator.ts`). Сторінки працюють з типами `curator.ts`; тут — лише як їх віддає й приймає
 * сервер. Модуль без залежностей від інтерфейсу: його імпортує й мок-сервер.
 */
import type { IsoDate, Nullable, Uuid } from './types';
import type {
  AbsenceHours,
  AttendanceBy,
  CuratedGroupDto,
  CuratorAttendanceDto,
  CuratorExcuseDto,
  CuratorOverviewDto,
  CuratorRuleSetDto,
  CuratorRuleSetRequest,
  CuratorStudent,
  ExcuseKind,
  ExcuseRequest,
  ExcuseUpdate,
  HoursLevel,
  StudentAbsencesDto,
  ThresholdScope,
} from './curator';

export type WireLevel = 'NONE' | 'WARN' | 'CRITICAL';

export interface WireCuratorRef {
  id: Uuid;
  shortName: string;
  displayName: string;
}

export interface WireGroup {
  id: Uuid;
  code: string;
  course: number;
  curator: Nullable<WireCuratorRef>;
}

export interface WireSemester {
  id: Uuid;
  name: string;
  startsOn: IsoDate;
  endsOn: IsoDate;
}

export interface WireThresholds {
  warnHours: number;
  criticalHours: number;
  scope: ThresholdScope;
}

export type WireStudent = CuratorStudent;
export type WireHours = AbsenceHours;

export interface WireCuratedGroup {
  id: Uuid;
  code: string;
  course: number;
  studentCount: number;
  curator: Nullable<WireCuratorRef>;
  mine: boolean;
}

export interface WireOverview {
  group: WireGroup;
  semester: WireSemester;
  asOf: IsoDate;
  thresholds: WireThresholds;
  students: number;
  absentToday: number;
  hours: WireHours;
  overWarn: number;
  overCritical: number;
  studentsWithTwos: number;
  notCertified: number;
  activeExcuses: number;
  attention: Array<{ student: WireStudent; unexcusedHours: number; level: WireLevel }>;
}

export interface WireAttendanceColumn {
  key: string;
  label: string;
  month?: string;
  disciplineId?: Uuid;
  title: string;
}

export interface WireAttendanceRow {
  student: WireStudent;
  memberFrom: IsoDate;
  memberTo: Nullable<IsoDate>;
  active: boolean;
  cells: WireHours[];
  total: WireHours;
  measuredHours: number;
  level: WireLevel;
}

export interface WireAttendance {
  group: WireGroup;
  semester: WireSemester;
  asOf: IsoDate;
  by: 'MONTH' | 'DISCIPLINE';
  thresholds: WireThresholds;
  columns: WireAttendanceColumn[];
  rows: WireAttendanceRow[];
  totals: WireHours[];
  total: WireHours;
}

export interface WireDiscipline {
  id: Uuid;
  shortName: string;
  name: string;
}

export interface WireAbsence {
  date: IsoDate;
  pair: number;
  discipline: Nullable<WireDiscipline>;
  hours: number;
  excused: boolean;
  excusedBy: Nullable<'MARK' | 'EXCUSE'>;
  excuseId: Nullable<Uuid>;
}

export interface WireExcuse {
  id: Uuid;
  student: WireStudent;
  groupId: Uuid;
  from: IsoDate;
  to: IsoDate;
  reason: ExcuseKind;
  note: Nullable<string>;
  editable: boolean;
  coveredHours: number;
  createdBy: Nullable<string>;
  createdAt: string;
  updatedBy: Nullable<string>;
  updatedAt: Nullable<string>;
  version: number;
}

export interface WireStudentAbsences {
  student: WireStudent;
  group: WireGroup;
  semester: WireSemester;
  asOf: IsoDate;
  thresholds: WireThresholds;
  total: WireHours;
  measuredHours: number;
  level: WireLevel;
  absences: WireAbsence[];
  excuses: WireExcuse[];
}

export interface WireExcuses {
  group: WireGroup;
  semester: WireSemester;
  items: WireExcuse[];
}

export interface WireExcuseCreate {
  studentId: Uuid;
  from: IsoDate;
  to: IsoDate;
  reason: ExcuseKind;
  note: Nullable<string>;
}

export type WireExcuseUpdate = Omit<WireExcuseCreate, 'studentId'>;

export interface WireRisk {
  twosMin: number;
  notCertifiedMin: number;
  averageBelow: number;
  absenceLevel: 'WARN' | 'CRITICAL';
  debtsMin: number;
}

export interface WireRules {
  version: number;
  absenceWarnHours: number;
  absenceCriticalHours: number;
  thresholdScope: ThresholdScope;
  risk: WireRisk;
  updatedBy: Nullable<string>;
  updatedAt: Nullable<string>;
}

export type WireRulesUpdate = Omit<WireRules, 'updatedBy' | 'updatedAt'>;

// ───────────────────────── Сервер → сторінка ─────────────────────────

export const levelFromWire = (level: WireLevel): HoursLevel => (level === 'NONE' ? 'OK' : level);

const groupFromWire = (group: WireGroup) => ({ id: group.id, code: group.code, course: group.course });

export function curatedGroupFromWire(group: WireCuratedGroup): CuratedGroupDto {
  return { ...groupFromWire(group), studentCount: group.studentCount, mine: group.mine };
}

export function overviewFromWire(dto: WireOverview): CuratorOverviewDto {
  return {
    group: groupFromWire(dto.group),
    semester: dto.semester,
    asOf: dto.asOf,
    thresholds: dto.thresholds,
    studentCount: dto.students,
    absentToday: dto.absentToday,
    hours: dto.hours,
    overWarn: dto.overWarn,
    overCritical: dto.overCritical,
    studentsWithTwos: dto.studentsWithTwos,
    notCertified: dto.notCertified,
    activeExcuses: dto.activeExcuses,
    attention: dto.attention.map((line) => ({ student: line.student, unexcusedHours: line.unexcusedHours, level: levelFromWire(line.level) })),
  };
}

export function attendanceFromWire(dto: WireAttendance): CuratorAttendanceDto {
  return {
    group: groupFromWire(dto.group),
    semester: dto.semester,
    asOf: dto.asOf,
    by: dto.by === 'DISCIPLINE' ? 'discipline' : 'month',
    thresholds: dto.thresholds,
    columns: dto.columns.map((column) => ({ key: column.key, label: column.label, title: column.title })),
    rows: dto.rows.map((row) => ({
      student: row.student,
      active: row.active,
      memberTo: row.memberTo,
      cells: row.cells,
      hours: row.total,
      measuredHours: row.measuredHours,
      level: levelFromWire(row.level),
    })),
    totals: dto.totals,
  };
}

export function excuseFromWire(dto: WireExcuse): CuratorExcuseDto {
  return {
    id: dto.id,
    groupId: dto.groupId,
    student: dto.student,
    dateFrom: dto.from,
    dateTo: dto.to,
    kind: dto.reason,
    note: dto.note,
    editable: dto.editable,
    hoursCovered: dto.coveredHours,
    createdAt: dto.createdAt,
    createdBy: dto.createdBy,
    version: dto.version,
  };
}

/** Пропуски студента: найновіші дні першими, у межах дня — за парою. */
export function studentAbsencesFromWire(dto: WireStudentAbsences): StudentAbsencesDto {
  return {
    student: dto.student,
    group: groupFromWire(dto.group),
    hours: dto.total,
    measuredHours: dto.measuredHours,
    level: levelFromWire(dto.level),
    items: dto.absences
      .map((absence) => ({
        date: absence.date,
        pair: absence.pair,
        discipline: absence.discipline ? { ...absence.discipline, color: null } : null,
        hours: absence.hours,
        excusedBy: absence.excused ? (absence.excusedBy ?? 'MARK') : null,
        excuseId: absence.excuseId,
      }))
      .sort((a, b) => (a.date === b.date ? a.pair - b.pair : a.date < b.date ? 1 : -1)),
    excuses: dto.excuses.map(excuseFromWire),
  };
}

export function rulesFromWire(dto: WireRules): CuratorRuleSetDto {
  return {
    version: dto.version,
    warnHours: dto.absenceWarnHours,
    criticalHours: dto.absenceCriticalHours,
    scope: dto.thresholdScope,
    risk: dto.risk,
    updatedAt: dto.updatedAt,
    updatedBy: dto.updatedBy,
  };
}

// ───────────────────────── Сторінка → сервер ─────────────────────────

export const attendanceByToWire = (by: AttendanceBy): WireAttendance['by'] => (by === 'discipline' ? 'DISCIPLINE' : 'MONTH');

export function excuseCreateToWire(body: ExcuseRequest): WireExcuseCreate {
  return { studentId: body.studentId, ...excuseUpdateToWire(body) };
}

export function excuseUpdateToWire(body: ExcuseUpdate): WireExcuseUpdate {
  return { from: body.dateFrom, to: body.dateTo, reason: body.kind, note: body.note };
}

export function rulesToWire(body: CuratorRuleSetRequest): WireRulesUpdate {
  return {
    version: body.version,
    absenceWarnHours: body.warnHours,
    absenceCriticalHours: body.criticalHours,
    thresholdScope: body.scope,
    risk: body.risk,
  };
}

/** Поля помилок сервера → поля форм сторінок (для `applyServerErrors`). */
export const EXCUSE_FIELD_ALIASES = { from: 'dateFrom', to: 'dateTo', reason: 'kind' } as const;
export const RULES_FIELD_ALIASES = {
  absenceWarnHours: 'warnHours',
  absenceCriticalHours: 'criticalHours',
  thresholdScope: 'scope',
  'risk.averageBelow': 'averageBelow',
  'risk.twosMin': 'twosMin',
} as const;
