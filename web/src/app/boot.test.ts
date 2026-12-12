import { describe, expect, it } from 'vitest';
import { BOOT_DATA_ID, deferBoot, type BootData } from './boot';

const BUILT = `<head>
    <script type="module" crossorigin src="/assets/index-Ab1_c.js"></script>
    <link rel="modulepreload" crossorigin href="/assets/framework-X1.js">
    <link rel="modulepreload" crossorigin href="/assets/lib-Y2.js">
    <link rel="stylesheet" crossorigin href="/assets/index-CnlIwFVg.css">
  <link rel="manifest" href="/manifest.webmanifest"></head>`;

function bootData(html: string): BootData {
  const json = new RegExp(`<script type="application/json" id="${BOOT_DATA_ID}">(.*?)</script>`).exec(html)?.[1];
  return JSON.parse(json ?? 'null') as BootData;
}

describe('deferBoot (збірка index.html)', () => {
  it('замінює вхідний модуль, modulepreload і стилі списком старту: до першого малювання нічого не вантажиться', () => {
    const routes = [{ match: '^/$', modules: ['/assets/HomePage-Z.js'], styles: [] }];
    const html = deferBoot(BUILT, { api: '/api/', routes });

    expect(html).not.toMatch(/<script type="module"|modulepreload|rel="stylesheet"/);
    expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest">');
    expect(bootData(html)).toEqual({
      api: '/api',
      entry: '/assets/index-Ab1_c.js',
      modules: ['/assets/framework-X1.js', '/assets/lib-Y2.js'],
      styles: '/assets/index-CnlIwFVg.css',
      routes,
    });
  });

  it('екранує `<` у списку, щоб рядок не закрив елемент script', () => {
    const html = deferBoot(BUILT, { api: '/api', routes: [{ match: '^/</script>$', modules: [], styles: [] }] });
    expect(html.match(/<\/script>/g)).toHaveLength(1);
    expect(bootData(html).routes[0]?.match).toBe('^/</script>$');
  });

  it('немає вхідного модуля чи стилів — збірка падає, а не мовчки дає сторінку, що не стартує', () => {
    expect(() => deferBoot(BUILT.replace(/<script[^>]*><\/script>/, ''), { api: '/api' })).toThrow(/вхідний модуль/);
    expect(() => deferBoot(BUILT.replace(/<link rel="stylesheet"[^>]*>/, ''), { api: '/api' })).toThrow(/стилі застосунку/);
  });
});
