import { expect, test, type Locator, type Page } from '@playwright/test';
import { loginWithMockRoles } from './support/mock-auth';

/** Редактор розкладу лишається читабельним: чиє вікно, пройдені клітинки, повні коди груп, підказки в полях. */
test.describe.configure({ timeout: 90_000 });
test.skip(({ isMobile }) => isMobile, 'ширини задає сам тест');

const NOW = new Date('2026-11-09T08:05:00Z');

async function openBoard(page: Page, query = ''): Promise<void> {
  await loginWithMockRoles(page, 'ADMIN');
  await page.clock.setFixedTime(NOW);
  await page.goto(`/admin/timetable${query}`);
  await expect(page.locator('[data-lesson-id]').first()).toBeVisible({ timeout: 30_000 });
}

const search = (page: Page) => page.getByLabel('Пошук у сітці').filter({ visible: true });

/** Чи вміщається підказка поля: ширина тексту проти місця між відступами (праворуч — ще хрестик рідного пошуку). */
const placeholderSpare = (input: Locator) =>
  input.evaluate((element: HTMLInputElement) => {
    const style = getComputedStyle(element);
    const context = document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D;
    context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const px = (value: string) => parseFloat(value) || 0;
    const room = element.getBoundingClientRect().width - px(style.paddingLeft) - px(style.paddingRight) - px(style.borderLeftWidth) - px(style.borderRightWidth);
    return room - 16 - context.measureText(element.placeholder).width;
  });

test('вікно викладача: у списку його імʼя, «Показати в сітці» веде до нього й на потрібний слот', async ({ page }) => {
  await openBoard(page);
  const panel = page.locator('section[aria-labelledby="conflicts-title"]');
  await panel.getByRole('radio', { name: /Попередження/ }).click();
  await panel.getByRole('combobox', { name: 'Вид конфлікту' }).click();
  await page.getByRole('option', { name: 'Вікно' }).click();
  const row = panel.getByRole('listitem').filter({ hasText: /Тромсюк\sВ\.\sД\./ }).first();
  // довгий список показує частинами
  const more = panel.getByRole('button', { name: /Показати ще/ });
  await expect(async () => {
    if ((await row.count()) === 0) await more.click({ timeout: 1000 });
    await expect(row).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 20_000 });
  await expect(row).toContainText('Вікно у викладача');
  await expect(row).toContainText('Чт · 2 пара');
  await row.locator('[data-conflict-main]').click();

  await expect(page.getByRole('radio', { name: 'Викладачі' })).toBeChecked();
  await expect(search(page)).toHaveValue(/^Тромсюк\sВ\.\sД\.$/);
  await expect(page.getByRole('button', { name: 'Додати пару: четвер, 2 пара' })).toBeFocused();
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`пройдені під час перенесення клітинки читаються (${colorScheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await openBoard(page, `?q=${encodeURIComponent('4КІ3')}`);
    const chips = page.locator('[data-lesson-id]');
    const centers: { x: number; y: number }[] = [];
    for (let i = 0; i < 4; i += 1) {
      const box = await chips.nth(i).boundingBox();
      if (!box) throw new Error('чип без розмірів');
      centers.push({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
    }
    const [start, ...visited] = centers as [{ x: number; y: number }, ...{ x: number; y: number }[]];
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    for (const point of visited) {
      await page.mouse.move(point.x, point.y, { steps: 6 });
      await expect(page.getByTestId('drop-preview')).not.toHaveAttribute('data-state', 'loading');
    }
    // заливка перевіреної цілі над парою — прозорість не більша за чверть
    const alphas = await page.locator('[data-cell]:has([data-lesson-id]) > .pointer-events-none.absolute.border-2').evaluateAll((zones) =>
      zones.map((zone) => {
        const context = document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D;
        context.fillStyle = getComputedStyle(zone).backgroundColor;
        context.fillRect(0, 0, 1, 1);
        return (context.getImageData(0, 0, 1, 1).data[3] ?? 255) / 255;
      }),
    );
    expect(alphas.length).toBeGreaterThan(2);
    expect(Math.max(...alphas)).toBeLessThan(0.3);
    await page.keyboard.press('Escape');
  });
}

for (const width of [1280, 1440]) {
  test(`спортзал ${width}: коди всіх груп видно повністю`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await openBoard(page, `?view=room&q=${encodeURIComponent('с.з')}`);
    const cut = await page.locator('[data-lesson-id]').evaluateAll((chips) =>
      chips.flatMap((chip) => {
        const title = [...chip.querySelectorAll('span')].find((span) => span.children.length === 0 && /^\d\p{Lu}+\d?/u.test(span.textContent ?? ''));
        if (!title) return [`без коду: ${chip.getAttribute('aria-label')}`];
        const text = title.getBoundingClientRect();
        const box = chip.getBoundingClientRect();
        const cell = (chip.closest('[data-cell]') as HTMLElement).getBoundingClientRect();
        const whole = title.scrollWidth <= title.clientWidth + 1 && text.right <= box.right && box.right <= cell.right + 1 && box.bottom <= cell.bottom + 1;
        return whole ? [] : [title.textContent ?? ''];
      }),
    );
    expect(await page.locator('[data-lesson-id]').count()).toBeGreaterThan(40);
    expect(cut).toEqual([]);
  });
}

test('Групи → Викладачі: пошук очищається, інші фільтри лишаються', async ({ page }) => {
  await openBoard(page, `?q=${encodeURIComponent('4КІ1')}&course=4`);
  await page.getByRole('radio', { name: 'Викладачі' }).click();
  await expect(search(page)).toHaveValue('');
  await expect(page).toHaveURL(/course=4/);
  await expect(page).not.toHaveURL(/[?&]q=/);
  await expect(page.locator('[data-lesson-id]').first()).toBeVisible();
});

for (const width of [768, 1024, 1440, 1480]) {
  test(`підказки в полях пошуку вміщаються (${width})`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openBoard(page);
    for (const view of ['Групи', 'Викладачі', 'Аудиторії']) {
      await page.getByRole('radio', { name: view }).click();
      await expect.poll(() => placeholderSpare(search(page)), { message: view }).toBeGreaterThanOrEqual(0);
    }
    await page.goto('/admin/timetable?mode=diff');
    const changes = page.getByLabel('Пошук у змінах');
    await expect(changes).toBeVisible({ timeout: 30_000 });
    expect(await placeholderSpare(changes)).toBeGreaterThanOrEqual(0);
  });
}
