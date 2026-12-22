import { expect, test, type Page } from '@playwright/test';
import { loginWithMockRoles } from './support/mock-auth';

/**
 * Поки зберігається рішення для однієї пари, диспетчер уже обирає для іншої. Завершення першого запиту прибирає лише
 * його власний вибір: пара, варіант і кнопка другої лишаються. Коли завершиться запит, вирішує тест, а не час.
 */
test.describe.configure({ timeout: 120_000 });

interface HeldWindow {
  heldCreates: Array<{ body: { pairFrom: number; originalLessonId: string }; release: () => void }>;
}

/** Кожен POST /admin/changes чекає на `release`. Запити моків ідуть через service worker, тож тримаємо їх у самій сторінці. */
async function holdCreates(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const store = window as unknown as HeldWindow;
    store.heldCreates = [];
    const realFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
      const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
      if (method === 'POST' && url.pathname.endsWith('/admin/changes')) {
        await new Promise<void>((resolve) => store.heldCreates.push({ body: JSON.parse(String(init?.body)), release: resolve }));
      }
      return realFetch(input, init);
    };
  });
}

const heldPairs = (page: Page) => page.evaluate(() => (window as unknown as HeldWindow).heldCreates.map(({ body }) => body.pairFrom));
const release = (page: Page, index: number) => page.evaluate((i) => (window as unknown as HeldWindow).heldCreates[i]?.release(), index);

async function openLesson(page: Page, teacher: RegExp, group: string, isMobile: boolean): Promise<void> {
  if (isMobile) {
    // на телефоні пара відкривається шторкою, а список відсутніх — під нею
    const sheet = page.getByRole('dialog');
    if (await sheet.isVisible()) await sheet.getByRole('button', { name: 'Закрити' }).click();
    await expect(sheet).toBeHidden();
    const back = page.getByRole('button', { name: /^(До списку|Усі відсутні|Назад до)/ });
    if (await back.isVisible()) await back.click();
  }
  await page.getByRole('button', { name: teacher }).first().click();
  const row = page.getByRole('button', { name: new RegExp(`пара\\s*${group}`) }).first();
  await row.click();
}

test('рішення для 3Ф ще зберігається, а вибір для 2Ф лишається і йде саме для 2Ф', async ({ page, isMobile }) => {
  await loginWithMockRoles(page, 'DISPATCHER');
  await holdCreates(page);
  await page.clock.setFixedTime(new Date('2026-11-09T08:05:00Z'));
  await page.goto('/admin/changes?date=2026-11-09');

  await openLesson(page, /^Крисак/, '3Ф', isMobile);
  const options = page.getByRole('list', { name: 'Варіанти' });
  await options.getByRole('button', { name: 'Надіслати прохання' }).click();
  await expect.poll(() => heldPairs(page)).toEqual([4]);

  await openLesson(page, /^Масловата/, '2Ф', isMobile);
  const choice = options.getByRole('button', { name: /^ІКТ — Вернигора/ });
  await choice.click();
  await expect(choice).toHaveAttribute('aria-pressed', 'true');

  await release(page, 0);
  const toasts = page.locator('[data-sonner-toast]');
  await expect(toasts.filter({ hasText: /^Запропоновано Харченко.*3Ф, 4\s+пара/ })).toBeVisible();
  await expect(choice).toHaveAttribute('aria-pressed', 'true');
  const send = options.getByRole('button', { name: 'Надіслати прохання' });
  await expect(send).toBeEnabled();
  expect(await heldPairs(page)).toEqual([4]);

  await send.click();
  await expect.poll(() => heldPairs(page)).toEqual([4, 7]);
  await release(page, 1);
  await expect(toasts.filter({ hasText: /^Запропоновано Вернигора.*2Ф, 7\s+пара/ })).toBeVisible();
});

test('подвійне натискання — один запит, а друге рішення чекає своєї черги з поясненням', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Черга рішень однакова на обох ширинах; подвійне натискання перевіряємо мишею');
  await loginWithMockRoles(page, 'DISPATCHER');
  await holdCreates(page);
  await page.clock.setFixedTime(new Date('2026-11-09T08:05:00Z'));
  await page.goto('/admin/changes?date=2026-11-09');

  await openLesson(page, /^Крисак/, '3Ф', isMobile);
  const options = page.getByRole('list', { name: 'Варіанти' });
  await options.getByRole('button', { name: 'Надіслати прохання' }).dblclick();
  await expect.poll(() => heldPairs(page)).toEqual([4]);

  await openLesson(page, /^Масловата/, '2Ф', isMobile);
  await options.getByRole('button', { name: /^ІКТ — Вернигора/ }).click();
  await options.getByRole('button', { name: 'Надіслати прохання' }).click();
  // друге рішення прийнято, але його ще не надіслано: перше не завершилося
  await expect(options.getByText(/чекає|після|черг/i).first()).toBeVisible();
  expect(await heldPairs(page)).toEqual([4]);

  await release(page, 0);
  await expect.poll(() => heldPairs(page)).toEqual([4, 7]);
  await release(page, 1);
  await expect(page.locator('[data-sonner-toast]').filter({ hasText: /^Запропоновано Вернигора.*2Ф, 7\s+пара/ })).toBeVisible();
});
