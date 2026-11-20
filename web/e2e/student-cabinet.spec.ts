import { expect, test, type Page } from '@playwright/test';
import { loginWithMockRoles } from './support/mock-auth';

// Dev-сервер компілює сторінки на льоту: перший запуск буває повільним
test.describe.configure({ timeout: 60_000 });

/** Сторінка не ширша за вікно: на телефоні горизонтальна прокрутка — це зламаний макет. */
async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

test.describe('Кабінет студента (моки)', () => {
  test.beforeEach(async ({ page }) => {
    await loginWithMockRoles(page, 'STUDENT');
  });

  test('«Сьогодні»: група й підгрупа, пари дня, нижня панель кабінету на телефоні', async ({ page }, testInfo) => {
    await page.goto('/s');
    await expect(page.getByRole('heading', { level: 1, name: 'Сьогодні' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('4КІ1, 1 підгрупа')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Розклад групи на тиждень' })).toHaveAttribute('href', /\/g\/.+\?sub=1$/);
    if (testInfo.project.name !== 'desktop') {
      const tabs = page.getByRole('navigation', { name: 'Основні розділи' });
      await expect(tabs.getByRole('link', { name: 'Сьогодні' })).toHaveAttribute('aria-current', 'page');
    }
    await expectNoHorizontalOverflow(page);
  });

  test('панель диспетчера повертає в кабінет із поясненням', async ({ page }) => {
    await page.goto('/admin');
    await expect(page).toHaveURL(/\/s$/, { timeout: 30_000 });
    await expect(page.getByText('Цей розділ для диспетчерів')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: 'Сьогодні' })).toBeVisible();
  });

  test('кабінет викладача теж повертає в /s', async ({ page }) => {
    await page.goto('/me');
    await expect(page).toHaveURL(/\/s$/, { timeout: 30_000 });
    await expect(page.getByText('Цей розділ для викладачів')).toBeVisible();
  });
});

test.describe('Кабінет студента для персоналу (моки)', () => {
  test('викладач у /s бачить пояснення, а не кабінет', async ({ page }) => {
    await loginWithMockRoles(page, 'TEACHER');
    await page.goto('/s');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('4КІ1, 1 підгрупа')).toHaveCount(0);
    await expect(page).toHaveURL(/\/s$/);
  });
});
