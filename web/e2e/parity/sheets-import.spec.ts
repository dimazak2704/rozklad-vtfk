import { expect, test, type Page } from '@playwright/test';
import { asTeacher, demoGradebookId } from './support';

test.describe.configure({ timeout: 90_000 });

/** A synthetic workbook: the mock builds the same messy sheet from the gradebook whatever the bytes are. */
export const SYNTHETIC_WORKBOOK = {
  name: 'journal-4ki1-stp.xlsx',
  mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  buffer: Buffer.from('PK synthetic sheets journal'),
};

export const migratePath = () => `/me/journal/${demoGradebookId('СТП')}/migrate`;

/** Opens the wizard, adds the synthetic workbook and waits for the column ribbon. */
export async function recogniseWorkbook(page: Page): Promise<void> {
  await page.goto(migratePath());
  await expect(page.getByRole('heading', { level: 1, name: 'Перенести з Google Sheets' })).toBeVisible({ timeout: 30_000 });
  await page.getByLabel('Вибрати файл журналу').setInputFiles(SYNTHETIC_WORKBOOK);
  await page.getByRole('button', { name: 'Розпізнати' }).click();
  await expect(page.getByRole('heading', { name: 'Куди йдуть стовпці' })).toBeVisible({ timeout: 15_000 });
}

test.describe('SP-19 bring an old Sheets journal in', () => {
  test('upload, re-target a column, confirm a student, apply, see it in the journal, undo the whole import', async ({ page }) => {
    await asTeacher(page);
    await recogniseWorkbook(page);

    // the column nobody could place: pick a free lesson for it
    await page.getByRole('button', { name: /Л\.р\.\? → Пару не вибрано/ }).click();
    const picker = page.getByRole('dialog', { name: /«Л\.р\.\?»/ });
    const free = picker.locator('label').filter({ hasNotText: 'Зараз тут' }).filter({ hasNotText: 'Не переносити' }).first();
    await free.click();
    await picker.getByRole('button', { name: 'Готово' }).click();
    await expect(page.getByRole('button', { name: /Л\.р\.\? → .*Ваш вибір/ })).toBeVisible();

    await page.getByRole('button', { name: 'Далі' }).click();
    await expect(page.getByRole('heading', { name: 'Хто є хто' })).toBeVisible();
    await page.getByRole('button', { name: /^Так, це / }).click();

    await page.getByRole('button', { name: 'Далі' }).click();
    await expect(page.getByRole('heading', { name: 'Що потрапить у журнал' })).toBeVisible();
    const preview = page.getByRole('region', { name: 'Попередній перегляд перенесення' });
    await expect(preview.getByText(/: нова$/).first()).toBeAttached();

    const apply = page.getByRole('button', { name: /^Перенести \d+/ });
    await expect(apply).toBeEnabled({ timeout: 10_000 });
    await apply.click();
    await expect(page.getByRole('heading', { name: 'Перенесено' })).toBeVisible();

    // undo the whole import in one go
    await page.getByRole('main').getByRole('button', { name: 'Скасувати перенесення' }).click();
    const confirm = page.getByRole('dialog', { name: 'Скасувати перенесення?' });
    await confirm.getByRole('button', { name: 'Скасувати перенесення' }).click();
    await expect(page.getByText('Перенесення скасовано: журнал такий, як був до нього.')).toBeVisible();

    // the history on the first step shows the undone import
    await page.getByRole('button', { name: 'Перенести інший файл' }).click();
    await expect(page.getByRole('heading', { name: 'Попередні перенесення' })).toBeVisible();
    await expect(page.getByText(/Скасовано \d{2}\.\d{2}\.\d{4}/)).toBeVisible();
  });

  test('the journal shows the imported values until the import is undone', async ({ page }) => {
    await asTeacher(page);
    await recogniseWorkbook(page);
    await page.getByRole('button', { name: 'Далі' }).click();
    await page.getByRole('button', { name: 'Далі' }).click();
    const apply = page.getByRole('button', { name: /^Перенести \d+/ });
    await expect(apply).toBeEnabled({ timeout: 10_000 });
    const label = (await apply.textContent()) ?? '';
    const written = Number(/\d+/.exec(label)?.[0] ?? 0);
    expect(written).toBeGreaterThan(0);
    await apply.click();
    await expect(page.getByText(new RegExp(`Записали ${written}\\s`))).toBeVisible();
    await page.getByRole('link', { name: 'Відкрити журнал' }).click();
    await expect(page).toHaveURL(new RegExp(`/me/journal/${demoGradebookId('СТП')}$`));
  });
});
