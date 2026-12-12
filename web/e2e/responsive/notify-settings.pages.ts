import type { ResponsivePage } from './model';

/** Notification preferences matrix (lane 1-4c): the staff page and the student page, with the mock bot on. */
export const pages: ResponsivePage[] = [
  { path: '/me/notifications', name: 'teacher-matrix', role: 'TEACHER', heading: 'Сповіщення', dark: true, a11y: 'strict', mockBot: true },
  // мок налаштувань бачить студента з прапорця в адресі сторінки
  { path: '/s/notifications?mockRole=STUDENT', name: 'student-matrix', role: 'STUDENT', heading: 'Сповіщення', dark: true, a11y: 'strict', mockBot: true },
];
