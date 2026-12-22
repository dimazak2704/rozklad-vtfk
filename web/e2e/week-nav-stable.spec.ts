import { expect, test, type Page } from '@playwright/test';

// Dev-сервер компілює модулі на льоту: перший запуск сторінки буває повільним
test.describe.configure({ timeout: 90_000 });

/** Понеділок 09.11.2026, 10:05 у Києві. */
const NOW = new Date('2026-11-09T08:05:00Z');

/** Усі місця, де побувала кнопка «›», поки її натискали: кожен кадр, а не лише спокій між натисканнями. */
async function placesWhilePaging(page: Page, clicks: number): Promise<string[]> {
  const next = page.getByRole('main').getByRole('button', { name: 'Наступний тиждень' });
  await next.evaluate((button) => {
    const places = new Set<string>();
    const look = () => {
      const { x, y } = button.getBoundingClientRect();
      places.add(`${Math.round(x)},${Math.round(y)}`);
      requestAnimationFrame(look);
    };
    look();
    Object.assign(window, { __places: places });
  });
  for (let i = 0; i < clicks; i += 1) {
    const dates = page.getByRole('main').getByRole('button', { name: /Обрати тиждень$/ });
    const before = await dates.getAttribute('aria-label');
    await next.click();
    await expect(dates).not.toHaveAttribute('aria-label', before!);
    await page.waitForTimeout(400);
  }
  return page.evaluate(() => [...(window as unknown as { __places: Set<string> }).__places]);
}

// Дотик: кнопки вищі, а рядок контексту цього тижня найдовший — підгрупа й заміна в групи, «Вільна до 2 пари» й заміна
// в аудиторії. Наступного тижня його майже немає, і зайвий рядок над перемикачем зсунув би «›»
for (const width of [320, 360, 412, 768]) {
  test(`${width}, дотик: «›» на місці й тоді, коли цього тижня під назвою є що сказати`, async ({ page, isMobile }) => {
    test.skip(!isMobile, 'висота рядка — від дотику');
    await page.setViewportSize({ width, height: 800 });
    await page.clock.setFixedTime(new Date('2026-11-09T07:35:00Z'));
    await page.goto('/g/4КІ1?view=week&sub=1');
    const main = page.getByRole('main');
    await expect(main.getByRole('button', { name: '1 підгрупа — змінити' })).toBeVisible({ timeout: 30_000 });
    await expect(main.getByRole('button', { name: /заміна цього тижня$/ })).toBeVisible();
    expect(await placesWhilePaging(page, 2)).toHaveLength(1);

    const room = await page.evaluate(async () => {
      const rooms = (await (await fetch('/api/public/rooms')).json()) as { id: string }[];
      for (const { id } of rooms) {
        const week = (await (await fetch(`/api/public/schedule/room/${id}?from=2026-11-09&to=2026-11-13`)).json()) as { days: { lessons: { kind: string }[] }[] };
        const [monday] = week.days;
        if (monday?.lessons.some((lesson) => lesson.kind === 'SUBSTITUTED')) return id;
      }
      return null;
    });
    await page.goto(`/r/${room}?view=week`);
    await expect(main.getByText(/^Зараз (вільна|іде заняття)/)).toBeAttached({ timeout: 30_000 });
    await expect(main.getByRole('button', { name: /цього тижня$/ })).toBeVisible();
    expect(await placesWhilePaging(page, 2)).toHaveLength(1);
  });
}

for (const width of [360, 375, 768, 1024, 1280, 1440]) {
  test(`${width}: гортання тижнів викладача, аудиторії й групи не зсуває «›» з-під курсора чи пальця`, async ({ page, isMobile }) => {
    test.skip(isMobile, 'ширину задає сам тест: другий проєкт повторив би те саме');
    await page.setViewportSize({ width, height: 900 });
    await page.clock.setFixedTime(NOW);
    await page.goto('/g/4КІ1?view=week');
    const cell = page.locator('.lesson-cell').first();
    await expect(cell).toBeVisible({ timeout: 30_000 });
    // тижні 16–20 листопада … 7–11 грудня: дати коротші й довші, пари є не кожного тижня
    expect(await placesWhilePaging(page, 4)).toHaveLength(1);

    for (const kind of ['викладача', 'аудиторії']) {
      await page.goto('/g/4КІ1?view=week');
      await cell.focus();
      await page.keyboard.press('Enter');
      const link = page.getByRole('dialog', { name: /^Деталі:/ }).getByRole('link', { name: new RegExp(`розклад ${kind}`) });
      const href = await link.getAttribute('href');
      await page.goto(href!);
      await expect(cell).toBeVisible({ timeout: 30_000 });
      expect(await placesWhilePaging(page, 4)).toHaveLength(1);
    }
  });
}
