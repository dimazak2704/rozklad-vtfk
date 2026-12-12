/**
 * «Пропуски групи за місяць» (ROADMAP D-01, лейн 3-4a): `GET /api/{me,admin}/reports/absences` і документ
 * `POST /api/{me,admin}/reports/group-absences`. Студенти — з мок-контингенту на дати періоду, дисципліни — з пар
 * групи в шаблоні розкладу; пропуски згенеровані детерміновано з id студента й дати (одні й ті самі на кожен запит),
 * частина — поважні. Правила відповіді — як у core (`AbsenceMonthlyBuilder`): місяць за замовчуванням, кінець не
 * раніше за початок, не довше року, чужа група куратора — 403, невідома — 404.
 *
 * Назва файлу йде за абеткою перед `reports.ts`, тож обробник документа спрацьовує раніше за загальний
 * `POST /:family/reports/:kind` (у його мок-каталозі цього звіту немає).
 */
import { http, HttpResponse } from 'msw';
import type { AbsenceDisciplineHoursDto, AbsenceLineDto, GroupAbsenceReportDto } from '@/api/absence-report';
import type { DisciplineRef, GroupDto, IsoDate } from '@/api/types';
import { DEV_ROLES } from '@/auth/devUser';
import { addDays, compareIsoDates, isIsoDate, isoWeekday, kyivClock } from '@/lib/date';
import { ukCollator } from '@/lib/sort';
import { findGroup, groupRef, TEMPLATE_LESSONS } from '../fixtures';
import { apiPath, badRequest, notFound, problem } from '../kit';
import { groupMembers } from './contingent';
import { mockCuratedGroups } from './curator';
import { mockNow } from './meta';
import { KRENTSIN } from './public';

type Family = 'me' | 'admin';

const HOURS_PER_PAIR = 2;
const MAX_DAYS = 366;
const MEDIA: Record<string, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
};
const MONTHS = ['січень', 'лютий', 'березень', 'квітень', 'травень', 'червень', 'липень', 'серпень', 'вересень', 'жовтень', 'листопад', 'грудень'];

/** Стабільне псевдовипадкове число 0..1 з рядка (FNV-1a). */
function noise(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) / 0xffffffff;
}

function lastDayOf(date: IsoDate): IsoDate {
  const [year = 2000, mon = 1] = date.split('-').map(Number);
  return `${date.slice(0, 7)}-${String(new Date(Date.UTC(year, mon, 0)).getUTCDate()).padStart(2, '0')}`;
}

const fieldError = (field: string, message: string) => badRequest('Перевірте введені дані.', [{ field, message }]);

/** Період, як `AbsenceMonthlyBuilder.Period.of`: бракує кінця — місяць іншого кінця або сьогоднішній. */
export function mockPeriod(rawFrom: string | null | undefined, rawTo: string | null | undefined, today: IsoDate): { from: IsoDate; to: IsoDate } | Response {
  const from = rawFrom?.trim() || null;
  const to = rawTo?.trim() || null;
  if (from && !isIsoDate(from)) return fieldError('from', 'Очікується дата у форматі РРРР-ММ-ДД.');
  if (to && !isIsoDate(to)) return fieldError('to', 'Очікується дата у форматі РРРР-ММ-ДД.');
  const start = from ?? (to ? `${to.slice(0, 7)}-01` : `${today.slice(0, 7)}-01`);
  const end = to ?? lastDayOf(start);
  if (compareIsoDates(end, start) < 0) return fieldError('to', 'Кінець періоду раніше за його початок.');
  let days = 0;
  for (let d = start; compareIsoDates(d, end) < 0 && days <= MAX_DAYS; d = addDays(d, 1)) days += 1;
  if (days >= MAX_DAYS) return fieldError('to', 'Період звіту — не довше за рік.');
  return { from: start, to: end };
}

const forbidden = () =>
  problem({ status: 403, slug: 'forbidden', title: 'Доступ заборонено', detail: 'Цей звіт доступний лише куратору групи та адміністрації.', code: 'REPORT_FORBIDDEN' });

/** Група, яку цей користувач може відкрити, або відповідь з помилкою. */
function groupFor(family: Family, groupId: string | null | undefined): GroupDto | Response {
  const group = groupId ? findGroup(groupId) : undefined;
  if (!group) return notFound('Групу не знайдено.');
  if (family === 'admin' && !DEV_ROLES.includes('ADMIN') && DEV_ROLES.length > 0) return forbidden();
  if (family === 'me' && !DEV_ROLES.includes('ADMIN') && !mockCuratedGroups().some((g) => g.id === group.id)) return forbidden();
  return group;
}

function disciplinesOf(group: GroupDto): DisciplineRef[] {
  const byId = new Map<string, DisciplineRef>();
  for (const lesson of TEMPLATE_LESSONS) if (lesson.group.id === group.id) byId.set(lesson.discipline.id, lesson.discipline);
  return [...byId.values()];
}

