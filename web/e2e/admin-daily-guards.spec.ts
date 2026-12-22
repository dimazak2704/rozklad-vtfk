import { expect, test, type Page } from '@playwright/test';
import { loginWithMockRoles } from './support/mock-auth';

/**
 * Щоденні екрани диспетчера не гублять роботу мовчки: незбережені примітки розпорядження переживають спробу
 * опублікувати чи піти на іншу дату, а шторка пари на вузькому екрані після закриття повертає до картки
 * відсутнього і фокус на рядок пари — навіть якщо пару відкрили посиланням із «Сьогодні».
 */
test.describe.configure({ timeout: 120_000 });

const NOTE = 'Практика у спортзалі';

async function openOrders(page: Page): Promise<void> {
  await loginWithMockRoles(page, 'DISPATCHER');
  await page.clock.setFixedTime(new Date('2026-11-09T05:40:00Z'));
  await page.goto('/admin/orders');
  await page.getByRole('button', { name: 'Додати примітку' }).click();
  await page.getByRole('textbox', { name: 'Примітка 1' }).fill(NOTE);
}

test('публікація з незбереженою приміткою спершу зберігає її, і примітка є в опублікованому документі', async ({ page }) => {
  await openOrders(page);
  await page.getByRole('button', { name: /^Опублікувати №/ }).click();
  const ask = page.getByRole('alertdialog', { name: 'Спершу зберегти примітки?' });
  await ask.getByRole('button', { name: 'Залишитися' }).click();
  await expect(ask).toBeHidden();
  await expect(page.getByRole('dialog', { name: 'Опублікувати розпорядження?' })).toBeHidden();

  await page.getByRole('button', { name: /^Опублікувати №/ }).click();
  await ask.getByRole('button', { name: 'Зберегти примітки' }).click();
  const publish = page.getByRole('dialog', { name: 'Опублікувати розпорядження?' });
  await publish.getByRole('button', { name: /^Опублікувати/ }).click();
  await expect(publish).toBeHidden();
  await expect(page.getByRole('main').getByText(NOTE).first()).toBeVisible();
});

test('інший день у верхній панелі з незбереженою приміткою питає, і «Залишитися» лишає день і примітку', async ({ page }) => {
  await openOrders(page);
  await page.getByRole('button', { name: 'Наступний день' }).first().click();
  const ask = page.getByRole('alertdialog', { name: 'Піти без збереження?' });
  await ask.getByRole('button', { name: 'Залишитися' }).click();
  await expect(ask).toBeHidden();
  await expect(page).toHaveURL(/\/admin\/orders$/);
  await expect(page.getByRole('textbox', { name: 'Примітка 1' })).toHaveValue(NOTE);

  await page.getByRole('button', { name: 'Наступний день' }).first().click();
  await ask.getByRole('button', { name: 'Піти без збереження' }).click();
  await expect(page).toHaveURL(/date=2026-11-10/);
  await expect(page.getByRole('textbox', { name: 'Примітка 1' })).toHaveCount(0);
});

async function openChanges(page: Page, isMobile: boolean): Promise<void> {
  await loginWithMockRoles(page, 'DISPATCHER');
  await page.clock.setFixedTime(new Date('2026-11-09T08:05:00Z'));
  // планшет: шторка праворуч; телефон (проєкт mobile) — знизу
  if (!isMobile) await page.setViewportSize({ width: 768, height: 1024 });
}

const lessonRow = (page: Page) => page.getByRole('button', { name: /3Ф/ }).filter({ hasText: 'Потрібне рішення' });

test('шторка пари, відкрита з «Сьогодні», після закриття лишає картку відсутнього і фокус на парі', async ({ page, isMobile }) => {
  await openChanges(page, isMobile);
  await page.goto('/admin');
  await page.getByRole('link', { name: /3Ф/ }).filter({ hasText: 'Крисак' }).first().click();
  const sheet = page.getByRole('dialog', { name: '3Ф (1 п/г), 4 пара' });
  await expect(sheet).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(page).toHaveURL(/absence=/);
  await expect(page).not.toHaveURL(/lesson=/);
  await expect(page.getByRole('heading', { name: 'Крисак Л. В.' })).toBeVisible();
  await expect(lessonRow(page)).toBeFocused();

  // і так само хрестиком
  await page.keyboard.press('Enter');
  await sheet.getByRole('button', { name: 'Закрити' }).click();
  await expect(sheet).toBeHidden();
  await expect(lessonRow(page)).toBeFocused();
});

test('шторка стає колонкою, коли вікно ширшає: фокус переходить на обрану пару, а не на початок сторінки', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Розширення вікна перевіряємо з планшета');
  await openChanges(page, isMobile);
  await page.goto('/admin/changes?date=2026-11-09');
  await page.getByRole('button', { name: /^Крисак Л\. В\./ }).first().click();
  await lessonRow(page).focus();
  await page.keyboard.press('Enter');
  const sheet = page.getByRole('dialog', { name: '3Ф (1 п/г), 4 пара' });
  await expect(sheet).toBeVisible();
  await page.keyboard.press('Tab');

  await page.setViewportSize({ width: 1100, height: 900 });
  await expect(sheet).toBeHidden();
  await expect(lessonRow(page)).toBeFocused();
  await expect(page).toHaveURL(/lesson=/);
});

test('сповіщення над шторкою пари натискається: дотик не проходить на кнопки шторки, а «Скасувати» відкликає прохання', async ({ page, isMobile }) => {
  await openChanges(page, isMobile);
  await page.addInitScript(() => window.sessionStorage.setItem('rozklad.mockTelegram', 'manual'));
  await page.goto('/admin/changes?date=2026-11-09');
  await page.getByRole('button', { name: /^Крисак Л\. В\./ }).first().click();
  await lessonRow(page).click();
  const sheet = page.getByRole('dialog', { name: '3Ф (1 п/г), 4 пара' });
  await sheet.getByRole('button', { name: 'Надіслати прохання' }).click();

  const toasts = page.locator('[data-sonner-toast]');
  const sent = toasts.filter({ hasText: /^Запропоновано Харченко/ });
  await expect(sent).toBeVisible();
  // дотик до тексту сповіщення — не до «Нагадати» під ним і не «повз шторку»
  await sent.click({ position: { x: 24, y: 12 } });
  await expect(toasts.filter({ hasText: 'Нагадування надіслано' })).toHaveCount(0);
  await expect(sheet).toBeVisible();

  await sent.getByRole('button', { name: 'Скасувати' }).click();
  await expect(toasts.filter({ hasText: /^Скасовано: запропоновано Харченко/ })).toBeVisible();
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Надіслати прохання' })).toBeVisible();
});
