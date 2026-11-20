import { expect, test } from '@playwright/test';
import { isPhoneProject } from '../support/layout';
import { asTeacher, cellAt, expectSaved, openGradebook, pasteText, startCell } from './support';

test.describe.configure({ timeout: 60_000 });

const PHONE_REASON = 'Вставка діапазону й заповнення — клавіатурні дії сітки; на телефоні журнал для перегляду';

test.describe('SP-03 paste a range from Excel/Sheets, fill down, undo', () => {

  test('a 2 × 2 range from the clipboard lands from the selected cell; Ctrl+Z takes it back in one step', async ({ page }, info) => {
    test.skip(isPhoneProject(info), PHONE_REASON);
    await asTeacher(page);
    const grid = await openGradebook(page, info);
    const { row, col } = await startCell(grid);
    const targets = [cellAt(grid, row, col - 1), cellAt(grid, row, col), cellAt(grid, row + 1, col - 1), cellAt(grid, row + 1, col)];
    const before = await Promise.all(targets.map((cell) => cell.textContent()));

    await cellAt(grid, row, col - 1).click();
    // так виглядає буфер після Ctrl+C у Sheets чи Excel: табуляції між клітинками, переноси між рядками
    await pasteText(page, '4\t5\nн\t6');
    await expect(targets[0]!).toHaveText('4');
    await expect(targets[1]!).toHaveText('5');
    await expect(targets[2]!).toHaveText('н');
    await expect(targets[3]!).toHaveText('6');
    await expectSaved(page);

    await page.keyboard.press('ControlOrMeta+z');
    for (const [index, cell] of targets.entries()) await expect(cell).toHaveText(before[index] ?? '');
    await expectSaved(page);
    await expect(page.getByRole('button', { name: /^Повернути: Вставлено/ })).toBeEnabled();
  });

  test('Ctrl+D copies the top cell of the selection down; undo restores the cells below', async ({ page }, info) => {
    test.skip(isPhoneProject(info), PHONE_REASON);
    await asTeacher(page);
    const grid = await openGradebook(page, info);
    const { row, col } = await startCell(grid);
    const below = [cellAt(grid, row + 1, col), cellAt(grid, row + 2, col)];
    const before = await Promise.all(below.map((cell) => cell.textContent()));

    await cellAt(grid, row, col).click();
    await page.keyboard.type('8');
    await page.keyboard.press('Enter');
    await cellAt(grid, row, col).click();
    await page.keyboard.press('Shift+ArrowDown');
    await page.keyboard.press('Shift+ArrowDown');
    await page.keyboard.press('ControlOrMeta+d');
    for (const cell of below) await expect(cell).toHaveText('8');
    await expectSaved(page);

    // одне Ctrl+Z скасовує все заповнення, друге — набрану 8
    await page.keyboard.press('ControlOrMeta+z');
    for (const [index, cell] of below.entries()) await expect(cell).toHaveText(before[index] ?? '');
    await expect(cellAt(grid, row, col)).toHaveText('8');
  });

  test('a pasted value the gradebook cannot take is shown before anything is written', async ({ page }, info) => {
    test.skip(isPhoneProject(info), PHONE_REASON);
    await asTeacher(page);
    const grid = await openGradebook(page, info);
    const { row, col } = await startCell(grid);
    const before = await cellAt(grid, row, col - 1).textContent();

    await cellAt(grid, row, col - 1).click();
    await pasteText(page, 'відмінно');
    // нічого не записано, доки вчитель не вирішить: діалог називає клітинку й пропонує скасувати
    const dialog = page.getByRole('dialog', { name: /записати не можна$/ });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('list', { name: 'Клітинки, які не буде записано' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Скасувати', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(cellAt(grid, row, col - 1)).toHaveText(before ?? '');
  });
});
