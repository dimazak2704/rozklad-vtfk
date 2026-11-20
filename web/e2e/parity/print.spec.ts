import { expect, test } from '@playwright/test';
import { asTeacher, gradebookPath, openGradebook, STP_TITLE } from './support';

test.describe.configure({ timeout: 60_000 });

test.describe('SP-08 print the sheet', () => {
  test('«Друк» opens an A4 landscape sheet with names on every page and the marks legend', async ({ page }, info) => {
    await asTeacher(page);
    await openGradebook(page, info);
    await page.getByRole('button', { name: 'Ще дії з журналом' }).click();
    // мишею — пункт меню, на телефоні з дотиком — посилання в шторці дій (MoreMenu, lane 0b-6a)
    const item = page
      .getByRole('menuitem', { name: 'Друк (A4, альбомна)' })
      .or(page.getByRole('dialog').getByRole('link', { name: 'Друк (A4, альбомна)' }));
    // друк відкривається в новій вкладці: перевіряємо адресу й відкриваємо її тут
    await expect(item).toHaveAttribute('href', `${gradebookPath()}/print`);
    await expect(item).toHaveAttribute('target', '_blank');
    await page.keyboard.press('Escape');

    await page.goto(`${gradebookPath()}/print`);
    await expect(page.getByRole('heading', { level: 1, name: `${STP_TITLE}, 4КІ1` })).toBeVisible({ timeout: 30_000 });
    const tables = page.getByRole('table');
    expect(await tables.count()).toBeGreaterThan(1);
    for (const table of await tables.all()) await expect(table.getByRole('columnheader', { name: 'Студент' })).toHaveCount(1);
    await expect(page.getByText(/н — відсутній на парі/)).toBeVisible();
    expect(await page.evaluate(() => [...document.querySelectorAll('style')].some((s) => s.textContent?.includes('size: A4 landscape')))).toBe(true);

    // на папері немає кнопок
    await expect(page.getByRole('button', { name: 'Друкувати' })).toBeVisible();
    await page.emulateMedia({ media: 'print' });
    await expect(page.getByRole('button', { name: 'Друкувати' })).toBeHidden();
  });
});
