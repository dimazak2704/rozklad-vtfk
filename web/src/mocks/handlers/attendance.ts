/**
 * Мок-API відмітки присутності (ROADMAP 1-2a / 1-2b): `GET /me/journal/now` і `GET /me/journal/today` будуються з
 * мок-журналів (handlers/gradebook.ts) так, як це робить core: мої журнали (OWNER, SUBSTITUTE), стовпці LESSON
 * дня, які веду я, згруповані за парою; студенти — ті, хто в групі на дату пари й у підгрупі стовпця.
 *
 * Журнали читаються тими самими запитами, що й у вебі (через `getResponse` з обробниками журналу), тож мок пари
 * завжди збігається з моком журналу: записи йдуть звичайним пакетом `…/entries/batch` і видні в обох.
 */
import { getResponse, http, HttpResponse, type RequestHandler } from 'msw';
import type {
  JournalNowDto,
  JournalTodayDto,
  NowLessonDto,
  NowPairDto,
  NowPairState,
  NowStudentDto,
  TodayPairDto,
} from '@/api/attendance';
import type {
  GradebookColumnDto,
  GradebookDto,
  GradebookMarkDto,
  GradebookStudentDto,
  GradebookSummaryDto,
  IsoDate,
  MeDto,
  Uuid,
} from '@/api/types';
import { addDays, compareIsoDates, kyivClock, timeToMinutes } from '@/lib/date';
import { ACTIVE_SEMESTER } from '../fixtures';
import { apiPath, notFound } from '../kit';
import { handlers as gradebookHandlers } from './gradebook';
import { handlers as meHandlers } from './me';
import { mockNow } from './meta';

/** Наступну пару шукаємо на два тижні вперед (канікули, практика), як NowService.LOOKAHEAD_DAYS. */
const LOOKAHEAD_DAYS = 14;

/** Журнал разом з його рядком списку (роль). */
export interface NowSource {
  summary: GradebookSummaryDto;
  detail: GradebookDto;
}

interface PairSlot {
  date: IsoDate;
  number: number;
  startsAt: string;
  endsAt: string;
  items: Array<{ source: NowSource; column: GradebookColumnDto }>;
}

function isMemberOn(student: GradebookStudentDto, date: IsoDate): boolean {
  return student.memberships.some((m) => compareIsoDates(m.from, date) <= 0 && (m.to === null || compareIsoDates(date, m.to) <= 0));
}

function subgroupOn(student: GradebookStudentDto, date: IsoDate): number | null {
  const span = student.subgroups.find((s) => compareIsoDates(s.validFrom, date) <= 0 && (s.validTo === null || compareIsoDates(date, s.validTo) <= 0));
  return span?.number ?? null;
}

/** Стовпець пари, яку веду я: власний журнал без заміни іншим викладачем або моя заміна. */
function isMyLesson(source: NowSource, column: GradebookColumnDto, teacherId: Uuid): boolean {
  if (column.kind !== 'LESSON' || column.state !== 'ACTIVE' || column.pair === null || !column.startsAt || !column.endsAt) return false;
  return column.lesson?.teacher?.id === teacherId && (source.summary.role === 'OWNER' || source.summary.role === 'SUBSTITUTE');
}

/** Мої пари дати, за номером пари; стовпці пари — за кодом групи, далі підгрупою. */
export function pairsOn(sources: readonly NowSource[], date: IsoDate, teacherId: Uuid): PairSlot[] {
  const slots = new Map<number, PairSlot>();
  for (const source of sources) {
    for (const column of source.detail.columns) {
      if (column.date !== date || !isMyLesson(source, column, teacherId)) continue;
      const number = column.pair as number;
      const slot = slots.get(number) ?? { date, number, startsAt: column.startsAt as string, endsAt: column.endsAt as string, items: [] };
      slot.items.push({ source, column });
      slots.set(number, slot);
    }
  }
  for (const slot of slots.values()) {
    slot.items.sort((a, b) => a.source.summary.group.code.localeCompare(b.source.summary.group.code, 'uk') || a.column.subgroupNumber - b.column.subgroupNumber);
  }
  return [...slots.values()].sort((a, b) => a.number - b.number);
}

/** Стан пари щодо моменту (PairClock): минула, іде, перша попереду, пізніша. */
function statesOf(slots: readonly PairSlot[], today: IsoDate, minutes: number): NowPairState[] {
  let nextSeen = false;
  return slots.map((slot) => {
    const order = compareIsoDates(slot.date, today);
    let state: NowPairState;
    if (order < 0) state = 'PAST';
    else if (order > 0 || minutes < timeToMinutes(slot.startsAt)) state = 'NEXT';
    else state = minutes >= timeToMinutes(slot.endsAt) ? 'PAST' : 'CURRENT';
    if (state === 'NEXT') {
      if (nextSeen) state = 'LATER';
      nextSeen = true;
    }
    return state;
  });
}

