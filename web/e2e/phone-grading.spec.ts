import { expect, test, type Locator, type Page } from '@playwright/test';
import { asTeacher, demoGradebookId, gradebookPath, openGradebook } from './parity/support';
import { expectNoHorizontalOverflow, isPhoneProject } from './support/layout';

/**
 * Journal on a phone (J-09, lane 2-2) on the MSW demo gradebook «СТП» of 4КІ1: the teacher taps a student, the
 * sheet opens with the grade keys and marks, one tap writes (source PHONE) and an undo toast follows. The mock
 * keeps its state in the page, so «saved» is proven by reading the journal from the mock API and by leaving the
 * page and coming back (a full reload resets MSW; the stand checks a real reload after Integration).
 */

test.describe.configure({ timeout: 90_000 });

/** Rows that open the sheet (the gradebook is writable for this teacher). */
const writableRows = (list: Locator) => list.getByRole('button', { name: / Змінити$/ });

async function pick(page: Page, row: Locator, key: RegExp): Promise<void> {
  await row.click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByRole('group', { name: 'Оцінки' })).toBeVisible();
  await expectNoHorizontalOverflow(page, sheet);
  await sheet.getByRole('button', { name: key }).click();
  await expect(sheet).toBeHidden();
}

interface MockEntry {
  columnId: string;
  studentId: string;
  grade: number | null;
  markId: string | null;
}

test.describe('phone gradebook', () => {
  test('two «н» and a 5 from a phone: shown at once, stored by the journal with source PHONE, undo toast', async ({ page }, info) => {
    test.skip(!isPhoneProject(info), 'the phone layout of the gradebook is below 768 px');
    await asTeacher(page);
    let list = await openGradebook(page, info);
    const rows = writableRows(list);
    await expect(rows.first()).toBeVisible();
    await expectNoHorizontalOverflow(page);
    const columnId = (await list.getAttribute('data-column')) ?? '';
    const ids: string[] = [];
    for (const index of [0, 1, 2]) ids.push((await list.getByRole('listitem').nth(index).getAttribute('data-student')) ?? '');

    await pick(page, rows.nth(0), /^«н», /);
    await pick(page, rows.nth(1), /^«н», /);
    await expect(rows.nth(0)).toHaveAccessibleName(/: «н» — .*\. Змінити$/);
    await expect(rows.nth(1)).toHaveAccessibleName(/: «н» — .*\. Змінити$/);

    // a 5, undone from the toast, then given again
    const before = (await rows.nth(2).getAttribute('aria-label')) ?? '';
    await pick(page, rows.nth(2), /^5(,|$)/);
    await expect(rows.nth(2)).toHaveAccessibleName(/: 5\. Змінити$/);
    await page.getByRole('button', { name: 'Скасувати', exact: true }).click();
    await expect(rows.nth(2)).toHaveAccessibleName(before);
    await pick(page, rows.nth(2), /^5(,|$)/);
    await expect(rows.nth(2)).toHaveAccessibleName(/: 5\. Змінити$/);
    await expect(page.getByRole('button', { name: 'Скасувати', exact: true })).toBeVisible();

    // what the journal (MSW in the page) stored, and from where
    const stored = await page.evaluate(
      async ({ gradebook, column, students }) => {
        const body = (await (await fetch(`/api/me/journal/gradebooks/${gradebook}`)).json()) as { entries: MockEntry[]; marks: Array<{ id: string; code: string }> };
        const codes = new Map(body.marks.map((m) => [m.id, m.code]));
        const cells = students.map((id) => body.entries.find((e) => e.columnId === column && e.studentId === id));
        const sources: string[] = [];
        for (const id of students) {
          const history = (await (await fetch(`/api/me/journal/gradebooks/${gradebook}/history?columnId=${column}&studentId=${id}`)).json()) as { items: Array<{ source: string }> };
          sources.push(history.items[0]?.source ?? '');
        }
        return { values: cells.map((e) => (e ? `${e.grade ?? ''}${e.markId ? (codes.get(e.markId) ?? '?') : ''}` : '')), sources };
      },
      { gradebook: demoGradebookId('СТП'), column: columnId, students: ids },
    );
    expect(stored).toEqual({ values: ['н', 'н', '5'], sources: ['PHONE', 'PHONE', 'PHONE'] });

    // away and back inside the app: the journal is read again and shows the same values
    await page.getByRole('link', { name: /Журнал/ }).first().click();
    await expect(page.getByRole('heading', { level: 1, name: 'Журнал' })).toBeVisible();
    await page.goBack();
    list = page.getByRole('list', { name: /^Студенти: / });
    await expect(writableRows(list).nth(2)).toHaveAccessibleName(/: 5\. Змінити$/, { timeout: 15_000 });
    await expect(writableRows(list).nth(0)).toHaveAccessibleName(/: «н» — /);
  });

  test('«Студент»: one student’s columns with the average and absences in hours, the same sheet from a row', async ({ page }, info) => {
    test.skip(!isPhoneProject(info), 'the phone layout of the gradebook is below 768 px');
    await asTeacher(page);
    await openGradebook(page, info);
    await page.getByRole('radio', { name: 'Студент' }).click();
    await expect(page).toHaveURL(/view=student&student=/);
    const timeline = page.getByRole('list', { name: /новіші зверху$/ });
    await expect(timeline).toBeVisible();
    await expect(page.getByText(/Середній бал|Оцінок ще немає\./)).toBeVisible();
    await expectNoHorizontalOverflow(page);
    const row = timeline.getByRole('button', { name: / Змінити$/ }).first();
    await row.click();
    await expect(page.getByRole('dialog').getByRole('group', { name: 'Оцінки' })).toBeVisible();
  });

  test('a read-only gradebook (another discipline of the group) opens no sheet', async ({ page }, info) => {
    test.skip(!isPhoneProject(info), 'the phone layout of the gradebook is below 768 px');
    await asTeacher(page);
    await page.goto(gradebookPath('ОПЦЗ'));
    await expect(page.getByText(/лише для перегляду/).first()).toBeVisible({ timeout: 30_000 });
    const list = page.getByRole('list', { name: /^Студенти: / });
    await expect(list.getByRole('listitem').first()).toBeVisible();
    await expect(writableRows(list)).toHaveCount(0);
    await list.getByRole('listitem').first().click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
});
