import { describe, expect, it } from 'vitest';
import { CalendarDays } from 'lucide-react';
import {
  ACTIVE_ROUTES,
  ADMIN_ROLES,
  collectRoutes,
  isNavVisible,
  navFor,
  routeAvailable,
  routeById,
  ROUTES,
  routesFor,
  TEACHER_ROLES,
  type AppRoute,
  type MeProfile,
} from '.';

describe('макети маршрутів', () => {
  it('вхід і його завершення — без оболонки сайту: шапка й підвал не блимають перед переходом', () => {
    const bare = routesFor('bare').map((route) => route.path);
    expect(bare).toEqual(expect.arrayContaining(['/login', '/login/callback']));
    expect(routesFor('public').map((route) => route.path)).not.toContain('/login');
  });

  it('«Сповіщення»: у «Ще» кабінету після «Побажань» і пункт панелі диспетчера поруч із Telegram у групі «Система»', () => {
    const cabinet = routeById('me-notifications');
    expect(cabinet).toMatchObject({ path: '/me/notifications', layout: 'teacher', parent: 'me', roles: ['TEACHER', 'ADMIN'] });
    // DEC-17: окремі вкладки — «Сьогодні» і «Журнал» («Розклад» додає оболонка), решта — у «Ще»
    expect(navFor('teacher').filter((route) => route.nav.tab === 'primary').map((route) => route.id)).toEqual(['me', 'me-journal']);
    // «Моя група» (1-5b) — першою в «Ще», але лише кураторам (nav.when)
    expect(navFor('teacher').filter((route) => route.nav.tab === 'more').map((route) => route.id)).toEqual([
      'curator-home',
      'curator-claims',
      'me-absence-report',
      'me-absences',
      'me-preferences',
      'me-notifications',
      'me-timesheet',
      'me-journal-health',
      'me-classroom',
      'me-ask',
      'me-inbox',
    ]);

    const admin = routeById('admin-notifications');
    expect(admin).toMatchObject({ path: '/admin/notifications', layout: 'admin', roles: ['ADMIN'], nav: { section: 'Система' } });
    const planning = navFor('admin').map((route) => route.id);
    expect(planning.indexOf('admin-notifications')).toBe(planning.indexOf('admin-telegram') + 1);
  });

  it('бічна панель: планування окремо від системного адміністрування', () => {
    const section = (name: string) =>
      navFor('admin')
        .filter((route) => route.nav.section === name && route.nav.sidebar !== false)
        .map((route) => route.nav.sidebarLabel ?? route.nav.label);
    expect(section('Планування')).toEqual([
      'Навантаження',
      'Облік годин',
      'Генерація',
      'Імпорт',
      'Календар',
      'Види періодів',
      'Студенти',
      'Довідники',
    ]);
    expect(section('Система')).toEqual(['Налаштування', 'ШІ', 'Пороги пропусків', 'Рейтинг', 'Google Classroom', 'Telegram', 'Сповіщення', 'Доступи']);
  });

  it('сторінка Telegram — лише з ботом; решта маршрутів від можливостей сервера не залежить', () => {
    const telegram = routeById('admin-telegram')!;
    expect(telegram.feature).toBe('telegram');
    expect(routeAvailable(telegram, { telegram: false })).toBe(false);
    expect(routeAvailable(telegram, { telegram: true })).toBe(true);
    const gated = ACTIVE_ROUTES.filter((route) => !routeAvailable(route, { telegram: false })).map((route) => route.id);
    expect(gated).toEqual(['admin-telegram']);
  });

  it('описи й ключові слова сторінок не обіцяють бота', () => {
    for (const id of ['about', 'me']) {
      const route = routeById(id)!;
      expect([route.description, ...(route.nav?.keywords ?? [])].join(' ')).not.toMatch(/telegram|бот/i);
    }
  });

  it('«Журнал»: вкладка кабінету одразу після «Мого розкладу», журнал групи веде назад до списку', () => {
    expect(routeById('me-journal')).toMatchObject({ path: '/me/journal', layout: 'teacher', parent: 'me', roles: ['TEACHER', 'ADMIN'], nav: { label: 'Журнал', tab: 'primary', header: true } });
    expect(routeById('me-journal-gradebook')).toMatchObject({ path: '/me/journal/:gradebookId', layout: 'teacher', parent: 'me-journal' });
    expect(routeById('me-journal-gradebook')?.nav).toBeUndefined();
  });

  it('журнал групи з панелі диспетчера лишається в панелі й веде назад до «Журналів»', () => {
    expect(routeById('admin-journal-gradebook')).toMatchObject({ path: '/admin/journals/:gradebookId', layout: 'admin', parent: 'admin-journals', roles: ['ADMIN'] });
    expect(routeById('admin-journal-gradebook')?.nav).toBeUndefined();
  });

  it('налаштування журналу й друк: налаштування в кабінеті, друк без оболонки, обидва ведуть назад', () => {
    expect(routeById('me-journal-settings')).toMatchObject({ path: '/me/journal/settings', layout: 'teacher', parent: 'me-journal', roles: ['TEACHER', 'ADMIN'] });
    expect(routeById('me-journal-print')).toMatchObject({ path: '/me/journal/:gradebookId/print', layout: 'bare', parent: 'me-journal-gradebook' });
    expect(routesFor('bare').map((route) => route.path)).toContain('/me/journal/:gradebookId/print');
  });
});

