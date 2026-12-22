import { expect, test, type Locator, type Page } from '@playwright/test';
import { loginWithMockRoles } from './support/mock-auth';

/**
 * Перехід із картки пари веде на день самої пари, а не на той, який сторінка обрала б сама. Після останнього дзвінка
 * розклад без дати показує вже наступний навчальний день, у пʼятницю ввечері — інший тиждень; пара понеділка, відкрита
 * ввечері, має лишитися парою понеділка. Звичайний вхід без дати, як і раніше, відкриває наступний навчальний день.
 */
test.describe.configure({ timeout: 90_000 });

const MONDAY_MORNING = '2026-11-09T08:05:00Z'; // 10:05 за Києвом
const MONDAY_EVENING = '2026-11-09T18:05:00Z'; // 20:05
const FRIDAY_EVENING = '2026-11-13T18:05:00Z';
const SATURDAY = '2026-11-14T10:00:00Z';
const NEXT_MONDAY = '2026-11-16T06:00:00Z';

const lessons = (scope: Page | Locator) => scope.locator('[aria-haspopup="dialog"]');

/** Відкриває картку пари й повертає її. */
async function openLesson(scope: Locator, name: RegExp): Promise<Locator> {
  const page = scope.page();
  const cell = lessons(scope).filter({ hasText: name }).first();
  await expect(cell).toBeVisible({ timeout: 30_000 });
  await cell.click();
  const details = page.getByRole('dialog').last();
  await expect(details).toBeVisible();
  return details;
}

/** Обраний день, заголовок і сама пара — на сторінці розкладу у поданні «День». */
async function expectLessonOn(page: Page, expected: { heading: RegExp; day: RegExp; date: string; lesson: RegExp }): Promise<void> {
  await expect(page.getByRole('heading', { level: 1 })).toContainText(expected.heading, { timeout: 30_000 });
  await expect(page.getByRole('radio', { name: expected.day }).first()).toBeChecked();
  await expect(page).toHaveURL(new RegExp(`date=${expected.date}(&|$)`));
  await expect(lessons(page.getByRole('main')).filter({ hasText: expected.lesson }).first()).toBeVisible();
}

for (const [when, now] of [['до дзвінка', MONDAY_MORNING], ['увечері', MONDAY_EVENING]] as const) {
  test(`гість, ${when}: заміна 4КІ1 на понеділок → група відкриває понеділок із тією самою парою`, async ({ page }) => {
    await page.clock.setFixedTime(new Date(now));
    await page.goto('/changes?date=2026-11-09');
    const details = await openLesson(page.getByRole('main'), /4КІ1/);
    await expect(details).toContainText('Понеділок, 9 листопада');
    await details.getByRole('link', { name: /^4КІ1/ }).click();
    await expectLessonOn(page, { heading: /4КІ1/, day: /^Пн\s*9/, date: '2026-11-09', lesson: /ДК.*Резнік/ });

    // назад — до списку замін того самого дня
    await page.goBack();
    await expect(page).toHaveURL(/\/changes\?date=2026-11-09$/);
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test(`викладач, ${when}: «Мої пари» понеділка → група → викладач → аудиторія → група лишаються на понеділку`, async ({ page }) => {
    await loginWithMockRoles(page, 'TEACHER');
    await page.clock.setFixedTime(new Date(now));
    await page.goto('/me?view=day');
    const mine = page.getByRole('region', { name: 'Мої пари' });
    await mine.getByRole('radio', { name: /^Пн\s*9/ }).click();
    const main = page.getByRole('main');
    const lesson = /Сучасні технології проєктування/;
    await (await openLesson(mine, /4КІ1/)).getByRole('link', { name: /^4КІ1/ }).click();
    await expectLessonOn(page, { heading: /4КІ1/, day: /^Пн\s*9/, date: '2026-11-09', lesson });

    await (await openLesson(main, lesson)).getByRole('link', { name: /^Кренцін/ }).click();
    await expectLessonOn(page, { heading: /Кренцін/, day: /^Пн\s*9/, date: '2026-11-09', lesson: /4КІ1/ });
    await (await openLesson(main, /4КІ1/)).getByRole('link', { name: /^ауд\.\s*301/ }).click();
    await expectLessonOn(page, { heading: /301/, day: /^Пн\s*9/, date: '2026-11-09', lesson: /4КІ1/ });
    await (await openLesson(main, /4КІ1/)).getByRole('link', { name: /^4КІ1/ }).click();
    await expectLessonOn(page, { heading: /4КІ1/, day: /^Пн\s*9/, date: '2026-11-09', lesson });
  });
}

test('пʼятниця ввечері: заміна пʼятниці відкриває свою пʼятницю, а звичайний вхід — понеділок наступного тижня', async ({ page }) => {
  await page.clock.setFixedTime(new Date(FRIDAY_EVENING));
  await page.goto('/g/4КІ2?view=day');
  await expect(page.getByRole('radio', { name: /^Пн\s*16/ }).first()).toBeChecked({ timeout: 30_000 });

  await page.goto('/changes?date=2026-11-13');
  const details = await openLesson(page.getByRole('main'), /4КІ2/);
  await expect(details).toContainText('13 листопада');
  await details.getByRole('link', { name: /^4КІ2/ }).click();
  await expectLessonOn(page, { heading: /4КІ2/, day: /^Пт\s*13/, date: '2026-11-13', lesson: /Заміна/ });

  // і далі ланцюжком: викладач і аудиторія — той самий день того самого тижня
  await (await openLesson(page.getByRole('main'), /Заміна/)).getByRole('link', { name: /розклад викладача$/ }).first().click();
  await expectLessonOn(page, { heading: /розклад викладача/, day: /^Пт\s*13/, date: '2026-11-13', lesson: /4КІ2/ });
});

test('вихідний: заміна майбутнього понеділка відкриває його тиждень', async ({ page }) => {
  await page.clock.setFixedTime(new Date(SATURDAY));
  await page.goto('/changes?date=2026-11-16');
  await (await openLesson(page.getByRole('main'), /4КІ2/)).getByRole('link', { name: /^4КІ2/ }).click();
  await expectLessonOn(page, { heading: /4КІ2/, day: /^Пн\s*16/, date: '2026-11-16', lesson: /Заміна/ });
});

test('межа тижнів: пара минулого тижня веде на минулий тиждень, а не на поточний', async ({ page }) => {
  await page.clock.setFixedTime(new Date(NEXT_MONDAY));
  await page.goto('/g/4КІ1?view=day&date=2026-11-13');
  const cell = /\d пара/;
  await (await openLesson(page.getByRole('main'), cell)).getByRole('link', { name: /розклад викладача$/ }).first().click();
  await expectLessonOn(page, { heading: /розклад викладача/, day: /^Пт\s*13/, date: '2026-11-13', lesson: /4КІ1/ });
  await (await openLesson(page.getByRole('main'), /4КІ1/)).getByRole('link', { name: /^4КІ1/ }).click();
  await expectLessonOn(page, { heading: /4КІ1/, day: /^Пт\s*13/, date: '2026-11-13', lesson: cell });
});

test('звичайний вхід увечері: сторінка групи без дати відкриває наступний навчальний день', async ({ page }) => {
  await page.clock.setFixedTime(new Date(MONDAY_EVENING));
  await page.goto('/g/4КІ1?view=day');
  await expect(page.getByRole('radio', { name: /^Вт\s*10/ }).first()).toBeChecked({ timeout: 30_000 });
});
