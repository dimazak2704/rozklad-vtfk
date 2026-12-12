/**
 * Мок-API «Моєї групи» куратора у формі відповідей core (`CuratorDtos`, лейн 1-5a; типи — `api/curator-wire.ts`):
 * огляд, матриця пропусків у годинах, пропуски студента за днями, довідки з `If-Match` і правила порогів з версією.
 *
 * Демо: Кренцін (мок-користувач персоналу) — куратор 4КІ1, як на дипломному стенді (ROADMAP §3). Пропуски
 * ЗГЕНЕРОВАНІ детерміновано з розкладу 4КІ1 і студентів мок-контингенту: один студент понад 40 годин без поважної
 * причини, кілька — понад 20, решта — кілька годин. Чверть пропусків поважні за позначкою журналу; ще дві довідки
 * засіяні (DEC-14: поважний = позначка або довідка). Адміністратор відкриває будь-яку групу; чужа група — 404.
 *
 * `GET /me` тут же доповнюється `extensions.curatedGroups` (як `CuratorProfileContributor` у core): файл
 * сортується раніше за me.ts, тож MSW бере цей обробник, а сам профіль бере з `meFor` без змін.
 */
import { http, HttpResponse } from 'msw';
import { hoursLevel } from '@/api/curator-levels';
import type { AbsenceHours, AttendanceBy, CuratorStudent, ExcuseKind, HoursLevel } from '@/api/curator';
import type {
  WireAbsence,
  WireAttendance,
  WireCuratedGroup,
  WireExcuse,
  WireExcuseCreate,
  WireGroup,
  WireLevel,
  WireOverview,
  WireRules,
  WireRulesUpdate,
  WireStudentAbsences,
} from '@/api/curator-wire';
import type { DisciplineRef, FieldErrorDto, GroupDto, IsoDate, SemesterDto, SemesterRef, Uuid } from '@/api/types';
import type { MeProfile } from '@/app/routes/model';
import { DEV_ROLES } from '@/auth/devUser';
import { addDays, compareIsoDates, formatNumericDate, isIsoDate, todayInKyiv } from '@/lib/date';
import { MONTHS_NOMINATIVE, MONTHS_SHORT } from '@/lib/labels';
import { findGroup, groupNamed, groupRef, lessonsOn, SEMESTERS } from '../fixtures';
import { mockId } from '../ids';
import { apiPath, badRequest, businessRule, notFound, problem, readJson } from '../kit';
import { createMockStore } from '../store';
import { DEMO_GROUP_CODE, findStudent, groupMembers, isMemberOn, toStudentRef } from './contingent';
import { meFor } from './me';
import { mockNow } from './meta';

// ───────────────────────── Доступ ─────────────────────────

/** Групи, де мок-користувач персоналу — куратор. */
export function mockCuratedGroups(): GroupDto[] {
  return [groupNamed(DEMO_GROUP_CODE)];
}

const isAdmin = () => DEV_ROLES.includes('ADMIN');
const isStaff = () => DEV_ROLES.includes('TEACHER') || DEV_ROLES.includes('ADMIN') || DEV_ROLES.length === 0;

/** Група, яку можна відкрити, або 404 (чужа група не відрізняється від неіснуючої). */
function accessibleGroup(groupId: string | undefined): GroupDto {
  const group = groupId ? findGroup(groupId) : undefined;
  const allowed = group && (isAdmin() || mockCuratedGroups().some((g) => g.id === group.id));
  if (!group || !allowed) throw notFound('Групу не знайдено.');
  return group;
}

function semesterFrom(url: URL): SemesterDto {
  const id = url.searchParams.get('semesterId');
  if (!id) throw badRequest('Вкажіть семестр.', [{ field: 'semesterId', message: "Обов'язковий параметр" }]);
  const semester = SEMESTERS.find((s) => s.id === id);
  if (!semester) throw notFound('Семестр не знайдено.');
  return semester;
}

const semesterRef = (s: SemesterDto): SemesterRef => ({ id: s.id, name: s.name, startsOn: s.startsOn, endsOn: s.endsOn });

