import { expect, test } from '@playwright/test';
import { isPhoneProject } from '../support/layout';
import { asTeacher, cellAt, openGradebook, startCell } from './support';

test.describe.configure({ timeout: 60_000 });

test.describe('SP-23 the topic of a pair lives in its column header', () => {
  test('the header card shows the topic and edits it; the header and the line under the grid name it', async ({ page }, info) => {
    test.skip(isPhoneProject(info), 'Тему змінюють у сітці; на телефоні її видно в деталях стовпця');
    await asTeacher(page);
    const grid = await openGradebook(page, info);
    const { col } = await startCell(grid);

    // шапка пари: Enter (або клік) відкриває картку з темою й кнопкою
    const header = grid.locator(`[data-pos="0:${col}"]`);
    await header.click();
    const card = page.getByRole('dialog').filter({ hasText: 'Тему пари ще не вказано.' });
    await expect(card).toBeVisible();
    await card.getByRole('button', { name: 'Вказати тему' }).click();

    const dialog = page.getByRole('dialog', { name: 'Тема пари' });
    await dialog.getByRole('textbox', { name: 'Тема' }).fill('Патерни: спостерігач і стратегія');
    await dialog.getByRole('button', { name: 'Зберегти' }).click();
    await expect(dialog).toHaveCount(0);

    await expect(header).toHaveAccessibleName(/; тема: Патерни: спостерігач і стратегія$/);
    await cellAt(grid, 1, col).click();
    await expect(page.getByText(/тема: Патерни: спостерігач і стратегія/)).toBeVisible();
    // наведення на шапку — картка з темою, як підказка стовпця
    await header.hover();
    await expect(page.getByRole('dialog').filter({ hasText: 'Тема: Патерни: спостерігач і стратегія' })).toBeVisible();
  });

  test('the first pairs of the demo semester carry topics; on a phone they show in the column details', async ({ page }, info) => {
    await asTeacher(page);
    await openGradebook(page, info);
    if (isPhoneProject(info)) {
      await page.getByRole('combobox', { name: 'Стовпець журналу' }).click();
      await page.getByRole('option').first().click();
      // inside the page: the footer theme switch «Тема: …» matches the same words once its menu chunk loads
      await expect(page.getByRole('main').getByText(/^Тема:/)).toBeVisible();
      return;
    }
    await expect(page.locator('[role="grid"] [data-topic="true"]').first()).toHaveAccessibleName(/; тема: Вступ\. Мета й зміст курсу$/);
  });
});
