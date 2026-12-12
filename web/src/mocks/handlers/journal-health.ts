/**
 * Мок «Стану журналів» (ROADMAP J-10, lane 3-4b): `GET /me/reports/reconciliation` і
 * `GET /admin/reports/reconciliation` будуються з мок-журналів (handlers/gradebook.ts) тими самими запитами, що й у
 * вебі, тож порожня пара тут — це справді порожній стовпець мок-журналу, а «Відмітити» відкриває його в моку
 * переклички. План — з мок-обліку годин; «вичитано» — минулі пари журналу за правилом обліку (у моку журнал завжди
 * збігається з розкладом). Правила — як у core (`reports/internal/reconciliation/Reconciler`).
 *
 * Тут же — дії диспетчера, яких ще немає в моках журналу: `POST /admin/journal/gradebooks/:id/sync` і
 * `POST /admin/journal/semesters/:id/gradebooks` (журнали мока вже створені й узгоджені, тож змін 0).
 */
import { getResponse, http, HttpResponse, type RequestHandler } from 'msw';
import type {
  JournalHealthDto,
  JournalHealthIssue,
  JournalHealthRowDto,
  JournalSyncSummaryDto,
} from '@/api/journal-health';
import type { AccountingStatus, GradebookColumnDto, GradebookDto, GradebookSummaryDto, MeDto, Uuid } from '@/api/types';
import { compareIsoDates, kyivClock, timeToMinutes } from '@/lib/date';
import { ukCollator } from '@/lib/sort';
import { ACTIVE_SEMESTER } from '../fixtures';
import { apiPath, notFound, problem } from '../kit';
import { accountingRows } from './accounting';
import { handlers as gradebookHandlers } from './gradebook';
import { handlers as meHandlers } from './me';
import { mockNow } from './meta';

const HOURS_PER_PAIR = 2;
const LIST_LIMIT = 30;
/** Допуск обліку: план можна недобрати чи перебрати на одну пару без попередження. */
const TOLERANCE_HOURS = 2;

async function call<T>(handlers: RequestHandler[], origin: string, path: string, request: Request): Promise<{ ok: true; body: T } | { ok: false; response: Response }> {
  const inner = new Request(`${origin}${apiPath(path)}`, { headers: { Authorization: request.headers.get('Authorization') ?? '' } });
  const response = await getResponse(handlers, inner);
  if (!response) throw new Error(`Мок журналу не відповів на ${path}`);
  if (!response.ok) return { ok: false, response };
  return { ok: true, body: (await response.json()) as T };
}

function status(plan: number, fact: number, forecast: number): AccountingStatus {
  if (fact >= plan) return 'FINISHED';
  if (forecast > plan + TOLERANCE_HOURS) return 'WILL_OVERRUN';
  if (forecast < plan - TOLERANCE_HOURS) return 'WILL_UNDERRUN';
  return 'ON_TRACK';
}

/** Пари, що вже скінчились: минулий день або сьогодні після дзвінка. */
function endedAt(now: Date) {
  const clock = kyivClock(now);
  const minutes = clock.minutes;
  return (column: GradebookColumnDto) =>
    compareIsoDates(column.date, clock.date) < 0 ||
    (column.date === clock.date && column.endsAt !== null && timeToMinutes(column.endsAt) <= minutes);
}

/** Минулі пари підгрупи з найбільшою кількістю пар (як `HoursLedger.representativeCohort`). */
function cohortHeld(present: GradebookColumnDto[], ended: (c: GradebookColumnDto) => boolean): number {
  const subgroups = [...new Set(present.map((c) => c.subgroupNumber).filter((n) => n > 0))];
  if (subgroups.length === 0) return present.filter(ended).length;
  let best = { size: -1, ended: -1 };
  for (const n of subgroups) {
    const cohort = present.filter((c) => c.subgroupNumber === 0 || c.subgroupNumber === n);
    const past = cohort.filter(ended).length;
    if (cohort.length > best.size || (cohort.length === best.size && past > best.ended)) best = { size: cohort.length, ended: past };
  }
  return best.ended;
}