/** «Сьогодні» в межах семестру; до початку семестру — день перед ним (пропусків ще немає). */
function asOfIn(semester: SemesterDto): IsoDate {
  const today = todayInKyiv(mockNow());
  if (compareIsoDates(today, semester.endsOn) > 0) return semester.endsOn;
  if (compareIsoDates(today, semester.startsOn) < 0) return addDays(semester.startsOn, -1);
  return today;
}

// ───────────────────────── Згенеровані пропуски ─────────────────────────

interface AbsenceRecord {
  studentId: Uuid;
  date: IsoDate;
  pair: number;
  discipline: DisciplineRef | null;
  hours: number;
  /** Поважний за позначкою журналу («нп»). */
  excusedByMark: boolean;
}

/** Детермінований «кидок кубика» 0..1 з ключа (FNV-1a). */
function chance(key: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i += 1) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) / 0x1_0000_0000;
}

/** Частка пропущених пар за місцем у списку: третій — дуже багато, восьмий і п'ятнадцятий — багато, решта — мало. */
function absenceRate(index: number): number {
  if (index === 2) return 0.17;
  if (index === 7 || index === 14) return 0.085;
  return 0.012 + (index % 4) * 0.004;
}

/** Пропуски групи за весь семестр (кешуються; запити обрізають їх датою `asOf`). */
const absenceCache = new Map<string, AbsenceRecord[]>();

function absencesOf(group: GroupDto, semester: SemesterDto): AbsenceRecord[] {
  const cacheKey = `${group.id}/${semester.id}`;
  const cached = absenceCache.get(cacheKey);
  if (cached) return cached;
  const members = groupMembers(group.id, semester.startsOn, semester.endsOn);
  const rate = new Map(members.map((m, index) => [m.student.id, absenceRate(index)]));
  const records: AbsenceRecord[] = [];
  for (let date = semester.startsOn; compareIsoDates(date, semester.endsOn) <= 0; date = addDays(date, 1)) {
    const pairs = new Map<number, DisciplineRef | null>();
    for (const lesson of lessonsOn(date)) {
      if (lesson.group.id === group.id && !pairs.has(lesson.pair)) pairs.set(lesson.pair, lesson.discipline ?? null);
    }
    for (const [pair, discipline] of pairs) {
      for (const member of members) {
        if (!isMemberOn(member.student.id, group.id, date)) continue;
        const key = `${member.student.id}/${date}/${pair}`;
        if (chance(key) >= (rate.get(member.student.id) ?? 0)) continue;
        records.push({ studentId: member.student.id, date, pair, discipline, hours: 2, excusedByMark: chance(`${key}/excused`) < 0.25 });
      }
    }
  }
  absenceCache.set(cacheKey, records);
  return records;
}

// ───────────────────────── Довідки й правила ─────────────────────────

interface ExcuseRecord {
  id: Uuid;
  groupId: Uuid;
  studentId: Uuid;
  dateFrom: IsoDate;
  dateTo: IsoDate;
  kind: ExcuseKind;
  note: string | null;
  createdAt: string;
  createdBy: string | null;
  version: number;
}

/**
 * Дві засіяні довідки (як крок сіду `w1_5a_excuses.py`) у студентів з багатьма пропусками: на день їхнього першого
 * пропуску без поважної позначки в заданому місяці (і наступний), тож довідка справді щось покриває.
 */
function seedExcuses(): ExcuseRecord[] {
  const group = groupNamed(DEMO_GROUP_CODE);
  const semester = SEMESTERS.find((s) => s.active) as SemesterDto;
  const members = groupMembers(group.id, semester.startsOn, semester.endsOn);
  const absences = absencesOf(group, semester);
  const seeds: Array<[number, ExcuseKind, string | null, string]> = [
    [7, 'MEDICAL', 'Довідка з поліклініки', '2026-10'],
    [3, 'FAMILY', null, '2026-11'],
  ];
  return seeds.flatMap(([index, kind, note, month]) => {
    const student = members[index]?.student;
    const first = absences.find((a) => a.studentId === student?.id && !a.excusedByMark && a.date.startsWith(month));
    if (!student || !first) return [];
    return [{
      id: mockId('curator-excuse', `${student.id}-${first.date}`),
      groupId: group.id,
      studentId: student.id,
      dateFrom: first.date,
      dateTo: addDays(first.date, 1),
      kind,
      note,
      createdAt: '2026-10-22T08:15:00Z',
      createdBy: 'krentsin',
      version: 0,
    }];
  });
}

