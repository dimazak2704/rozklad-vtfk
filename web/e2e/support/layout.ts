import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, type TestInfo } from '@playwright/test';

/**
 * Layout checks shared by the viewport matrix (`e2e/responsive.spec.ts`), the parity specs and any spec that
 * wants to prove a page fits a phone. Every helper fails with a message that names the offending elements, so a
 * red run says what to fix instead of «scrollWidth 412 > 360».
 */

/** Phone projects of the matrix (playwright.config.ts). */
export const PHONE_PROJECTS = ['phone-360', 'phone-390', 'phone-412'] as const;

export function isPhoneProject(info: Pick<TestInfo, 'project'>): boolean {
  return (PHONE_PROJECTS as readonly string[]).includes(info.project.name);
}

/** Folder for matrix screenshots: gitignored, next to the Playwright output. */
export const SNAP_DIR = join('test-results', 'responsive');

/** One element that sticks out of the viewport (or of the scope) to the right or the left. */
export interface OverflowOffender {
  /** Short CSS-like path: `main > div.grid > table`. */
  selector: string;
  /** Pixels beyond the right edge (positive) or the left edge (negative left). */
  right: number;
  left: number;
  width: number;
  text: string;
}

export interface OverflowReport {
  /** `scrollWidth - clientWidth` of the document (or the scope element). */
  overflow: number;
  offenders: OverflowOffender[];
}

/**
 * Measures horizontal overflow of the page or of one element (an opened sheet or dialog). Offenders are the
 * outermost visible elements whose box crosses the viewport (scope) edge, skipping descendants of elements that
 * scroll horizontally on purpose (`overflow-x: auto|scroll`, e.g. the gradebook grid) and of `sr-only` text.
 */
export async function measureOverflow(page: Page, scope?: Locator): Promise<OverflowReport> {
  const handle = scope ? await scope.elementHandle() : null;
  return page.evaluate((root: Element | null) => {
    const TOLERANCE = 1;
    const doc = document.documentElement;
    const bounds = root ? root.getBoundingClientRect() : { left: 0, right: doc.clientWidth };
    const overflow = root ? root.scrollWidth - root.clientWidth : doc.scrollWidth - doc.clientWidth;

    const describe = (el: Element): string => {
      const parts: string[] = [];
      let node: Element | null = el;
      while (node && node !== document.body && parts.length < 4) {
        const id = node.id ? `#${node.id}` : '';
        const cls =
          typeof node.className === 'string' && node.className.trim()
            ? `.${node.className.trim().split(/\s+/).slice(0, 2).join('.')}`
            : '';
        parts.unshift(`${node.tagName.toLowerCase()}${id}${cls}`);
        node = node.parentElement;
      }
      return parts.join(' > ');
    };
    const scrollsOnPurpose = (el: Element): boolean => {
      const style = getComputedStyle(el);
      return (style.overflowX === 'auto' || style.overflowX === 'scroll') && el !== doc && el !== document.body && el !== root;
    };
    const hidden = (el: Element): boolean => {
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') return true;
      // visually hidden text (sr-only) is 1px wide and clipped: not a layout problem
      return style.position === 'absolute' && (style.clip === 'rect(0px, 0px, 0px, 0px)' || style.clipPath === 'inset(50%)');
    };

    const offenders: Array<{ selector: string; right: number; left: number; width: number; text: string }> = [];
    const walk = (el: Element) => {
      if (hidden(el)) return;
      const box = el.getBoundingClientRect();
      if (box.width > 0 && box.height > 0) {
        const right = box.right - bounds.right;
        const left = box.left - bounds.left;
        if (right > TOLERANCE || left < -TOLERANCE) {
          offenders.push({
            selector: describe(el),
            right: Math.round(right),
            left: Math.round(left),
            width: Math.round(box.width),
            text: (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 60),
          });
          // the outermost offender is enough: its children move with it
          return;
        }
      }
      if (scrollsOnPurpose(el)) return;
      for (const child of el.children) walk(child);
    };
    walk(root ?? document.body);
    return { overflow, offenders: offenders.slice(0, 10) };
  }, handle);
}

function formatOffenders(offenders: OverflowOffender[]): string {
  if (offenders.length === 0) return '  (no single element crosses the edge: check margins or a too-wide fixed width)';
  return offenders.map((o) => `  ${o.selector} — ${o.width}px, +${Math.max(o.right, -o.left)}px «${o.text}»`).join('\n');
}

