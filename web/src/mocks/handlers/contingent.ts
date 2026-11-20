/**
 * Мок-API контингенту (диплом, PHASE-1-JOURNAL §3, §5, §11.1, §11.10): студенти, членство в групах з датами,
 * вставка списку з таблиці (TSV) з dryRun, поділ на підгрупи з історією.
 *
 * ДЕМО-дані: 25 ЗГЕНЕРОВАНИХ студентів 4КІ1 (fixtures/students.ts). Один переведений з іншої групи з 05.10.2026,
 * одна в академвідпустці з 02.11.2026, поділ на підгрупи — за абеткою навпіл, один студент перейшов з 2-ї
 * підгрупи в 1-шу з 12.10.2026. Стан студента виводиться з членства (§11.10), окремого поля немає.
 */
import { http, HttpResponse } from 'msw';
import type {
  BulkStudentRowDto,
  BulkStudentsRequest,
  BulkStudentsResultDto,
  FieldErrorDto,
  GroupDto,
  GroupSubgroupsDto,
  IsoDate,
  MembershipDto,
  MembershipEndReason,
  MembershipReason,
  MembershipRequest,
  MembershipUpdateRequest,
  StudentDto,
  StudentFunding,
  StudentRef,
  StudentRequest,
  StudentStatus,
  SubgroupAssignmentDto,
  SubgroupsUpdateRequest,
  Uuid,
} from '@/api/types';
import { addDays, compareIsoDates, isIsoDate, todayInKyiv } from '@/lib/date';
import { ACTIVE_SEMESTER, findGroup, generatedStudents, groupNamed, groupRef, SEMESTERS } from '../fixtures';
import { mockId } from '../ids';
import { apiPath, badRequest, notFound, paginate, problem, readJson, requiredParam } from '../kit';
import { createMockStore } from '../store';
import { mockNow } from './meta';

// ───────────────────────── Стан ─────────────────────────

interface FundingRecord {
  funding: StudentFunding;
  validFrom: IsoDate;
}

interface StudentRecord {
  id: Uuid;
  lastName: string;
  firstName: string;
  middleName: string | null;
  recordBookNo: string | null;
  email: string | null;
  enrolledOn: IsoDate | null;
  needsReview: boolean;
  note: string | null;
  fundings: FundingRecord[];
  version: number;
}

interface SubgroupRecord extends SubgroupAssignmentDto {
  id: Uuid;
  semesterId: Uuid;
  groupId: Uuid;
}

interface ContingentState {
  students: Map<Uuid, StudentRecord>;
  memberships: Map<Uuid, MembershipDto>;
  subgroups: SubgroupRecord[];
  /** Версія поділу за ключем `semesterId|groupId|disciplineId`. */
  subgroupVersions: Map<string, number>;
  /** Росте з кожною зміною контингенту: частина ETag журналу (§11.4). */
  stamp: number;
}

export const DEMO_GROUP_CODE = '4КІ1';
const SEMESTER_START = ACTIVE_SEMESTER.startsOn;
/** Переведений студент: у групі з цієї дати (клітинки раніше — «не в групі»). */
export const DEMO_TRANSFER_FROM = '2026-10-05';
/** Академвідпустка: членство закрито напередодні. */
export const DEMO_LEAVE_FROM = '2026-11-02';
/** Перехід студента з 2-ї підгрупи в 1-шу. */
export const DEMO_SUBGROUP_MOVE_FROM = '2026-10-12';

const UK = new Intl.Collator('uk');
const NAME_MAX = 100;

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
    shortName: studentShortName(student),
  };
}

const compareStudents = (a: StudentRecord, b: StudentRecord) =>
  UK.compare(a.lastName, b.lastName) || UK.compare(a.firstName, b.firstName) || UK.compare(a.middleName ?? '', b.middleName ?? '');

