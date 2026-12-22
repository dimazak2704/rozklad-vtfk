import { expect, test, type Locator, type Page } from '@playwright/test';
import { loginWithMockRoles } from './support/mock-auth';

// Dev-сервер компілює модулі на льоту: перший запуск сторінки буває повільним
test.describe.configure({ timeout: 90_000 });

/** Понеділок 09.11.2026, 10:05 у Києві (як стенд у FINISH §1). */
const NOW = new Date('2026-11-09T08:05:00Z');

async function openConflicts(page: Page, isMobile: boolean): Promise<Locator> {
  await loginWithMockRoles(page, 'DISPATCHER');
  await page.clock.setFixedTime(NOW);
  await page.goto('/admin/timetable');
  const issues = page.getByRole('button', { name: /Конфлікти: 75 жорстких/ });
  await expect(issues).toBeVisible({ timeout: 30_000 });
  if (isMobile) await issues.click();
  return page.locator('section[aria-labelledby="conflicts-title"]');
}

/**
 * Записує, які елементи отримали тонування «де я» (data-wash): підказка живе ~0,6 с, тож опитування
 * локатором її може проґавити, а спостерігач — ні.
 */
async function recordWashes(page: Page): Promise<void> {
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { __washes: string[] }).__washes = seen;
    new MutationObserver((records) => {
      for (const record of records) {
        const element = record.target as HTMLElement;
        if (element.hasAttribute('data-wash')) seen.push(element.getAttribute('aria-label') ?? element.textContent ?? '');
      }
    }).observe(document.body, { attributes: true, attributeFilter: ['data-wash'], subtree: true });
  });
}

const washes = (page: Page) => page.evaluate(() => (window as unknown as { __washes: string[] }).__washes.splice(0));

async function backToConflicts(page: Page, isMobile: boolean, lesson: RegExp): Promise<void> {
  if (isMobile) await page.getByRole('button', { name: new RegExp(`Подробиці пари ${lesson.source}`) }).tap();
  await page.getByRole('region', { name: 'Вибрана пара' }).getByRole('button', { name: 'До конфліктів' }).click();
}

test('диспетчер повертається до того самого конфлікту: вид, розгорнутий рядок і фокус на парі', async ({ page, isMobile }) => {
  const panel = await openConflicts(page, isMobile);
  await panel.getByRole('combobox', { name: 'Вид конфлікту' }).click();
  await page.getByRole('option', { name: 'Аудиторія' }).click();

  const expand = panel.getByRole('button', { name: 'Подробиці — Спортзал Ср · 2 пара' });
  const row = panel.getByRole('listitem').filter({ has: page.getByRole('button', { name: 'Подробиці — Спортзал Ср · 2 пара' }) });
  // коротко в рядку, повне пояснення — на запит
  await expect(row).toContainText('4 групи, ліміт 3');
  await expect(row).not.toContainText('приймає до');
  await expand.click();
  await expect(row).toContainText('приймає до 3 груп');

  // перехід саме до потрібної підгрупи й тижня
  await recordWashes(page);
  const target = row.getByRole('button', { name: /ФК · 1КІ1 · знаменник/ });
  if (isMobile) await target.tap();
  else await target.press('Enter');

  const selected = page.locator('button[data-lesson-id][aria-pressed="true"]');
  await expect(selected).toBeFocused();
  await expect(selected).toBeInViewport({ ratio: 0.8 });
  await expect(selected).toHaveAccessibleName(/1КІ1, середа, 2 пара, знаменник/);
  // «де я»: тонується лише ця пара, один раз, і підказка сходить сама
  await expect.poll(() => page.evaluate(() => (window as unknown as { __washes: string[] }).__washes.length)).toBe(1);
  expect(await washes(page)).toEqual([await selected.getAttribute('aria-label')]);
  await expect(page.locator('[data-wash]')).toHaveCount(0);
  if (isMobile) await expect(page.locator('[data-hover-peek]')).toHaveCount(0);

  if (isMobile) await page.getByRole('button', { name: /Подробиці пари ФК · 1КІ1/ }).tap();
  const inspector = page.getByRole('region', { name: 'Вибрана пара' });
  await expect(inspector.getByText(/Спортзал · 4\sгрупи, ліміт 3/)).toBeVisible();
  const reason = inspector.getByText(/приймає до 3 груп/);
  await expect(reason).toBeHidden();
  await inspector.getByText('Пояснення', { exact: true }).click();
  await expect(reason).toBeVisible();
  await inspector.getByRole('button', { name: 'До конфліктів' }).click();

  // на телефоні шторка закривалась для переходу до сітки — список той самий, фокус на тій самій парі
  await expect(panel.getByRole('combobox', { name: 'Вид конфлікту' })).toHaveText('Аудиторія');
  await expect(expand).toHaveAttribute('aria-expanded', 'true');
  await expect(target).toBeFocused();
  await expect(target).toBeInViewport();
  await expect(page.getByRole('radio', { name: /Помилки/ })).toHaveAttribute('aria-checked', 'true');
  await expect.poll(() => washes(page)).toEqual([expect.stringMatching(/^ФК · 1КІ1 · знаменник/)]);
});

