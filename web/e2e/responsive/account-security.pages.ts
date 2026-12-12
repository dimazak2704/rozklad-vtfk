import type { ResponsivePage } from './model';

/**
 * Profile «Безпека» (lane 2-6b, P-02/P-05): the photo switch and the device list on the profile pages of lane 1-4b,
 * with the «Вийти на інших пристроях» confirmation sheet open (it explains the token lifetime and must fit at 360).
 */
export const pages: ResponsivePage[] = [
  {
    path: '/me/profile',
    name: 'me-profile-sessions',
    role: 'TEACHER',
    heading: 'Профіль',
    dark: true,
    a11y: 'strict',
    open: {
      name: 'revoke-others',
      run: async (page) => {
        await page.getByRole('button', { name: 'Вийти на інших пристроях' }).click();
        const dialog = page.getByRole('alertdialog', { name: 'Вийти на інших пристроях?' });
        await dialog.waitFor();
        return dialog;
      },
    },
  },
  {
    path: '/s/profile',
    name: 's-profile-sign-ins',
    role: 'STUDENT',
    heading: 'Профіль',
    dark: true,
    a11y: 'strict',
    open: {
      name: 'sign-in-history',
      run: async (page) => {
        await page.getByText('Останні входи', { exact: true }).click();
        const list = page.getByRole('list', { name: 'Останні входи' });
        await list.waitFor();
        return list;
      },
    },
  },
];
