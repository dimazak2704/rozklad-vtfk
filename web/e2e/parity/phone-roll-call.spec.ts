import { expect, test } from '@playwright/test';
import { mockId } from '../../src/mocks/ids';
import { loginWithMockRoles } from '../support/mock-auth';
import { demoGradebookId } from './support';

test.describe.configure({ timeout: 90_000 });

/** Monday 30.11.2026, 10:02 in Kyiv: Кренцін teaches pair 2 (СТП, 4КІ1, 09:40–10:40). */
const DURING_PAIR = new Date('2026-11-30T08:02:00Z');
const GRADEBOOK = demoGradebookId('СТП');
const COLUMN = mockId('gradebook-column', `${GRADEBOOK}|2026-11-30|2|0`);

test.describe('SP-11 phone roll call', () => {
  test('three absences marked offline sync once the network is back, one audit row each', async ({ page, context }) => {
    await page.clock.setFixedTime(DURING_PAIR);
    await loginWithMockRoles(page, 'TEACHER');
    await page.goto('/me/journal/now');
    await expect(page.getByRole('heading', { level: 1, name: 'Перекличка' })).toBeVisible({ timeout: 30_000 });
    const list = page.getByRole('list', { name: 'Студенти 4КІ1' });
    const rows = list.getByRole('button', { name: /^\d+ / });
    await expect(rows.first()).toBeEnabled({ timeout: 15_000 });
    await expect(page.getByText(/^до дзвінка \d+ хв$/)).toBeVisible();

    const badge = page.locator('[data-sync-state]');
    const marked = [1, 3, 5];
    const students: string[] = [];
    for (const index of marked) {
      students.push((await list.getByRole('listitem').nth(index).getAttribute('data-student')) ?? '');
    }

    await context.setOffline(true);
    for (const index of marked) await rows.nth(index).click();
    await expect(badge).toHaveText(/3 не синхронізовано/);
    await expect(badge).toContainText('Немає звʼязку');
    for (const index of marked) await expect(rows.nth(index)).toHaveAccessibleName(/«н».*ще не збережено/);

    await context.setOffline(false);
    await expect(badge).toHaveText('Усе збережено', { timeout: 15_000 });
    for (const index of marked) await expect(rows.nth(index)).toHaveAccessibleName(/«н», відсутній на парі$/);

    // the mock journal (MSW in the page) keeps the audit: one CREATE per student, no duplicates after reconnect
    const audit = await page.evaluate(
      async ({ gradebook, column, ids }) => {
        const result: Array<Array<{ op: string; source: string }>> = [];
        for (const id of ids) {
          const response = await fetch(`/api/me/journal/gradebooks/${gradebook}/history?columnId=${column}&studentId=${id}`);
          const body = (await response.json()) as { items: Array<{ op: string; source: string }> };
          result.push(body.items.map(({ op, source }) => ({ op, source })));
        }
        return result;
      },
      { gradebook: GRADEBOOK, column: COLUMN, ids: students },
    );
    expect(audit).toEqual(marked.map(() => [{ op: 'CREATE', source: 'OFFLINE_SYNC' }]));
  });
});
