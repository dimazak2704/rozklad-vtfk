/**
 * «Пропуски групи» у словах: головне речення, рядок студента, позначки «прийшла / вибув». Рахує сервер
 * (`AbsenceMonthlyBuilder`); тут лише подання.
 */
import type { AbsenceDisciplineHoursDto, AbsenceLineDto, GroupAbsenceReportDto } from '@/api/absence-report';
import type { DisciplineRef } from '@/api/types';
import { inMonth } from '@/components/timesheet/model';
import { formatNumericDate } from '@/lib/date';
import { countLabel } from '@/lib/labels';

export const hours = (count: number) => `${count}\u00a0год`;

/** Період словами: «у жовтні» для місяця, «з 01.10 по 15.10» для довільного. */
export function periodWords(report: Pick<GroupAbsenceReportDto, 'from' | 'to' | 'month'>): string {
  return report.month ? inMonth(report.from.slice(0, 7)) : `з ${formatNumericDate(report.from)} по ${formatNumericDate(report.to)}`;
}

/**
 * Головне речення й одне пояснення під ним. Нулі не показуємо: порожній місяць — словами.
 * «У жовтні 4КІ1 пропустила 86 год» / «Поважні — 24 год, неповажні — 62 год. Пропуски у 12 з 25 студентів.»
 */
export function summary(report: GroupAbsenceReportDto): { title: string; detail: string | null } {
  const period = periodWords(report);
  const { hours: total, students, studentsWithAbsences } = report.totals;
  const lead = period.charAt(0).toUpperCase() + period.slice(1);
  if (students === 0) return { title: `${lead} у групі ${report.group.code} не було студентів.`, detail: null };
  if (total.total === 0) return { title: `${lead} у ${report.group.code} пропусків немає.`, detail: null };
  const split =
    total.excused === 0
      ? 'Усі без поважної причини.'
      : total.unexcused === 0
        ? 'Усі з поважної причини.'
        : `Поважні — ${hours(total.excused)}, неповажні — ${hours(total.unexcused)}.`;
  return {
    title: `${lead} ${report.group.code} пропустила ${hours(total.total)}`,
    detail: `${split} Пропуски у ${studentsWithAbsences} з ${countLabel(students, ['студента', 'студентів', 'студентів'])}.`,
  };
}

/** «у групі з 12.10.2026», «у групі до 20.10.2026» — коли студент був у групі не весь період. */
export function membershipNote(line: Pick<AbsenceLineDto, 'joined' | 'left'>): string | null {
  if (line.joined && line.left) return `у групі з ${formatNumericDate(line.joined)} до ${formatNumericDate(line.left)}`;
  if (line.joined) return `у групі з ${formatNumericDate(line.joined)}`;
  if (line.left) return `у групі до ${formatNumericDate(line.left)}`;
  return null;
}

/** «СТП 4 · БД 2» — дисципліни студента коротко, у порядку звіту. */
export function disciplineLine(line: Pick<AbsenceLineDto, 'disciplines'>, disciplines: readonly DisciplineRef[]): string {
  const byId = new Map(disciplines.map((d) => [d.id, d]));
  return line.disciplines
    .map((h) => `${byId.get(h.disciplineId)?.shortName ?? '?'}\u00a0${h.total}`)
    .join(' · ');
}

/** Поважні / неповажні словами для читача екрана й підпису рядка. */
export function splitWords(h: { total: number; excused: number; unexcused: number }): string {
  if (h.total === 0) return 'без пропусків';
  if (h.excused === 0) return 'усі неповажні';
  if (h.unexcused === 0) return 'усі поважні';
  return `${h.excused} поважні, ${h.unexcused} неповажні`;
}

/** Години дисципліни в рядку або null. */
export function hoursOf(list: readonly AbsenceDisciplineHoursDto[], disciplineId: string): number | null {
  return list.find((h) => h.disciplineId === disciplineId)?.total ?? null;
}

/**
 * Частки смужки рядка відносно найбільшого числа годин у групі: неповажні, потім поважні; разом ≤ 100 %.
 * Порожній рядок — нульова смужка (її не малюємо).
 */
export function barShares(h: { excused: number; unexcused: number }, max: number): { unexcused: number; excused: number } {
  if (max <= 0) return { unexcused: 0, excused: 0 };
  return { unexcused: (h.unexcused / max) * 100, excused: (h.excused / max) * 100 };
}

/** Хто пропустив найбільше — угорі (за рівних — більше неповажних), рівні — в порядку журналу. */
export function byMissed(lines: readonly AbsenceLineDto[]): AbsenceLineDto[] {
  return lines
    .map((line, index) => ({ line, index }))
    .sort((a, b) => b.line.hours.total - a.line.hours.total || b.line.hours.unexcused - a.line.hours.unexcused || a.index - b.index)
    .map(({ line }) => line);
}
