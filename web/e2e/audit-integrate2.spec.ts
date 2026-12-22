import { expect, test, type Page } from '@playwright/test';
import { mockId } from '../src/mocks/ids';
import { loginWithMockRoles } from './support/mock-auth';

// Dev-сервер компілює сторінки на льоту: перший запуск буває повільним
test.describe.configure({ timeout: 90_000 });

/** Ранок з рев'ю: понеділок, 9 листопада, 10:05 за Києвом. */
const NOW = new Date('2026-11-09T08:05:00Z');
const LOAD = { timeout: 30_000 };
const PUBLISHED = mockId('timetable-version', 'excel-2025-26-semester-1');
const DEMO_DRAFT = mockId('timetable-version', 'demo-draft-4ki1-even-days');

const historyLength = (page: Page) => page.evaluate(() => history.length);
const focusIsLost = (page: Page) => page.evaluate(() => document.activeElement === null || document.activeElement === document.body);

test.describe('Подвійне натискання не додає однакових записів історії (моки)', () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(NOW);
  });

  test('телефон, «Заміни»: подвійне натискання відсутнього й пари — Esc і «Усі відсутні» спрацьовують з першого разу', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'рівні з історією — лише на телефоні; на комп’ютері це колонки');
    await loginWithMockRoles(page, 'DISPATCHER');
    await page.goto('/admin');
    await page.getByRole('link', { name: 'Усі заміни' }).click(LOAD);
    const absence = page.getByRole('list', { name: 'Відсутні викладачі' }).getByRole('button', { name: /Крисак/ });
    // два натискання того самого рядка, поки сторінка ще не перемалювалась (подвійний дотик на повільному телефоні)
    const doubleActivate = (target: typeof absence) => target.evaluate((element: HTMLElement) => {
      element.click();
      element.click();
    });
    await absence.waitFor(LOAD);
    let before = await historyLength(page);
    await doubleActivate(absence);
    const lesson = page.getByRole('button', { name: /^12:10.*3Ф/ });
    await expect(lesson).toBeVisible(LOAD);
    expect(await historyLength(page)).toBe(before + 1);

    before = await historyLength(page);
    await doubleActivate(lesson);
    const sheet = page.getByRole('dialog', { name: /^3Ф \(1 п\/г\), 4\s+пара$/ });
    await expect(sheet).toBeVisible(LOAD);
    expect(await historyLength(page)).toBe(before + 1);

    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    await page.getByRole('button', { name: 'Усі відсутні' }).click();
    await expect(lesson).toHaveCount(0);
    await expect(absence).toBeVisible();
  });

  test('архів розпоряджень: подвійний клік по №35 — одне «Назад» повертає до архіву', async ({ page }) => {
    await loginWithMockRoles(page, 'DISPATCHER');
    await page.goto('/admin/orders');
    await page.getByRole('radio', { name: 'Архів' }).click(LOAD);
    await page.getByRole('textbox', { name: 'Пошук' }).fill('35');
    const before = await historyLength(page);
    await page.getByRole('button', { name: '№35', exact: true }).dblclick(LOAD);
    await expect(page.getByText(/^Документ з архіву на 19\s+жовтня/)).toBeVisible(LOAD);
    expect(await historyLength(page)).toBe(before + 1);

    await page.goBack();
    await expect(page).toHaveURL(/\/admin\/orders\?.*view=archive/);
    await expect(page.getByRole('button', { name: '№35', exact: true })).toBeFocused(LOAD);
  });

  test('порівняння версій: подвійний клік по «Показати в сітці» — одне «Назад» повертає до порівняння', async ({ page }) => {
    await loginWithMockRoles(page, 'ADMIN');
    await page.goto(`/admin/timetable?version=${DEMO_DRAFT}&mode=diff&base=${PUBLISHED}`);
    const row = page.locator('[data-diff-row]').filter({ hasText: 'ЕУ' }).first();
    await expect(row).toBeVisible(LOAD);
    const before = await historyLength(page);
    await row.getByRole('button', { name: 'Показати в сітці' }).dblclick();
    await expect(page).not.toHaveURL(/mode=diff/, LOAD);
    expect(await historyLength(page)).toBe(before + 1);

    await page.goBack();
    await expect(page).toHaveURL(/mode=diff/);
    await expect(page.locator('[data-diff-row]').filter({ hasText: 'ЕУ' }).first()).toBeVisible(LOAD);
  });
});