const excuseStore = createMockStore<ExcuseRecord[]>(seedExcuses);

/** Типові правила, як `V2_401__curator_rule_set` (DEC-20). */
const DEFAULT_RULES: WireRules = {
  version: 0,
  absenceWarnHours: 20,
  absenceCriticalHours: 40,
  thresholdScope: 'SEMESTER',
  risk: { twosMin: 2, notCertifiedMin: 1, averageBelow: 3, absenceLevel: 'WARN', debtsMin: 1 },
  updatedAt: null,
  updatedBy: null,
};
const rulesStore = createMockStore<WireRules>(() => DEFAULT_RULES);

const covers = (excuse: Pick<ExcuseRecord, 'dateFrom' | 'dateTo'>, date: IsoDate) =>
  compareIsoDates(excuse.dateFrom, date) <= 0 && compareIsoDates(date, excuse.dateTo) <= 0;

// ───────────────────────── Підрахунок ─────────────────────────

interface ResolvedAbsence extends AbsenceRecord {
  excuseId: Uuid | null;
}

/** Пропуски групи до `asOf` з довідками, що їх покривають. */
function resolvedAbsences(group: GroupDto, semester: SemesterDto, asOf: IsoDate): ResolvedAbsence[] {
  const excuses = excuseStore.get().filter((e) => e.groupId === group.id);
  return absencesOf(group, semester)
    .filter((a) => compareIsoDates(a.date, asOf) <= 0)
    .map((a) => ({ ...a, excuseId: excuses.find((e) => e.studentId === a.studentId && covers(e, a.date))?.id ?? null }));
}

const empty = (): AbsenceHours => ({ total: 0, excused: 0, unexcused: 0 });

function add(hours: AbsenceHours, absence: ResolvedAbsence): void {
  hours.total += absence.hours;
  if (absence.excusedByMark || absence.excuseId) hours.excused += absence.hours;
  else hours.unexcused += absence.hours;
}

function sum(list: readonly ResolvedAbsence[]): AbsenceHours {
  const hours = empty();
  for (const absence of list) add(hours, absence);
  return hours;
}

const monthOf = (date: IsoDate) => date.slice(0, 7);

/** Години без причини, за якими рахується рівень: увесь семестр або найгірший місяць (`thresholdScope`), як core. */
function measured(list: readonly ResolvedAbsence[]): number {
  if (rulesStore.get().thresholdScope !== 'MONTH') return sum(list).unexcused;
  const months = new Map<string, ResolvedAbsence[]>();
  for (const a of list) months.set(monthOf(a.date), [...(months.get(monthOf(a.date)) ?? []), a]);
  return Math.max(0, ...[...months.values()].map((items) => sum(items).unexcused));
}

const thresholds = () => {
  const rules = rulesStore.get();
  return { warnHours: rules.absenceWarnHours, criticalHours: rules.absenceCriticalHours, scope: rules.thresholdScope };
};

function levelOf(unexcused: number): WireLevel {
  const level: HoursLevel = hoursLevel(unexcused, thresholds());
  return level === 'OK' ? 'NONE' : level;
}

const curatorRef = { id: mockId('teacher', 'krentsin'), shortName: 'Кренцін М. Д.', displayName: 'Кренцін Микола Дмитрович' };
const wireGroup = (group: GroupDto): WireGroup => ({ ...groupRef(group), curator: curatorRef });
const wireStudent = (student: Parameters<typeof toStudentRef>[0]): CuratorStudent => {
  const ref = toStudentRef(student);
  return { id: ref.id, shortName: ref.shortName, fullName: ref.fullName };
};
const LEVEL_RANK: Record<WireLevel, number> = { CRITICAL: 0, WARN: 1, NONE: 2 };

