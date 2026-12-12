import type { ResponsivePage } from './model';

/** «Рейтинг» of a student (rating.routes.ts, lane 3-2b): the forecast ring, «що, як…», the path and the claims. */
export const pages: ResponsivePage[] = [
  {
    path: '/s/rating',
    role: 'STUDENT',
    heading: 'Рейтинг',
    dark: true,
    a11y: 'strict',
    open: {
      name: 'claim-wizard',
      run: async (page) => {
        await page.getByRole('button', { name: 'Подати заявку' }).click();
        return page.getByRole('dialog');
      },
    },
  },
];
