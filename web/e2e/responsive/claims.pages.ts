import { mockId } from '../../src/mocks/ids';
import type { ResponsivePage } from './model';

// ЗГЕНЕРОВАНІ студенти мок-контингенту 4КІ1 (src/mocks/fixtures/students.ts): №0 має чинний код, №5 — ще жодного
const withOpenCode = mockId('student', '4КІ1-0');
const withoutCode = mockId('student', '4КІ1-5');

/** Коди доступу студентів (claims.routes.ts, ROADMAP 1-3b). */
export const pages: ResponsivePage[] = [
  { path: '/claim', name: 'claim', role: 'guest', heading: 'Вхід за кодом', dark: true, a11y: 'strict' },
  // демо-код мока: сторінка одразу перевіряє його й питає «це ви?»; `?from=qr` робить другий захід (темна тема)
  // повним завантаженням, а не переходом за якорем на ту саму /claim
  { path: '/claim?from=qr#7KD2MQX4PA', name: 'claim-confirm', role: 'guest', heading: /^Ви — .+\?$/, dark: true, a11y: 'strict' },
  {
    path: `/admin/students/${withoutCode}/claim`,
    name: 'admin-claim-slip',
    role: 'ADMIN',
    heading: 'Код доступу',
    dark: true,
    a11y: 'strict',
    open: {
      name: 'slip',
      run: async (page) => {
        await page.getByRole('button', { name: 'Створити код' }).click();
        return page.getByRole('article', { name: /Листок з кодом доступу/ });
      },
    },
  },
  {
    path: `/admin/students/${withOpenCode}/claim`,
    name: 'admin-claim-open',
    role: 'ADMIN',
    heading: 'Код доступу',
    dark: true,
    a11y: 'strict',
    open: {
      name: 'replace',
      run: async (page) => {
        await page.getByRole('button', { name: 'Створити новий код' }).click();
        return page.getByRole('alertdialog');
      },
    },
  },
];
