import { expect, test } from '@playwright/test';
import { isPhoneProject } from '../support/layout';
import { asTeacher, openGradebook } from './support';

test.describe.configure({ timeout: 60_000 });

/** «4,38» or «—»: the row average with two decimals, as the Sheets AVERAGE column showed it. */
const AVERAGE = /^(\d,\d\d|—)$/;

test.describe('SP-12 row average and absence count columns', () => {
  test('summary columns stay pinned on the right and sort by absences', async ({ page }, info) => {
    test.skip(isPhoneProject(info), 'Row summaries are grid columns; the phone column list (lane 2-2) shows one column at a time');
    await asTeacher(page);
    const grid = await openGradebook(page, info);
    const firstRow = grid.locator('[role="row"][data-student]').first();
    await expect(firstRow.locator('[data-summary="average"]')).toHaveText(AVERAGE);
    await expect(firstRow.getByRole('gridcell', { name: /^Пропуски, годин: / })).toBeVisible();

    // scrolled to the first pair, the summary is still on screen at the right edge
    await grid.evaluate((element) => {
      element.scrollLeft = 0;
    });
    const box = await firstRow.locator('[data-summary="lates"]').boundingBox();
    const view = await grid.boundingBox();
    expect(box && view ? box.x + box.width : 0).toBeGreaterThan((view?.x ?? 0) + (view?.width ?? 0) - 80);

    await grid.getByRole('button', { name: 'Пропуски, годин: сортувати' }).click();
    await expect(page).toHaveURL(/sort=absences-desc/);
    const hours = () =>
      grid
        .locator('[role="row"][data-student] [data-summary="absences"]')
        .evaluateAll((cells) => cells.map((cell) => Number((cell.textContent ?? '').replace('*', ''))));
    await expect.poll(async () => (await hours()).length).toBeGreaterThan(3);
    await expect.poll(async () => {
      const list = await hours();
      return list.every((value, index) => index === 0 || (list[index - 1] ?? 0) >= value);
    }).toBe(true);
    console.log('absence hours, sorted:', (await hours()).join(' '));
  });
});
