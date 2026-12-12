/**
 * Мок-API контингенту — як core `contingent` (docs/modules/contingent.md, `StudentDtos`): студенти, історія навчання
 * діями ENROLL/TRANSFER/LEAVE/EXPEL/RETURN з тими самими кодами 422, фінансування з датами, підгрупи студентів з
 * історією (`/student-subgroups`), вставка списку з Таблиць (`StudentTsv`, спрощено) з dryRun.
 *
 * ДЕМО-дані: 25 ЗГЕНЕРОВАНИХ студентів 4КІ1 (fixtures/students.ts). Один переведений з 4КІ2 з 05.10.2026, одна
 * в академвідпустці з 02.11.2026; типовий поділ — за абеткою навпіл, один студент перейшов з 2-ї підгрупи в 1-шу
 * з 12.10.2026. Номери наказів і заліковок вигадані.
 *
 * Доступ до кабінету (lane 1-3a, `StudentAccountService`): `/student-accounts` групи (стан і «Надати доступ групі»
 * з dryRun), `POST|DELETE /admin/students/{id}/account`. Демо: у більшості студентів 4КІ1 є вигаданий e-mail
 * `…@student.vtc.example`; двоє без e-mail, в одного — пошта працівника (домен коледжу `@vtc.vn.ua` мок вважає
 * службовим, DEC-15); п'ятеро вже входили, двоє ще ні, одному доступ вимкнув адміністратор.
 */
import { http, HttpResponse } from 'msw';
import type {
  BulkErrorDto,
  BulkRowDto,
  BulkStudentsRequest,
  BulkStudentsResultDto,
  FieldErrorDto,
  FundingDto,
  FundingRequest,
  GroupDto,
  GroupStudentDto,
  GroupStudentRequest,
  IsoDate,
  MembershipAction,
  MembershipChangeRequest,
  MembershipDto,
  MembershipEndReason,
  SemesterDto,
  StudentDetailDto,
  StudentDto,
  StudentFunding,
  StudentRef,
  StudentRequest,
  StudentStatus,
  SubgroupAssignmentDto,
  SubgroupAssignmentRequest,
  Uuid,
} from '@/api/types';
import type {
  GroupAccountsDto,
  GroupAccountStatesDto,
  StudentAccountAction,
  StudentAccountDto,
  StudentAccountRowDto,
  StudentAccountState,
} from '@/api/contingent';
import { addDays, compareIsoDates, formatNumericDate, isIsoDate, todayInKyiv } from '@/lib/date';
import { ACTIVE_SEMESTER, disciplineRef, findDiscipline, findGroup, generatedStudents, groupNamed, groupRef, SEMESTERS } from '../fixtures';
import { mockId } from '../ids';
import { apiPath, badRequest, notFound, paginate, problem, readJson, requiredParam } from '../kit';
import { createMockStore } from '../store';
import { mockNow } from './meta';

// ───────────────────────── Стан ─────────────────────────

interface StudentRecord {
  id: Uuid;
  lastName: string;
  firstName: string;
  middleName: string | null;
  recordBookNo: string | null;
  email: string | null;
  needsReview: boolean;
  note: string | null;
  createdAt: string;
  version: number;
}

/** Обліковий запис студента в сервісі входу (у моку — поруч із контингентом). */
interface AccountRecord {
  accountId: Uuid;
  state: Exclude<StudentAccountState, 'NONE'>;
  /** Хто вимкнув: адміністратора групове надання не перекриває, автоматичне (DEC-20) — вмикає знову. */
  disabledBy: 'ADMIN' | 'LIFECYCLE' | null;
}

interface FundingRecord extends FundingDto {
  studentId: Uuid;
}

interface ContingentState {
  students: Map<Uuid, StudentRecord>;
  memberships: Map<Uuid, MembershipDto & { studentId: Uuid }>;
  funding: FundingRecord[];
  subgroups: SubgroupAssignmentDto[];
  accounts: Map<Uuid, AccountRecord>;
  /** Росте з кожною зміною контингенту: частина ETag журналу (§11.4). */
  stamp: number;
}

export const DEMO_GROUP_CODE = '4КІ1';
/** Переведений студент: у групі з цієї дати (клітинки раніше — «не в групі»). */
export const DEMO_TRANSFER_FROM = '2026-10-05';
/** Академвідпустка з цієї дати (період навчання закрито напередодні). */
export const DEMO_LEAVE_FROM = '2026-11-02';
/** Перехід студента з 2-ї підгрупи в 1-шу. */
export const DEMO_SUBGROUP_MOVE_FROM = '2026-10-12';
/** Індекси згенерованих студентів 4КІ1 без e-mail і з поштою працівника (доступ їм не надати). */
const DEMO_NO_EMAIL: readonly number[] = [10, 17];
const DEMO_STAFF_EMAIL_INDEX = 13;
/** Домен коледжу: пошта з ним — службова (DEC-15), студентові доступ за нею не дають. */
const STAFF_EMAIL_DOMAIN = '@vtc.vn.ua';

/** Id запису студента, як у core: той самий для повторних спроб і двох адміністраторів одночасно. */
const studentAccountId = (studentId: Uuid): Uuid => mockId('student-account', studentId);

const UK = new Intl.Collator('uk');
const NAME_MAX = 100;
const RECORD_BOOK_MAX = 32;
const EMAIL_MAX = 254;
const NOTE_MAX = 500;
const ORDER_REF_MAX = 100;
const PASTE_MAX_ROWS = 200;
const ASSIGNMENTS_MAX = 500;

const fullNameOf = (s: Pick<StudentRecord, 'lastName' | 'firstName' | 'middleName'>) => [s.lastName, s.firstName, s.middleName].filter(Boolean).join(' ');

export function studentShortName(student: Pick<StudentRecord, 'lastName' | 'firstName' | 'middleName'>): string {
  const initials = [student.firstName, student.middleName].filter(Boolean).map((part) => `${(part as string).charAt(0)}.`);
  return [student.lastName, initials.join(' ')].filter(Boolean).join(' ');
}

export function toStudentRef(student: StudentRecord): StudentRef {
  return {
    id: student.id,
    lastName: student.lastName,
    firstName: student.firstName,
    middleName: student.middleName,
    fullName: fullNameOf(student),
    shortName: studentShortName(student),
  };
}

const compareStudents = (a: StudentRecord, b: StudentRecord) =>
  UK.compare(a.lastName, b.lastName) || UK.compare(a.firstName, b.firstName) || UK.compare(a.middleName ?? '', b.middleName ?? '');

