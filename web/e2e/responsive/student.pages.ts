import type { ResponsivePage } from './model';

/** Student cabinet (student.routes.ts, lanes 0b-2c and 2-3c) on the mock student1 of 4КІ1. */
export const pages: ResponsivePage[] = [
  { path: '/s', role: 'STUDENT', heading: 'Сьогодні', dark: true, a11y: 'strict' },
  {
    path: '/s/grades',
    role: 'STUDENT',
    heading: 'Оцінки',
    dark: true,
    a11y: 'strict',
    // the discipline page and its «Як вийшла оцінка» sheet for the first КП
    open: {
      name: 'explain-sheet',
      run: async (page) => {
        await page.getByRole('list', { name: 'Дисципліни семестру' }).getByRole('link').first().click();
        await page.getByRole('region', { name: 'Контрольні періоди' }).getByRole('button').first().click();
        const dialog = page.getByRole('dialog');
        await dialog.getByTestId('explain-value').waitFor();
        return dialog;
      },
    },
  },
  { path: '/s/absences', role: 'STUDENT', heading: 'Пропуски', dark: true, a11y: 'strict' },
];
