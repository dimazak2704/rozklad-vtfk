import { expect, test, type CDPSession, type Locator, type Page } from '@playwright/test';

// Dev-сервер компілює сторінки на льоту: перший запуск буває повільним
test.describe.configure({ timeout: 60_000 });

/** Понеділок, 9 листопада 2026, 10:05 за Києвом: на «Сьогодні» є пари, що потребують уваги. */
const NOW = new Date('2026-11-09T08:05:00Z');
const MOCK_ROLES_STORAGE_KEY = 'rozklad.mockRoles';

type Theme = 'light' | 'dark';

async function prepare(page: Page, theme: Theme, role?: 'DISPATCHER') {
  await page.clock.setFixedTime(NOW);
  await page.addInitScript(
    ([theme, role, rolesKey]) => {
      localStorage.setItem('rozklad.theme', JSON.stringify({ state: { preference: theme }, version: 1 }));
      // відкритий 3 курс: сітка кодів груп видна одразу
      localStorage.setItem('rozklad.home.openCourses', '[3]');
      if (role) sessionStorage.setItem(rolesKey, role);
    },
    [theme, role ?? '', MOCK_ROLES_STORAGE_KEY] as const,
  );
}

/** Тло (або тло псевдоелемента) і рамка: що людина бачить як заливку рядка. */
function look(target: Locator, pseudo?: '::before') {
  return target.evaluate((element, pseudo) => {
    const style = getComputedStyle(element, pseudo ?? null);
    return `${style.backgroundColor} ${style.filter}`;
  }, pseudo);
}

/** Місце цілі, коли сторінка довантажилась: два заміри поспіль через 300 мс збігаються (блоки вище вже не штовхають її). */
async function settledBox(page: Page, target: Locator) {
  let previous = '';
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await target.scrollIntoViewIfNeeded();
    const box = await target.boundingBox();
    const current = JSON.stringify(box);
    if (box && current === previous) return box;
    previous = current;
    await page.waitForTimeout(300);
  }
  throw new Error('ціль не встоялась на місці');
}

/**
 * Спокій → наведення → утримання кнопки миші → курсор виходить, кнопка ще натиснута → відпускання.
 * Повертає вигляд у кожному стані й чи рядок під натисканням змінив розмір, масштаб чи зсув.
 */
async function pressWithMouse(page: Page, target: Locator, pseudo?: '::before') {
  await page.mouse.move(1, 1);
  const box = await settledBox(page, target);
  const rest = await look(target, pseudo);
  await page.mouse.move(box.x + Math.min(16, box.width / 2), box.y + box.height / 2);
  // наведення тоновує плавно (150 мс): чекаємо, доки колір устоїться
  await expect.poll(() => look(target, pseudo)).not.toBe(rest);
  await page.waitForTimeout(200);
  const hover = await look(target, pseudo);
  await page.mouse.down();
  await expect.poll(() => look(target, pseudo)).not.toBe(hover);
  await page.waitForTimeout(200);
  const held = await look(target, pseudo);
  const heldBox = await target.boundingBox();
  // «без зсуву»: сам рядок не масштабується й не зсувається (місце на сторінці може змінити підвантаження сусідніх блоків)
  const motion = await target.evaluate((element) => {
    const style = getComputedStyle(element);
    return [style.transform, style.scale, style.translate].join(' ');
  });
  // курсор іде з рядка, кнопка ще натиснута: відпускання поза ним нічого не відкриває
  const url = page.url();
  await page.mouse.move(1, 1);
  await page.mouse.up();
  await page.waitForTimeout(200);
  expect(page.url()).toBe(url);
  const resized = heldBox?.width !== box.width || heldBox.height !== box.height;
  return { rest, hover, held, moved: resized || motion !== 'none none none' };
}

