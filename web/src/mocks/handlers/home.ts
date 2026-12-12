/**
 * Домашні сторінки ролей (ROADMAP 3-6b): `GET /api/me/home`, `GET /api/student/me/home`,
 * `GET /api/admin/journal/overview?date`. Дані — з того самого мок-розкладу коледжу з опублікованими замінами
 * (`lessonsOn` + `publicOverlay`), правила — як у core (`HomeRules`, `JournalOverviewService`):
 *
 * - пара викладача — його пари дня (потік — одна пара), заміна — пара з видом, відмінним від REGULAR і BLOCK;
 * - «без відмітки» — пара, що вже скінчилася, а колонка журналу порожня; у моку порожня детерміновано кожна
 *   ~15-та пара коледжу (хеш id пари) і друга пара демо-викладача;
 * - пари майбутнього не заповнені, але й «без відмітки» ще не рахуються.
 *
 * Студентів не називаємо: лише лічильники, як і в core.
 */
import { http, HttpResponse } from 'msw';
import type { CuratedGroupHomeDto, JournalOverviewDto, LastDayDto, NextPairDto, StaffHomeDto, StudentHomeDto, UnmarkedPairDto } from '@/api/home';
import type { IsoDate, LessonView } from '@/api/types';
import { DEV_ROLES } from '@/auth/devUser';
import { addDays, compareIsoDates, isIsoDate, isWeekend, kyivClock, timeToMinutes } from '@/lib/date';
import { lessonsOn } from '../fixtures';
import { mockId } from '../ids';
import { apiPath, badRequest } from '../kit';
import { mockCuratedGroups } from './curator';
import { demoGradebookId } from './gradebook';
import { mockNow } from './meta';
import { KRENTSIN, publicOverlay } from './public';

const CHANGED_KINDS = new Set(['SUBSTITUTED', 'CANCELLED', 'ADDITIONAL', 'MOVED', 'ROOM_CHANGED']);
const UNMARKED_EVERY = 15;
const WEEK_DAYS = 7;
const UNMARKED_LIMIT = 50;
const GROUP_LIMIT = 5;

/** Пари дати з опублікованими замінами, як їх бачить публічний розклад. */
function dayLessons(date: IsoDate, now: Date): LessonView[] {
  return publicOverlay(now)(date, lessonsOn(date));
}

