import { mockId } from '../../src/mocks/ids';
import type { ResponsivePage } from './model';

/** Group 4КІ1 of the mock: the mock teacher Кренцін is its curator (src/mocks/handlers/curator-access.ts). */
const GROUP_ID = mockId('group', '4КІ1');

/** The curator's access panel (curator-access.routes.ts, lane 3-3b). */
export const pages: ResponsivePage[] = [
  {
    path: `/me/curator/${GROUP_ID}/access`,
    name: 'panel',
    role: 'TEACHER',
    heading: 'Доступи 4КІ1',
    dark: true,
    a11y: 'strict',
    open: {
      name: 'reminder',
      run: async (page) => {
        await page.getByRole('button', { name: 'Нагадати' }).click();
        return page.getByRole('dialog');
      },
    },
  },
  {
    path: `/me/curator/${GROUP_ID}/access?show=pending`,
    name: 'pending-bot',
    role: 'TEACHER',
    heading: 'Доступи 4КІ1',
    mockBot: true,
    a11y: 'strict',
  },
];
