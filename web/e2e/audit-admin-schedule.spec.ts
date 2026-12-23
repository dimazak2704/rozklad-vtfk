import { expect, test, type Page } from '@playwright/test';
import { mockId } from '../src/mocks/ids';
import { loginWithMockRoles } from './support/mock-auth';

// Розклад, генератор, сповіщення й налаштування адміністратора: перейти до запису й повернутися без повторного пошуку.
test.describe.configure({ timeout: 90_000 });

/** Понеділок 09.11.2026, 10:05 у Києві. */
const NOW = new Date('2026-11-09T08:05:00Z');
const PUBLISHED = mockId('timetable-version', 'excel-2025-26-semester-1');
const DEMO_DRAFT = mockId('timetable-version', 'demo-draft-4ki1-even-days');

/**
 * Перехід усередині застосунку (а не нове завантаження документа): так «Назад» лишається в SPA і його бачить
 * роутер (сторожі незбережених змін, відновлення прокрутки). Запис історії — у форматі React Router.
 */
async function openFromDashboard(page: Page, path: string): Promise<void> {
  await page.goto('/admin');
  await page.getByRole('heading', { level: 1 }).waitFor();
  await page.evaluate((to) => {
    const idx = ((window.history.state as { idx?: number } | null)?.idx ?? 0) + 1;
    const state = { usr: null, key: `e2e${idx}`, idx };
    window.history.pushState(state, '', to);
    window.dispatchEvent(new PopStateEvent('popstate', { state }));
  }, path);
}

test('порівняння → «Показати в сітці» → «Назад»: та сама пара на своєму дні, потім те саме порівняння й рядок', async ({ page, isMobile }) => {
  await loginWithMockRoles(page, 'ADMIN');
  await page.clock.setFixedTime(NOW);
  await openFromDashboard(page, `/admin/timetable?version=${DEMO_DRAFT}&mode=diff&base=${PUBLISHED}`);

  const search = page.getByRole('searchbox', { name: 'Пошук у змінах' });
  await expect(page.locator('[data-diff-row]').first()).toBeVisible({ timeout: 30_000 });
  await search.fill('4КІ1');
  const row = page.locator('[data-diff-row]').filter({ hasText: 'ЕУ' }).first();
  await expect(row).toContainText('ср 1');
  const show = row.getByRole('button', { name: 'Показати в сітці' });
  if (isMobile) await show.tap();
  else await show.click();

  // пара середи: на телефоні сітка перемикається на середу (сьогодні понеділок), пара вибрана й під фокусом
  const target = page.locator('button[data-lesson-id][aria-pressed="true"]');
  await expect(target).toBeFocused();
  await expect(target).toHaveAccessibleName(/ЕУ, Алексєєнко.*4КІ1, середа, 1 пара/);
  await expect(target).toBeInViewport();
  if (isMobile) await expect(page.getByRole('radio', { name: 'Ср, середа' })).toBeChecked();

  // «Назад» у браузері — до порівняння, з тим самим пошуком і фокусом на рядку, з якого пішли
  await page.goBack();
  await expect(page).toHaveURL(/mode=diff/);
  await expect(search).toHaveValue('4КІ1');
  const back = page.locator('[data-diff-row]').filter({ hasText: 'ЕУ' }).first();
  await expect(back.getByRole('button', { name: 'Показати в сітці' })).toBeFocused();
  await expect(back).toBeInViewport();

  // «Вперед» — знову сітка з тією самою парою
  await page.goForward();
  await expect(page.locator('button[data-lesson-id][aria-pressed="true"]')).toHaveAccessibleName(/ЕУ, Алексєєнко.*середа, 1 пара/);
});

test('запуск генерації: фокус переходить на панель задачі, а не губиться, і панель видно', async ({ page, isMobile }) => {
  await loginWithMockRoles(page, 'ADMIN');
  await page.goto('/admin/generation');
  const launch = page.getByRole('button', { name: 'Запустити генерацію' });
  await expect(launch).toBeEnabled({ timeout: 30_000 });
  if (isMobile) await launch.tap();
  else {
    await launch.focus();
    await page.keyboard.press('Enter');
  }

  const heading = page.locator('[data-generation-result] h2').first();
  await expect(heading).toBeFocused({ timeout: 15_000 });
  await expect(heading).toHaveText(/У черзі|Розвʼязується|Готово/);
  await expect(heading).toBeInViewport();
  // на телефоні задача стоїть над параметрами (і в порядку фокуса теж)
  const result = await page.locator('[data-generation-result]').boundingBox();
  const form = await page.locator('[data-generation-form]').boundingBox();
  if (!result || !form) throw new Error('Колонки генератора не видно');
  if (isMobile) expect(result.y).toBeLessThan(form.y);
});

