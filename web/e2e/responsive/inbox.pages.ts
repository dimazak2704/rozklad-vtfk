import type { Page } from '@playwright/test';
import type { ResponsivePage } from './model';

/** Opens the header bell (a popover from 768 px, a bottom sheet below) and returns the panel. */
async function openBell(page: Page) {
  await page.getByRole('button', { name: /^Сповіщення/ }).click();
  const panel = page.getByRole('dialog', { name: 'Сповіщення' });
  await panel.getByRole('list', { name: 'Останні сповіщення' }).waitFor();
  return panel;
}

/** Notification centre (inbox.routes.ts, lane 2-4b): the staff and the student inbox, each with the bell panel open. */
export const pages: ResponsivePage[] = [
  { path: '/me/inbox', name: 'teacher-inbox', role: 'TEACHER', heading: 'Вхідні', dark: true, a11y: 'strict', open: { name: 'bell', run: openBell } },
  { path: '/s/inbox', name: 'student-inbox', role: 'STUDENT', heading: 'Вхідні', dark: true, a11y: 'strict', open: { name: 'bell', run: openBell } },
];
