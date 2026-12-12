import type { ResponsivePage } from './model';

/**
 * «Звіт про пропуски» (reports.routes.ts, lane 3-4a): the discipline table scrolls inside itself from 768 px,
 * narrower it is a list of students with hour bars; nothing may push the page sideways.
 */
export const pages: ResponsivePage[] = [
  { path: '/me/reports/absences?month=2026-10', name: 'absence-report-october', role: 'TEACHER', heading: 'Звіт про пропуски', dark: true, a11y: 'strict' },
  // адміністратор: будь-яка група через пошук
  { path: '/me/reports/absences?month=2026-10', name: 'absence-report-admin', role: 'ADMIN', heading: 'Звіт про пропуски', a11y: 'strict' },
];
