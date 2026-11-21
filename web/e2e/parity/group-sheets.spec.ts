import { expect, test } from '@playwright/test';
import { asTeacher, openGradebook } from './support';

test.describe.configure({ timeout: 60_000 });

test.describe('SP-24 look at the other sheets of the group, read only', () => {
  test('«Інші журнали групи» lists the group journals; a foreign one opens without editing', async ({ page }, info) => {
    await asTeacher(page);
    await openGradebook(page, info);
    const more = page.getByRole('button', { name: 'Ще дії з журналом' });
    const openGroup = async () => {
      await more.click();
      // мишею — меню, на дотик — шторка з кнопками (MoreMenu)
      await page.getByRole('menuitem', { name: 'Інші журнали групи' }).or(page.getByRole('button', { name: 'Інші журнали групи' })).click();
    };
    await openGroup();

    // фокус у шторці, а не на кнопці меню за нею; одна Esc закриває шторку
    const drawer = page.getByRole('dialog', { name: 'Журнали групи 4КІ1' });
    await expect(drawer.getByRole('button', { name: 'Закрити' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(drawer).toHaveCount(0);
    await openGroup();

    const list = page.getByRole('list', { name: 'Журнали групи 4КІ1' });
    await expect(list).toBeVisible();
    await expect(list.getByRole('link', { name: /Сучасні технології проєктування/ })).toHaveAttribute('aria-current', 'page');
    const foreign = list.getByRole('link').filter({ hasText: 'Лише перегляд' }).first();
    const href = (await foreign.getAttribute('href')) ?? '';
    expect(href).toMatch(/^\/me\/journal\/[\w-]+$/);
    await foreign.click();

    await expect(page).toHaveURL(new RegExp(`${href}$`));
    await expect(page.getByText(/Журнал іншої дисципліни вашої групи: лише для перегляду/)).toBeVisible();
    await expect(page.getByText('Перегляд', { exact: true })).toBeVisible();
    await expect(page.getByRole('toolbar', { name: 'Дії з журналом', exact: true })).toHaveCount(0);
  });
});
