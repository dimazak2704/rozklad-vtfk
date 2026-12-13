import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CalendarDays, GraduationCap, NotebookTabs, UserRound } from 'lucide-react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Routes from '@/app/routes';
import type { AppRoute, NavContext } from '@/app/routes';
import { http, HttpResponse } from 'msw';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import { BottomTabBar } from './BottomTabBar';

const state = vi.hoisted(() => {
  const initial: { ctx: NavContext; signOut: () => Promise<void> } = { ctx: { roles: [] }, signOut: () => Promise.resolve() };
  return initial;
});
vi.mock('@/app/useNavContext', () => ({ useNavContext: () => state.ctx }));
vi.mock('@/auth/useCurrentUser', () => ({
  useCurrentUser: () => ({
    status: 'authenticated',
    user: { name: 'Олена Тестова', username: 'teacher1' },
    roles: state.ctx.roles,
    isAdmin: state.ctx.roles.includes('ADMIN'),
    isTeacher: state.ctx.roles.includes('TEACHER'),
    isDevBypass: false,
    signOut: state.signOut,
  }),
}));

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

/** Шторка vaul чекає кінця анімації закриття, якої jsdom не відтворює: завершуємо її вручну. */
function finishCloseAnimation(sheet: HTMLElement) {
  // jsdom не має AnimationEvent: назву анімації, яку перевіряє Radix Presence, додаємо до звичайної події
  const event = Object.assign(new Event('animationend', { bubbles: true }), { animationName: getComputedStyle(sheet).animationName });
  act(() => {
    sheet.dispatchEvent(event);
  });
}

function tabLabels(): string[] {
  const nav = screen.getByRole('navigation', { name: 'Основні розділи' });
  return within(nav)
    .queryAllByRole('link')
    .map((link) => link.textContent ?? '');
}

