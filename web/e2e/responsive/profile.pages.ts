import type { ResponsivePage } from './model';

/** Profile (profile.routes.ts, lane 1-4b): the student and the teacher, with the bot on and off. */
export const pages: ResponsivePage[] = [
  {
    path: '/s/profile',
    name: 's-profile-bot',
    role: 'STUDENT',
    heading: 'Профіль',
    mockBot: true,
    dark: true,
    a11y: 'strict',
    // the one-time link with the QR code (desktop) or «Відкрити Telegram» (phones) must fit too
    open: {
      name: 'telegram-link',
      run: async (page) => {
        await page.getByRole('button', { name: 'Підключити Telegram' }).click();
        const open = page.getByRole('link', { name: /Відкрити Telegram/ });
        await open.waitFor();
        return page.getByRole('region', { name: 'Telegram' });
      },
    },
  },
  { path: '/s/profile', name: 's-profile', role: 'STUDENT', heading: 'Профіль', a11y: 'strict' },
  { path: '/me/profile', name: 'me-profile-bot', role: 'TEACHER', heading: 'Профіль', mockBot: true, dark: true, a11y: 'strict' },
];
