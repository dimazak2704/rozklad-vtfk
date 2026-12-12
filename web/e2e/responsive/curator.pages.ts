import { mockId } from '../../src/mocks/ids';
import type { ResponsivePage } from './model';

/** Group 4КІ1 of the mock: the mock teacher Кренцін is its curator (src/mocks/handlers/curator.ts). */
const GROUP_ID = mockId('group', '4КІ1');
/** A seeded student of the mock 4КІ1 (src/mocks/handlers/contingent.ts); the card heading is the full name. */
const THIRD_STUDENT_ID = mockId('student', '4КІ1-2');
const STUDENT_HEADING = /\S+ \S+/;

/** «Моя група» of the curator and the admin rules page (curator.routes.ts, lanes 1-5b and 2-5b). */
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
  {
    path: `/me/curator/${GROUP_ID}/students?filter=risk`,
    name: 'curator-students-risk',
    role: 'TEACHER',
    heading: 'Студенти 4КІ1',
    dark: true,
    a11y: 'strict',
  },
  {
    path: `/me/curator/${GROUP_ID}/grades`,
    name: 'curator-grades',
    role: 'TEACHER',
    heading: 'Оцінки 4КІ1',
    dark: true,
    landscape: true,
    a11y: 'strict',
  },
  {
    path: `/me/curator/${GROUP_ID}/students/${THIRD_STUDENT_ID}`,
    name: 'curator-student-card',
    role: 'TEACHER',
    heading: STUDENT_HEADING,
    dark: true,
    a11y: 'strict',
    open: {
      name: 'label-dialog',
      run: async (page) => {
        await page.getByRole('button', { name: 'Додати мітку' }).click();
        return page.getByRole('dialog');
      },
    },
  },
  { path: '/admin/curator-rules', role: 'ADMIN', heading: 'Пороги пропусків', dark: true, a11y: 'strict' },
];
