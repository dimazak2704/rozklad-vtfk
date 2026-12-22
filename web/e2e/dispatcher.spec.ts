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

  // «Заміни» відкриваються на сьогодні, а у вихідний там лише перехід до наступного навчального дня:
  // день фіксуємо до навігації, щоб перевірка не залежала від дня запуску (понеділок 9 листопада, 10:05 за Києвом)
  test('щоденна робота відкрита: «Заміни» з кнопкою «Додати відсутність», форма відкривається', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-11-09T08:05:00Z'));
    await page.goto('/admin/changes');
    await expect(page.getByRole('heading', { level: 1, name: 'Заміни' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/вихідний, пар немає/)).toHaveCount(0);
    const add = page.getByRole('button', { name: 'Додати відсутність' }).first();
    await expect(add).toBeEnabled();
    await expect(page.getByText(READ_ONLY)).toHaveCount(0);
    await add.click();
    const form = page.getByRole('dialog', { name: 'Нова відсутність' });
    await expect(form).toBeVisible();
    await expect(form.getByRole('combobox', { name: 'Викладач' })).toBeEnabled();
    await expect(form.getByRole('button', { name: 'Додати відсутність' })).toBeVisible();
  });

  test('у суботу «Заміни» ведуть до наступного навчального дня, і там дія доступна', async ({ page }) => {
    // субота 7 листопада 2026, 10:05 за Києвом
    await page.clock.setFixedTime(new Date('2026-11-07T08:05:00Z'));
    await page.goto('/admin/changes');
    await expect(page.getByRole('heading', { level: 1, name: 'Заміни' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/^Субота, 7\s+листопада — вихідний, пар немає\.$/i)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Додати відсутність' })).toHaveCount(0);

    await page.getByRole('button', { name: /^До понеділка, 9\s+листопада$/ }).click();
    await expect(page.getByText(/вихідний, пар немає/)).toHaveCount(0);
    const add = page.getByRole('button', { name: 'Додати відсутність' }).first();
    await expect(add).toBeEnabled();
    await expect(page.getByText(READ_ONLY)).toHaveCount(0);
    await add.click();
    await expect(page.getByRole('dialog', { name: 'Нова відсутність' })).toBeVisible();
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
    // розділів кабінету в меню немає: подавати відсутності й побажання нікому, тож лишаються розділи сайту
    await expect(page.getByRole('navigation', { name: 'Кабінет викладача' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Відсутності' })).toHaveCount(0);
    await expect(page.getByRole('navigation').getByRole('link', { name: 'Заміни' }).filter({ visible: true }).first()).toBeVisible();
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