export function buildRow(summary: GradebookSummaryDto, detail: GradebookDto, now: Date, teacherId: Uuid | null, scope: 'me' | 'admin'): JournalHealthRowDto {
  const ended = endedAt(now);
  const ownPairs = scope === 'me' && summary.role === 'SUBSTITUTE';
  const lessons = detail.columns.filter((c) => c.kind === 'LESSON' && (!ownPairs || c.lesson?.teacher?.id === teacherId));
  const present = lessons.filter((c) => c.state !== 'ORPHANED');
  const past = present.filter(ended);
  const latestFirst = (a: GradebookColumnDto, b: GradebookColumnDto) => compareIsoDates(b.date, a.date) || (b.pair ?? 0) - (a.pair ?? 0) || b.subgroupNumber - a.subgroupNumber;
  const empty = past.filter((c) => c.state === 'ACTIVE' && c.entryCount === 0).sort(latestFirst);
  const orphans = lessons.filter((c) => c.state === 'ORPHANED').sort(latestFirst);
  const heldHours = cohortHeld(present, ended) * HOURS_PER_PAIR;
  const forecast = cohortHeld(present, () => true) * HOURS_PER_PAIR;
  const planRow = accountingRows(summary.semesterId, summary.group.id, now).find((r) => r.discipline.id === summary.discipline.id);
  const ledger = planRow && !ownPairs ? { plan: planRow.plan, fact: heldHours, forecast, status: status(planRow.plan, heldHours, forecast), hoursBehind: Math.max(0, planRow.plan - forecast) } : null;

  const issues: JournalHealthIssue[] = [];
  if (empty.length > 0) issues.push('EMPTY_PAIRS');
  if (orphans.length > 0) issues.push('ORPHANED_COLUMNS');
  if (ledger?.status === 'WILL_UNDERRUN') issues.push('BEHIND_PLAN');
  return {
    gradebookId: summary.id,
    group: summary.group,
    discipline: summary.discipline,
    role: scope === 'admin' ? null : summary.role,
    ledger,
    journal: {
      heldHours,
      heldPairs: past.length,
      markedPairs: past.filter((c) => c.entryCount > 0).length,
      emptyCount: empty.length,
      emptyPairs: empty.slice(0, LIST_LIMIT).map((c) => ({
        columnId: c.id,
        date: c.date,
        pair: c.pair ?? 0,
        subgroup: c.subgroupNumber,
        mine: teacherId !== null && c.lesson?.teacher?.id === teacherId,
      })),
      orphanCount: orphans.length,
      orphans: orphans.slice(0, LIST_LIMIT).map((c) => ({ columnId: c.id, date: c.date, pair: c.pair ?? 0, subgroup: c.subgroupNumber, entries: c.entryCount })),
      scope: ownPairs ? 'OWN_PAIRS' : 'GRADEBOOK',
    },
    topics: null,
    issues,
  };
}

export function healthOf(rows: JournalHealthRowDto[], now: Date): JournalHealthDto {
  const sorted = [...rows].sort(
    (a, b) =>
      Number(a.issues.length === 0) - Number(b.issues.length === 0) ||
      ukCollator.compare(a.group.code, b.group.code) ||
      ukCollator.compare(a.discipline.shortName ?? a.discipline.name, b.discipline.shortName ?? b.discipline.name),
  );
  return {
    semester: { id: ACTIVE_SEMESTER.id, name: ACTIVE_SEMESTER.name, startsOn: ACTIVE_SEMESTER.startsOn, endsOn: ACTIVE_SEMESTER.endsOn },
    today: kyivClock(now).date,
    hoursPerPair: HOURS_PER_PAIR,
    totals: {
      rows: sorted.length,
      rowsWithIssues: sorted.filter((r) => r.issues.length > 0).length,
      emptyPairs: sorted.reduce((sum, r) => sum + r.journal.emptyCount, 0),
      orphanColumns: sorted.reduce((sum, r) => sum + r.journal.orphanCount, 0),
      outOfSync: sorted.filter((r) => r.issues.includes('OUT_OF_SYNC')).length,
      topicLagPairs: sorted.reduce((sum, r) => sum + (r.topics?.lagPairs ?? 0), 0),
      behindPlan: sorted.filter((r) => r.issues.includes('BEHIND_PLAN')).length,
    },
    rows: sorted,
  };
}