test('сповіщення: «Не надіслано» → журнал → «Назад» повертає до того самого місця сторінки', async ({ page, isMobile }) => {
  await loginWithMockRoles(page, 'ADMIN');
  await page.clock.setFixedTime(NOW);
  await openFromDashboard(page, '/admin/notifications');
  // міряємо, коли сторінка вже справжньої висоти: на телефоні поштовий сервер стоїть під формою листів
  await expect(page.getByRole('switch', { name: /Надсилати листи на пошту/ })).toBeVisible({ timeout: 30_000 });
  const failed = page.getByRole('link', { name: /Не надіслано/ });
  await failed.scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => window.scrollY);
  if (isMobile) await failed.tap();
  else await failed.click();
  await expect(page).toHaveURL(/tab=log&status=FAILED/);
  await expect(page.getByRole('tab', { name: 'Журнал листів' })).toHaveAttribute('aria-selected', 'true');

  await page.goBack();
  await expect(page.getByRole('tab', { name: 'Мої листи' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('link', { name: /Не надіслано/ })).toBeInViewport();
  if (isMobile) expect(before).toBeGreaterThan(300);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before - 50);
});

test('сповіщення: поки листи вантажаться, сторінка вже своєї висоти — «Не надіслано» не втікає з-під пальця', async ({ page }) => {
  await loginWithMockRoles(page, 'ADMIN', 'TEACHER');
  // запити моків ідуть через service worker, тож налаштування листів тримаємо в самій сторінці, доки тест їх не відпустить
  await page.addInitScript(() => {
    const store = window as unknown as { releaseLetters?: () => void };
    const gate = new Promise<void>((resolve) => (store.releaseLetters = resolve));
    const realFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
      if (url.pathname.endsWith('/notify/email/me')) await gate;
      return realFetch(input, init);
    };
  });
  await page.goto('/admin/notifications');
  const failed = page.getByRole('link', { name: /Не надіслано/ });
  await expect(failed).toBeVisible({ timeout: 30_000 });
  const offset = () => failed.evaluate((link) => link.getBoundingClientRect().top + window.scrollY);
  const loading = await offset();
  const master = page.getByRole('switch', { name: /Надсилати листи на пошту/ });
  await expect(master).toHaveCount(0);

  await page.evaluate(() => (window as unknown as { releaseLetters: () => void }).releaseLetters());
  await expect(master).toBeVisible();
  expect(Math.abs((await offset()) - loading)).toBeLessThan(60);
});

test('журнал листів без Telegram-бота не пропонує «Викладач без Telegram»', async ({ page }) => {
  await loginWithMockRoles(page, 'ADMIN');
  await page.goto('/admin/notifications?tab=log');
  await page.getByRole('combobox', { name: 'Вид листа' }).click();
  await expect(page.getByRole('option', { name: 'Викладач не отримає листа' })).toBeVisible();
  await expect(page.getByRole('option', { name: 'Викладач без Telegram' })).toHaveCount(0);
  await expect(page.getByRole('option', { name: 'Telegram підключено в іншому чаті' })).toHaveCount(0);
});

test('налаштування: «Назад» із незбереженим питає; після «Зберегти» фокус на полі, яке змінювали', async ({ page }) => {
  await loginWithMockRoles(page, 'ADMIN');
  await page.clock.setFixedTime(NOW);
  await openFromDashboard(page, '/admin/settings');
  const position = page.getByRole('textbox', { name: /Посада підписанта/ });
  await position.fill('Директор');

  await page.goBack();
  const ask = page.getByRole('alertdialog', { name: 'Піти без збереження?' });
  await ask.getByRole('button', { name: 'Залишитися' }).click();
  await expect(page).toHaveURL(/\/admin\/settings$/);
  await expect(position).toHaveValue('Директор');

  await page.getByRole('button', { name: 'Зберегти' }).click();
  await expect(page.getByText('Є незбережені зміни')).toBeHidden();
  await expect(position).toBeFocused();
  await expect(position).toHaveValue('Директор');
});
