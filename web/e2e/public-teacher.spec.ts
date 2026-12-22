import { expect, test } from '@playwright/test';
import { loginWithMockRoles } from './support/mock-auth';

// Кабінет викладача з мок-API: демо-користувач krentsin (викладач «Кренцін»)
test.describe.configure({ timeout: 90_000 });

const NOW = new Date('2026-11-09T08:05:00Z');

test.describe('кабінет викладача', () => {
  test.beforeEach(async ({ page }) => {
    await loginWithMockRoles(page, 'TEACHER');
    await page.clock.setFixedTime(NOW);
  });

  test('підтвердження заміни: рядок одразу зникає із запитів і зʼявляється в «Моїх замінах»', async ({ page, isMobile }) => {
    await page.goto('/me');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Мій розклад', { timeout: 30_000 });
    const cards = page.getByRole('article', { name: /^Запит на заміну/ });
    if (isMobile) {
      await expect(cards).toHaveCount(1);
      await expect(cards.first()).toContainText(/Відповісти (сьогодні|завтра) до/);
      // строк на завтра лишається першим, а сьогоднішня пара не ховається мовчки: її час — на кнопці
      await page.getByRole('button', { name: 'Ще 2 заміни · сьогодні об 11:00', exact: true }).click();
    }
    await expect(cards).toHaveCount(2);
    // повідомлення без відповіді стоїть лише серед запитів, тож «Мої заміни» поки порожні
    const mine = page.getByRole('region', { name: 'Мої заміни' }).getByRole('listitem');
    await expect(mine).toHaveCount(0);
    const first = cards.first();
    const label = (await first.getAttribute('aria-label')) ?? '';
    await first.getByRole('button', { name: 'Підтверджую' }).click();

    await expect(page.getByRole('article', { name: label, exact: true })).toHaveCount(0);
    await expect(cards).toHaveCount(1);
    const toast = page.getByText(/^Підтверджено: /);
    await expect(toast).toBeVisible();
    // курсор над сповіщенням ставить його відлік на паузу (Sonner), але «Скасувати» не має пережити надіслану відповідь
    await toast.hover();
    // відповідь іде на сервер, коли мине час на «Скасувати» (REPLY_UNDO_MS = 8 с), тож «Мої заміни» — трохи згодом
    await expect(mine).toHaveCount(1, { timeout: 15_000 });
    await expect(page.getByRole('region', { name: 'Мої заміни' })).toContainText('Підтверджено');
    await expect(toast).toBeHidden();
  });

  test('відмова з коментарем', async ({ page, isMobile }) => {
    await page.goto('/me');
    const cards = page.getByRole('article', { name: /^Запит на заміну/ });
    if (isMobile) await page.getByRole('button', { name: 'Ще 2 заміни' }).click();
    await expect(cards).toHaveCount(2, { timeout: 30_000 });
    await cards.last().getByRole('button', { name: 'Не можу' }).click();
    await page.getByRole('textbox').last().fill('Маю пару в іншому корпусі');
    await page.getByRole('button', { name: 'Відмовитися' }).click();
    await expect(cards).toHaveCount(1);
    await expect(page.getByText(/^Ви відмовилися: /)).toBeVisible();
  });

  test('an emailed link exposes the target request, including the last mobile row', async ({ page, isMobile }) => {
    await page.goto('/me');
    const more = page.getByRole('button', { name: 'Ще 2 заміни' });
    if (isMobile) await more.click();
    const last = page.locator('li[id^="change-"]').last();
    const id = (await last.getAttribute('id'))?.slice('change-'.length);
    expect(id).toBeTruthy();
    await page.goto(`/me?change=${id}`);
    const linked = page.locator(`#change-${id}`);
    await expect(linked).toBeVisible();
    await expect(linked).toBeInViewport({ ratio: 0.8 });
    await expect(linked.getByRole('button', { name: 'Підтверджую' })).toBeEnabled();
  });

  test('сьогоднішня пара не ховається: на телефоні кнопка «Ще …» називає її час і відкриває саме її, над нижнім меню', async ({ page, isMobile }) => {
    await page.goto('/me');
    const cards = page.getByRole('article', { name: /^(Запит на заміну|Нова заміна)/ });
    if (!isMobile) {
      // на комп’ютері всі три рядки видно одразу, кнопки розгортання немає
      await expect(cards).toHaveCount(3, { timeout: 30_000 });
      await expect(page.locator('button[aria-controls="teacher-requests"]')).toHaveCount(0);
      await expect(page.getByRole('article', { name: /сьогодні,.+ 3 пара$/ })).toBeInViewport();
      return;
    }
    await expect(cards).toHaveCount(1, { timeout: 30_000 });
    const more = page.getByRole('button', { name: 'Ще 2 заміни · сьогодні об 11:00', exact: true });
    await more.click();
    await expect(cards).toHaveCount(3);
    const today = page.getByRole('article', { name: /сьогодні,.+ 3 пара$/ });
    await expect(today).toHaveCount(1);
    await expect(today).toBeInViewport({ ratio: 0.9 });
    // картка не під нижнім меню: її низ вище за верх меню
    const tabbar = await page.getByRole('navigation', { name: 'Основні розділи' }).boundingBox();
    const card = await today.boundingBox();
    expect(tabbar && card && card.y + card.height <= tabbar.y).toBe(true);

    // відповіли на сьогоднішню й передумали — рядок повертається; згорнули — підказка знову на кнопці
    await today.getByRole('button', { name: 'Підтверджую' }).click();
    await expect(today).toHaveCount(0);
    await page.getByRole('button', { name: 'Скасувати' }).click();
    await expect(today).toHaveCount(1);
    await page.getByRole('button', { name: 'Згорнути' }).click();
    await expect(more).toBeVisible();
  });

  test('пряме посилання на сьогоднішню заміну: підтвердження з телефона й комп’ютера', async ({ page }) => {
    await page.goto('/me');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Мій розклад', { timeout: 30_000 });
    const id = await page.evaluate(async () => {
      const response = await fetch('/api/me/changes');
      const list = (await response.json()) as Array<{ id: string; date: string; pairFrom: number }>;
      return list.find((change) => change.date === '2026-11-09' && change.pairFrom === 3)?.id;
    });
    expect(id).toBeTruthy();
    await page.goto(`/me?change=${id}`);
    const linked = page.locator(`#change-${id}`);
    await expect(linked).toBeInViewport({ ratio: 0.8 });
    // посилання показує всі рядки: кнопки «Ще …» немає, і картка не повторюється
    await expect(page.locator('button[aria-controls="teacher-requests"]')).toHaveCount(0);
    await expect(page.locator(`#change-${id}`)).toHaveCount(1);
    await linked.getByRole('button', { name: 'Підтверджую' }).click();
    await expect(linked).toHaveCount(0);
    await expect(page.getByText(/^Підтверджено: 4КІ2, сьогодні/)).toBeVisible();
  });

  test('нова відсутність: валідація, повідомлення і поява в списку', async ({ page }) => {
    await page.goto('/me/absences?new=1');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Мої відсутності', { timeout: 30_000 });
    await page.getByRole('button', { name: 'Повідомити диспетчера' }).click();
    await expect(page.getByText('Оберіть причину')).toBeVisible();

    await page.getByRole('radio', { name: 'Окремі пари' }).click();
    // пари дня — прапорці з часом і групою, а не кнопки з номером
    await page.getByRole('checkbox', { name: /^3 пара/ }).click();
    await page.getByRole('radio', { name: 'Відрядження' }).click();
    await page.getByRole('button', { name: 'Повідомити диспетчера' }).click();
    await expect(page.getByText('Відсутність повідомлено')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Попереду' })).toContainText('Відрядження');
  });

  test('побажання: клік змінює стан клітинки, «Зберегти» зберігає', async ({ page }) => {
    await page.goto('/me/preferences');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Побажання до розкладу', { timeout: 30_000 });
    const cell = page.getByRole('button', { name: /^Вівторок, 1 пара/ });
    await expect(cell).toHaveAccessibleName(/без побажань/);
    await cell.click();
    await expect(cell).toHaveAccessibleName(/небажано/);
    await cell.press('2');
    await expect(cell).toHaveAccessibleName(/неможливо/);
    await expect(page.getByRole('region', { name: 'Незбережені зміни' })).toContainText('1 клітинка');
    await page.getByRole('button', { name: 'Зберегти' }).click();
    await expect(page.getByText('Побажання збережено')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Незбережені зміни' })).toBeHidden();
  });

  test('на телефоні 320 px стрілка «Наступний тиждень» не лягає під «День / Тиждень» і натискається', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'вузький телефон');
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto('/me');
    const nav = page.getByRole('group', { name: 'Вибір тижня' });
    await expect(nav).toBeVisible({ timeout: 30_000 });
    const next = nav.getByRole('button', { name: 'Наступний тиждень' });
    const view = page.getByRole('radiogroup', { name: 'Подання розкладу' });
    const [a, b] = [await next.boundingBox(), await view.boundingBox()];
    expect(a && b).toBeTruthy();
    // прямокутники не перетинаються
    const apart = a && b && (a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y);
    expect(apart).toBe(true);
    const range = nav.getByRole('button', { name: /Обрати тиждень$/ });
    const before = await range.getAttribute('aria-label');
    await next.click();
    await expect(range).not.toHaveAttribute('aria-label', before ?? '');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });

  test('календар відсутності: пояснення про 90 днів не зсуває й не стискає решту форми, а обраний кінець не блідне', async ({ page, isMobile }) => {
    test.skip(isMobile, 'на телефоні форма в одну колонку');
    await page.goto('/me/absences?new=1');
    const reasons = page.locator('[data-reasons]');
    await expect(reasons).toBeVisible({ timeout: 30_000 });
    const box = async () => {
      const { x = 0, width = 0 } = (await reasons.boundingBox()) ?? {};
      return { x, width };
    };
    const before = await box();
    const next = page.getByRole('button', { name: 'Перейти до наступного місяця' });
    for (let i = 0; i < 3; i += 1) await next.click();
    const hint = page.locator('[data-hint]');
    await expect(hint).toContainText('щонайпізніше через 90 днів');
    expect(await box()).toEqual(before);

    // 7 лютого — останній день, з якого можна почати; закінчити можна й пізніше
    const cell = (iso: string) => page.locator(`td[data-day="${iso}"]`);
    await cell('2027-02-05').getByRole('button').click();
    await cell('2027-02-09').getByRole('button').click();
    await expect(page.locator('[data-summary]')).toContainText(/5–9\s+лютого/);
    await expect(hint).toHaveText('Щоб змінити дні, натисніть перший із них.');
    await expect(cell('2027-02-08')).toHaveCSS('opacity', '1');
    await expect(cell('2027-02-09')).toHaveCSS('opacity', '1');
    // курсор ще стоїть на кінці: число біле, тож тло мусить лишитися, як у початку
    const accent = await cell('2027-02-05').getByRole('button').evaluate((el) => getComputedStyle(el).backgroundColor);
    await expect(cell('2027-02-09').getByRole('button')).toHaveCSS('background-color', accent);
    await expect(cell('2027-02-10')).toHaveCSS('opacity', '0.35');
    expect(await box()).toEqual(before);
  });

  test('календар відсутності на дотику вміщується в 320 px: «нд» і стрілка «›» на екрані', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'вузький телефон із дотиком');
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto('/me/absences?new=1');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Мої відсутності', { timeout: 30_000 });
    // стовпець неділі (перший рядок починається 26 жовтня) і стрілка наступного місяця — цілком на екрані
    await expect(page.getByRole('gridcell', { name: /^неділя, 1-е листопада/ })).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('button', { name: 'Перейти до наступного місяця' })).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });

  test('на телефоні «зараз», що довантажилось у вихідний, не зсуває запити на заміну', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'на компʼютері запити стоять поруч із «зараз»');
    // субота, 14 листопада, 11:00 за Києвом
    await page.clock.setFixedTime(new Date('2026-11-14T09:00:00Z'));
    await page.goto('/me');
    const heading = page.locator('#requests-heading');
    await expect(heading).toBeVisible({ timeout: 30_000 });
    const first = (await heading.boundingBox())?.y;
    await expect(page.getByRole('region', { name: 'Стан навчального дня' })).toContainText('Сьогодні вихідний');
    await expect(page.getByRole('region', { name: 'Стан навчального дня' })).toContainText('У понеділок');
    expect((await heading.boundingBox())?.y).toBe(first);
  });

  test('посилання з листа на запит, на який уже відповіли: рядок у «Моїх замінах» і одне речення про це', async ({ page }) => {
    await page.goto('/me');
    const cards = page.getByRole('article', { name: /^Запит на заміну/ });
    await expect(cards.first()).toBeVisible({ timeout: 30_000 });
    const id = (await page.locator('li[id^="change-"]').first().getAttribute('id'))?.slice('change-'.length);
    expect(id).toBeTruthy();
    await page.locator(`#change-${id}`).getByRole('button', { name: 'Підтверджую' }).click();
    const mine = page.getByRole('region', { name: 'Мої заміни' });
    await expect(mine.locator(`#change-${id}`)).toHaveCount(1, { timeout: 15_000 });
    // посилання відкривають у тому самому застосунку (повне перезавантаження скинуло б мок-сховище)
    await page.evaluate((target) => {
      history.pushState({}, '', `/me?change=${target}`);
      dispatchEvent(new PopStateEvent('popstate'));
    }, id);
    await expect(page.getByText('Цей запит уже не чекає відповіді')).toBeVisible();
    await expect(page.getByText(/: підтверджено$/)).toBeVisible();
    await expect(mine.locator(`#change-${id}`)).toBeInViewport();
    await expect(mine.locator(`#change-${id}`)).toContainText('Підтверджено');

    await page.evaluate(() => {
      history.pushState({}, '', '/me?change=00000000-0000-0000-0000-000000000000');
      dispatchEvent(new PopStateEvent('popstate'));
    });
    await expect(page.getByText('Цього запиту вже немає')).toBeVisible();
  });

  test('недописана відсутність не зникає мовчки: перехід в інший розділ спершу питає', async ({ page }) => {
    await page.goto('/me/absences');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Мої відсутності', { timeout: 30_000 });
    await page.getByRole('radio', { name: 'Інше' }).click();
    const what = page.getByRole('textbox', { name: /^Що саме\?/ });
    await what.fill('Конференція');
    await page.getByRole('link', { name: 'Мій розклад' }).first().click();
    const dialog = page.getByRole('alertdialog', { name: 'Піти, не повідомивши диспетчера?' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Лишитися' }).click();
    await expect(page).toHaveURL(/\/me\/absences/);
    await expect(what).toHaveValue('Конференція');
    // закрити чи перезавантажити вкладку — браузер теж перепитає
    const blocked = await page.evaluate(() => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    });
    expect(blocked).toBe(true);
  });
});