test('підвантажені рядки й прокрутка лишаються: повернення до рядка з другої порції', async ({ page, isMobile }) => {
  const panel = await openConflicts(page, isMobile);
  await panel.getByRole('button', { name: /Показати ще 35 з 35/ }).click();
  const row = panel.locator('li[data-conflict-key]').filter({ hasText: 'Спортзал' }).filter({ hasText: 'Чт · 4 пара' });
  const main = row.locator('[data-conflict-main]');
  await main.scrollIntoViewIfNeeded();
  if (isMobile) await main.tap();
  else await main.click();

  const selected = page.locator('button[data-lesson-id][aria-pressed="true"]');
  await expect(selected).toBeFocused();
  await expect(selected).toHaveAccessibleName(/четвер, 4 пара/);
  const lesson = (await selected.getAttribute('aria-label'))?.split(',').slice(0, 1).join('') ?? '';
  await backToConflicts(page, isMobile, new RegExp(lesson.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));

  await expect(main).toBeFocused();
  await expect(main).toBeInViewport();
  await expect(panel.locator('li[data-conflict-key]')).toHaveCount(75);
  await expect(panel.getByRole('button', { name: /Показати ще/ })).toHaveCount(0);
});

test('конфлікт розвʼязали, поки дивились пару, — фокус на вибраній вкладці того ж списку', async ({ page, isMobile }) => {
  const panel = await openConflicts(page, isMobile);
  await panel.getByRole('combobox', { name: 'Вид конфлікту' }).click();
  await page.getByRole('option', { name: 'Аудиторія' }).click();
  const row = panel.locator('li[data-conflict-key]').filter({ hasText: 'Ауд. 210' }).filter({ hasText: 'Ср · 1 пара' });
  const main = row.locator('[data-conflict-main]');
  if (isMobile) await main.tap();
  else await main.click();

  if (isMobile) await page.getByRole('button', { name: /^Подробиці пари / }).tap();
  const inspector = page.getByRole('region', { name: 'Вибрана пара' });
  await inspector.getByRole('button', { name: 'Перемістити' }).click();
  const dialog = page.getByRole('dialog', { name: 'Перемістити пару' });
  await dialog.getByRole('combobox', { name: 'Пара' }).click();
  await page.getByRole('option', { name: '4 пара' }).click();
  await expect(dialog.getByText('Слот вільний — можна переносити')).toBeVisible();
  await dialog.getByRole('button', { name: 'Перемістити', exact: true }).click();
  await expect(dialog).toBeHidden();
  // лічильник за шторкою (на телефоні вона модальна, тож не за роллю): одна накладка зникла
  await expect(page.locator('button[aria-label^="Конфлікти: 74 жорсткі"]')).toBeAttached();

  await inspector.getByRole('button', { name: 'До конфліктів' }).click();
  await expect(page.getByRole('radio', { name: /Помилки/ })).toBeFocused();
  // вид лишився: людина далі розбирає аудиторії, а не починає з початку списку
  await expect(panel.getByRole('combobox', { name: 'Вид конфлікту' })).toHaveText('Аудиторія');
  await expect(row).toHaveCount(0);
});

test('без вподобання руху перехід і повернення не тонують ціль: лишаються фокус і вибір', async ({ page, isMobile }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const panel = await openConflicts(page, isMobile);
  await recordWashes(page);
  const row = panel.locator('li[data-conflict-key]').filter({ hasText: 'Спортзал' }).filter({ hasText: 'Ср · 2 пара' });
  const main = row.locator('[data-conflict-main]');
  if (isMobile) await main.tap();
  else await main.click();
  const selected = page.locator('button[data-lesson-id][aria-pressed="true"]');
  await expect(selected).toBeFocused();
  await backToConflicts(page, isMobile, /ФК · /);
  await expect(main).toBeFocused();
  // підказка чекає щонайбільше 90 кадрів спокою — даємо їй більше, ніж вона чекала б
  await page.evaluate(() => new Promise<void>((resolve) => {
    let left = 120;
    const tick = () => (--left > 0 ? requestAnimationFrame(tick) : resolve());
    requestAnimationFrame(tick);
  }));
  expect(await washes(page)).toEqual([]);
});
