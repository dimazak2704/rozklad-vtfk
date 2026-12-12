import { expect, test, type Page } from '@playwright/test';
import { asTeacher, cellAt, expectSaved, gradebookPath, startCell, STP_TITLE } from './parity/support';

test.describe.configure({ timeout: 90_000 });

const SHOTS = process.env.PW_SHOTS_DIR;

/** Review screenshot after the sheet and the explanation finished their entrance animations. */
async function settledShot(page: Page, options: { path: string; fullPage?: boolean }) {
  await page.waitForTimeout(800);
  await page.screenshot(options);
}

/**
 * Journal on a tablet and a phone turned sideways (J-09, lane 3-1b): at 768 px the grid stays, with a 160 px name
 * column, and a finger tap opens the grade sheet instead of the keyboard editor; at 915×412 (phone landscape) the
 * phone list is shown, because a grid of 30+ columns does not fit 412 px of height.
 */
test.describe('tablet and phone landscape', () => {
  test('tablet-768: a tap on a cell opens the grade sheet, one tap writes', async ({ page }, info) => {
    test.skip(info.project.name !== 'tablet-768', 'tablet only');
    await asTeacher(page);
    await page.goto(gradebookPath());
    await expect(page.getByRole('heading', { level: 1, name: STP_TITLE })).toBeVisible({ timeout: 30_000 });
    const grid = page.getByRole('grid');
    await expect(grid).toBeVisible({ timeout: 15_000 });
    const name = grid.locator('[role="rowheader"]').first();
    expect(Math.round((await name.boundingBox())?.width ?? 0)).toBe(160);
    const { row, col } = await startCell(grid);
    await cellAt(grid, row, col).tap();
    const sheet = page.getByRole('dialog');
    await expect(sheet.getByRole('group', { name: 'Оцінки' })).toBeVisible();
    if (SHOTS) await settledShot(page, { path: `${SHOTS}/tablet-768-picker.png` });
    await sheet.getByRole('button', { name: '7', exact: true }).click();
    await expect(sheet).toBeHidden();
    await expect(cellAt(grid, row, col)).toHaveText('7');
    await expectSaved(page);
    await expect(page.getByRole('button', { name: 'Скасувати', exact: true })).toBeVisible();
  });

  test('phone landscape 915×412: the phone list, not the grid', async ({ page }, info) => {
    test.skip(info.project.name !== 'phone-412', 'the turned phone of the matrix');
    await page.setViewportSize({ width: 915, height: 412 });
    await asTeacher(page);
    await page.goto(gradebookPath());
    await expect(page.getByRole('heading', { level: 1, name: STP_TITLE })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('list', { name: /^Студенти: / })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('grid')).toHaveCount(0);
    if (SHOTS) await settledShot(page, { path: `${SHOTS}/phone-landscape-915x412.png` });
  });
});
