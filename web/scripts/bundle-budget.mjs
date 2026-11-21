#!/usr/bin/env node
/**
 * Бюджет коду, який браузер вантажить до першої сторінки (docs/diploma/PERFORMANCE.md).
 *
 *   node scripts/bundle-budget.mjs [dist]       — після `npm run build`; ненульовий код, якщо бюджет перевищено
 *
 * «Оболонка» = скрипти й стилі, які index.html вантажить сам (<script src>, <link rel=modulepreload|stylesheet>).
 * Розмір рахуємо в gzip (рівень 6, як у nginx). Частину коду сторінки браузер вантажить уже після оболонки,
 * тож кожен кілобайт тут — затримка першої сторінки на телефоні. Бюджет не піднімають, щоб пройти перевірку:
 * шукають, що зайве потрапило в оболонку (diploma ROADMAP §4.3, AGENTS.md «Performance budgets»).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

/**
 * Межі для оболонки. Виміряно (1f-3, 2026-11-21): до — 342 КБ gzip у 16 файлах (zod, react-hook-form,
 * react-day-picker і date-fns в оболонці); після sideEffects, лінивого вікна пароля і файла vendor — 253 КБ у 41 файлі.
 * Межа — виміряне значення з невеликим запасом на зростання оболонки, а не «скільки вийде».
 */
export const SHELL_BUDGET = {
  /** скрипти оболонки, КБ gzip */
  jsKb: 265,
  /** стилі оболонки, КБ gzip */
  cssKb: 35,
  /** окремих файлів скриптів: на HTTP/1.1 (стенд без TLS) браузер тримає лише 6 з'єднань на адресу */
  jsFiles: 45,
};

/** Пакети, яким не місце в оболонці: їх потребують лише окремі сторінки. */
export const SHELL_FORBIDDEN = ['zod', 'react-hook-form', 'react-day-picker', 'recharts', '@dnd-kit', 'date-fns'];

/** Адреси скриптів і стилів, які вантажить index.html (порядок як у файлі). */
export function shellAssets(html) {
  const assets = [];
  const tag = /<(script|link)\b([^>]*)>/g;
  for (const [, kind, attrs] of html.matchAll(tag)) {
    const url = /\b(?:src|href)="([^"]+)"/.exec(attrs)?.[1];
    if (!url || !url.startsWith('/assets/')) continue;
    if (kind === 'script' && /\.m?js$/.test(url)) assets.push({ url, type: 'js' });
    if (kind === 'link' && /rel="modulepreload"/.test(attrs)) assets.push({ url, type: 'js' });
    if (kind === 'link' && /rel="stylesheet"/.test(attrs) && url.endsWith('.css')) assets.push({ url, type: 'css' });
  }
  return [...new Map(assets.map((asset) => [asset.url, asset])).values()];
}

/** Пакети node_modules, з яких складено файл (за картою коду поруч із ним). */
export function packagesOf(sourceMap) {
  const packages = new Set();
  for (const source of sourceMap.sources ?? []) {
    const match = /node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(source);
    if (match) packages.add(match[1]);
  }
  return packages;
}

/** Перевіряє оболонку: розміри, кількість файлів і заборонені пакети. Повертає звіт і список порушень. */
export function checkShell(dist, budget = SHELL_BUDGET, forbidden = SHELL_FORBIDDEN) {
  const html = readFileSync(resolve(dist, 'index.html'), 'utf8');
  const files = shellAssets(html).map((asset) => {
    const bytes = readFileSync(resolve(dist, `.${asset.url}`));
    let packages = new Set();
    try {
      packages = packagesOf(JSON.parse(readFileSync(resolve(dist, `.${asset.url}.map`), 'utf8')));
    } catch {
      // без карти коду (інша збірка) лишаємо тільки розміри
    }
    return { ...asset, gzipKb: gzipSync(bytes, { level: 6 }).length / 1024, packages };
  });
  const js = files.filter((file) => file.type === 'js');
  const css = files.filter((file) => file.type === 'css');
  const report = {
    jsKb: Math.round(js.reduce((sum, file) => sum + file.gzipKb, 0) * 10) / 10,
    cssKb: Math.round(css.reduce((sum, file) => sum + file.gzipKb, 0) * 10) / 10,
    jsFiles: js.length,
    largest: [...js].sort((a, b) => b.gzipKb - a.gzipKb).slice(0, 5).map((file) => `${file.url} ${file.gzipKb.toFixed(1)} KB`),
  };
  const problems = [];
  if (report.jsKb > budget.jsKb) problems.push(`скрипти оболонки ${report.jsKb} КБ gzip > ${budget.jsKb} КБ`);
  if (report.cssKb > budget.cssKb) problems.push(`стилі оболонки ${report.cssKb} КБ gzip > ${budget.cssKb} КБ`);
  if (report.jsFiles > budget.jsFiles) problems.push(`файлів скриптів в оболонці ${report.jsFiles} > ${budget.jsFiles}`);
  for (const file of js) {
    for (const name of forbidden) {
      if (file.packages.has(name)) problems.push(`пакет ${name} потрапив в оболонку (${file.url})`);
    }
  }
  return { report, problems };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dist = resolve(process.argv[2] ?? 'dist');
  const { report, problems } = checkShell(dist);
  console.log(`оболонка: ${report.jsKb} КБ скриптів у ${report.jsFiles} файлах, ${report.cssKb} КБ стилів (gzip)`);
  for (const line of report.largest) console.log(`  ${line}`);
  if (problems.length) {
    for (const problem of problems) console.error(`✗ ${problem}`);
    process.exit(1);
  }
}
