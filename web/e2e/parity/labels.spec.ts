import { expect, test } from '@playwright/test';
import { isPhoneProject } from '../support/layout';
import { asTeacher, cellAt, expectSaved, openGradebook, startCell } from './support';

test.describe.configure({ timeout: 60_000 });

test.describe('SP-05 cell colours and labels as a legend', () => {
  test('a label from the menu marks the cell and its meaning appears in the legend', async ({ page }, info) => {
    test.skip(isPhoneProject(info), 'Мітки ставлять у сітці; на телефоні журнал для перегляду (легенда — наступний тест)');
    await asTeacher(page);
    const grid = await openGradebook(page, info);
    const { row, col } = await startCell(grid);
    const legend = page.getByRole('region', { name: 'Умовні позначення' });

    await cellAt(grid, row, col).click();
    await page.getByRole('toolbar', { name: 'Дії з журналом' }).getByRole('button', { name: /^Мітка/ }).click();
    await page.getByRole('menuitem', { name: /Відпрацьовано/ }).click();

    // як кольорова клітинка в Sheets, але зі словом: мітка в підписі клітинки й пояснення в легенді
    await expect(cellAt(grid, row, col)).toHaveAttribute('aria-label', /Відпрацьовано/);
    await expectSaved(page);
    await expect(legend).toContainText('Відпрацьовано');
    await expect(legend).toContainText('Пропуск відпрацьовано');

    await page.keyboard.press('ControlOrMeta+z');
    await expect(cellAt(grid, row, col)).not.toHaveAttribute('aria-label', /Відпрацьовано/);
  });

  test('the legend explains every mark used in the sheet, on any screen', async ({ page }, info) => {
    await asTeacher(page);
    await openGradebook(page, info);
    const legend = page.getByRole('region', { name: 'Умовні позначення' });
    await expect(legend).toBeVisible();
    await expect(legend.getByRole('term').filter({ hasText: /^н$/ })).toHaveCount(1);
    await expect(legend).toContainText('Відсутній на парі');
    await expect(legend).toContainText('Запізнився');
  });
});
