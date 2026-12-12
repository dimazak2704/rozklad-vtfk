import { expect, test } from '@playwright/test';
import { isPhoneProject } from '../support/layout';
import { asTeacher, cellAt, expectSaved, openGradebook, startCell } from './support';

test.describe.configure({ timeout: 60_000 });

test.describe('SP-02 type grades with the keyboard, Tab and Enter move', () => {
  test('typing starts the editor, Tab goes right, Enter goes down, values stay after saving', async ({ page }, info) => {
    test.skip(isPhoneProject(info), 'На телефоні журнал — список одного стовпця для перегляду; клавіатурне введення — у сітці');
    await asTeacher(page);
    const grid = await openGradebook(page, info);
    const { row, col } = await startCell(grid);

    // як у Sheets: стаєш на клітинку й одразу друкуєш, без подвійного кліку
    await cellAt(grid, row, col - 1).click();
    await page.keyboard.type('11');
    await page.keyboard.press('Tab');
    await expect(cellAt(grid, row, col - 1)).toHaveText('11');
    await expect(cellAt(grid, row, col)).toBeFocused();

    await page.keyboard.type('10');
    await page.keyboard.press('Enter');
    await expect(cellAt(grid, row, col)).toHaveText('10');
    await expect(cellAt(grid, row + 1, col)).toBeFocused();

    // Shift+Enter — угору, стрілки — без редагування
    await page.keyboard.type('9');
    await page.keyboard.press('Shift+Enter');
    await expect(cellAt(grid, row + 1, col)).toHaveText('9');
    await expect(cellAt(grid, row, col)).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(cellAt(grid, row, col - 1)).toBeFocused();

    await expectSaved(page);
    await expect(cellAt(grid, row, col - 1)).toHaveText('11');
    await expect(cellAt(grid, row, col)).toHaveText('10');
    await expect(cellAt(grid, row + 1, col)).toHaveText('9');
  });

  test('a value outside the scale is refused with the reason, and the cell keeps its value', async ({ page }, info) => {
    test.skip(isPhoneProject(info), 'На телефоні журнал — список для перегляду');
    await asTeacher(page);
    const grid = await openGradebook(page, info);
    const { row, col } = await startCell(grid);
    const before = (await cellAt(grid, row, col).textContent()) ?? '';

    await cellAt(grid, row, col).click();
    // 13 — поза шкалою й не повтор однієї цифри: «99» чи «55» журнал читає як опечатку й пропонує 9 чи 5 (3-1b, SP-17)
    await page.keyboard.type('13');
    await page.keyboard.press('Enter');
    // журнал не приймає 13: редактор одразу називає межі шкали журналу (1f-2), на сервер нічого не йде;
    // Esc скасовує, у клітинці лишається попереднє
    await expect(page.getByRole('alert').filter({ hasText: /Оцінка в цьому журналі — від 1 до \d+\./ })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(cellAt(grid, row, col)).toHaveText(before);
  });
});
