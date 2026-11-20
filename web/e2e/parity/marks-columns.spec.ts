import { expect, test, type Page } from '@playwright/test';
import { isPhoneProject } from '../support/layout';
import { asTeacher, cellAt, expectSaved, openGradebook, startCell } from './support';

test.describe.configure({ timeout: 60_000 });

const legend = (page: Page) => page.getByRole('region', { name: 'Умовні позначення' });

test.describe('SP-04 «н» marks and own column kinds (КР, МКР)', () => {
  test('«н» is typed like a grade and explained in the legend', async ({ page }, info) => {
    test.skip(isPhoneProject(info), 'Введення — у сітці; телефонний вигляд перевіряє наступний тест');
    await asTeacher(page);
    const grid = await openGradebook(page, info);
    const { row, col } = await startCell(grid);

    // Enter відкриває клітинку; кирилицю Playwright вводить як текст, без натискань клавіш, тому — у відкритий редактор
    await cellAt(grid, row, col).click();
    await page.keyboard.press('Enter');
    const editor = grid.getByRole('combobox', { name: /оцінка й позначка$/ });
    await editor.fill('н');
    await page.keyboard.press('Enter');
    await expect(cellAt(grid, row, col)).toHaveText('н');
    await expect(cellAt(grid, row, col)).toHaveAttribute('aria-label', /н/);
    await expectSaved(page);
    await expect(legend(page)).toContainText('Відсутній на парі');
  });

  test('own column «КР» appears in the header next to the lessons; «Модуль 1» is already there', async ({ page }, info) => {
    test.skip(isPhoneProject(info), 'Стовпці додає власник у сітці; на телефоні журнал для перегляду');
    await asTeacher(page);
    const grid = await openGradebook(page, info);
    await expect(grid.getByRole('columnheader').getByRole('button', { name: /^Модуль 1/ })).toHaveCount(1);

    await page.getByRole('button', { name: 'Ще дії з журналом' }).click();
    await page.getByRole('menuitem', { name: 'Додати стовпець' }).click();
    const dialog = page.getByRole('dialog', { name: 'Новий стовпець' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('combobox', { name: 'Вид' }).click();
    await page.getByRole('option', { name: 'Контрольна робота' }).click();
    await dialog.getByRole('textbox', { name: 'Назва' }).fill('Контрольна робота 1');
    await dialog.getByRole('textbox', { name: /Коротко в шапці/ }).fill('КР');
    await dialog.getByRole('button', { name: 'Додати стовпець' }).click();

    await expect(dialog).toBeHidden();
    await expect(page.getByText('Додано стовпець «Контрольна робота 1»')).toBeVisible();
    const header = grid.getByRole('columnheader').getByRole('button', { name: /^Контрольна робота 1/ });
    await expect(header).toHaveCount(1);
    await expect(header).toHaveText('КР');
  });

  test('phone: the column picker lists own columns and the list shows marks', async ({ page }, info) => {
    test.skip(!isPhoneProject(info), 'Телефонний вигляд журналу');
    await asTeacher(page);
    await openGradebook(page, info);
    await page.getByRole('combobox', { name: 'Стовпець журналу' }).click();
    await page.getByRole('option', { name: /^Модуль 1/ }).click();
    await expect(page.getByRole('list', { name: /^Студенти: Модуль 1/ })).toBeVisible();
    // демо-журнал має «н» у минулих парах: легенда пояснює позначку і на телефоні
    await expect(legend(page)).toContainText('Відсутній на парі');
  });
});