function hash(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/** Пара скінчилася на момент `now` (день у минулому — так; у майбутньому — ні). */
function isOver(lesson: LessonView, date: IsoDate, now: Date): boolean {
  const clock = kyivClock(now);
  const order = compareIsoDates(date, clock.date);
  if (order < 0) return true;
  if (order > 0 || !lesson.endsAt) return false;
  return clock.minutes >= timeToMinutes(lesson.endsAt);
}

/** Чи порожня колонка журналу цієї пари (детерміновано). */
function leftEmpty(lesson: LessonView): boolean {
  if (lesson.teacher?.id === KRENTSIN.id) return lesson.pair === 2;
  return hash(lesson.id) % UNMARKED_EVERY === 0;
}

function columnsOf(lessons: readonly LessonView[]): LessonView[] {
  return lessons.filter((lesson) => lesson.kind !== 'CANCELLED' && lesson.kind !== 'BLOCK');
}

function gradebookIdOf(lesson: LessonView): string {
  if (lesson.group.code === '4КІ1') {
    try {
      return demoGradebookId(lesson.discipline.shortName);
    } catch {
      // у демо-журналах 4КІ1 не всі дисципліни розкладу
    }
  }
  return mockId('gradebook', `${lesson.group.id}:${lesson.discipline.id}`);
}

function fill(date: IsoDate, now: Date): { pairs: number; filled: number; byGroup: Map<string, { code: string; pairs: number; filled: number }> } {
  const byGroup = new Map<string, { code: string; pairs: number; filled: number }>();
  let pairs = 0;
  let filled = 0;
  for (const lesson of columnsOf(dayLessons(date, now))) {
    const row = byGroup.get(lesson.group.id) ?? { code: lesson.group.code, pairs: 0, filled: 0 };
    row.pairs++;
    pairs++;
    if (isOver(lesson, date, now) && !leftEmpty(lesson)) {
      row.filled++;
      filled++;
    }
    byGroup.set(lesson.group.id, row);
  }
  return { pairs, filled, byGroup };
}

export function mockJournalOverview(date: IsoDate, now: Date): JournalOverviewDto {
  const day = fill(date, now);
  // сім днів до дати, як у core: сьогоднішні пари, що ще попереду, не тягнуть відсоток униз
  const weekFrom = addDays(date, -WEEK_DAYS);
  const weekTo = addDays(date, -1);
  let weekPairs = 0;
  let weekFilled = 0;
  const groups = new Map<string, { code: string; pairs: number; filled: number }>();
  for (let d = weekFrom; compareIsoDates(d, weekTo) <= 0; d = addDays(d, 1)) {
    const f = fill(d, now);
    weekPairs += f.pairs;
    weekFilled += f.filled;
    for (const [id, row] of f.byGroup) {
      const sum = groups.get(id) ?? { code: row.code, pairs: 0, filled: 0 };
      sum.pairs += row.pairs;
      sum.filled += row.filled;
      groups.set(id, sum);
    }
  }
  const over = columnsOf(dayLessons(date, now))
    .filter((lesson) => isOver(lesson, date, now) && leftEmpty(lesson))
    .sort((a, b) => a.pair - b.pair || a.group.code.localeCompare(b.group.code, 'uk') || a.subgroup - b.subgroup);
  const unmarked: UnmarkedPairDto[] = over.slice(0, UNMARKED_LIMIT).map((lesson) => ({
    columnId: mockId('journal-column', lesson.id),
    gradebookId: gradebookIdOf(lesson),
    pair: lesson.pair,
    startsAt: lesson.startsAt,
    endsAt: lesson.endsAt,
    group: { id: lesson.group.id, label: lesson.group.code },
    discipline: { id: lesson.discipline.id, label: lesson.discipline.shortName },
    teacher: lesson.teacher ? { id: lesson.teacher.id, label: lesson.teacher.shortName } : null,
    subgroup: lesson.subgroup,
    fromChange: lesson.changeId !== null,
  }));
  const lowestGroups = [...groups.entries()]
    .filter(([, row]) => row.pairs > 0 && row.filled < row.pairs)
    .sort(([, a], [, b]) => a.filled / a.pairs - b.filled / b.pairs || b.pairs - a.pairs)
    .slice(0, GROUP_LIMIT)
    .map(([id, row]) => ({ group: { id, label: row.code }, pairs: row.pairs, filledPairs: row.filled }));
  return {
    date,
    day: { from: date, to: date, pairs: day.pairs, filledPairs: day.filled },
    week: { from: weekFrom, to: weekTo, pairs: weekPairs, filledPairs: weekFilled },
    unmarkedTotal: over.length,
    unmarked,
    lowestGroups,
  };
}

function next(held: readonly LessonView[], minutes: number): NextPairDto | null {
  const first = held.filter((l) => l.endsAt && minutes < timeToMinutes(l.endsAt)).sort((a, b) => a.pair - b.pair)[0];
  if (!first) return null;
  const groups = [...new Set(held.filter((l) => l.pair === first.pair).map((l) => l.group.code))].sort((a, b) => a.localeCompare(b, 'uk'));
  return {
    pair: first.pair,
    startsAt: first.startsAt,
    endsAt: first.endsAt,
    ongoing: first.startsAt !== null && minutes >= timeToMinutes(first.startsAt),
    discipline: first.discipline.shortName,
    groups,
    room: first.room?.name ?? null,
  };
}

export function mockStaffHome(now: Date): StaffHomeDto {
  const clock = kyivClock(now);
  const today = clock.date;
  // диспетчер без ролі викладача — без привʼязаного викладача; порожні ролі (Vitest) — демо-викладач, як у curator.ts
  if (DEV_ROLES.length > 0 && !DEV_ROLES.includes('TEACHER')) return { date: today, teacher: null, curator: [] };
  const mine = (date: IsoDate) => dayLessons(date, now).filter((lesson) => lesson.teacher?.id === KRENTSIN.id);
  const lessons = mine(today);
  const held = lessons.filter((lesson) => lesson.kind !== 'CANCELLED');
  const unmarked = new Set(held.filter((lesson) => isOver(lesson, today, now) && leftEmpty(lesson)).map((lesson) => lesson.pair)).size;
  let lastDay: LastDayDto | null = null;
  for (let back = 1; back <= WEEK_DAYS; back++) {
    const date = addDays(today, -back);
    const columns = columnsOf(mine(date));
    if (columns.length > 0) {
      lastDay = { date, pairs: columns.length, filledPairs: columns.filter((lesson) => !leftEmpty(lesson)).length };
      break;
    }
  }
  const curator: CuratedGroupHomeDto[] = mockCuratedGroups().map((group) =>
    isWeekend(today)
      ? { groupId: group.id, code: group.code, absentStudents: 0, absentHours: 0, unexcusedStudents: 0 }
      : { groupId: group.id, code: group.code, absentStudents: 2, absentHours: 4, unexcusedStudents: 1 },
  );
  return {
    date: today,
    teacher: {
      teacherId: KRENTSIN.id,
      pairs: new Set(held.map((lesson) => lesson.pair)).size,
      changes: lessons.filter((lesson) => CHANGED_KINDS.has(lesson.kind)).length,
      unmarked,
      next: next(held, clock.minutes),
      lastDay,
    },
    curator,
  };
}

export function mockStudentHome(now: Date): StudentHomeDto {
  const today = kyivClock(now).date;
  const lessons = dayLessons(today, now).filter((lesson) => lesson.group.code === '4КІ1' && lesson.subgroup !== 2);
  const held = lessons.filter((lesson) => lesson.kind !== 'CANCELLED');
  const starts = held.map((l) => l.startsAt).filter((t): t is string => t !== null).sort();
  const ends = held.map((l) => l.endsAt).filter((t): t is string => t !== null).sort();
  return {
    date: today,
    studyDay: held.length > 0,
    pairs: new Set(held.map((lesson) => lesson.pair)).size,
    changes: lessons.filter((lesson) => CHANGED_KINDS.has(lesson.kind)).length,
    unseenChanges: 0,
    firstStartsAt: starts[0] ?? null,
    lastEndsAt: ends[ends.length - 1] ?? null,
    absences: { from: '2026-09-01', to: today, hours: 24, unexcusedHours: 22, level: 'WARN', warnHours: 20, criticalHours: 40 },
  };
}

export const handlers = [
  http.get(apiPath('/me/home'), () => HttpResponse.json(mockStaffHome(mockNow()))),
  http.get(apiPath('/student/me/home'), () => HttpResponse.json(mockStudentHome(mockNow()))),
  http.get(apiPath('/admin/journal/overview'), ({ request }) => {
    const now = mockNow();
    const raw = new URL(request.url).searchParams.get('date');
    if (raw !== null && !isIsoDate(raw)) return badRequest('Некоректна дата', [{ field: 'date', message: 'Дата у форматі РРРР-ММ-ДД' }]);
    return HttpResponse.json(mockJournalOverview(raw ?? kyivClock(now).date, now));
  }),
];
