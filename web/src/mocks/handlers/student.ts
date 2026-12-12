/**
 * Mock of the student cabinet (core `cabinet`, lanes 2-3a and 2-3b) for the demo student `student1` (4КІ1,
 * subgroup 1): `/student/me/grades`, `…/grades/{gradebookId}`, `…/columns/{cid}/explain`, `/student/me/absences`,
 * `/student/me/schedule`, `/student/me/seen/{area}` and the calendar address.
 *
 * Grades are synthetic and deterministic (a hash of discipline and date), dated on the pairs of the published
 * 4КІ1 timetable for subgroup 1 up to today. Summaries, КП values and explanations are computed from the same
 * cells with the core rules (average of grades and ZERO marks, «н» ignored, КП = HALF_UP average of the period's
 * grades, at least two), so every number on the page can be checked against the cells it shows. A gradebook that is
 * not the student's → 404, as in core.
 */
import { http, HttpResponse } from 'msw';
import type {
  CalendarTokenStateDto,
  DisciplineGradesDto,
  ExplainSourceDto,
  StudentAbsenceDto,
  StudentAbsencesDto,
  StudentColumnDto,
  StudentControlPeriodDto,
  StudentDayDto,
  StudentExplainDto,
  StudentGradebookDto,
  StudentHoursDto,
  StudentLessonDto,
  StudentMarkDto,
  StudentScaleDto,
  StudentScheduleDto,
  StudentSummaryDto,
} from '@/api/student';
import type { DisciplineRef, IsoDate, LessonView, Uuid } from '@/api/types';
import { addDays, compareIsoDates, isIsoDate, isoWeekday, todayInKyiv } from '@/lib/date';
import { ACTIVE_SEMESTER, buildSchedule, isStudyDay, parityOn, TEMPLATE_LESSONS } from '../fixtures';
import { mockId } from '../ids';
import { apiPath, badRequest, conflict, notFound } from '../kit';
import { createMockStore } from '../store';
import { periods } from './calendar';
import { STUDENT_ME } from './me';
import { publicOverlay } from './public';

const STUDENT = STUDENT_ME.extensions!.student!;
const MY_SUBGROUP = 1;
const HOURS_PER_PAIR = 2;
const MAX_DAYS = 31;

export const MOCK_MARK_ABSENT_ID = 'b1000000-0000-4000-8000-000000000001';
const MARK_NOT_CERTIFIED_ID = 'b1000000-0000-4000-8000-000000000003';

const MARKS: StudentMarkDto[] = [
  { id: MOCK_MARK_ABSENT_ID, code: 'н', meaning: 'Відсутній на парі', absence: true, excused: false, averageMode: 'IGNORE', numericValue: null, colorToken: 'danger' },
  { id: MARK_NOT_CERTIFIED_ID, code: 'на', meaning: 'Не атестований', absence: false, excused: false, averageMode: 'ZERO', numericValue: null, colorToken: 'cancel' },
];
const SCALE: StudentScaleDto = { name: 'FIVE', min: 1, max: 5, unsatisfactoryMax: 2 };
/** The teacher's public comment on one cell (the private ones never reach the student). */
export const MOCK_PUBLIC_COMMENT = 'Добре оформлений звіт, захист у четвер';
export const MOCK_OVERRIDE_REASON = 'Перездав модуль після хвороби';

/** Deterministic 0..1 from a key (FNV-1a). */
function chance(key: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i += 1) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return ((hash >>> 0) % 10_000) / 10_000;
}

const round2 = (value: number) => Math.round(value * 100) / 100;

interface MockGradebook {
  id: Uuid;
  discipline: DisciplineRef;
  columns: StudentColumnDto[];
}

/** The two КП of the semester: the first runs to the end of October, the second to the end of the semester. */
function controlPeriodRanges(): Array<{ number: number; startsOn: IsoDate; endsOn: IsoDate }> {
  const start = ACTIVE_SEMESTER.startsOn;
  const split = `${start.slice(0, 4)}-10-31`;
  return [
    { number: 1, startsOn: start, endsOn: split },
    { number: 2, startsOn: addDays(split, 1), endsOn: ACTIVE_SEMESTER.endsOn },
  ];
}

