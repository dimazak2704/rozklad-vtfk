import { expect, test, type Page } from '@playwright/test';
import { loginWithMockRoles } from './support/mock-auth';

/**
 * Розкладка адмінки на мок-API: що нічого не ховається за липкою панеллю чи правим краєм на телефоні,
 * планшеті й у масштабі 200 % (вікно 720×450), і що форми не лишають попереджень у консолі.
 * Ширину кожен тест задає сам, тож на телефонному проєкті (Pixel 7) їх не повторюємо.
 */
test.describe.configure({ timeout: 60_000 });
test.skip(({ isMobile }) => isMobile, 'Ширину вікна задає кожен тест');

/** Чи накрито елемент у фокусі чимось іншим у його центрі (липкою панеллю, шапкою). */
function focusedIsCovered(page: Page) {
  return page.evaluate(async () => {
    // WebKit прокручує до елемента у фокусі не одразу, а в наступних кадрах: міряємо, коли сторінка встала
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    for (let i = 0; i < 3; i += 1) await frame();
    const active = document.activeElement as HTMLElement | null;
    if (!active || active === document.body) return null;
    const rect = active.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return null;
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const name = active.getAttribute('aria-label') ?? (active as HTMLInputElement).labels?.[0]?.innerText ?? active.innerText;
    if (y < 0 || y > window.innerHeight) return { name, covered: 'поза вікном' };
    const hit = document.elementFromPoint(x, y);
    const own = hit && (active.contains(hit) || hit.contains(active) || [...((active as HTMLInputElement).labels ?? [])].some((label) => label.contains(hit)));
    return { name: name.trim().slice(0, 40), covered: own ? null : (hit?.closest('[class*="sticky"]') ? 'липка панель' : 'інший елемент') };
  });
}

for (const viewport of [
  { width: 390, height: 780 },
  { width: 720, height: 450 },
]) {
  test(`налаштування ${viewport.width}×${viewport.height}: панель «Є незбережені зміни» не накриває поле у фокусі`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await loginWithMockRoles(page, 'ADMIN');
    await page.goto('/admin/settings');
    const waiting = page.getByRole('spinbutton', { name: /Скільки чекати відповіді/ });
    await waiting.focus();
    await page.keyboard.press('ArrowUp');
    const bar = page.getByText('Є незбережені зміни');
    await expect(bar).toBeVisible();

    const covered: string[] = [];
    for (let step = 0; step < 40; step += 1) {
      await page.keyboard.press('Tab');
      const state = await focusedIsCovered(page);
      if (state?.covered && !/Зберегти|Скасувати/.test(state.name)) covered.push(`${state.name}: ${state.covered}`);
    }
    expect(covered).toEqual([]);

    // фокус з коду (як фокус на першій помилці після «Зберегти»), коли поле саме під панеллю: браузер піднімає його над нею
    const signatory = page.getByRole('textbox', { name: /Імʼя підписанта/ });
    await signatory.evaluate((element) => {
      (element as HTMLElement).blur();
      window.scrollBy(0, element.getBoundingClientRect().top - (window.innerHeight - 40));
    });
    expect(await signatory.evaluate((element) => element.getBoundingClientRect().top > window.innerHeight - 80)).toBe(true);
    await signatory.evaluate((element) => (element as HTMLElement).focus());
    expect((await focusedIsCovered(page))?.covered ?? null).toBeNull();
  });
}

test('сповіщення на 320 px: «Мої листи» і бічна колонка не ширші за екран', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 780 });
  await loginWithMockRoles(page, 'ADMIN');
  await page.goto('/admin/notifications');
  await expect(page.getByRole('heading', { name: 'Останні листи' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('complementary', { name: 'Поштовий сервер і останні листи' }).getByRole('listitem').first()).toBeVisible();
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
});

test('облік годин на планшеті 768 px: «Стан» і дія рядка видно без прокрутки таблиці вбік', async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 900 });
  await loginWithMockRoles(page, 'ADMIN');
  await page.goto('/admin/accounting');
  const table = page.getByRole('table').filter({ has: page.getByRole('columnheader', { name: 'Стан' }) });
  await expect(table).toBeVisible({ timeout: 30_000 });
  await expect(table.getByRole('columnheader', { name: 'Стан' })).toBeInViewport({ ratio: 1 });
  await expect(table.getByRole('link', { name: /^Додати \d+ па/ }).first()).toBeInViewport({ ratio: 1 });
  const wrapper = await table.evaluate((element) => ({ scrollWidth: element.parentElement!.scrollWidth, clientWidth: element.parentElement!.clientWidth }));
  expect(wrapper.scrollWidth).toBeLessThanOrEqual(wrapper.clientWidth);
});

