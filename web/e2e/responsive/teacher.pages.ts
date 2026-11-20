import type { ResponsivePage } from './model';

/** Teacher cabinet (teacher.routes.ts). */
export const pages: ResponsivePage[] = [
  { path: '/me', role: 'TEACHER', heading: 'Мій розклад', dark: true },
  { path: '/me/absences', role: 'TEACHER', heading: 'Мої відсутності' },
  // форма нової відсутності відкрита з адреси
  { path: '/me/absences?new=1', name: 'absences-new', role: 'TEACHER', heading: 'Мої відсутності' },
  { path: '/me/preferences', role: 'TEACHER', heading: 'Побажання до розкладу' },
  { path: '/me/notifications', role: 'TEACHER', heading: 'Сповіщення' },
];
