import type { ResponsivePage } from './model';

/** Rating configuration (rating.routes.ts, lane 1-7b): the formula with its live sample and the coefficients. */
export const pages: ResponsivePage[] = [
  { path: '/admin/rating', role: 'ADMIN', heading: 'Рейтинг', dark: true, a11y: 'strict' },
  {
    path: '/admin/rating?tab=coefficients',
    role: 'ADMIN',
    heading: 'Рейтинг',
    dark: true,
    a11y: 'strict',
    open: {
      name: 'paste',
      run: async (page) => {
        await page.getByRole('button', { name: 'Вставити з таблиці' }).click();
        return page.getByRole('dialog');
      },
    },
  },
];
