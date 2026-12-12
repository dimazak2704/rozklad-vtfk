import { expect, test, type Page } from '@playwright/test';
import { isPhoneProject } from '../support/layout';
import { asTeacher, cellAt, demoGradebookId, openGradebook, startCell } from './support';

test.describe.configure({ timeout: 60_000 });

/**
 * A colleague changes a cell: the mock writes it as «Колега Т. В.» and sends `journal.changed` over the open
 * event stream, exactly as core does for another teacher's write (MSW runs in the page, so the call goes from it).
 */
async function colleagueWrites(page: Page, change: { columnId?: string; studentId?: string; grade?: number } = {}) {
  return page.evaluate(
    async ([id, body]) => {
      const response = await fetch(`/api/__mock/journal/gradebooks/${id}/remote-edit`, { method: 'POST', body: JSON.stringify(body) });
      return (await response.json()) as { columnId: string; studentId: string; grade: number; revision: number };
    },
    [demoGradebookId('СТП'), change] as const,
  );
}

test.describe('SP-10 several teachers see changes live', () => {
  test('a colleague’s grade appears without a reload, and the changed cell flashes once', async ({ page }, info) => {
    test.skip(isPhoneProject(info), 'Flash is a grid feature; the phone list rereads the same data');
    await asTeacher(page);
    const grid = await openGradebook(page, info);
    const { row, col } = await startCell(grid);
    const cell = cellAt(grid, row, col);
    await expect(cell).not.toHaveText('11');
    // the event stream is open once the teacher layout signed in; give it a moment to connect
    await page.waitForTimeout(500);
    await colleagueWrites(page, { grade: 11 });
    await expect(cell).toHaveText('11', { timeout: 10_000 });
    await expect(cell.getByTestId('cell-flash')).toHaveCount(1);
  });

  test('the open editor of that cell warns, Esc keeps the colleague’s value', async ({ page }, info) => {
    test.skip(isPhoneProject(info), 'Grades are typed in the grid only');
    await asTeacher(page);
    const grid = await openGradebook(page, info);
    const { row, col } = await startCell(grid);
    await cellAt(grid, row, col).click();
    await page.keyboard.type('3');
    await expect(page.getByRole('combobox', { name: /оцінка й позначка/ })).toBeVisible();
    await page.waitForTimeout(500);
    await colleagueWrites(page, { grade: 11 });
    await expect(page.getByText(/Колега Т\. В\. щойно змінив: тепер «11»/)).toBeVisible({ timeout: 10_000 });
    await page.keyboard.press('Escape');
    await expect(cellAt(grid, row, col)).toHaveText('11');
  });

  test('on a phone the list shows the colleague’s grade without a reload', async ({ page }, info) => {
    test.skip(!isPhoneProject(info), 'Phone list only');
    await asTeacher(page);
    const list = await openGradebook(page, info);
    await page.waitForTimeout(500);
    const first = list.getByRole('listitem').first();
    await expect(first).not.toContainText('11');
    // the colleague changes the first student in the last started pair, the column the list opens on
    await colleagueWrites(page, { grade: 11 });
    await expect(first).toContainText('11', { timeout: 10_000 });
  });
});
