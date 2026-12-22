import { expect, test, type Page } from '@playwright/test';
import { loginWithMockRoles } from './support/mock-auth';

// Аудит кабінету викладача: чи веде дія саме туди, куди людина хотіла, і чи повертається фокус.
// Мок-API, демо-викладач «Кренцін»; понеділок, 9 листопада 2026, 10:05 за Києвом.
test.describe.configure({ timeout: 90_000 });

const NOW = new Date('2026-11-09T08:05:00Z');

test.beforeEach(async ({ page }) => {
  await loginWithMockRoles(page, 'TEACHER');
  await page.clock.setFixedTime(NOW);
});

test('«Мої пари»: у картці пари я — простим текстом, а група відкривається з тим самим поданням і днем; «Назад» — у кабінет', async ({ page, isMobile }) => {
  await page.goto('/me');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Мій розклад', { timeout: 30_000 });
  const lessons = page.getByRole('region', { name: 'Мої пари' });
  // на телефоні — подання «День», на компʼютері — «Тиждень»; пара 4КІ1 у понеділок, 2 пара
  const view = isMobile ? 'day' : 'week';
  await expect(lessons.getByRole('radio', { name: isMobile ? 'День' : 'Тиждень', exact: true })).toBeChecked();
  const cell = lessons.locator('[aria-haspopup="dialog"]').filter({ hasText: '4КІ1' }).first();
  if (isMobile) await cell.tap();
  else await cell.click();

  const details = page.getByRole('dialog').filter({ hasText: 'Сучасні технології проєктування' });
  await expect(details).toBeVisible();
  await expect(details).toContainText('Кренцін');
  // моя ж публічна сторінка з кабінету — не ціль переходу
  await expect(details.getByRole('link', { name: /Кренцін/ })).toHaveCount(0);
  const group = details.getByRole('link', { name: /^4КІ1/ });
  // дата пари є в адресі завжди: увечері сторінка групи без неї відкрила б уже наступний день
  await expect(group).toHaveAttribute('href', new RegExp(`\\?view=${view}&date=2026-11-09$`));
  await expect(details.getByRole('link', { name: /^ауд\.\s*301/ })).toHaveAttribute('href', new RegExp(`\\?view=${view}&date=2026-11-09$`));

  if (isMobile) await group.tap();
  else await group.click();
  await expect(page).toHaveURL(new RegExp(`/g/[^?]+\\?view=${view}&date=2026-11-09$`));
  await expect(page.getByRole('heading', { level: 1 })).toContainText('4КІ1');
  await expect(page.getByRole('radio', { name: isMobile ? 'День' : 'Тиждень', exact: true }).first()).toBeChecked();

  await page.goBack();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Мій розклад');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('«Мої пари» на іншому дні: перехід до аудиторії — на той самий обраний день', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'вкладки днів — у поданні «День»');
  await page.goto('/me');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Мій розклад', { timeout: 30_000 });
  const lessons = page.getByRole('region', { name: 'Мої пари' });
  await lessons.getByRole('radio', { name: /Ср\s*11/ }).tap();
  await expect(page).toHaveURL(/\/me\?date=2026-11-11$/);
  await lessons.locator('[aria-haspopup="dialog"]').filter({ hasText: '4КІ2' }).first().tap();
  const details = page.getByRole('dialog').filter({ hasText: 'Сучасні технології проєктування' });
  const room = details.getByRole('link', { name: /^ауд\.\s*304/ });
  await expect(room).toHaveAttribute('href', /\?view=day&date=2026-11-11$/);
  await room.tap();
  await expect(page).toHaveURL(/\/r\/[^?]+\?view=day&date=2026-11-11$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/me\?date=2026-11-11$/);
  await expect(lessons.getByRole('radio', { name: /Ср\s*11/ })).toBeChecked();
});

test('«Мої відсутності» з клавіатури: видалення не кидає фокус на початок сторінки, «Скасувати» повертає його на рядок', async ({ page, isMobile }) => {
  test.skip(isMobile, 'клавіатура — на компʼютері');
  await page.goto('/me/absences');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Мої відсутності', { timeout: 30_000 });
  const remove = page.getByRole('button', { name: /^Видалити відсутність/ });
  const label = (await remove.getAttribute('aria-label')) ?? '';
  await remove.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: label })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Попереду' })).toBeFocused();

  await page.locator('[data-sonner-toast]').getByRole('button', { name: 'Скасувати' }).click();
  await expect(page.getByRole('button', { name: label })).toBeFocused();
});

/** Верх таблиці, рядок днів і рядок першої пари у вікні. */
function gridBoxes(page: Page) {
  return page.locator('table:has(thead th[aria-current="date"])').evaluate((table) => {
    const box = (element: Element | null) => {
      const { top, bottom } = (element as Element).getBoundingClientRect();
      return { top: Math.round(top), bottom: Math.round(bottom) };
    };
    return { table: box(table), head: box(table.querySelector('thead th[aria-current="date"]')), row: box(table.querySelector('tbody tr')) };
  });
}