function myLessonsOn(date: IsoDate) {
  const weekday = isoWeekday(date);
  const parity = parityOn(date);
  return TEMPLATE_LESSONS.filter(
    (l) =>
      l.group.id === STUDENT.groupId &&
      l.weekday === weekday &&
      (l.parity === 'BOTH' || l.parity === parity) &&
      (l.subgroup === 0 || l.subgroup === MY_SUBGROUP),
  );
}

function seedGradebooks(asOf: IsoDate): MockGradebook[] {
  const byDiscipline = new Map<Uuid, MockGradebook>();
  for (let date = ACTIVE_SEMESTER.startsOn; compareIsoDates(date, asOf) <= 0; date = addDays(date, 1)) {
    if (!isStudyDay(date)) continue;
    for (const lesson of myLessonsOn(date)) {
      const discipline = lesson.discipline;
      let book = byDiscipline.get(discipline.id);
      if (!book) {
        book = { id: mockId('student-gradebook', discipline.shortName), discipline, columns: [] };
        byDiscipline.set(discipline.id, book);
      }
      const key = `${discipline.id}|${date}|${lesson.pair}`;
      const roll = chance(key);
      const grade = roll < 0.45 ? null : roll < 0.62 ? 5 : roll < 0.8 ? 4 : roll < 0.92 ? 3 : 2;
      const absent = grade === null && chance(`${key}/absent`) < 0.18;
      const index = book.columns.length;
      book.columns.push({
        id: mockId('student-column', key),
        kind: lesson.lessonKind === 'LAB' ? 'LAB' : 'LESSON',
        date,
        pair: lesson.pair,
        subgroupNumber: lesson.subgroup,
        lessonKind: lesson.lessonKind,
        title: null,
        shortTitle: null,
        countsInAverage: true,
        labelId: null,
        topic: null,
        cell:
          grade !== null
            ? { grade, markId: null, comment: index === 2 ? MOCK_PUBLIC_COMMENT : null, labelId: null, updatedAt: `${date}T12:00:00Z` }
            : absent
              ? { grade: null, markId: MOCK_MARK_ABSENT_ID, comment: null, labelId: null, updatedAt: `${date}T12:00:00Z` }
              : null,
        controlPeriod: null,
      });
    }
  }
  const books = [...byDiscipline.values()].sort((a, b) => a.discipline.name.localeCompare(b.discipline.name, 'uk'));
  // КП columns at the end of each period that has started
  books.forEach((book, bookIndex) => {
    for (const range of controlPeriodRanges()) {
      if (compareIsoDates(range.startsOn, asOf) > 0) continue;
      const overridden = bookIndex === 0 && range.number === 1;
      book.columns.push({
        id: mockId('student-kp', `${book.discipline.id}|${range.number}`),
        kind: 'CONTROL_PERIOD',
        date: compareIsoDates(range.endsOn, asOf) <= 0 ? range.endsOn : null,
        pair: null,
        subgroupNumber: 0,
        lessonKind: null,
        title: `КП${range.number}`,
        shortTitle: `КП${range.number}`,
        countsInAverage: false,
        labelId: null,
        topic: null,
        cell: overridden ? { grade: 4, markId: null, comment: null, labelId: null, updatedAt: `${range.endsOn}T12:00:00Z` } : null,
        controlPeriod: null,
      });
    }
  });
  for (const book of books) {
    for (const column of book.columns) {
      if (column.kind === 'CONTROL_PERIOD') column.controlPeriod = controlPeriodOf(book, column);
    }
  }
  return books;
}

const MARK_BY_ID = new Map(MARKS.map((m) => [m.id, m]));

