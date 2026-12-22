/**
 * Панель диспетчера на дату (CONTRACTS §2: GET /api/admin/dashboard): лічильники з поточного стану і
 * сповіщення рівно тих видів, що надсилає core: NO_SEMESTER, DECLINED, SUBSTITUTE_ABSENT, UNCOVERED_LESSONS,
 * PENDING_OVERDUE, ORDER_NOT_PUBLISHED. `aiSpendToday` завжди null (витрати ШІ — у importer).
 */
import type { DashboardAlert, DashboardDto, IsoDate } from '@/api/types';
import { formatNumericDate } from '@/lib/date';
import { plural } from '@/lib/labels';
import { isWithinSemester, parityOn } from '../../fixtures';
import { absenceCovers, affectedLessons, changePairs, decisionFor, isAbsent, leavesUncovered, substitutesOf } from './rules';
import { changesOn, OPEN_STATUSES, type ChangeRecord, type World } from './world';

const PAIR_FORMS = ['пара', 'пари', 'пар'] as const;

/** Відмова, на яку ще треба відповісти (core: DailySubstitutionSummary): пару ще не вирішили іншою зміною. */
function unresolvedDecline(world: World, change: ChangeRecord): boolean {
  if (change.originalLessonId) return decisionFor(world, change.originalLessonId)?.status === 'DECLINED';
  return !changesOn(world, change.date).some(
    (other) =>
      other.status !== 'CANCELLED' &&
      other.status !== 'DECLINED' &&
      other.createdAt >= change.createdAt &&
      other.group.id === change.group.id &&
      other.pairFrom === change.pairFrom &&
      other.subgroup === change.subgroup,
  );
}

export function dashboardFor(world: World, date: IsoDate, now: Date): DashboardDto {
  const absences = [...world.absences.values()].filter((a) => absenceCovers(a, date));
  const affected = absences.flatMap((absence) => affectedLessons(world, absence).filter((item) => item.date === date && !item.asSubstitute));
  const uncovered = affected.filter((item) => leavesUncovered(item.lesson, item.decision));
  const changes = changesOn(world, date);
  const pending = changes.filter((c) => c.status === 'PENDING_CONFIRMATION');
  const confirmed = changes.filter((c) => c.status === 'CONFIRMED');
  const declined = changes.filter((c) => c.status === 'DECLINED' && unresolvedDecline(world, c));
  // лише збережена чернетка: складає й оновлює її GET /admin/orders/draft («Розпорядження» на цю дату), а не панель
  const draft = [...world.orders.values()]
    .filter((o) => o.date === date && o.status === 'DRAFT')
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .at(-1);
  const overdue = pending.filter((c) => c.confirmDeadline && Date.parse(c.confirmDeadline) <= now.getTime());
  const changesHref = `/admin/changes?date=${date}`;
  // рівно ті види, тексти й посилання, що й у core (order.internal.dashboard.Dashboard)
  const alerts: DashboardAlert[] = [];
  if (!isWithinSemester(date)) {
    alerts.push({ kind: 'NO_SEMESTER', severity: 'WARN', message: `Дата ${formatNumericDate(date)} не входить у жоден семестр.`, link: '/admin/calendar' });
  }
  for (const change of declined) {
    const pairs = change.pairFrom === change.pairTo ? String(change.pairFrom) : `${change.pairFrom}-${change.pairTo}`;
    alerts.push({
      kind: 'DECLINED',
      severity: 'ERROR',
      message: `${change.new.teacher?.displayName ?? 'Викладач'} відмовився від заміни: ${change.group.code}, ${pairs} пара`,
      link: changesHref,
    });
  }
  for (const change of changes.filter((c) => OPEN_STATUSES.has(c.status))) {
    for (const teacher of substitutesOf(change)) {
      const pair = changePairs(change).find((p) => isAbsent(world, teacher.id, date, p));
      if (pair === undefined) continue;
      alerts.push({
        kind: 'SUBSTITUTE_ABSENT',
        severity: 'ERROR',
        message: `${teacher.shortName} відсутній, але призначений на заміну: ${change.group.code}, ${pair} пара. Скасуйте цю зміну й оберіть інше рішення.`,
        link: changesHref,
      });
    }
  }
  if (uncovered.length > 0) {
    alerts.push({
      kind: 'UNCOVERED_LESSONS',
      severity: 'WARN',
      message: `${uncovered.length} ${plural(uncovered.length, PAIR_FORMS)} без викладача через відсутність`,
      link: changesHref,
    });
  }
  if (overdue.length > 0) {
    alerts.push({
      kind: 'PENDING_OVERDUE',
      severity: 'WARN',
      // дієслово узгоджене з числом: «1 заміна … чекає», «2 заміни … чекають»
      message: `${overdue.length} ${plural(overdue.length, ['заміна', 'заміни', 'замін'])} довше встановленого часу ${plural(overdue.length, ['чекає', 'чекають', 'чекають'])} підтвердження`,
      link: changesHref,
    });
  }
  if (confirmed.length > 0) {
    alerts.push({
      kind: 'ORDER_NOT_PUBLISHED',
      severity: 'INFO',
      message: `${confirmed.length} ${plural(confirmed.length, ['підтверджену зміну', 'підтверджені зміни', 'підтверджених змін'])} ще не опубліковано в розпорядженні`,
      link: `/admin/orders?date=${date}`,
    });
  }

  return {
    date,
    // поза семестром core парності не вигадує
    parity: isWithinSemester(date) ? parityOn(date) : null,
    absences: new Set(absences.map((a) => a.teacher.id)).size,
    uncoveredLessons: uncovered.length,
    // відмови рахує declined, прохання без відповіді — pending
    undecidedLessons: uncovered.filter((item) => item.decision?.status !== 'DECLINED' && item.decision?.status !== 'PENDING_CONFIRMATION').length,
    pending: pending.length,
    confirmed: confirmed.length,
    declined: declined.length,
    orderDraft: draft ? { id: draft.id, itemCount: draft.items.length + draft.roomChanges.length } : null,
    generation: null,
    // core завжди надсилає null: витрати ШІ рахує importer
    aiSpendToday: null,
    alerts,
  };
}