function lessonOf({ source, column }: PairSlot['items'][number]): NowLessonDto {
  return {
    gradebookId: source.summary.id,
    columnId: column.id,
    group: source.summary.group,
    discipline: source.summary.discipline,
    subgroupNumber: column.subgroupNumber,
    role: source.summary.role,
    lessonKind: column.lesson?.lessonKind ?? null,
    online: column.lesson?.online ?? false,
    topic: source.detail.log.find((entry) => entry.columnId === column.id)?.topic ?? null,
    writable: column.writable,
    readOnlyReason: column.readOnlyReason,
    revision: source.detail.revision,
    columnVersion: column.version,
    entryCount: source.detail.entries.filter((e) => e.columnId === column.id).length,
  };
}

/** Студенти всіх стовпців пари: ті, хто в групі на дату й у підгрупі стовпця; за кодом групи, далі номером у журналі. */
function studentsOf(slot: PairSlot): NowStudentDto[] {
  const rows: NowStudentDto[] = [];
  for (const { source, column } of slot.items) {
    const entries = new Map(source.detail.entries.filter((e) => e.columnId === column.id).map((e) => [e.studentId, e]));
    for (const student of source.detail.students) {
      if (!isMemberOn(student, slot.date)) continue;
      if (column.subgroupNumber !== 0 && subgroupOn(student, slot.date) !== column.subgroupNumber) continue;
      rows.push({
        student: student.student,
        gradebookId: source.summary.id,
        columnId: column.id,
        group: source.summary.group,
        subgroupNumber: subgroupOn(student, slot.date),
        position: student.position,
        entry: entries.get(student.student.id) ?? null,
      });
    }
  }
  return rows.sort((a, b) => a.group.code.localeCompare(b.group.code, 'uk') || a.position - b.position);
}

/**
 * Позначки пари: ті, що я можу ставити (коледжу, далі свої), потім чужі позначки, які тримають клітинки списку
 * (`foreign`: показати, не пропонувати), як у NowService.
 */
function marksOf(sources: readonly NowSource[], slot: PairSlot, students: readonly NowStudentDto[]): GradebookMarkDto[] {
  const own = new Map<Uuid, GradebookMarkDto>();
  for (const source of sources) for (const mark of source.detail.marks) if (!mark.foreign && !own.has(mark.id)) own.set(mark.id, mark);
  const scopeOrder = (mark: GradebookMarkDto) => (mark.scope === 'COLLEGE' ? 0 : 1);
  const list = [...own.values()].sort((a, b) => scopeOrder(a) - scopeOrder(b) || a.position - b.position);
  const all = new Map(slot.items.flatMap(({ source }) => source.detail.marks.map((mark) => [mark.id, mark] as const)));
  for (const row of students) {
    const id = row.entry?.markId;
    if (!id || own.has(id) || list.some((mark) => mark.id === id)) continue;
    const mark = all.get(id);
    if (mark) list.push({ ...mark, foreign: true });
  }
  return list;
}

function toPair(sources: readonly NowSource[], slot: PairSlot, state: NowPairState): NowPairDto {
  const first = slot.items[0] as PairSlot['items'][number];
  const students = studentsOf(slot);
  return {
    date: slot.date,
    number: slot.number,
    startsAt: slot.startsAt,
    endsAt: slot.endsAt,
    state,
    discipline: first.source.summary.discipline,
    lessonKind: first.column.lesson?.lessonKind ?? null,
    lessons: slot.items.map(lessonOf),
    students,
    marks: marksOf(sources, slot, students),
  };
}

/**
 * Поточна пара (почалася й не скінчилась), інакше найближча попереду; з `columnId` — пара цього стовпця, якщо
 * це моя пара (інакше null → 404): CURRENT, коли вона вже почалась (і минула теж), інакше NEXT.
 */
export function buildNow(sources: readonly NowSource[], now: Date, teacherId: Uuid, columnId: Uuid | null): JournalNowDto | null {
  const clock = kyivClock(now);
  const base = { serverTime: now.toISOString(), date: clock.date };
  if (columnId) {
    for (const source of sources) {
      const column = source.detail.columns.find((c) => c.id === columnId);
      if (!column || !isMyLesson(source, column, teacherId)) continue;
      const slots = pairsOn(sources, column.date, teacherId);
      const index = slots.findIndex((s) => s.number === column.pair);
      if (index < 0) return null;
      const state = statesOf(slots, clock.date, clock.minutes)[index] as NowPairState;
      const started = state === 'CURRENT' || state === 'PAST';
      return { ...base, state: started ? 'CURRENT' : 'NEXT', pair: toPair(sources, slots[index] as PairSlot, state) };
    }
    return null;
  }
  const slots: PairSlot[] = [];
  for (let offset = 0; offset <= LOOKAHEAD_DAYS; offset += 1) slots.push(...pairsOn(sources, addDays(clock.date, offset), teacherId));
  const states = statesOf(slots, clock.date, clock.minutes);
  const current = states.indexOf('CURRENT');
  const chosen = current >= 0 ? current : states.indexOf('NEXT');
  if (chosen < 0) return { ...base, state: 'NONE', pair: null };
  return { ...base, state: current >= 0 ? 'CURRENT' : 'NEXT', pair: toPair(sources, slots[chosen] as PairSlot, states[chosen] as NowPairState) };
}