function byStudent(list: readonly ResolvedAbsence[]): Map<Uuid, ResolvedAbsence[]> {
  const map = new Map<Uuid, ResolvedAbsence[]>();
  for (const absence of list) map.set(absence.studentId, [...(map.get(absence.studentId) ?? []), absence]);
  return map;
}

function overview(group: GroupDto, semester: SemesterDto): WireOverview {
  const asOf = asOfIn(semester);
  const members = groupMembers(group.id, semester.startsOn, asOf).filter((m) => isMemberOn(m.student.id, group.id, asOf) || m.memberTo !== null);
  const list = resolvedAbsences(group, semester, asOf);
  const perStudent = byStudent(list);
  const lines = members.map((m) => {
    const unexcusedHours = measured(perStudent.get(m.student.id) ?? []);
    return { student: wireStudent(m.student), unexcusedHours, level: levelOf(unexcusedHours) };
  });
  const attention = lines
    .filter((line) => line.level !== 'NONE')
    .sort((a, b) => LEVEL_RANK[a.level] - LEVEL_RANK[b.level] || b.unexcusedHours - a.unexcusedHours || a.student.fullName.localeCompare(b.student.fullName, 'uk'));
  const excuses = excuseStore.get().filter((e) => e.groupId === group.id);
  const today = todayInKyiv(mockNow());
  return {
    group: wireGroup(group),
    semester: semesterRef(semester),
    asOf,
    thresholds: thresholds(),
    students: members.filter((m) => isMemberOn(m.student.id, group.id, asOf)).length,
    absentToday: asOf === today ? new Set(list.filter((a) => a.date === asOf).map((a) => a.studentId)).size : 0,
    hours: sum(list),
    overWarn: attention.length,
    overCritical: attention.filter((line) => line.level === 'CRITICAL').length,
    studentsWithTwos: 0,
    notCertified: 0,
    activeExcuses: excuses.filter((e) => covers(e, asOf)).length,
    attention,
  };
}

function monthsOf(semester: SemesterDto, asOf: IsoDate): string[] {
  const months: string[] = [];
  for (let date = semester.startsOn; compareIsoDates(date, asOf) <= 0; date = addDays(date, 1)) {
    if (!months.includes(monthOf(date))) months.push(monthOf(date));
  }
  return months;
}

function attendance(group: GroupDto, semester: SemesterDto, by: AttendanceBy): WireAttendance {
  const asOf = asOfIn(semester);
  const list = resolvedAbsences(group, semester, asOf);
  const columns =
    by === 'month'
      ? monthsOf(semester, asOf).map((month) => {
          const index = Number(month.slice(5, 7)) - 1;
          return { key: month, label: MONTHS_SHORT[index] as string, month, title: `${MONTHS_NOMINATIVE[index]} ${month.slice(0, 4)}` };
        })
      : [...new Map(list.filter((a) => a.discipline).map((a) => [a.discipline?.id as string, a.discipline as DisciplineRef])).values()]
          .sort((a, b) => a.shortName.localeCompare(b.shortName, 'uk'))
          .map((d) => ({ key: d.id, label: d.shortName, disciplineId: d.id, title: d.name }));
  const keyOf = (a: ResolvedAbsence) => (by === 'month' ? monthOf(a.date) : (a.discipline?.id ?? ''));
  const cellsOf = (items: readonly ResolvedAbsence[]) =>
    columns.map((column) => sum(items.filter((a) => keyOf(a) === column.key)));
  const perStudent = byStudent(list);
  const members = groupMembers(group.id, semester.startsOn, asOf);
  return {
    group: wireGroup(group),
    semester: semesterRef(semester),
    asOf,
    by: by === 'month' ? 'MONTH' : 'DISCIPLINE',
    thresholds: thresholds(),
    columns,
    rows: members.map((m) => {
      const items = perStudent.get(m.student.id) ?? [];
      const measuredHours = measured(items);
      return {
        student: wireStudent(m.student),
        memberFrom: m.memberFrom,
        memberTo: m.memberTo,
        active: isMemberOn(m.student.id, group.id, asOf),
        cells: cellsOf(items),
        total: sum(items),
        measuredHours,
        level: levelOf(measuredHours),
      };
    }),
    totals: cellsOf(list),
    total: sum(list),
  };
}