/**
 * Fails when the page (or `scope`, an opened sheet) scrolls horizontally; the message lists the elements that
 * stick out. Elements that scroll inside their own box on purpose (grids, tables in a scroller) are allowed.
 */
export async function expectNoHorizontalOverflow(page: Page, scope?: Locator, what = scope ? 'sheet' : 'page'): Promise<void> {
  const report = await measureOverflow(page, scope);
  const width = page.viewportSize()?.width ?? 0;
  expect(
    report.overflow,
    `horizontal overflow of the ${what} at ${width}px: ${report.overflow}px\n${formatOffenders(report.offenders)}`,
  ).toBeLessThanOrEqual(0);
}

/** The phone bottom tab bar (BottomTabBar), if it is shown at this width. */
export function tabBar(page: Page): Locator {
  return page.getByRole('navigation', { name: 'Основні розділи' });
}

/**
 * Scrolls the document to its very end and waits until it stays there: a page may still grow (late lists) or
 * reset its scroll (router scroll restoration, a replaced URL) right after it looked settled. Fails when the
 * end is never reached and kept for two frames.
 */
export async function scrollToBottom(page: Page, timeout = 5_000): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const doc = document.documentElement;
          window.scrollTo({ top: doc.scrollHeight, behavior: 'instant' });
          await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
          const height = doc.scrollHeight;
          // virtualised lists measure their last rows a moment later (ResizeObserver): the end must hold still
          await new Promise<void>((resolve) => setTimeout(resolve, 150));
          return doc.scrollHeight === height && Math.ceil(window.scrollY + window.innerHeight) >= doc.scrollHeight - 1;
        }),
      { message: 'the page did not stay scrolled to its end', timeout, intervals: [0, 100, 250, 500] },
    )
    .toBe(true);
}

/**
 * Fails when content ends up under the fixed bottom tab bar after scrolling to the very bottom: the layout must pad
 * its content above the bar and the safe area. «Content» is what a person sees: the lowest text, image, icon or
 * form control inside `target` (default `<main>`), not padding boxes. Without a visible tab bar (desktop, tablet
 * layouts without it) or with the bar covered by an open modal sheet the check passes.
 */
export async function expectNotUnderTabBar(page: Page, target: Locator = page.locator('main').last()): Promise<void> {
  const bar = tabBar(page);
  if (!(await bar.isVisible()) || (await target.count()) === 0) return;
  await scrollToBottom(page);
  const barBox = await bar.boundingBox();
  if (!barBox) return;
  // an open modal sheet or dialog covers the bar and makes the page behind it inert: nothing is «under» the bar
  const covered = await bar.evaluate((nav) => {
    const box = nav.getBoundingClientRect();
    const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return !top || !nav.contains(top);
  });
  if (covered) return;
  const lowest = await target.evaluate((root) => {
    // checkVisibility also hides what sits in a skipped subtree (`content-visibility: hidden`), such as the body of
    // a closed <details>: Chrome still reports boxes for it far below the page
    const visible = (el: Element) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true });
    // content inside a box that clips or scrolls (the gradebook grid, a collapsed list) is seen only through
    // that box: its visible bottom is the box's bottom, and rows scrolled out of it are not on screen at all
    const clipBottom = (el: Element, rectBottom: number, rectTop: number): number => {
      let visibleBottom = rectBottom;
      for (let node = el.parentElement; node && node !== document.body && node !== document.documentElement; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (style.overflowX !== 'visible' || style.overflowY !== 'visible') {
          visibleBottom = Math.min(visibleBottom, node.getBoundingClientRect().bottom);
        }
      }
      return visibleBottom > rectTop ? visibleBottom : -Infinity;
    };
    let bottom = -Infinity;
    let what = '';
    const consider = (el: Element, rect: DOMRect, label: string) => {
      if (rect.width <= 0 || rect.height <= 0) return;
      const seen = clipBottom(el, rect.bottom, rect.top);
      if (seen > bottom) {
        bottom = seen;
        what = label;
      }
    };
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node instanceof Element) {
        if (!visible(node)) continue;
        if (node.matches('img, svg, video, canvas, input, select, textarea, button, [role="button"]')) {
          consider(node, node.getBoundingClientRect(), `<${node.tagName.toLowerCase()}> ${(node.getAttribute('aria-label') ?? node.textContent ?? '').trim().slice(0, 40)}`);
        }
      } else if (node.textContent?.trim() && node.parentElement && visible(node.parentElement)) {
        const range = document.createRange();
        range.selectNodeContents(node);
        consider(node.parentElement, range.getBoundingClientRect(), `«${node.textContent.trim().slice(0, 40)}»`);
      }
    }
    return { bottom: Math.round(bottom), what };
  });
  if (!Number.isFinite(lowest.bottom)) return;
  expect(
    lowest.bottom,
    `content ${lowest.what} ends at ${lowest.bottom}px, under the tab bar that starts at ${Math.round(barBox.y)}px`,
  ).toBeLessThanOrEqual(Math.round(barBox.y) + 1);
}

