import { expect, test, type Page } from '@playwright/test';

// Dev-сервер компілює сторінки на льоту: перший запуск буває повільним
test.describe.configure({ timeout: 60_000 });

/** Той самий ключ, що MOCK_ROLES_STORAGE_KEY у src/auth/roles.ts. */
const MOCK_ROLES_STORAGE_KEY = 'rozklad.mockRoles';
const READ_ONLY = 'Лише перегляд: змінювати може адміністратор.';

/**
 * «Входить» диспетчером у мок-режимі. support/mock-auth.ts знає лише ADMIN і TEACHER, тож ролі пишемо самі:
 * так само в sessionStorage до запуску застосунку на кожній навігації.
 */
async function loginAs(page: Page, roles: string): Promise<void> {
  await page.addInitScript(([key, value]) => window.sessionStorage.setItem(key, value), [MOCK_ROLES_STORAGE_KEY, roles] as const);
}

test.describe('Диспетчер (моки)', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page, 'DISPATCHER');
  });

  test('щоденна робота відкрита: «Заміни» з кнопкою «Додати відсутність»', async ({ page }) => {
    await page.goto('/admin/changes');
    await expect(page.getByRole('heading', { level: 1, name: 'Заміни' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Додати відсутність' }).first()).toBeEnabled();
    await expect(page.getByText(READ_ONLY)).toHaveCount(0);
  });

  test('«Доступи» — лише перегляд: список є, надати чи змінити доступ нічим', async ({ page }) => {
    await page.goto('/admin/access');
    await expect(page.getByRole('heading', { level: 1, name: 'Доступи' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('note')).toHaveText(READ_ONLY);
    // на телефоні замість таблиці — список, тож шукаємо видимий рядок будь-якого виду
    await expect(page.locator('tr:visible, li:visible').filter({ hasText: 'Диспетчер Розкладу' }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Надати доступ' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Дії/ })).toHaveCount(0);
  });

  test('«Налаштування» — лише перегляд: значення текстом, без полів і кнопки «Зберегти»', async ({ page }) => {
    await page.goto('/admin/settings');
    await expect(page.getByRole('heading', { level: 1, name: 'Налаштування' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('note')).toHaveText(READ_ONLY);
    await expect(page.locator('dd').filter({ hasText: 'Заступник директора з НР' }).first()).toBeVisible();
    await expect(page.getByRole('textbox')).toHaveCount(0);
    await expect(page.getByRole('radio')).toHaveCount(0);
    await expect(page.getByRole('switch')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Зберегти' })).toHaveCount(0);
  });

  test('кабінет відкривається: без привʼязаного викладача — шлях назад до панелі', async ({ page }) => {
    await page.goto('/me');
    await expect(page.getByText('Обліковий запис ще не повʼязаний з викладачем.')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('link', { name: 'До панелі диспетчера' })).toHaveAttribute('href', '/admin');
  });
});

test.describe('Диспетчер, що ще й викладає (моки)', () => {
  test('бачить свій розклад у кабінеті й панель диспетчера', async ({ page }) => {
    await loginAs(page, 'DISPATCHER,TEACHER');
    await page.goto('/me');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('Обліковий запис ще не повʼязаний з викладачем.')).toHaveCount(0);
    await page.goto('/admin/changes');
    await expect(page.getByRole('heading', { level: 1, name: 'Заміни' })).toBeVisible({ timeout: 30_000 });
  });
});

test.describe('Адміністратор надає роль диспетчера (моки)', () => {
  test('вибір «Диспетчер» у «Надати доступ» — і рядок з роллю в списку', async ({ page }) => {
    await loginAs(page, 'ADMIN');
    await page.goto('/admin/access');
    await expect(page.getByRole('heading', { level: 1, name: 'Доступи' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('note')).toHaveCount(0);
    await page.getByRole('button', { name: 'Надати доступ' }).click();
    const dialog = page.getByRole('dialog', { name: 'Надати доступ' });
    await dialog.getByRole('radio', { name: 'Диспетчер' }).click();
    await dialog.getByRole('textbox', { name: /E-mail/ }).fill('office@vtc.vn.ua');
    await dialog.getByRole('textbox', { name: /Ім’я/ }).fill('Нова Диспетчерка');
    await dialog.getByRole('button', { name: 'Надати доступ' }).click();
    await page.getByRole('dialog', { name: 'Доступ надано' }).getByRole('button', { name: 'Готово' }).click();
    await expect(page.locator('tr:visible, li:visible').filter({ hasText: 'office@vtc.vn.ua' }).first()).toContainText('Диспетчер');
  });
});
