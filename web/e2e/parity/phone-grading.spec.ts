import { expect, test } from '@playwright/test';
import { isPhoneProject } from '../support/layout';
import { asTeacher, openGradebook } from './support';

test.describe.configure({ timeout: 90_000 });

/**
 * SP-16: in Sheets a teacher could put a grade from the phone app. Here the journal on a phone is one column as a
 * list; a tap on a student opens the sheet with the grade keys of the gradebook's scale and the marks, one tap
 * writes, the cell history says «з телефона». Phone-only by design: the desktop has the grid (other specs).
 */
test.describe('SP-16 grade from the phone', () => {
  test('a tap on a student and a tap on a grade: the value is in the list and the history says «з телефона»', async ({ page }, info) => {
    test.skip(!isPhoneProject(info), 'the habit is about a phone; the grid on a wide screen is covered by the other parity specs');
    await asTeacher(page);
    const list = await openGradebook(page, info);
    const row = list.getByRole('button', { name: / Змінити$/ }).nth(3);
    await row.click();
    const sheet = page.getByRole('dialog');
    const keys = sheet.getByRole('group', { name: 'Оцінки' }).getByRole('button');
    // журнал з демо-оцінками 12-бальний (D-F1): клавіші 12…1
    await expect(keys.first()).toHaveText('12');
    await keys.filter({ hasText: /^10$/ }).click();
    await expect(sheet).toBeHidden();
    await expect(row).toHaveAccessibleName(/: 10\. Змінити$/);

    await row.click();
    await page.getByRole('dialog').getByRole('button', { name: 'Історія' }).click();
    const history = page.getByRole('dialog', { name: 'Історія клітинки' });
    await expect(history.getByRole('list', { name: 'Зміни клітинки, нові зверху' }).getByRole('listitem').first()).toContainText('з телефона');
  });
});
