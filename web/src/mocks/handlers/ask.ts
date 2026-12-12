/**
 * Мок питань звичайною мовою й чернеток (core `assist`, lane 3-7a): `GET /api/assist/query`,
 * `POST /api/assist/query/run`, `POST /api/assist/draft`. Форми відповідей — як `AskDtos` у core.
 *
 * Питання читає маленька граматика правил (група за кодом, «пропуски / без поважної / середній бал / незадовільні /
 * неатестації», «більше 20», «за жовтень», «по дисциплінах», «топ 5», «чому <Прізвище> має…»): цього вистачає для
 * питань зі сторінки й тестів. ШІ мок не імітує: питання, яке правила не дочитали, повертається неповним з
 * уточненням, а якщо ціль `NL_QUERY` вимкнено — ще й з `AI_DISABLED`, як у core.
 *
 * Доступ, як у core: адміністратор — усі групи; викладач — групи, де він куратор (усі дисципліни), і групи своїх
 * пар (лише свої дисципліни). Чужа група — 403 `ASSIST_SCOPE_FORBIDDEN`, що називає групу.
 *
 * Числа детерміновані: години пропусків рахуються з робочих днів періоду й «частки пропусків» студента за місцем у
 * списку (третій, восьмий і пʼятнадцятий 4КІ1 пропускають багато — за жовтень понад 20 год), оцінки — з хешу.
 */
import { getResponse, http, HttpResponse } from 'msw';
import type {
  AskChip,
  AskColumn,
  AskDisciplineOption,
  AskNotice,
  AskResultDto,
  AskResultRow,
  CompleteQueryDsl,
  DraftDto,
  DraftKind,
  DraftRequest,
  DraftTone,
  InterpretDto,
  QueryComparator,
  QueryDsl,
  QueryGroupBy,
  QueryMetric,
  QueryOrder,
} from '@/api/ask-model';
import {
  ASK_LIMIT_MAX,
  ASK_QUESTION_MAX,
  COMPARATOR_LABEL,
  DRAFT_CONTEXT_MAX,
  formatAskNumber,
  formatAskPeriod,
  GROUP_BY_LABEL,
  isCompleteDsl,
  METRIC_LABEL,
  ORDER_LABEL,
} from '@/api/ask-model';
import type { AiMode, CapabilitiesDto } from '@/api/assist';
import type { FieldErrorDto, GroupDto, IsoDate, Uuid } from '@/api/types';
import { DEV_ROLES } from '@/auth/devUser';
import { addDays, compareIsoDates, isoWeekday, todayInKyiv } from '@/lib/date';
import { ACTIVE_SEMESTER, DISCIPLINES, findDiscipline, findGroup, GROUPS, SEMESTERS, TEMPLATE_LESSONS } from '../fixtures';
import { apiPath, badRequest, notFound, problem, readJson } from '../kit';
import { handlers as assistHandlers } from './assist';
import { groupMembers, type GroupMember } from './contingent';
import { mockCuratedGroups } from './curator';
import { mockNow } from './meta';
import { KRENTSIN } from './public';

const NO_STORE = { 'Cache-Control': 'no-store' };
const HOURS_PER_PAIR = 2;
const PAIRS_PER_DAY = 3;

// ───────────────────────── Режим ШІ (той самий, що в /api/capabilities) ─────────────────────────

async function purposeMode(purpose: 'NL_QUERY' | 'TEXT_DRAFT'): Promise<AiMode> {
  const response = await getResponse(assistHandlers, new Request(new URL(apiPath('/capabilities'), typeof location === 'undefined' ? 'http://localhost' : location.origin)));
  if (!response?.ok) return 'OFF';
  const capabilities = (await response.json()) as CapabilitiesDto;
  return capabilities.ai.purposes[purpose] ?? 'OFF';
}

// ───────────────────────── Доступ ─────────────────────────

const isAdmin = () => DEV_ROLES.includes('ADMIN');

interface Readable {
  group: GroupDto;
  /** `null` — уся група (куратор, адміністратор); інакше лише ці дисципліни. */
  disciplineIds: Set<Uuid> | null;
}

function groupDisciplines(groupId: Uuid, teacherOnly: boolean): Set<Uuid> {
  const ids = new Set<Uuid>();
  for (const lesson of TEMPLATE_LESSONS) {
    if (lesson.group.id !== groupId) continue;
    if (teacherOnly && lesson.teacher?.id !== KRENTSIN.id) continue;
    ids.add(lesson.discipline.id);
  }
  return ids;
}

