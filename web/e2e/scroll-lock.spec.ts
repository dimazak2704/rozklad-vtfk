import { expect, test, type Page } from '@playwright/test';
import { loginWithMockRoles } from './support/mock-auth';

// Модальні меню, списки й вікна (Radix, vaul) блокують прокрутку й додають body margin-right на ширину смуги.
// Місце під смугу вже тримає scrollbar-gutter: stable — base.css знімає цю компенсацію, щоб сторінка не «стрибала».
test.describe.configure({ timeout: 90_000 });
// справжні смуги прокрутки (типовий headless Chromium їх ховає), щоб було що компенсувати
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });
// на macOS смуга накладна (ширина 0): стилізована смуга завжди класична й займає місце, як у Windows
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      const style = document.createElement('style');
      style.textContent = '::-webkit-scrollbar{width:15px;height:15px}::-webkit-scrollbar-thumb{background:#8888}';
      document.head.append(style);
    });
  });
});

test.describe('блокування прокрутки модальним меню чи вікном', () => {
  test.skip(({ isMobile }) => isMobile, 'На телефоні смуга прокрутки накладна: ширини, яку компенсують, немає');

  /** Праві й ліві краї, які зсунулися б разом зі сторінкою, і стан body. */
  const edges = (page: Page) =>
    page.evaluate(() => ({
      header: document.querySelector('header')!.getBoundingClientRect().right,
      heading: document.querySelector('main h1')!.getBoundingClientRect().left,
      margin: getComputedStyle(document.body).marginRight,
      locked: document.body.hasAttribute('data-scroll-locked'),
    }));

  async function expectNoShift(page: Page, open: () => Promise<void>): Promise<void> {
    const before = await edges(page);
    await open();
    await expect.poll(async () => (await edges(page)).locked).toBe(true);
    expect(await edges(page)).toEqual({ ...before, locked: true, margin: '0px' });
    await page.keyboard.press('Escape');
    await expect.poll(async () => (await edges(page)).locked).toBe(false);
  }

  test('меню рядка, форма й палітра в адмінці не зсувають сторінку вбік', async ({ page }) => {
    await loginWithMockRoles(page, 'ADMIN');
    await page.goto('/admin/load');
    await expect(page.getByRole('heading', { name: 'Навантаження', level: 1 })).toBeVisible({ timeout: 30_000 });
    const rowMenu = page.locator('tbody button[aria-haspopup="menu"]').first();
    await expect(rowMenu).toBeVisible({ timeout: 30_000 });
    // смуга прокрутки справді є: інакше перевірка нічого б не показала
    expect(await page.evaluate(() => window.innerWidth - document.documentElement.clientWidth)).toBeGreaterThan(0);

    await expectNoShift(page, () => rowMenu.click());
    await expectNoShift(page, () => page.getByRole('button', { name: 'Додати навантаження' }).click());
    await expectNoShift(page, () => page.keyboard.press('Control+k'));
  });

  test('меню теми на публічному сайті не зсуває сторінку', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Тема: як у системі' })).toBeVisible({ timeout: 30_000 });
    await page.setViewportSize({ width: 1440, height: 600 });
    expect(await page.evaluate(() => window.innerWidth - document.documentElement.clientWidth)).toBeGreaterThan(0);
    await expectNoShift(page, () => page.getByRole('button', { name: 'Тема: як у системі' }).click());
  });
});