function seed(): ContingentState {
  const group = groupNamed(DEMO_GROUP_CODE);
  const previous = groupNamed('4КІ2');
  const seeds = generatedStudents(25);
  const people = seeds.map(
    (person, index): StudentRecord => ({
      id: mockId('student', `${DEMO_GROUP_CODE}-${index}`),
      lastName: person.lastName,
      firstName: person.firstName,
      middleName: person.middleName,
      recordBookNo: `КІ-23-${String(index + 1).padStart(3, '0')}`,
      email: DEMO_NO_EMAIL.includes(index) ? null : index === DEMO_STAFF_EMAIL_INDEX ? 'nepyivoda@vtc.vn.ua' : `ki23-${String(index + 1).padStart(3, '0')}@student.vtc.example`,
      needsReview: false,
      note: null,
      createdAt: '2026-08-28T09:00:00Z',
      version: 0,
    }),
  );
  const state: ContingentState = { students: new Map(), memberships: new Map(), funding: [], subgroups: [], accounts: new Map(), stamp: 0 };
  const sorted = [...people].sort(compareStudents);
  const transferred = people[24] as StudentRecord;
  const onLeave = sorted.filter((s) => s !== transferred)[7] as StudentRecord;
  const span = (studentId: Uuid, m: Omit<MembershipDto, 'id' | 'endOrderRef' | 'orderRef'> & Partial<MembershipDto>) => {
    const id = mockId('membership', `${studentId}-${m.group.code}-${m.validFrom}`);
    state.memberships.set(id, { id, studentId, orderRef: null, endOrderRef: null, ...m });
  };
  people.forEach((student, index) => {
    state.students.set(student.id, student);
    state.funding.push({
      id: mockId('student-funding', student.id),
      studentId: student.id,
      funding: seeds[index]?.funding ?? 'REGIONAL_ORDER',
      validFrom: '2023-09-01',
    });
    if (student === transferred) {
      span(student.id, { group: groupRef(previous), validFrom: ACTIVE_SEMESTER.startsOn, validTo: addDays(DEMO_TRANSFER_FROM, -1), reason: 'ENROLL', endReason: 'TRANSFER', endOrderRef: '№ 214-к від 02.10.2026' });
      span(student.id, { group: groupRef(group), validFrom: DEMO_TRANSFER_FROM, validTo: null, reason: 'TRANSFER', endReason: null, orderRef: '№ 214-к від 02.10.2026' });
    } else {
      const leave = student === onLeave;
      span(student.id, {
        group: groupRef(group),
        validFrom: ACTIVE_SEMESTER.startsOn,
        validTo: leave ? addDays(DEMO_LEAVE_FROM, -1) : null,
        reason: 'ENROLL',
        endReason: leave ? 'LEAVE' : null,
        orderRef: '№ 101-к від 28.08.2026',
        endOrderRef: leave ? '№ 240-к від 30.10.2026' : null,
      });
    }
  });
  // доступ: перші п'ятеро вже входили, двоє ще ні, одному вимкнув адміністратор
  people.slice(0, 8).forEach((student, index) => {
    const accountState = index < 5 ? 'SIGNED_IN' : index < 7 ? 'GRANTED' : 'DISABLED';
    state.accounts.set(student.id, { accountId: studentAccountId(student.id), state: accountState, disabledBy: accountState === 'DISABLED' ? 'ADMIN' : null });
  });
  // типовий поділ: перша половина списку — 1 підгрупа, друга — 2
  const half = Math.ceil(sorted.length / 2);
  sorted.forEach((student, index) => {
    const from = student === transferred ? DEMO_TRANSFER_FROM : ACTIVE_SEMESTER.startsOn;
    const row = (subgroupNumber: number, validFrom: IsoDate, validTo: IsoDate | null): SubgroupAssignmentDto => ({
      id: mockId('student-subgroup', `${student.id}-${validFrom}`),
      studentId: student.id,
      semesterId: ACTIVE_SEMESTER.id,
      group: groupRef(group),
      discipline: null,
      subgroupNumber,
      validFrom,
      validTo,
    });
    if (index === half) {
      // перейшов з 2-ї підгрупи в 1-шу посеред семестру: історія лишається
      state.subgroups.push(row(2, from, addDays(DEMO_SUBGROUP_MOVE_FROM, -1)), row(1, DEMO_SUBGROUP_MOVE_FROM, null));
    } else {
      state.subgroups.push(row(index < half ? 1 : 2, from, null));
    }
  });
  return state;
}

/** Сіється при першому зверненні: модуль імпортують усі тести, а дані потрібні небагатьом. */
const store = createMockStore<ContingentState | null>(() => null);

function state(): ContingentState {
  const current = store.get();
  if (current) return current;
  const created = seed();
  store.set(created);
  return created;
}

function touch(): void {
  state().stamp += 1;
}

/** Лічильник змін контингенту (частина ETag журналу). */
export function contingentStamp(): number {
  return state().stamp;
}

const today = (): IsoDate => todayInKyiv(mockNow());

/**
 * Чи посилаються на студента інші області (журнал реєструє перевірку оцінок): тоді видалення — 409,
 * як `deleteOrConflict` у core.
 */
const referenceChecks = new Set<(studentId: Uuid) => boolean>();
export function registerStudentReference(check: (studentId: Uuid) => boolean): void {
  referenceChecks.add(check);
}

// ───────────────────────── Запити для журналу ─────────────────────────

const overlaps = (from: IsoDate, to: IsoDate | null, rangeFrom: IsoDate, rangeTo: IsoDate | null) =>
  (rangeTo === null || compareIsoDates(from, rangeTo) <= 0) && (to === null || compareIsoDates(to, rangeFrom) >= 0);

const covers = (from: IsoDate, to: IsoDate | null, date: IsoDate) =>
  compareIsoDates(from, date) <= 0 && (to === null || compareIsoDates(date, to) <= 0);

export function findStudent(id: Uuid): StudentRecord | undefined {
  return state().students.get(id);
}

function membershipsOf(studentId: Uuid): Array<MembershipDto & { studentId: Uuid }> {
  return [...state().memberships.values()].filter((m) => m.studentId === studentId).sort((a, b) => compareIsoDates(a.validFrom, b.validFrom));
}

const toMembershipDto = ({ studentId: _studentId, ...membership }: MembershipDto & { studentId: Uuid }): MembershipDto => membership;

/** Стан на дату, як `MembershipRules.status` у core. */
export function studentStatus(studentId: Uuid, date: IsoDate = today()): StudentStatus {
  const list = membershipsOf(studentId);
  if (list.some((m) => covers(m.validFrom, m.validTo, date))) return 'STUDYING';
  const previous = list
    .filter((m) => m.validTo !== null && compareIsoDates(m.validTo, date) < 0)
    .sort((a, b) => compareIsoDates(a.validTo as string, b.validTo as string))
    .at(-1);
  const byReason: Record<MembershipEndReason, StudentStatus> = {
    LEAVE: 'ACADEMIC_LEAVE',
    EXPEL: 'EXPELLED',
    GRADUATE: 'GRADUATED',
    TRANSFER: 'NOT_ENROLLED',
    PROMOTION: 'NOT_ENROLLED',
  };
  return previous?.endReason ? byReason[previous.endReason] : 'NOT_ENROLLED';
}

export interface GroupMember {
  student: StudentRecord;
  memberFrom: IsoDate;
  memberTo: IsoDate | null;
}

/** Студенти, які були в групі хоч день у межах [from, to], за абеткою; межі — від першого до останнього періоду. */
export function groupMembers(groupId: Uuid, from: IsoDate, to: IsoDate): GroupMember[] {
  const byStudent = new Map<Uuid, GroupMember>();
  for (const m of state().memberships.values()) {
    if (m.group.id !== groupId || !overlaps(m.validFrom, m.validTo, from, to)) continue;
    const student = state().students.get(m.studentId);
    if (!student) continue;
    const known = byStudent.get(student.id);
    if (!known) {
      byStudent.set(student.id, { student, memberFrom: m.validFrom, memberTo: m.validTo });
    } else {
      if (compareIsoDates(m.validFrom, known.memberFrom) < 0) known.memberFrom = m.validFrom;
      if (known.memberTo !== null && (m.validTo === null || compareIsoDates(m.validTo, known.memberTo) > 0)) known.memberTo = m.validTo;
    }
  }
  return [...byStudent.values()].sort((a, b) => compareStudents(a.student, b.student));
}

/** Періоди студента в групі, що перетинають [from, to], за датою (`memberships` рядка журналу). */
export function groupSpans(studentId: Uuid, groupId: Uuid, from: IsoDate, to: IsoDate): Array<{ from: IsoDate; to: IsoDate | null }> {
  return membershipsOf(studentId)
    .filter((m) => m.group.id === groupId && overlaps(m.validFrom, m.validTo, from, to))
    .map((m) => ({ from: m.validFrom, to: m.validTo }));
}

