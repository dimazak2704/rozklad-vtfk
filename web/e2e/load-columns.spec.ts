import { expect, test } from '@playwright/test';
import { loginWithMockRoles } from './support/mock-auth';

test.describe.configure({ timeout: 90_000 });
test.skip(({ isMobile }) => isMobile, 'ширини задає сам тест');

test('навантаження на 1024 px: дисципліну видно повністю, «Пари» — з ширшого екрана', async ({ page }) => {
  await loginWithMockRoles(page, 'ADMIN');
  await page.setViewportSize({ width: 1024, height: 800 });
  await page.goto('/admin/load');
  await expect(page.getByRole('button', { name: /^Дії: / }).first()).toBeVisible({ timeout: 30_000 });
  const column = page.getByRole('columnheader', { name: 'Дисципліна' });
  expect((await column.boundingBox())?.width).toBeGreaterThan(220);
  await expect(page.getByText('Вступ до спеціальності').first()).toBeVisible();
  const cut = await page.getByRole('row').locator('td, th').locator('.truncate').evaluateAll((nodes) =>
    nodes.filter((node) => node.clientWidth > 0 && node.scrollWidth > node.clientWidth + 1).map((node) => node.textContent),
  );
  expect(cut).toEqual([]);
  await expect(page.getByRole('columnheader', { name: 'Пари' })).toBeHidden();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.getByRole('columnheader', { name: 'Пари' })).toBeVisible();
});

test('правка навантаження: фокус одразу у вікні, перший Escape його закриває', async ({ page }) => {
  await loginWithMockRoles(page, 'ADMIN');
  await page.goto('/admin/load');
  const actions = page.getByRole('button', { name: /^Дії: / }).first();
  await expect(actions).toBeVisible({ timeout: 30_000 });
  await actions.focus();
  await page.keyboard.press('Enter');
  await page.getByRole('menuitem', { name: 'Редагувати' }).press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect.poll(() => dialog.evaluate((node) => node.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});
