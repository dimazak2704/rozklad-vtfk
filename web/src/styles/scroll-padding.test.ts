// @vitest-environment node
import { describe, expect, it } from 'vitest';

// Читаємо файл як текст (див. interaction.test.ts): у jsdom-середовищі CSS-модулі порожні.
const fsModule = 'node:fs';
const { readFileSync } = (await import(/* @vite-ignore */ fsModule)) as { readFileSync: (path: URL, encoding: 'utf8') => string };
const css = readFileSync(new URL('./base.css', import.meta.url), 'utf8');

describe('base.css: фокус не ховається під шапку й нижні вкладки', () => {
  it('згори прокрутка лишає місце під липку шапку', () => {
    expect(css).toMatch(/:root\s*\{[^}]*scroll-padding-block-start:\s*calc\(var\(--header-height\)/);
  });

  it('вужче за 1024 px, коли є нижні вкладки, знизу резервується їхня висота з безпечною зоною', () => {
    // та сама межа, що lg:hidden у BottomTabBar
    expect(css).toMatch(
      /@media \(width < 64rem\)\s*\{\s*:root:has\(\[data-bottom-tabbar\]\)\s*\{\s*scroll-padding-block-end:\s*calc\(var\(--tabbar-height\) \+ env\(safe-area-inset-bottom\)/,
    );
  });
});