test.describe('Фокус не падає на початок сторінки (моки)', () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(NOW);
  });

  test('«Заміни», клавіатура: «Нагадати» й «Підтвердити за викладача» лишають фокус біля пари', async ({ page, isMobile }) => {
    test.skip(isMobile, 'на телефоні рішення — у шторці, фокус тримає сама шторка');
    await loginWithMockRoles(page, 'DISPATCHER');
    await page.goto('/admin/changes?date=2026-11-09&lesson=8ecdafe0-aac6-8e3d-9e6f-29d286795d44&absence=3b96aa23-4415-817c-8787-234a6212ef66&mockDelay=1500');
    const decision = page.getByRole('complementary', { name: 'Рішення' });
    await decision.getByRole('button', { name: 'Надіслати прохання' }).focus(LOAD);
    await page.keyboard.press('Enter');
    await expect(decision.getByText('Чекає відповіді')).toBeVisible(LOAD);

    const remind = decision.getByRole('button', { name: /^Нагадати/ });
    await remind.focus();
    await page.keyboard.press('Enter');
    // поки запит іде, кнопка показує «Виконується» й тримає фокус
    await expect(remind).toHaveAttribute('aria-busy', 'true');
    await expect(remind).toBeFocused();
    await expect(remind).not.toHaveAttribute('aria-busy', 'true', LOAD);
    await expect(remind).toBeFocused();

    await decision.getByRole('button', { name: 'Підтвердити за викладача' }).focus();
    await page.keyboard.press('Enter');
    await expect(decision.getByText('Підтверджено').first()).toBeVisible(LOAD);
    expect(await focusIsLost(page)).toBe(false);
    await expect(decision.locator(':focus')).toHaveCount(1);
  });

  test('група в тиждень НС: «До 30 листопада» — фокус на розкладі нового дня, наступний Tab — його пари', async ({ page, isMobile, browserName }) => {
    test.skip(isMobile, 'клавіатура — на комп’ютері');
    await page.goto('/g/4КІ1?view=day&date=2026-11-16');
    const jump = page.getByRole('button', { name: /^До 30\sлистопада$/ });
    await jump.focus(LOAD);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/date=2026-11-30/);
    expect(await focusIsLost(page)).toBe(false);
    // наступний Tab (коли пари вже на екрані) — перша пара 30 листопада, а не «Перейти до вмісту» на початку сторінки
    await expect(page.getByRole('button', { name: /1 пара, 08:30/ }).first()).toBeVisible(LOAD);
    await expect(page.locator(':focus')).toHaveAttribute('tabindex', '-1');
    // порядок Tab від сфокусованого контейнера в WebKit інший (див. звіт інтеграції) — перевіряємо в Chromium
    if (browserName !== 'chromium') return;
    await page.keyboard.press('Tab');
    await expect(page.locator(':focus')).toHaveAccessibleName(/1 пара, 08:30/);
  });

  test('«Назад» зі сторінки групи: фокус у відновленій сторінці, а не на body', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /1 курс/ }).click(LOAD);
    // посилання групи — у розгорнутому курсі тіла сторінки; після «Назад» це вже новий вузол
    await page.getByRole('link', { name: '1ЕА1' }).first().click();
    await page.waitForURL(/\/g\//, LOAD);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible(LOAD);
    await page.goBack();
    await expect(page).toHaveURL(/\/$/);
    await expect.poll(() => focusIsLost(page)).toBe(false);
  });
});

test.describe('Редактор розкладу на телефоні (моки)', () => {
  test('конфлікт → «Показати в сітці» → «До конфліктів» на панелі пари повертає до того самого рядка', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'на комп’ютері «До конфліктів» — у бічній панелі (timetable-conflicts.spec)');
    await page.clock.setFixedTime(NOW);
    await loginWithMockRoles(page, 'DISPATCHER');
    await page.goto('/admin/timetable');
    await page.getByRole('button', { name: /Конфлікти:/ }).click(LOAD);
    const conflicts = page.getByRole('dialog', { name: 'Конфлікти' });
    const entry = conflicts.getByRole('button', { name: /Показати в сітці/ }).nth(3);
    await entry.scrollIntoViewIfNeeded(LOAD);
    const name = (await entry.getAttribute('aria-label')) ?? (await entry.innerText());
    await entry.click();
    await expect(conflicts).toHaveCount(0);

    const back = page.getByRole('button', { name: 'До конфліктів' });
    await expect(back).toBeVisible(LOAD);
    await back.click();
    await expect(conflicts).toBeVisible(LOAD);
    const focused = conflicts.locator(':focus');
    await expect(focused).toHaveCount(1, LOAD);
    expect((await focused.getAttribute('aria-label')) ?? (await focused.innerText())).toBe(name);
  });
});
