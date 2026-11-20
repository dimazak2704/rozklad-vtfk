import { expect, type Locator, type Page, type TestInfo } from '@playwright/test';
import { mockId } from '../../src/mocks/ids';
import { isPhoneProject } from '../support/layout';
import { loginWithMockRoles } from '../support/mock-auth';

/**
 * Shared steps for the Sheets parity specs on the MSW demo gradebooks (src/mocks/handlers/gradebook.ts): group
 * 4КІ1 with generated students, the mock viewer is teacher Кренцін (owner of «СТП»). Ids are computed the same
 * way the mock computes them, so a spec can open a gradebook by URL.
 */

export const DEMO_GROUP = '4КІ1';
/** Active demo semester of the mock (src/mocks/fixtures/calendar.ts). */
const SEMESTER_ID = mockId('semester', '2026/2027-1');

/** Thursday 19.11.2026, 10:00 in Kyiv: a teaching day inside the demo semester, as in the vitest suites. */
export const DEMO_NOW = new Date('2026-11-19T08:00:00Z');

/** Id of the demo gradebook of 4КІ1 for a discipline short name («СТП», «КМ»). */
export function demoGradebookId(disciplineShortName: string): string {
  return mockId('gradebook', `${SEMESTER_ID}|${mockId('group', DEMO_GROUP)}|${mockId('discipline', disciplineShortName)}`);
}

export function gradebookPath(disciplineShortName = 'СТП'): string {
  return `/me/journal/${demoGradebookId(disciplineShortName)}`;
}

/** Signed-in teacher with the clock frozen at {@link DEMO_NOW}. Call before the first `page.goto`. */
export async function asTeacher(page: Page): Promise<void> {
  await page.clock.setFixedTime(DEMO_NOW);
  await loginWithMockRoles(page, 'TEACHER');
}

export const STP_TITLE = 'Сучасні технології проєктування';

/** Opens the «СТП» gradebook and waits for the grid (desktop, tablet) or the one-column list (phones). */
export async function openGradebook(page: Page, info: TestInfo): Promise<Locator> {
  await page.goto(gradebookPath());
  await expect(page.getByRole('heading', { level: 1, name: STP_TITLE })).toBeVisible({ timeout: 30_000 });
  const view = isPhoneProject(info) ? page.getByRole('list', { name: /^Студенти: / }) : page.getByRole('grid');
  await expect(view).toBeVisible({ timeout: 15_000 });
  return view;
}

/** The cell the grid starts on: first student, last pair that has already started. */
export async function startCell(grid: Locator): Promise<{ row: number; col: number }> {
  const cell = grid.locator('[role="gridcell"][tabindex="0"]');
  await expect(cell).toHaveCount(1);
  const [row, col] = ((await cell.getAttribute('data-pos')) ?? '').split(':').map(Number) as [number, number];
  return { row, col };
}

export function cellAt(grid: Locator, row: number, col: number): Locator {
  return grid.locator(`[role="gridcell"][data-pos="${row}:${col}"]`);
}

/** Waits until every write of the grid has been saved («Зберігаємо…» gone). */
export async function expectSaved(page: Page): Promise<void> {
  await expect(page.getByRole('toolbar', { name: 'Дії з журналом' }).getByRole('status')).toHaveText('', { timeout: 10_000 });
}

/** Pastes plain text into the grid the way a browser does on Ctrl+V (Playwright has no clipboard on Windows CI). */
export async function pasteText(page: Page, text: string): Promise<void> {
  await page.evaluate((value) => {
    const data = new DataTransfer();
    data.setData('text/plain', value);
    (document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
}
