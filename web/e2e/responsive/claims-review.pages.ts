import type { ResponsivePage } from './model';

/** Curator's «Заявки на бали» (claims-review.routes.ts, lane 3-2b) and the extras catalogue tab of the admin. */
export const pages: ResponsivePage[] = [
  {
    path: '/me/curator/claims',
    role: 'TEACHER',
    heading: 'Заявки на бали',
    dark: true,
    a11y: 'strict',
    open: {
      name: 'reject',
      run: async (page) => {
        await page.getByRole('button', { name: /Відхилити/ }).first().click();
        return page.getByRole('dialog');
      },
    },
  },
  { path: '/me/curator/claims?status=approved', role: 'TEACHER', heading: 'Заявки на бали', dark: true, a11y: 'strict' },
  { path: '/admin/rating?tab=extra', role: 'ADMIN', heading: 'Рейтинг', dark: true, a11y: 'strict' },
];
