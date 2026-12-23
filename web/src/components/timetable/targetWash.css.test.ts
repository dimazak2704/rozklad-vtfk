// @vitest-environment node
/**
 * Тонування цілі переходу в motion.css: лише для тих, хто рух не вимикав, під текстом і лише прозорістю.
 * Файл читаємо як текст (див. styles/motion.test.ts): у jsdom-середовищі CSS порожній.
 */
import { describe, expect, it } from 'vitest';
import { WASH_MS } from './targetWash';

const fsModule = 'node:fs';
const { readFileSync } = (await import(/* @vite-ignore */ fsModule)) as { readFileSync: (path: URL, encoding: 'utf8') => string };

describe('motion.css: тонування цілі', () => {
  const css = readFileSync(new URL('../../styles/motion.css', import.meta.url), 'utf8');
  const gated = (() => {
    const start = css.indexOf('@media (prefers-reduced-motion: no-preference)');
    let depth = 0;
    for (let i = css.indexOf('{', start); i < css.length; i += 1) {
      if (css[i] === '{') depth += 1;
      if (css[i] === '}') depth -= 1;
      if (depth === 0) return css.slice(start, i + 1);
    }
    return '';
  })();

  it('лише для тих, хто рух не вимикав, і згасає за 450–650 мс', () => {
    expect(css.match(/animation:\s*target-wash\b/g)).toHaveLength(1);
    expect(gated).toMatch(new RegExp(`\\[data-wash\\]::after\\s*\\{[^}]*animation:\\s*target-wash ${WASH_MS}ms`));
    expect(WASH_MS).toBeGreaterThanOrEqual(450);
    expect(WASH_MS).toBeLessThanOrEqual(650);
  });

  it('лежить під текстом (z-index −1 в ізольованій цілі) і рухає лише прозорість', () => {
    expect(gated).toMatch(/\[data-wash\]\s*\{\s*isolation:\s*isolate;/);
    expect(gated).toMatch(/\[data-wash\]::after\s*\{[^}]*z-index:\s*-1;/);
    const keyframes = css.slice(css.indexOf('@keyframes target-wash'));
    const body = keyframes.slice(0, keyframes.indexOf('}\n}') + 3);
    expect([...new Set([...body.matchAll(/^\s*([a-z-]+):/gm)].map((m) => m[1]))]).toEqual(['opacity']);
  });
});
