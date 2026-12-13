import { mockId } from '../../src/mocks/ids';
import type { ResponsivePage } from './model';

/** Group 4КІ1 of the mock: the mock teacher Кренцін is its curator (src/mocks/handlers/curator.ts). */
const GROUP_ID = mockId('group', '4КІ1');

/**
 * «Google Classroom» (classroom.routes.ts, lane 3-8b): the table becomes cards below 768 px, the class code must fit as a
 * ticket at 360 px, the create sheet and the link sheet must not scroll sideways.
 */
export const pages: ResponsivePage[] = [
  {
    path: '/me/classroom',
    role: 'TEACHER',
    heading: 'Google Classroom',
    dark: true,
    a11y: 'strict',
    open: {
      name: 'create-missing',
      run: async (page) => {
        await page.getByRole('button', { name: 'Створити відсутні' }).click();
        return page.getByRole('dialog');
      },
    },
  },
  {
    path: `/me/classroom?group=${GROUP_ID}`,
    name: 'classroom-group',
    role: 'TEACHER',
    heading: 'Google Classroom',
    dark: true,
    a11y: 'strict',
  },
  {
    path: `/admin/classroom?group=${GROUP_ID}`,
    name: 'admin-classroom',
    role: 'ADMIN',
    heading: 'Google Classroom',
    dark: true,
    a11y: 'strict',
  },
  {
    path: '/admin/classroom?tab=settings',
    name: 'admin-classroom-settings',
    role: 'ADMIN',
    heading: 'Google Classroom',
    dark: true,
    a11y: 'strict',
  },
];
