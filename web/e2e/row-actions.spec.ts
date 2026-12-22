import { expect, test, type Locator, type Page } from '@playwright/test';
import { loginWithMockRoles } from './support/mock-auth';

/**
 * Основна дія рядка таблиці з клавіатури: до назви чи номера доходить Tab (а не лише до меню «⋯»), Enter відкриває
 * саме цей запис, а після закриття фокус повертається на ту саму назву, фільтри лишаються. На телефоні — те саме
 * для рядка списку. Годинник — понеділок 09.11.2026, 10:05 за Києвом, як у рев’ю.
 */
test.describe.configure({ timeout: 90_000 });

const NOW = new Date('2026-11-09T08:05:00Z');

async function open(page: Page, role: 'ADMIN' | 'DISPATCHER', path: string, heading: string): Promise<void> {
  await loginWithMockRoles(page, role);
  await page.clock.setFixedTime(NOW);
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible({ timeout: 30_000 });
}

/**
 * Клавіша переходу по всіх елементах: Safari (WebKit) типово водить Tab лише полями вводу, а кнопки й посилання —
 * через Option+Tab (або з увімкненим «Tab виділяє кожен елемент»).
 */
function tabKey(page: Page): string {
  return page.context().browser()?.browserType().name() === 'webkit' ? 'Alt+Tab' : 'Tab';
}

/** Tab від заголовка сторінки, доки фокус не стане на `target`; повертає, скільки разу натиснули Tab. */
async function tabTo(page: Page, target: Locator, max = 80): Promise<number> {
  await expect(target).toBeVisible({ timeout: 30_000 });
  await page.locator('h1').first().evaluate((h1) => {
    h1.setAttribute('tabindex', '-1');
    h1.focus();
  });
  for (let presses = 1; presses <= max; presses += 1) {
    await page.keyboard.press(tabKey(page));
    if (await target.evaluate((element) => element === document.activeElement)) return presses;
  }
  throw new Error(`Tab не дійшов до ${target.toString()}`);
}

/** Назва першого елемента, на який Tab від заголовка сторінки ставить фокус усередині `container` (рядки таблиці). */
async function firstStopIn(page: Page, container: Locator, max = 80): Promise<string> {
  await page.locator('h1').first().evaluate((h1) => {
    h1.setAttribute('tabindex', '-1');
    h1.focus();
  });
  for (let presses = 1; presses <= max; presses += 1) {
    await page.keyboard.press(tabKey(page));
    const label = await container.evaluate((root) => {
      const active = document.activeElement;
      if (!active || !root.querySelector('tbody')?.contains(active)) return null;
      return active.getAttribute('aria-label') ?? active.textContent?.trim() ?? '';
    });
    if (label !== null) return label;
  }
  throw new Error('Tab не дійшов до рядків таблиці');
}

test('архів розпоряджень: Tab доходить до «№35», Enter відкриває саме цей документ', async ({ page }) => {
  await open(page, 'DISPATCHER', '/admin/orders?date=2026-11-09', 'Розпорядження');
  await page.getByRole('radio', { name: 'Архів' }).click();
  const archive = page.locator('#archive');
  const number = archive.getByRole('button', { name: '№35', exact: true });
  // з поля пошуку й «За датами» Tab іде одразу на номер, а не на меню рядка «Дії»
  expect(await firstStopIn(page, archive)).toBe('№35');
  await expect(number).toBeFocused();
  await expect(number).toBeInViewport();
  await page.keyboard.press('Enter');

  await expect(page.getByRole('radio', { name: 'Документ' })).toBeChecked();
  await expect(page.getByText('Документ з архіву на 19 жовтня 2026.')).toBeVisible();
  await expect(page.getByText(/^№35 на понеділок, 19\s+жовтня/)).toBeVisible();

  // назад до архіву: той самий рядок позначено як відкритий
  await page.getByRole('radio', { name: 'Архів' }).click();
  await expect(archive.locator('tr[aria-current="true"]')).toContainText('№35');
});

