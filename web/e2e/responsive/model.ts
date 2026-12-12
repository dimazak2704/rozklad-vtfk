import type { Locator, Page } from '@playwright/test';
import type { loginWithMockRoles } from '../support/mock-auth';

/** Roles the mock sign-in knows (grows with e2e/support/mock-auth.ts, for example STUDENT from lane 0b-2c). */
export type MockRole = Parameters<typeof loginWithMockRoles>[1];

/** Projects of the viewport matrix (playwright.config.ts). */
export const MATRIX_PROJECTS = ['phone-360', 'phone-390', 'phone-412', 'tablet-768', 'desktop'] as const;
export type MatrixProject = (typeof MATRIX_PROJECTS)[number];

/**
 * One page of the viewport matrix. `e2e/responsive.spec.ts` opens it on every project and checks: the heading is
 * shown, nothing scrolls horizontally, the end of the content is not under the phone tab bar, a screenshot lands
 * in `test-results/responsive/<project>/`.
 */
export interface ResponsivePage {
  /** URL to open (may carry a query: `/me/absences?new=1`). */
  path: string;
  /** Who opens it: `guest` or a mock role. */
  role: 'guest' | MockRole;
  /** The page's `<h1>` (exact text or a pattern). */
  heading: string | RegExp;
  /** Test and screenshot name; default: the path. Must be unique within the file. */
  name?: string;
  /** Opens a sheet, dialog or menu and returns it: the matrix re-checks overflow inside it. */
  open?: { name: string; run: (page: Page) => Promise<Locator> };
  /** Check the dark theme too (every new page from wave 0b on). */
  dark?: boolean;
  /** Grid pages: also check phone landscape 915×412 (on `phone-412`, the same device turned). */
  landscape?: boolean;
  /**
   * axe on `desktop` and `phone-360`: `strict` fails the test on serious/critical violations (every new page from
   * wave 0b on); `report` (default, coursework baseline) attaches them as an `a11y` annotation without failing;
   * `off` skips axe (say why in a comment).
   */
  a11y?: 'strict' | 'report' | 'off';
  /** CSS selectors axe skips on this page (very large widgets tested elsewhere); say why in a comment. */
  a11yExclude?: string[];
  /**
   * The mock server runs the Telegram bot (`features.telegram`, src/mocks/features.ts): pages that exist only with
   * the bot (`feature: 'telegram'` routes) show «Такої сторінки немає» without it.
   */
  mockBot?: boolean;
  /** The page shows loading placeholders on purpose (kitchen sink): do not wait for `aria-busy` to clear. */
  staysBusy?: boolean;
  /**
   * A known failure: the test is marked `fixme` on these projects (all, if omitted) with the reason, for example
   * `M-01: …` for the coursework phone fixes of lane 1-8. The lane that fixes the page removes it.
   */
  fixme?: { projects?: readonly MatrixProject[]; reason: string };
}

/** Test and screenshot name of a row. */
export function rowName(row: ResponsivePage): string {
  return row.name ?? (row.path === '/' ? 'home' : row.path.replace(/^\//, '').replace(/[/?=&]+/g, '-'));
}

/**
 * Checks a page file: every row has a path starting with «/», a heading, and the names are unique. Returns the
 * problems (empty = fine); the matrix spec fails the file when there are any.
 */
export function validateRows(rows: readonly ResponsivePage[]): string[] {
  const problems: string[] = [];
  const names = new Set<string>();
  for (const row of rows) {
    const name = rowName(row);
    if (!row.path.startsWith('/')) problems.push(`${name}: path must start with «/»`);
    if (row.heading === '') problems.push(`${name}: heading is empty`);
    if (names.has(name)) problems.push(`${name}: duplicate name, set \`name\``);
    names.add(name);
    for (const project of row.fixme?.projects ?? []) {
      if (!(MATRIX_PROJECTS as readonly string[]).includes(project)) problems.push(`${name}: unknown project «${project}» in fixme`);
    }
    if (row.fixme && !row.fixme.reason.trim()) problems.push(`${name}: fixme needs a reason`);
  }
  return problems;
}
