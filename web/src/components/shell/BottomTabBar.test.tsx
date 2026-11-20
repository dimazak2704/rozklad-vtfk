import { screen, within } from '@testing-library/react';
import { CalendarDays, GraduationCap, NotebookTabs, UserRound } from 'lucide-react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Routes from '@/app/routes';
import type { AppRoute, NavContext } from '@/app/routes';
import { renderWithProviders } from '@/test/render';
import { BottomTabBar } from './BottomTabBar';

const state = vi.hoisted(() => {
  const initial: { ctx: NavContext } = { ctx: { roles: [] } };
  return initial;
});
vi.mock('@/app/useNavContext', () => ({ useNavContext: () => state.ctx }));

const page = () => Promise.resolve({ default: () => null });

/** Кабінет студента, якого ще немає в реєстрі (додає 0b-2c): вкладки, «Ще» й пункт за умовою профілю. */
const STUDENT_ROUTES: AppRoute[] = [
  { id: 's-today', path: '/s', title: 'Сьогодні', description: '', layout: 'student', roles: ['STUDENT'], page, nav: { label: 'Сьогодні', icon: CalendarDays, order: 1, tab: 'primary' } },
  { id: 's-grades', path: '/s/grades', title: 'Оцінки', description: '', layout: 'student', roles: ['STUDENT'], page, nav: { label: 'Оцінки', icon: NotebookTabs, order: 2, tab: 'primary' } },
  { id: 's-profile', path: '/s/profile', title: 'Профіль', description: '', layout: 'student', roles: ['STUDENT'], page, nav: { label: 'Профіль', icon: UserRound, order: 3, tab: 'more' } },
  {
    id: 's-group',
    path: '/s/group',
    title: 'Моя група',
    description: '',
    layout: 'student',
    roles: ['STUDENT'],
    page,
    nav: { label: 'Староста', icon: GraduationCap, order: 4, tab: 'primary', when: (me) => me.extensions?.['monitor'] === true },
  },
];

vi.mock('@/app/routes', async (importOriginal) => {
  const actual = await importOriginal<typeof Routes>();
  return {
    ...actual,
    navFor: (layout: AppRoute['layout'], ctx?: NavContext) =>
      layout === 'student'
        ? STUDENT_ROUTES.filter((route) => !ctx || actual.isNavVisible(route, ctx)).sort((a, b) => a.nav!.order - b.nav!.order)
        : actual.navFor(layout, ctx),
  };
});

function tabLabels(): string[] {
  const nav = screen.getByRole('navigation', { name: 'Основні розділи' });
  return within(nav)
    .queryAllByRole('link')
    .map((link) => link.textContent ?? '');
}

describe('нижні вкладки', () => {
  beforeEach(() => {
    state.ctx = { roles: [] };
  });

  it('кабінет викладача: пʼять вкладок як і до розділення реєстру, рівно одна поточна', () => {
    state.ctx = { roles: ['TEACHER'] };
    renderWithProviders(<BottomTabBar layout="teacher" />, { route: '/me/journal/abc' });
    expect(tabLabels()).toEqual(['Мій розклад', 'Журнал', 'Відсутності', 'Побажання', 'Сповіщення']);
    const current = screen.getAllByRole('link').filter((link) => link.getAttribute('aria-current') === 'page');
    expect(current.map((link) => link.textContent)).toEqual(['Журнал']);
  });

  it('без ролі викладача вкладок кабінету немає', () => {
    renderWithProviders(<BottomTabBar layout="teacher" />, { route: '/me' });
    expect(tabLabels()).toEqual([]);
  });

  it('публічна частина: «Розклад · Заміни · Дзвінки» для гостя', () => {
    renderWithProviders(<BottomTabBar layout="public" />, { route: '/changes' });
    expect(tabLabels()).toEqual(['Розклад', 'Заміни', 'Дзвінки']);
  });

  it('кабінет студента: лише primary, пункти «Ще» не стають вкладками; «Сьогодні» не світиться на /s/grades', () => {
    state.ctx = { roles: ['STUDENT'], me: { userId: 'u', username: 'student1', roles: ['STUDENT'] } };
    renderWithProviders(<BottomTabBar layout="student" />, { route: '/s/grades' });
    expect(tabLabels()).toEqual(['Сьогодні', 'Оцінки']);
    expect(screen.getByRole('link', { name: 'Оцінки' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Сьогодні' })).not.toHaveAttribute('aria-current');
  });

  it('кабінет студента: пункт з nav.when зʼявляється лише за умовою профілю', () => {
    state.ctx = { roles: ['STUDENT'], me: { userId: 'u', username: 'student1', roles: ['STUDENT'], extensions: { monitor: true } } };
    renderWithProviders(<BottomTabBar layout="student" />, { route: '/s' });
    expect(tabLabels()).toEqual(['Сьогодні', 'Оцінки', 'Староста']);
    expect(screen.getByRole('link', { name: 'Сьогодні' })).toHaveAttribute('aria-current', 'page');
  });
});
