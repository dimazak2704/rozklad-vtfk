import { CalendarDays } from 'lucide-react';
import { describe, expect, it } from 'vitest';
import { ACTIVE_ROUTES, navFor, type AppRoute, type NavContext, type NavRoute } from '@/app/routes';
import type { Role } from '@/api/types';
import { buildTabs, MAX_PRIMARY_TABS, profilePath, type TabLayout } from './tab-model';

const page = () => Promise.resolve({ default: () => null });

function route(id: string, order: number, tab: 'primary' | 'more', extra: Partial<AppRoute> = {}): NavRoute {
  return {
    id,
    path: `/s/${id}`,
    title: id,
    description: '',
    layout: 'student',
    page,
    ...extra,
    nav: { label: id, icon: CalendarDays, order, tab },
  };
}

const ROLE_SETS: Role[][] = [[], ['TEACHER'], ['ADMIN'], ['TEACHER', 'ADMIN'], ['STUDENT']];
const LAYOUTS: TabLayout[] = ['public', 'teacher', 'student', 'admin'];
const CURATOR = { userId: 'u', username: 'krentsin', roles: ['TEACHER'] as Role[], extensions: { curatedGroups: [{ id: 'g', code: '4КІ1' }] } };

describe('нижні вкладки з реєстру', () => {
  it.each(LAYOUTS.flatMap((layout) => ROLE_SETS.flatMap((roles) => [{ layout, roles, me: null }, { layout, roles, me: CURATOR }])))(
    '$layout для [$roles]: щонайбільше чотири окремі вкладки',
    ({ layout, roles, me }) => {
      const ctx: NavContext = { roles, me };
      const { primary } = buildTabs(layout, navFor(layout, ctx));
      expect(primary.length).toBeLessThanOrEqual(MAX_PRIMARY_TABS);
      expect(new Set(primary.map((item) => item.id)).size).toBe(primary.length);
    },
  );

  it('DEC-17: викладач «Сьогодні · Журнал · Розклад», решта кабінету — у «Ще»', () => {
    const tabs = buildTabs('teacher', navFor('teacher', { roles: ['TEACHER'] }));
    expect(tabs.primary.map((item) => item.label)).toEqual(['Сьогодні', 'Журнал', 'Розклад']);
    expect(tabs.primary.map((item) => item.path)).toEqual(['/me', '/me/journal', '/']);
    expect(tabs.more.map((item) => item.label)).toEqual(['Відсутності', 'Побажання', 'Сповіщення', 'Табель', 'Стан журналів', 'Google Classroom', 'Питання', 'Вхідні']);
    expect(tabs.hasMore).toBe(true);
  });

  it('DEC-17: диспетчер «Сьогодні · Заміни · Журнали», у «Ще» — кожен пункт бічної панелі рівно раз', () => {
    const visible = navFor('admin', { roles: ['ADMIN'] });
    const tabs = buildTabs('admin', visible);
    expect(tabs.primary.map((item) => item.label)).toEqual(['Сьогодні', 'Заміни', 'Журнали']);
    const sidebar = visible.filter((item) => item.nav.sidebar !== false).map((item) => item.id);
    expect([...tabs.primary, ...tabs.more].map((item) => item.id).sort()).toEqual([...sidebar].sort());
    expect(tabs.more.find((item) => item.id === 'admin-catalog-groups')).toMatchObject({ label: 'Довідники', activePrefix: '/admin/catalog' });
  });

  it('студент (DEC-17): «Сьогодні · Оцінки · Пропуски · Ще», розклад коледжу — першим у «Ще»', () => {
    const tabs = buildTabs('student', navFor('student', { roles: ['STUDENT'] }));
    expect(tabs.primary.map((item) => item.label)).toEqual(['Сьогодні', 'Оцінки', 'Пропуски']);
    expect(tabs.more[0]).toMatchObject({ id: 'college-schedule', label: 'Розклад', path: '/' });
    expect(tabs.hasMore).toBe(true);
  });

  it('публічний сайт без «Ще»: три вкладки й нічого схованого', () => {
    const tabs = buildTabs('public', navFor('public', { roles: [] }));
    expect(tabs.primary.map((item) => item.label)).toEqual(['Розклад', 'Заміни', 'Дзвінки']);
    expect(tabs.hasMore).toBe(false);
  });

  it('зайві окремі вкладки переходять у «Ще», а не стискають панель', () => {
    const visible = [1, 2, 3, 4, 5, 6].map((n) => route(`p${n}`, n, 'primary'));
    // макет без посилань оболонки: рахуються лише маршрути реєстру
    const tabs = buildTabs('admin', [...visible, route('m1', 0.5, 'more')]);
    expect(tabs.primary.map((item) => item.id)).toEqual(['p1', 'p2', 'p3', 'p4']);
    expect(tabs.more.map((item) => item.id)).toEqual(['p5', 'p6', 'm1']);
  });

  it('без жодної вкладки кабінету немає ні посилань оболонки, ні «Ще»', () => {
    expect(buildTabs('teacher', [])).toEqual({ primary: [], more: [], hasMore: false });
  });
});

describe('profilePath', () => {
  const staffProfile = { path: '/me/profile', roles: ['TEACHER', 'ADMIN'] as Role[] };
  const studentProfile = { path: '/s/profile', roles: ['STUDENT'] as Role[] };

  it('немає сторінки в реєстрі — немає пункту', () => {
    expect(profilePath([], ['TEACHER'])).toBeNull();
    expect(profilePath([staffProfile], ['STUDENT'])).toBeNull();
  });

  it('персонал — /me/profile, студент — /s/profile (DEC-06)', () => {
    expect(profilePath([staffProfile, studentProfile], ['ADMIN'])).toBe('/me/profile');
    expect(profilePath([staffProfile, studentProfile], ['STUDENT'])).toBe('/s/profile');
  });

  it('гість і сервіс профілю не мають; чужа роль сторінки — теж ні', () => {
    expect(profilePath([staffProfile], [])).toBeNull();
    expect(profilePath([staffProfile], ['SERVICE'])).toBeNull();
    expect(profilePath([{ path: '/me/profile', roles: ['ADMIN'] }], ['TEACHER'])).toBeNull();
  });
});

describe('підписи нижніх вкладок', () => {
  // ≈ 90 px на 360 px: довша назва обрізається («Звіт про проп…»), тож такій сторінці потрібен `tabLabel`;
  // 13 літер («Розпорядження») — ще вміщається, широкі «ж», «ш» на межі, тому «Стан журналів» має свій
  const MAX_TAB_LABEL = 13;
  it.each(ACTIVE_ROUTES.filter((r) => r.nav?.tab).map((r) => ({ id: r.id, label: r.nav!.tabLabel ?? r.nav!.label })))(
    '$id: «$label» вміщається на вкладці',
    ({ label }) => {
      expect(label.length).toBeLessThanOrEqual(MAX_TAB_LABEL);
    },
  );
});