/** Чи навчався студент у групі в цей день. */
export function isMemberOn(studentId: Uuid, groupId: Uuid, date: IsoDate): boolean {
  return membershipsOf(studentId).some((m) => m.group.id === groupId && covers(m.validFrom, m.validTo, date));
}

/**
 * Чинні рядки поділу для дисципліни (як `Subgroups.resolve`): рядки дисципліни, а для студента без них — типові.
 * Без `disciplineId` — лише типові.
 */
export function effectiveAssignments(semesterId: Uuid, groupId: Uuid, disciplineId: Uuid | null): SubgroupAssignmentDto[] {
  const rows = state().subgroups.filter((r) => r.semesterId === semesterId && r.group.id === groupId);
  const specific = disciplineId ? rows.filter((r) => r.discipline?.id === disciplineId) : [];
  const withSpecific = new Set(specific.map((r) => r.studentId));
  return [...specific, ...rows.filter((r) => r.discipline === null && !withSpecific.has(r.studentId))].sort(
    (a, b) => compareIsoDates(a.validFrom, b.validFrom) || a.studentId.localeCompare(b.studentId),
  );
}

/** Чинні рядки поділу за студентом. */
export function effectiveSubgroups(semesterId: Uuid, groupId: Uuid, disciplineId: Uuid | null): Map<Uuid, SubgroupAssignmentDto[]> {
  const result = new Map<Uuid, SubgroupAssignmentDto[]>();
  for (const row of effectiveAssignments(semesterId, groupId, disciplineId)) {
    result.set(row.studentId, [...(result.get(row.studentId) ?? []), row]);
  }
  return result;
}

/** Номер підгрупи студента в день (0 — немає запису). */
export function subgroupOn(spans: readonly SubgroupAssignmentDto[] | undefined, date: IsoDate): number {
  return spans?.find((s) => covers(s.validFrom, s.validTo, date))?.subgroupNumber ?? 0;
}

function semesterOf(id: Uuid): SemesterDto {
  const semester = SEMESTERS.find((s) => s.id === id);
  if (!semester) throw notFound(`Семестр з id ${id} не знайдено.`);
  return semester;
}

/** Уся історія поділу групи в семестрі (типові й за дисциплінами). */
export function assignmentsOf(groupId: Uuid, semesterId: Uuid): SubgroupAssignmentDto[] {
  return state()
    .subgroups.filter((r) => r.semesterId === semesterId && r.group.id === groupId)
    .sort((a, b) => compareIsoDates(a.validFrom, b.validFrom) || a.studentId.localeCompare(b.studentId));
}

/**
 * Новий поділ з `from` (як `SubgroupAssignmentService` + `SubgroupTimeline`): рядки від `from` видаляються, рядок,
 * що покриває `from`, закривається днем раніше, новий відкривається з `from`; той самий номер до кінця семестру —
 * без змін. Кидає 400 з помилками рядків. `fixedDisciplineId` — для журналу: дисципліна з самого журналу.
 */
export function assignSubgroups(group: GroupDto, semesterId: Uuid, body: SubgroupAssignmentRequest, fixedDisciplineId?: Uuid): SubgroupAssignmentDto[] {
  const semester = semesterOf(semesterId);
  const from = body.from ?? semester.startsOn;
  const errors: FieldErrorDto[] = [];
  if (!isIsoDate(from) || compareIsoDates(from, semester.startsOn) < 0 || compareIsoDates(from, semester.endsOn) > 0) {
    errors.push({ field: 'from', message: `Дата має бути в межах семестру (${formatNumericDate(semester.startsOn)} – ${formatNumericDate(semester.endsOn)}).` });
  }
  const items = Array.isArray(body.items) ? body.items : [];
  if (items.length === 0) errors.push({ field: 'items', message: 'Додайте хоча б одного студента.' });
  if (items.length > ASSIGNMENTS_MAX) errors.push({ field: 'items', message: `Не більше ${ASSIGNMENTS_MAX} рядків за раз.` });
  const numbers = new Set((group.subgroups ?? []).map((s) => s.number));
  const seen = new Set<string>();
  items.forEach((item, index) => {
    const prefix = `items[${index}].`;
    const disciplineId = fixedDisciplineId ?? item.disciplineId ?? null;
    if (!state().students.has(item.studentId)) errors.push({ field: `${prefix}studentId`, message: 'Студента не знайдено.' });
    else if (seen.has(`${item.studentId}|${disciplineId ?? ''}`)) errors.push({ field: `${prefix}studentId`, message: 'Студент із цією дисципліною вже є в запиті.' });
    else if (isIsoDate(from) && !membershipsOf(item.studentId).some((m) => m.group.id === group.id && overlaps(m.validFrom, m.validTo, from, semester.endsOn))) {
      errors.push({ field: `${prefix}studentId`, message: `Студент не навчається в групі ${group.code} у цьому семестрі з ${formatNumericDate(from)}.` });
    }
    seen.add(`${item.studentId}|${disciplineId ?? ''}`);
    if (disciplineId && !findDiscipline(disciplineId)) errors.push({ field: `${prefix}disciplineId`, message: 'Дисципліну не знайдено.' });
    const number = item.subgroupNumber ?? null;
    if (number !== null && !numbers.has(number)) errors.push({ field: `${prefix}subgroupNumber`, message: `У групі ${group.code} немає підгрупи ${number}.` });
  });
  if (errors.length > 0) throw badRequest('Перевірте підгрупи студентів.', errors);

  let rows = state().subgroups;
  let changed = false;
  for (const item of items) {
    const disciplineId = fixedDisciplineId ?? item.disciplineId ?? null;
    const own = (r: SubgroupAssignmentDto) =>
      r.studentId === item.studentId && r.semesterId === semesterId && r.group.id === group.id && (r.discipline?.id ?? null) === disciplineId;
    const number = item.subgroupNumber ?? null;
    const covering = rows.find((r) => own(r) && covers(r.validFrom, r.validTo, from));
    const later = rows.some((r) => own(r) && compareIsoDates(r.validFrom, from) > 0);
    if (!later && ((covering && covering.subgroupNumber === number && covering.validTo === null) || (!covering && number === null))) continue;
    changed = true;
    rows = rows
      .filter((r) => !(own(r) && compareIsoDates(r.validFrom, from) >= 0))
      .map((r) => (own(r) && covers(r.validFrom, r.validTo, from) ? { ...r, validTo: addDays(from, -1) } : r));
    if (number !== null) {
      const discipline = disciplineId ? findDiscipline(disciplineId) : undefined;
      rows.push({
        id: mockId('student-subgroup', crypto.randomUUID()),
        studentId: item.studentId,
        semesterId,
        group: groupRef(group),
        discipline: discipline ? disciplineRef(discipline) : null,
        subgroupNumber: number,
        validFrom: from,
        validTo: null,
      });
    }
  }
  if (changed) {
    state().subgroups = rows;
    touch();
  }
  return assignmentsOf(group.id, semesterId);
}

// ───────────────────────── DTO ─────────────────────────

function fundingOn(studentId: Uuid, date: IsoDate): StudentFunding | null {
  return (
    state()
      .funding.filter((f) => f.studentId === studentId && compareIsoDates(f.validFrom, date) <= 0)
      .sort((a, b) => compareIsoDates(a.validFrom, b.validFrom))
      .at(-1)?.funding ?? null
  );
}

