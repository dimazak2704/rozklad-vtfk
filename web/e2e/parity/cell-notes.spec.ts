import { expect, test } from '@playwright/test';
import { isPhoneProject } from '../support/layout';
import { asTeacher, cellAt, expectSaved, openGradebook, startCell } from './support';

test.describe.configure({ timeout: 60_000 });

test.describe('SP-21 a cell comment reads like a Sheets note', () => {
  test('hover or focus on the corner shows the comment with its author; Shift+F2 edits it', async ({ page }, info) => {
    test.skip(isPhoneProject(info), 'На телефоні коментар написано під студентом у списку стовпця');
    await asTeacher(page);
    const grid = await openGradebook(page, info);
    const { row, col } = await startCell(grid);

    // коментар до клітинки: Shift+F2, як нотатка в Sheets
    await cellAt(grid, row, col).click();
    await page.keyboard.press('Shift+F2');
    const dialog = page.getByRole('dialog', { name: 'Коментар' });
    await dialog.getByRole('textbox').fill('Здав звіт після пари');
    await dialog.getByRole('button', { name: 'Зберегти' }).click();
    await expectSaved(page);

    // фокус на клітинці — нотатка поруч, з автором і часом
    const note = page.getByRole('note');
    await expect(note).toBeVisible();
    await expect(note).toContainText('Здав звіт після пари');
    await expect(note).toContainText(/Змінено: Кренцін/);
    await page.keyboard.press('Escape');
    await expect(note).toHaveCount(0);

    // перейшли далі — нотатки немає; навели мишею на кутик — знову видно
    await page.keyboard.press('ArrowDown');
    await expect(note).toHaveCount(0);
    await cellAt(grid, row, col).hover();
    await expect(note).toBeVisible();
    await expect(note).toContainText('Здав звіт після пари');
    // нотатка не перехоплює мишу: курсор іде далі сіткою
    await cellAt(grid, row + 2, col - 1).hover();
    await expect(note).toHaveCount(0);
  });
});
