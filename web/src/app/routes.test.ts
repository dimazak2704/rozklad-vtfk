import { describe, expect, it } from 'vitest';
import { navFor, OFFICE_ROLES, routeAvailable, routeById, ROUTES, routesFor, TEACHER_ROLES } from './routes';

describe('макети маршрутів', () => {
  it('вхід і його завершення — без оболонки сайту: шапка й підвал не блимають перед переходом', () => {
    const bare = routesFor('bare').map((route) => route.path);
    expect(bare).toEqual(expect.arrayContaining(['/login', '/login/callback']));
    expect(routesFor('public').map((route) => route.path)).not.toContain('/login');
  });

  it('«Сповіщення»: вкладка кабінету після «Побажань» і пункт панелі диспетчера поруч із Telegram у групі «Система»', () => {
    const cabinet = routeById('me-notifications');
    expect(cabinet).toMatchObject({ path: '/me/notifications', layout: 'teacher', parent: 'me', roles: ['TEACHER', 'ADMIN', 'DISPATCHER'] });
    expect(navFor('teacher').filter((route) => route.nav.tab).map((route) => route.id)).toEqual([
      'me',
      'me-absences',
      'me-preferences',
      'me-notifications',
    ]);

    const admin = routeById('admin-notifications');
    expect(admin).toMatchObject({ path: '/admin/notifications', layout: 'admin', roles: ['ADMIN', 'DISPATCHER'], nav: { section: 'Система' } });
    const planning = navFor('admin').map((route) => route.id);
    expect(planning.indexOf('admin-notifications')).toBe(planning.indexOf('admin-telegram') + 1);
  });

  it('бічна панель: планування окремо від системного адміністрування', () => {
    const section = (name: string) =>
      navFor('admin')
        .filter((route) => route.nav.section === name && route.nav.sidebar !== false)
        .map((route) => route.nav.sidebarLabel ?? route.nav.label);
    expect(section('Планування')).toEqual(['Навантаження', 'Облік годин', 'Генерація', 'Імпорт', 'Календар', 'Види періодів', 'Довідники']);
    expect(section('Система')).toEqual(['Налаштування', 'Telegram', 'Сповіщення', 'Доступи']);
  });

  it('сторінка Telegram — лише з ботом; решта маршрутів від можливостей сервера не залежить', () => {
    const telegram = routeById('admin-telegram')!;
    expect(telegram.feature).toBe('telegram');
    expect(routeAvailable(telegram, { telegram: false })).toBe(false);
    expect(routeAvailable(telegram, { telegram: true })).toBe(true);
    const gated = routesFor('admin')
      .concat(routesFor('public'), routesFor('teacher'))
      .filter((route) => !routeAvailable(route, { telegram: false }))
      .map((route) => route.id);
    expect(gated).toEqual(['admin-telegram']);
  });

  it('описи й ключові слова сторінок не обіцяють бота', () => {
    for (const id of ['about', 'me']) {
      const route = routeById(id)!;
      expect([route.description, ...(route.nav?.keywords ?? [])].join(' ')).not.toMatch(/telegram|бот/i);
    }
  });
});

describe('ролі маршрутів', () => {
  it('кожна сторінка панелі, системні теж, відкрита ADMIN і DISPATCHER; викладачеві — ні', () => {
    const admin = ROUTES.filter((route) => route.layout === 'admin');
    expect(admin.length).toBeGreaterThan(0);
    for (const route of admin) {
      expect(route.roles, route.id).toEqual(OFFICE_ROLES);
      expect(route.roles, route.id).not.toContain('TEACHER');
    }
    for (const id of ['admin-settings', 'admin-telegram', 'admin-notifications', 'admin-access']) {
      expect(routeById(id)?.roles, id).toEqual(['ADMIN', 'DISPATCHER']);
    }
  });

  it('кабінет — викладачеві, адміністраторові й диспетчерові', () => {
    const teacher = ROUTES.filter((route) => route.layout === 'teacher');
    expect(teacher.length).toBeGreaterThan(0);
    for (const route of teacher) expect(route.roles, route.id).toEqual(TEACHER_ROLES);
    expect(TEACHER_ROLES).toEqual(expect.arrayContaining(['TEACHER', 'ADMIN', 'DISPATCHER']));
  });
});