function readableGroups(): Readable[] {
  if (isAdmin()) return GROUPS.map((group) => ({ group, disciplineIds: null }));
  const curated = new Set(mockCuratedGroups().map((g) => g.id));
  const out = new Map<Uuid, Readable>();
  for (const id of curated) {
    const group = findGroup(id);
    if (group) out.set(id, { group, disciplineIds: null });
  }
  for (const lesson of TEMPLATE_LESSONS) {
    if (lesson.teacher?.id !== KRENTSIN.id || out.has(lesson.group.id)) continue;
    const group = findGroup(lesson.group.id);
    if (group) out.set(group.id, { group, disciplineIds: groupDisciplines(group.id, true) });
  }
  return [...out.values()].sort((a, b) => a.group.code.localeCompare(b.group.code, 'uk'));
}

function scopeForbidden(code: string): Response {
  return problem({
    status: 403,
    code: 'ASSIST_SCOPE_FORBIDDEN',
    title: 'Доступ заборонено',
    detail: `Немає доступу до даних групи ${code}: питати можна лише про групи, де ви викладаєте або є куратором.`,
  });
}

function disciplineOptions(readable: Readable): AskDisciplineOption[] {
  const ids = readable.disciplineIds ?? groupDisciplines(readable.group.id, false);
  return [...ids]
    .map((id) => findDiscipline(id))
    .filter((d) => d !== undefined)
    .map((d) => ({ id: d.id, shortName: d.shortName, name: d.name }))
    .sort((a, b) => a.shortName.localeCompare(b.shortName, 'uk'));
}

// ───────────────────────── Граматика правил ─────────────────────────

const MONTHS: ReadonlyArray<readonly [RegExp, number]> = [
  [/січ/, 1], [/лют/, 2], [/берез/, 3], [/квіт/, 4], [/травн|трав\b/, 5], [/черв/, 6],
  [/лип/, 7], [/серп/, 8], [/верес/, 9], [/жовт/, 10], [/листопад/, 11], [/груд/, 12],
];

const normalizeCode = (text: string) => text.toLocaleUpperCase('uk').replace(/[\s-]/g, '').replace(/I/g, 'І').replace(/K/g, 'К');

function semesterOf(date: IsoDate) {
  return SEMESTERS.find((s) => compareIsoDates(s.startsOn, date) <= 0 && compareIsoDates(date, s.endsOn) <= 0) ?? ACTIVE_SEMESTER;
}

