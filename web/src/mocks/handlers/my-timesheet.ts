/**
 * «Мій табель» (ROADMAP D-04): `GET /api/me/reports/timesheet` і документ `POST /api/me/reports/teacher-timesheet`.
 * Пари — шаблон демо-викладача «Кренцін», розгорнутий на дати місяця з парністю й періодами календаря, як у
 * мок-обліку годин (handlers/accounting.ts); семестр рядка — рядок того самого мок-обліку. Правила — як у core
 * (`TeacherTimesheetBuilder`): рядок = група × дисципліна × підгрупа, «проведено» — пари, що вже минули.
 *
 * Назва файлу йде за абеткою перед `reports.ts`, тож цей обробник документа табеля спрацьовує раніше за загальний
 * `POST /me/reports/:kind` (у його мок-каталозі табеля немає).
 */
import { http, HttpResponse } from 'msw';
import type { CalendarPeriod, CalendarSemester } from '@/api/calendar';
import type { TeacherTimesheetDto, TimesheetDayDto, TimesheetRowDto } from '@/api/timesheet';
import type { IsoDate, TemplateLessonDto } from '@/api/types';
import { addDays, compareIsoDates, isoWeekday, kyivClock, timeToMinutes } from '@/lib/date';
import { ukCollator } from '@/lib/sort';
import { closesLessons, TEMPLATE_LESSONS } from '../fixtures';
import { apiPath, badRequest, problem } from '../kit';
import { accountingRows } from './accounting';
import { bellProfiles, parityOfDate, periods, semesters } from './calendar';
import { mockNow } from './meta';
import { KRENTSIN } from './public';

const HOURS_PER_PAIR = 2;
const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;
const MONTHS_NOMINATIVE = ['січень', 'лютий', 'березень', 'квітень', 'травень', 'червень', 'липень', 'серпень', 'вересень', 'жовтень', 'листопад', 'грудень'];

interface MockLesson {
  semester: CalendarSemester;
  lesson: TemplateLessonDto;
  date: IsoDate;
  ended: boolean;
}

function closedFor(period: CalendarPeriod, lesson: TemplateLessonDto): boolean {
  if (!closesLessons(period)) return false;
  switch (period.scope) {
    case 'ALL':
      return true;
    case 'COURSES':
      return (period.courses ?? []).includes(lesson.group.course);
    case 'GROUPS':
      return (period.groupIds ?? []).includes(lesson.group.id);
  }
}

/** Пари демо-викладача, датовані в місяці `2026-11`. */
function teacherLessons(month: string, now: Date): MockLesson[] {
  const clock = kyivClock(now);
  const first = `${month}-01`;
  const out: MockLesson[] = [];
  for (let date = first; date.startsWith(month); date = addDays(date, 1)) {
    const weekday = isoWeekday(date);
    if (weekday > 5) continue;
    const semester = semesters.all().find((s) => compareIsoDates(s.startsOn, date) <= 0 && compareIsoDates(date, s.endsOn) <= 0);
    if (!semester) continue;
    const profile = bellProfiles.find(semester.bellProfileId ?? '') ?? bellProfiles.all().find((p) => p.defaultProfile);
    const parity = parityOfDate(semester, date);
    const dayPeriods = periods.all().filter((p) => p.semesterId === semester.id && compareIsoDates(p.startsOn, date) <= 0 && compareIsoDates(date, p.endsOn) <= 0);
    for (const lesson of TEMPLATE_LESSONS) {
      if (lesson.teacher?.id !== KRENTSIN.id || lesson.weekday !== weekday) continue;
      if (lesson.parity !== 'BOTH' && lesson.parity !== parity) continue;
      if (dayPeriods.some((p) => closedFor(p, lesson))) continue;
      const slot = profile?.slots.find((s) => s.weekday === weekday && s.pair === lesson.pair);
      const end = slot ? timeToMinutes(slot.endsAt) : 24 * 60;
      const ended = compareIsoDates(date, clock.date) < 0 || (date === clock.date && end <= clock.minutes);
      out.push({ semester, lesson, date, ended });
    }
  }
  return out;
}

function days(lessons: readonly MockLesson[]): TimesheetDayDto[] {
  const byDay = new Map<number, MockLesson[]>();
  for (const item of lessons) {
    const day = Number(item.date.slice(8, 10));
    byDay.set(day, [...(byDay.get(day) ?? []), item]);
  }
  return [...byDay.entries()]
    .sort(([a], [b]) => a - b)
    .map(([day, items]) => {
      const heldHours = items.filter((i) => i.ended).length * HOURS_PER_PAIR;
      const plannedHours = items.filter((i) => !i.ended).length * HOURS_PER_PAIR;
      return { day, heldHours, plannedHours, totalHours: heldHours + plannedHours, pairs: items.map((i) => i.lesson.pair).sort((a, b) => a - b) };
    });
}

