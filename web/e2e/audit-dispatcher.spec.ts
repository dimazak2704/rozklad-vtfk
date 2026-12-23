import { expect, test, type Page } from '@playwright/test';
import { loginWithMockRoles } from './support/mock-auth';

// Dev-сервер компілює сторінки на льоту: перший запуск буває повільним
test.describe.configure({ timeout: 90_000 });

/** Ранок з рев'ю: понеділок, 9 листопада, 10:05 за Києвом. */
const NOW = new Date('2026-11-09T08:05:00Z');
const LOAD = { timeout: 30_000 };

const feed = (page: Page) => page.getByRole('list', { name: 'Останні дії' });

test.describe('Диспетчер: повернення без повторного пошуку (моки)', () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(NOW);
    await loginWithMockRoles(page, 'DISPATCHER');
  });

  test('«Останні дії»: розгорнута стрічка лишається розгорнутою після «Назад» з давньої події', async ({ page }) => {
    await page.goto('/admin');
    await expect(feed(page)).toBeVisible(LOAD);
    await page.getByRole('button', { name: /^Ще \d+ под/ }).click();
    // найдавніша подія ранку — 06:55, відсутність Крисак
    const oldest = feed(page).getByRole('link', { name: /^06:55.*Відсутність: Крисак/ });
    await oldest.click();
    await page.waitForURL(/\/admin\/changes\?.*absence=/);

    await page.goBack();
    await expect(oldest).toBeVisible(LOAD);
    await expect(page.getByRole('button', { name: 'Згорнути', exact: true })).toHaveAttribute('aria-expanded', 'true');
  });

  test('«Сьогодні» без панелі сервера: пари, що потребують рішення, на місці під рядком помилки', async ({ page }) => {
    await page.goto('/admin?mockError=503&mockErrorPath=/admin/dashboard');
    await expect(page.getByRole('button', { name: 'Спробувати ще раз' })).toBeVisible(LOAD);
    const row = page.getByRole('link', { name: /3Ф · Ін\.мова/ });
    await expect(row).toBeVisible(LOAD);
    await expect(row).toHaveAttribute('href', /lesson=/);
  });

  test('архів розпоряджень → №35 → «Назад»: той самий архів з пошуком, фокус на №35; «Вперед» — документ', async ({ page }) => {
    await page.goto('/admin/orders');
    await page.getByRole('radio', { name: 'Архів' }).click();
    await page.getByRole('textbox', { name: 'Пошук' }).fill('35');
    const number = page.getByRole('button', { name: '№35', exact: true });
    await number.click(LOAD);
    await expect(page.getByText(/^Документ з архіву на 19\s+жовтня/)).toBeVisible(LOAD);

    await page.goBack();
    await expect(page).toHaveURL(/\/admin\/orders\?.*view=archive/);
    await expect(page.getByRole('textbox', { name: 'Пошук' })).toHaveValue('35');
    await expect(number).toBeFocused();

    await page.goForward();
    await expect(page.getByText(/^Документ з архіву на 19\s+жовтня/)).toBeVisible(LOAD);
  });

  test('рішення клавіатурою: після «Надіслати прохання» фокус на тій самій парі, а не на початку сторінки', async ({ page, isMobile }) => {
    test.skip(isMobile, 'на телефоні рішення — у шторці, фокус тримає сама шторка');
    await page.goto('/admin/changes?date=2026-11-09&lesson=8ecdafe0-aac6-8e3d-9e6f-29d286795d44&absence=3b96aa23-4415-817c-8787-234a6212ef66');
    const decision = page.getByRole('complementary', { name: 'Рішення' });
    const send = decision.getByRole('button', { name: 'Надіслати прохання' });
    await send.focus(LOAD);
    await page.keyboard.press('Enter');
    await expect(decision.getByText('Чекає відповіді')).toBeVisible(LOAD);
    const header = decision.locator('header', { hasText: /3Ф \(1 п\/г\), 4\s+пара/ });
    await expect(header).toBeFocused();
    // наступний Tab — у картку рішення цієї ж пари
    await page.keyboard.press('Tab');
    await expect(page.locator(':focus')).toBeVisible();
    await expect(decision.locator(':focus')).toHaveCount(1);
  });

  test('J/K: фокус іде за вибраною парою і тоді, коли відкривається список іншого відсутнього', async ({ page, isMobile }) => {
    test.skip(isMobile, 'на телефоні вибрана пара відкривається шторкою');
    await page.goto('/admin/changes');
    const current = page.locator('button[id^="lesson-"][aria-current="true"]');
    await expect(current).toBeVisible(LOAD);
    const teacher = page.getByRole('region').getByRole('heading', { level: 3 }).first();
    const teachers = new Set<string>();
    // 3Ф (4 пара) Крисак → далі двоє інших відсутніх, потім назад до неї
    for (const key of ['j', 'j', 'j', 'k', 'k', 'k']) {
      const before = await current.getAttribute('id');
      await page.keyboard.press(key);
      await expect(current).not.toHaveAttribute('id', before ?? '');
      await expect(current).toBeFocused();
      teachers.add(await teacher.innerText());
    }
    expect(teachers.size).toBeGreaterThan(1);
  });

  test('«Нова відсутність»: фокус на викладачі, клавіатура телефона сама не відкривається, дата пари — одним рядком', async ({ page }) => {
    await page.goto('/admin/changes');
    await page.getByRole('button', { name: 'Додати відсутність' }).first().click(LOAD);
    const form = page.getByRole('dialog', { name: 'Нова відсутність' });
    const teacher = form.getByRole('combobox', { name: 'Викладач' });
    await expect(teacher).toBeFocused();
    await expect(page.getByRole('listbox')).toHaveCount(0);
    await teacher.press('Enter');
    await page.getByPlaceholder(/Прізвище/).fill('Кренц');
    await page.getByRole('option', { name: /Кренцін/ }).click();
    const date = form.getByRole('complementary').getByText('Пн, 09.11').first();
    await expect(date).toBeVisible(LOAD);
    const box = await date.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return { lines: range.getClientRects().length, overflow: element.scrollWidth - element.clientWidth };
    });
    expect(box).toEqual({ lines: 1, overflow: 0 });
  });

  test('телефон: відсутні → пари → шторка; системна «Назад» веде на рівень вище, а не зі сторінки', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'рівні — лише на телефоні; на комп’ютері це колонки');
    await page.goto('/admin');
    await page.getByRole('link', { name: 'Усі заміни' }).click(LOAD);
    const absences = page.getByRole('list', { name: 'Відсутні викладачі' });
    await absences.getByRole('button', { name: /Крисак/ }).click(LOAD);
    const lesson = page.getByRole('button', { name: /^12:10.*3Ф/ });
    await lesson.click(LOAD);
    const sheet = page.getByRole('dialog', { name: /^3Ф \(1 п\/г\), 4\s+пара$/ });
    await expect(sheet).toBeVisible(LOAD);

    await page.goBack();
    await expect(sheet).toHaveCount(0);
    await expect(lesson).toBeVisible();
    await expect(lesson).toBeFocused();

    await page.goBack();
    await expect(absences.getByRole('button', { name: /Крисак/ })).toBeVisible();
    await expect(page).toHaveURL(/\/admin\/changes/);

    // знову вглиб, і закриття шторки хрестиком — той самий крок назад, без дубля в історії
    await absences.getByRole('button', { name: /Крисак/ }).click();
    await lesson.click(LOAD);
    await expect(sheet).toBeVisible(LOAD);
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    await page.getByRole('button', { name: 'Усі відсутні' }).click();
    await expect(absences.getByRole('button', { name: /Крисак/ })).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/\/admin$/);
  });
});