/** The value a cell adds to averages: a grade, a ZERO/VALUE mark; null — it does not count. */
function cellValue(column: StudentColumnDto): number | null {
  if (!column.countsInAverage || column.kind === 'CONTROL_PERIOD' || !column.cell) return null;
  if (column.cell.grade !== null) return column.cell.grade;
  const mark = column.cell.markId ? MARK_BY_ID.get(column.cell.markId) : undefined;
  if (!mark || mark.averageMode === 'IGNORE') return null;
  return mark.averageMode === 'ZERO' ? 0 : (mark.numericValue ?? null);
}

const MIN_GRADES = 2;

function breakdownSources(book: MockGradebook, column: StudentColumnDto) {
  const number = Number(column.title?.replace('КП', '') ?? '0');
  const range = controlPeriodRanges().find((r) => r.number === number)!;
  const used: ExplainSourceDto[] = [];
  const skipped: ExplainSourceDto[] = [];
  const excluded: ExplainSourceDto[] = [];
  for (const source of book.columns) {
    if (source.kind === 'CONTROL_PERIOD' || !source.date) continue;
    const dto: ExplainSourceDto = {
      columnId: source.id,
      kind: source.kind,
      date: source.date,
      pair: source.pair,
      lessonKind: source.lessonKind,
      title: source.title,
      shortTitle: source.shortTitle,
      grade: source.cell?.grade ?? null,
      markId: source.cell?.markId ?? null,
      value: cellValue(source),
      note: null,
    };
    const inside = compareIsoDates(source.date, range.startsOn) >= 0 && compareIsoDates(source.date, range.endsOn) <= 0;
    if (!inside) {
      if (source.cell) excluded.push({ ...dto, note: 'OUTSIDE_PERIOD' });
      continue;
    }
    if (!source.cell) continue;
    if (dto.value !== null) used.push(dto);
    else skipped.push({ ...dto, note: source.cell.markId ? 'MARK_IGNORED' : 'NO_VALUE' });
  }
  return { range, used, skipped, excluded: excluded.slice(-3) };
}

function controlPeriodOf(book: MockGradebook, column: StudentColumnDto): StudentControlPeriodDto {
  const { range, used } = breakdownSources(book, column);
  const values = used.map((s) => s.value!);
  const average = values.length > 0 ? values.reduce((a, b) => a + b, 0) / values.length : null;
  const computed = average !== null && values.length >= MIN_GRADES ? Math.round(average) : null;
  const overridden = column.cell?.grade !== null && column.cell?.grade !== undefined;
  return {
    columnId: column.id,
    number: range.number,
    title: `КП${range.number}`,
    startsOn: range.startsOn,
    endsOn: range.endsOn,
    value: overridden ? column.cell!.grade : computed,
    status: overridden ? 'OVERRIDDEN' : values.length === 0 ? 'NO_GRADES' : computed === null ? 'TOO_FEW_GRADES' : 'COMPUTED',
    overridden,
    detached: false,
  };
}

function summaryOf(book: MockGradebook): StudentSummaryDto {
  const values = book.columns.map(cellValue).filter((v): v is number => v !== null);
  const periodsDone = book.columns.filter((c) => c.controlPeriod && c.controlPeriod.value !== null);
  return {
    average: values.length > 0 ? round2(values.reduce((a, b) => a + b, 0) / values.length) : null,
    gradedCount: values.length,
    twos: book.columns.filter((c) => c.cell?.grade !== null && c.cell?.grade !== undefined && c.cell.grade <= SCALE.unsatisfactoryMax).length,
    notCertified: book.columns.filter((c) => c.cell?.markId === MARK_NOT_CERTIFIED_ID).length,
    lastControlPeriod: periodsDone.at(-1)?.controlPeriod?.value ?? null,
  };
}

const gradebooks = createMockStore<{ asOf: IsoDate; books: MockGradebook[] } | null>(() => null);