function lastDayOf(year: number, month: number): IsoDate {
  const day = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Місяць, що вже почався: «за жовтень» у грудні — цьогорічний жовтень, у лютому — торішній. */
function monthPeriod(month: number, today: IsoDate): { from: IsoDate; to: IsoDate } {
  const year = Number(today.slice(0, 4));
  const thisMonth = Number(today.slice(5, 7));
  const y = month > thisMonth ? year - 1 : year;
  return { from: `${y}-${String(month).padStart(2, '0')}-01`, to: lastDayOf(y, month) };
}

interface Parsed {
  dsl: QueryDsl;
  studentName: string | null;
  groupCode: string | null;
  residual: boolean;
}

function parse(question: string, today: IsoDate, readable: Readable[]): Parsed | Response {
  const text = question.toLocaleLowerCase('uk');
  let metric: QueryMetric | null = null;
  if (/без поважн/.test(text)) metric = 'UNEXCUSED_HOURS';
  else if (/пропуск|пропустив|пропустила|годин|\bгод\b/.test(text)) metric = 'ABSENCE_HOURS';
  else if (/середн/.test(text)) metric = 'AVERAGE_GRADE';
  else if (/незадовіл|двійк/.test(text)) metric = 'UNSATISFACTORY_COUNT';
  else if (/неатест|«на»/.test(text)) metric = 'NOT_CERTIFIED_COUNT';

  // група: будь-який код із каталогу, написаний як завгодно («4ki1», «4 КІ 1»)
  let group: GroupDto | null = null;
  const squashed = normalizeCode(question);
  for (const candidate of [...GROUPS].sort((a, b) => b.code.length - a.code.length)) {
    if (squashed.includes(normalizeCode(candidate.code))) {
      group = candidate;
      break;
    }
  }
  const named = group;
  if (named && !readable.some((r) => r.group.id === named.id)) return scopeForbidden(named.code);

  // «чому Коваль має 40 год»: студент за прізвищем серед груп, які людина бачить
  let student: GroupMember | null = null;
  const why = /чому\s+([А-ЯІЇЄҐA-Z][\p{L}ʼ'-]+)/u.exec(question);
  if (why?.[1]) {
    const surname = why[1].toLocaleLowerCase('uk');
    const pool = named ? readable.filter((r) => r.group.id === named.id) : readable;
    for (const r of pool) {
      const semester = semesterOf(today);
      const found = groupMembers(r.group.id, semester.startsOn, semester.endsOn).find((m) => m.student.lastName.toLocaleLowerCase('uk') === surname);
      if (found) {
        student = found;
        group = r.group;
        break;
      }
    }
    metric ??= 'ABSENCE_HOURS';
  }

  let comparator: QueryComparator | null = null;
  let threshold: number | null = null;
  const bound = /(більше ніж|більш ніж|більше|понад|не менше|щонайменше|менше ніж|менше|не більше|рівно)\s*(\d+(?:[.,]\d+)?)/.exec(text);
  if (bound?.[1] && bound[2]) {
    const word = bound[1];
    comparator = word.startsWith('не менше') || word === 'щонайменше' ? 'GTE' : word === 'не більше' ? 'LTE' : word.startsWith('менше') ? 'LT' : word === 'рівно' ? 'EQ' : 'GT';
    threshold = Number(bound[2].replace(',', '.'));
  }

  const semester = semesterOf(today);
  let period: { from: IsoDate; to: IsoDate } = { from: semester.startsOn, to: compareIsoDates(today, semester.endsOn) < 0 ? today : semester.endsOn };
  const monthWord = /за\s+(\p{L}+)/u.exec(text)?.[1] ?? '';
  const month = MONTHS.find(([re]) => re.test(monthWord));
  if (month) period = monthPeriod(month[1], today);
  else if (/минулого тижня/.test(text)) {
    const monday = addDays(today, 1 - isoWeekday(today) - 7);
    period = { from: monday, to: addDays(monday, 6) };
  }

  let groupBy: QueryGroupBy = student ? 'DISCIPLINE' : 'STUDENT';
  if (/по студентах і дисциплінах/.test(text)) groupBy = 'STUDENT_DISCIPLINE';
  else if (/по дисциплінах/.test(text)) groupBy = 'DISCIPLINE';
  else if (/по групі|загалом/.test(text)) groupBy = 'GROUP';

  const top = /(?:топ|перші|перших)\s*(\d+)/.exec(text);
  const limit = top ? Math.min(ASK_LIMIT_MAX, Math.max(1, Number(top[1]))) : ASK_LIMIT_MAX;
  const order: QueryOrder = comparator === 'LT' || comparator === 'LTE' || /найменш/.test(text) ? 'ASC' : 'DESC';

  // дисципліна за короткою назвою в питанні («з БД», «СТП»)
  let disciplineId: Uuid | null = null;
  const chosen = group ? readable.find((r) => r.group.id === group?.id) : undefined;
  if (chosen) {
    const options = disciplineOptions(chosen);
    const words = new Set(question.split(/[\s,.?!«»()]+/).filter(Boolean));
    disciplineId = options.find((d) => words.has(d.shortName))?.id ?? null;
  }

  return {
    dsl: {
      metric,
      scope: { groupId: group?.id ?? null, disciplineId, studentId: student?.student.id ?? null },
      period,
      comparator,
      threshold,
      groupBy,
      order,
      limit,
    },
    studentName: student ? `${student.student.lastName} ${student.student.firstName}` : null,
    groupCode: group?.code ?? null,
    residual: metric === null,
  };
}

function chips(dsl: QueryDsl, names: { group: string | null; discipline: string | null; student: string | null }): AskChip[] {
  const out: AskChip[] = [];
  if (dsl.metric) out.push({ field: 'metric', label: METRIC_LABEL[dsl.metric] });
  if (names.group) out.push({ field: 'group', label: names.group });
  if (names.discipline) out.push({ field: 'discipline', label: names.discipline });
  if (names.student) out.push({ field: 'student', label: names.student });
  if (dsl.period?.from && dsl.period.to) out.push({ field: 'period', label: formatAskPeriod(dsl.period.from, dsl.period.to) });
  if (dsl.comparator && dsl.threshold !== null) out.push({ field: 'threshold', label: `${COMPARATOR_LABEL[dsl.comparator]} ${formatAskNumber(dsl.threshold)}` });
  if (dsl.groupBy) out.push({ field: 'groupBy', label: GROUP_BY_LABEL[dsl.groupBy] });
  if (dsl.order) out.push({ field: 'order', label: ORDER_LABEL[dsl.order] });
  if (dsl.limit !== null && dsl.limit < ASK_LIMIT_MAX) out.push({ field: 'limit', label: `перші ${dsl.limit}` });
  return out;
}

const interpretation = (list: AskChip[]) => ({ text: list.map((c) => c.label).join(' · '), chips: list });

// ───────────────────────── Обчислення ─────────────────────────

/** Детермінований «кидок кубика» 0..1 з ключа (FNV-1a), як у мок-кураторі. */
function chance(key: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i += 1) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) / 0x1_0000_0000;
}

function absenceRate(index: number): number {
  if (index === 2) return 0.22;
  if (index === 7) return 0.19;
  if (index === 14) return 0.18;
  return 0.02 + (index % 4) * 0.01;
}

function studyDays(from: IsoDate, to: IsoDate): number {
  let days = 0;
  for (let date = from; compareIsoDates(date, to) <= 0; date = addDays(date, 1)) if (isoWeekday(date) <= 5) days += 1;
  return days;
}

const round2 = (value: number) => Math.round(value * 100) / 100;

/** Ціле число пар між кошиками за вагами (метод найбільшої остачі): сума завжди `total`. */
function splitPairs(total: number, weights: readonly number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum <= 0 || weights.length === 0) return weights.map(() => 0);
  const exact = weights.map((w) => (total * w) / sum);
  const out = exact.map(Math.floor);
  let left = total - out.reduce((a, b) => a + b, 0);
  const order = exact.map((value, i) => ({ i, rest: value - Math.floor(value) })).sort((a, b) => b.rest - a.rest);
  for (const { i } of order) {
    if (left <= 0) break;
    out[i] = (out[i] ?? 0) + 1;
    left -= 1;
  }
  return out;
}

