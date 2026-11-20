import { expect, test } from '@playwright/test';
import { validateRows, type ResponsivePage } from './responsive/model';
import { expectNoHorizontalOverflow, expectNotUnderTabBar, measureOverflow, scrollToBottom } from './support/layout';

/**
 * Self-tests of the viewport-matrix helpers on static markup (no app, no mocks): a check that never fails proves
 * nothing, so each helper is shown to catch the problem it is for and to let the allowed layouts pass.
 */
/**
 * Static page at a 360 px layout viewport. The meta tag matters on the phone projects: mobile Chrome without it lays
 * the page out at 980 px, and nothing would overflow.
 */
const fixture = (body: string) => `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">${body}`;

test.describe('layout helpers', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
  });

  test('overflow: names the element that sticks out', async ({ page }) => {
    await page.setContent(fixture('<main><p>fits</p><div id="wide" class="banner" style="width:520px">too wide</div></main>'));
    const report = await measureOverflow(page);
    expect(report.overflow).toBeGreaterThan(0);
    expect(report.offenders).toHaveLength(1);
    expect(report.offenders[0]).toMatchObject({ selector: expect.stringContaining('div#wide.banner'), text: 'too wide' });
    await expect(expectNoHorizontalOverflow(page)).rejects.toThrow(/horizontal overflow of the page at 360px[\s\S]*div#wide\.banner/);
  });

  test('overflow: a scroller that scrolls on purpose and visually hidden text pass', async ({ page }) => {
    await page.setContent(fixture(`
      <main>
        <div style="overflow-x:auto"><table style="width:900px"><tr><td>grid</td></tr></table></div>
        <span style="position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap">${'long screen-reader label '.repeat(20)}</span>
      </main>`));
    await expectNoHorizontalOverflow(page);
  });

  test('overflow: checks inside an opened sheet', async ({ page }) => {
    await page.setContent(fixture(`
      <div role="dialog" style="width:300px;overflow:hidden"><div style="width:420px">long row</div></div>`));
    const sheet = page.getByRole('dialog');
    await expect(expectNoHorizontalOverflow(page, sheet)).rejects.toThrow(/sheet at 360px/);
  });

  const withTabBar = (bodyPadding: number) => fixture(`
    <body style="margin:0;padding-bottom:${bodyPadding}px">
      <main><div style="height:900px"></div><p style="margin:0">last line</p></main>
      <nav aria-label="Основні розділи" style="position:fixed;left:0;right:0;bottom:0;height:60px;background:#fff">tabs</nav>
    </body>`);

  test('tab bar: content hidden under it fails, padded content passes', async ({ page }) => {
    await page.setContent(withTabBar(0));
    await expect(expectNotUnderTabBar(page)).rejects.toThrow(/«last line» ends at \d+px, under the tab bar/);
    await page.setContent(withTabBar(72));
    await expectNotUnderTabBar(page);
  });

  test('tab bar: a page that resets its scroll after the first jump is still checked at its end', async ({ page }) => {
    // як роутер, що повертає прокрутку нагору після заміни адреси: перший стрибок униз скасовується
    await page.setContent(withTabBar(0) + `<script>
      let reset = false;
      addEventListener('scroll', () => { if (!reset && scrollY > 0) { reset = true; setTimeout(() => scrollTo(0, 0), 0); } });
    </script>`);
    await expect(expectNotUnderTabBar(page)).rejects.toThrow(/«last line» ends at \d+px, under the tab bar/);
    await scrollToBottom(page);
    expect(await page.evaluate(() => Math.ceil(scrollY + innerHeight) >= document.documentElement.scrollHeight - 1)).toBe(true);
  });

  test('scroll to bottom: a page that never stays at its end fails with a reason', async ({ page }) => {
    await page.setContent(fixture(`<div style="height:2000px"></div><script>
      addEventListener('scroll', () => setTimeout(() => scrollTo(0, 0), 0));
    </script>`));
    await expect(scrollToBottom(page, 1_500)).rejects.toThrow(/did not stay scrolled to its end/);
  });

  test('tab bar: rows scrolled inside a box that ends above the bar are not «under» it', async ({ page }) => {
    await page.setContent(
      fixture(`
      <body style="margin:0;padding-bottom:72px">
        <main><div style="height:300px;overflow:auto"><div style="height:2000px"></div><p>row 60</p></div></main>
        <nav aria-label="Основні розділи" style="position:fixed;left:0;right:0;bottom:0;height:60px;background:#fff">tabs</nav>
      </body>`),
    );
    await expectNotUnderTabBar(page);
  });

  test('tab bar: a scroller that itself runs under the bar fails', async ({ page }) => {
    await page.setContent(
      fixture(`
      <body style="margin:0">
        <main><div style="height:640px;overflow:auto"><div style="height:600px"></div><p style="margin:0">last row</p><div style="height:900px"></div></div></main>
        <nav aria-label="Основні розділи" style="position:fixed;left:0;right:0;bottom:0;height:60px;background:#fff">tabs</nav>
      </body>`),
    );
    await expect(expectNotUnderTabBar(page)).rejects.toThrow(/«last row» ends at \d+px, under the tab bar that starts at 580px/);
  });

  test('tab bar: the body of a closed <details> is not content', async ({ page }) => {
    await page.setContent(
      fixture(`
      <body style="margin:0;padding-bottom:72px">
        <main><p>top</p><details><summary>Минулі</summary><div style="height:3000px"></div><p>hidden row</p></details></main>
        <nav aria-label="Основні розділи" style="position:fixed;left:0;right:0;bottom:0;height:60px;background:#fff">tabs</nav>
      </body>`),
    );
    await expectNotUnderTabBar(page);
  });

  test('tab bar: covered by an open modal sheet, the page behind is not checked', async ({ page }) => {
    await page.setContent(
      withTabBar(0).replace(
        '</body>',
        '<div role="dialog" aria-modal="true" style="position:fixed;inset:0;z-index:10;background:#0008">sheet</div></body>',
      ),
    );
    await expectNotUnderTabBar(page);
  });

  test('tab bar: no bar on the page, nothing to check', async ({ page }) => {
    await page.setContent(fixture('<main><p>desktop</p></main>'));
    await expectNotUnderTabBar(page);
  });
});

test.describe('page list validation', () => {
  const row = (extra: Partial<ResponsivePage>): ResponsivePage => ({ path: '/x', role: 'guest', heading: 'X', ...extra });

  test('a valid list has no problems', () => {
    expect(validateRows([row({}), row({ path: '/y', fixme: { projects: ['phone-360'], reason: 'M-01: table' } })])).toEqual([]);
  });

  test('bad rows are reported by name', () => {
    expect(
      validateRows([
        row({ path: 'x', name: 'relative' }),
        row({ name: 'dup' }),
        row({ name: 'dup', path: '/z' }),
        row({ name: 'empty', heading: '' }),
        row({ name: 'fixme', fixme: { projects: ['phone-999' as 'phone-360'], reason: ' ' } }),
      ]),
    ).toEqual([
      'relative: path must start with «/»',
      'dup: duplicate name, set `name`',
      'empty: heading is empty',
      'fixme: unknown project «phone-999» in fixme',
      'fixme: fixme needs a reason',
    ]);
  });
});
