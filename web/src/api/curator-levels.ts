/**
 * Рівні пропусків куратора без залежностей від інтерфейсу: їх використовують і веб, і мок-сервер
 * (а мок-сервер вантажиться й у тестах без DOM).
 */
import type { CuratorStudentLineDto, CuratorThresholds, HoursLevel } from './curator';


/**
 * Рівень за годинами без поважної причини: від `warnHours` — WARN, від `criticalHours` — CRITICAL (поріг досягнуто).
 * Так само рахує core; веб використовує це лише для моків і перевірки форми правил.
 */
export function hoursLevel(unexcused: number, thresholds: Pick<CuratorThresholds, 'warnHours' | 'criticalHours'>): HoursLevel {
  if (unexcused >= thresholds.criticalHours) return 'CRITICAL';
  if (unexcused >= thresholds.warnHours) return 'WARN';
  return 'OK';
}

/** Порядок «найгірші першими»: рівень, тоді години без причини, тоді прізвище. */
export function compareByRisk(a: CuratorStudentLineDto, b: CuratorStudentLineDto): number {
  const rank: Record<HoursLevel, number> = { CRITICAL: 0, WARN: 1, OK: 2 };
  return (
    rank[a.level] - rank[b.level] ||
    b.hours.unexcused - a.hours.unexcused ||
    a.student.lastName.localeCompare(b.student.lastName, 'uk') ||
    a.student.firstName.localeCompare(b.student.firstName, 'uk')
  );
}
