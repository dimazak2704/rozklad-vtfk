import { expect, test, type Page } from '@playwright/test';
import { asTeacher, demoGradebookId } from './parity/support';
import { expectNoHorizontalOverflow as expectNoOverflow } from './support/layout';

// Dev-сервер компілює сторінки на льоту: перший запуск буває повільним
test.describe.configure({ timeout: 90_000 });

/** План тем демо-журналу «СТП» 4КІ1 (мок: план скопійовано з ЗГЕНЕРОВАНОЇ програми, теми ще не прийнято). */
const planPath = () => `/me/journal/${demoGradebookId('СТП')}/plan`;

async function openPlan(page: Page) {
  await page.goto(planPath());
  await expect(page.getByRole('heading', { level: 1, name: 'План тем' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('list', { name: 'Теми плану' })).toBeVisible({ timeout: 15_000 });
}

test.describe('План тем журналу (моки, 2-1c)', () => {
  test.beforeEach(async ({ page }) => {
    await asTeacher(page);
  });

  test('теми-привиди → «Прийняти всі до сьогодні»: відставання зникає, теми записано', async ({ page }) => {
    await openPlan(page);
    await expect(page.getByRole('status').filter({ hasText: /^Пройдено 0 з 16 тем · відставання \d+ пар/ })).toBeVisible();

    await page.getByRole('button', { name: 'Теми пар' }).click();
    const panel = page.getByRole('dialog', { name: 'Теми пар' });
    await expect(panel.getByTestId('ghost-topic').first()).toBeVisible({ timeout: 15_000 });
    await expect(panel.getByRole('heading', { name: /без теми до сьогодні$/ })).toBeVisible();
    await expectNoOverflow(page, panel);

    await panel.getByRole('button', { name: 'Прийняти всі до сьогодні' }).click();
    await expect(panel.getByText('Усі пари до сьогодні мають теми.')).toBeVisible({ timeout: 15_000 });
    await expect(panel.getByRole('heading', { name: 'Записані теми' })).toBeVisible();
    // майбутні пари лишаються привидами: їх приймають, коли пара відбудеться
    await expect(panel.getByRole('heading', { name: 'Далі за планом' })).toBeVisible();
    await expect(panel.getByRole('status').filter({ hasText: /^Пройдено [1-9]\d* з 16 тем$/ })).toBeVisible();
  });

  test('порядок тем: «Нижче» в «⋯» і «Зберегти план» (на телефоні теж)', async ({ page }) => {
    await openPlan(page);
    const rows = page.getByTestId('topic-row');
    const first = (await rows.nth(0).locator('.text-cell').innerText()).trim();
    const second = (await rows.nth(1).locator('.text-cell').innerText()).trim();

    await page.getByRole('button', { name: 'Дії: тема 1', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Нижче' }).or(page.getByRole('button', { name: 'Нижче' })).click();
    await expect(rows.nth(0).locator('.text-cell')).toHaveText(second);
    const bar = page.getByRole('region', { name: 'Збереження плану тем' });
    await expect(bar).toContainText('Не збережено');
    await expectNoOverflow(page);

    await bar.getByRole('button', { name: 'Зберегти план' }).click();
    await expect(bar).toBeHidden({ timeout: 10_000 });
    await expect(page.getByText('План тем збережено')).toBeVisible();

    // чернетки вже немає: порядок — з відповіді сервера (мок живе в памʼяті вкладки, тож без перезавантаження)
    await expect(rows.nth(0).locator('.text-cell')).toHaveText(second);
    await expect(rows.nth(1).locator('.text-cell')).toHaveText(first);
    await expect(rows.nth(0)).not.toContainText('нова');
  });

  test('клавіатура: пробіл на ручці, стрілка вниз, пробіл — тема на місці 2', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'клавіатурне перетягування — на компʼютері');
    await openPlan(page);
    const rows = page.getByTestId('topic-row');
    const first = (await rows.nth(0).locator('.text-cell').innerText()).trim();
    const handle = page.getByRole('button', { name: /^Перемістити тему 1:/ });
    await handle.focus();
    await page.keyboard.press('Space');
    // сенсор клавіатури бере тему після кадру: чекаємо, поки ручка «натиснута», потім рухаємо
    await expect(handle).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('ArrowDown');
    await expect(page.getByText(/на місці 2\.$/)).toBeAttached();
    await page.keyboard.press('Space');
    await expect(rows.nth(1).locator('.text-cell')).toHaveText(first);
    await expect(page.getByRole('region', { name: 'Збереження плану тем' })).toBeVisible();
  });

  test('вставка з тематичного плану: попередній перегляд, потім додати в кінець', async ({ page }) => {
    await openPlan(page);
    await page.getByRole('button', { name: 'Ще дії' }).click();
    await page.getByRole('menuitem', { name: 'Вставити з тематичного плану' }).or(page.getByRole('button', { name: 'Вставити з тематичного плану' })).click();
    const dialog = page.getByRole('dialog', { name: 'Вставити з тематичного плану' });
    await dialog.getByLabel('Текст із темами').fill('Розділ 4. Додатково\nТема 17. Огляд курсу — 4 год');
    await dialog.getByRole('button', { name: 'Переглянути' }).click();
    await expect(dialog.getByRole('list', { name: 'Теми, які додадуться' })).toContainText('Огляд курсу');
    await expectNoOverflow(page, dialog);
    await dialog.getByRole('button', { name: 'Додати 1 тему' }).click();
    await expect(dialog).toBeHidden({ timeout: 10_000 });
    await expect(page.getByTestId('topic-row')).toHaveCount(17);
  });
});