test('навантаження на 1024 px: «Викладачі» й дії рядка вміщаються, довга назва дисципліни обрізається', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 900 });
  await loginWithMockRoles(page, 'ADMIN');
  await page.goto('/admin/load');
  const table = page.getByRole('table').filter({ has: page.getByRole('columnheader', { name: 'Викладачі' }) });
  await expect(table.getByRole('rowheader').first()).toBeVisible({ timeout: 30_000 });
  await expect(table.getByRole('columnheader', { name: 'Викладачі' })).toBeInViewport({ ratio: 1 });
  await expect(table.getByRole('button', { name: /^Дії:/ }).first()).toBeInViewport({ ratio: 1 });
  const wrapper = await table.evaluate((element) => ({ scrollWidth: element.parentElement!.scrollWidth, clientWidth: element.parentElement!.clientWidth }));
  expect(wrapper.scrollWidth).toBeLessThanOrEqual(wrapper.clientWidth);
});

for (const width of [768, 1024]) {
  test(`календар ${width} px: таблиця періодів вміщається разом з діями рядка`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await loginWithMockRoles(page, 'ADMIN');
    await page.goto('/admin/calendar');
    const table = page.getByRole('table', { name: /Календарні періоди/ });
    await expect(table.getByRole('rowheader').first()).toBeVisible({ timeout: 30_000 });
    await table.scrollIntoViewIfNeeded();
    await expect(table.getByRole('button', { name: /^Дії:/ }).first()).toBeInViewport({ ratio: 1 });
    const wrapper = await table.evaluate((element) => ({ scrollWidth: element.parentElement!.scrollWidth, clientWidth: element.parentElement!.clientWidth }));
    expect(wrapper.scrollWidth).toBeLessThanOrEqual(wrapper.clientWidth);
  });
}

test('календар: «Вид» у новому періоді без попередження «uncontrolled to controlled», поки види вантажаться', async ({ page }) => {
  const warnings: string[] = [];
  page.on('console', (message) => {
    if (/uncontrolled to controlled|controlled to uncontrolled/.test(message.text())) warnings.push(message.text());
  });
  await loginWithMockRoles(page, 'DISPATCHER');
  await page.goto('/admin/calendar');
  await page.getByRole('button', { name: 'Додати період' }).first().click();
  const kind = page.getByRole('dialog').getByRole('combobox', { name: /^Вид/ });
  await expect(kind).toContainText('Практика', { timeout: 30_000 });
  expect(warnings).toEqual([]);
});

test('доступ на телефоні 390 px: довга адреса в «Доступ надано» переноситься, сповіщення не повторює заголовок', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await loginWithMockRoles(page, 'ADMIN');
  await page.goto('/admin/access');
  await page.getByRole('button', { name: 'Надати доступ' }).click();
  const dialog = page.getByRole('dialog', { name: 'Надати доступ' });
  // порожня форма: фокус на першій помилці — «Викладач», а не e-mail під ним
  await dialog.getByRole('button', { name: 'Надати доступ' }).click();
  await expect(dialog.getByText('Виберіть викладача')).toBeVisible();
  await expect(dialog.getByRole('combobox', { name: /Викладач/ })).toBeFocused();

  const email = 'oleksandra.velykodovha-prizvyshchenko.testova.adresa.dlya.perevirky@vtc.vn.ua';
  await dialog.getByRole('radio', { name: 'Диспетчер' }).click();
  await dialog.getByRole('textbox', { name: /E-mail/ }).fill(email);
  await dialog.getByRole('textbox', { name: /Ім’я/ }).fill('Олександра Великодовга-Прізвищенко-Тестова');
  await dialog.getByRole('button', { name: 'Надати доступ' }).click();

  const granted = page.getByRole('dialog', { name: 'Доступ надано' });
  await expect(granted.getByRole('textbox', { name: 'Посилання для пароля' })).toHaveValue(/\/password\//);
  const overflow = await granted.evaluate((element) => {
    const right = element.getBoundingClientRect().right;
    return [...element.querySelectorAll('span, p')].filter((node) => node.getBoundingClientRect().right > right + 1).map((node) => node.textContent?.slice(0, 30));
  });
  expect(overflow).toEqual([]);
  await expect(page.getByText(/^Доступ надано:/)).toHaveCount(0);
});