/** Утримання пальцем (Chromium: жест дотику через CDP — так само, як браузер телефона розпізнає дотик і прокрутку). */
async function holdWithFinger(page: Page, cdp: CDPSession, target: Locator) {
  const box = await settledBox(page, target);
  const rest = await look(target);
  const hold = cdp.send('Input.synthesizeTapGesture', {
    x: box.x + box.width / 2,
    y: box.y + box.height / 2,
    duration: 900,
    tapCount: 1,
    gestureSourceType: 'touch',
  });
  await page.waitForTimeout(400);
  const held = await look(target);
  await hold;
  return { rest, held };
}

for (const theme of ['light', 'dark'] as const) {
  test.describe(`Відгук на натискання · ${theme === 'light' ? 'світла' : 'темна'} тема`, () => {
    test('миша: «3 курс», код групи й код у «Замінах» на мить темнішають під натисканням, без зсуву', async ({ page, isMobile }) => {
      test.skip(isMobile, 'наведення й миша — на комп’ютері; дотик перевіряє окремий тест');
      await prepare(page, theme);
      await page.goto('/');
      const course = page.getByRole('button', { name: /^3 курс/ });
      await expect(course).toHaveAttribute('aria-expanded', 'true', { timeout: 30_000 });

      const coursePress = await pressWithMouse(page, course);
      expect(coursePress.hover).not.toBe(coursePress.rest);
      expect(coursePress.held).not.toBe(coursePress.hover);
      expect(coursePress.moved).toBe(false);
      // стара лінія між курсами не повертається ні в спокої, ні після натискання
      for (const row of await page.locator('#groups-heading + ul > li').all()) {
        await expect(row).toHaveCSS('border-top-width', '0px');
        await expect(row).toHaveCSS('border-bottom-width', '0px');
      }
      await expect(course).toHaveCSS('border-top-width', '0px');

      const panel = page.locator(`[id="${await course.getAttribute('aria-controls')}"]`);
      const code = panel.getByRole('link').first();
      const pill = code.locator('> span');
      const codePress = await pressWithMouse(page, pill);
      expect(codePress.held).not.toBe(codePress.hover);
      expect(codePress.held).not.toBe(codePress.rest);
      expect(codePress.moved).toBe(false);

      await page.goto('/changes');
      const groupLink = page.getByRole('link', { name: /розклад на цей день/ }).first();
      await expect(groupLink).toBeVisible({ timeout: 30_000 });
      const linkPress = await pressWithMouse(page, groupLink);
      expect(linkPress.held).not.toBe(linkPress.hover);
      expect(linkPress.held).not.toBe(linkPress.rest);
      expect(linkPress.moved).toBe(false);

      // рядок заміни — кнопка деталей із тлом у псевдоелементі
      const row = page.locator('ol > li > button').first();
      const rowPress = await pressWithMouse(page, row, '::before');
      expect(rowPress.held).not.toBe(rowPress.hover);
      expect(rowPress.moved).toBe(false);
    });

    test('миша: рядок «Потребують уваги» темнішає під натисканням і веде до своєї пари', async ({ page, isMobile }) => {
      test.skip(isMobile, 'наведення й миша — на комп’ютері');
      await prepare(page, theme, 'DISPATCHER');
      await page.goto('/admin');
      const row = page.locator('a[href*="/admin/changes?date="][href*="lesson="]').first();
      await expect(row).toBeVisible({ timeout: 30_000 });
      const press = await pressWithMouse(page, row);
      expect(press.hover).not.toBe(press.rest);
      expect(press.held).not.toBe(press.hover);
      expect(press.moved).toBe(false);

      // звичайний клік після натискання так само відкриває рішення для цієї пари
      const href = await row.getAttribute('href');
      await row.click();
      await expect(page).toHaveURL((url) => `${url.pathname}${url.search}` === href);
      await expect(page.getByRole('heading', { level: 1, name: 'Заміни' })).toBeVisible({ timeout: 30_000 });
    });
  });
}