const page = () => Promise.resolve({ default: () => null });
const icon = CalendarDays;

function route(id: string, path: string, extra: Partial<AppRoute> = {}): AppRoute {
  return { id, path, title: id, description: id, layout: 'public', page, ...extra };
}

describe('збирання файлів маршрутів', () => {
  it('реєстр складено з чотирьох файлів розділів, усі id і шляхи унікальні', () => {
    const ids = ACTIVE_ROUTES.map((r) => r.id);
    const paths = ACTIVE_ROUTES.map((r) => r.path);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(paths).size).toBe(paths.length);
    // по одному маршруту з кожного файлу
    expect(ids).toEqual(expect.arrayContaining(['home', 'me', 'me-journal', 'admin']));
  });

  it('файли йдуть за rank, за однакового — за назвою файлу, незалежно від порядку збирача', () => {
    const collected = collectRoutes({
      './b.routes.ts': { rank: 20, routes: [route('b', '/b')] },
      './z.routes.ts': { rank: 10, routes: [route('z', '/z')] },
      './a.routes.ts': { rank: 20, routes: [route('a', '/a')] },
    });
    expect(collected.map((r) => r.id)).toEqual(['z', 'a', 'b']);
  });

  it('повторений id чи шлях у різних файлах — помилка з назвою, а не тиха заміна сторінки', () => {
    expect(() =>
      collectRoutes({
        './a.routes.ts': { rank: 1, routes: [route('x', '/a')] },
        './b.routes.ts': { rank: 2, routes: [route('x', '/b')] },
      }),
    ).toThrow('Маршрут з id «x» оголошено двічі');
    expect(() =>
      collectRoutes({
        './a.routes.ts': { rank: 1, routes: [route('a', '/same')] },
        './b.routes.ts': { rank: 2, routes: [route('b', '/same')] },
      }),
    ).toThrow('Шлях «/same» оголошено двічі');
  });

  it('файл без rank чи routes і невідомий батько — помилка', () => {
    expect(() => collectRoutes({ './bad.routes.ts': { routes: [] } })).toThrow('./bad.routes.ts');
    expect(() => collectRoutes({ './bad.routes.ts': { rank: 1 } })).toThrow('./bad.routes.ts');
    expect(() => collectRoutes({ './a.routes.ts': { rank: 1, routes: [route('child', '/c', { parent: 'ghost' })] } })).toThrow(
      'невідомого батька «ghost»',
    );
  });

  it('кожен батько існує в реєстрі', () => {
    for (const r of ACTIVE_ROUTES) if (r.parent) expect(routeById(r.parent), r.id).toBeDefined();
  });

  it('dev-сторінки не входять у ROUTES, але є в ACTIVE_ROUTES під час розробки', () => {
    expect(ROUTES.some((r) => r.devOnly)).toBe(false);
    expect(ACTIVE_ROUTES.some((r) => r.id === 'kitchen-sink')).toBe(import.meta.env.DEV);
  });

  it('нижні вкладки — лише значення primary чи more; вкладки кабінету студента — «Сьогодні · Оцінки · Пропуски» (DEC-17)', () => {
    for (const r of ACTIVE_ROUTES) if (r.nav?.tab !== undefined) expect(['primary', 'more']).toContain(r.nav.tab);
    expect(navFor('public').filter((r) => r.nav.tab === 'primary').map((r) => r.id)).toEqual(['home', 'changes', 'bells']);
    expect(navFor('student').filter((r) => r.nav.tab === 'primary').map((r) => r.id)).toEqual(['s-today', 's-grades', 's-absences']);
    expect(routesFor('student').every((r) => r.path.startsWith('/s'))).toBe(true);
  });
});

