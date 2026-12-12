import type { ResponsivePage } from './model';

/**
 * Role homes (lane 3-6b, P-07 and D-08): the one-line summary on the teacher's and the student's «Сьогодні», and the
 * «Журнали» widget on the dispatcher's dashboard, at every width, light and dark.
 */
export const pages: ResponsivePage[] = [
  { path: '/me', name: 'teacher', role: 'TEACHER', heading: 'Мій розклад', dark: true, a11y: 'strict' },
  { path: '/s', name: 'student', role: 'STUDENT', heading: 'Сьогодні', dark: true, a11y: 'strict' },
  { path: '/admin', name: 'admin-journals', role: 'ADMIN', heading: 'Сьогодні', dark: true, a11y: 'strict' },
];
