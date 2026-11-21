import { expect, test } from '@playwright/test';
import { isPhoneProject } from '../support/layout';
import { asTeacher, cellAt, openGradebook, startCell } from './support';

test.describe.configure({ timeout: 60_000 });

test.describe('SP-22 fill a whole column with a colour', () => {
  test('«Колір стовпця» tints the header and the cells; the legend says what the colour means', async ({ page }, info) => {
    test.skip(isPhoneProject(info), 'Колір ставлять у сітці; на телефоні видно легенду (наступний тест)');
    await asTeacher(page);
    const grid = await openGradebook(page, info);
    const { row, col } = await startCell(grid);

    await cellAt(grid, row, col).click();
    await page.getByRole('button', { name: 'Ще дії з журналом' }).click();
    await page.getByRole('menuitem', { name: 'Колір стовпця…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Колір стовпця' });
    await dialog.getByText('Зелений', { exact: true }).click();
    await dialog.getByRole('textbox', { name: 'Що означає колір' }).fill('лабораторні');
    await dialog.getByRole('button', { name: 'Зберегти' }).click();
    await expect(dialog).toHaveCount(0);

    await expect(cellAt(grid, row, col)).toHaveAttribute('data-colour', 'green');
    await expect(cellAt(grid, row + 3, col)).toHaveAttribute('data-colour', 'green');
    // тон справді на клітинці (не лише атрибут): тло відрізняється від сусіднього стовпця
    const [tinted, plain] = await Promise.all([
      cellAt(grid, row + 3, col).evaluate((element) => getComputedStyle(element).backgroundColor),
      cellAt(grid, row + 3, col - 1).evaluate((element) => getComputedStyle(element).backgroundColor),
    ]);
    expect(tinted).not.toBe(plain);
    const legend = page.getByRole('region', { name: 'Умовні позначення' });
    await expect(legend).toContainText('Зелений стовпець');
    await expect(legend).toContainText('лабораторні');
  });

  test('the demo module column is violet and the legend explains it, on any screen', async ({ page }, info) => {
    await asTeacher(page);
    await openGradebook(page, info);
    const legend = page.getByRole('region', { name: 'Умовні позначення' });
    await expect(legend).toContainText('Фіолетовий стовпець');
    await expect(legend).toContainText('модульний контроль');
  });
});
