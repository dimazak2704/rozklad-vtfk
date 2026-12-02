import { describe, expect, it } from 'vitest';
import { BOOT_PAGES, pathPattern } from './boot-routes';
import { routesFor } from './routes';

/** Файли публічних сторінок (ключі — від кореня проєкту: /src/pages/public/HomePage.tsx). */
const PAGE_FILES = Object.keys(import.meta.glob('/src/pages/public/*.tsx'));

describe('сторінки старту (BOOT_PAGES)', () => {
  it('кожна — публічний маршрут реєстру з наявним файлом сторінки', () => {
    const publicPaths = routesFor('public').map((route) => route.path);
    for (const { path, page } of BOOT_PAGES) {
      expect(publicPaths).toContain(path);
      expect(PAGE_FILES).toContain(`/${page}`);
    }
  });

  it('шаблон шляху збігається з адресою сторінки, а з іншими — ні', () => {
    const group = new RegExp(pathPattern('/g/:code'));
    expect(group.test('/g/3%D0%9A%D0%861')).toBe(true);
    expect(group.test('/g/4KI1/')).toBe(true);
    expect(group.test('/g/')).toBe(false);
    expect(group.test('/g/4KI1/extra')).toBe(false);
    expect(new RegExp(pathPattern('/')).test('/')).toBe(true);
    expect(new RegExp(pathPattern('/')).test('/changes')).toBe(false);
    expect(new RegExp(pathPattern('/changes')).test('/changes/')).toBe(true);
  });

  it('незвичний шаблон (зірочка, необовʼязковий сегмент) — помилка, а не неправильний вираз', () => {
    expect(() => pathPattern('/admin/*')).toThrow(/Непідтримуваний/);
  });
});
