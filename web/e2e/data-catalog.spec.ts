import { expect, test, type Locator, type Page } from '@playwright/test';
import { loginWithMockRoles } from './support/mock-auth';

/** Рядок аудиторії: на ноутбуці — рядок таблиці, на телефоні — пункт списку з кнопкою-назвою. */
function roomRow(page: Page, name: string): Locator {
  return page
    .getByRole('row')
    .filter({ has: page.getByRole('rowheader', { name }) })
    .or(page.getByRole('listitem').filter({ has: page.getByRole('button', { name: new RegExp(`^${name}(\\s|$)`) }) }));
}

// Dev-сервер компілює сторінки на льоту: перший запуск буває повільним
test.describe.configure({ timeout: 60_000 });

test.describe('довідник аудиторій', () => {
  test.beforeEach(async ({ page }) => {
    await loginWithMockRoles(page, 'ADMIN');
    await page.goto('/admin/catalog/rooms');
    await expect(page.getByRole('heading', { level: 1, name: 'Довідники: Аудиторії' })).toBeVisible({ timeout: 30_000 });
    await expect(roomRow(page, '301')).toBeVisible();
  });

  test('нова аудиторія: помилки форми й сервера, потім успіх', async ({ page }) => {
    await page.getByRole('button', { name: 'Додати аудиторію' }).click();
    const dialog = page.getByRole('dialog', { name: 'Нова аудиторія' });
    const submit = dialog.getByRole('button', { name: 'Додати аудиторію' });
    const name = dialog.getByRole('textbox', { name: /Назва/ });

    // клієнтська перевірка: порожня назва
    await submit.click();
    await expect(dialog.getByText('Вкажіть назву або номер аудиторії')).toBeVisible();
    await expect(name).toHaveAttribute('aria-invalid', 'true');

    // помилка поля від сервера
    await name.fill('—');
    await submit.click();
    await expect(dialog.getByText('Назва аудиторії має містити літери або цифри.')).toBeVisible();

    // дубль: 409 над формою, введене лишається
    await name.fill('С.З.');
    await submit.click();
    await expect(dialog.getByRole('alert')).toHaveText('Аудиторія «с.з.» уже існує.');
    await expect(name).toHaveValue('С.З.');

    await name.fill('512');
    await dialog.getByRole('spinbutton', { name: 'Місткість' }).fill('30');
    await submit.click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText('Додано аудиторію 512')).toBeVisible();

    await page.getByRole('searchbox', { name: 'Пошук аудиторії' }).fill('512');
    await expect(page).toHaveURL(/q=512/);
    const row = roomRow(page, '512');
    await expect(row).toContainText('30');
  });

  test('сортує вся клітинка заголовка, а не лише рядок тексту в ній', async ({ page, isMobile }) => {
    test.skip(isMobile, 'на телефоні довідник — список без заголовків');
    const header = page.getByRole('columnheader', { name: /Місткість/ });
    await expect(header).toHaveAttribute('aria-sort', 'none');
    const box = (await header.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    await page.mouse.click(box.x + 4, box.y + box.height - 3);
    await expect(header).toHaveAttribute('aria-sort', 'ascending');
  });

  test('використану аудиторію не видаляє, пояснює чому й пропонує вимкнути', async ({ page }) => {
    await page.getByRole('searchbox', { name: 'Пошук аудиторії' }).fill('301');
    const row = roomRow(page, '301');
    await row.getByRole('button', { name: 'Дії: аудиторія 301' }).click();
    await page.getByRole('menuitem', { name: 'Видалити' }).click();
    await page.getByRole('alertdialog', { name: 'Видалити аудиторію?' }).getByRole('button', { name: 'Видалити' }).click();

    const blocked = page.getByRole('alertdialog', { name: 'Видалити не можна' });
    await expect(blocked).toContainText('вона є в розкладі, навантаженні або закріплена за групою');
    await blocked.getByRole('button', { name: 'Позначити неактивною' }).click();
    await expect(blocked).toBeHidden();
    await expect(row).toContainText('неактивна');
  });
});

test('помилку недоданої підгрупи й псевдоніма видно цілком, а не під підвалом вікна', async ({ page }) => {
  await loginWithMockRoles(page, 'ADMIN');
  await page.setViewportSize({ width: 390, height: 844 });
  const dialog = page.getByRole('dialog').first();
  const save = dialog.getByRole('button', { name: 'Зберегти', exact: true });

  await page.goto('/admin/catalog/groups?q=4КІ1');
  await page.getByRole('button', { name: /4КІ1/ }).first().click();
  await dialog.getByRole('button', { name: 'Редагувати підгрупу 2' }).click();
  await dialog.getByRole('spinbutton', { name: 'Номер підгрупи' }).fill('1');
  await save.click();
  await expect(dialog.getByText('У групі 4КІ1 уже є підгрупа 1.')).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole('spinbutton', { name: 'Номер підгрупи' })).toBeInViewport({ ratio: 1 });

  await page.goto('/admin/catalog/teachers?q=Андрух');
  await page.getByRole('button', { name: /Андрух/ }).first().click();
  await dialog.getByRole('textbox', { name: /^Новий псевдонім/ }).fill('Кренцін');
  await save.click();
  await expect(dialog.getByText(/основне імʼя іншого|основне ім'я іншого/)).toBeInViewport({ ratio: 1 });
});

test('номер підгрупи й кількість студентів видно повністю, і на 320 px', async ({ page }) => {
  await loginWithMockRoles(page, 'ADMIN');
  await page.goto('/admin/catalog/groups?q=4КІ1');
  await page.getByRole('button', { name: /4КІ1/ }).first().click();
  const row = page.getByRole('dialog').first();
  await row.getByRole('button', { name: 'Додати підгрупу' }).click();
  await row.getByRole('spinbutton', { name: 'Номер підгрупи' }).fill('12');
  await row.getByRole('spinbutton', { name: 'Кількість студентів' }).fill('125');
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    for (const name of ['Номер підгрупи', 'Кількість студентів']) {
      // обрізана цифра — вміст ширший за поле
      await expect.poll(() => row.getByRole('spinbutton', { name }).evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    }
  }
});
