import { expect, test, type APIRequestContext } from '@playwright/test';
import { addDays, expectNoHorizontalScroll, GATEWAY, getJson, publicCatalog, publicMeta, weekOf, type Schedule } from './support/real';

/**
 * Стани помилок і роботи без мережі на справжньому стенді: що бачить людина, коли сервер відповів 404/400
 * або коли зникла мережа. Ширини: 1440, 768, 375.
 */

let api: APIRequestContext;
test.beforeAll(async ({ playwright }) => {
  api = await playwright.request.newContext({ baseURL: GATEWAY });
});
test.afterAll(async () => {
  await api.dispose();
});

/** Перший відкритий гостю тиждень, коли в 4КІ1 є пари (бувають тижні практики чи національного спротиву без пар). */
async function weekWithLessons(): Promise<string> {
  const group = (await publicCatalog(api)).group('4КІ1');
  const meta = await publicMeta(api);
  for (let { from, to } = weekOf(meta.publicHistoryFrom ?? meta.today); from <= meta.semester.endsOn; from = addDays(from, 7), to = addDays(to, 7)) {
    const { days } = await getJson<Schedule>(api, `/api/public/schedule/group/${group.id}?from=${from}&to=${to}`);
    if (days.some((day) => day.lessons.length > 0)) return from;
  }
  throw new Error('У 4КІ1 до кінця семестру немає пар: перезаповніть стенд (reset-data, seed)');
}

test('неіснуючий викладач (404) і зламане посилання (400) — зрозумілий стан, а не порожня сторінка', async ({ page }) => {
  await page.goto('/t/00000000-0000-4000-8000-000000000000');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Такого викладача в розкладі немає', { timeout: 30_000 });
  // шлях далі: назад на головну й пошук
  await expect(page.getByRole('button', { name: 'Знайти розклад' })).toBeVisible();
  await expectNoHorizontalScroll(page);
  await page.getByRole('main').getByRole('link', { name: 'Назад: Розклад' }).click();
  await expect(page).toHaveURL((url) => url.pathname === '/');

  await page.goto('/r/not-a-room');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Такої аудиторії в розкладі немає');

  await page.goto('/g/4%D0%9A%D0%869');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Групи «4КІ9» немає в розкладі');
  await expect(page.getByRole('link', { name: '4КІ1' })).toBeVisible();
});

test('без мережі: переглянутий тиждень зі збереженого, новий тиждень і нова сторінка — пояснення', async ({ page, context }) => {
  await page.goto(`/g/4%D0%9A%D0%861?view=week&date=${await weekWithLessons()}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^4КІ1\s*—\s*розклад групи/, { timeout: 30_000 });
  const lessons = page.getByRole('main').getByRole('button', { name: /(^|\. )\d пара, / });
  await expect(lessons.first()).toBeVisible();

  await context.setOffline(true);
  try {
    // уже завантажений тиждень лишається на екрані з попередженням
    await expect(page.getByText('Немає інтернету. Показано збережений розклад — заміни могли змінитися.')).toBeVisible();
    await expect(lessons.first()).toBeVisible();

    // наступний тиждень ще не переглядали: не показуємо замість нього попередній
    await page.getByRole('button', { name: 'Наступний тиждень' }).click();
    await expect(page.getByText('Цей тиждень не збережено на пристрої')).toBeVisible();
    await expect(page.getByRole('main').getByRole('button', { name: /(^|\. )\d пара, / })).toHaveCount(0);

    // сторінка, код якої ще не завантажено: пояснення про мережу, шапка сайту лишається
    await page.getByRole('link', { name: 'Дзвінки' }).filter({ visible: true }).first().click();
    await expect(page.getByRole('heading', { level: 1, name: 'Немає інтернету' })).toBeVisible();
    await expect(page.getByRole('banner')).toBeVisible();
    // повтор без мережі не губить застосунок: сторінка лишається й каже, що звʼязку ще немає
    await page.getByRole('button', { name: 'Спробувати ще раз' }).click();
    await expect(page.getByRole('main').getByText('Звʼязку ще немає.')).toBeVisible();
    await expectNoHorizontalScroll(page);
  } finally {
    await context.setOffline(false);
  }

  // мережа повернулась — сторінка відкривається сама, як і обіцяла
  await expect(page).toHaveURL(/\/bells$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Дзвінки', { timeout: 30_000 });
});

test('без мережі: заміни на ще не переглянутий день — пояснення, а не вічне завантаження', async ({ page, context }) => {
  await page.goto('/changes');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Заміни', { timeout: 30_000 });
  await expect(page.getByText('Завантажуємо заміни…')).toHaveCount(0, { timeout: 30_000 });

  await context.setOffline(true);
  try {
    // другий швидкий вибір — наступний навчальний день («Завтра», у пʼятницю — понеділок)
    await page.getByRole('radiogroup', { name: 'Швидкий вибір дня' }).getByRole('radio').nth(1).click();
    await expect(page.getByText('Заміни на цю дату не збережено на пристрої')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: /^Заміни на / })).toBeVisible();
    await expectNoHorizontalScroll(page);
  } finally {
    await context.setOffline(false);
  }
});
