import { expect, test, type Locator, type Page } from '@playwright/test';

// Dev-сервер компілює модулі на льоту: перший запуск сторінки буває повільним
test.describe.configure({ timeout: 90_000 });

/** Понеділок 09.11.2026, 10:05 у Києві: розпорядження на сьогодні опубліковане, у 4КІ1 заміна на 3 парі. */
const NOW = new Date('2026-11-09T08:05:00Z');
const GROUP = `/g/${encodeURIComponent('4КІ1')}`;

async function open(page: Page, path: string): Promise<void> {
  await page.clock.setFixedTime(NOW);
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 30_000 });
}

async function press(target: Locator, isMobile: boolean): Promise<void> {
  if (isMobile) await target.tap();
  else await target.click();
}

test.describe('гість: шлях група → викладач → аудиторія → група і назад', () => {
  test('подання «День» і вибраний вівторок переходять з кожним переходом, «Назад» повертає по черзі', async ({ page, isMobile }) => {
    const query = '?view=day&date=2026-11-10';
    await open(page, `${GROUP}?view=day`);
    await press(page.getByRole('radio', { name: /^Вт 10/ }), isMobile);
    await expect(page).toHaveURL((url) => url.search === query);

    const steps = [
      [/розклад викладача/, '/t/'],
      [/розклад аудиторії/, '/r/'],
      [/розклад групи/, GROUP],
    ] as const;
    for (const [name, path] of steps) {
      await press(page.getByRole('main').getByRole('button').filter({ hasText: 'Економіка та управління' }).first(), isMobile);
      const details = page.getByRole('dialog', { name: /Деталі: ЕУ, 2 пара/ });
      await press(details.getByRole('link', { name }), isMobile);
      await expect(page).toHaveURL((url) => url.pathname.startsWith(path) && url.search === query);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
      await expect(page.getByRole('radio', { name: /^Вт 10/ })).toBeChecked();
      await expect(details).toBeHidden();
    }

    for (const name of [/розклад аудиторії/, /розклад викладача/, /розклад групи/]) {
      await page.goBack();
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
      await expect(page).toHaveURL((url) => url.search === query);
      await expect(page.getByRole('radio', { name: /^Вт 10/ })).toBeChecked();
    }
    await page.goForward();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/розклад викладача/);
  });
});

test.describe('гість: «1 заміна цього тижня» у поданні «День»', () => {
  for (const start of ['?view=day', '?view=day&date=2026-11-12'] as const) {
    test(`веде до клітинки заміни (${start})`, async ({ page, isMobile }) => {
      // низьке вікно: на телефоні 3 пара лежить нижче екрана
      if (isMobile) await page.setViewportSize({ width: 390, height: 640 });
      await open(page, GROUP + start);
      await press(page.getByRole('button', { name: '1 заміна цього тижня' }), isMobile);
      await expect(page.getByRole('radio', { name: /^Пн 9/ })).toBeChecked();
      const cell = page.getByRole('button', { name: /^Заміна ДК .*3 пара, 11:00–12:00/ });
      await expect(cell).toBeFocused();
      await expect(cell).toBeInViewport();
    });
  }
});

test.describe('гість: день без пар і одруківка в коді', () => {
  test('тиждень НС: одна кнопка до дня, коли повернуться заняття', async ({ page, isMobile }) => {
    for (const view of ['day', 'week'] as const) {
      await open(page, `${GROUP}?view=${view}&date=2026-11-16`);
      await expect(page.getByText(/Заняття з 30\sлистопада/)).toBeVisible();
      await expect(page.getByRole('button', { name: 'До поточного тижня' })).toHaveCount(0);
      await press(page.getByRole('button', { name: /^До 30\sлистопада$/ }), isMobile);
      await expect(page).toHaveURL((url) => url.searchParams.get('date') === '2026-11-30' && url.searchParams.get('view') === view);
      await expect(page.getByText(/тижні .*занять немає/)).toBeHidden();
      await expect(page.getByText('Цього дня занять немає')).toBeHidden();
    }
  });

  test('невідомий код: схожа група відкривається на тому самому дні', async ({ page, isMobile }) => {
    await open(page, `/g/${encodeURIComponent('4КІ9')}?view=day&date=2026-11-10`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Групи «4КІ9» немає в розкладі');
    await press(page.getByRole('link', { name: '4КІ1' }), isMobile);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/4КІ1\s*—\s*розклад групи/);
    await expect(page).toHaveURL((url) => url.search === '?view=day&date=2026-11-10');
    await expect(page.getByRole('radio', { name: /^Вт 10/ })).toBeChecked();
  });
});

