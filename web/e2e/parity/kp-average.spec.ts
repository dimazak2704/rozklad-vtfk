import { expect, test, type Page } from '@playwright/test';
import { isPhoneProject } from '../support/layout';
import { asTeacher, openGradebook } from './support';

test.describe.configure({ timeout: 60_000 });

/** Formula of the breakdown, as the teacher reads it out: «4 = (5+4+3+4)/4 = 4,0 → 4». */
const FORMULA = /^\d+(,\d)? = (\([\d,+]+\)\/\d+ = [\d,]+|[\d,]+) → \d+(,\d)?$/;

/** On a phone the КП column is picked in the column list, then a student row opens the sheet. */
async function openKpOnPhone(page: Page) {
  await page.getByRole('combobox', { name: 'Стовпець журналу' }).click();
  await page.getByRole('option', { name: /^КП1/ }).click();
  return page.getByRole('list', { name: 'Студенти: КП1' });
}

test.describe('SP-09 the КП average explains itself', () => {
  test('a КП cell opens its breakdown: the formula, the grades of the period, the own value with its reason', async ({ page }, info) => {
    await asTeacher(page);
    const view = await openGradebook(page, info);
    if (isPhoneProject(info)) {
      const list = await openKpOnPhone(page);
      await list.getByRole('button', { name: /Як вийшло$/ }).nth(1).click();
    } else {
      // the КП column stands apart: a heavier left border and its own header «КП1»
      await expect(view.getByRole('button', { name: /^КП1, .*: середнє оцінок періоду$/ })).toBeVisible();
      await view.locator('[role="gridcell"][data-kind="control-period"][aria-label*=", КП1:"]').nth(1).dblclick();
    }
    const sheet = page.getByRole('dialog', { name: /^КП1: / });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByTestId('kp-formula')).toHaveText(FORMULA);
    await expect(sheet.getByRole('list', { name: 'Оцінки періоду' })).toBeVisible();
    // the first student carries the demo own value with a reason
    await sheet.getByRole('button', { name: /^Бондаренко/ }).click();
    await expect(sheet).toContainText('Своє значення 10 замість');
  });

  test('another rounding changes the values before saving and stays after it', async ({ page }, info) => {
    test.skip(isPhoneProject(info), 'The same dialog on a phone is covered by the first test');
    await asTeacher(page);
    const grid = await openGradebook(page, info);
    await grid.locator('[role="gridcell"][data-kind="control-period"]').nth(2).dblclick();
    const dialog = page.getByRole('dialog', { name: /^КП/ });
    await dialog.getByRole('button', { name: /^Як рахувати/ }).click();
    await dialog.getByRole('radio', { name: 'Вгору' }).click();
    await expect(dialog).toContainText('4,1 → 5');
    await dialog.getByRole('button', { name: 'Зберегти' }).click();
    await expect(dialog).toHaveCount(0);
    await grid.locator('[role="gridcell"][data-kind="control-period"]').nth(2).dblclick();
    await page.getByRole('dialog', { name: /^КП/ }).getByRole('button', { name: /^Як рахувати/ }).click();
    await expect(page.getByRole('dialog', { name: /^КП/ }).getByRole('radio', { name: 'Вгору' })).toBeChecked();
  });

  test('the period filter keeps the columns of КП1 only', async ({ page }, info) => {
    test.skip(isPhoneProject(info), 'On a phone the filter narrows the column picker; the grid check is enough');
    await asTeacher(page);
    const grid = await openGradebook(page, info);
    const all = Number(await grid.getAttribute('aria-colcount'));
    await page.getByRole('radio', { name: 'КП1' }).click();
    await expect(page).toHaveURL(/range=kp1/);
    await expect.poll(async () => Number(await page.getByRole('grid').getAttribute('aria-colcount'))).toBeLessThan(all);
    await expect(page.getByRole('grid').getByRole('button', { name: /^КП2/ })).toHaveCount(0);
  });
});
