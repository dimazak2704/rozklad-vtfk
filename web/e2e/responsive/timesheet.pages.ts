import type { ResponsivePage } from './model';

/** «Мій табель» (timesheet.routes.ts, lane 2-7b): the month track and the day strips must fit at 360 px. */
export const pages: ResponsivePage[] = [
  { path: '/me/timesheet', role: 'TEACHER', heading: 'Мій табель', dark: true, a11y: 'strict' },
  // минулий місяць: усе проведено, без «попереду»
  { path: '/me/timesheet?month=2026-10', name: 'timesheet-october', role: 'TEACHER', heading: 'Мій табель', a11y: 'strict' },
];