test.describe('гість: друк сторінок сайту', () => {
  /** Скільки аркушів A4 дає друк браузера з типовими полями. */
  const sheets = async (page: Page) =>
    ((await page.pdf({ format: 'A4', margin: { top: '1cm', bottom: '1cm', left: '1cm', right: '1cm' } })).toString('latin1').match(/\/Type \/Page\b(?!s)/g) ?? []).length;

  for (const [name, path, content] of [
    ['Заміни', '/changes', /4 пара|3 пара/],
    ['Дзвінки', '/bells', /08:30–09:30/],
  ] as const) {
    test(`«${name}»: на папері лише зміст, без шапки, меню, підвалу й керування`, async ({ page }) => {
      await open(page, path);
      const main = page.getByRole('main');
      await expect(main).toContainText(content);
      await expect(page.getByRole('contentinfo')).toBeAttached();
      await page.emulateMedia({ media: 'print' });
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(main).toContainText(content);
      for (const gone of [page.getByRole('banner'), page.getByRole('contentinfo'), page.locator('[data-bottom-tabbar]')]) await expect(gone).toBeHidden();
      await expect(main.getByRole('radiogroup')).toHaveCount(0);
      await expect(main.getByRole('button', { name: /^(Джерело|Ще дії)$/ })).toHaveCount(0);
      await expect(main.getByText(/^(сьогодні|зараз)$/).filter({ visible: true })).toHaveCount(0);
      expect(await sheets(page)).toBe(1);
    });
  }

  test('у темній темі друкується темний текст на білому, після друку тема повертається', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await open(page, '/changes');
    const root = page.locator('html');
    await expect(root).toHaveAttribute('data-theme', 'dark');
    await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
    await expect(root).toHaveAttribute('data-theme', 'light');
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await expect(root).toHaveAttribute('data-theme', 'dark');
  });

  test('аркуш тижня називає пʼятничний час пари, як сітка на екрані', async ({ page }) => {
    await open(page, `${GROUP}?view=week`);
    await expect(page.locator('.lesson-cell').first()).toBeVisible({ timeout: 30_000 });
    // дзвінки всіх днів приходять окремим запитом, а аркуш будується з того, що вже є: пробуємо, поки прийдуть
    await expect
      .poll(async () => {
        await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
        const text = await page.locator('.print-sheet tbody th').last().textContent();
        await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
        return text;
      })
      .toBe('412:10–13:10Пт 12:20–13:20');
  });
});

test('гість: «з 2-ї пари» не розривається між рядками навіть у вузькій колонці', async ({ page }) => {
  await open(page, '/about');
  const text = page.getByText(/^з 2\S+ї пари$/).first();
  await expect(text).toBeVisible();
  const lines = await text.evaluate((element) => {
    (element as HTMLElement).style.cssText = 'display:block;width:1px;white-space:normal;overflow-wrap:normal';
    const node = [...element.childNodes].find((child) => child.nodeType === Node.TEXT_NODE && /2/.test(child.textContent ?? '')) as Text;
    const start = node.data.indexOf('2');
    const range = document.createRange();
    range.setStart(node, start);
    range.setEnd(node, start + 3);
    return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
  });
  expect(lines).toBe(1);
});