// ───────────────────────── Довідки: перевірки ─────────────────────────

const KINDS: readonly ExcuseKind[] = ['MEDICAL', 'FAMILY', 'OFFICIAL', 'OTHER'];
const NOTE_MAX = 500;

function excuseDto(record: ExcuseRecord, group: GroupDto, semester: SemesterDto | undefined): WireExcuse {
  const student = findStudent(record.studentId);
  if (!student) throw notFound('Студента не знайдено.');
  const covered = semester
    ? resolvedAbsences(group, semester, asOfIn(semester)).filter((a) => a.excuseId === record.id && !a.excusedByMark).reduce((n, a) => n + a.hours, 0)
    : 0;
  return {
    id: record.id,
    student: wireStudent(student),
    groupId: record.groupId,
    from: record.dateFrom,
    to: record.dateTo,
    reason: record.kind,
    note: record.note,
    editable: record.groupId === group.id,
    coveredHours: covered,
    createdBy: record.createdBy,
    createdAt: record.createdAt,
    updatedBy: null,
    updatedAt: null,
    version: record.version,
  };
}

/** Семестр, у який потрапляє довідка (для `hoursCovered`). */
const semesterOfDate = (date: IsoDate) => SEMESTERS.find((s) => compareIsoDates(s.startsOn, date) <= 0 && compareIsoDates(date, s.endsOn) <= 0);

/** Перевірка тіла довідки як у core: поля, межі семестру, членство в групі, перетин з іншою довідкою. */
function validateExcuse(group: GroupDto, studentId: Uuid, body: Partial<WireExcuseCreate>, selfId?: Uuid): Response | null {
  const errors: FieldErrorDto[] = [];
  if (!isIsoDate(body.from)) errors.push({ field: 'from', message: 'Вкажіть першу дату.' });
  if (!isIsoDate(body.to)) errors.push({ field: 'to', message: 'Вкажіть останню дату.' });
  if (!body.reason || !KINDS.includes(body.reason)) errors.push({ field: 'reason', message: 'Оберіть причину.' });
  if (body.note != null && (typeof body.note !== 'string' || body.note.length > NOTE_MAX)) {
    errors.push({ field: 'note', message: `Не більше ${NOTE_MAX} символів` });
  }
  if (errors.length) return badRequest('Перевірте довідку.', errors);
  const dateFrom = body.from as IsoDate;
  const dateTo = body.to as IsoDate;
  if (compareIsoDates(dateFrom, dateTo) > 0) return badRequest('Перевірте дати.', [{ field: 'to', message: 'Не раніше за першу дату.' }]);
  const semester = semesterOfDate(dateFrom);
  if (!semester || compareIsoDates(dateTo, semester.endsOn) > 0) {
    return badRequest('Довідка має бути в межах одного семестру.', [{ field: 'to', message: 'Поза семестром' }]);
  }
  if (!groupMembers(group.id, dateFrom, dateTo).some((m) => m.student.id === studentId)) {
    return businessRule('EXCUSE_STUDENT_NOT_IN_GROUP', 'Студент не навчався в цій групі в жоден із цих днів.');
  }
  const clash = excuseStore
    .get()
    .find((e) => e.id !== selfId && e.studentId === studentId && compareIsoDates(e.dateFrom, dateTo) <= 0 && compareIsoDates(dateFrom, e.dateTo) <= 0);
  if (clash) {
    return businessRule('EXCUSE_OVERLAP', `Ця довідка перетинається з іншою: ${formatNumericDate(clash.dateFrom)}–${formatNumericDate(clash.dateTo)}.`);
  }
  return null;
}

