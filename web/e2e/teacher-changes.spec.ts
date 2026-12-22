import { expect, test, type Locator, type Page } from '@playwright/test';
import { loginWithMockRoles } from './support/mock-auth';

// «Мої заміни» після відповіді на запит: рядок відкриває деталі (картка на компʼютері, шторка на телефоні).
// Мок-API, демо-викладач «Кренцін»; понеділок, 9 листопада 2026, 10:05 за Києвом.
test.describe.configure({ timeout: 90_000 });

const NOW = new Date('2026-11-09T08:05:00Z');
/** Запит на завтра: 1 пара, НДЕКСМ у 4КІ2 замість Непийводи, ауд. 14. */
const TOMORROW = /^Запит на заміну: 4КІ2, завтра, 10\s+листопада, 1 пара$/;
const DETAILS = /^Деталі заміни: 4КІ2, завтра, 10\s+листопада, 1\s+пара$/;

async function openCabinet(page: Page): Promise<void> {
  await page.goto('/me');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Мій розклад', { timeout: 30_000 });
}

function myChanges(page: Page): Locator {
  return page.getByRole('region', { name: 'Мої заміни' });
}

/** Підтвердити завтрашній запит і дочекатися, поки мине час на «Скасувати» (8 с) і відповідь піде на сервер. */
async function confirmTomorrow(page: Page): Promise<Locator> {
  const card = page.getByRole('article', { name: TOMORROW });
  await card.getByRole('button', { name: 'Підтверджую' }).click();
  await expect(card).toHaveCount(0);
  const row = myChanges(page).getByRole('button', { name: /^Деталі заміни:/ });
  await expect(row).toHaveCount(1, { timeout: 15_000 });
  return row;
}

/** Відкрити деталі так, як це робить людина: на телефоні — дотиком, на компʼютері — кліком. */
async function open(row: Locator, isMobile: boolean): Promise<void> {
  if (isMobile) await row.tap();
  else await row.click();
}

test.describe('«Мої заміни»: деталі підтвердженої заміни', () => {
  test.beforeEach(async ({ page }) => {
    await loginWithMockRoles(page, 'TEACHER');
    await page.clock.setFixedTime(NOW);
  });

  test('після підтвердження рядок показує день, пару, час, аудиторію й стан і відкриває деталі', async ({ page, isMobile }) => {
    await openCabinet(page);
    const row = await confirmTomorrow(page);
    await row.scrollIntoViewIfNeeded();
    // усе потрібне видно в самому рядку, без відкриття
    await expect(row).toContainText('Завтра');
    await expect(row).toContainText(/1\s+пара/);
    await expect(row).toContainText('08:30');
    await expect(row).toContainText(/ауд\.\s*14 · замість Непийвода/);
    await expect(row).toContainText('Підтверджено');
    await expect(row).toHaveAttribute('aria-haspopup', 'dialog');

    await open(row, isMobile);
    const details = page.getByRole('dialog', { name: DETAILS });
    await expect(details).toBeVisible();
    await expect(details).toContainText('Надійність, діагностика та експлуатація');
    await expect(details).toContainText(/Вівторок, 10\s+листопада, 1\u2011ша пара · 08:30–09:30/);
    await expect(details).toContainText('Підтверджено');
    await expect(details).toContainText('Розпорядження ще не опубліковано');
    // стара пара — лише закресленим «Було», не як чинна
    await expect(details.locator('s', { hasText: 'Непийвода' })).toBeVisible();
    await expect(details.getByRole('link', { name: /^4КІ2/ })).toHaveAttribute('href', /\?view=day&date=2026-11-10$/);
    await expect(details.getByRole('link', { name: /^ауд\.\s*14/ })).toHaveAttribute('href', /^\/r\/[^?]+\?view=day&date=2026-11-10$/);

    // Escape закриває деталі: рядок на місці, прокрутка не стрибнула, фокус — знову на рядку
    await page.keyboard.press('Escape');
    await expect(details).toBeHidden();
    await expect(row).toBeInViewport();
    // і після дотику в iOS Safari, що сам кнопку не фокусує: шторка повертає фокус на рядок, з якого її відкрили
    await expect(row).toBeFocused();
  });

  test('з клавіатури: Enter відкриває деталі, Escape закриває, фокус лишається на рядку', async ({ page, isMobile, browserName }) => {
    test.skip(isMobile, 'клавіатура — на компʼютері');
    await openCabinet(page);
    const row = await confirmTomorrow(page);
    await row.focus();
    await page.keyboard.press('Enter');
    const details = page.getByRole('dialog', { name: DETAILS });
    await expect(details).toBeVisible();
    await expect(row).toHaveAttribute('aria-expanded', 'true');
    // наступний Tab — у картку, до першого посилання (аудиторія)
    // Safari за замовчуванням переходить Tab лише між полями, а до посилань — Option+Tab
    await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
    await expect(details.getByRole('link', { name: /^ауд\.\s*14/ })).toBeFocused();
    // фокус на посиланні відкриває його підказку: перший Escape закриває її, другий — саму картку
    await expect(page.getByRole('tooltip')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('tooltip')).toBeHidden();
    await expect(details).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(details).toBeHidden();
    await expect(row).toBeFocused();
  });

  test('з деталей — у розклад групи саме на день заміни, і «Назад» повертає до кабінету', async ({ page, isMobile }) => {
    await openCabinet(page);
    const row = await confirmTomorrow(page);
    await open(row, isMobile);
    const details = page.getByRole('dialog', { name: DETAILS });
    await details.getByRole('link', { name: /^4КІ2/ }).click();
    await expect(page).toHaveURL(/\/g\/[^?]+\?view=day&date=2026-11-10$/);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('4КІ2', { timeout: 30_000 });
    // день заміни, а не поточний: вибрано вівторок, і видно саме його пари
    await expect(page.getByRole('radio', { name: /^Вт 10\./ })).toBeChecked();
    await expect(page.getByRole('region', { name: /^Вівторок, 10\s+листопада$/ })).toBeVisible();
    await expect(page.getByRole('dialog', { name: DETAILS })).toHaveCount(0);

    await page.goBack();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Мій розклад');
    await expect(myChanges(page).getByRole('button', { name: /^Деталі заміни:/ })).toContainText('Підтверджено');
  });

  test('пряме посилання /me?change=… на вже підтверджену заміну веде до її рядка, і він відкривається', async ({ page, isMobile }) => {
    await openCabinet(page);
    const row = await confirmTomorrow(page);
    const id = (await myChanges(page).locator('li[id^="change-"]').getAttribute('id'))?.slice('change-'.length);
    expect(id).toBeTruthy();
    // посилання відкривають у тому самому застосунку (повне перезавантаження скинуло б мок-сховище)
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.evaluate((target) => {
      history.pushState({}, '', `/me?change=${target}`);
      dispatchEvent(new PopStateEvent('popstate'));
    }, id);
    await expect(page.getByText('Цей запит уже не чекає відповіді')).toBeVisible();
    await expect(row).toBeInViewport();
    await open(row, isMobile);
    await expect(page.getByRole('dialog', { name: DETAILS })).toContainText('Підтверджено');
  });

  test('скасоване підтвердження й відмова не потрапляють у «Мої заміни»', async ({ page }) => {
    await openCabinet(page);
    const card = page.getByRole('article', { name: TOMORROW });
    await card.getByRole('button', { name: 'Підтверджую' }).click();
    await expect(card).toHaveCount(0);
    // передумав у сповіщенні: запит повертається, а «Мої заміни» лишаються порожніми й після часу на скасування
    await page.getByRole('button', { name: 'Скасувати' }).click();
    await expect(card).toHaveCount(1);
    await page.waitForTimeout(9_000);
    await expect(myChanges(page).getByRole('button', { name: /^Деталі заміни:/ })).toHaveCount(0);

    await card.getByRole('button', { name: 'Не можу' }).click();
    await page.getByRole('button', { name: 'Відмовитися' }).click();
    await expect(card).toHaveCount(0);
    await expect(page.getByText(/^Ви відмовилися: /)).toBeVisible();
    await page.waitForTimeout(9_000);
    await expect(myChanges(page).getByRole('button', { name: /^Деталі заміни:/ })).toHaveCount(0);
  });
});

