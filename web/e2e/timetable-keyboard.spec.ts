import { expect, test, type Page } from '@playwright/test';
import { loginWithMockRoles } from './support/mock-auth';

// Dev-сервер компілює модулі на льоту: перший запуск сторінки буває повільним
test.describe.configure({ timeout: 90_000 });

/** Понеділок 09.11.2026, 10:05 у Києві: на телефоні сітка показує понеділок. */
const NOW = new Date('2026-11-09T08:05:00Z');

async function openTimetable(page: Page): Promise<void> {
  await loginWithMockRoles(page, 'ADMIN');
  await page.clock.setFixedTime(NOW);
  await page.goto('/admin/timetable');
  await expect(page.locator('[data-lesson-id]').first()).toBeVisible({ timeout: 30_000 });
}

/**
 * Чи видно елемент у фокусі повністю: у верхній і нижній частині саме він, а не липкий тулбар,
 * шапка чи плаваюча панель вибраної пари поверх нього.
 */
const focusedUncovered = (page: Page) =>
  page.evaluate(() => {
    const element = document.activeElement as HTMLElement;
    const rect = element.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    return [rect.top + 3, rect.bottom - 3].every((y) => {
      const hit = document.elementFromPoint(x, y);
      return hit !== null && (hit === element || element.contains(hit));
    });
  });

test('стрілки вниз і вгору не перестрибують пару, поділену на підгрупи', async ({ page }) => {
  await openTimetable(page);
  await page.getByLabel('Пошук у сітці').filter({ visible: true }).fill('1ЕА1');
  // пошук фільтрує із затримкою: фокус ставимо, коли на дошці лишилась сама група
  await expect(page.getByRole('grid')).toHaveCount(1);
  const grid = page.getByRole('grid', { name: /1ЕА1/ });
  const second = grid.getByRole('button', { name: /^БіЕ, .*понеділок, 2 пара/ });
  await second.focus();

  await page.keyboard.press('ArrowDown');
  // 3 пара поділена на 1 п/г і 2 п/г — фокус на одній з половинок, а не на 4 парі
  const focused = page.locator('[data-roving]:focus');
  await expect(focused).toHaveAccessibleName(/1ЕА1, \d підгрупа, понеділок, 3 пара/);

  await page.keyboard.press('ArrowDown');
  await expect(focused).toHaveAccessibleName(/понеділок, 4 пара/);
  await page.keyboard.press('ArrowUp');
  await expect(focused).toHaveAccessibleName(/1ЕА1, \d підгрупа, понеділок, 3 пара/);
  await page.keyboard.press('ArrowUp');
  await expect(second).toBeFocused();
});

test('пара у фокусі з клавіатури не ховається під плаваючою панеллю вибору чи липким тулбаром', async ({ page }) => {
  await openTimetable(page);
  await page.locator('[data-roving][tabindex="0"]').first().focus();

  const steps: Array<[string, number]> = [
    ['Tab', 16],
    ['ArrowDown', 10],
    ['Shift+Tab', 16],
    ['ArrowUp', 10],
  ];
  for (const [key, count] of steps) {
    for (let i = 0; i < count; i++) {
      await page.keyboard.press(key);
      // прокрутка за фокусом миттєва; кадр — щоб панель вибраної пари встигла зʼявитись
      await page.evaluate(() => new Promise(requestAnimationFrame));
      const roving = await page.evaluate(() => document.activeElement?.hasAttribute('data-roving') ?? false);
      if (!roving) continue;
      expect(await focusedUncovered(page), `${key} №${i + 1}: ${await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))}`).toBe(true);
    }
  }
});