function books(): { asOf: IsoDate; books: MockGradebook[] } {
  const asOf = minDate(todayInKyiv(), ACTIVE_SEMESTER.endsOn);
  const current = gradebooks.get();
  if (current && current.asOf === asOf) return current;
  const created = { asOf, books: seedGradebooks(asOf) };
  gradebooks.set(created);
  return created;
}

const minDate = (a: IsoDate, b: IsoDate) => (compareIsoDates(a, b) <= 0 ? a : b);

function semesterDto() {
  const { id, name, startsOn, endsOn, active } = ACTIVE_SEMESTER;
  return { id, name, startsOn, endsOn, active };
}

function semesterProblem(url: URL): Response | null {
  const semesterId = url.searchParams.get('semesterId');
  return semesterId && semesterId !== ACTIVE_SEMESTER.id ? notFound('Семестр не знайдено.') : null;
}

function disciplineGrades(book: MockGradebook): DisciplineGradesDto {
  return {
    gradebookId: book.id,
    discipline: book.discipline,
    group: { id: STUDENT.groupId, code: STUDENT.groupCode },
    scale: SCALE,
    memberFrom: null,
    memberTo: null,
    summary: summaryOf(book),
    controlPeriods: book.columns.flatMap((c) => (c.controlPeriod ? [c.controlPeriod] : [])),
  };
}

function gradebookDto(book: MockGradebook): StudentGradebookDto {
  return {
    gradebookId: book.id,
    semesterId: ACTIVE_SEMESTER.id,
    discipline: book.discipline,
    groupId: STUDENT.groupId,
    scale: SCALE,
    summary: summaryOf(book),
    columns: book.columns,
    marks: MARKS,
    labels: [],
    studentLabels: [],
  };
}

function formula(values: number[], average: number, result: number | null): string {
  const sum = values.join(' + ');
  const avg = average.toFixed(2).replace('.', ',');
  return `(${sum}) / ${values.length} = ${avg}${result !== null ? ` → ${result}` : ''}`;
}

function explain(book: MockGradebook, column: StudentColumnDto): StudentExplainDto {
  const mark = column.cell?.markId ? (MARK_BY_ID.get(column.cell.markId) ?? null) : null;
  if (column.kind !== 'CONTROL_PERIOD') {
    const value = cellValue(column);
    const counting = !column.cell
      ? 'EMPTY'
      : !column.countsInAverage
        ? 'COLUMN_NOT_COUNTED'
        : value !== null
          ? 'COUNTED'
          : column.cell.markId
            ? 'MARK_IGNORED'
            : 'NO_VALUE';
    return { gradebookId: book.id, scale: SCALE, column, mark, counting, countedValue: value, controlPeriod: null };
  }
  const { range, used, skipped, excluded } = breakdownSources(book, column);
  const period = column.controlPeriod!;
  const values = used.map((s) => s.value!);
  const average = values.length > 0 ? round2(values.reduce((a, b) => a + b, 0) / values.length) : null;
  const computed = average !== null && values.length >= MIN_GRADES ? Math.round(average) : null;
  return {
    gradebookId: book.id,
    scale: SCALE,
    column,
    mark,
    counting: 'CONTROL_PERIOD',
    countedValue: null,
    controlPeriod: {
      number: range.number,
      title: period.title,
      startsOn: range.startsOn,
      endsOn: range.endsOn,
      detached: false,
      mode: 'PERIOD_AUTO',
      includeKinds: ['LESSON', 'LAB', 'MODULE', 'CONTROL'],
      rounding: 'HALF_UP',
      decimals: 0,
      minGrades: MIN_GRADES,
      status: period.status,
      value: period.value,
      computed,
      average,
      overridden: period.overridden,
      overrideReason: period.overridden ? MOCK_OVERRIDE_REASON : null,
      formula: average !== null ? formula(values, average, computed) : null,
      used,
      skipped,
      excluded,
    },
  };
}

// ───────────────────────── Absences ─────────────────────────

