import { expect, test } from '@playwright/test';
import { isPhoneProject } from '../support/layout';
import { asTeacher, expectSaved, openGradebook } from './support';

test.describe.configure({ timeout: 60_000 });

test.describe('SP-14 cell comments', () => {
  test('a comment the student sees gets a bigger corner and its own line in the legend', async ({ page }, info) => {
    test.skip(isPhoneProject(info), 'On a phone comments are written in the mark picker of lane 2-2');
    await asTeacher(page);
    const grid = await openGradebook(page, info);
    const cell = grid.locator('[role="gridcell"][tabindex="0"]');
    await cell.click();
    await page.keyboard.press('Shift+F2');
    const dialog = page.getByRole('dialog', { name: 'Коментар' });
    await dialog.getByRole('textbox', { name: /Текст коментаря/ }).fill('Звіт прийнято, захист у пʼятницю');
    await dialog.getByRole('checkbox', { name: /Коментар бачить студент/ }).click();
    await dialog.getByRole('button', { name: 'Зберегти' }).click();
    await expectSaved(page);
    await expect(cell.locator('[data-comment="public"]')).toHaveCount(1);
    await expect(cell).toHaveAttribute('aria-label', /коментар бачить студент: Звіт прийнято, захист у пʼятницю/);
    await expect(page.getByText('більший синій кутик — коментар бачить студент')).toBeVisible();

    // the note says it too
    await cell.hover();
    await expect(page.getByRole('note', { name: /^Коментар: / }).getByText('Бачить студент')).toBeVisible();
  });
});
