import { mockId } from '../../src/mocks/ids';
import type { ResponsivePage } from './model';

/** Group 4КІ1 of the mock: the mock teacher Кренцін is its curator (src/mocks/handlers/curator.ts). */
const GROUP_ID = mockId('group', '4КІ1');

/** «Моя група» of the curator and the admin rules page (curator.routes.ts, lane 1-5b). */
export const pages: ResponsivePage[] = [
  {
    // a curator of one group lands straight on its overview
    path: '/me/curator',
    name: 'curator-overview',
    role: 'TEACHER',
    heading: '4КІ1',
    dark: true,
    a11y: 'strict',
    open: {
      name: 'student-absences',
      run: async (page) => {
        await page.getByRole('list', { name: 'Студенти від порогу пропусків' }).getByRole('button').first().click();
        return page.getByRole('dialog');
      },
    },
  },
  {
    path: `/me/curator/${GROUP_ID}/attendance`,
    name: 'curator-attendance',
    role: 'TEACHER',
    heading: 'Пропуски 4КІ1',
    dark: true,
    a11y: 'strict',
    open: {
      name: 'excuse-dialog',
      run: async (page) => {
        await page.getByRole('button', { name: 'Додати довідку' }).click();
        return page.getByRole('dialog');
      },
    },
  },
  {
    path: `/me/curator/${GROUP_ID}/attendance?by=discipline`,
    name: 'curator-attendance-discipline',
    role: 'TEACHER',
    heading: 'Пропуски 4КІ1',
    a11y: 'strict',
  },
  { path: '/admin/curator-rules', role: 'ADMIN', heading: 'Пороги пропусків', dark: true, a11y: 'strict' },
];
