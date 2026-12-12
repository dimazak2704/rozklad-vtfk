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
  grades: (groupId: string) => `/me/curator/${encodeURIComponent(groupId)}/grades`,
  students: (groupId: string) => `/me/curator/${encodeURIComponent(groupId)}/students`,
  /** Доступи студентів: акаунти, коди, Telegram (3-3b). */
  access: (groupId: string) => `/me/curator/${encodeURIComponent(groupId)}/access`,
  /** Звіт про пропуски групи за місяць (3-4a). */
  absenceReport: (groupId: string) => `/me/reports/absences?group=${encodeURIComponent(groupId)}`,
  /** Класи Google Classroom журналів групи (3-8b). */
  classroom: (groupId: string) => `/me/classroom?group=${encodeURIComponent(groupId)}`,
  student: (groupId: string, studentId: string) => `/me/curator/${encodeURIComponent(groupId)}/students/${encodeURIComponent(studentId)}`,
  /** Рядок студента в журналі дисципліни (`?student=` підсвічує рядок, 2-1b). */
  journal: (gradebookId: string, studentId: string) => `/me/journal/${encodeURIComponent(gradebookId)}?student=${encodeURIComponent(studentId)}`,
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
