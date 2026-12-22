import { expect, test, type Page } from '@playwright/test';

// Dev-сервер компілює модулі на льоту: перший запуск сторінки буває повільним
test.describe.configure({ timeout: 90_000 });

/** Понеділок 09.11.2026, 10:05 у Києві: іде друга пара. */
const NOW = new Date('2026-11-09T08:05:00Z');

async function open(page: Page, path: string): Promise<void> {
  await page.clock.setFixedTime(NOW);
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 30_000 });
}

async function nextWeekAnimations(page: Page): Promise<string[][]> {
  // The title and controls appear before the first timetable. Wait for actual lessons, then
  // sample inside the browser until the practice week has actually loaded.
  await expect(page.locator('main [data-lesson-title]').first()).toBeVisible();
  const recorder = await page.evaluateHandle(() => {
    const seen = new Map<Animation, string[]>();
    let frame = 0;
    function sample() {
      for (const animation of document.getAnimations()) {
        if (animation.constructor.name === 'Animation' && animation.effect instanceof KeyframeEffect) {
          seen.set(animation, animation.effect.getKeyframes().map((key) => String(key.transform ?? key.opacity)));
        }
      }
      frame = requestAnimationFrame(sample);
    }
    sample();
    return () => {
      cancelAnimationFrame(frame);
      return [...seen.values()];
    };
  });
  await page.getByRole('button', { name: /Наступний тиждень/ }).click();
  await expect(page.getByText(/^На тижні 16–20\sлистопада занять немає$/)).toBeVisible();
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
  return recorder.evaluate((stop) => stop());
}

test.describe('рух і деталі при наведенні', () => {
  test('наступний тиждень входить справа на 8 px', async ({ page }) => {
    await open(page, '/g/4%D0%9A%D0%861?view=week');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/4КІ1/);
    const seen = await nextWeekAnimations(page);
    expect(seen).toContainEqual(['translateX(8px)', 'none']);
  });

  test('без вподобання руху нічого не ковзає', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await open(page, '/g/4%D0%9A%D0%861?view=week');
    const seen = await nextWeekAnimations(page);
    expect(seen).toEqual([]);
  });

  test('мишею: смуга доріжки дня називає пару й час, код групи — групу повністю', async ({ page, isMobile }) => {
    test.skip(isMobile, 'на дотику підказок немає: ті самі відомості — у дзвінках і на сторінці групи');
    await open(page, '/');
    const segment = page.locator('[data-track-segment]').nth(1);
    await segment.hover();
    await expect(page.getByRole('tooltip')).toHaveText(/^2 пара · 09:40–10:40 · іде зараз$/);

    await page.mouse.move(0, 0);
    const course = page.getByRole('button', { name: /^4 курс/ });
    if ((await course.getAttribute('aria-expanded')) !== 'true') await course.click();
    await page.getByRole('link', { name: '4КІ1', exact: true }).hover();
    await expect(page.getByRole('tooltip')).toContainText('4 курс');
  });
});

test('наведення на третій курс не зливається із сусідніми рядками', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Потрібна миша');
  await page.goto('/');
  const course = (number: number) => page.getByRole('button', { name: new RegExp(`^${number} курс`) });
  const third = course(3);
  const background = () => third.evaluate((button) => getComputedStyle(button).backgroundColor);
  const initial = await background();
  await third.hover();
  await expect.poll(background).not.toBe(initial);
  const [above, current, below] = await Promise.all([2, 3, 4].map((n) =>
    course(n).evaluate((button) => {
      const { top, bottom } = button.getBoundingClientRect();
      return { top, bottom, border: getComputedStyle(button.closest('li')!).borderBottomWidth };
    }),
  ));
  expect(above.border).toBe('0px');
  expect(current.border).toBe('0px');
  expect(current.top).toBeGreaterThan(above.bottom);
  expect(below.top).toBeGreaterThan(current.bottom);
  await third.click();
  await expect(third).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('link', { name: '3ЕА1', exact: true })).toBeVisible();
});
