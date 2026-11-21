import { expect, test } from '@playwright/test';
import { isPhoneProject } from '../support/layout';
import { asTeacher, cellAt, expectSaved, openGradebook, startCell } from './support';

test.describe.configure({ timeout: 60_000 });

test.describe('SP-20 the active cell is obvious, double-click edits, the scale guides typing', () => {
  test('a click frames the cell and lights its row and column; typing goes there', async ({ page }, info) => {
    test.skip(isPhoneProject(info), 'На телефоні журнал — список одного стовпця; активна клітинка — у сітці');
    await asTeacher(page);
    const grid = await openGradebook(page, info);
    const { row, col } = await startCell(grid);

    await cellAt(grid, row + 1, col - 1).click();
    // рамка стоїть точно над клітинкою, як у Sheets, а не лише кільце фокуса з клавіатури
    const frame = page.getByTestId('active-cell-frame');
    await expect(frame).toBeVisible();
    const [frameBox, cellBox] = await Promise.all([frame.boundingBox(), cellAt(grid, row + 1, col - 1).boundingBox()]);
    expect(Math.abs((frameBox?.x ?? 0) - (cellBox?.x ?? 0))).toBeLessThan(1);
    expect(Math.abs((frameBox?.y ?? 0) - (cellBox?.y ?? 0))).toBeLessThan(1);
    await expect(grid.locator('[role="rowheader"][data-active-row]')).toHaveCount(1);
    await expect(grid.getByTestId('column-highlight')).toHaveCount(1);
    await expect(page.getByText(/друкуйте, щоб записати сюди/)).toBeVisible();

    await page.keyboard.type('8');
    await expect(page.getByRole('combobox')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(cellAt(grid, row + 1, col - 1)).toHaveText('8');
    await expectSaved(page);
  });

  test('double-click opens the editor with the value and the caret at its end', async ({ page }, info) => {
    test.skip(isPhoneProject(info), 'Подвійний клік — у сітці; на телефоні журнал для перегляду');
    await asTeacher(page);
    const grid = await openGradebook(page, info);
    const { row, col } = await startCell(grid);
    await cellAt(grid, row, col).click();
    await page.keyboard.type('2');
    await page.keyboard.press('Enter');
    await expectSaved(page);

    await cellAt(grid, row, col).dblclick();
    const editor = page.getByRole('combobox');
    await expect(editor).toBeFocused();
    await expect(editor).toHaveValue('2');
    expect(await editor.evaluate((input: HTMLInputElement) => [input.selectionStart, input.selectionEnd])).toEqual([1, 1]);
    // режим редагування: стрілка рухає каретку в полі, а не записує й не йде до сусідньої клітинки
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.type('1');
    await page.keyboard.press('Enter');
    await expect(cellAt(grid, row, col)).toHaveText('12');
    await expectSaved(page);
  });

  test('the header names the scale; a grade outside it is explained before saving', async ({ page }, info) => {
    await asTeacher(page);
    const view = await openGradebook(page, info);
    await expect(page.getByText('· шкала 1–12')).toBeVisible();
    test.skip(isPhoneProject(info), 'Введення — у сітці; на телефоні видно лише шкалу в шапці');
    const { row, col } = await startCell(view);
    const before = (await cellAt(view, row, col).textContent()) ?? '';
    await cellAt(view, row, col).click();
    await page.keyboard.type('1');
    await expect(page.getByText('Оцінка 1–12 або позначка')).toBeVisible();
    await page.keyboard.type('5');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('alert').filter({ hasText: 'Оцінка в цьому журналі — від 1 до 12.' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(cellAt(view, row, col)).toHaveText(before);
  });
});
