import { expect, test, type Page } from '@playwright/test';
import { loginWithMockRoles } from './support/mock-auth';

// Dev-сервер компілює сторінки на льоту: перший запуск буває повільним
test.describe.configure({ timeout: 60_000 });

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

test.describe('Матриця налаштувань сповіщень (моки, P-03)', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => window.sessionStorage.setItem('rozklad.mockBot', 'on'));
  });

  test('викладач: на телефоні — список видів, від 1280 — таблиця', async ({ page }, testInfo) => {
    await loginWithMockRoles(page, 'TEACHER');
    if (testInfo.project.name === 'desktop') await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/me/notifications');
    await expect(page.getByRole('heading', { level: 1, name: 'Сповіщення' })).toBeVisible({ timeout: 30_000 });
    const toggle = page.getByRole('switch', { name: 'Вам поставили заміну — Пошта' });
    await expect(toggle).toBeVisible();
    if (testInfo.project.name === 'desktop') {
      await expect(page.getByRole('table', { name: 'Викладачу' })).toBeVisible();
      await expect(page.getByRole('columnheader', { name: 'Telegram' }).first()).toBeVisible();
    } else {
      await expect(page.getByRole('table')).toHaveCount(0);
      await expect(page.getByText('Одразу: у Telegram і на пошту.').first()).toBeVisible();
    }
    await expectNoHorizontalOverflow(page);

    await toggle.click();
    await expect(toggle).not.toBeChecked();
    await expect(page.getByText('«Вам поставили заміну» більше не приходить на пошту')).toBeVisible();
    await page.getByRole('button', { name: 'Скасувати' }).click();
    await expect(toggle).toBeChecked();
  });

  test('застаріле збереження показує повідомлення з поясненням', async ({ page }) => {
    await loginWithMockRoles(page, 'TEACHER');
    await page.goto('/me/notifications');
    const toggle = page.getByRole('switch', { name: 'Нова заява щодо рейтингу — Telegram' });
    await expect(toggle).toBeVisible({ timeout: 30_000 });
    // ті самі налаштування зберегли в іншій вкладці: версія на «сервері» вже новіша за ту, що на сторінці
    const status = await page.evaluate(async () => {
      const response = await fetch('/api/notify/preferences/me', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ version: 0, quietHours: { enabled: true, from: '23:00', to: '07:00' } }),
      });
      return response.status;
    });
    expect(status).toBe(200);
    await toggle.click();
    const alert = page.getByRole('alert').filter({ hasText: 'Налаштування щойно змінили в іншій вкладці' });
    await expect(alert).toBeVisible();
    // стан перечитано: тепер видно час, збережений в «іншій вкладці»
    await expect(page.getByLabel('З', { exact: true })).toHaveValue('23:00');
    await expect(toggle).toBeChecked();
    await alert.getByRole('button', { name: 'Зрозуміло' }).click();
    await expect(alert).toHaveCount(0);
  });

  test('студент: свої види без пошти й без горизонтальної прокрутки', async ({ page }) => {
    await loginWithMockRoles(page, 'STUDENT');
    await page.goto('/s/notifications?mockRole=STUDENT');
    await expect(page.getByRole('heading', { level: 1, name: 'Сповіщення' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('switch', { name: 'Нові оцінки — Telegram' })).toBeVisible();
    await expect(page.getByRole('switch', { name: 'Листи на пошту' })).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
  });
});