const hours = (items: readonly StudentAbsenceDto[]): StudentHoursDto => {
  const total = items.reduce((sum, a) => sum + a.hours, 0);
  const excused = items.filter((a) => a.excused).reduce((sum, a) => sum + a.hours, 0);
  return { hours: total, excusedHours: excused, unexcusedHours: total - excused, pairs: items.length };
};

/** The curator's demo excuse: a medical note over the first absence day. */
function absencesDto(): StudentAbsencesDto {
  const { books: list, asOf } = books();
  const raw: StudentAbsenceDto[] = [];
  for (const book of list) {
    for (const column of book.columns) {
      if (column.cell?.markId === MOCK_MARK_ABSENT_ID && column.date && column.pair !== null) {
        raw.push({ date: column.date, pair: column.pair, disciplineId: book.discipline.id, hours: HOURS_PER_PAIR, excused: false, excusedBy: null });
      }
    }
  }
  raw.sort((a, b) => compareIsoDates(b.date, a.date) || b.pair - a.pair);
  const excuseDay = raw.at(-1)?.date;
  const excuses = excuseDay ? [{ from: excuseDay, to: excuseDay, reason: 'MEDICAL' as const }] : [];
  const items = raw.map((a) => (a.date === excuseDay ? { ...a, excused: true, excusedBy: 'EXCUSE' as const } : a));
  const months = [...new Set(items.map((a) => a.date.slice(0, 7)))].sort();
  return {
    semester: semesterDto(),
    asOf,
    total: hours(items),
    byDiscipline: list
      .map((book) => ({ discipline: book.discipline, hours: hours(items.filter((a) => a.disciplineId === book.discipline.id)) }))
      .filter((row) => row.hours.pairs > 0)
      .sort((a, b) => b.hours.hours - a.hours.hours),
    byMonth: months.map((month) => ({ month, hours: hours(items.filter((a) => a.date.startsWith(month))) })),
    items,
    excuses,
  };
}

// ───────────────────────── Schedule ─────────────────────────

const seen = createMockStore<{ schedule: string | null; grades: string | null; absences: string | null }>(() => ({ schedule: null, grades: null, absences: null }));
const calendar = createMockStore<CalendarTokenStateDto & { token: string | null }>(() => ({ active: false, issuedAt: null, version: null, token: null }));

function studentLesson(lesson: LessonView, unseen: boolean): StudentLessonDto {
  const changed = lesson.kind !== 'REGULAR' && lesson.kind !== 'BLOCK';
  return {
    id: lesson.id,
    pair: lesson.pair,
    startsAt: lesson.startsAt,
    endsAt: lesson.endsAt,
    discipline: lesson.discipline,
    teacher: lesson.teacher,
    room: lesson.room,
    subgroup: lesson.subgroup,
    subgroupUnknown: false,
    parity: lesson.parity ?? null,
    kind: lesson.kind,
    online: lesson.online,
    original: lesson.original,
    reasonText: lesson.reasonText,
    changeId: lesson.changeId,
    changed,
    unseen: changed && unseen,
  };
}

function scheduleDto(from: IsoDate, to: IsoDate): StudentScheduleDto | null {
  const schedule = buildSchedule('GROUP', STUDENT.groupId, from, to, { overlay: publicOverlay(new Date()), periods: periods.all() });
  if (!schedule) return null;
  const seenAt = seen.get().schedule;
  const days: StudentDayDto[] = schedule.days.map((day) => ({
    date: day.date,
    weekday: day.weekday,
    weekdayLabel: day.weekdayLabel,
    parity: day.parity,
    studyDay: day.studyDay,
    note: day.note,
    group: { id: STUDENT.groupId, code: STUDENT.groupCode },
    lessons: day.lessons.filter((l) => l.subgroup === 0 || l.subgroup === MY_SUBGROUP).map((l) => studentLesson(l, seenAt === null)),
    practices: day.practices ?? [],
  }));
  return { from, to, seenAt, unseenChanges: days.flatMap((d) => d.lessons).filter((l) => l.unseen).length, days };
}

const tokenOf = (n: number) => `demo${n.toString(16).padStart(4, '0')}${'x'.repeat(28)}`;

