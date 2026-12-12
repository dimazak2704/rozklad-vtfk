import { expect, test } from '@playwright/test';
import { loginWithMockRoles } from './support/mock-auth';

// Dev-сервер компілює сторінки на льоту: перший запуск буває повільним
test.describe.configure({ timeout: 60_000 });

/** Rating configuration (lane 1-7b, R-01) on the mock API: the Done criteria of the lane. */
test.describe('Рейтинг (моки)', () => {
  test.beforeEach(async ({ page }) => {
    await loginWithMockRoles(page, 'ADMIN');
  });

  test('погана формула: помилка інваріанту біля поля, приклад чекає, зберегти не можна', async ({ page }) => {
    await page.goto('/admin/rating');
    await expect(page.getByRole('heading', { level: 1, name: 'Рейтинг' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('list', { name: 'Рейтинг прикладу' })).toBeVisible();

    const academic = page.getByRole('spinbutton', { name: 'Успішність, до' });
    await academic.fill('80');
    await academic.press('Enter');
    await expect(page.getByText(/Успішність має становити щонайменше 90% рейтингового бала, а зараз — 88,9%/)).toBeVisible();
    await expect(page.getByText('Виправте формулу — приклад порахується знову.')).toBeVisible();

    await expect(page.getByText('У формулі є помилка — вона підписана біля поля.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Зберегти формулу' })).toBeDisabled();

    // повернули 90: помилка зникла, зберігаємо іншу зміну
    await academic.fill('90');
    await academic.press('Enter');
    const extra = page.getByRole('spinbutton', { name: 'Додаткові, до' });
    await extra.fill('8');
    await extra.press('Enter');
    await expect(page.getByText(/Успішність має/)).toHaveCount(0);
    await page.getByRole('button', { name: 'Зберегти формулу' }).click();
    await expect(page.getByText('Формулу рейтингу збережено')).toBeVisible();
    await expect(page.getByText(/^Збережено /)).toBeVisible();
  });

  test('живий приклад: зміна оцінки пересуває студента в списку', async ({ page }) => {
    await page.goto('/admin/rating');
    const list = page.getByRole('list', { name: 'Рейтинг прикладу' });
    await expect(list.getByRole('listitem').first()).toContainText('Ярина Олійник');
    await list.getByRole('button', { name: /Тарас Гуменюк/ }).click();
    await list.getByLabel('Бази даних').selectOption('5');
    await expect(list.getByRole('listitem').first()).toContainText('Тарас Гуменюк');
    await expect(list.getByRole('listitem').first()).toContainText('95,50');
  });

  test('коефіцієнти: степер, збереження з версією, вставка з таблиці', async ({ page }) => {
    await page.goto('/admin/rating?tab=coefficients');
    await expect(page.getByRole('list', { name: 'Коефіцієнти дисциплін' })).toBeVisible({ timeout: 30_000 });
    const rows = page.getByRole('list', { name: 'Коефіцієнти дисциплін' }).getByRole('listitem');

    await rows.first().getByRole('button', { name: /^Збільшити коефіцієнт/ }).click();
    await expect(rows.first().getByRole('spinbutton')).toHaveValue('1,1');
    await expect(page.getByText('Змінено 1 коефіцієнт.')).toBeVisible();

    let body: unknown = null;
    page.on('request', (request) => {
      if (request.method() === 'PUT' && request.url().includes('/admin/rating/coefficients')) body = request.postDataJSON();
    });
    await page.getByRole('button', { name: 'Зберегти', exact: true }).click();
    await expect(page.getByText('Збережено 1 коефіцієнт')).toBeVisible();
    expect(body).toMatchObject({ rows: [{ coefficient: 1.1, version: null }] });
    await expect(page.getByText('Усе збережено.')).toBeVisible();

    const name = (await rows.nth(1).locator('label').innerText()).trim();
    await page.getByRole('button', { name: 'Вставити з таблиці' }).click();
    const dialog = page.getByRole('dialog', { name: 'Вставити коефіцієнти' });
    await dialog.getByRole('textbox').fill(`Дисципліна\tКоефіцієнт\n${name}\t0,6\nНевідома дисципліна\t1`);
    await expect(dialog.getByText('Рядок 3:')).toBeVisible();
    await dialog.getByRole('button', { name: 'Підставити 1 коефіцієнт' }).click();
    await expect(dialog).toBeHidden();
    await expect(rows.nth(1).getByRole('spinbutton')).toHaveValue('0,6');
  });
});