describe('нижні вкладки', () => {
  beforeAll(() => {
    // jsdom не вміє захоплювати вказівник, а vaul (шторка «Ще») викликає це на pointerdown
    Element.prototype.setPointerCapture ??= () => {};
    Element.prototype.releasePointerCapture ??= () => {};
  });

  beforeEach(() => {
    state.ctx = { roles: [] };
    state.signOut = () => Promise.resolve();
    // скринька без непрочитаних: крапка «нові сповіщення» перевіряється окремим тестом нижче
    server.use(http.get(apiPath('/notify/inbox/unread-count'), () => HttpResponse.json({ unread: 0 })));
  });

  it('непрочитані сповіщення: крапка на «Ще» (і в імені кнопки), число біля «Вхідних» у шторці', async () => {
    server.use(http.get(apiPath('/notify/inbox/unread-count'), () => HttpResponse.json({ unread: 3 })));
    const user = userEvent.setup();
    state.ctx = { roles: ['TEACHER'] };
    renderWithProviders(<BottomTabBar layout="teacher" />, { route: '/me' });
    const more = await screen.findByRole('button', { name: 'Ще, є нові сповіщення' });
    expect(within(more).getByTestId('tab-inbox-dot')).toBeInTheDocument();
    await user.click(more);
    const sheet = await screen.findByRole('dialog', { name: 'Ще' });
    expect(within(sheet).getByRole('link', { name: 'Вхідні, 3 нових' })).toHaveAttribute('href', '/me/inbox');
    // на інших пунктах числа немає
    expect(within(sheet).getByRole('link', { name: 'Відсутності' })).toBeInTheDocument();
  });

  it('шторка «Ще» не входить у код старту: її немає в документі до першого дотику, а потім вона відкривається', async () => {
    const user = userEvent.setup();
    state.ctx = { roles: ['TEACHER'] };
    renderWithProviders(<BottomTabBar layout="teacher" />, { route: '/me' });
    expect(screen.queryByRole('dialog', { name: 'Ще' })).not.toBeInTheDocument();
    expect(document.querySelector('[data-vaul-drawer]')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Ще' }));
    expect(await screen.findByRole('dialog', { name: 'Ще' })).toBeInTheDocument();
  });

  it('гість без «Вхідних»: ні крапки, ні запиту лічильника', () => {
    renderWithProviders(<BottomTabBar layout="public" />, { route: '/' });
    expect(screen.queryByTestId('tab-inbox-dot')).not.toBeInTheDocument();
  });

  it('кабінет викладача (DEC-17): «Сьогодні · Журнал · Розклад · Ще», рівно одна поточна', () => {
    state.ctx = { roles: ['TEACHER'] };
    renderWithProviders(<BottomTabBar layout="teacher" />, { route: '/me/journal/abc' });
    expect(tabLabels()).toEqual(['Сьогодні', 'Журнал', 'Розклад']);
    expect(screen.getByRole('link', { name: 'Розклад' })).toHaveAttribute('href', '/');
    expect(screen.getByRole('button', { name: 'Ще' })).toHaveAttribute('aria-haspopup', 'dialog');
    const current = screen.getAllByRole('link').filter((link) => link.getAttribute('aria-current') === 'page');
    expect(current.map((link) => link.textContent)).toEqual(['Журнал']);
  });

  it('«Ще» викладача: Відсутності, Побажання, Сповіщення, Профіль, тема й вихід; фокус повертається на «Ще»', async () => {
    const user = userEvent.setup();
    const signOut = vi.fn(() => Promise.resolve());
    state.signOut = signOut;
    state.ctx = { roles: ['TEACHER'] };
    renderWithProviders(<BottomTabBar layout="teacher" />, { route: '/me' });
    const more = screen.getByRole('button', { name: 'Ще' });
    await user.click(more);
    const sheet = await screen.findByRole('dialog', { name: 'Ще' });
    expect(more).toHaveAttribute('aria-expanded', 'true');
    expect(within(sheet).getAllByRole('link').map((link) => link.textContent)).toEqual(['Відсутності', 'Побажання', 'Сповіщення', 'Табель', 'Стан журналів', 'Google Classroom', 'Питання', 'Вхідні', 'Профіль']);
    expect(within(sheet).getByRole('radiogroup', { name: 'Тема' })).toBeInTheDocument();
    // без профілю /api/me «Моєї групи» (nav.when) у «Ще» немає
    expect(within(sheet).getByRole('link', { name: 'Профіль' })).toHaveAttribute('href', '/me/profile');

    await user.keyboard('{Escape}');
    await waitFor(() => expect(more).toHaveAttribute('aria-expanded', 'false'));
    // фокус був у шторці (Drawer переносить його туди); jsdom не завершує анімацію закриття сам
    finishCloseAnimation(sheet);
    await waitFor(() => expect(more).toHaveFocus(), { timeout: 2000 });

    await user.click(more);
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Вийти' }));
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it('сторінка з «Ще» — вкладка «Ще» показує, де людина, а в шторці вона позначена поточною', async () => {
    const user = userEvent.setup();
    state.ctx = { roles: ['TEACHER'] };
    renderWithProviders(<BottomTabBar layout="teacher" />, { route: '/me/absences' });
    const more = screen.getByRole('button', { name: 'Відсутності, ще розділи' });
    expect(more).toHaveAttribute('data-active');
    // у самій панелі поточної вкладки-посилання немає: «Сьогодні» не світиться на підсторінці
    expect(screen.queryAllByRole('link').filter((link) => link.getAttribute('aria-current') === 'page')).toEqual([]);
    await user.click(more);
    const sheet = await screen.findByRole('dialog');
    expect(within(sheet).getByRole('link', { name: 'Відсутності' })).toHaveAttribute('aria-current', 'page');
  });

  it('довга назва сторінки з «Ще» — на вкладці короткий підпис, у шторці повний', async () => {
    const user = userEvent.setup();
    state.ctx = { roles: ['ADMIN'] };
    renderWithProviders(<BottomTabBar layout="admin" />, { route: '/admin/curator-rules' });
    const more = screen.getByRole('button', { name: 'Пороги, ще розділи' });
    await user.click(more);
    expect(within(await screen.findByRole('dialog')).getByRole('link', { name: 'Пороги пропусків' })).toHaveAttribute('aria-current', 'page');
  });

  it('панель диспетчера (DEC-17): «Сьогодні · Заміни · Журнали · Ще»; «Довідники» світиться на будь-якому довіднику', async () => {
    const user = userEvent.setup();
    state.ctx = { roles: ['ADMIN'] };
    renderWithProviders(<BottomTabBar layout="admin" />, { route: '/admin/catalog/teachers' });
    expect(tabLabels()).toEqual(['Сьогодні', 'Заміни', 'Журнали']);
    await user.click(screen.getByRole('button', { name: 'Довідники, ще розділи' }));
    const sheet = await screen.findByRole('dialog');
    // розділи — як у бічній панелі
    expect(within(sheet).getByRole('navigation', { name: 'Щодня' })).toBeInTheDocument();
    const planning = within(sheet).getByRole('navigation', { name: 'Планування' });
    expect(within(planning).getByRole('link', { name: 'Довідники' })).toHaveAttribute('aria-current', 'page');
    // сторінки поза бічною панеллю (окремі довідники, вставка списку) у «Ще» не дублюються
    expect(within(sheet).queryByRole('link', { name: 'Викладачі' })).not.toBeInTheDocument();
  });

  it('«Сьогодні» диспетчера — лише точний збіг', () => {
    state.ctx = { roles: ['ADMIN'] };
    renderWithProviders(<BottomTabBar layout="admin" />, { route: '/admin/journals' });
    expect(screen.getByRole('link', { name: 'Журнали' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Сьогодні' })).not.toHaveAttribute('aria-current');
  });

  it('без ролі викладача вкладок кабінету немає — ні «Розкладу» оболонки, ні «Ще»', () => {
    renderWithProviders(<BottomTabBar layout="teacher" />, { route: '/me' });
    expect(tabLabels()).toEqual([]);
    expect(screen.queryByRole('button', { name: 'Ще' })).not.toBeInTheDocument();
  });

  it('публічна частина: «Розклад · Заміни · Дзвінки» для гостя, без «Ще»', () => {
    renderWithProviders(<BottomTabBar layout="public" />, { route: '/changes' });
    expect(tabLabels()).toEqual(['Розклад', 'Заміни', 'Дзвінки']);
    expect(screen.queryByRole('button', { name: 'Ще' })).not.toBeInTheDocument();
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

  it('кільце фокуса з клавіатури має суцільний стиль: outline-none у Tailwind v4 інакше ховає його', () => {
    renderWithProviders(<BottomTabBar layout="public" />, { route: '/' });
    for (const link of screen.getAllByRole('link')) {
      expect(link).toHaveClass('outline-none', 'focus-visible:outline-2', 'focus-visible:outline-solid');
    }
  });
});