/**
 * Waits until the page has stopped moving: no skeletons or loading regions, the network idle (MSW answers with
 * 100–400 ms delays), fonts loaded and two animation frames passed.
 */
export async function waitForSettled(page: Page, { timeout = 15_000, busy = 'wait' }: { timeout?: number; busy?: 'wait' | 'ignore' } = {}): Promise<void> {
  // networkidle can never come while an SSE stream is open: it is a best-effort wait
  await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => undefined);
  if (busy === 'wait') await expect(page.locator('[aria-busy="true"]'), 'loading placeholders still shown').toHaveCount(0, { timeout });
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
}

/**
 * Full-page screenshot into `test-results/responsive/<project>/<name>.png` (gitignored) and attached to the
 * report. Returns the file path.
 */
export async function snap(page: Page, info: TestInfo, name: string): Promise<string> {
  const dir = join(SNAP_DIR, info.project.name);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${name.replace(/[^\p{L}\p{N}._-]+/gu, '_')}.png`);
  const body = await page.screenshot({ path: file, fullPage: true, animations: 'disabled' });
  await info.attach(name, { body, contentType: 'image/png' });
  return file;
}

export interface A11yOptions {
  /** CSS selectors to check (default: the whole page). */
  include?: string[];
  /** CSS selectors to skip (third-party widgets, known issues tracked elsewhere). */
  exclude?: string[];
  /** axe rule ids to turn off, each with a reason in the caller. */
  disableRules?: string[];
  /** Lowest impact that fails the check (default `serious`: serious and critical fail). */
  minImpact?: 'minor' | 'moderate' | 'serious' | 'critical';
}

const IMPACT_ORDER = ['minor', 'moderate', 'serious', 'critical'] as const;

/** One axe rule broken on the page, with the first offending targets. */
export interface A11yViolation {
  id: string;
  impact: string;
  help: string;
  targets: string[];
}

/**
 * Runs axe (WCAG 2.x A/AA rules) and returns the violations at or above `minImpact` (default `serious`).
 */
export async function auditA11y(page: Page, options: A11yOptions = {}): Promise<A11yViolation[]> {
  let builder = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']);
  for (const selector of options.include ?? []) builder = builder.include(selector);
  for (const selector of options.exclude ?? []) builder = builder.exclude(selector);
  if (options.disableRules?.length) builder = builder.disableRules(options.disableRules);
  const { violations } = await builder.analyze();
  const floor = IMPACT_ORDER.indexOf(options.minImpact ?? 'serious');
  return violations
    .filter((v) => IMPACT_ORDER.indexOf(v.impact ?? 'minor') >= floor)
    .map((v) => ({ id: v.id, impact: v.impact ?? 'minor', help: v.help, targets: v.nodes.slice(0, 3).map((n) => n.target.join(' ')) }));
}

export function formatViolations(violations: readonly A11yViolation[]): string {
  return violations.map((v) => `  ${v.id} (${v.impact}): ${v.help}\n${v.targets.map((t) => `    ${t}`).join('\n')}`).join('\n');
}

/** Like {@link auditA11y}, but fails the test on any violation, listing rule, impact and targets. */
export async function checkA11y(page: Page, options: A11yOptions = {}): Promise<void> {
  const failing = await auditA11y(page, options);
  expect(failing.map((v) => v.id), `accessibility violations:\n${formatViolations(failing)}`).toEqual([]);
}
