import { expect, test } from '@playwright/test';
import { expectNoHorizontalOverflow, isPhoneProject } from '../support/layout';
import { asTeacher, openGradebook } from './support';

test.describe.configure({ timeout: 60_000 });

test.describe('SP-06 frozen names and header', () => {
  test('names stay on the left while the grid scrolls sideways, the header stays on top while it scrolls down', async ({ page }, info) => {
    test.skip(isPhoneProject(info), 'На телефоні немає бічної прокрутки: один стовпець списком (наступний тест)');
    await asTeacher(page);
    const grid = await openGradebook(page, info);
    const gridBox = await grid.boundingBox();
    if (!gridBox) throw new Error('Сітку не видно');
    const firstName = grid.getByRole('rowheader').first();
    const dateRow = grid.getByRole('row').first();

    // у бік: до першої пари семестру й до останньої — імена на місці
    for (const left of [0, 100_000]) {
      await grid.evaluate((el, value) => el.scrollTo({ left: value }), left);
      await expect.poll(async () => Math.round((await firstName.boundingBox())?.x ?? -1)).toBe(Math.round(gridBox.x + 1));
      await expect(firstName).toBeInViewport();
    }
    expect(await grid.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);

    // униз: шапка з датами лишається вгорі сітки
    await grid.evaluate((el) => el.scrollTo({ top: 100_000 }));
    expect(await grid.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    await expect.poll(async () => Math.round((await dateRow.boundingBox())?.y ?? -1)).toBe(Math.round(gridBox.y + 1));
  });

  test('phone: every row names the student, nothing scrolls sideways', async ({ page }, info) => {
    test.skip(!isPhoneProject(info), 'Телефонний вигляд журналу');
    await asTeacher(page);
    const list = await openGradebook(page, info);
    const rows = list.getByRole('listitem');
    expect(await rows.count()).toBeGreaterThan(20);
    // кожен рядок починається з номера й прізвища, як закріплений стовпець у Sheets
    await expect(rows.first()).toContainText(/^1\s*\S+/);
    await expectNoHorizontalOverflow(page);
  });
});
