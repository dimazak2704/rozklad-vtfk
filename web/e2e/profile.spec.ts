import { expect, test, type Page } from '@playwright/test';
import { loginWithMockRoles } from './support/mock-auth';

// Dev-сервер компілює сторінки на льоту: перший запуск буває повільним
test.describe.configure({ timeout: 60_000 });

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

/** Мок-сервер з увімкненим ботом (src/mocks/features.ts). */
async function withBot(page: Page) {
  await page.addInitScript(() => window.sessionStorage.setItem('rozklad.mockBot', 'on'));
}

test.describe('Профіль студента (моки)', () => {
  test.beforeEach(async ({ page }) => {
    await withBot(page);
    await loginWithMockRoles(page, 'STUDENT');
  });

  test('з «Ще» чи меню — профіль; Telegram підключається наживо, кільце заповнюється', async ({ page }, testInfo) => {
    await page.goto('/s');
    await expect(page.getByRole('heading', { level: 1, name: 'Сьогодні' })).toBeVisible({ timeout: 30_000 });
    if (testInfo.project.name === 'desktop') {
      await page.getByRole('button', { name: /^Обліковий запис/ }).click();
      await page.getByRole('menuitem', { name: 'Профіль' }).click();
    } else {
      await page.getByRole('navigation', { name: 'Основні розділи' }).getByRole('button', { name: 'Ще' }).click();
      await page.getByRole('dialog', { name: 'Ще' }).getByRole('link', { name: 'Профіль' }).click();
    }
    await expect(page).toHaveURL(/\/s\/profile$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Профіль' })).toBeVisible();
    await expect(page.getByRole('img', { name: 'Профіль готовий: 1 з 2' })).toBeVisible();

    await page.getByRole('button', { name: 'Підключити Telegram' }).click();
    const open = page.getByRole('link', { name: /Відкрити Telegram/ });
    await expect(open).toHaveAttribute('href', /^https:\/\/t\.me\/[A-Za-z0-9_]+\?start=[A-Z2-9]{8}$/);
    // QR — лише там, де телефон наводять на екран (≥ 640 px)
    const qr = page.getByRole('img', { name: 'QR-код для підключення бота' });
    if (testInfo.project.name === 'desktop') await expect(qr).toBeVisible();
    else await expect(qr).toBeHidden();
    await expectNoHorizontalOverflow(page);

    // демо-студент мок-сервера «натискає Start» за кілька секунд; сторінка бачить це опитуванням без перезавантаження
    await expect(page.getByText(/Telegram привʼязано: .+\(@student_demo\)/)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('img', { name: 'Профіль готовий: 2 з 2' })).toBeVisible();
    await expect(open).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
  });
});

test.describe('Профіль викладача (моки)', () => {
  test('з меню облікового запису; пошта, пароль і власний Telegram', async ({ page }) => {
    await withBot(page);
    await loginWithMockRoles(page, 'TEACHER');
    await page.goto('/me/profile');
    await expect(page.getByRole('heading', { level: 1, name: 'Профіль' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('img', { name: /Профіль готовий: \d з 3/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /(Змінити|Встановити) пароль/ })).toBeVisible();
    await expect(page.getByText(/Telegram привʼязано/)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Назад: Сьогодні' }).first()).toBeAttached();
    await expectNoHorizontalOverflow(page);
  });
});
