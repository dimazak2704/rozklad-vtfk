import { expect, test } from '@playwright/test';
import { isPhoneProject } from '../support/layout';
import { asTeacher, cellAt, expectSaved, openGradebook, startCell } from './support';

test.describe.configure({ timeout: 60_000 });

test.describe('SP-07 change history of a cell', () => {
  test('the history drawer shows who changed the cell, when, and the old → new value', async ({ page }, info) => {
    test.skip(isPhoneProject(info), 'Історія клітинки відкривається з сітки (планшет і комп’ютер); телефон показує журнал для перегляду');
    await asTeacher(page);
    const grid = await openGradebook(page, info);
    const { row, col } = await startCell(grid);

    await cellAt(grid, row, col).click();
    await page.keyboard.type('7');
    await page.keyboard.press('Enter');
    await expectSaved(page);
    await cellAt(grid, row, col).click();
    await page.getByRole('button', { name: 'Історія клітинки' }).click();

    const drawer = page.getByRole('dialog', { name: 'Історія клітинки' });
    await expect(drawer).toBeVisible();
    const changes = drawer.getByRole('list', { name: 'Зміни клітинки, нові зверху' });
    const latest = changes.getByRole('listitem').first();
    await expect(latest).toContainText(/→\s*7/);
    // хто: демо-викладач Кренцін, коли: сьогодні о 10:00 (заморожений годинник)
    await expect(latest).toContainText('Кренцін');
    await expect(latest).toContainText('10:00');

    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
  });
});
