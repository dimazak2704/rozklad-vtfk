import { gradebookPath, STP_TITLE } from '../parity/support';
import type { ResponsivePage } from './model';

/**
 * Journal on a phone (J-09, lane 2-2) on the demo «СТП» gradebook of 4КІ1. Below 768 px the page shows the phone
 * views (one column with the chip strip, one student's columns) and the grade sheet; from 768 px the same URLs show
 * the grid, which the journal rows cover, so on wide screens the «open» step opens the actions menu instead.
 */
export const pages: ResponsivePage[] = [
  {
    path: `${gradebookPath()}?view=student`,
    name: 'gradebook-phone-student',
    role: 'TEACHER',
    heading: STP_TITLE,
    dark: true,
    landscape: true,
    a11y: 'strict',
    // сітка на широкому екрані: її доступність перевіряють vitest-тести GradebookGrid (як у journal.pages.ts)
    a11yExclude: ['[role="grid"]'],
  },
  {
    path: gradebookPath(),
    name: 'gradebook-phone-sheet',
    role: 'TEACHER',
    heading: STP_TITLE,
    dark: true,
    a11y: 'strict',
    a11yExclude: ['[role="grid"]'],
    open: {
      name: 'grade-sheet',
      run: async (page) => {
        const list = page.getByRole('list', { name: /^Студенти: / });
        if (await list.isVisible()) {
          await list.getByRole('button', { name: / Змінити$/ }).first().click();
          const sheet = page.getByRole('dialog');
          await sheet.getByRole('group', { name: 'Оцінки' }).waitFor();
          return sheet;
        }
        await page.getByRole('button', { name: 'Ще дії з журналом' }).click();
        return page.getByRole('menu').or(page.getByRole('dialog'));
      },
    },
  },
];
