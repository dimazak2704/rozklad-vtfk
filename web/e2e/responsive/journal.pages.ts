import { gradebookPath } from '../parity/support';
import type { ResponsivePage } from './model';

/** Gradebook (journal.routes.ts) on the demo «СТП» journal of 4КІ1. */
export const pages: ResponsivePage[] = [
  { path: '/me/journal', role: 'TEACHER', heading: 'Журнал', dark: true },
  { path: '/me/journal/settings', role: 'TEACHER', heading: 'Мої позначки й мітки' },
  {
    path: gradebookPath(),
    name: 'gradebook',
    role: 'TEACHER',
    heading: 'Сучасні технології проєктування',
    dark: true,
    landscape: true,
    // сітка 25 × 60 клітинок з картками-підказками: axe по ній перевищує тайм-аут; її доступність
    // перевіряють vitest-тести GradebookGrid (ролі grid/gridcell, підписи клітинок)
    a11yExclude: ['[role="grid"]'],
    open: {
      name: 'more-actions',
      run: async (page) => {
        await page.getByRole('button', { name: 'Ще дії з журналом' }).click();
        return page.getByRole('menu');
      },
    },
  },
  // друк перевіряється й на телефоні (UI.md §6.3)
  { path: `${gradebookPath()}/print`, name: 'gradebook-print', role: 'TEACHER', heading: 'Сучасні технології проєктування, 4КІ1' },
];
