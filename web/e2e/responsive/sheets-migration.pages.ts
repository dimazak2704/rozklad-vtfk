import type { Page } from '@playwright/test';
import { demoGradebookId } from '../parity/support';
import type { ResponsivePage } from './model';

const path = () => `/me/journal/${demoGradebookId('СТП')}/migrate`;
const HEADING = 'Перенести з Google Sheets';

/** Adds a synthetic workbook (the mock does not parse files) and waits for the column ribbon. */
async function recognise(page: Page) {
  await page.getByLabel('Вибрати файл журналу').setInputFiles({
    name: 'journal-4ki1-stp.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from('PK synthetic sheets journal'),
  });
  await page.getByRole('button', { name: 'Розпізнати' }).click();
  await page.getByRole('heading', { name: 'Куди йдуть стовпці' }).waitFor();
}

async function next(page: Page, heading: string) {
  await page.getByRole('button', { name: 'Далі' }).click();
  await page.getByRole('heading', { name: heading }).waitFor();
}

/** The Sheets migration wizard (sheets-migration.routes.ts, lane 3-5b) on the demo gradebook «СТП» of 4КІ1. */
export const pages: ResponsivePage[] = [
  { path: path(), name: 'sheets-migration-file', role: 'TEACHER', heading: HEADING, dark: true, a11y: 'strict' },
  {
    path: path(),
    name: 'sheets-migration-columns',
    role: 'TEACHER',
    heading: HEADING,
    dark: true,
    a11y: 'strict',
    open: {
      name: 'columns',
      run: async (page) => {
        await recognise(page);
        return page.getByRole('main');
      },
    },
  },
  // the column picker: a dialog on wide screens, a bottom sheet on phones
  {
    path: path(),
    name: 'sheets-migration-target',
    role: 'TEACHER',
    heading: HEADING,
    a11y: 'strict',
    open: {
      name: 'target',
      run: async (page) => {
        await recognise(page);
        await page.getByRole('button', { name: /Л\.р\.\? → / }).click();
        return page.getByRole('dialog', { name: /«Л\.р\.\?»/ });
      },
    },
  },
  {
    path: path(),
    name: 'sheets-migration-students',
    role: 'TEACHER',
    heading: HEADING,
    dark: true,
    a11y: 'strict',
    open: {
      name: 'students',
      run: async (page) => {
        await recognise(page);
        await next(page, 'Хто є хто');
        return page.getByRole('main');
      },
    },
  },
  // the tinted preview: a wide table scrolls inside its own region, never the page
  {
    path: path(),
    name: 'sheets-migration-check',
    role: 'TEACHER',
    heading: HEADING,
    dark: true,
    landscape: true,
    a11y: 'strict',
    open: {
      name: 'check',
      run: async (page) => {
        await recognise(page);
        await next(page, 'Хто є хто');
        await next(page, 'Що потрапить у журнал');
        await page.getByRole('button', { name: /^Перенести \d+/ }).waitFor();
        return page.getByRole('main');
      },
    },
  },
];
