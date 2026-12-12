import { expect, test, type Page } from '@playwright/test';
import { mockId } from '../src/mocks/ids';
import { loginWithMockRoles } from './support/mock-auth';

// Dev-сервер компілює сторінки на льоту: перший запуск буває повільним
test.describe.configure({ timeout: 60_000 });

/** Telegram для Android відкриває посилання бота у своєму WebView (ROADMAP §5.6). */
const TELEGRAM_ANDROID =
  'Mozilla/5.0 (Linux; Android 14; Pixel 7 Build/UQ1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 Telegram-Android/11.5.3 (Google Pixel 7; Android 14; SDK 34; HIGH)';
const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

async function expectNoHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

test.describe('вхід у вбудованому вікні Telegram', () => {
  test.skip(({ isMobile }) => !isMobile, 'вбудовані вікна Telegram — на телефонах');

  test.describe('Android', () => {
    test.use({ userAgent: TELEGRAM_ANDROID });

    test('банер «Відкрийте в браузері» з intent-посиланням; «Продовжити тут» — звичайний вхід', async ({ page }) => {
      await page.goto(`/login?returnTo=${encodeURIComponent('/s?from=tg')}`);
      await expect(page.getByRole('heading', { level: 1, name: 'Відкрийте в браузері' })).toBeVisible({ timeout: 30_000 });
      await expect(page.getByText('Telegram відкрив сторінку у своєму вікні, а Google не дозволяє входити з таких вікон.')).toBeVisible();
      const open = page.getByRole('link', { name: 'Відкрити в браузері' });
      const href = await open.getAttribute('href');
      expect(href).toMatch(/^intent:\/\/localhost:\d+\/login\?returnTo=%2Fs#Intent;scheme=http;end$/);
      // кнопки — на всю ширину колонки й не менші за 44 px
      expect((await open.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      await expectNoHorizontalScroll(page);

      await page.getByRole('button', { name: 'Продовжити тут' }).click();
      // e2e-сервер веде на сервіс входу, якого немає: сторінка пояснює, а не показує підказку знову
      await expect(page.getByRole('heading', { level: 1, name: 'Сторінка входу не відкрилася' })).toBeVisible({ timeout: 30_000 });
    });
  });

  test.describe('iPhone', () => {
    test.use({ userAgent: IPHONE_SAFARI });

    test('міст TelegramWebviewProxy: «Скопіювати посилання» і підказка про Safari', async ({ page, context }) => {
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      await page.addInitScript(() => {
        (window as { TelegramWebviewProxy?: unknown }).TelegramWebviewProxy = { postEvent: () => undefined };
      });
      await page.goto('/login?from=tg');
      await expect(page.getByRole('heading', { level: 1, name: 'Відкрийте в браузері' })).toBeVisible({ timeout: 30_000 });
      await expect(page.getByText(/оберіть «Відкрити в Safari»/)).toBeVisible();
      await page.getByRole('button', { name: 'Скопіювати посилання' }).click();
      await expect(page.getByRole('button', { name: 'Посилання скопійовано' }).or(page.getByRole('textbox', { name: 'Скопіюйте посилання вручну' }))).toBeVisible();
      await expectNoHorizontalScroll(page);
    });
  });
});

test.describe('доступ групи до кабінету (моки)', () => {
  test('адміністратор бачить стан доступу, відкриває план і надає доступ 4КІ1', async ({ page }) => {
    await loginWithMockRoles(page, 'ADMIN');
    await page.goto(`/admin/students?group=${mockId('group', '4КІ1')}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Студенти' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('Доступ до кабінету мають 7 з 24, уже входили 5, вимкнено 1.')).toBeVisible();

    await page.getByRole('button', { name: 'Надати доступ групі' }).click();
    const dialog = page.getByRole('dialog', { name: 'Доступ до кабінету: 4КІ1' });
    await expect(dialog.getByRole('region', { name: 'Потрібна ваша увага' }).getByRole('listitem')).toHaveCount(3);
    await dialog.getByRole('button', { name: 'Надати доступ: 13' }).click();
    await expect(dialog.getByText(/Готово: доступ отримали 13\sстудентів/)).toBeVisible();
    await dialog.getByRole('button', { name: 'Готово' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText('Доступ до кабінету мають 20 з 24, уже входили 5, вимкнено 1.')).toBeVisible();
    await expectNoHorizontalScroll(page);
  });
});