interface Cell {
  member: GroupMember;
  index: number;
  disciplineId: Uuid;
  value: number;
  secondary: number;
}

function cells(dsl: CompleteQueryDsl, readable: Readable): Cell[] {
  const semester = semesterOf(dsl.period.to);
  const from = compareIsoDates(dsl.period.from, semester.startsOn) < 0 ? semester.startsOn : dsl.period.from;
  const to = compareIsoDates(dsl.period.to, semester.endsOn) > 0 ? semester.endsOn : dsl.period.to;
  const members = groupMembers(readable.group.id, from, to);
  const allDisciplines = disciplineOptions(readable).map((d) => d.id);
  const disciplines = dsl.scope.disciplineId ? [dsl.scope.disciplineId] : allDisciplines;
  const days = studyDays(from, to);
  const out: Cell[] = [];
  members.forEach((member, index) => {
    if (dsl.scope.studentId && member.student.id !== dsl.scope.studentId) return;
    const totalPairs = Math.round(days * PAIRS_PER_DAY * absenceRate(index));
    // пари студента діляться між дисциплінами пропорційно «вазі» з хешу, без втрат на округленні
    const pairsBy = splitPairs(totalPairs, allDisciplines.map((id) => 0.2 + chance(`${member.student.id}/${id}`)));
    for (const disciplineId of disciplines) {
      const hours = (pairsBy[allDisciplines.indexOf(disciplineId)] ?? 0) * HOURS_PER_PAIR;
      const excused = Math.round((hours * 0.25) / HOURS_PER_PAIR) * HOURS_PER_PAIR;
      const graded = 4 + Math.floor(chance(`${member.student.id}/${disciplineId}/n`) * 8);
      const average = round2(2.6 + chance(`${member.student.id}/${disciplineId}/avg`) * 2.4 - (index === 2 ? 0.6 : 0));
      let value: number;
      let secondary: number;
      switch (dsl.metric) {
        case 'ABSENCE_HOURS':
          value = hours;
          secondary = excused;
          break;
        case 'UNEXCUSED_HOURS':
          value = hours - excused;
          secondary = hours;
          break;
        case 'AVERAGE_GRADE':
          value = average;
          secondary = graded;
          break;
        case 'UNSATISFACTORY_COUNT':
          value = average < 3 ? 1 + Math.floor(chance(`${member.student.id}/${disciplineId}/u`) * 3) : 0;
          secondary = graded;
          break;
        case 'NOT_CERTIFIED_COUNT':
          value = index === 2 && chance(`${disciplineId}/na`) < 0.5 ? 1 : 0;
          secondary = graded;
          break;
      }
      out.push({ member, index, disciplineId, value, secondary });
    }
  });
  return out;
}

