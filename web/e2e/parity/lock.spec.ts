import { expect, test, type Page } from '@playwright/test';
import { isPhoneProject } from '../support/layout';
import { asTeacher, cellAt, demoGradebookId, openGradebook, startCell } from './support';

test.describe.configure({ timeout: 90_000 });

/** Where the parity run saves its review screenshots (outside the repo; unset = no screenshots). */
const SHOTS = process.env.PW_SHOTS_DIR;

async function settledShot(page: Page, path: string) {
  await page.waitForTimeout(800);
  await page.screenshot({ path });
}

/**
 * Another tab closes the sheet: the mock locks the gradebook as core would after POST …/close. `quiet`: the live
 * event has not arrived yet, so this tab still shows an open journal and its next write meets the lock.
 */
async function closedElsewhere(page: Page) {
  await page.evaluate(async (id) => {
    await fetch(`/api/__mock/journal/gradebooks/${id}/close-finals?quiet`, { method: 'POST' });
  }, demoGradebookId('СТП'));
}

async function openMore(page: Page, item: string) {
  await page.getByRole('button', { name: 'Ще дії з журналом' }).click();
  await page.getByRole('menuitem', { name: item }).or(page.getByRole('button', { name: item })).click();
}

/**
 * SP-18 «Lock the sheet after the session» (J-03, lane 3-1b): Sheets protects a range by hand and anyone with edit
 * rights can lift it; here the owner closes the sheet after a checklist, the journal refuses later writes with a
 * plain message, and only an administrator reopens it.
 */
test.describe('SP-18 lock the sheet after the session', () => {
  test('closing shows the checklist; after it the journal is read-only with a lock', async ({ page }, info) => {
    await asTeacher(page);
    await openGradebook(page, info);
    await openMore(page, 'Закрити відомість…');
    const dialog = page.getByRole('dialog', { name: 'Закрити відомість' });
    const checks = dialog.getByRole('list', { name: 'Перевірки перед закриттям' });
    await expect(checks.getByRole('listitem').first()).toBeVisible();
    await expect(checks).toContainText(/До кінця семестру ще \d+ пар/);
    await expect(checks).toContainText('Формула «Середнє КП»');
    if (SHOTS) await settledShot(page, `${SHOTS}/sp18-checklist-${info.project.name}.png`);
    await dialog.getByRole('button', { name: 'Закрити відомість' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId('finals-lock-note')).toContainText('оцінки лише для перегляду');
    await expect(page.getByText('Відомість закрито', { exact: true })).toBeVisible();
    if (!isPhoneProject(info)) await expect(page.getByRole('grid')).toHaveAttribute('aria-readonly', 'true');
    if (SHOTS) await settledShot(page, `${SHOTS}/sp18-locked-${info.project.name}.png`);
  });

  test('a write after the sheet was closed in another tab is refused with a clear message', async ({ page }, info) => {
    await asTeacher(page);
    const view = await openGradebook(page, info);
    await closedElsewhere(page);
    if (isPhoneProject(info)) {
      await view.getByRole('button', { name: / Змінити$/ }).first().click();
      await page.getByRole('dialog').getByRole('group', { name: 'Оцінки' }).getByRole('button', { name: /^9/ }).click();
    } else {
      const { row, col } = await startCell(view);
      await cellAt(view, row, col).click();
      await page.keyboard.type('9');
      await page.keyboard.press('Enter');
    }
    await expect(page.getByText('Відомість закрито: зміни не збережено. Відкрити її знову може адміністратор.')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('finals-lock-note')).toBeVisible();
    if (SHOTS) await settledShot(page, `${SHOTS}/sp18-refused-${info.project.name}.png`);
  });
});
