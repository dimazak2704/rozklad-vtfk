// @vitest-environment node
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { bootRoutes, checkShell, packagesOf, shellAssets } from './bundle-budget.mjs';

const dirs = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Мінімальна збірка: index.html і файли assets/ з картами коду. */
function dist(files, html) {
  const dir = mkdtempSync(join(tmpdir(), 'bundle-budget-'));
  dirs.push(dir);
  mkdirSync(join(dir, 'assets'));
  for (const [name, { body, sources }] of Object.entries(files)) {
    writeFileSync(join(dir, 'assets', name), body);
    if (sources) writeFileSync(join(dir, 'assets', `${name}.map`), JSON.stringify({ version: 3, sources }));
  }
  writeFileSync(join(dir, 'index.html'), html);
  return dir;
}

const HTML = `<!doctype html><html><head>
<script type="module" crossorigin src="/assets/index-a.js"></script>
<link rel="modulepreload" crossorigin href="/assets/vendor-b.js">
<link rel="modulepreload" crossorigin href="/assets/vendor-b.js">
<link rel="stylesheet" crossorigin href="/assets/index-c.css">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="icon" href="/favicon.svg">
<script id="vite-plugin-pwa:register-sw" src="/registerSW.js" defer></script>
</head></html>`;

describe('shellAssets', () => {
  it('бере скрипти, modulepreload і стилі з /assets/ без повторів; маніфест, іконку й реєстрацію SW — ні', () => {
    expect(shellAssets(HTML)).toEqual([
      { url: '/assets/index-a.js', type: 'js' },
      { url: '/assets/vendor-b.js', type: 'js' },
      { url: '/assets/index-c.css', type: 'css' },
    ]);
  });
});

describe('shellAssets: список старту', () => {
  it('index.html без тегів коду (src/app/boot.ts): вхідний модуль, modulepreload і стилі — зі списку #rozklad-boot', () => {
    const data = { api: '/api', entry: '/assets/index-a.js', modules: ['/assets/framework-b.js'], styles: '/assets/index-c.css', routes: [] };
    const html = `<!doctype html><html><head>
<link rel="icon" href="/favicon.svg">
<script type="application/json" id="rozklad-boot">${JSON.stringify(data)}</script>
</head></html>`;
    expect(shellAssets(html)).toEqual([
      { url: '/assets/index-a.js', type: 'js' },
      { url: '/assets/framework-b.js', type: 'js' },
      { url: '/assets/index-c.css', type: 'css' },
    ]);
  });
});

describe('bootRoutes', () => {
  it('код і стилі кожного маршруту старту; без списку старту — порожньо', () => {
    const data = { entry: '/assets/index-a.js', modules: [], styles: '/assets/index-c.css', routes: [{ match: '^/$', modules: ['/assets/public-d.js'], styles: ['/assets/page-e.css'] }] };
    const html = `<script type="application/json" id="rozklad-boot">${JSON.stringify(data)}</script>`;
    expect(bootRoutes(html)).toEqual([
      { match: '^/$', assets: [{ url: '/assets/public-d.js', type: 'js' }, { url: '/assets/page-e.css', type: 'css' }] },
    ]);
    expect(bootRoutes(HTML)).toEqual([]);
  });
});

describe('packagesOf', () => {
  it('назви пакетів з карти коду, зокрема з областю (@scope/name)', () => {
    const sources = ['../../node_modules/react-dom/cjs/x.js', '../../node_modules/@tanstack/query-core/a.js', '../../src/main.tsx'];
    expect([...packagesOf({ sources })].sort()).toEqual(['@tanstack/query-core', 'react-dom']);
  });
});

describe('checkShell', () => {
  const small = { body: 'export const a = 1;', sources: ['../../node_modules/react/index.js'] };

  it('скриптів оболонки не знайдено — порушення, а не порожній звіт, що мовчки проходить', () => {
    const dir = dist({}, '<!doctype html><html><head></head></html>');
    const { problems } = checkShell(dir, { jsKb: 10, cssKb: 10, jsFiles: 5 });
    expect(problems).toEqual([expect.stringContaining('не знайдено скриптів оболонки')]);
  });

  it('до оболонки додає найважчий маршрут старту, без файлів, які оболонка вже вантажить', () => {
    const heavy = { body: randomBytes(4096).toString('hex') };
    const data = {
      entry: '/assets/index-a.js',
      modules: ['/assets/framework-b.js'],
      styles: '/assets/index-c.css',
      routes: [
        { match: '^/$', modules: ['/assets/public-d.js', '/assets/framework-b.js'], styles: [] },
        { match: '^/about/?$', modules: ['/assets/about-e.js', '/assets/public-d.js'], styles: [] },
      ],
    };
    const html = `<script type="application/json" id="rozklad-boot">${JSON.stringify(data)}</script>`;
    const dir = dist({ 'index-a.js': small, 'framework-b.js': small, 'index-c.css': { body: 'a{}' }, 'public-d.js': small, 'about-e.js': heavy }, html);
    const { report } = checkShell(dir, { jsKb: 100, cssKb: 10, jsFiles: 5 });
    expect(report.route).toBe('^/about/?$');
    expect(report.jsFiles).toBe(4);
  });

  it('у межах бюджету — без порушень, зі звітом розмірів', () => {
    const dir = dist({ 'index-a.js': small, 'vendor-b.js': small, 'index-c.css': { body: 'a{}' } }, HTML);
    const { report, problems } = checkShell(dir, { jsKb: 10, cssKb: 10, jsFiles: 5 });
    expect(problems).toEqual([]);
    expect(report.jsFiles).toBe(2);
    expect(report.jsKb).toBeGreaterThan(0);
  });

  it('завеликі скрипти, забагато файлів і заборонений пакет — кожне окремим порушенням', () => {
    // випадкові байти gzip не стискає: файл ≈ 4 КБ і в gzip
    const noise = randomBytes(3000).toString('base64');
    const dir = dist(
      {
        'index-a.js': { body: noise, sources: ['../../node_modules/zod/v4/core.js'] },
        'vendor-b.js': small,
        'index-c.css': { body: 'a{}' },
      },
      HTML,
    );
    const { problems } = checkShell(dir, { jsKb: 1, cssKb: 10, jsFiles: 1 }, ['zod']);
    expect(problems).toHaveLength(3);
    expect(problems.join('\n')).toMatch(/скрипти оболонки/);
    expect(problems.join('\n')).toMatch(/файлів скриптів/);
    expect(problems.join('\n')).toMatch(/пакет zod/);
  });

  it('файл без карти коду — рахуємо розмір, пакети не перевіряємо', () => {
    const dir = dist({ 'index-a.js': { body: 'x' }, 'vendor-b.js': { body: 'y' }, 'index-c.css': { body: 'a{}' } }, HTML);
    expect(checkShell(dir, { jsKb: 10, cssKb: 10, jsFiles: 5 }, ['zod']).problems).toEqual([]);
  });

  it('немає index.html — помилка, а не тихий успіх', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bundle-budget-'));
    dirs.push(dir);
    expect(() => checkShell(dir)).toThrow();
  });
});