function aggregate(list: Cell[], metric: QueryMetric): { value: number; secondary: number } {
  if (metric === 'AVERAGE_GRADE') {
    const graded = list.reduce((sum, c) => sum + c.secondary, 0);
    const weighted = list.reduce((sum, c) => sum + c.value * c.secondary, 0);
    return { value: graded === 0 ? 0 : round2(weighted / graded), secondary: graded };
  }
  return { value: list.reduce((s, c) => s + c.value, 0), secondary: list.reduce((s, c) => s + c.secondary, 0) };
}

const SECONDARY_LABEL: Record<QueryMetric, string> = {
  ABSENCE_HOURS: 'З них з поважної причини',
  UNEXCUSED_HOURS: 'Усього пропусків',
  AVERAGE_GRADE: 'Оцінок',
  UNSATISFACTORY_COUNT: 'Оцінок',
  NOT_CERTIFIED_COUNT: 'Оцінок',
};

function passes(comparator: QueryComparator | null, threshold: number | null, value: number): boolean {
  if (!comparator || threshold === null) return true;
  switch (comparator) {
    case 'GT':
      return value > threshold;
    case 'GTE':
      return value >= threshold;
    case 'LT':
      return value < threshold;
    case 'LTE':
      return value <= threshold;
    case 'EQ':
      return value === threshold;
  }
}

function validateDsl(body: Partial<QueryDsl> | null): FieldErrorDto[] {
  const errors: FieldErrorDto[] = [];
  if (!body) return [{ field: 'metric', message: 'Оберіть, що порахувати.' }];
  if (!body.metric || !(body.metric in METRIC_LABEL)) errors.push({ field: 'metric', message: 'Оберіть, що порахувати.' });
  if (!body.scope?.groupId) errors.push({ field: 'scope.groupId', message: 'Оберіть групу.' });
  if (!body.period?.from) errors.push({ field: 'period.from', message: 'Вкажіть початок періоду.' });
  if (!body.period?.to) errors.push({ field: 'period.to', message: 'Вкажіть кінець періоду.' });
  if (body.period?.from && body.period.to && compareIsoDates(body.period.from, body.period.to) > 0) {
    errors.push({ field: 'period.to', message: 'Кінець періоду раніше за початок.' });
  }
  if (body.period?.from && body.period.to && compareIsoDates(addDays(body.period.from, 366), body.period.to) < 0) {
    errors.push({ field: 'period.to', message: 'Період не довший за рік.' });
  }
  if (!body.groupBy) errors.push({ field: 'groupBy', message: 'Оберіть, як групувати рядки.' });
  if (!body.order) errors.push({ field: 'order', message: 'Оберіть порядок рядків.' });
  if (typeof body.limit !== 'number' || body.limit < 1 || body.limit > ASK_LIMIT_MAX) errors.push({ field: 'limit', message: 'Від 1 до 100 рядків.' });
  if ((body.comparator == null) !== (body.threshold == null)) errors.push({ field: 'threshold', message: 'Поріг потребує порівняння, і навпаки.' });
  if (typeof body.threshold === 'number' && (body.threshold < 0 || body.threshold > 10_000)) errors.push({ field: 'threshold', message: 'Поріг від 0 до 10 000.' });
  if (body.scope?.studentId && body.groupBy !== 'DISCIPLINE' && body.groupBy !== 'STUDENT' && body.groupBy !== 'GROUP') {
    errors.push({ field: 'groupBy', message: 'Для одного студента — по дисциплінах або загалом.' });
  }
  return errors;
}

