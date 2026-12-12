import { expect, test, type Page } from '@playwright/test';
import { loginWithMockRoles } from './support/mock-auth';

// Dev-сервер компілює сторінки на льоту: перший запуск буває повільним
test.describe.configure({ timeout: 90_000 });

/** Thursday 19.11.2026, 10:00 in Kyiv: inside the demo semester (the same day as the parity specs). */
const DEMO_NOW = new Date('2026-11-19T08:00:00Z');

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

const unexcusedOf = async (page: Page) => {
  const text = await page.getByRole('list', { name: 'Студенти від порогу пропусків' }).getByRole('button').first().locator('.figures').first().innerText();
  return Number.parseInt(text, 10);
};

test.describe('«Моя група» куратора (моки)', () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(DEMO_NOW);
    await loginWithMockRoles(page, 'TEACHER');
  });

  test('пункт «Моя група» у шапці кабінету веде в огляд', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'на телефоні пункт у «Ще»');
    await page.goto('/me');
    await page.getByRole('navigation', { name: 'Кабінет викладача' }).getByRole('link', { name: 'Моя група' }).click();
    await expect(page.getByRole('heading', { level: 1, name: '4КІ1' })).toBeVisible({ timeout: 30_000 });
  });

  test('огляд: довідка зменшує години без причини', async ({ page }) => {
    await page.goto('/me/curator');
    await expect(page.getByRole('heading', { level: 1, name: '4КІ1' })).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-fact="warn"]')).toContainText('від 20 год');

    const before = await unexcusedOf(page);
    expect(before).toBeGreaterThanOrEqual(40);
    await page.getByRole('list', { name: 'Студенти від порогу пропусків' }).getByRole('button').first().click();
    const sheet = page.getByRole('dialog');
    await sheet.getByRole('button', { name: /^Додати довідку на / }).first().click();

    const form = page.getByRole('dialog', { name: 'Нова довідка' });
    await expect(form).toBeVisible();
    await form.getByRole('button', { name: 'Зберегти' }).click();
    await expect(page.getByText(/^Довідку збережено: \d+\s+годин/)).toBeVisible();

    // шторка студента повертається з новими годинами; після закриття — менші години в огляді
    await page.getByRole('dialog').getByRole('button', { name: 'Закрити' }).click();
    await expect.poll(() => unexcusedOf(page)).toBeLessThan(before);
    await expectNoHorizontalOverflow(page);
  });

  test('320 px: матриця стає картками студентів без бічної прокрутки', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 720 });
    await page.goto('/me/curator');
    await expect(page.getByRole('heading', { level: 1, name: '4КІ1' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('attendance-cards')).toBeVisible();
    await expect(page.getByTestId('attendance-table')).toBeHidden();
    await expectNoHorizontalOverflow(page);
  });

  test('сторінка пропусків: за дисциплінами в адресі, довідки зі списку', async ({ page }) => {
    await page.goto('/me/curator');
    await expect(page.getByRole('heading', { level: 1, name: '4КІ1' })).toBeVisible({ timeout: 30_000 });
    await page.getByRole('link', { name: 'Детально й довідки' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Пропуски 4КІ1' })).toBeVisible();
    await page.getByRole('radio', { name: 'За дисциплінами' }).click();
    await expect(page).toHaveURL(/by=discipline/);
    await expect(page.getByRole('list', { name: 'Довідки' }).getByRole('listitem')).toHaveCount(2);
  });
  test('куратор на телефоні фільтрує «ризик», відкриває картку й додає нотатку (2-5b)', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone-360', 'сценарій телефона 360 px');
    await page.goto('/me/curator');
    await page.getByRole('navigation', { name: 'Розділи групи' }).getByRole('link', { name: 'Студенти' }).click();
    await page.getByRole('radio', { name: /^Ризик/ }).click();
    await expect(page).toHaveURL(/filter=risk/);
    const list = page.getByRole('list', { name: 'Студенти групи' });
    await expect(list.getByText(/поріг —/).first()).toBeVisible({ timeout: 30_000 });
    await expectNoHorizontalOverflow(page);

    await list.getByRole('link').first().click();
    await expect(page.getByRole('list', { name: 'Причини ризику' })).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Додати нотатку' }).click();
    await page.getByRole('textbox', { name: /Нова нотатка/ }).fill('Демо-дані: зустріч з батьками в четвер');
    await page.getByRole('button', { name: 'Додати нотатку' }).click();
    await expect(page.getByRole('list', { name: 'Нотатки куратора' }).getByText('Демо-дані: зустріч з батьками в четвер')).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
});