test('без руху (reduced motion) натискання так само видно, а клавіатура показує фокус і відкриває курс', async ({ page, isMobile, browserName }) => {
  test.skip(isMobile, 'клавіатура й миша — на комп’ютері');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await prepare(page, 'light');
  await page.goto('/');
  const course = page.getByRole('button', { name: /^3 курс/ });
  await expect(course).toBeVisible({ timeout: 30_000 });
  const press = await pressWithMouse(page, course);
  expect(press.held).not.toBe(press.hover);
  expect(press.moved).toBe(false);

  // з клавіатури: кільце фокусу, Enter згортає й розгортає курс
  await page.getByRole('button', { name: /^2 курс/ }).focus();
  // Safari на macOS за замовчуванням водить Tab лише полями; до кнопок — Option+Tab
  await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
  await expect(course).toBeFocused();
  await expect(course).not.toHaveCSS('outline-style', 'none');
  await page.keyboard.press('Enter');
  await expect(course).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.press('Enter');
  await expect(course).toHaveAttribute('aria-expanded', 'true');
});

for (const theme of ['light', 'dark'] as const) {
  test(`дотик (${theme === 'light' ? 'світла' : 'темна'}): утримання пальцем тонує код групи; прокрутка пальцем з нього не відкриває й не тонує`, async ({
    page,
    browserName,
    isMobile,
  }) => {
    test.skip(!isMobile || browserName !== 'chromium', 'жести дотику через CDP — лише Chromium-телефон');
    await prepare(page, theme);
    const cdp = await page.context().newCDPSession(page);
    await page.goto('/changes');
    const groupLink = page.getByRole('link', { name: /розклад на цей день/ }).nth(1);
    await expect(groupLink).toBeVisible({ timeout: 30_000 });

    const { rest, held } = await holdWithFinger(page, cdp, groupLink);
    expect(held).not.toBe(rest);
    // довге утримання — не тап: сторінка лишається
    await expect(page).toHaveURL(/\/changes$/);
    await expect.poll(() => look(groupLink)).toBe(rest);

    // палець кладуть на код і гортають список: це прокрутка, не натискання
    const box = await settledBox(page, groupLink);
    const seen = new Set<string>();
    const sample = setInterval(() => {
      void look(groupLink).then((value) => seen.add(value), () => undefined);
    }, 20);
    const startY = await page.evaluate(() => window.scrollY);
    await cdp.send('Input.synthesizeScrollGesture', {
      x: box.x + box.width / 2,
      y: box.y + box.height / 2,
      yDistance: -200,
      gestureSourceType: 'touch',
      speed: 400,
    });
    clearInterval(sample);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(startY);
    await expect(page).toHaveURL(/\/changes$/);
    expect([...seen]).toEqual([rest]);

    // звичайний тап відкриває день групи
    const code = (await groupLink.textContent())?.trim() ?? '';
    await groupLink.tap();
    await expect(page).toHaveURL(new RegExp(`/g/${encodeURIComponent(code)}\\?date=2026-11-09&view=day`));
  });
}

test('дотик: утримання пальцем тонує «3 курс» і рядок «Потребують уваги», не відкриваючи їх', async ({ page, browserName, isMobile }) => {
  test.skip(!isMobile || browserName !== 'chromium', 'жести дотику через CDP — лише Chromium-телефон');
  await prepare(page, 'dark', 'DISPATCHER');
  const cdp = await page.context().newCDPSession(page);
  await page.goto('/');
  const course = page.getByRole('button', { name: /^3 курс/ });
  await expect(course).toHaveAttribute('aria-expanded', 'true', { timeout: 30_000 });
  const coursePress = await holdWithFinger(page, cdp, course);
  expect(coursePress.held).not.toBe(coursePress.rest);
  // довге утримання не перемикає курс
  await expect(course).toHaveAttribute('aria-expanded', 'true');

  await page.goto('/admin');
  const row = page.locator('a[href*="/admin/changes?date="][href*="lesson="]').first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  const rowPress = await holdWithFinger(page, cdp, row);
  expect(rowPress.held).not.toBe(rowPress.rest);
  await expect(page).toHaveURL(/\/admin$/);
});