/** Завтрашній запит моку робимо запитом на 3–4 пари: у демо-даних таких немає. */
async function requestSeveralPairs(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const original = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const response = await original(input, init);
      const url = input instanceof Request ? input.url : String(input);
      if (!url.includes('/me/changes') || !response.ok) return response;
      const widen = <T extends { date: string }>(change: T) =>
        change.date === '2026-11-10' ? { ...change, kind: 'ADDITIONAL', pairFrom: 3, pairTo: 4 } : change;
      const body = (await response.json()) as { date: string } | { date: string }[];
      return Response.json(Array.isArray(body) ? body.map(widen) : widen(body), { status: response.status });
    };
  });
}

test('запит на 3–4 пари: картка, сповіщення, «Мої заміни» й деталі називають обидві пари й увесь час', async ({ page, isMobile }) => {
  await loginWithMockRoles(page, 'TEACHER');
  await page.clock.setFixedTime(NOW);
  await requestSeveralPairs(page);
  await openCabinet(page);

  const card = page.getByRole('article', { name: /^Запит на додаткову пару: 4КІ2, завтра, 10\s+листопада, 3–4 пари$/ });
  await expect(card).toContainText(/3–4\s+пари/);
  await expect(card).toContainText('11:00–13:10');
  // час від і до вміщається у свою колонку, а сторінка не гортається вбік
  const time = await card.getByText('11:00–13:10').boundingBox();
  const group = await card.getByText('4КІ2').boundingBox();
  expect(time && group && (time.x + time.width <= group.x || time.y + time.height <= group.y)).toBe(true);
  // не innerWidth: на телефоні він росте разом із задовгою сторінкою, і перевірка нічого не ловить; не clientWidth:
  // macOS із мишею тримає місце під смугу прокрутки, і clientWidth його рахує
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)).toBe(0);

  await card.getByRole('button', { name: 'Підтверджую' }).click();
  await expect(page.getByText(/^Підтверджено: 4КІ2, завтра 3–4\s+пари$/)).toBeVisible();
  const row = myChanges(page).getByRole('button', { name: /^Деталі додаткової пари:/ });
  await expect(row).toContainText('11:00–13:10', { timeout: 15_000 });
  await open(row, isMobile);
  await expect(page.getByRole('dialog', { name: /3–4\s+пари$/ })).toContainText(/Вівторок, 10\s+листопада, 3–4\s+пари · 11:00–13:10/);
});