for (const width of [768, 1023, 1024, 1440]) {
  test(`сітка тижня, ${width} px: рядок днів не лягає на першу пару ні до, ні після прокрутки`, async ({ page, isMobile }) => {
    test.skip(isMobile, 'ширину задає сам тест');
    await page.setViewportSize({ width, height: 600 });
    // поява розкладу ковзає на кілька пікселів: міряємо вже на місці
    await page.emulateMedia({ reducedMotion: 'reduce' });
    // публічна сторінка групи — та сама сітка, але лише від 1024 px
    for (const url of width >= 1024 ? ['/me?view=week', '/g/4КІ1?view=week'] : ['/me?view=week']) {
      await page.goto(url);
      await expect(page.locator('thead th[aria-current="date"]')).toBeVisible({ timeout: 30_000 });
      await page.evaluate(() => window.scrollTo(0, 0));
      const before = await gridBoxes(page);
      expect(before.head.top - before.table.top, url).toBeLessThanOrEqual(1);
      expect(before.row.top, url).toBeGreaterThanOrEqual(before.head.bottom - 1);

      // верх таблиці — просто під шапкою сайту: рядок днів ще на своєму місці
      const bar = await page.locator('header').first().evaluate((header) => Math.round(header.getBoundingClientRect().bottom));
      await page.evaluate((top) => window.scrollBy({ top, behavior: 'instant' }), before.table.top - bar - 4);
      const under = await gridBoxes(page);
      expect(under.row.top, url).toBeGreaterThanOrEqual(under.head.bottom - 1);

      // далі: від lg рядок днів липне під шапкою сайту, вужче їде разом із таблицею
      await page.evaluate(() => window.scrollBy({ top: 80, behavior: 'instant' }));
      const scrolled = await gridBoxes(page);
      if (width >= 1024) expect(Math.abs(scrolled.head.top - bar), url).toBeLessThanOrEqual(1);
      else expect(scrolled.head.top - scrolled.table.top, url).toBeLessThanOrEqual(1);
    }
  });
}

test('інший тиждень: «До цього тижня» видно повністю, воно натискається й на телефоні веде фокус на розклад', async ({ page, isMobile }) => {
  for (const view of ['week', 'day']) {
    await page.goto(`/me?view=${view}&date=2026-11-18`);
    const lessons = page.getByRole('region', { name: 'Мої пари' });
    const back = lessons.getByRole('button', { name: 'До цього тижня' });
    await expect(back).toBeVisible({ timeout: 30_000 });
    await expect(lessons.getByText('4КІ2').first()).toBeVisible();
    // посередині вікна: на телефоні внизу стоїть меню
    await back.evaluate((button) => button.scrollIntoView({ block: 'center', behavior: 'instant' }));
    // біля нижнього краю напису — сама кнопка, а не таблиця чи вкладки днів
    expect(
      await back.evaluate((button) => {
        const box = button.getBoundingClientRect();
        return button.contains(document.elementFromPoint(box.left + box.width / 2, box.bottom - 2));
      }),
    ).toBe(true);
    // головний шлях назад на телефоні: палець влучає не лише в сам рядок тексту
    if (isMobile) expect((await back.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await back.click();
    await expect(back).toHaveCount(0);
    await expect(page).not.toHaveURL(/date=/);
    if (isMobile) expect(await lessons.evaluate((region) => region !== document.activeElement && region.contains(document.activeElement))).toBe(true);
  }
});

test('«Побажання» на 320 px: код групи, підгрупа й довга дисципліна видно повністю, таблиця не гортається вбік', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'ширина телефона');
  await page.setViewportSize({ width: 320, height: 780 });
  // найдовше, що буває в клітинці: підгрупа, шестилітерна дисципліна і лише один тиждень
  await page.addInitScript(() => {
    const real = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const response = await real(input, init);
      if (!/\/me\/template/.test(input instanceof Request ? input.url : String(input))) return response;
      const lessons = (await response.json()) as Array<{ discipline: object }>;
      return Response.json(
        lessons.map((lesson, index) => (index % 2 ? lesson : { ...lesson, subgroup: 1, parity: 'NUMERATOR', discipline: { ...lesson.discipline, shortName: 'НДЕКСМ' } })),
      );
    };
  });
  await page.goto('/me/preferences');
  const table = page.getByRole('table');
  await expect(table.getByText('НДЕКСМ').first()).toBeVisible({ timeout: 30_000 });
  const cut = await table.evaluate((element) => {
    const wrapper = element.parentElement as HTMLElement;
    const texts = [...element.querySelectorAll('td button span, th span')].filter((span) => span.clientWidth > 1 && span.scrollWidth > span.clientWidth);
    // час у першій колонці не залазить на сусідню клітинку
    const times = [...element.querySelectorAll('tbody th')].filter((cell) =>
      [...cell.children].some((child) => child.getBoundingClientRect().right > cell.getBoundingClientRect().right + 0.5),
    );
    return { texts: texts.map((span) => span.textContent), times: times.map((cell) => cell.textContent), aside: wrapper.scrollWidth - wrapper.clientWidth };
  });
  expect(cut).toEqual({ texts: [], times: [], aside: 0 });
});
