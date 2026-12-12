import { expect, test, type Page } from '@playwright/test';
import { asTeacher, openGradebook } from './support';

test.describe.configure({ timeout: 60_000 });

/** «Ще дії»: меню біля «⋯» мишею, шторка з тими самими кнопками на телефоні з дотиком (MoreMenu). */
const action = (page: Page, name: string) => page.getByRole('menuitem', { name, exact: true }).or(page.getByRole('button', { name, exact: true }));

test.describe('SP-15 «Вивантажити у Sheets» read-only (group XLSX)', () => {
  test('«Ще дії» downloads the whole group as one Excel file and the gradebook as Excel, Word and PDF', async ({ page }, info) => {
    await asTeacher(page);
    await openGradebook(page, info);
    const more = page.getByRole('button', { name: 'Ще дії з журналом' });

    await more.click();
    const group = page.waitForEvent('download');
    await action(page, 'Уся група в Excel — для Google Таблиць').click();
    expect((await group).suggestedFilename()).toBe('4КІ1 журнал.xlsx');

    for (const [item, file] of [
      ['Excel (.xlsx)', '4КІ1 СТП.xlsx'],
      ['Word', '4КІ1 СТП.docx'],
      ['PDF для архіву', '4КІ1 СТП.pdf'],
    ] as const) {
      await more.click();
      const download = page.waitForEvent('download');
      await action(page, item).click();
      expect((await download).suggestedFilename()).toBe(file);
    }
  });
});