/** Звіт групи за період з детермінованими пропусками. */
export function mockGroupAbsenceReport(group: GroupDto, from: IsoDate, to: IsoDate, today: IsoDate): GroupAbsenceReportDto {
  const disciplines = disciplinesOf(group).sort((a, b) => ukCollator.compare(a.name, b.name));
  const members = groupMembers(group.id, from, to);
  const lines: AbsenceLineDto[] = members.map(({ student, memberFrom, memberTo }) => {
    // у кожного своя «схильність» пропускати: більшість — трохи, кілька — багато, дехто — нічого
    const tendency = noise(`${student.id}|tendency`);
    const sums = new Map<string, { total: number; excused: number }>();
    if (disciplines.length > 0) {
      for (let date = from; compareIsoDates(date, to) <= 0 && compareIsoDates(date, today) <= 0; date = addDays(date, 1)) {
        if (isoWeekday(date) > 5) continue;
        if (compareIsoDates(date, memberFrom) < 0 || (memberTo !== null && compareIsoDates(date, memberTo) > 0)) continue;
        if (noise(`${student.id}|${date}`) > tendency * 0.35) continue;
        const discipline = disciplines[Math.floor(noise(`${date}|${student.id}|d`) * disciplines.length)] ?? disciplines[0];
        if (!discipline) continue;
        const excused = noise(`${student.id}|${date}|e`) < 0.3;
        const sum = sums.get(discipline.id) ?? { total: 0, excused: 0 };
        sum.total += HOURS_PER_PAIR;
        if (excused) sum.excused += HOURS_PER_PAIR;
        sums.set(discipline.id, sum);
      }
    }
    const byDiscipline: AbsenceDisciplineHoursDto[] = disciplines
      .filter((d) => sums.has(d.id))
      .map((d) => {
        const sum = sums.get(d.id) ?? { total: 0, excused: 0 };
        return { disciplineId: d.id, total: sum.total, excused: sum.excused, unexcused: sum.total - sum.excused };
      });
    const total = byDiscipline.reduce((acc, h) => acc + h.total, 0);
    const excused = byDiscipline.reduce((acc, h) => acc + h.excused, 0);
    const fullName = [student.lastName, student.firstName, student.middleName].filter(Boolean).join(' ');
    const shortName = `${student.lastName} ${student.firstName.charAt(0)}.${student.middleName ? ` ${student.middleName.charAt(0)}.` : ''}`;
    return {
      student: { id: student.id, fullName, shortName },
      joined: compareIsoDates(memberFrom, from) > 0 ? memberFrom : null,
      left: memberTo !== null && compareIsoDates(memberTo, to) < 0 ? memberTo : null,
      hours: { total, excused, unexcused: total - excused },
      disciplines: byDiscipline,
    };
  });
  const used = disciplines.filter((d) => lines.some((line) => line.disciplines.some((h) => h.disciplineId === d.id)));
  const totalsBy = used.map((d) => {
    const total = lines.reduce((acc, line) => acc + (line.disciplines.find((h) => h.disciplineId === d.id)?.total ?? 0), 0);
    const excused = lines.reduce((acc, line) => acc + (line.disciplines.find((h) => h.disciplineId === d.id)?.excused ?? 0), 0);
    return { disciplineId: d.id, total, excused, unexcused: total - excused };
  });
  const total = totalsBy.reduce((acc, h) => acc + h.total, 0);
  const excused = totalsBy.reduce((acc, h) => acc + h.excused, 0);
  return {
    group: groupRef(group),
    curator: mockCuratedGroups().some((g) => g.id === group.id) ? KRENTSIN : null,
    from,
    to,
    today,
    month: from.endsWith('-01') && to === lastDayOf(from),
    disciplines: used,
    students: lines,
    totals: {
      hours: { total, excused, unexcused: total - excused },
      disciplines: totalsBy,
      students: lines.length,
      studentsWithAbsences: lines.filter((line) => line.hours.total > 0).length,
    },
  };
}

function readReport(family: Family) {
  return http.get(apiPath(`/${family}/reports/absences`), ({ request }) => {
    const url = new URL(request.url);
    const today = kyivClock(mockNow()).date;
    const period = mockPeriod(url.searchParams.get('from'), url.searchParams.get('to'), today);
    if (period instanceof Response) return period;
    const group = groupFor(family, url.searchParams.get('groupId'));
    if (group instanceof Response) return group;
    return HttpResponse.json(mockGroupAbsenceReport(group, period.from, period.to, today), { headers: { 'Cache-Control': 'no-store' } });
  });
}

function document(family: Family) {
  return http.post(apiPath(`/${family}/reports/group-absences`), async ({ request }) => {
    const format = new URL(request.url).searchParams.get('format') ?? '';
    if (!MEDIA[format]) return fieldError('format', 'Оберіть формат: xlsx, docx або pdf.');
    const text = await request.text();
    const body = (text ? JSON.parse(text) : {}) as Record<string, string>;
    if (!body.groupId) return fieldError('groupId', 'Обовʼязковий параметр «Група».');
    const today = kyivClock(mockNow()).date;
    const period = mockPeriod(body.from, body.to, today);
    if (period instanceof Response) return period;
    const group = groupFor(family, body.groupId);
    if (group instanceof Response) return group;
    const report = mockGroupAbsenceReport(group, period.from, period.to, today);
    const [year, mon = 1] = period.from.split('-').map(Number);
    const fileName = report.month ? `Пропуски ${group.code} за ${MONTHS[mon - 1]} ${year} р..${format}` : `Пропуски ${group.code} ${period.from}–${period.to}.${format}`;
    return new HttpResponse(`mock ${format} group-absences ${group.code} ${period.from} ${period.to}`, {
      headers: {
        'Content-Type': MEDIA[format],
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        'Cache-Control': 'no-store',
        'X-Report-Job-Id': crypto.randomUUID(),
      },
    });
  });
}

export const handlers = [readReport('me'), readReport('admin'), document('me'), document('admin')];
