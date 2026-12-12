import { expect, test, type Page } from '@playwright/test';
import { loginWithMockRoles } from './support/mock-auth';

/**
 * Roster import (S-10, lane 1-6b) on Vite + MSW: the Done path of the lane at phone width and on desktop. The mock
 * answers every workbook with the same synthetic «messy» sheet (generated names only).
 */

async function open(page: Page): Promise<void> {
  await loginWithMockRoles(page, 'ADMIN');
  await page.goto('/admin/students/import');
  await expect(page.getByRole('heading', { level: 1, name: 'Завантажити список групи' })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('combobox', { name: 'Група' }).click();
  await page.getByRole('option', { name: /^4КІ1/ }).click();
}

async function upload(page: Page): Promise<void> {
  await page.getByLabel('Файл зі списком групи').setInputFiles({
    name: 'roster-messy.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from('PK synthetic roster'),
  });
  await page.getByRole('button', { name: 'Розпізнати' }).click();
  await expect(page.getByRole('heading', { name: 'Ми зрозуміли так' })).toBeVisible();
}

/** Switches the mock's STUDENT_LIST_LAYOUT purpose off through the admin API (the mock lives in the page). */
async function aiOff(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const headers = { 'Content-Type': 'application/json', Authorization: 'Bearer mock-dev-staff' };
    const current = (await (await fetch('/api/admin/assist/purposes', { headers })).json()) as { version: number };
    await fetch('/api/admin/assist/purposes', {
      method: 'PUT',
      headers,
      body: JSON.stringify({ version: current.version, purposes: [{ purpose: 'STUDENT_LIST_LAYOUT', enabled: false }] }),
    });
  });
}

async function noHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

test.describe('імпорт списку групи', () => {
  test('файл → ролі стовпців → зміна ролі → перевірка → збереження', async ({ page }) => {
    await open(page);
    await upload(page);
    await expect(page.getByText(/Демо-ШІ/)).toBeVisible();
    await expect(page.getByRole('combobox', { name: /стовпці B «Здобувач освіти»/ })).toHaveText(/ПІБ/);
    await expect(page.getByText('Є помилки — нічого не збережеться')).toBeVisible();
    await noHorizontalOverflow(page);

    await page.getByRole('combobox', { name: /стовпці D «Ел\. пошта»/ }).click();
    await page.getByRole('option', { name: /^Пропустити/ }).click();
    const save = page.getByRole('button', { name: /^Зберегти \d+\sстудент/ });
    await expect(save).toBeEnabled();
    await save.click();

    await expect(page.getByRole('heading', { name: 'Збережено' })).toBeVisible();
    await expect(page.getByText(/4 додано/)).toBeVisible();
    await noHorizontalOverflow(page);
  });

  test('ШІ вимкнено: сторінка просить ролі стовпців', async ({ page }) => {
    await open(page);
    await aiOff(page);
    await upload(page);
    await expect(page.getByText(/ШІ вимкнено, тому стовпці впізнано лише за заголовками/)).toBeVisible();
    await expect(page.getByRole('alert')).toContainText('Позначте стовпець з ПІБ');

    await page.getByRole('combobox', { name: /стовпці B «Здобувач освіти»/ }).click();
    await page.getByRole('option', { name: /^ПІБ/ }).click();
    await expect(page.getByRole('heading', { name: 'Що станеться' })).toBeVisible();
    await noHorizontalOverflow(page);
  });
});
