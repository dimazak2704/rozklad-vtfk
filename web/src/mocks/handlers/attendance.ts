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
  JournalNowLessonDto,
  JournalNowPairDto,
  JournalNowStudentDto,
  JournalTodayDto,
  JournalTodayPairDto,
} from '@/api/attendance';
import type { GradebookColumnDto, GradebookDto, GradebookMarkDto, GradebookStudentDto, GradebookSummaryDto, IsoDate, MeDto, Uuid } from '@/api/types';
import { addDays, compareIsoDates, kyivClock, timeToMinutes } from '@/lib/date';
import { ACTIVE_SEMESTER } from '../fixtures';
import { apiPath, notFound, problem } from '../kit';
import { handlers as gradebookHandlers } from './gradebook';
import { handlers as meHandlers } from './me';
import { mockNow } from './meta';

/** Наступну пару шукаємо на два тижні вперед (канікули, практика). */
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

/** Мої пари дати, за номером пари. */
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
  return [...slots.values()].sort((a, b) => a.number - b.number);
}

function lessonOf({ source, column }: PairSlot['items'][number]): JournalNowLessonDto {
  return {
    gradebookId: source.summary.id,
    columnId: column.id,
    group: source.summary.group,
    subgroupNumber: column.subgroupNumber,
    role: source.summary.role === 'SUBSTITUTE' ? 'SUBSTITUTE' : 'OWNER',
    writable: column.writable,
    readOnlyReason: column.readOnlyReason,
    revision: source.detail.revision,
  };
}

function studentsOf(slot: PairSlot): JournalNowStudentDto[] {
  const rows: JournalNowStudentDto[] = [];
  for (const { source, column } of slot.items) {
    const entries = new Map(source.detail.entries.filter((e) => e.columnId === column.id).map((e) => [e.studentId, e]));
    for (const student of source.detail.students) {
      if (!isMemberOn(student, slot.date)) continue;
      const subgroup = subgroupOn(student, slot.date);
      if (column.subgroupNumber > 0 && subgroup !== column.subgroupNumber) continue;
      rows.push({
        student: student.student,
        gradebookId: source.summary.id,
        columnId: column.id,
        group: source.summary.group,
        subgroupNumber: subgroup,
        position: student.position,
        entry: entries.get(student.student.id) ?? null,
      });
    }
  }
  return rows.sort((a, b) => a.group.code.localeCompare(b.group.code, 'uk') || a.position - b.position);
}

function marksOf(slot: PairSlot): GradebookMarkDto[] {
  const marks = new Map<Uuid, GradebookMarkDto>();
  for (const { source } of slot.items) for (const mark of source.detail.marks) if (!marks.has(mark.id)) marks.set(mark.id, mark);
  return [...marks.values()].sort((a, b) => a.position - b.position);
}

function toPair(slot: PairSlot): JournalNowPairDto {
  const first = slot.items[0] as PairSlot['items'][number];
  return {
    date: slot.date,
    number: slot.number,
    startsAt: slot.startsAt,
    endsAt: slot.endsAt,
    discipline: first.source.summary.discipline,
    lessonKind: first.column.lesson?.lessonKind ?? null,
    lessons: slot.items.map(lessonOf),
    students: studentsOf(slot),
    marks: marksOf(slot),
  };
}

/**
 * Поточна пара (почалася й не скінчилась), інакше найближча попереду; з `columnId` — пара цього стовпця, якщо
 * це моя пара (інакше null → 404).
 */
export function buildNow(sources: readonly NowSource[], now: Date, teacherId: Uuid, columnId: Uuid | null): JournalNowDto | null {
  const clock = kyivClock(now);
  const serverTime = now.toISOString();
  if (columnId) {
    for (const source of sources) {
      const column = source.detail.columns.find((c) => c.id === columnId);
      if (!column || !isMyLesson(source, column, teacherId)) continue;
      const slot = pairsOn(sources, column.date, teacherId).find((s) => s.number === column.pair);
      if (!slot) return null;
      const started = compareIsoDates(slot.date, clock.date) < 0 || (slot.date === clock.date && clock.minutes >= timeToMinutes(slot.startsAt));
      return { state: started ? 'CURRENT' : 'NEXT', serverTime, pair: toPair(slot) };
    }
    return null;
  }
  for (let offset = 0; offset <= LOOKAHEAD_DAYS; offset += 1) {
    const date = addDays(clock.date, offset);
    for (const slot of pairsOn(sources, date, teacherId)) {
      if (offset === 0 && timeToMinutes(slot.endsAt) <= clock.minutes) continue;
      const current = offset === 0 && timeToMinutes(slot.startsAt) <= clock.minutes;
      return { state: current ? 'CURRENT' : 'NEXT', serverTime, pair: toPair(slot) };
    }
  }
  return { state: 'NONE', serverTime, pair: null };
}

/** Мої пари дати з кількістю студентів і пропусків. */
export function buildToday(sources: readonly NowSource[], now: Date, teacherId: Uuid): JournalTodayDto {
  const date = kyivClock(now).date;
  const pairs = pairsOn(sources, date, teacherId).map((slot): JournalTodayPairDto => {
    const pair = toPair(slot);
    const absenceIds = new Set(pair.marks.filter((m) => m.absence).map((m) => m.id));
    return {
      number: pair.number,
      startsAt: pair.startsAt,
      endsAt: pair.endsAt,
      discipline: pair.discipline,
      lessons: pair.lessons,
      studentCount: pair.students.length,
      absentCount: pair.students.filter((s) => s.entry?.markId != null && absenceIds.has(s.entry.markId)).length,
    };
  });
  return { date, pairs };
}

// ───────────────────────── Читання журналів мока ─────────────────────────

async function call<T>(handlers: RequestHandler[], origin: string, path: string, request: Request): Promise<{ ok: true; body: T } | { ok: false; response: Response }> {
  const inner = new Request(`${origin}${apiPath(path)}`, { headers: { Authorization: request.headers.get('Authorization') ?? '' } });
  const response = await getResponse(handlers, inner);
  if (!response) throw new Error(`Мок журналу не відповів на ${path}`);
  if (!response.ok) return { ok: false, response };
  return { ok: true, body: (await response.json()) as T };
}

/** Мої журнали семестру (OWNER, SUBSTITUTE) з усім вмістом, як їх бачить веб. */
async function loadSources(request: Request): Promise<{ sources: NowSource[]; teacherId: Uuid } | Response> {
  const origin = new URL(request.url).origin;
  const me = await call<MeDto>(meHandlers, origin, '/me', request);
  if (!me.ok) return me.response;
  const teacherId = me.body.teacher?.id;
  if (!teacherId) return problem({ status: 422, code: 'teacher-not-linked', detail: 'Ваш обліковий запис ще не повʼязаний з викладачем.' });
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
    const columnId = new URL(request.url).searchParams.get('columnId');
    const now = buildNow(loaded.sources, mockNow(), loaded.teacherId, columnId || null);
    if (!now) return notFound('Цієї пари немає серед ваших пар.');
    return HttpResponse.json(now);
  }),

  http.get(apiPath('/me/journal/today'), async ({ request }) => {
    const loaded = await loadSources(request);
    if (loaded instanceof Response) return loaded;
    return HttpResponse.json(buildToday(loaded.sources, mockNow(), loaded.teacherId));
  }),
];
