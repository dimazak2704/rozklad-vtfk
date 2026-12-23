import { expect, test, type Page } from '@playwright/test';
import { loginWithMockRoles } from './support/mock-auth';

/**
 * Дані адміністратора: незбережене не зникає мовчки при виході зі сторінки, а з відкритого завдання імпорту
 * людина повертається на ту саму сторінку списку. Годинник — понеділок 09.11.2026, 10:05 за Києвом, як у рев’ю.
 */
test.describe.configure({ timeout: 90_000 });

const NOW = new Date('2026-11-09T08:05:00Z');

async function openAsAdmin(page: Page, path: string, heading: string): Promise<void> {
  await loginWithMockRoles(page, 'ADMIN');
  await page.clock.setFixedTime(NOW);
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible({ timeout: 30_000 });
}

test('довідник: «Назад» зі зміненою формою питає; «Лишитися» тримає введене, «Піти без збереження» виходить', async ({ page, isMobile }) => {
  await openAsAdmin(page, '/admin/catalog/groups', 'Довідники');
  // у застосунку, тим самим документом: з «Груп» на «Викладачів», як ходить людина
  if (isMobile) {
    await page.getByRole('main').getByRole('combobox').first().click();
    await page.getByRole('option', { name: 'Викладачі' }).click();
  } else {
    await page.getByRole('link', { name: 'Викладачі', exact: true }).click();
  }
  await expect(page).toHaveURL(/\/admin\/catalog\/teachers$/);
  await page.getByRole('button', { name: /^Андрух/ }).filter({ visible: true }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Андрух' });
  const field = dialog.getByRole('textbox').first();
  await field.fill('Андрух-Змінено');

  await page.goBack();
  const ask = page.getByRole('alertdialog', { name: 'Піти без збереження?' });
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: 'Лишитися' }).click();
  await expect(ask).toBeHidden();
  await expect(page).toHaveURL(/\/admin\/catalog\/teachers$/);
  await expect(field).toHaveValue('Андрух-Змінено');

  await page.goBack();
  await page.getByRole('alertdialog', { name: 'Піти без збереження?' }).getByRole('button', { name: 'Піти без збереження' }).click();
  await expect(page).toHaveURL(/\/admin\/catalog\/groups$/);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('доступи: Esc у формі з введеною адресою питає, введене лишається', async ({ page }) => {
  await openAsAdmin(page, '/admin/access', 'Доступи');
  await page.getByRole('button', { name: 'Надати доступ' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Надати доступ' });
  const email = dialog.getByRole('textbox', { name: /E-mail/ });
  await email.fill('new.person@vtc.vn.ua');
  await page.keyboard.press('Escape');
  const ask = page.getByRole('alertdialog', { name: 'Закрити без збереження?' });
  await ask.getByRole('button', { name: 'Повернутися до форми' }).click();
  await expect(email).toHaveValue('new.person@vtc.vn.ua');
});

test('календар → дзвінки: інший профіль і вкладка «Тижні й періоди» питають, «Лишитися» не повторює питання', async ({ page }) => {
  await openAsAdmin(page, '/admin/calendar?tab=bells', 'Календар');
  const name = page.getByRole('textbox', { name: /Назва профілю/ });
  await name.fill('Змінена назва');
  await expect(page.getByText('Є незбережені зміни')).toBeVisible();

  await page.getByRole('list', { name: 'Профілі дзвінків' }).getByRole('button').nth(1).click();
  const ask = page.getByRole('alertdialog', { name: 'Перейти без збереження?' });
  await ask.getByRole('button', { name: 'Лишитися' }).click();
  await expect(name).toHaveValue('Змінена назва');

  await page.getByRole('tab', { name: 'Тижні й періоди' }).click();
  await page.getByRole('alertdialog', { name: 'Піти без збереження?' }).getByRole('button', { name: 'Лишитися' }).click();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  // фокус повернувся на вкладку, але вона вмикається кліком чи Enter, а не фокусом: питання не повторюється
  await page.waitForTimeout(300);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(page).toHaveURL(/tab=bells/);
  await expect(name).toHaveValue('Змінена назва');
});

test('імпорт: завдання з другої сторінки → «Назад» і «Усі імпорти» повертають на неї, фокус на тому самому файлі', async ({ page, isMobile, browserName }) => {
  // мок-API у WebKit не бачить файлу, вибраного в полі (File у multipart → «Додайте файл.»), тож завантаження
  // через сторінку тут не відтворити; логіка повернення від браузера не залежить і перевірена в Chromium
  test.skip(browserName === 'webkit', 'мок-API в WebKit не приймає файл із поля вибору (обмеження моків, не сторінки)');
  await openAsAdmin(page, '/admin/import', 'Імпорт');
  // більше завдань, ніж вміщає сторінка (20): створюємо через мок-API цієї вкладки, як зробив би сервер
  const created = await page.evaluate(async () => {
    let ok = 0;
    for (let i = 0; i < 22; i += 1) {
      const form = new FormData();
      form.append('file', new File([new Uint8Array([80, 75, 3, 4])], `Програма-${String(i).padStart(2, '0')}.docx`));
      form.append('kind', 'DISCIPLINE_PROGRAM');
      if ((await fetch('/api/import/jobs?mockDelay=0', { method: 'POST', body: form })).ok) ok += 1;
    }
    return ok;
  });
  expect(created).toBe(22);
  // ще один — через саму сторінку: список оновлюється, як після звичайного завантаження
  await page.locator('input[type=file]').setInputFiles({ name: 'розпорядження-99.jpg', mimeType: 'image/jpeg', buffer: Buffer.from([255, 216, 255, 224]) });
  await page.getByRole('button', { name: 'Завантажити й розібрати' }).click();
  await expect(page).toHaveURL(/job=/);
  await page.getByRole('link', { name: /Усі імпорти/ }).click();

  const pages = page.getByRole('navigation', { name: 'Сторінки' });
  await pages.getByRole('button', { name: 'Наступна сторінка' }).click();
  await expect(page).toHaveURL(/\?page=1$/);
  await expect(pages).toContainText(/21–2\d з 2\d/);
  // найстаріше завдання з мок-API (06.11) — завжди останнє, тобто на другій сторінці; нові створені в ту саму хвилину
  const file = 'навчальний-план-КІ.pdf';
  const target = isMobile
    ? page.getByRole('list', { name: 'Завдання імпорту' }).getByRole('button', { name: new RegExp(`^${file}`) })
    : page.getByRole('table', { name: 'Завдання імпорту' }).getByRole('link', { name: file });
  await target.click();
  await expect(page.getByRole('heading', { level: 2, name: file })).toBeVisible();
  await expect(page).toHaveURL(/\?page=1&job=/);

  await page.goBack();
  await expect(page).toHaveURL(/\?page=1$/);
  await expect(pages).toContainText(/21–2\d з 2\d/);
  await expect(target).toBeFocused();

  await page.goForward();
  await page.getByRole('link', { name: /Усі імпорти/ }).click();
  await expect(page).toHaveURL(/\?page=1$/);
  await expect(target).toBeFocused();
});

test('журнал листів на планшеті: тема видна повністю, таблиця не ширша за панель', async ({ page, isMobile }) => {
  test.skip(isMobile, 'ширини задає сам тест');
  await page.setViewportSize({ width: 768, height: 1024 });
  await openAsAdmin(page, '/admin/notifications?tab=log', 'Сповіщення');
  const table = page.getByRole('table', { name: 'Журнал листів' });
  await expect(table.getByRole('rowheader').first()).toBeVisible();
  for (const width of [768, 1024, 1180]) {
    await page.setViewportSize({ width, height: 1024 });
    const cut = await table.evaluate((element) => ({
      overflow: element.scrollWidth - element.parentElement!.clientWidth,
      // текст, який CSS обрізає трикрапкою чи за кількістю рядків, у колонці «Лист»
      subjects: [...element.querySelectorAll('tbody td:nth-of-type(2) span')].filter(
        (span) => span.scrollHeight > span.clientHeight + 1 && getComputedStyle(span).overflow === 'hidden',
      ).length,
    }));
    expect(cut, `${width} px`).toEqual({ overflow: 0, subjects: 0 });
  }
});

test('журнал розсилки Telegram: дата й час — одним рядком', async ({ page, isMobile }) => {
  test.skip(isMobile, 'на телефоні журнал — список, а не таблиця');
  await page.addInitScript(() => window.sessionStorage.setItem('rozklad.mockBot', 'on'));
  await openAsAdmin(page, '/admin/telegram?tab=log', 'Telegram');
  const at = page.getByRole('table', { name: 'Журнал розсилки Telegram' }).getByText(/^\d{2}\.\d{2}\.\d{4}, \d{2}:\d{2}$/).first();
  await expect(at).toBeVisible();
  expect(await at.evaluate((element) => element.getClientRects().length)).toBe(1);
});

test('налаштування на телефоні: «Скасувати» і «Зберегти» — в одному рядку під поясненням', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'панель переноситься лише на вузькому екрані');
  await openAsAdmin(page, '/admin/settings', 'Налаштування');
  await page.getByRole('textbox', { name: /Імʼя підписанта/ }).fill('Олена ІВАНЕНКО');
  const bar = page.locator('[data-unsaved-bar]');
  for (const width of [390, 360, 320]) {
    await page.setViewportSize({ width, height: 780 });
    const [note, cancel, save] = await Promise.all([
      bar.getByText('Є незбережені зміни').boundingBox(),
      bar.getByRole('button', { name: /Скасувати/ }).boundingBox(),
      bar.getByRole('button', { name: 'Зберегти' }).boundingBox(),
    ]);
    expect(Math.abs(cancel!.y - save!.y), `${width} px: кнопки в одному рядку`).toBeLessThan(1);
    expect(note!.y + note!.height, `${width} px: пояснення над кнопками`).toBeLessThanOrEqual(save!.y);
    // 2 px — рамка другорядної кнопки
    expect(Math.abs(cancel!.width - save!.width), `${width} px: однакова ширина`).toBeLessThan(3);
  }
});

test('головна сторінка панелі називається «Сьогодні» і в заголовку вкладки', async ({ page }) => {
  await openAsAdmin(page, '/admin', 'Сьогодні');
  await expect(page).toHaveTitle(/^Сьогодні — /);
});
