import { expect, test, type Page } from '@playwright/test';
import { loginWithMockRoles } from './support/mock-auth';

// Dev-сервер компілює сторінки на льоту: перший запуск буває повільним
test.describe.configure({ timeout: 60_000 });

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

/** Аватар у шапці профілю (той, що поруч з імʼям, а не в меню). */
function headerAvatar(page: Page) {
  return page.locator('main [data-initials]').first();
}

test.describe('Профіль: фото й пристрої (моки, P-02/P-05)', () => {
  test('студент ховає фото — шапка переходить на ініціали наживо; завершує інші сесії', async ({ page }) => {
    await loginWithMockRoles(page, 'STUDENT');
    await page.goto('/s/profile');
    await expect(page.getByRole('heading', { level: 1, name: 'Профіль' })).toBeVisible({ timeout: 30_000 });

    const avatar = headerAvatar(page);
    await expect(avatar).toHaveAttribute('data-photo', 'shown');
    const toggle = page.getByRole('switch', { name: 'Показувати фото' });
    await expect(toggle).toBeChecked();
    await toggle.click();
    await expect(page.getByText('Фото сховане: усі бачать ваші ініціали.')).toBeVisible();
    await expect(avatar).toHaveAttribute('data-photo', 'none');
    await toggle.click();
    await expect(avatar).toHaveAttribute('data-photo', 'shown');

    const sessions = page.getByRole('list', { name: 'Активні сесії' });
    await expect(sessions.getByRole('listitem')).toHaveCount(3);
    await expect(sessions.getByRole('listitem').first()).toContainText('Цей пристрій');
    await expectNoHorizontalOverflow(page);

    await page.getByRole('button', { name: 'Вийти на інших пристроях' }).click();
    const dialog = page.getByRole('alertdialog', { name: 'Вийти на інших пристроях?' });
    await expect(dialog).toContainText('до 15 хвилин');
    await dialog.getByRole('button', { name: 'Вийти на інших' }).click();
    await expect(sessions.getByRole('listitem')).toHaveCount(1);
    await expect(page.getByText(/^Завершили 2 сесії на інших пристроях\./)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Вийти на інших пристроях' })).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
  });

  test('викладач завершує одну сесію; без фото в Google — ініціали й пояснення', async ({ page }) => {
    await page.addInitScript(() => window.sessionStorage.setItem('rozklad.mockAvatar', 'none'));
    await loginWithMockRoles(page, 'TEACHER');
    await page.goto('/me/profile');
    await expect(page.getByRole('heading', { level: 1, name: 'Профіль' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/Фото з Google поки немає/)).toBeVisible();
    await expect(headerAvatar(page)).toHaveAttribute('data-photo', 'none');

    await page.getByRole('button', { name: 'Завершити сесію: Safari на iPhone' }).click();
    await expect(page.getByText('Safari на iPhone')).toHaveCount(0);
    await expect(page.getByRole('list', { name: 'Активні сесії' }).getByRole('listitem')).toHaveCount(2);
  });
});
