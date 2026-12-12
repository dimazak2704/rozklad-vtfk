import { readdirSync } from 'node:fs';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { DEMO_NOW } from './parity/support';
import { rowName, validateRows, type MatrixProject, type ResponsivePage } from './responsive/model';
import { auditA11y, checkA11y, expectNoHorizontalOverflow, formatViolations, expectNotUnderTabBar, snap, waitForSettled } from './support/layout';
import { loginWithMockRoles } from './support/mock-auth';

/**
 * Viewport matrix (ROADMAP 0b-6b, UI.md §6.3): every page listed in `e2e/responsive/*.pages.ts` on every project
 * of playwright.config.ts. Run: `npm run e2e:responsive` (tag `@responsive`; one project: `-- --project=phone-360`).
 * Screenshots: `test-results/responsive/<project>/<area>-<page>[-dark|-landscape|-<sheet>].png` (gitignored).
 */
test.describe.configure({ timeout: 90_000 });

/** Projects where axe runs: one phone and the desktop are enough to catch markup problems. */
const A11Y_PROJECTS = new Set(['phone-360', 'desktop']);
const LANDSCAPE = { width: 915, height: 412 } as const;

const files = readdirSync(new URL('./responsive/', import.meta.url))
  .filter((file) => file.endsWith('.pages.ts'))
  .sort();

async function prepare(page: Page, row: ResponsivePage, theme: 'light' | 'dark'): Promise<void> {
  await page.clock.setFixedTime(DEMO_NOW);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(
    ([preference]) => window.localStorage.setItem('rozklad.theme', JSON.stringify({ state: { preference }, version: 1 })),
    [theme] as const,
  );
  if (row.mockBot) await page.addInitScript(() => window.sessionStorage.setItem('rozklad.mockBot', 'on'));
  if (row.role !== 'guest') await loginWithMockRoles(page, row.role);
}

async function openRow(page: Page, row: ResponsivePage): Promise<void> {
  await page.goto(row.path);
  await expect(page.getByRole('heading', { level: 1, name: row.heading }).first()).toBeVisible({ timeout: 30_000 });
  await waitForSettled(page, { busy: row.staysBusy ? 'ignore' : 'wait' });
}

/** Page checks shared by every variant (theme, orientation). */
async function checkPage(page: Page, info: TestInfo, row: ResponsivePage, shot: string): Promise<void> {
  await test.step(`${shot}: no horizontal overflow`, () => expectNoHorizontalOverflow(page));
  await test.step(`${shot}: content clears the tab bar`, () => expectNotUnderTabBar(page));
  await page.evaluate(() => window.scrollTo(0, 0));
  await snap(page, info, shot);
  const a11y = row.a11y ?? 'report';
  if (a11y === 'off' || !A11Y_PROJECTS.has(info.project.name) || shot.endsWith('-landscape')) return;
  await test.step(`${shot}: accessibility (${a11y})`, async () => {
    if (a11y === 'strict') {
      await checkA11y(page, { exclude: row.a11yExclude });
      return;
    }
    const violations = await auditA11y(page, { exclude: row.a11yExclude });
    if (violations.length === 0) return;
    info.annotations.push({ type: 'a11y', description: `${shot}: ${violations.map((v) => v.id).join(', ')}` });
    await info.attach(`${shot}-a11y.txt`, { body: formatViolations(violations), contentType: 'text/plain' });
  });
}

for (const file of files) {
  const area = file.replace(/\.pages\.ts$/, '');
  const { pages } = (await import(`./responsive/${file}`)) as { pages: ResponsivePage[] };

  test.describe(`${area} pages`, { tag: '@responsive' }, () => {
    test('page list is valid', () => {
      expect(validateRows(pages), `e2e/responsive/${file}`).toEqual([]);
    });

    for (const row of pages) {
      const name = `${area}-${rowName(row)}`;
      test(`${name} (${row.path})`, async ({ page }, info) => {
        const fixme = row.fixme;
        test.fixme(Boolean(fixme && (!fixme.projects || fixme.projects.includes(info.project.name as MatrixProject))), fixme?.reason);

        await prepare(page, row, 'light');
        await openRow(page, row);
        await checkPage(page, info, row, name);

        if (row.open) {
          const open = row.open;
          await test.step(`open ${open.name}`, async () => {
            const sheet = await open.run(page);
            await expect(sheet).toBeVisible({ timeout: 10_000 });
            await waitForSettled(page, { busy: row.staysBusy ? 'ignore' : 'wait' });
            await expectNoHorizontalOverflow(page, sheet, `«${open.name}» sheet`);
            await expectNoHorizontalOverflow(page);
            await snap(page, info, `${name}-${open.name}`);
            await page.keyboard.press('Escape');
          });
        }

        if (row.landscape && info.project.name === 'phone-412') {
          await test.step('landscape 915×412', async () => {
            await page.setViewportSize(LANDSCAPE);
            await openRow(page, row);
            await checkPage(page, info, row, `${name}-landscape`);
          });
        }

        if (row.dark) {
          await test.step('dark theme', async () => {
            await prepare(page, row, 'dark');
            await openRow(page, row);
            await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
            await checkPage(page, info, row, `${name}-dark`);
          });
        }
      });
    }
  });
}