/** Мої пари сьогодні; `attendanceTaken` — у кожному стовпці пари вже є клітинка. */
export function buildToday(sources: readonly NowSource[], now: Date, teacherId: Uuid): JournalTodayDto {
  const clock = kyivClock(now);
  const slots = pairsOn(sources, clock.date, teacherId);
  const states = statesOf(slots, clock.date, clock.minutes);
  const pairs = slots.map((slot, index): TodayPairDto => {
    const pair = toPair(sources, slot, states[index] as NowPairState);
    const absence = new Set(pair.marks.filter((mark) => mark.absence).map((mark) => mark.id));
    return {
      date: pair.date,
      number: pair.number,
      startsAt: pair.startsAt,
      endsAt: pair.endsAt,
      state: pair.state,
      discipline: pair.discipline,
      lessonKind: pair.lessonKind,
      lessons: pair.lessons,
      studentCount: pair.students.length,
      absentCount: pair.students.filter((row) => row.entry?.markId && absence.has(row.entry.markId)).length,
      attendanceTaken: pair.lessons.every((lesson) => lesson.entryCount > 0),
    };
  });
  return { serverTime: now.toISOString(), date: clock.date, pairs };
}

// ───────────────────────── Читання журналів мока ─────────────────────────

async function call<T>(handlers: RequestHandler[], origin: string, path: string, request: Request): Promise<{ ok: true; body: T } | { ok: false; response: Response }> {
  const inner = new Request(`${origin}${apiPath(path)}`, { headers: { Authorization: request.headers.get('Authorization') ?? '' } });
  const response = await getResponse(handlers, inner);
  if (!response) throw new Error(`Мок журналу не відповів на ${path}`);
  if (!response.ok) return { ok: false, response };
  return { ok: true, body: (await response.json()) as T };
}

/**
 * Мої журнали семестру (OWNER, SUBSTITUTE) з усім вмістом, як їх бачить веб. Обліковий запис без викладача пар не
 * має (`teacherId: null`), як у NowService.
 */
async function loadSources(request: Request): Promise<{ sources: NowSource[]; teacherId: Uuid | null } | Response> {
  const origin = new URL(request.url).origin;
  const me = await call<MeDto>(meHandlers, origin, '/me', request);
  if (!me.ok) return me.response;
  const teacherId = me.body.teacher?.id;
  if (!teacherId) return { sources: [], teacherId: null };
  const list = await call<GradebookSummaryDto[]>(gradebookHandlers, origin, `/me/journal/gradebooks?semesterId=${ACTIVE_SEMESTER.id}`, request);
  if (!list.ok) return list.response;
  const sources: NowSource[] = [];
  for (const summary of list.body) {
    if (summary.role !== 'OWNER' && summary.role !== 'SUBSTITUTE') continue;
    const detail = await call<GradebookDto>(gradebookHandlers, origin, `/me/journal/gradebooks/${summary.id}`, request);
    if (!detail.ok) return detail.response;
    sources.push({ summary, detail: detail.body });
  }
  return { sources, teacherId };
}

export const handlers = [
  http.get(apiPath('/me/journal/now'), async ({ request }) => {
    const loaded = await loadSources(request);
    if (loaded instanceof Response) return loaded;
    const columnId = new URL(request.url).searchParams.get('columnId') || null;
    const moment = mockNow();
    if (loaded.teacherId === null) {
      if (columnId) return notFound('Цієї пари немає серед ваших пар.');
      return HttpResponse.json({ state: 'NONE', serverTime: moment.toISOString(), date: kyivClock(moment).date, pair: null } satisfies JournalNowDto);
    }
    const now = buildNow(loaded.sources, moment, loaded.teacherId, columnId);
    if (!now) return notFound('Цієї пари немає серед ваших пар.');
    return HttpResponse.json(now);
  }),

  http.get(apiPath('/me/journal/today'), async ({ request }) => {
    const loaded = await loadSources(request);
    if (loaded instanceof Response) return loaded;
    const moment = mockNow();
    if (loaded.teacherId === null) return HttpResponse.json({ serverTime: moment.toISOString(), date: kyivClock(moment).date, pairs: [] } satisfies JournalTodayDto);
    return HttpResponse.json(buildToday(loaded.sources, moment, loaded.teacherId));
  }),
];