/** Версія з `If-Match: "N"`; без заголовка — 428, як `PreconditionRequired` у core. */
function versionFrom(request: Request): number | Response {
  const raw = request.headers.get('If-Match');
  const match = raw?.match(/^(?:W\/)?"(\d+)"$/);
  if (!match) return problem({ status: 428, slug: 'precondition-required', detail: 'Потрібна версія запису (If-Match).' });
  return Number(match[1]);
}

const staleExcuse = () => problem({ status: 409, slug: 'stale-data', code: 'EXCUSE_CHANGED', detail: 'Довідку вже змінив хтось інший. Оновіть дані.' });

function excuseIn(group: GroupDto, id: string | undefined): ExcuseRecord {
  const excuse = excuseStore.get().find((e) => e.id === id && e.groupId === group.id);
  if (!excuse) throw notFound('Довідку не знайдено.');
  return excuse;
}

const blankToNull = (value: string | null | undefined) => (typeof value === 'string' && value.trim() ? value.trim() : null);

// ───────────────────────── Правила ─────────────────────────

function validateRules(body: Partial<WireRulesUpdate>): FieldErrorDto[] {
  const errors: FieldErrorDto[] = [];
  const int = (value: unknown, min: number, max: number) => typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
  if (!int(body.absenceWarnHours, 1, 999)) errors.push({ field: 'absenceWarnHours', message: 'Від 1 до 999 годин.' });
  if (!int(body.absenceCriticalHours, 2, 1000)) errors.push({ field: 'absenceCriticalHours', message: 'Від 2 до 1000 годин.' });
  if (!errors.length && (body.absenceCriticalHours as number) <= (body.absenceWarnHours as number)) {
    errors.push({ field: 'absenceCriticalHours', message: 'Другий поріг має бути більшим за перший.' });
  }
  if (body.thresholdScope !== 'SEMESTER' && body.thresholdScope !== 'MONTH') errors.push({ field: 'thresholdScope', message: 'Оберіть проміжок.' });
  const average = body.risk?.averageBelow;
  if (typeof average !== 'number' || average < 1 || average > 5) errors.push({ field: 'risk.averageBelow', message: 'Від 1,00 до 5,00.' });
  if (!int(body.risk?.twosMin, 1, 100)) errors.push({ field: 'risk.twosMin', message: 'Від 1 до 100.' });
  return errors;
}

// ───────────────────────── Для мок-API успішності й ризиків (curator-insight.ts, лейн 2-5b) ─────────────────────────

/** Те, що мок успішності, ризиків і картки бере з цього модуля: доступ, семестр, години й рівні пропусків. */
export const curatorMockKit = {
  accessibleGroup,
  semesterFrom,
  semesterRef,
  asOfIn,
  wireGroup,
  wireStudent,
  isAdmin,
  rules: () => rulesStore.get(),
  thresholds,
  /** Години пропусків кожного студента групи до `asOf`, години для рівня й рівень за поточними правилами. */
  hoursByStudent(group: GroupDto, semester: SemesterDto, asOf: IsoDate) {
    const perStudent = byStudent(resolvedAbsences(group, semester, asOf));
    return (studentId: Uuid) => {
      const items = perStudent.get(studentId) ?? [];
      const measuredHours = measured(items);
      return { hours: sum(items), measuredHours, level: levelOf(measuredHours) };
    };
  },
  /** Рівень для чернетки правил (живий підрахунок адміністратора). */
  levelFor: (measuredHours: number, warnHours: number, criticalHours: number): WireLevel =>
    measuredHours >= criticalHours ? 'CRITICAL' : measuredHours >= warnHours ? 'WARN' : 'NONE',
};

// ───────────────────────── Обробники ─────────────────────────

/** Профіль із `extensions.curatedGroups` для персоналу (§5.2); студентові — як є. */
export function meWithCuratedGroups(me: MeProfile): MeProfile {
  if (!me.roles.includes('TEACHER') && !me.roles.includes('ADMIN')) return me;
  return { ...me, extensions: { ...me.extensions, curatedGroups: mockCuratedGroups().map((g) => ({ id: g.id, code: g.code })) } };
}

