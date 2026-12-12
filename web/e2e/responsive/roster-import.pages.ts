import type { Page } from '@playwright/test';
import type { ResponsivePage } from './model';

/** Upload a synthetic workbook and let the mock recognise it (the mock does not parse files). */
async function recognise(page: Page) {
  await page.getByRole('combobox', { name: 'Група' }).click();
  await page.getByRole('option', { name: /^4КІ1/ }).click();
  await page.getByLabel('Файл зі списком групи').setInputFiles({
    name: 'roster-messy.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from('PK synthetic roster'),
  });
  await page.getByRole('button', { name: 'Розпізнати' }).click();
  await page.getByRole('heading', { name: 'Ми зрозуміли так' }).waitFor();
  await page.getByRole('heading', { name: 'Що станеться' }).waitFor();
  return page.getByRole('main');
}

/** Roster import (lane 1-6b, admin.routes.ts `admin-students-import` and the paste tab). */
export const pages: ResponsivePage[] = [
  {
    path: '/admin/students/import',
    name: 'admin-students-import',
    role: 'ADMIN',
    heading: 'Завантажити список групи',
    dark: true,
    a11y: 'strict',
  },
  {
    path: '/admin/students/import',
    name: 'admin-students-import-recognised',
    role: 'ADMIN',
    heading: 'Завантажити список групи',
    dark: true,
    a11y: 'strict',
    open: { name: 'understood', run: recognise },
  },
  {
    path: '/admin/students/paste',
    name: 'admin-students-paste-tab',
    role: 'ADMIN',
    heading: 'Вставити список групи',
    dark: true,
    a11y: 'strict',
  },
];