function toStudentDto(student: StudentRecord, on: IsoDate = today()): StudentDto {
  const open = membershipsOf(student.id).find((m) => covers(m.validFrom, m.validTo, on));
  return {
    ...toStudentRef(student),
    recordBookNo: student.recordBookNo,
    email: student.email,
    needsReview: student.needsReview,
    note: student.note,
    status: studentStatus(student.id, on),
    group: open?.group ?? null,
    funding: fundingOn(student.id, on),
    version: student.version,
  };
}

function toDetail(student: StudentRecord, on: IsoDate = today()): StudentDetailDto {
  return {
    student: toStudentDto(student, on),
    memberships: membershipsOf(student.id).map(toMembershipDto),
    funding: state()
      .funding.filter((f) => f.studentId === student.id)
      .sort((a, b) => compareIsoDates(a.validFrom, b.validFrom))
      .map(({ id, funding, validFrom }) => ({ id, funding, validFrom })),
    subgroups: state()
      .subgroups.filter((r) => r.studentId === student.id)
      .sort((a, b) => compareIsoDates(a.validFrom, b.validFrom)),
  };
}

// ───────────────────────── Перевірки ─────────────────────────

const FUNDINGS: readonly StudentFunding[] = ['REGIONAL_ORDER', 'CONTRACT', 'OTHER'];
const ACTIONS: readonly MembershipAction[] = ['ENROLL', 'TRANSFER', 'LEAVE', 'EXPEL', 'RETURN'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EMAIL_MESSAGE = 'Некоректна адреса e-mail.';

const blankToNull = (value: string | null | undefined): string | null => {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
};

function staleData(): Response {
  return problem({
    status: 409,
    slug: 'stale-data',
    title: 'Дані змінилися',
    detail: 'Цей запис уже змінив хтось інший. Оновіть сторінку й внесіть зміни ще раз.',
  });
}

function validateStudent(body: Partial<StudentRequest>, selfId: Uuid | null, errors: FieldErrorDto[] = []): FieldErrorDto[] {
  const add = (field: string, message: string) => errors.push({ field, message });
  for (const field of ['lastName', 'firstName'] as const) {
    const value = blankToNull(body[field]);
    if (value === null) add(field, 'Обовʼязкове поле');
    else if (value.length > NAME_MAX) add(field, `Не більше ${NAME_MAX} символів`);
  }
  if ((blankToNull(body.middleName)?.length ?? 0) > NAME_MAX) add('middleName', `Не більше ${NAME_MAX} символів`);
  if ((blankToNull(body.note)?.length ?? 0) > NOTE_MAX) add('note', `Не більше ${NOTE_MAX} символів`);
  const record = blankToNull(body.recordBookNo);
  if (record && record.length > RECORD_BOOK_MAX) add('recordBookNo', `Не більше ${RECORD_BOOK_MAX} символів`);
  const recordOwner = record ? [...state().students.values()].find((s) => s.id !== selfId && s.recordBookNo?.toLowerCase() === record.toLowerCase()) : undefined;
  if (recordOwner) add('recordBookNo', `Цей номер залікової книжки вже має студент ${studentShortName(recordOwner)}`);
  const email = blankToNull(body.email);
  if (email && (!EMAIL_RE.test(email) || email.length > EMAIL_MAX)) add('email', EMAIL_MESSAGE);
  const emailOwner = email ? [...state().students.values()].find((s) => s.id !== selfId && s.email?.toLowerCase() === email.toLowerCase()) : undefined;
  if (emailOwner) add('email', `Цей e-mail уже має студент ${studentShortName(emailOwner)}`);
  return errors;
}

function getStudent(id: string): StudentRecord {
  const student = state().students.get(id);
  if (!student) throw notFound(`Студента з id ${id} не знайдено.`);
  return student;
}

function requireGroup(id: string): GroupDto {
  const group = findGroup(id);
  if (!group) throw notFound(`Групу з id ${id} не знайдено.`);
  return group;
}

function onParam(url: URL): IsoDate {
  const on = url.searchParams.get('on');
  if (on === null) return today();
  if (!isIsoDate(on)) throw badRequest('Некоректний параметр.', [{ field: 'on', message: 'Дата у форматі РРРР-ММ-ДД' }]);
  return on;
}

const rule = (code: string, detail: string): Response => problem({ status: 422, slug: 'business-rule', code, detail });

/**
 * Зміна історії навчання з дати D (як `MembershipRules.plan`): ENROLL/RETURN відкривають період, TRANSFER закриває
 * поточний на D − 1 і відкриває новий, LEAVE/EXPEL закривають. Кидає 422 з кодами core.
 */
function changeMembership(student: StudentRecord, action: MembershipAction, group: GroupDto | null, date: IsoDate, orderRef: string | null): void {
  const spans = membershipsOf(student.id);
  const covering = spans.find((m) => covers(m.validFrom, m.validTo, date));
  const later = spans.some((m) => compareIsoDates(m.validFrom, date) > 0);
  const day = formatNumericDate(date);
  const memberships = state().memberships;
  if (action === 'ENROLL' || action === 'RETURN') {
    if (covering) throw rule('STUDENT_ALREADY_STUDYING', `На ${day} студент уже навчається в групі ${covering.group.code}. Оформіть переведення.`);
    if (later) throw rule('MEMBERSHIP_LATER_EXISTS', `Після ${day} у студента вже є записи про навчання. Спершу виправте їх.`);
    const last = spans.at(-1);
    if (action === 'RETURN' && last?.endReason !== 'LEAVE' && last?.endReason !== 'EXPEL') {
      throw rule('RETURN_WITHOUT_BREAK', 'Поновити можна лише студента, який був в академвідпустці або відрахований.');
    }
    const id = mockId('membership', crypto.randomUUID());
    memberships.set(id, { id, studentId: student.id, group: groupRef(group as GroupDto), validFrom: date, validTo: null, reason: action, endReason: null, orderRef, endOrderRef: null });
    touch();
    return;
  }
  if (!covering) throw rule('STUDENT_NOT_STUDYING', `На ${day} студент не навчається в жодній групі.`);
  if (compareIsoDates(covering.validFrom, date) >= 0) {
    throw rule('MEMBERSHIP_TOO_EARLY', `Студент навчається в групі з ${formatNumericDate(covering.validFrom)}: дата зміни має бути пізнішою.`);
  }
  if (later) throw rule('MEMBERSHIP_LATER_EXISTS', `Після ${day} у студента вже є записи про навчання. Спершу виправте їх.`);
  if (action === 'TRANSFER' && group?.id === covering.group.id) throw rule('TRANSFER_SAME_GROUP', `Студент уже навчається в групі ${group.code}.`);
  const endReason: MembershipEndReason = action === 'TRANSFER' ? 'TRANSFER' : action;
  memberships.set(covering.id, { ...covering, validTo: addDays(date, -1), endReason, endOrderRef: orderRef });
  if (action === 'TRANSFER' && group) {
    const id = mockId('membership', crypto.randomUUID());
    // запис про завершення старого періоду переходить на новий
    memberships.set(id, {
      id,
      studentId: student.id,
      group: groupRef(group),
      validFrom: date,
      validTo: covering.validTo,
      reason: 'TRANSFER',
      endReason: covering.endReason,
      orderRef,
      endOrderRef: covering.endOrderRef,
    });
  }
  touch();
}

function setFunding(studentId: Uuid, funding: StudentFunding, validFrom: IsoDate): void {
  const list = state().funding.filter((f) => !(f.studentId === studentId && f.validFrom === validFrom));
  list.push({ id: mockId('student-funding', crypto.randomUUID()), studentId, funding, validFrom });
  state().funding = list;
  touch();
}

function createStudent(body: StudentRequest | GroupStudentRequest): StudentRecord {
  const student: StudentRecord = {
    id: mockId('student', crypto.randomUUID()),
    lastName: body.lastName.trim(),
    firstName: body.firstName.trim(),
    middleName: blankToNull(body.middleName),
    recordBookNo: blankToNull(body.recordBookNo),
    email: blankToNull(body.email),
    needsReview: 'needsReview' in body ? (body.needsReview ?? false) : false,
    note: blankToNull(body.note),
    createdAt: mockNow().toISOString(),
    version: 0,
  };
  state().students.set(student.id, student);
  touch();
  return student;
}

// ───────────────────────── Вставка з таблиці ─────────────────────────

type Column = 'name' | 'recordBookNo' | 'email' | 'funding' | 'subgroup';
const WITH_RECORD_BOOK: readonly Column[] = ['name', 'recordBookNo', 'email', 'funding', 'subgroup'];
const WITHOUT_RECORD_BOOK: readonly Column[] = ['name', 'email', 'funding', 'subgroup'];

/** Слова фінансування (зручність розбору, не правило коледжу). */
const FUNDING_WORDS: Readonly<Record<string, StudentFunding>> = {
  бюджет: 'REGIONAL_ORDER',
  б: 'REGIONAL_ORDER',
  'регіональне замовлення': 'REGIONAL_ORDER',
  рз: 'REGIONAL_ORDER',
  'державне замовлення': 'REGIONAL_ORDER',
  держзамовлення: 'REGIONAL_ORDER',
  дз: 'REGIONAL_ORDER',
  контракт: 'CONTRACT',
  к: 'CONTRACT',
  інше: 'OTHER',
};

function headerColumn(cell: string): Column | null {
  const key = cell.toLocaleLowerCase('uk');
  if (key.includes('піб') || key.startsWith('прізвище') || key.startsWith('студент')) return 'name';
  if (key.includes('залік') || key.includes('книжк')) return 'recordBookNo';
  if (key.includes('mail') || key.includes('пошт')) return 'email';
  if (key.includes('фінанс')) return 'funding';
  if (key.includes('підгруп')) return 'subgroup';
  return null;
}

interface PastedRow {
  line: number;
  lastName: string | null;
  firstName: string | null;
  middleName: string | null;
  recordBookNo: string | null;
  email: string | null;
  funding: StudentFunding | null;
  subgroup: number | null;
  errors: BulkErrorDto[];
}

const unquote = (cell: string) => cell.trim().replace(/^"(.*)"$/s, '$1').trim();

function parsePaste(text: string): PastedRow[] {
  const lines = text.split(/\r?\n/).map((raw, index) => ({ line: index + 1, cells: raw.split('\t').map(unquote) }));
  const filled = lines.filter((l) => l.cells.some((c) => c !== ''));
  // провідний стовпець з номером рядка відкидається
  for (const l of filled) if (/^\d+\.?$/.test(l.cells[0] ?? '') && l.cells.length > 1) l.cells.shift();
  let layout: readonly (Column | null)[] | null = null;
  const first = filled[0];
  if (first && first.cells.some((c) => headerColumn(c) !== null)) {
    layout = first.cells.map(headerColumn);
    filled.shift();
  }
  return filled.map(({ line, cells }) => {
    const columns = layout ?? ((cells[1] ?? '').includes('@') ? WITHOUT_RECORD_BOOK : WITH_RECORD_BOOK);
    const value = (column: Column) => blankToNull(cells[columns.indexOf(column)] ?? '');
    const errors: BulkErrorDto[] = [];
    const raw = value('name') ?? '';
    const words = raw.split(/\s+/).filter(Boolean);
    if (raw === '') errors.push({ column: 'name', message: 'Вкажіть ПІБ студента.' });
    else if (/[@\d]/.test(raw)) errors.push({ column: 'name', message: `ПІБ «${raw}» схоже на інше поле: перевірте порядок стовпців.` });
    else if (words.length < 2) errors.push({ column: 'name', message: `Вкажіть прізвище та ім'я: «${raw}».` });
    else if (words.some((w) => w.length > NAME_MAX)) errors.push({ column: 'name', message: `Частина ПІБ задовга: до ${NAME_MAX} символів.` });
    const recordBookNo = value('recordBookNo');
    if (recordBookNo && recordBookNo.length > RECORD_BOOK_MAX) {
      errors.push({ column: 'recordBookNo', message: `Номер залікової книжки задовгий: до ${RECORD_BOOK_MAX} символів.` });
    }
    const email = value('email');
    if (email && !EMAIL_RE.test(email)) errors.push({ column: 'email', message: `Некоректна адреса e-mail «${email}».` });
    const fundingText = value('funding');
    const funding = fundingText ? (FUNDING_WORDS[fundingText.toLocaleLowerCase('uk')] ?? null) : null;
    if (fundingText && !funding) errors.push({ column: 'funding', message: `Невідоме фінансування «${fundingText}»: вкажіть «бюджет», «контракт» або «інше».` });
    const subgroupText = value('subgroup');
    const subgroup = subgroupText && /^[1-9]$/.test(subgroupText) ? Number(subgroupText) : null;
    if (subgroupText && subgroup === null) errors.push({ column: 'subgroup', message: `Підгрупа «${subgroupText}» має бути числом від 1 до 9.` });
    return {
      line,
      lastName: words[0] ?? null,
      firstName: words[1] ?? null,
      middleName: words.length > 2 ? words.slice(2).join(' ') : null,
      recordBookNo,
      email,
      funding,
      subgroup,
      errors,
    };
  });
}

const normalized = (r: { lastName: string | null; firstName: string | null; middleName: string | null }) =>
  fullNameOf({ lastName: r.lastName ?? '', firstName: r.firstName ?? '', middleName: r.middleName }).toLocaleLowerCase('uk').replace(/[’'ʼ]/g, 'ʼ');

interface Planned {
  row: PastedRow;
  student: StudentRecord | null;
  changes: string[];
  enroll: 'ENROLL' | 'RETURN' | null;
}

const FUNDING_LABELS: Readonly<Record<StudentFunding, string>> = { REGIONAL_ORDER: 'бюджет', CONTRACT: 'контракт', OTHER: 'інше' };

function bulkImport(body: BulkStudentsRequest, dryRun: boolean): BulkStudentsResultDto {
  const errors: FieldErrorDto[] = [];
  const group = body.groupId ? findGroup(body.groupId) : undefined;
  if (!body.groupId) errors.push({ field: 'groupId', message: 'Оберіть групу.' });
  else if (!group) errors.push({ field: 'groupId', message: 'Групу не знайдено.' });
  if (!isIsoDate(body.enrolledOn)) errors.push({ field: 'enrolledOn', message: 'Дата у форматі РРРР-ММ-ДД' });
  if ((body.orderRef?.length ?? 0) > ORDER_REF_MAX) errors.push({ field: 'orderRef', message: `Не більше ${ORDER_REF_MAX} символів` });
  const rows = typeof body.text === 'string' ? parsePaste(body.text) : [];
  if (rows.length === 0) errors.push({ field: 'text', message: 'Вставте хоча б один рядок зі студентом.' });
  else if (rows.length > PASTE_MAX_ROWS) errors.push({ field: 'text', message: `За один раз можна вставити до ${PASTE_MAX_ROWS} студентів.` });
  let semester: SemesterDto | undefined;
  if (errors.length === 0 && rows.some((r) => r.subgroup !== null)) {
    semester = body.semesterId ? SEMESTERS.find((s) => s.id === body.semesterId) : SEMESTERS.find((s) => covers(s.startsOn, s.endsOn, body.enrolledOn));
    if (body.semesterId && !semester) errors.push({ field: 'semesterId', message: 'Семестр не знайдено.' });
    else if (!semester) errors.push({ field: 'semesterId', message: 'Дата зарахування не входить у жоден семестр: оберіть семестр для підгруп.' });
    else if (compareIsoDates(body.enrolledOn, semester.endsOn) > 0) {
      errors.push({ field: 'enrolledOn', message: `Дата зарахування пізніша за кінець семестру ${formatNumericDate(semester.endsOn)}.` });
    }
  }
  if (errors.length > 0 || !group) throw badRequest('Перевірте дані вставки.', errors);

  // повтори всередині вставки — помилка пізнішого рядка
  const firstBy = new Map<string, number>();
  for (const row of rows) {
    const repeat = (k: string, column: string, message: string) => {
      const earlier = firstBy.get(k);
      if (earlier !== undefined) row.errors.push({ column, message: message.replace('%d', String(earlier)) });
      else firstBy.set(k, row.line);
    };
    if (row.recordBookNo) repeat(`r:${row.recordBookNo.toLowerCase()}`, 'recordBookNo', 'Номер залікової книжки вже є в рядку %d.');
    if (row.email) repeat(`e:${row.email.toLowerCase()}`, 'email', 'Цей e-mail уже є в рядку %d.');
    if (!row.recordBookNo && !row.email && row.lastName) {
      repeat(`n:${normalized(row)}`, 'name', 'Цей студент уже є в рядку %d. Якщо це тезки, додайте номери залікових книжок.');
    }
  }

  const all = [...state().students.values()];
  const roster = groupMembers(group.id, body.enrolledOn, body.enrolledOn).map((m) => m.student);
  const subgroupFrom = semester && compareIsoDates(body.enrolledOn, semester.startsOn) < 0 ? semester.startsOn : body.enrolledOn;
  const numbers = new Set((group.subgroups ?? []).map((s) => s.number));
  const matchedBy = new Map<Uuid, number>();
  const planned: Planned[] = rows.map((row) => {
    const plan: Planned = { row, student: null, changes: [], enroll: null };
    if (row.errors.length > 0) return plan;
    const byRecord = row.recordBookNo ? all.find((s) => s.recordBookNo?.toLowerCase() === row.recordBookNo?.toLowerCase()) : undefined;
    const byEmail = row.email ? all.find((s) => s.email?.toLowerCase() === row.email?.toLowerCase()) : undefined;
    if (byRecord && byEmail && byRecord !== byEmail) {
      row.errors.push({ column: 'email', message: `Цей e-mail уже має інший студент: ${studentShortName(byEmail)}.` });
      return plan;
    }
    let match = byRecord ?? byEmail;
    if (!match) {
      const namesakes = roster.filter((s) => normalized(s) === normalized(row));
      // тезка з іншим номером чи e-mail — інша людина
      const same = namesakes.filter((s) => (!row.recordBookNo || !s.recordBookNo) && (!row.email || !s.email));
      if (same.length > 1) {
        row.errors.push({ column: 'name', message: 'У групі кілька студентів з таким ПІБ: додайте номер залікової книжки.' });
        return plan;
      }
      match = same[0];
    }
    if (match) {
      const first = matchedBy.get(match.id);
      if (first !== undefined) {
        row.errors.push({ column: 'name', message: `Цього студента вже знайдено в рядку ${first}.` });
        return plan;
      }
      matchedBy.set(match.id, row.line);
      if (byRecord && match.email && row.email && match.email.toLowerCase() !== row.email.toLowerCase()) {
        const owner = all.find((s) => s.id !== match?.id && s.email?.toLowerCase() === row.email?.toLowerCase());
        if (owner) row.errors.push({ column: 'email', message: `Цей e-mail уже має інший студент: ${studentShortName(owner)}.` });
      }
    }
    if (row.subgroup !== null && !numbers.has(row.subgroup)) {
      row.errors.push({ column: 'subgroup', message: `У групі ${group.code} немає підгрупи ${row.subgroup}.` });
    }
    plan.student = match ?? null;
    if (match) {
      const elsewhere = membershipsOf(match.id).find((m) => m.group.id !== group.id && covers(m.validFrom, m.validTo, body.enrolledOn));
      if (elsewhere) row.errors.push({ column: 'name', message: `Студент навчається в групі ${elsewhere.group.code}: переведіть його в картці студента.` });
    }
    if (row.errors.length > 0) return plan;
    if (!match || !isMemberOn(match.id, group.id, body.enrolledOn)) {
      const last = match ? membershipsOf(match.id).at(-1) : undefined;
      plan.enroll = last?.endReason === 'LEAVE' || last?.endReason === 'EXPEL' ? 'RETURN' : 'ENROLL';
      if (match) plan.changes.push(plan.enroll === 'RETURN' ? 'поновлено в групі' : 'зараховано в групу');
    }
    if (match) {
      if (fullNameOf(match) !== fullNameOf({ lastName: row.lastName ?? '', firstName: row.firstName ?? '', middleName: row.middleName })) {
        plan.changes.push(`ПІБ: ${fullNameOf(match)} → ${[row.lastName, row.firstName, row.middleName].filter(Boolean).join(' ')}`);
      }
      if (row.recordBookNo && !match.recordBookNo) plan.changes.push('номер залікової книжки');
      if (row.email && row.email.toLowerCase() !== match.email?.toLowerCase()) plan.changes.push('e-mail');
      if (row.funding && row.funding !== fundingOn(match.id, body.enrolledOn)) plan.changes.push(`фінансування: ${FUNDING_LABELS[row.funding]}`);
      if (row.subgroup !== null && semester) {
        const current = subgroupOn(effectiveSubgroups(semester.id, group.id, null).get(match.id), subgroupFrom);
        if (current !== row.subgroup) plan.changes.push(`підгрупа ${row.subgroup}`);
      }
    }
    return plan;
  });

  const action = (p: Planned): BulkRowDto['action'] =>
    p.row.errors.length > 0 ? 'ERROR' : !p.student ? 'CREATE' : p.changes.length > 0 ? 'UPDATE' : 'UNCHANGED';
  const toRow = (p: Planned): BulkRowDto => ({
    line: p.row.line,
    action: action(p),
    studentId: p.row.errors.length > 0 ? null : (p.student?.id ?? null),
    lastName: p.row.lastName,
    firstName: p.row.firstName,
    middleName: p.row.middleName,
    recordBookNo: p.row.recordBookNo,
    email: p.row.email,
    funding: p.row.funding,
    subgroup: p.row.subgroup,
    changes: p.changes,
    errors: p.row.errors,
  });
  const invalid = planned.filter((p) => p.row.errors.length > 0).length;
  if (!dryRun && invalid > 0) {
    throw problem({
      status: 422,
      slug: 'business-rule',
      code: 'STUDENT_PASTE_INVALID',
      detail: `У вставці є помилки (рядків: ${invalid}). Нічого не збережено.`,
      extensions: { rows: planned.map(toRow) },
    });
  }
  // дії рахуються до запису: після нього новий студент уже «знайдений»
  const result = planned.map(toRow);
  if (!dryRun) {
    const orderRef = blankToNull(body.orderRef);
    planned.forEach((p, index) => {
      if (action(p) === 'UNCHANGED') return;
      const { row } = p;
      let student = p.student;
      if (!student) {
        student = createStudent({ lastName: row.lastName as string, firstName: row.firstName as string, middleName: row.middleName, recordBookNo: row.recordBookNo, email: row.email });
        (result[index] as BulkRowDto).studentId = student.id;
      } else {
        // порожні клітинки збережених значень не стирають
        student = {
          ...student,
          lastName: row.lastName as string,
          firstName: row.firstName as string,
          middleName: row.middleName ?? student.middleName,
          recordBookNo: student.recordBookNo ?? row.recordBookNo,
          email: row.email ?? student.email,
          version: student.version + 1,
        };
        state().students.set(student.id, student);
      }
      if (p.enroll) changeMembership(student, p.enroll, group, body.enrolledOn, orderRef);
      if (row.funding && row.funding !== fundingOn(student.id, body.enrolledOn)) setFunding(student.id, row.funding, body.enrolledOn);
      if (row.subgroup !== null && semester) {
        assignSubgroups(group, semester.id, { from: subgroupFrom, items: [{ studentId: student.id, subgroupNumber: row.subgroup }] });
      }
    });
    touch();
  }
  const count = (a: BulkRowDto['action']) => result.filter((r) => r.action === a).length;
  return {
    dryRun,
    canApply: invalid === 0,
    group: groupRef(group),
    enrolledOn: body.enrolledOn,
    created: count('CREATE'),
    updated: count('UPDATE'),
    unchanged: count('UNCHANGED'),
    errors: count('ERROR'),
    rows: result,
  };
}

// ───────────────────────── Доступ до кабінету ─────────────────────────

const ACCOUNT_ACTIONS: readonly StudentAccountAction[] = [
  'CREATE',
  'LINK',
  'ENABLE',
  'KEEP',
  'KEEP_DISABLED',
  'DISABLE',
  'NO_EMAIL',
  'STAFF_EMAIL',
  'EMAIL_IN_USE',
  'FAILED',
];

const isStaffEmail = (email: string) => email.toLowerCase().endsWith(STAFF_EMAIL_DOMAIN);
const accountStateOf = (studentId: Uuid): StudentAccountState => state().accounts.get(studentId)?.state ?? 'NONE';

/** Що групове надання зробить зі студентом (як `StudentAccountService.plan`). */
function planAccount(student: StudentRecord): StudentAccountAction {
  const account = state().accounts.get(student.id);
  if (account?.state === 'DISABLED') return account.disabledBy === 'ADMIN' ? 'KEEP_DISABLED' : 'ENABLE';
  if (account) return 'KEEP';
  if (!student.email) return 'NO_EMAIL';
  if (isStaffEmail(student.email)) return 'STAFF_EMAIL';
  return 'CREATE';
}

function applyAccount(student: StudentRecord, action: StudentAccountAction): void {
  if (action === 'CREATE') state().accounts.set(student.id, { accountId: studentAccountId(student.id), state: 'GRANTED', disabledBy: null });
  if (action === 'ENABLE') {
    const account = state().accounts.get(student.id) as AccountRecord;
    state().accounts.set(student.id, { ...account, state: 'GRANTED', disabledBy: null });
  }
}

function groupRoster(groupId: Uuid): StudentRecord[] {
  return groupMembers(groupId, today(), today()).map(({ student }) => student);
}

function grantGroup(group: GroupDto, dryRun: boolean): GroupAccountsDto {
  const counts = Object.fromEntries(ACCOUNT_ACTIONS.map((a) => [a, 0])) as Record<StudentAccountAction, number>;
  const students = groupRoster(group.id).map((student): StudentAccountRowDto => {
    const action = planAccount(student);
    if (!dryRun) applyAccount(student, action);
    counts[action] += 1;
    return {
      studentId: student.id,
      lastName: student.lastName,
      firstName: student.firstName,
      middleName: student.middleName,
      email: student.email,
      accountId: state().accounts.get(student.id)?.accountId ?? null,
      accountState: accountStateOf(student.id),
      action,
    };
  });
  return { groupId: group.id, groupCode: group.code, dryRun, counts, students };
}

function accountDto(student: StudentRecord, action: StudentAccountAction): StudentAccountDto {
  return {
    studentId: student.id,
    accountId: state().accounts.get(student.id)?.accountId ?? null,
    accountState: accountStateOf(student.id),
    action,
    version: student.version,
  };
}

/** `POST /admin/students/{id}/account`: створити, увімкнути (і вимкнений адміністратором) або лишити. */
function grantStudent(student: StudentRecord): StudentAccountDto {
  if (studentStatus(student.id) !== 'STUDYING') {
    throw rule('STUDENT_NOT_STUDYING', `${studentShortName(student)} зараз не навчається: доступ дають лише тим, хто в групі.`);
  }
  const account = state().accounts.get(student.id);
  if (account && account.state !== 'DISABLED') return accountDto(student, 'KEEP');
  if (account) {
    state().accounts.set(student.id, { ...account, state: 'GRANTED', disabledBy: null });
    return accountDto(student, 'ENABLE');
  }
  if (!student.email) throw rule('STUDENT_EMAIL_REQUIRED', `У картці ${studentShortName(student)} немає e-mail: студент входить через Google з цією поштою.`);
  if (isStaffEmail(student.email)) {
    throw problem({ status: 409, slug: 'conflict', code: 'ACCOUNT_IS_STAFF', detail: `${student.email} — пошта працівника коледжу. Вкажіть пошту студента.` });
  }
  applyAccount(student, 'CREATE');
  state().students.set(student.id, { ...student, version: student.version + 1 });
  return accountDto(getStudent(student.id), 'CREATE');
}

/** `DELETE /admin/students/{id}/account`: вимкнути, привʼязку лишити; без запису — `NONE`. */
function disableStudent(student: StudentRecord): StudentAccountDto {
  const account = state().accounts.get(student.id);
  if (account) state().accounts.set(student.id, { ...account, state: 'DISABLED', disabledBy: 'ADMIN' });
  return accountDto(student, 'DISABLE');
}

// ───────────────────────── Обробники ─────────────────────────

const SORTS: Readonly<Record<string, (a: StudentRecord, b: StudentRecord) => number>> = {
  lastName: compareStudents,
  firstName: (a, b) => UK.compare(a.firstName, b.firstName) || compareStudents(a, b),
  recordBookNo: (a, b) => UK.compare(a.recordBookNo ?? '', b.recordBookNo ?? '') || compareStudents(a, b),
  createdAt: (a, b) => a.createdAt.localeCompare(b.createdAt) || compareStudents(a, b),
};

export const handlers = [
  http.get(apiPath('/admin/students'), ({ request }) => {
    const url = new URL(request.url);
    const on = onParam(url);
    const q = url.searchParams.get('q')?.trim().toLocaleLowerCase('uk') ?? '';
    const [sortField = 'lastName', direction] = (url.searchParams.get('sort') ?? 'lastName').split(',');
    const compare = SORTS[sortField];
    if (!compare) throw badRequest('Некоректне сортування.', [{ field: 'sort', message: 'Сортування: lastName, firstName, recordBookNo, createdAt' }]);
    const list = [...state().students.values()]
      .filter((s) => !q || [fullNameOf(s), s.recordBookNo ?? '', s.email ?? ''].some((v) => v.toLocaleLowerCase('uk').includes(q)))
      .sort((a, b) => (direction === 'desc' ? -compare(a, b) : compare(a, b)))
      .map((s) => toStudentDto(s, on));
    return HttpResponse.json(paginate(list, url, 20, 200));
  }),

  http.post(apiPath('/admin/students/bulk'), async ({ request }) => {
    const dryRun = new URL(request.url).searchParams.get('dryRun') === 'true';
    const body = await readJson<BulkStudentsRequest>(request);
    return HttpResponse.json(bulkImport(body, dryRun));
  }),

  http.get(apiPath('/admin/students/:id'), ({ params, request }) =>
    HttpResponse.json(toDetail(getStudent(String(params.id)), onParam(new URL(request.url)))),
  ),

  http.post(apiPath('/admin/students'), async ({ request }) => {
    const body = await readJson<StudentRequest>(request);
    const errors = validateStudent(body, null);
    if (errors.length > 0) throw badRequest('Перевірте дані студента.', errors);
    const student = createStudent(body);
    return HttpResponse.json(toDetail(student), { status: 201, headers: { Location: `/api/admin/students/${student.id}` } });
  }),

  http.put(apiPath('/admin/students/:id'), async ({ params, request }) => {
    const current = getStudent(String(params.id));
    const body = await readJson<StudentRequest>(request);
    if (body.version != null && body.version !== current.version) throw staleData();
    const errors = validateStudent(body, current.id);
    if (errors.length > 0) throw badRequest('Перевірте дані студента.', errors);
    const next: StudentRecord = {
      ...current,
      lastName: body.lastName.trim(),
      firstName: body.firstName.trim(),
      middleName: blankToNull(body.middleName),
      recordBookNo: blankToNull(body.recordBookNo),
      email: blankToNull(body.email),
      needsReview: body.needsReview ?? current.needsReview,
      note: blankToNull(body.note),
      version: current.version + 1,
    };
    state().students.set(next.id, next);
    touch();
    return HttpResponse.json(toDetail(next));
  }),

  http.delete(apiPath('/admin/students/:id'), ({ params }) => {
    const student = getStudent(String(params.id));
    if ([...referenceChecks].some((check) => check(student.id))) {
      return problem({ status: 409, detail: `Студента ${studentShortName(student)} не можна видалити: на нього посилаються інші дані.` });
    }
    // історія, фінансування й підгрупи йдуть разом зі студентом
    const s = state();
    s.students.delete(student.id);
    for (const [id, m] of s.memberships) if (m.studentId === student.id) s.memberships.delete(id);
    s.funding = s.funding.filter((f) => f.studentId !== student.id);
    s.subgroups = s.subgroups.filter((r) => r.studentId !== student.id);
    s.accounts.delete(student.id);
    touch();
    return new HttpResponse(null, { status: 204 });
  }),

  http.post(apiPath('/admin/students/:id/memberships'), async ({ params, request }) => {
    const student = getStudent(String(params.id));
    const body = await readJson<MembershipChangeRequest>(request);
    const errors: FieldErrorDto[] = [];
    if (!ACTIONS.includes(body.action)) errors.push({ field: 'action', message: 'Оберіть дію' });
    if (!isIsoDate(body.date)) errors.push({ field: 'date', message: 'Дата у форматі РРРР-ММ-ДД' });
    if ((body.orderRef?.length ?? 0) > ORDER_REF_MAX) errors.push({ field: 'orderRef', message: `Не більше ${ORDER_REF_MAX} символів` });
    const needsGroup = body.action === 'ENROLL' || body.action === 'TRANSFER' || body.action === 'RETURN';
    const group = body.groupId ? findGroup(body.groupId) : undefined;
    if (needsGroup && !body.groupId) errors.push({ field: 'groupId', message: 'Оберіть групу.' });
    else if (needsGroup && !group) errors.push({ field: 'groupId', message: 'Групу не знайдено.' });
    if (errors.length > 0) throw badRequest('Перевірте зміну.', errors);
    changeMembership(student, body.action, group ?? null, body.date, blankToNull(body.orderRef));
    return HttpResponse.json(toDetail(student));
  }),

  http.post(apiPath('/admin/students/:id/funding'), async ({ params, request }) => {
    const student = getStudent(String(params.id));
    const body = await readJson<FundingRequest>(request);
    const errors: FieldErrorDto[] = [];
    if (!FUNDINGS.includes(body.funding)) errors.push({ field: 'funding', message: 'Оберіть фінансування' });
    if (!isIsoDate(body.validFrom)) errors.push({ field: 'validFrom', message: 'Дата у форматі РРРР-ММ-ДД' });
    if (errors.length > 0) throw badRequest('Перевірте фінансування.', errors);
    setFunding(student.id, body.funding, body.validFrom);
    return HttpResponse.json(toDetail(student));
  }),

  http.delete(apiPath('/admin/students/:id/funding/:fundingId'), ({ params }) => {
    const student = getStudent(String(params.id));
    const fundingId = String(params.fundingId);
    if (!state().funding.some((f) => f.id === fundingId && f.studentId === student.id)) {
      throw notFound(`Запис про фінансування з id ${fundingId} не знайдено.`);
    }
    state().funding = state().funding.filter((f) => f.id !== fundingId);
    touch();
    return HttpResponse.json(toDetail(student));
  }),

  http.get(apiPath('/admin/groups/:id/students'), ({ params, request }) => {
    const group = requireGroup(String(params.id));
    const on = onParam(new URL(request.url));
    const roster: GroupStudentDto[] = groupMembers(group.id, on, on).map(({ student }) => ({
      student: toStudentDto(student, on),
      membership: toMembershipDto(membershipsOf(student.id).find((m) => m.group.id === group.id && covers(m.validFrom, m.validTo, on)) as MembershipDto & { studentId: Uuid }),
    }));
    return HttpResponse.json(roster);
  }),

  http.post(apiPath('/admin/groups/:id/students'), async ({ params, request }) => {
    const group = requireGroup(String(params.id));
    const body = await readJson<GroupStudentRequest>(request);
    const errors = validateStudent(body, null);
    if (!isIsoDate(body.enrolledOn)) errors.push({ field: 'enrolledOn', message: 'Обовʼязкове поле' });
    if (body.funding != null && !FUNDINGS.includes(body.funding)) errors.push({ field: 'funding', message: 'Оберіть фінансування' });
    if (errors.length > 0) throw badRequest('Перевірте дані студента.', errors);
    const student = createStudent(body);
    changeMembership(student, 'ENROLL', group, body.enrolledOn, blankToNull(body.orderRef));
    if (body.funding) setFunding(student.id, body.funding, body.enrolledOn);
    return HttpResponse.json(toDetail(student), { status: 201, headers: { Location: `/api/admin/students/${student.id}` } });
  }),

  http.get(apiPath('/admin/groups/:id/student-accounts'), ({ params }) => {
    const group = requireGroup(String(params.id));
    const body: GroupAccountStatesDto = {
      groupId: group.id,
      groupCode: group.code,
      students: groupRoster(group.id).map((student) => ({
        studentId: student.id,
        accountId: state().accounts.get(student.id)?.accountId ?? null,
        accountState: accountStateOf(student.id),
      })),
    };
    return HttpResponse.json(body);
  }),

  http.post(apiPath('/admin/groups/:id/student-accounts'), ({ params, request }) => {
    const group = requireGroup(String(params.id));
    // як у core: без параметра — лише план
    const dryRun = new URL(request.url).searchParams.get('dryRun') !== 'false';
    return HttpResponse.json(grantGroup(group, dryRun));
  }),

  http.post(apiPath('/admin/students/:id/account'), ({ params }) => HttpResponse.json(grantStudent(getStudent(String(params.id))))),

  http.delete(apiPath('/admin/students/:id/account'), ({ params }) => HttpResponse.json(disableStudent(getStudent(String(params.id))))),

  http.get(apiPath('/admin/groups/:id/student-subgroups'), ({ params, request }) => {
    const group = requireGroup(String(params.id));
    const semester = semesterOf(requiredParam(new URL(request.url), 'semesterId'));
    return HttpResponse.json(assignmentsOf(group.id, semester.id));
  }),

  http.put(apiPath('/admin/groups/:id/student-subgroups'), async ({ params, request }) => {
    const group = requireGroup(String(params.id));
    const semesterId = requiredParam(new URL(request.url), 'semesterId');
    const body = await readJson<SubgroupAssignmentRequest>(request);
    return HttpResponse.json(assignSubgroups(group, semesterId, body));
  }),
];