export const handlers = [
  http.get(apiPath('/me'), () => HttpResponse.json(meWithCuratedGroups(meFor(DEV_ROLES)))),

  http.get(apiPath('/me/curator/groups'), () => {
    if (!isStaff()) return problem({ status: 403, detail: 'Недостатньо прав.' });
    const asOf = todayInKyiv(mockNow());
    const list: WireCuratedGroup[] = mockCuratedGroups().map((group) => ({
      ...groupRef(group),
      studentCount: groupMembers(group.id, asOf, asOf).length,
      curator: curatorRef,
      mine: true,
    }));
    return HttpResponse.json(list);
  }),

  http.get(apiPath('/me/curator/groups/:groupId/overview'), ({ params, request }) => {
    const group = accessibleGroup(params.groupId as string);
    return HttpResponse.json(overview(group, semesterFrom(new URL(request.url))), { headers: { 'Cache-Control': 'private, no-cache' } });
  }),

  http.get(apiPath('/me/curator/groups/:groupId/attendance'), ({ params, request }) => {
    const group = accessibleGroup(params.groupId as string);
    const url = new URL(request.url);
    const by = (url.searchParams.get('by') ?? 'MONTH').toUpperCase();
    if (by !== 'MONTH' && by !== 'DISCIPLINE') return badRequest('Невідоме групування.', [{ field: 'by', message: 'MONTH або DISCIPLINE.' }]);
    return HttpResponse.json(attendance(group, semesterFrom(url), by === 'MONTH' ? 'month' : 'discipline'));
  }),

  // як core: студент має бути в одній з груп куратора протягом семестру (інакше 404)
  http.get(apiPath('/me/curator/students/:studentId/absences'), ({ params, request }) => {
    const semester = semesterFrom(new URL(request.url));
    const asOf = asOfIn(semester);
    const studentId = params.studentId as string;
    const student = findStudent(studentId);
    const groups = mockCuratedGroups();
    const group = groups.find((g) => groupMembers(g.id, semester.startsOn, semester.endsOn).some((m) => m.student.id === studentId));
    if (!student || !group) return notFound('Студента не знайдено.');
    const list = resolvedAbsences(group, semester, asOf).filter((a) => a.studentId === studentId);
    const absences: WireAbsence[] = list
      .map((a) => ({
        date: a.date,
        pair: a.pair,
        discipline: a.discipline ? { id: a.discipline.id, shortName: a.discipline.shortName, name: a.discipline.name } : null,
        hours: a.hours,
        excused: a.excusedByMark || a.excuseId !== null,
        excusedBy: a.excusedByMark ? ('MARK' as const) : a.excuseId ? ('EXCUSE' as const) : null,
        excuseId: a.excuseId,
      }))
      .sort((a, b) => compareIsoDates(a.date, b.date) || a.pair - b.pair);
    const measuredHours = measured(list);
    const body: WireStudentAbsences = {
      student: wireStudent(student),
      group: wireGroup(group),
      semester: semesterRef(semester),
      asOf,
      thresholds: thresholds(),
      total: sum(list),
      measuredHours,
      level: levelOf(measuredHours),
      absences,
      excuses: excuseStore.get().filter((e) => e.studentId === studentId).map((e) => excuseDto(e, group, semester)),
    };
    return HttpResponse.json(body);
  }),

  http.get(apiPath('/me/curator/groups/:groupId/excuses'), ({ params, request }) => {
    const group = accessibleGroup(params.groupId as string);
    const semester = semesterFrom(new URL(request.url));
    const list = excuseStore
      .get()
      .filter((e) => e.groupId === group.id && compareIsoDates(e.dateFrom, semester.endsOn) <= 0 && compareIsoDates(e.dateTo, semester.startsOn) >= 0)
      .sort((a, b) => compareIsoDates(b.dateFrom, a.dateFrom))
      .map((e) => excuseDto(e, group, semester));
    return HttpResponse.json({ group: wireGroup(group), semester: semesterRef(semester), items: list });
  }),

  http.post(apiPath('/me/curator/groups/:groupId/excuses'), async ({ params, request }) => {
    const group = accessibleGroup(params.groupId as string);
    const body = (await readJson<Partial<WireExcuseCreate> | null>(request)) ?? {};
    if (typeof body.studentId !== 'string' || !findStudent(body.studentId)) {
      return badRequest('Перевірте довідку.', [{ field: 'studentId', message: 'Оберіть студента.' }]);
    }
    const invalid = validateExcuse(group, body.studentId, body);
    if (invalid) return invalid;
    const record: ExcuseRecord = {
      id: crypto.randomUUID(),
      groupId: group.id,
      studentId: body.studentId,
      dateFrom: body.from as IsoDate,
      dateTo: body.to as IsoDate,
      kind: body.reason as ExcuseKind,
      note: blankToNull(body.note),
      createdAt: mockNow().toISOString(),
      createdBy: meFor(DEV_ROLES).username,
      version: 0,
    };
    excuseStore.update((list) => [...list, record]);
    return HttpResponse.json(excuseDto(record, group, semesterOfDate(record.dateFrom)), { status: 201 });
  }),

  http.put(apiPath('/me/curator/groups/:groupId/excuses/:id'), async ({ params, request }) => {
    const group = accessibleGroup(params.groupId as string);
    const current = excuseIn(group, params.id as string);
    const version = versionFrom(request);
    if (version instanceof Response) return version;
    if (version !== current.version) return staleExcuse();
    const body = (await readJson<Partial<WireExcuseCreate> | null>(request)) ?? {};
    const invalid = validateExcuse(group, current.studentId, body, current.id);
    if (invalid) return invalid;
    const saved: ExcuseRecord = {
      ...current,
      dateFrom: body.from as IsoDate,
      dateTo: body.to as IsoDate,
      kind: body.reason as ExcuseKind,
      note: blankToNull(body.note),
      version: current.version + 1,
    };
    excuseStore.update((list) => list.map((e) => (e.id === saved.id ? saved : e)));
    return HttpResponse.json(excuseDto(saved, group, semesterOfDate(saved.dateFrom)));
  }),

  http.delete(apiPath('/me/curator/groups/:groupId/excuses/:id'), ({ params, request }) => {
    const group = accessibleGroup(params.groupId as string);
    const current = excuseIn(group, params.id as string);
    const version = versionFrom(request);
    if (version instanceof Response) return version;
    if (version !== current.version) return staleExcuse();
    excuseStore.update((list) => list.filter((e) => e.id !== current.id));
    return new HttpResponse(null, { status: 204 });
  }),

  // роль ADMIN для правил перевіряє сервер (SecurityConfig, матриця 1-5a); мок віддає їх будь-кому з персоналу
  http.get(apiPath('/admin/curator/rules'), () => {
    return HttpResponse.json(rulesStore.get());
  }),

  http.put(apiPath('/admin/curator/rules'), async ({ request }) => {
    const body = (await readJson<Partial<WireRulesUpdate> | null>(request)) ?? {};
    const current = rulesStore.get();
    if (body.version !== current.version) {
      return problem({ status: 409, slug: 'stale-data', code: 'CURATOR_RULES_CHANGED', detail: 'Правила вже змінив інший адміністратор.' });
    }
    const errors = validateRules(body);
    if (errors.length) return badRequest('Перевірте правила.', errors);
    const saved: WireRules = {
      version: current.version + 1,
      absenceWarnHours: body.absenceWarnHours as number,
      absenceCriticalHours: body.absenceCriticalHours as number,
      thresholdScope: body.thresholdScope as WireRules['thresholdScope'],
      risk: { ...current.risk, ...body.risk },
      updatedAt: mockNow().toISOString(),
      updatedBy: meFor(DEV_ROLES).username,
    };
    rulesStore.set(saved);
    return HttpResponse.json(saved);
  }),
];