const held = (items: readonly MockLesson[]) => items.filter((i) => i.ended).length * HOURS_PER_PAIR;
const planned = (items: readonly MockLesson[]) => items.filter((i) => !i.ended).length * HOURS_PER_PAIR;

export function teacherTimesheet(month: string, now: Date = mockNow()): TeacherTimesheetDto {
  const lessons = teacherLessons(month, now);
  const byRow = new Map<string, MockLesson[]>();
  for (const item of lessons) {
    const key = `${item.semester.id}|${item.lesson.group.id}|${item.lesson.discipline.id}|${item.lesson.subgroup}`;
    byRow.set(key, [...(byRow.get(key) ?? []), item]);
  }
  const rows: TimesheetRowDto[] = [...byRow.values()].map((items) => {
    const { semester, lesson } = items[0] as MockLesson;
    const ledger = accountingRows(semester.id, lesson.group.id, now).find((r) => r.discipline.id === lesson.discipline.id);
    const heldHours = held(items);
    const plannedHours = planned(items);
    return {
      group: lesson.group,
      discipline: lesson.discipline,
      subgroup: lesson.subgroup,
      days: days(items),
      lessons: items.length,
      heldHours,
      plannedHours,
      totalHours: heldHours + plannedHours,
      changeLessons: 0,
      additionalLessons: 0,
      stream: items.some((i) => Boolean(i.lesson.streamId)),
      progress: ledger ? { plan: ledger.plan, fact: ledger.fact, forecast: ledger.forecast, status: ledger.status } : null,
    };
  });
  rows.sort(
    (a, b) => ukCollator.compare(a.group.code, b.group.code) || ukCollator.compare(a.discipline.shortName, b.discipline.shortName) || a.subgroup - b.subgroup,
  );
  const [year = 2026, mon = 1] = month.split('-').map(Number);
  const heldHours = held(lessons);
  const plannedHours = planned(lessons);
  return {
    month,
    today: kyivClock(now).date,
    teacher: KRENTSIN,
    daysInMonth: new Date(Date.UTC(year, mon, 0)).getUTCDate(),
    hoursPerPair: HOURS_PER_PAIR,
    rows,
    totals: { lessons: lessons.length, heldHours, plannedHours, totalHours: heldHours + plannedHours, changeLessons: 0, additionalLessons: 0, days: days(lessons) },
  };
}

function monthOf(raw: string | null): string | Response {
  const month = raw ?? kyivClock(mockNow()).date.slice(0, 7);
  const match = MONTH_RE.exec(month);
  if (!match || Number(match[1]) < 2000 || Number(match[1]) > 2100) {
    return badRequest('Перевірте введені дані.', [{ field: 'month', message: 'Очікується місяць у форматі РРРР-ММ.' }]);
  }
  return month;
}

const forbidden = () =>
  problem({ status: 403, slug: 'forbidden', title: 'Доступ заборонено', detail: 'Цей звіт доступний лише вам самим та адміністрації.', code: 'REPORT_FORBIDDEN' });

const MEDIA: Record<string, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
};

export const handlers = [
  http.get(apiPath('/me/reports/timesheet'), ({ request }) => {
    const url = new URL(request.url);
    const teacherId = url.searchParams.get('teacherId');
    if (teacherId && teacherId !== KRENTSIN.id) return forbidden();
    const month = monthOf(url.searchParams.get('month'));
    if (month instanceof Response) return month;
    return HttpResponse.json(teacherTimesheet(month, mockNow()), { headers: { 'Cache-Control': 'no-store' } });
  }),

  http.post(apiPath('/me/reports/teacher-timesheet'), async ({ request }) => {
    const format = new URL(request.url).searchParams.get('format') ?? '';
    if (!MEDIA[format]) {
      return badRequest('Перевірте введені дані.', [{ field: 'format', message: 'Оберіть формат: xlsx, docx або pdf.' }]);
    }
    const text = await request.text();
    const body = (text ? JSON.parse(text) : {}) as Record<string, string>;
    if (body.teacherId && body.teacherId !== KRENTSIN.id) return forbidden();
    const month = monthOf(body.month ?? null);
    if (month instanceof Response) return month;
    const [year, mon = 1] = month.split('-').map(Number);
    const fileName = `Табель ${KRENTSIN.shortName} за ${MONTHS_NOMINATIVE[mon - 1]} ${year} р..${format}`;
    return new HttpResponse(`mock ${format} teacher-timesheet ${month}`, {
      headers: {
        'Content-Type': MEDIA[format],
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        'Cache-Control': 'no-store',
        'X-Report-Job-Id': crypto.randomUUID(),
      },
    });
  }),
];