describe('видимість пунктів навігації', () => {
  const curated: MeProfile = { userId: 'u1', username: 't', roles: ['TEACHER'], extensions: { curatedGroups: [{ id: 'g1', code: '4КІ1' }] } };
  const plain: MeProfile = { userId: 'u2', username: 'p', roles: ['TEACHER'] };
  const curatorPage = route('curator', '/me/curator', {
    layout: 'teacher',
    roles: TEACHER_ROLES,
    nav: { label: 'Моя група', icon, order: 1, when: (me) => (me.extensions?.curatedGroups?.length ?? 0) > 0 },
  });
  const adminOnlyItem = route('only-admin', '/me/x', { layout: 'teacher', roles: TEACHER_ROLES, nav: { label: 'x', icon, order: 2, roles: ADMIN_ROLES } });
  const publicItem = route('pub', '/pub', { nav: { label: 'p', icon, order: 1 } });

  it('пункт без обмежень бачать усі, зокрема гість', () => {
    expect(isNavVisible(publicItem, { roles: [] })).toBe(true);
  });

  it('ролі сторінки й ролі пункту: потрібна хоча б одна з кожного списку', () => {
    expect(isNavVisible(adminOnlyItem, { roles: ['TEACHER'] })).toBe(false);
    expect(isNavVisible(adminOnlyItem, { roles: ['ADMIN'] })).toBe(true);
    expect(isNavVisible(curatorPage, { roles: ['STUDENT'], me: curated })).toBe(false);
  });

  it('nav.when: куратор бачить «Мою групу», інший викладач — ні, без профілю — сховано', () => {
    expect(isNavVisible(curatorPage, { roles: ['TEACHER'], me: curated })).toBe(true);
    expect(isNavVisible(curatorPage, { roles: ['TEACHER'], me: plain })).toBe(false);
    expect(isNavVisible(curatorPage, { roles: ['TEACHER'] })).toBe(false);
    expect(isNavVisible(curatorPage, { roles: ['TEACHER'], me: null })).toBe(false);
  });

  it('navFor з контекстом фільтрує за ролями, без контексту віддає всі пункти', () => {
    expect(navFor('teacher').length).toBeGreaterThan(0);
    expect(navFor('teacher', { roles: [] })).toEqual([]);
    // без профілю /api/me пункти з nav.when («Моя група») сховано
    expect(navFor('teacher', { roles: ['TEACHER'] }).map((r) => r.id)).toEqual(navFor('teacher').filter((r) => !r.nav.when).map((r) => r.id));
    expect(navFor('admin', { roles: ['TEACHER'] })).toEqual([]);
    expect(navFor('public', { roles: [] }).map((r) => r.id)).toEqual(navFor('public').map((r) => r.id));
  });
});