function seed(): ContingentState {
  const group = groupNamed(DEMO_GROUP_CODE);
  const students = new Map<Uuid, StudentRecord>();
  const memberships = new Map<Uuid, MembershipDto>();
  const people = generatedStudents(25).map((person, index): StudentRecord => ({
    id: mockId('student', `${DEMO_GROUP_CODE}-${index}`),
    lastName: person.lastName,
    firstName: person.firstName,
    middleName: person.middleName,
    // ДЕМО: формат номера заліковки вигаданий
    recordBookNo: `КІ-23-${String(index + 1).padStart(3, '0')}`,
    email: null,
    enrolledOn: index === 24 ? '2024-09-01' : '2023-09-01',
    needsReview: false,
    note: null,
    fundings: [{ funding: person.funding, validFrom: index === 24 ? '2024-09-01' : '2023-09-01' }],
    version: 0,
  }));
  const sorted = [...people].sort(compareStudents);
  const transferred = people[24] as StudentRecord;
  const onLeave = sorted[7] as StudentRecord;
  for (const student of people) {
    students.set(student.id, student);
    const isTransfer = student === transferred;
    const isLeave = student === onLeave;
    const id = mockId('membership', `${student.id}-${DEMO_GROUP_CODE}`);
    memberships.set(id, {
      id,
      studentId: student.id,
      group: groupRef(group),
      validFrom: isTransfer ? DEMO_TRANSFER_FROM : SEMESTER_START,
      validTo: isLeave ? addDays(DEMO_LEAVE_FROM, -1) : null,
      reason: isTransfer ? 'TRANSFER' : 'PROMOTION',
      endReason: isLeave ? 'LEAVE' : null,
      // ДЕМО: номери наказів вигадані
      orderRef: isTransfer ? '№ 214-к від 02.10.2026' : '№ 101-к від 28.08.2026',
      version: 0,
    });
  }
  // типовий поділ: перша половина списку — 1 підгрупа, друга — 2; переведений — у 2-й
  const subgroups: SubgroupRecord[] = [];
  const half = Math.ceil(sorted.length / 2);
  sorted.forEach((student, index) => {
    const base = { semesterId: ACTIVE_SEMESTER.id, groupId: group.id, studentId: student.id, disciplineId: null };
    const from = student === transferred ? DEMO_TRANSFER_FROM : SEMESTER_START;
    if (index === half) {
      // перейшов з 2-ї підгрупи в 1-шу посеред семестру: історія лишається
      subgroups.push({ ...base, id: mockId('subgroup', `${student.id}-a`), subgroupNumber: 2, validFrom: from, validTo: addDays(DEMO_SUBGROUP_MOVE_FROM, -1) });
      subgroups.push({ ...base, id: mockId('subgroup', `${student.id}-b`), subgroupNumber: 1, validFrom: DEMO_SUBGROUP_MOVE_FROM, validTo: null });
    } else {
      subgroups.push({ ...base, id: mockId('subgroup', student.id), subgroupNumber: index < half ? 1 : 2, validFrom: from, validTo: null });
    }
  });
  return { students, memberships, subgroups, subgroupVersions: new Map(), stamp: 0 };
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

// ───────────────────────── Запити для журналу ─────────────────────────

const overlaps = (from: IsoDate, to: IsoDate | null, rangeFrom: IsoDate, rangeTo: IsoDate | null) =>
  (rangeTo === null || compareIsoDates(from, rangeTo) <= 0) && (to === null || compareIsoDates(to, rangeFrom) >= 0);

const covers = (from: IsoDate, to: IsoDate | null, date: IsoDate) =>
  compareIsoDates(from, date) <= 0 && (to === null || compareIsoDates(date, to) <= 0);

export function findStudent(id: Uuid): StudentRecord | undefined {
  return state().students.get(id);
}

function membershipsOf(studentId: Uuid): MembershipDto[] {
  return [...state().memberships.values()]
    .filter((m) => m.studentId === studentId)
    .sort((a, b) => compareIsoDates(a.validFrom, b.validFrom));
}

export function studentStatus(studentId: Uuid, date: IsoDate = today()): StudentStatus {
  const list = membershipsOf(studentId);
  if (list.some((m) => covers(m.validFrom, m.validTo, date))) return 'STUDYING';
  const ended = list.filter((m) => m.validTo !== null && compareIsoDates(m.validTo, date) < 0).at(-1);
  const byReason: Partial<Record<MembershipEndReason, StudentStatus>> = { LEAVE: 'ACADEMIC_LEAVE', EXPEL: 'EXPELLED', GRADUATE: 'GRADUATED' };
  return (ended?.endReason && byReason[ended.endReason]) || 'NOT_ENROLLED';
}

export interface GroupMember {
  student: StudentRecord;
  memberFrom: IsoDate;
  memberTo: IsoDate | null;
}

/** Студенти, які були в групі хоч день у межах [from, to], за абеткою; межі — перше й останнє членство. */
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

/** Чи був студент у групі в цей день (з урахуванням усіх його членств). */
export function isMemberOn(studentId: Uuid, groupId: Uuid, date: IsoDate): boolean {
  return membershipsOf(studentId).some((m) => m.group.id === groupId && covers(m.validFrom, m.validTo, date));
}

/**
 * Поділ, що діє для дисципліни: власні рядки дисципліни, а для студента без них — типовий поділ групи.
 * Повертає записи за студентом.
 */
export function effectiveSubgroups(semesterId: Uuid, groupId: Uuid, disciplineId: Uuid | null): Map<Uuid, SubgroupAssignmentDto[]> {
  const rows = state().subgroups.filter((r) => r.semesterId === semesterId && r.groupId === groupId);
  const specific = disciplineId ? rows.filter((r) => r.disciplineId === disciplineId) : [];
  const withSpecific = new Set(specific.map((r) => r.studentId));
  const chosen = [...specific, ...rows.filter((r) => r.disciplineId === null && !withSpecific.has(r.studentId))];
  const result = new Map<Uuid, SubgroupAssignmentDto[]>();
  for (const row of chosen.sort((a, b) => compareIsoDates(a.validFrom, b.validFrom))) {
    const { studentId, disciplineId: d, subgroupNumber, validFrom, validTo } = row;
    result.set(studentId, [...(result.get(studentId) ?? []), { studentId, disciplineId: d, subgroupNumber, validFrom, validTo }]);
  }
  return result;
}

/** Номер підгрупи студента в день (0 — не поділено чи немає запису). */
export function subgroupOn(spans: readonly SubgroupAssignmentDto[] | undefined, date: IsoDate): number {
  return spans?.find((s) => covers(s.validFrom, s.validTo, date))?.subgroupNumber ?? 0;
}

const versionKey = (semesterId: Uuid, groupId: Uuid, disciplineId: Uuid | null) => `${semesterId}|${groupId}|${disciplineId ?? ''}`;

export function subgroupsDto(group: GroupDto, semesterId: Uuid, disciplineId: Uuid | null): GroupSubgroupsDto {
  const effective = effectiveSubgroups(semesterId, group.id, disciplineId);
  const hasSpecific = disciplineId !== null && [...effective.values()].some((rows) => rows.some((r) => r.disciplineId === disciplineId));
  const effectiveDiscipline = hasSpecific ? disciplineId : null;
  return {
    semesterId,
    group: groupRef(group),
    disciplineId: effectiveDiscipline,
    subgroups: (group.subgroups ?? []).map((s) => s.number).sort((a, b) => a - b),
    assignments: [...effective.values()].flat(),
    version: state().subgroupVersions.get(versionKey(semesterId, group.id, disciplineId)) ?? 0,
  };
}

function staleData(): Response {
  return problem({
    status: 409,
    slug: 'stale-data',
    title: 'Дані змінилися',
    detail: 'Цей запис уже змінив хтось інший. Оновіть сторінку й внесіть зміни ще раз.',
  });
}

/**
 * Новий поділ з `effectiveFrom` (спільний для адмінки й власника журналу): попередній запис студента
 * закривається днем раніше, пізніші — замінюються. Кидає 400 / 409 як сервер.
 */
export function updateSubgroups(group: GroupDto, semesterId: Uuid, disciplineId: Uuid | null, body: SubgroupsUpdateRequest): GroupSubgroupsDto {
  const semester = SEMESTERS.find((s) => s.id === semesterId);
  if (!semester) throw badRequest('Невідомий семестр.', [{ field: 'semesterId', message: 'Оберіть семестр' }]);
  const key = versionKey(semesterId, group.id, disciplineId);
  const version = state().subgroupVersions.get(key) ?? 0;
  if (body.version !== version) throw staleData();
  const errors: FieldErrorDto[] = [];
  if (!isIsoDate(body.effectiveFrom) || compareIsoDates(body.effectiveFrom, semester.startsOn) < 0 || compareIsoDates(body.effectiveFrom, semester.endsOn) > 0) {
    errors.push({ field: 'effectiveFrom', message: 'Дата в межах семестру' });
  }
  const numbers = new Set((group.subgroups ?? []).map((s) => s.number));
  if (numbers.size === 0) errors.push({ field: 'assignments', message: `Група ${group.code} не поділена на підгрупи в каталозі` });
  const seen = new Set<Uuid>();
  (body.assignments ?? []).forEach((row, index) => {
    if (!numbers.has(row.subgroupNumber)) errors.push({ field: `assignments[${index}].subgroupNumber`, message: 'Немає такої підгрупи' });
    if (seen.has(row.studentId)) errors.push({ field: `assignments[${index}].studentId`, message: 'Студент уже є в списку' });
    seen.add(row.studentId);
    if (errors.length === 0 && !isMemberOn(row.studentId, group.id, body.effectiveFrom)) {
      errors.push({ field: `assignments[${index}].studentId`, message: `Студент не в групі ${group.code} на цю дату` });
    }
  });
  if (errors.length > 0) throw badRequest('Перевірте поділ на підгрупи.', errors);

  const from = body.effectiveFrom;
  let rows = state().subgroups;
  for (const { studentId, subgroupNumber } of body.assignments) {
    const own = (r: SubgroupRecord) =>
      r.studentId === studentId && r.semesterId === semesterId && r.groupId === group.id && r.disciplineId === disciplineId;
    const current = rows.find((r) => own(r) && covers(r.validFrom, r.validTo, from));
    if (current && current.subgroupNumber === subgroupNumber && current.validTo === null) continue;
    rows = rows
      // пізніші записи замінює новий
      .filter((r) => !(own(r) && compareIsoDates(r.validFrom, from) >= 0))
      .map((r) => (own(r) && covers(r.validFrom, r.validTo, from) ? { ...r, validTo: addDays(from, -1) } : r));
    rows.push({ id: mockId('subgroup', `${studentId}-${disciplineId ?? ''}-${from}-${crypto.randomUUID()}`), semesterId, groupId: group.id, studentId, disciplineId, subgroupNumber, validFrom: from, validTo: null });
  }
  state().subgroups = rows;
  state().subgroupVersions.set(key, version + 1);
  touch();
  return subgroupsDto(group, semesterId, disciplineId);
}

// ───────────────────────── DTO і перевірки ─────────────────────────

function currentFunding(student: StudentRecord): StudentFunding | null {
  const date = today();
  const active = student.fundings.filter((f) => compareIsoDates(f.validFrom, date) <= 0).at(-1) ?? student.fundings[0];
  return active?.funding ?? null;
}

function toStudentDto(student: StudentRecord): StudentDto {
  const date = today();
  const open = membershipsOf(student.id).find((m) => covers(m.validFrom, m.validTo, date));
  return {
    ...toStudentRef(student),
    recordBookNo: student.recordBookNo,
    email: student.email,
    funding: currentFunding(student),
    group: open?.group ?? null,
    status: studentStatus(student.id, date),
    enrolledOn: student.enrolledOn,
    needsReview: student.needsReview,
    note: student.note,
    version: student.version,
  };
}

const FUNDINGS: readonly StudentFunding[] = ['REGIONAL_ORDER', 'CONTRACT', 'OTHER'];
const REASONS: readonly MembershipReason[] = ['ENROLL', 'TRANSFER', 'PROMOTION', 'RETURN'];
const END_REASONS: readonly MembershipEndReason[] = ['TRANSFER', 'PROMOTION', 'LEAVE', 'EXPEL', 'GRADUATE'];
const NAME_RE = /^[\p{L}][\p{L}ʼ'’-]*$/u;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const blankToNull = (value: string | null | undefined): string | null => {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
};

function nameError(value: string | null, required: boolean): string | null {
  if (value === null) return required ? 'Обовʼязкове поле' : null;
  if (value.length > NAME_MAX) return `Не більше ${NAME_MAX} символів`;
  return NAME_RE.test(value) ? null : 'Лише літери, апостроф і дефіс';
}

function validateStudent(body: StudentRequest, selfId: Uuid | null): FieldErrorDto[] {
  const errors: FieldErrorDto[] = [];
  const add = (field: string, message: string | null) => {
    if (message) errors.push({ field, message });
  };
  add('lastName', nameError(blankToNull(body.lastName), true));
  add('firstName', nameError(blankToNull(body.firstName), true));
  add('middleName', nameError(blankToNull(body.middleName), false));
  const record = blankToNull(body.recordBookNo);
  if (record && [...state().students.values()].some((s) => s.id !== selfId && s.recordBookNo?.toLowerCase() === record.toLowerCase())) {
    add('recordBookNo', 'Цей номер заліковки вже має інший студент');
  }
  const email = blankToNull(body.email);
  if (email && !EMAIL_RE.test(email)) add('email', 'Некоректний e-mail');
  else if (email && [...state().students.values()].some((s) => s.id !== selfId && s.email?.toLowerCase() === email.toLowerCase())) {
    add('email', 'Цей e-mail уже має інший студент');
  }
  if (body.funding != null && !FUNDINGS.includes(body.funding)) add('funding', 'Невідомий вид фінансування');
  if (body.fundingFrom != null && !isIsoDate(body.fundingFrom)) add('fundingFrom', 'Дата у форматі РРРР-ММ-ДД');
  if (body.enrolledOn != null && !isIsoDate(body.enrolledOn)) add('enrolledOn', 'Дата у форматі РРРР-ММ-ДД');
  return errors;
}

function getStudent(id: Uuid): StudentRecord {
  const student = state().students.get(id);
  if (!student) throw notFound(`Студента з id ${id} не знайдено.`);
  return student;
}

function requireGroup(id: string): GroupDto {
  const group = findGroup(id);
  if (!group) throw notFound(`Групу з id ${id} не знайдено.`);
  return group;
}

/** Перетин з іншим членством студента — 422, як `MembershipService` під блокуванням студента. */
function assertNoOverlap(studentId: Uuid, from: IsoDate, to: IsoDate | null, selfId: Uuid | null): void {
  const clash = membershipsOf(studentId).find((m) => m.id !== selfId && overlaps(m.validFrom, m.validTo, from, to));
  if (clash) {
    throw problem({
      status: 422,
      slug: 'business-rule',
      code: 'MEMBERSHIP_OVERLAP',
      detail: `Студент уже в групі ${clash.group.code} з ${clash.validFrom}${clash.validTo ? ` до ${clash.validTo}` : ''}.`,
    });
  }
}

function addMembership(studentId: Uuid, group: GroupDto, from: IsoDate, to: IsoDate | null, reason: MembershipReason, orderRef: string | null): MembershipDto {
  assertNoOverlap(studentId, from, to, null);
  const membership: MembershipDto = {
    id: mockId('membership', crypto.randomUUID()),
    studentId,
    group: groupRef(group),
    validFrom: from,
    validTo: to,
    reason,
    endReason: null,
    orderRef,
    version: 0,
  };
  state().memberships.set(membership.id, membership);
  touch();
  return membership;
}

// ───────────────────────── Вставка з таблиці ─────────────────────────

interface ParsedRow {
  line: number;
  lastName: string | null;
  firstName: string | null;
  middleName: string | null;
  recordBookNo: string | null;
  email: string | null;
  errors: string[];
}

const HEADER_RE = /прізвище|піб|п\.і\.б/i;

function parseTsv(tsv: string): ParsedRow[] {
  const rows: ParsedRow[] = [];
  tsv.split(/\r?\n/).forEach((raw, index) => {
    const cells = raw.split('\t').map((cell) => cell.trim());
    if (cells.every((cell) => cell === '')) return;
    if (rows.length === 0 && HEADER_RE.test(cells[0] ?? '')) return;
    const errors: string[] = [];
    let names: Array<string | null>;
    let rest: string[];
    const first = cells[0] ?? '';
    if (/\s/.test(first)) {
      // «ПІБ» однією клітинкою
      const words = first.split(/\s+/);
      if (words.length < 2 || words.length > 3) errors.push('ПІБ має складатися з 2–3 слів');
      names = [words[0] ?? null, words[1] ?? null, words[2] ?? null];
      rest = cells.slice(1);
    } else {
      names = [blankToNull(cells[0]), blankToNull(cells[1]), blankToNull(cells[2])];
      rest = cells.slice(3);
    }
    const [lastName = null, firstName = null, middleName = null] = names;
    const row: ParsedRow = {
      line: index + 1,
      lastName,
      firstName,
      middleName,
      recordBookNo: blankToNull(rest[0]),
      email: blankToNull(rest[1]),
      errors,
    };
    for (const [label, value, required] of [
      ['Прізвище', lastName, true],
      ['Імʼя', firstName, true],
      ['По батькові', middleName, false],
    ] as const) {
      const message = nameError(value, required);
      if (message) errors.push(`${label}: ${message.toLowerCase()}`);
    }
    if (row.email && !EMAIL_RE.test(row.email)) errors.push('Некоректний e-mail');
    rows.push(row);
  });
  return rows;
}

const fullName = (r: { lastName: string | null; firstName: string | null; middleName: string | null }) =>
  [r.lastName, r.firstName, r.middleName].filter(Boolean).join(' ').toLocaleLowerCase('uk');

function bulkImport(body: BulkStudentsRequest, dryRun: boolean): BulkStudentsResultDto {
  const errors: FieldErrorDto[] = [];
  const group = findGroup(body.groupId ?? '');
  if (!group) errors.push({ field: 'groupId', message: 'Оберіть групу' });
  if (!isIsoDate(body.validFrom)) errors.push({ field: 'validFrom', message: 'Дата у форматі РРРР-ММ-ДД' });
  if (body.reason != null && !REASONS.includes(body.reason)) errors.push({ field: 'reason', message: 'Невідома причина' });
  if (typeof body.tsv !== 'string' || body.tsv.trim() === '') errors.push({ field: 'tsv', message: 'Вставте список студентів' });
  if (errors.length > 0 || !group) throw badRequest('Перевірте дані вставки.', errors);

  const parsed = parseTsv(body.tsv);
  if (parsed.length > 200) throw badRequest('За раз можна вставити не більше 200 рядків.', [{ field: 'tsv', message: 'Не більше 200 рядків' }]);
  const all = [...state().students.values()];
  const members = groupMembers(group.id, body.validFrom, body.validFrom);
  const seenRecords = new Map<string, number>();
  const seenNames = new Map<string, number>();
  const rows: BulkStudentRowDto[] = parsed.map((row) => {
    const out: BulkStudentRowDto = { ...row, action: 'CREATE', studentId: null, errors: [...row.errors] };
    const recordKey = row.recordBookNo?.toLowerCase();
    if (recordKey) {
      const earlier = seenRecords.get(recordKey);
      if (earlier !== undefined) out.errors.push(`Номер заліковки повторює рядок ${earlier}`);
      seenRecords.set(recordKey, row.line);
    }
    const nameKey = fullName(row);
    const earlierName = seenNames.get(nameKey);
    if (earlierName !== undefined) out.errors.push(`ПІБ повторює рядок ${earlierName}`);
    seenNames.set(nameKey, row.line);

    const byRecord = recordKey ? all.find((s) => s.recordBookNo?.toLowerCase() === recordKey) : undefined;
    const byName = members.find((m) => fullName(m.student) === nameKey)?.student;
    const existing = byRecord ?? byName;
    if (existing) {
      out.studentId = existing.id;
      const inGroup = isMemberOn(existing.id, group.id, body.validFrom);
      const elsewhere = membershipsOf(existing.id).find((m) => m.group.id !== group.id && covers(m.validFrom, m.validTo, body.validFrom));
      if (elsewhere) out.errors.push(`Студент на цю дату в групі ${elsewhere.group.code}: спершу закрийте те членство`);
      const sameNames = fullName(existing) === nameKey;
      out.action = inGroup && sameNames && (!row.email || row.email === existing.email) ? 'SKIP' : 'UPDATE';
    }
    if (out.errors.length > 0) out.action = 'ERROR';
    return out;
  });

  const errorCount = rows.filter((r) => r.action === 'ERROR').length;
  const count = (action: BulkStudentRowDto['action']) => rows.filter((r) => r.action === action).length;
  const applied = !dryRun && errorCount === 0;
  if (applied) {
    const reason = body.reason ?? 'ENROLL';
    for (const row of rows) {
      if (row.action === 'CREATE') {
        const student: StudentRecord = {
          id: mockId('student', crypto.randomUUID()),
          lastName: row.lastName as string,
          firstName: row.firstName as string,
          middleName: row.middleName,
          recordBookNo: row.recordBookNo,
          email: row.email,
          enrolledOn: reason === 'ENROLL' ? body.validFrom : null,
          needsReview: false,
          note: null,
          fundings: [],
          version: 0,
        };
        state().students.set(student.id, student);
        addMembership(student.id, group, body.validFrom, null, reason, null);
        row.studentId = student.id;
      } else if (row.action === 'UPDATE' && row.studentId) {
        const student = getStudent(row.studentId);
        state().students.set(student.id, {
          ...student,
          lastName: row.lastName as string,
          firstName: row.firstName as string,
          middleName: row.middleName,
          recordBookNo: row.recordBookNo ?? student.recordBookNo,
          email: row.email ?? student.email,
          version: student.version + 1,
        });
        if (!isMemberOn(student.id, group.id, body.validFrom)) addMembership(student.id, group, body.validFrom, null, reason, null);
      }
    }
    touch();
  }
  return { dryRun, applied, created: count('CREATE'), updated: count('UPDATE'), skipped: count('SKIP'), errorCount, rows };
}

// ───────────────────────── Обробники ─────────────────────────

const STATUSES: readonly StudentStatus[] = ['STUDYING', 'ACADEMIC_LEAVE', 'EXPELLED', 'GRADUATED', 'NOT_ENROLLED'];

function studentFromBody(body: StudentRequest, current: StudentRecord | null): StudentRecord {
  const fundings = [...(current?.fundings ?? [])];
  if (body.funding !== undefined && body.funding !== null && body.funding !== (current ? currentFunding(current) : null)) {
    const from = body.fundingFrom ?? today();
    fundings.push({ funding: body.funding, validFrom: from });
    fundings.sort((a, b) => compareIsoDates(a.validFrom, b.validFrom));
  }
  return {
    id: current?.id ?? mockId('student', crypto.randomUUID()),
    lastName: body.lastName.trim(),
    firstName: body.firstName.trim(),
    middleName: blankToNull(body.middleName),
    recordBookNo: blankToNull(body.recordBookNo),
    email: blankToNull(body.email),
    enrolledOn: body.enrolledOn ?? current?.enrolledOn ?? null,
    needsReview: body.needsReview ?? current?.needsReview ?? false,
    note: blankToNull(body.note),
    fundings,
    version: current ? current.version + 1 : 0,
  };
}

export const handlers = [
  http.get(apiPath('/admin/students'), ({ request }) => {
    const url = new URL(request.url);
    const groupId = url.searchParams.get('groupId');
    const status = url.searchParams.get('status') as StudentStatus | null;
    const q = url.searchParams.get('q')?.trim().toLocaleLowerCase('uk') ?? '';
    if (status && !STATUSES.includes(status)) throw badRequest('Невідомий стан.', [{ field: 'status', message: 'Невідомий стан' }]);
    const date = today();
    const list = [...state().students.values()]
      .filter((s) => !groupId || isMemberOn(s.id, groupId, date))
      .filter((s) => !status || studentStatus(s.id, date) === status)
      .filter((s) => !q || [fullName(s), s.recordBookNo ?? '', s.email ?? ''].some((v) => v.toLocaleLowerCase('uk').includes(q)))
      .sort(compareStudents)
      .map(toStudentDto);
    return HttpResponse.json(paginate(list, url, 50, 200));
  }),

  http.post(apiPath('/admin/students/bulk'), async ({ request }) => {
    const dryRun = new URL(request.url).searchParams.get('dryRun') !== 'false';
    const body = await readJson<BulkStudentsRequest>(request);
    return HttpResponse.json(bulkImport(body, dryRun));
  }),

  http.post(apiPath('/admin/students'), async ({ request }) => {
    const body = await readJson<StudentRequest>(request);
    const errors = validateStudent(body, null);
    if (errors.length > 0) throw badRequest('Перевірте дані студента.', errors);
    const student = studentFromBody(body, null);
    state().students.set(student.id, student);
    touch();
    return HttpResponse.json(toStudentDto(student), { status: 201 });
  }),

  http.put(apiPath('/admin/students/:id'), async ({ params, request }) => {
    const current = getStudent(String(params.id));
    const body = await readJson<StudentRequest>(request);
    if (body.version !== undefined && body.version !== current.version) throw staleData();
    const errors = validateStudent(body, current.id);
    if (errors.length > 0) throw badRequest('Перевірте дані студента.', errors);
    const student = studentFromBody(body, current);
    state().students.set(student.id, student);
    touch();
    return HttpResponse.json(toStudentDto(student));
  }),

  http.delete(apiPath('/admin/students/:id'), ({ params }) => {
    const student = getStudent(String(params.id));
    // оцінки бувають лише в студента з членством, тож членства досить
    if (membershipsOf(student.id).length > 0) {
      return problem({ status: 409, slug: 'conflict', code: 'STUDENT_HAS_DATA', detail: 'У студента є членство в групах.' });
    }
    state().students.delete(student.id);
    touch();
    return new HttpResponse(null, { status: 204 });
  }),

  http.get(apiPath('/admin/groups/:id/students'), ({ params, request }) => {
    const group = requireGroup(String(params.id));
    const date = new URL(request.url).searchParams.get('date') ?? today();
    if (!isIsoDate(date)) throw badRequest('Некоректна дата.', [{ field: 'date', message: 'Дата у форматі РРРР-ММ-ДД' }]);
    return HttpResponse.json(groupMembers(group.id, date, date).map((m) => toStudentDto(m.student)));
  }),

  http.get(apiPath('/admin/students/:id/memberships'), ({ params }) => {
    const student = getStudent(String(params.id));
    return HttpResponse.json(membershipsOf(student.id));
  }),

  http.post(apiPath('/admin/students/:id/memberships'), async ({ params, request }) => {
    const student = getStudent(String(params.id));
    const body = await readJson<MembershipRequest>(request);
    const errors: FieldErrorDto[] = [];
    const group = findGroup(body.groupId ?? '');
    if (!group) errors.push({ field: 'groupId', message: 'Оберіть групу' });
    if (!isIsoDate(body.validFrom)) errors.push({ field: 'validFrom', message: 'Дата у форматі РРРР-ММ-ДД' });
    const to = body.validTo ?? null;
    if (to !== null && (!isIsoDate(to) || (isIsoDate(body.validFrom) && compareIsoDates(to, body.validFrom) < 0))) {
      errors.push({ field: 'validTo', message: 'Не раніше за дату початку' });
    }
    if (!REASONS.includes(body.reason)) errors.push({ field: 'reason', message: 'Оберіть причину' });
    if (errors.length > 0 || !group) throw badRequest('Перевірте членство.', errors);
    const membership = addMembership(student.id, group, body.validFrom, to, body.reason, blankToNull(body.orderRef));
    return HttpResponse.json(membership, { status: 201 });
  }),

  http.put(apiPath('/admin/students/:id/memberships/:membershipId'), async ({ params, request }) => {
    const student = getStudent(String(params.id));
    const current = state().memberships.get(String(params.membershipId));
    if (!current || current.studentId !== student.id) throw notFound(`Членство з id ${String(params.membershipId)} не знайдено.`);
    const body = await readJson<MembershipUpdateRequest>(request);
    if (body.version !== current.version) throw staleData();
    const errors: FieldErrorDto[] = [];
    if (!isIsoDate(body.validFrom)) errors.push({ field: 'validFrom', message: 'Дата у форматі РРРР-ММ-ДД' });
    if (body.validTo !== null && (!isIsoDate(body.validTo) || compareIsoDates(body.validTo, body.validFrom) < 0)) {
      errors.push({ field: 'validTo', message: 'Не раніше за дату початку' });
    }
    if (body.endReason !== null && !END_REASONS.includes(body.endReason)) errors.push({ field: 'endReason', message: 'Невідома причина' });
    if (body.validTo === null && body.endReason !== null) errors.push({ field: 'endReason', message: 'Причина лише для закритого членства' });
    if (body.validTo !== null && body.endReason === null) errors.push({ field: 'endReason', message: 'Вкажіть, чому членство закрито' });
    if (errors.length > 0) throw badRequest('Перевірте членство.', errors);
    assertNoOverlap(student.id, body.validFrom, body.validTo, current.id);
    const next: MembershipDto = {
      ...current,
      validFrom: body.validFrom,
      validTo: body.validTo,
      endReason: body.endReason,
      orderRef: body.orderRef === undefined ? current.orderRef : blankToNull(body.orderRef),
      version: current.version + 1,
    };
    state().memberships.set(next.id, next);
    touch();
    return HttpResponse.json(next);
  }),

  http.get(apiPath('/admin/groups/:id/subgroup-assignments'), ({ params, request }) => {
    const group = requireGroup(String(params.id));
    const url = new URL(request.url);
    const semesterId = requiredParam(url, 'semesterId');
    if (!SEMESTERS.some((s) => s.id === semesterId)) throw notFound(`Семестр з id ${semesterId} не знайдено.`);
    return HttpResponse.json(subgroupsDto(group, semesterId, url.searchParams.get('disciplineId')));
  }),

  http.put(apiPath('/admin/groups/:id/subgroup-assignments'), async ({ params, request }) => {
    const group = requireGroup(String(params.id));
    const semesterId = requiredParam(new URL(request.url), 'semesterId');
    const body = await readJson<SubgroupsUpdateRequest>(request);
    return HttpResponse.json(updateSubgroups(group, semesterId, body.disciplineId ?? null, body));
  }),
];
