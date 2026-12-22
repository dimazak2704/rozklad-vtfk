import { expect, test, type Locator, type Page } from '@playwright/test';
import { loginWithMockRoles } from './support/mock-auth';

/**
 * Сповіщення про попереднє рішення висить унизу 8 с і лягало на кнопку дії наступної пари: під рукою замість
 * «Надіслати прохання» опинялось «Скасувати». Кнопка має лишатися над ним.
 */
const ACTION = /^(Надіслати прохання|Застосувати)$/;

async function gapAbove(page: Page, action: Locator): Promise<number> {
  const button = await action.boundingBox();
  const toast = await page.locator('[data-sonner-toast]').first().boundingBox();
  return button && toast ? toast.y - (button.y + button.height) : Number.NaN;
}

test('сповіщення про попереднє рішення не накриває кнопку дії наступної пари', async ({ page, isMobile }) => {
  await loginWithMockRoles(page, 'DISPATCHER');
  await page.clock.setFixedTime(new Date('2026-11-09T08:05:00Z'));
  // на 1440×900 розгорнутий варіант до сповіщення не дістає; нижче вікно — звичайний ноутбук із панелями браузера
  await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1440, height: 700 });
  await page.goto('/admin/changes?date=2026-11-10');
  if (isMobile) await page.getByRole('button', { name: /^Крисак Л\. В\./ }).first().click();

  const open = page.getByRole('button').filter({ hasText: 'Потрібне рішення' });
  const list = page.getByRole('list', { name: 'Варіанти' });
  const action = list.getByRole('button', { name: ACTION });
  await open.first().click();
  await action.click();
  await expect(page.locator('[data-sonner-toast]')).toBeVisible();
  if (isMobile) await page.getByRole('dialog').getByRole('button', { name: 'Закрити' }).click();

  const clear = async (what: string) => {
    await expect.poll(() => gapAbove(page, action), { message: what }).toBeGreaterThanOrEqual(0);
    await expect(action, what).toBeInViewport({ ratio: 1 });
  };
  // усе, що розгортається над кнопкою, опускає її до самого низу вікна
  await open.nth(1).click();
  await clear('щойно відкрита пара');
  await list.getByRole('button', { name: 'Розклад дня' }).click();
  await expect(list.getByRole('group', { name: /^Розклад дня:/ })).toBeVisible();
  await clear('розклад дня');
  await list.getByText('Чому цей варіант').first().click();
  await clear('пояснення варіанта');
  // останній у списку: під ним уже нічого немає, а місце над сповіщенням однаково є
  await list.locator('button[aria-pressed]').last().click();
  await clear('останній варіант');
});