test('календарні періоди: назва періоду — кнопка, Enter відкриває його, Esc повертає фокус', async ({ page, isMobile }) => {
  await open(page, 'ADMIN', '/admin/calendar', 'Календар');
  const title = 'Основи національного спротиву';
  const target = isMobile
    ? page.getByRole('list', { name: /^Календарні періоди/ }).getByRole('button', { name: new RegExp(`^${title}`) })
    : page.getByRole('table', { name: /^Календарні періоди/ }).getByRole('button', { name: title, exact: true });
  await tabTo(page, target);
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: title });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('textbox', { name: /^Назва/ })).toHaveValue(title);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(target).toBeFocused();
});

test('види періодів: Tab іде на назву виду, а не лише на «Дії»; Enter відкриває вид, Esc повертає фокус', async ({ page, isMobile }) => {
  await open(page, 'ADMIN', '/admin/period-kinds', 'Види періодів');
  const target = isMobile
    ? page.getByRole('list', { name: 'Види періодів навчального процесу' }).getByRole('button', { name: /^НС · Національний спротив/ })
    : page.getByRole('table', { name: 'Види періодів навчального процесу' }).getByRole('button', { name: 'Національний спротив', exact: true });
  if (!isMobile) {
    // перша зупинка в таблиці — назва першого виду, не його меню «Дії: вид К»
    expect(await firstStopIn(page, page.getByRole('table', { name: 'Види періодів навчального процесу' }))).toBe('Канікули');
  }
  await tabTo(page, target);
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'НС · Національний спротив' });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(target).toBeFocused();
});

test('довідник груп: код групи — кнопка; після закриття картки пошук і фокус лишаються', async ({ page, isMobile }) => {
  await open(page, 'ADMIN', '/admin/catalog/groups?q=4%D0%BA%D1%96', 'Довідники');
  const search = page.getByLabel('Пошук групи');
  await expect(search).toHaveValue('4кі');
  const target = isMobile
    ? page.getByRole('list', { name: 'Групи коледжу' }).getByRole('button', { name: /^4КІ2/ })
    : page.getByRole('table', { name: 'Групи коледжу' }).getByRole('button', { name: '4КІ2', exact: true });
  await tabTo(page, target);
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Група 4КІ2' });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(target).toBeFocused();
  await expect(search).toHaveValue('4кі');
  await expect(page).toHaveURL(/q=4%D0%BA%D1%96/);
});

test('довідник груп: J/K і клік мишею по вільному місцю рядка не конфліктують з кнопкою', async ({ page, isMobile }) => {
  test.skip(isMobile, 'J/K і клік по клітинці таблиці — лише на широкому екрані, на телефоні рядок — одна кнопка');
  await open(page, 'ADMIN', '/admin/catalog/groups?q=4%D0%BA%D1%96', 'Довідники');
  const table = page.getByRole('table', { name: 'Групи коледжу' });
  await expect(table.getByRole('button', { name: '4КІ1', exact: true })).toBeVisible({ timeout: 30_000 });
  await page.locator('h1').first().click();
  // J двічі — другий рядок, Enter відкриває саме його (і один раз)
  await page.keyboard.press('j');
  await page.keyboard.press('j');
  await expect(table.locator('tr[aria-current="true"]')).toContainText('4КІ2');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Група 4КІ2' })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // клік по курсу (вільне місце рядка): відкриває 4КІ3, після закриття фокус — на коді цієї групи
  const row = table.locator('tr', { has: page.getByRole('button', { name: '4КІ3', exact: true }) });
  await row.getByRole('cell').first().click();
  await expect(page.getByRole('dialog', { name: 'Група 4КІ3' })).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Скасувати' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(table.getByRole('button', { name: '4КІ3', exact: true })).toBeFocused();
});
