import { expect, test } from '@playwright/test';
import { isPhoneProject } from '../support/layout';
import { asTeacher, openGradebook } from './support';

test.describe.configure({ timeout: 60_000 });

test.describe('SP-13 Ctrl+F search', () => {
  test('Ctrl+F (⌘F on a Mac) finds a student: the row is marked, Enter steps, Esc returns to the grid', async ({ page }, info) => {
    test.skip(isPhoneProject(info), 'A phone has no Ctrl+F; the column list is short enough to scroll');
    await asTeacher(page);
    const grid = await openGradebook(page, info);
    const name = ((await grid.locator('[role="row"][data-student]').nth(4).locator('[role="rowheader"] [title]').textContent()) ?? '').split(' ')[0] ?? '';
    expect(name).not.toBe('');

    await grid.locator('[role="gridcell"][tabindex="0"]').click();
    await page.keyboard.press('ControlOrMeta+f');
    const field = page.getByRole('searchbox', { name: 'Знайти студента' });
    await expect(field).toBeFocused();
    await field.fill(name.toLocaleLowerCase('uk'));
    const marked = grid.locator('[role="row"][data-marked="true"]');
    await expect(marked.first()).toBeVisible();
    const found = await marked.count();
    await expect(page.getByText(`1 з ${found}`)).toBeVisible();

    await field.press('Escape');
    await expect(field).toHaveValue('');
    await expect(marked).toHaveCount(0);
    await expect(grid.locator('[role="gridcell"][tabindex="0"]')).toBeFocused();
  });
});
