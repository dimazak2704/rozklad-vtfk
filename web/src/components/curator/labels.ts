/**
 * Підписи «Моєї групи» куратора: години, види довідок, рівні порогів, адреси сторінок.
 */
import type { AbsenceHours, CuratorThresholds, ExcuseKind, HoursLevel } from '@/api/curator';
import { countLabel, MONTHS_NOMINATIVE } from '@/lib/labels';

export const HOUR_FORMS = ['година', 'години', 'годин'] as const;
export const EXCUSE_FORMS = ['довідка', 'довідки', 'довідок'] as const;

/** Адреси сторінок куратора (маршрути — у curator.routes.ts). */
export const curatorPages = {
  home: '/me/curator',
  overview: (groupId: string) => `/me/curator/${encodeURIComponent(groupId)}`,
  attendance: (groupId: string) => `/me/curator/${encodeURIComponent(groupId)}/attendance`,
} as const;

export const EXCUSE_KIND_LABEL: Readonly<Record<ExcuseKind, string>> = {
  MEDICAL: 'Медична довідка',
  FAMILY: 'Сімейні обставини',
  OFFICIAL: 'Наказ чи службове завдання',
  OTHER: 'Інша поважна причина',
};

/** «12 год» — коротко для таблиць і карток. */
export const hoursShort = (hours: number) => `${hours}\u00a0год`;

/** Слово рівня поруч із годинами (форма і слово, не лише колір): «від 40 год», «від 20 год». */
export function levelWord(level: HoursLevel, thresholds: Pick<CuratorThresholds, 'warnHours' | 'criticalHours'>): string | null {
  if (level === 'CRITICAL') return `від ${thresholds.criticalHours} год`;
  if (level === 'WARN') return `від ${thresholds.warnHours} год`;
  return null;
}

/** «за семестр» або «за місяць» — проміжок, за яким рахуються пороги. */
export const scopeWords = (thresholds: Pick<CuratorThresholds, 'scope'>) => (thresholds.scope === 'MONTH' ? 'за місяць' : 'за семестр');

/** «грудень» з `2026-12`. */
export function monthName(month: string): string {
  return MONTHS_NOMINATIVE[Number(month.slice(5, 7)) - 1] ?? month;
}

/** Речення про години: «48 год без поважної причини, ще 12 — поважні». */
export function hoursSentence(hours: AbsenceHours): string {
  if (hours.total === 0) return 'Пропусків немає.';
  if (hours.excused === 0) return `${countLabel(hours.unexcused, HOUR_FORMS)} без поважної причини.`;
  if (hours.unexcused === 0) return `${countLabel(hours.excused, HOUR_FORMS)}, усі з поважної причини.`;
  return `${countLabel(hours.unexcused, HOUR_FORMS)} без поважної причини, ще ${hours.excused} — поважні.`;
}