function run(dsl: CompleteQueryDsl, readable: Readable): AskResultDto | Response {
  const options = disciplineOptions(readable);
  if (dsl.scope.disciplineId && !options.some((d) => d.id === dsl.scope.disciplineId)) {
    return problem({ status: 403, code: 'ASSIST_SCOPE_FORBIDDEN', detail: 'Немає доступу до цієї дисципліни групи: вона не ваша, а ви не куратор групи.' });
  }
  const semester = semesterOf(dsl.period.to);
  const clipped = compareIsoDates(dsl.period.from, semester.startsOn) < 0 || compareIsoDates(dsl.period.to, semester.endsOn) > 0;
  const period = {
    from: compareIsoDates(dsl.period.from, semester.startsOn) < 0 ? semester.startsOn : dsl.period.from,
    to: compareIsoDates(dsl.period.to, semester.endsOn) > 0 ? semester.endsOn : dsl.period.to,
  };
  const ran: CompleteQueryDsl = { ...dsl, period };
  const list = cells(ran, readable);
  if (dsl.scope.studentId && list.length === 0) {
    return problem({ status: 404, code: 'ASSIST_STUDENT_NOT_FOUND', detail: 'Студента не знайдено в цій групі за обраний період.' });
  }
  const groupCell = { id: readable.group.id, code: readable.group.code };
  const studentCell = (c: Cell) => ({ id: c.member.student.id, name: `${c.member.student.lastName} ${c.member.student.firstName}` });
  const disciplineCell = (id: Uuid) => {
    const d = options.find((o) => o.id === id) as AskDisciplineOption;
    return { id: d.id, shortName: d.shortName, name: d.name };
  };
  const scale = dsl.metric === 'AVERAGE_GRADE' ? ('FIVE' as const) : null;
  const buckets = new Map<string, { row: Omit<AskResultRow, 'value' | 'secondary'>; items: Cell[]; order: number }>();
  for (const c of list) {
    let key: string;
    let row: Omit<AskResultRow, 'value' | 'secondary'>;
    switch (dsl.groupBy) {
      case 'STUDENT':
        key = c.member.student.id;
        row = { student: studentCell(c), discipline: null, group: null, scale };
        break;
      case 'DISCIPLINE':
        key = c.disciplineId;
        row = { student: null, discipline: disciplineCell(c.disciplineId), group: null, scale };
        break;
      case 'STUDENT_DISCIPLINE':
        key = `${c.member.student.id}/${c.disciplineId}`;
        row = { student: studentCell(c), discipline: disciplineCell(c.disciplineId), group: null, scale };
        break;
      case 'GROUP':
        key = 'group';
        row = { student: null, discipline: null, group: groupCell, scale };
        break;
    }
    const bucket = buckets.get(key) ?? { row, items: [], order: buckets.size };
    bucket.items.push(c);
    buckets.set(key, bucket);
  }
  const rows = [...buckets.values()]
    .map((b) => ({ ...b.row, ...aggregate(b.items, dsl.metric), order: b.order }))
    // по дисциплінах — лише ті, де є дані
    .filter((r) => dsl.groupBy === 'STUDENT' || dsl.groupBy === 'GROUP' || r.value > 0 || r.secondary > 0)
    .filter((r) => passes(dsl.comparator, dsl.threshold, r.value))
    .sort((a, b) => (dsl.order === 'DESC' ? b.value - a.value : a.value - b.value) || a.order - b.order)
    .map(({ order: _order, ...row }) => row);
  const columns: AskColumn[] = [];
  if (dsl.groupBy === 'STUDENT' || dsl.groupBy === 'STUDENT_DISCIPLINE') columns.push({ key: 'student', label: 'Студент' });
  if (dsl.groupBy === 'DISCIPLINE' || dsl.groupBy === 'STUDENT_DISCIPLINE') columns.push({ key: 'discipline', label: 'Дисципліна' });
  if (dsl.groupBy === 'GROUP') columns.push({ key: 'group', label: 'Група' });
  columns.push({ key: 'value', label: METRIC_LABEL[dsl.metric] }, { key: 'secondary', label: SECONDARY_LABEL[dsl.metric] });

  const notices: AskNotice[] = [];
  if (clipped) notices.push({ code: 'PERIOD_CLIPPED', message: `Період обрізано до семестру: ${formatAskPeriod(period.from, period.to)}.` });
  if (dsl.metric !== 'ABSENCE_HOURS' && dsl.metric !== 'UNEXCUSED_HOURS') {
    notices.push({ code: 'GRADES_WHOLE_SEMESTER', message: 'Оцінки рахуються за весь семестр, а не лише за обраний період.' });
  }
  const discipline = dsl.scope.disciplineId ? disciplineCell(dsl.scope.disciplineId).shortName : null;
  const student = dsl.scope.studentId ? (list[0] ? studentCell(list[0]).name : null) : null;
  return {
    dsl: ran,
    interpretation: interpretation(chips(ran, { group: readable.group.code, discipline, student })),
    columns,
    rows: rows.slice(0, dsl.limit),
    total: rows.length,
    truncated: rows.length > dsl.limit,
    notices,
  };
}