async function details(request: Request, list: GradebookSummaryDto[]): Promise<Array<{ summary: GradebookSummaryDto; detail: GradebookDto }> | Response> {
  const origin = new URL(request.url).origin;
  const out: Array<{ summary: GradebookSummaryDto; detail: GradebookDto }> = [];
  for (const summary of list) {
    const detail = await call<GradebookDto>(gradebookHandlers, origin, `/me/journal/gradebooks/${summary.id}`, request);
    if (!detail.ok) return detail.response;
    out.push({ summary, detail: detail.body });
  }
  return out;
}

function semesterGuard(url: URL): Response | null {
  const semesterId = url.searchParams.get('semesterId');
  return semesterId && semesterId !== ACTIVE_SEMESTER.id ? notFound(`Семестр з ідентифікатором ${semesterId} не знайдено`) : null;
}

export const handlers = [
  http.get(apiPath('/me/reports/reconciliation'), async ({ request }) => {
    const url = new URL(request.url);
    const guard = semesterGuard(url);
    if (guard) return guard;
    const origin = url.origin;
    const me = await call<MeDto>(meHandlers, origin, '/me', request);
    if (!me.ok) return me.response;
    const teacherId = me.body.teacher?.id ?? null;
    if (!teacherId) {
      return problem({ status: 403, code: 'ACCOUNT_NOT_LINKED_TO_TEACHER', detail: 'Ваш обліковий запис не повʼязано з викладачем. Зверніться до адміністратора.' });
    }
    const list = await call<GradebookSummaryDto[]>(gradebookHandlers, origin, `/me/journal/gradebooks?semesterId=${ACTIVE_SEMESTER.id}`, request);
    if (!list.ok) return list.response;
    const loaded = await details(request, list.body.filter((g) => g.role === 'OWNER' || g.role === 'SUBSTITUTE' || g.role === 'CURATOR'));
    if (loaded instanceof Response) return loaded;
    const now = mockNow();
    return HttpResponse.json(healthOf(loaded.map(({ summary, detail }) => buildRow(summary, detail, now, teacherId, 'me')), now));
  }),

  http.get(apiPath('/admin/reports/reconciliation'), async ({ request }) => {
    const url = new URL(request.url);
    const guard = semesterGuard(url);
    if (guard) return guard;
    const groupId = url.searchParams.get('groupId');
    const query = `/admin/journal/gradebooks?semesterId=${ACTIVE_SEMESTER.id}${groupId ? `&groupId=${encodeURIComponent(groupId)}` : ''}`;
    const list = await call<GradebookSummaryDto[]>(gradebookHandlers, url.origin, query, request);
    if (!list.ok) return list.response;
    const loaded = await details(request, list.body);
    if (loaded instanceof Response) return loaded;
    const now = mockNow();
    return HttpResponse.json(healthOf(loaded.map(({ summary, detail }) => buildRow(summary, detail, now, null, 'admin')), now));
  }),

  http.post(apiPath('/admin/journal/gradebooks/:id/sync'), () =>
    HttpResponse.json({ groups: 1, gradebooksCreated: 0, inserted: 0, relinked: 0, moved: 0, orphaned: 0, deleted: 0 } satisfies JournalSyncSummaryDto),
  ),

  http.post(apiPath('/admin/journal/semesters/:id/gradebooks'), ({ params }) =>
    HttpResponse.json({
      semesterId: String(params.id),
      gradebooks: 0,
      sync: { groups: 0, gradebooksCreated: 0, inserted: 0, relinked: 0, moved: 0, orphaned: 0, deleted: 0 } satisfies JournalSyncSummaryDto,
    }),
  ),
];