function versionMatches(request: Request, version: number | null): boolean {
  const header = request.headers.get('If-Match');
  if (!header) return true;
  return header.replace(/"/g, '') === String(version);
}

export const handlers = [
  http.get(apiPath('/student/me/grades'), ({ request }) => {
    const problem = semesterProblem(new URL(request.url));
    if (problem) return problem;
    const { asOf, books: list } = books();
    return HttpResponse.json({ semester: semesterDto(), asOf, disciplines: list.map(disciplineGrades) });
  }),

  http.get(apiPath('/student/me/grades/:gradebookId'), ({ params }) => {
    const book = books().books.find((b) => b.id === params.gradebookId);
    return book ? HttpResponse.json(gradebookDto(book)) : notFound('Журнал не знайдено.');
  }),

  http.get(apiPath('/student/me/grades/:gradebookId/columns/:columnId/explain'), ({ params }) => {
    const book = books().books.find((b) => b.id === params.gradebookId);
    const column = book?.columns.find((c) => c.id === params.columnId);
    return book && column ? HttpResponse.json(explain(book, column)) : notFound('Оцінку не знайдено.');
  }),

  http.get(apiPath('/student/me/absences'), ({ request }) => semesterProblem(new URL(request.url)) ?? HttpResponse.json(absencesDto())),

  http.get(apiPath('/student/me/schedule'), ({ request }) => {
    const url = new URL(request.url);
    const from = url.searchParams.get('from');
    const to = url.searchParams.get('to') ?? (from ? addDays(from, 6) : null);
    if (!from || !to || !isIsoDate(from) || !isIsoDate(to)) return badRequest('Вкажіть дати.', [{ field: 'from', message: 'Формат РРРР-ММ-ДД' }]);
    if (compareIsoDates(to, from) < 0) return badRequest('Перевірте дати.', [{ field: 'to', message: 'Кінцева дата не може бути раніше початкової' }]);
    if (compareIsoDates(addDays(from, MAX_DAYS), to) <= 0) {
      return badRequest('Перевірте дати.', [{ field: 'to', message: `Можна запитати не більше ${MAX_DAYS} днів за раз` }]);
    }
    const schedule = scheduleDto(from, to);
    return schedule ? HttpResponse.json(schedule) : notFound('Групу не знайдено.');
  }),

  http.post(apiPath('/student/me/seen/:area'), ({ params }) => {
    const area = String(params.area);
    if (area !== 'schedule' && area !== 'grades' && area !== 'absences') return notFound(`Невідомий розділ кабінету «${area}».`);
    const at = new Date().toISOString();
    seen.set({ ...seen.get(), [area]: at });
    return HttpResponse.json({ area: area.toUpperCase(), seenAt: at, version: 1 });
  }),

  http.get(apiPath('/student/me/calendar-token'), () => {
    const { active, issuedAt, version } = calendar.get();
    return HttpResponse.json({ active, issuedAt, version } satisfies CalendarTokenStateDto);
  }),

  http.post(apiPath('/student/me/calendar-token'), ({ request }) => {
    const current = calendar.get();
    if (!versionMatches(request, current.version)) return conflict('Адресу календаря щойно змінили на іншому пристрої. Оновіть сторінку.');
    const version = (current.version ?? 0) + 1;
    const token = tokenOf(version);
    const issuedAt = new Date().toISOString();
    calendar.set({ active: true, issuedAt, version, token });
    return HttpResponse.json({ token, path: `/api/public/ics/${token}.ics`, issuedAt, version });
  }),

  http.delete(apiPath('/student/me/calendar-token'), ({ request }) => {
    const current = calendar.get();
    if (!versionMatches(request, current.version)) return conflict('Адресу календаря щойно змінили на іншому пристрої. Оновіть сторінку.');
    calendar.set({ active: false, issuedAt: null, version: null, token: null });
    return new HttpResponse(null, { status: 204 });
  }),
];
