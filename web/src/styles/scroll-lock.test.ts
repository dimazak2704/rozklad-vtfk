// @vitest-environment node
import { describe, expect, it } from 'vitest';

// Читаємо файл як текст (див. interaction.test.ts): у jsdom-середовищі CSS-модулі порожні.
const fsModule = 'node:fs';
const { readFileSync } = (await import(/* @vite-ignore */ fsModule)) as { readFileSync: (path: URL, encoding: 'utf8') => string };
const css = readFileSync(new URL('./base.css', import.meta.url), 'utf8');

/** Вміст першого блоку `@layer base { … }` з урахуванням вкладених дужок. */
function baseLayer(source: string): string {
  const open = source.indexOf('{', source.indexOf('@layer base'));
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    if (source[i] === '}') depth -= 1;
    if (depth === 0) return source.slice(open + 1, i);
  }
  return '';
}

describe('base.css: блокування прокрутки не зсуває сторінку', () => {
  const layer = baseLayer(css);

  it('місце під смугу прокрутки тримає scrollbar-gutter', () => {
    expect(layer).toMatch(/:root\s*\{[^}]*scrollbar-gutter:\s*stable;/);
  });

  it('компенсацію бібліотеки (margin-right на body) знято важливим правилом у шарі — інакше вона подвоюється', () => {
    // у шарі: важливе правило шару перемагає неперешарований !important від react-remove-scroll-bar
    expect(layer).toMatch(/body\[data-scroll-locked\]\s*\{\s*margin-right:\s*0\s*!important;\s*\}/);
  });
});
