import type { ResponsivePage } from './model';

/**
 * «Стан журналів» (journal-health.routes.ts, lane 3-4b): the discipline bars, the issue lines and the empty-pair
 * rows with their «Відмітити» buttons must stack at 360 px without horizontal scroll.
 */
export const pages: ResponsivePage[] = [
  { path: '/me/journal/health', role: 'TEACHER', heading: 'Стан журналів', dark: true, a11y: 'strict' },
  { path: '/me/journal/health?show=all', name: 'journal-health-all', role: 'TEACHER', heading: 'Стан журналів', a11y: 'strict' },
  { path: '/admin/journal-health', role: 'ADMIN', heading: 'Стан журналів', dark: true, a11y: 'strict' },
];
