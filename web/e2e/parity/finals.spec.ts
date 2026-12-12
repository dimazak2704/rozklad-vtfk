import { expect, test, type Locator, type Page } from '@playwright/test';
import { isPhoneProject } from '../support/layout';
import { asTeacher, cellAt, demoGradebookId, expectSaved, openGradebook, startCell } from './support';

test.describe.configure({ timeout: 90_000 });

/** Where the parity run saves its review screenshots (outside the repo; unset = no screenshots). */
const SHOTS = process.env.PW_SHOTS_DIR;

/** Review screenshot after the sheet and the explanation finished their entrance animations. */
async function settledShot(page: Page, options: { path: string; fullPage?: boolean }) {
  await page.waitForTimeout(800);
  await page.screenshot(options);
}

/**
 * SP-17 «Semester final formula» (J-03, lane 3-1b) on the MSW demo gradebook «СТП»: the second student has КП1 4
 * and КП2 5, so the college default (average of КП, round half up) gives 5. In Sheets this is a hand-written
 * formula in a column; here it is a pinned column that explains itself, and a formula editor that shows what changes.
 */
test.describe('SP-17 semester final formula', () => {
  test('the final explains itself: «5 = КП1 4 ×0,5 + КП2 5 ×0,5 = 4,5 → 5»', async ({ page }, info) => {
    await asTeacher(page);
    const view = await openGradebook(page, info);
    let explanation: Locator;
    if (isPhoneProject(info)) {
      await page.getByRole('button', { name: 'Ще дії з журналом' }).click();
      await page.getByRole('menuitem', { name: 'Підсумкові' }).or(page.getByRole('button', { name: 'Підсумкові' })).click();
      const sheet = page.getByRole('dialog', { name: 'Підсумкові за семестр' });
      await sheet.getByRole('list', { name: 'Підсумкові студентів' }).getByRole('button').nth(1).click();
      explanation = sheet.getByTestId('final-explanation');
    } else {
      await expect(view.getByRole('columnheader', { name: 'Підсумкова за семестр' })).toBeVisible();
      const final = view.locator('[data-final="cell"] button').nth(1);
      await expect(final).toHaveText('5');
      await final.click();
      const popover = page.getByRole('dialog', { name: /як вийшла підсумкова$/ });
      await expect(popover.getByRole('link', { name: 'Змінити формулу' })).toBeVisible();
      explanation = popover.getByTestId('final-explanation');
    }
    await expect(explanation).toContainText('5 = КП1 4 ×0,5 + КП2 5 ×0,5 = 4,5 → 5');
    await expect(explanation).toContainText('як у коледжі');
    if (SHOTS) await settledShot(page, { path: `${SHOTS}/sp17-explanation-${info.project.name}.png` });
  });

  test('the formula editor shows who changes before saving, and the grid follows', async ({ page }, info) => {
    await asTeacher(page);
    await page.goto(`/me/journal/settings?gradebook=${demoGradebookId('СТП')}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Налаштування журналу' })).toBeVisible({ timeout: 30_000 });
    await page.getByRole('checkbox', { name: 'Як у коледжі' }).click();
    await page.getByRole('radio', { name: /^КП з вагами/ }).click();
    await expect(page.getByRole('heading', { name: 'Підсумкові не зміняться' })).toBeVisible();
    await page.getByRole('radio', { name: 'Униз' }).click();
    await expect(page.getByRole('heading', { name: /^Зміниться в \d+ студент/ })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Студенти, у яких зміниться підсумкова' })).toContainText('4 = КП1 4 ×0,5 + КП2 5 ×0,5 = 4,5 → 4');
    if (SHOTS) await settledShot(page, { path: `${SHOTS}/sp17-formula-${info.project.name}.png`, fullPage: true });
    await page.getByRole('button', { name: 'Зберегти формулу' }).click();
    await expect(page.getByRole('heading', { name: 'Так рахується зараз' })).toBeVisible();
    // MSW keeps its state in the page: go to the journal through the app, not by reloading
    await page.getByRole('link', { name: /Журнал/ }).first().click();
    await expect(page.getByRole('heading', { level: 1, name: 'Журнал' })).toBeVisible();
    await page.getByRole('link', { name: /^Сучасні технології проєктування/ }).click();
    if (!isPhoneProject(info)) {
      await expect(page.getByRole('grid').locator('[data-final="cell"] button').nth(1)).toHaveText('4', { timeout: 15_000 });
    }
  });

  test('typing 55 in a 12-point journal suggests 5, Enter puts 5', async ({ page }, info) => {
    test.skip(isPhoneProject(info), 'Grades are typed in the grid; the phone sheet has keys, not free text');
    await asTeacher(page);
    const grid = await openGradebook(page, info);
    const { row, col } = await startCell(grid);
    await cellAt(grid, row, col).click();
    await page.keyboard.type('55');
    await expect(page.getByTestId('anomaly-hint')).toHaveText(/Мабуть, 5\? Enter — поставити\./);
    if (SHOTS) await settledShot(page, { path: `${SHOTS}/sp17-anomaly-${info.project.name}.png` });
    await page.keyboard.press('Enter');
    await expect(cellAt(grid, row, col)).toHaveText('5');
    await expectSaved(page);
  });
});
