import { describe, expect, it } from 'vitest';
import { navFor, routeById, routesFor } from './routes';

describe('макети маршрутів', () => {
  it('вхід і його завершення — без оболонки сайту: шапка й підвал не блимають перед переходом', () => {
    const bare = routesFor('bare').map((route) => route.path);
    expect(bare).toEqual(expect.arrayContaining(['/login', '/login/callback']));
    expect(routesFor('public').map((route) => route.path)).not.toContain('/login');
  });

  it('«Сповіщення»: вкладка кабінету після «Побажань» і пункт панелі диспетчера поруч із Telegram', () => {
    const cabinet = routeById('me-notifications');
    expect(cabinet).toMatchObject({ path: '/me/notifications', layout: 'teacher', parent: 'me', roles: ['TEACHER', 'ADMIN'] });
    expect(navFor('teacher').filter((route) => route.nav.tab).map((route) => route.id)).toEqual([
      'me',
      'me-journal',
      'me-absences',
      'me-preferences',
      'me-notifications',
    ]);

    const admin = routeById('admin-notifications');
    expect(admin).toMatchObject({ path: '/admin/notifications', layout: 'admin', roles: ['ADMIN'], nav: { section: 'Планування' } });
    const planning = navFor('admin').map((route) => route.id);
    expect(planning.indexOf('admin-notifications')).toBe(planning.indexOf('admin-telegram') + 1);
  });

  it('«Журнал»: вкладка кабінету одразу після «Мого розкладу», журнал групи веде назад до списку', () => {
    expect(routeById('me-journal')).toMatchObject({ path: '/me/journal', layout: 'teacher', parent: 'me', roles: ['TEACHER', 'ADMIN'], nav: { label: 'Журнал', tab: true, header: true } });
    expect(routeById('me-journal-gradebook')).toMatchObject({ path: '/me/journal/:gradebookId', layout: 'teacher', parent: 'me-journal' });
    expect(routeById('me-journal-gradebook')?.nav).toBeUndefined();
  });

  it('налаштування журналу й друк: налаштування в кабінеті, друк без оболонки, обидва ведуть назад', () => {
    expect(routeById('me-journal-settings')).toMatchObject({ path: '/me/journal/settings', layout: 'teacher', parent: 'me-journal', roles: ['TEACHER', 'ADMIN'] });
    expect(routeById('me-journal-print')).toMatchObject({ path: '/me/journal/:gradebookId/print', layout: 'bare', parent: 'me-journal-gradebook' });
    expect(routesFor('bare').map((route) => route.path)).toContain('/me/journal/:gradebookId/print');
  });
});