test.describe('меню розділів без миші', () => {
  // планшет: дотик і жодного наведення, тож назви розділів мають бути видні без підказок
  test.use({ hasTouch: true });

  const menuButton = (page: Page) => page.getByRole('button', { name: 'Меню розділів' });
  const menu = (page: Page) => page.getByRole('dialog', { name: 'Розділи панелі диспетчера' });

  async function openChanges(page: Page, width: number, height = 768): Promise<void> {
    await loginWithMockRoles(page, 'ADMIN');
    await page.clock.setFixedTime(new Date('2026-11-09T08:05:00Z'));
    await page.setViewportSize({ width, height });
    await page.goto('/admin/changes?date=2026-11-09');
    await expect(page.getByRole('heading', { level: 1, name: 'Заміни' })).toBeVisible({ timeout: 30_000 });
  }

  for (const width of [1023, 1024, 1179]) {
    test(`${width} px: одна кнопка меню відкриває всі розділи з назвами поверх сторінки, а таблиця не вужчає`, async ({ page }) => {
      await openChanges(page, width);
      await expect(menuButton(page)).toHaveCount(1);
      const contentWidth = () => page.getByRole('main').evaluate((main) => main.getBoundingClientRect().width);
      const before = await contentWidth();

      await menuButton(page).tap();
      const nav = menu(page).getByRole('navigation', { name: 'Розділи панелі диспетчера' });
      for (const name of ['Сьогодні', 'Заміни', 'Розпорядження', 'Розклад']) {
        await expect(nav.getByRole('link', { name })).toHaveText(new RegExp(name));
      }
      expect(await contentWidth()).toBe(before);

      // закрили — фокус знову на кнопці, з якої відкрили
      await page.keyboard.press('Escape');
      await expect(menu(page)).toBeHidden();
      await expect(menuButton(page)).toBeFocused();

      // розділ із групи — теж за назвою, і меню закривається саме
      await menuButton(page).tap();
      await nav.getByRole('button', { name: 'Планування' }).tap();
      await nav.getByRole('link', { name: 'Календар' }).tap();
      await expect(page).toHaveURL(/\/admin\/calendar/);
      await expect(menu(page)).toBeHidden();
    });
  }

  test('1180 px: панель повна, окремої кнопки меню немає', async ({ page }) => {
    await openChanges(page, 1180);
    await expect(menuButton(page)).toHaveCount(0);
    await expect(page.getByRole('navigation', { name: 'Розділи панелі диспетчера' }).getByRole('link', { name: 'Розпорядження' })).toHaveText(/Розпорядження/);
  });

  test('поворот планшета з відкритим меню: меню лишається видимим або закривається, а сторінка завжди відповідає на дотик', async ({ page }) => {
    await openChanges(page, 768, 1024);
    await menuButton(page).tap();
    await expect(menu(page)).toBeVisible();

    await page.setViewportSize({ width: 1024, height: 768 });
    await expect(menu(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu(page)).toBeHidden();
    // кнопки, з якої відкривали, вже не видно: фокус — на тій, що є на екрані
    await expect(menuButton(page)).toBeFocused();

    await menuButton(page).tap();
    await page.setViewportSize({ width: 1180, height: 820 });
    await expect(menu(page)).toBeHidden();
    await expect(page.getByRole('main')).toBeFocused();
    await page.getByRole('navigation', { name: 'Розділи панелі диспетчера' }).getByRole('link', { name: 'Розпорядження' }).tap();
    await expect(page.getByRole('heading', { level: 1, name: 'Розпорядження' })).toBeVisible();

    // назад у вертикальне положення: меню не відкривається саме
    await page.setViewportSize({ width: 820, height: 1180 });
    await expect(menuButton(page)).toBeVisible();
    await expect(menu(page)).toBeHidden();
  });
});
