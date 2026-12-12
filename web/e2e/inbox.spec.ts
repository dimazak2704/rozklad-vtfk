import { expect, test, type Page } from '@playwright/test';
import { loginWithMockRoles } from './support/mock-auth';

// Dev-сервер компілює сторінки на льоту: перший запуск буває повільним
test.describe.configure({ timeout: 60_000 });

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

test.describe('Центр сповіщень (моки, P-04)', () => {
  test('студент: дзвіночок з лічильником, сповіщення веде туди й гасить лічильник', async ({ page }) => {
    await loginWithMockRoles(page, 'STUDENT');
    await page.goto('/s/profile');
    const bell = page.getByRole('button', { name: 'Сповіщення, 2 непрочитані' });
    await expect(bell).toBeVisible({ timeout: 30_000 });
    await expectNoHorizontalOverflow(page);

    await bell.click();
    const panel = page.getByRole('dialog', { name: 'Сповіщення' });
    await panel.getByRole('link', { name: /Нові оцінки за сьогодні/ }).click();
    await expect(page).toHaveURL(/\/s$/);
    await expect(page.getByRole('button', { name: 'Сповіщення, 1 непрочитане' })).toBeVisible();
  });

  test('викладач: «Усі сповіщення» відкриває «Вхідні», «Прочитати все» гасить дзвіночок', async ({ page }) => {
    await loginWithMockRoles(page, 'TEACHER');
    await page.goto('/me');
    await page.getByRole('button', { name: 'Сповіщення, 2 непрочитані' }).click({ timeout: 30_000 });
    await page.getByRole('dialog', { name: 'Сповіщення' }).getByRole('link', { name: 'Усі сповіщення' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Вхідні' })).toBeVisible();
    await expect(page.getByRole('main').getByText('2 непрочитані')).toBeVisible();

    // панель дзвіночка ще може догравати закриття: дія сторінки — у main
    const main = page.getByRole('main');
    await main.getByRole('button', { name: 'Прочитати все' }).click();
    await expect(page.getByRole('button', { name: 'Сповіщення', exact: true })).toBeVisible();
    await expect(main.getByRole('button', { name: 'Прочитати все' })).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
  });

  test('диспетчер: дзвіночок у верхній панелі веде на «Вхідні» кабінету', async ({ page }) => {
    await loginWithMockRoles(page, 'ADMIN');
    await page.goto('/admin');
    await page.getByRole('button', { name: /^Сповіщення/ }).click({ timeout: 30_000 });
    await page.getByRole('dialog', { name: 'Сповіщення' }).getByRole('link', { name: 'Усі сповіщення' }).click();
    await expect(page).toHaveURL(/\/me\/inbox$/);
    await expectNoHorizontalOverflow(page);
  });
});
