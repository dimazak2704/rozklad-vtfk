import { expect, test, type Page } from '@playwright/test';
import { mockId } from '../src/mocks/ids';
import { loginWithMockRoles } from './support/mock-auth';

// Dev-сервер компілює сторінки на льоту: перший запуск буває повільним
test.describe.configure({ timeout: 60_000 });

const GROUP_ID = mockId('group', '4КІ1');

async function expectNoHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

test.describe('«Google Classroom» (I-01, демо-Classroom)', () => {
  test.beforeEach(async ({ page }) => {
    await loginWithMockRoles(page, 'TEACHER');
  });

  test('викладач створює класи для всіх своїх журналів, повторне створення нічого не додає', async ({ page }) => {
    await page.goto('/me/classroom');
    await expect(page.getByRole('heading', { level: 1, name: 'Google Classroom' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('classroom-summary')).toHaveText('Класи є в 1 з 3 журналів.');
    await expect(page.getByText(/^Демо-Classroom/)).toBeVisible();

    await page.getByRole('button', { name: 'Створити відсутні' }).click();
    // назва шторки змінюється на «Створення класів», щойно почалося створення
    const dialog = page.getByRole('dialog');
    await expect(dialog).toHaveAccessibleName('Створити класи в Google Classroom');
    await expect(dialog.getByTestId('create-run-row')).toHaveCount(2);
    await expectNoHorizontalScroll(page);
    await dialog.getByRole('button', { name: /^Створити 2\sкласи$/ }).click();
    await expect(dialog.getByTestId('create-run-summary')).toHaveText('Створено 2 класи.');
    await expect(dialog.getByTestId('class-code')).toHaveCount(2);
    await dialog.getByRole('button', { name: 'Готово' }).click();

    await expect(page.getByTestId('classroom-summary')).toHaveText('Усі журнали мають класи.');
    await expect(page.getByRole('button', { name: 'Створити відсутні' })).toHaveCount(0);

    // той самий запит ще раз (друге натискання на іншій вкладці) — сервер нічого не створює
    const statuses = await page.evaluate(async () => {
      const overview = (await (await fetch('/api/me/classroom')).json()) as { rows: Array<{ gradebookId: string }> };
      const response = await fetch('/api/me/classroom/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gradebookIds: overview.rows.map((row) => row.gradebookId) }),
      });
      return ((await response.json()) as { results: Array<{ status: string }> }).results.map((r) => r.status);
    });
    expect(statuses).toEqual(['ALREADY_LINKED', 'ALREADY_LINKED', 'ALREADY_LINKED']);
    await expectNoHorizontalScroll(page);
  });

  test('квота Google на другому класі: перший створено, решта з поясненням', async ({ page }) => {
    await page.goto('/me/classroom?mockClassroomFail=rate-limit');
    await page.getByRole('button', { name: 'Створити відсутні' }).click({ timeout: 30_000 });
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: /^Створити 2\sкласи$/ }).click();
    await expect(dialog.getByTestId('create-run-summary')).toHaveText('Створено 1 клас, 1 не вдалося.');
    await expect(dialog.getByRole('alert')).toContainText('Google тимчасово обмежив кількість запитів');
  });

  test('куратор 4КІ1 бачить коди групи й завантажує список', async ({ page }) => {
    await page.goto('/me/classroom');
    await page.getByRole('radio', { name: 'Група 4КІ1' }).click({ timeout: 30_000 });
    await expect(page).toHaveURL(new RegExp(`group=${GROUP_ID}`));
    await expect(page.getByTestId('classroom-summary')).toHaveText(/^Класи є в 2 з \d+\sжурналів\.$/);
    await expectNoHorizontalScroll(page);

    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Завантажити XLSX' }).click();
    expect((await download).suggestedFilename()).toBe('Класи 4КІ1.xlsx');
  });
});