// ───────────────────────── Чернетки ─────────────────────────

const GREETING: Record<DraftTone, string> = {
  NEUTRAL: 'Доброго дня',
  FRIENDLY: 'Вітаю',
  FORMAL: 'Шановні',
  STRICT: 'Звертаю увагу',
};

function draftText(kind: DraftKind, tone: DraftTone, context: string, student: string | null, discipline: string | null, variant: number): string {
  const facts = context.trim().replace(/\s+/g, ' ').replace(/[.!]*$/, '');
  const about = discipline ? ` з дисципліни «${discipline}»` : '';
  const variants: Record<DraftKind, string[]> = {
    GRADE_COMMENT: [
      `${facts}${about}. Варто повторити матеріал і звернутися з питаннями на консультації.`,
      `${facts}. Наступного разу зверніть увагу на оформлення й пояснення кроків.`,
      `${facts}. Є прогрес, продовжуйте в тому ж темпі.`,
    ],
    PARENT_MESSAGE: [
      `${GREETING[tone]}! Пишу щодо ${student ? `студента ${student}` : 'вашої дитини'}${about}: ${facts}. Прошу звернути на це увагу й за потреби звʼязатися зі мною.`,
      `${GREETING[tone]}! Хочу повідомити: ${facts}. Буду вдячний за розмову найближчим часом.`,
      `${GREETING[tone]}! ${facts}. Пропоную разом обговорити, як допомогти з навчанням.`,
    ],
    GROUP_ANNOUNCEMENT: [
      `${GREETING[tone]}, групо! ${facts}. Прошу врахувати це й підготуватися заздалегідь.`,
      `Увага, групо: ${facts}. Питання — до мене після пари.`,
      `${facts}. Дякую всім, хто вже зробив це вчасно.`,
    ],
    STUDENT_MESSAGE: [
      `${student ?? 'Студенте'}, ${facts.charAt(0).toLowerCase()}${facts.slice(1)}${about}. Підійдіть, будь ласка, на консультацію, щоб домовитися, як це виправити.`,
      `${student ?? 'Студенте'}, хочу нагадати: ${facts}. Чекаю на вас найближчим часом.`,
      `${student ?? 'Студенте'}, ${facts}. Якщо потрібна допомога — пишіть.`,
    ],
  };
  const list = variants[kind];
  return list[variant % list.length] ?? list[0] ?? facts;
}

function validateDraft(body: Partial<DraftRequest> | null): FieldErrorDto[] {
  const errors: FieldErrorDto[] = [];
  if (!body?.kind) errors.push({ field: 'kind', message: 'Оберіть, що написати.' });
  const context = body?.context?.trim() ?? '';
  if (!context) errors.push({ field: 'context', message: 'Опишіть, про що написати.' });
  else if (context.length > DRAFT_CONTEXT_MAX) errors.push({ field: 'context', message: 'Опис задовгий: до 2000 символів.' });
  if (body?.discipline && body.discipline.length > 200) errors.push({ field: 'discipline', message: 'Назва дисципліни задовга.' });
  return errors;
}

/** Скільки разів просили чернетку: «Інший варіант» дає інший текст. */
let draftCounter = 0;

// ───────────────────────── Обробники ─────────────────────────

