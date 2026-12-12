/**
 * Moving an old Google Sheets journal into a gradebook (A-01, ROADMAP 3-5b): `/me/journal/:gradebookId/migrate`.
 * The gradebook toolbar entry «Перенести з Google Sheets» is mounted by Integration 3.
 */
import { type AppRoute, TEACHER_ROLES } from './model';

/** Right after the gradebook (journal.routes.ts, rank 30) and its topic plan (31): a page inside the gradebook. */
export const rank = 32;

export const routes: readonly AppRoute[] = [
  {
    id: 'me-journal-sheets-migration',
    parent: 'me-journal-gradebook',
    path: '/me/journal/:gradebookId/migrate',
    title: 'Перенести з Google Sheets',
    description: 'Старий журнал із Google Таблиць: стовпці по парах, студенти за списком групи, перегляд і перенесення одним кроком.',
    layout: 'teacher',
    roles: TEACHER_ROLES,
    page: () => import('@/components/sheets-migration/SheetsMigrationPage'),
  },
];