export const handlers = [
  http.get(apiPath('/assist/query'), async ({ request }) => {
    const q = new URL(request.url).searchParams.get('q')?.trim() ?? '';
    if (!q) return badRequest('Напишіть питання.', [{ field: 'q', message: 'Напишіть питання.' }]);
    if (q.length > ASK_QUESTION_MAX) return badRequest('Питання задовге.', [{ field: 'q', message: `До ${ASK_QUESTION_MAX} символів.` }]);
    const readable = readableGroups();
    const today = todayInKyiv(mockNow());
    const parsed = parse(q, today, readable);
    if (parsed instanceof Response) return parsed;
    const notices: AskNotice[] = [];
    const nlMode = await purposeMode('NL_QUERY');
    const { dsl } = parsed;
    const group = dsl.scope?.groupId ? readable.find((r) => r.group.id === dsl.scope?.groupId) : undefined;
    const disciplines = group ? disciplineOptions(group) : [];
    const discipline = disciplines.find((d) => d.id === dsl.scope?.disciplineId)?.shortName ?? null;
    const complete = isCompleteDsl(dsl);
    let clarification: string | null = null;
    if (!dsl.metric) clarification = 'Не зрозуміли, що порахувати: оберіть пропуски чи оцінки у фішках нижче або перефразуйте питання.';
    else if (!dsl.scope?.groupId) clarification = 'Назвіть групу в питанні або оберіть її у фішках нижче.';
    if (!complete && nlMode === 'OFF') notices.push({ code: 'AI_DISABLED', message: 'ШІ для питань вимкнено, тож питання читали лише правила.' });
    const body: InterpretDto = {
      dsl,
      interpretation: interpretation(chips(dsl, { group: parsed.groupCode, discipline, student: parsed.studentName })),
      source: 'RULES',
      complete,
      clarification,
      notices,
      options: { groups: readable.map((r) => ({ id: r.group.id, code: r.group.code })), disciplines },
    };
    return HttpResponse.json(body, { headers: NO_STORE });
  }),

  http.post(apiPath('/assist/query/run'), async ({ request }) => {
    const body = await readJson<Partial<QueryDsl> | null>(request);
    const errors = validateDsl(body);
    if (errors.length > 0) return badRequest('Перевірте запит.', errors);
    const dsl = body as CompleteQueryDsl;
    const group = findGroup(dsl.scope.groupId);
    if (!group) return notFound('Групу не знайдено.');
    const readable = readableGroups().find((r) => r.group.id === group.id);
    if (!readable) return scopeForbidden(group.code);
    const result = run(dsl, readable);
    if (result instanceof Response) return result;
    return HttpResponse.json(result, { headers: NO_STORE });
  }),

  http.post(apiPath('/assist/draft'), async ({ request }) => {
    const body = await readJson<Partial<DraftRequest> | null>(request);
    const errors = validateDraft(body);
    if (errors.length > 0) return badRequest('Перевірте запит на чернетку.', errors);
    const draft = body as DraftRequest;
    if (isAdmin() && !draft.groupId && !draft.studentId) {
      return badRequest('Оберіть групу, про яку текст.', [{ field: 'groupId', message: 'Оберіть групу.' }]);
    }
    const readable = readableGroups();
    if (draft.groupId && !readable.some((r) => r.group.id === draft.groupId)) {
      return scopeForbidden(findGroup(draft.groupId)?.code ?? 'групи');
    }
    let student: string | null = null;
    if (draft.studentId) {
      const today = todayInKyiv(mockNow());
      const semester = semesterOf(today);
      const found = readable
        .flatMap((r) => groupMembers(r.group.id, semester.startsOn, semester.endsOn))
        .find((m) => m.student.id === draft.studentId);
      if (!found) return notFound('Студента не знайдено.');
      student = `${found.student.lastName} ${found.student.firstName}`;
    }
    const mode = await purposeMode('TEXT_DRAFT');
    if (mode === 'OFF') {
      return problem({ status: 503, code: 'AI_DISABLED', title: 'ШІ вимкнено', detail: 'Чернетки ШІ вимкнено. Напишіть текст самостійно.' });
    }
    const tone = draft.tone ?? 'NEUTRAL';
    const first = draftCounter++;
    const discipline = draft.discipline?.trim() || null;
    const dto: DraftDto = {
      draft: draftText(draft.kind, tone, draft.context, student, discipline, first),
      alternatives: [1, 2].map((n) => draftText(draft.kind, tone, draft.context, student, discipline, first + n)),
      source: mode,
    };
    return HttpResponse.json(dto, { headers: NO_STORE });
  }),
];

/** Для тестів: дисципліни мок-каталогу (щоб знайти id за короткою назвою). */
export const askMockKit = { readableGroups, disciplineByShortName: (shortName: string) => DISCIPLINES.find((d) => d.shortName === shortName) };
