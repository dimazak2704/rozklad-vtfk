import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { syncClock } from '@/lib/clock';
import { renderWithProviders } from '@/test/render';
import { PublicHeader } from './PublicHeader';

vi.mock('@/auth/useCurrentUser', () => ({
  useCurrentUser: () => ({
    status: 'authenticated',
    user: { name: 'Кренцін Максим Дмитрович', username: 'krentsin' },
    isAdmin: false,
    isTeacher: true,
    roles: ['TEACHER'],
    isDevBypass: false,
    signOut: () => undefined,
  }),
}));

const classes = (element: Element) => element.className.split(/\s+/);

describe('шапка кабінету: права група не стискає пошук до однієї літери', () => {
  it('поле пошуку — лише коли правій групі вистачає 22 rem, інакше кнопка-іконка з Ctrl K у підказці', () => {
    renderWithProviders(<PublicHeader layout="teacher" />, { route: '/me' });
    const tools = document.querySelector('[data-header-tools]')!;
    // рішення ухвалює ширина групи праворуч від розділів (контейнер), а не ширина вікна
    expect(classes(tools)).toContain('@container/tools');
    const field = screen.getByRole('button', { name: /^Група, викладач, аудиторія\s?— пошук/ });
    expect(classes(field)).toEqual(expect.arrayContaining(['hidden', 'lg:@[22rem]/tools:flex', 'min-w-0']));
    expect(classes(field)).not.toContain('min-w-28');
    const icon = screen.getByRole('button', { name: 'Пошук розкладу' });
    expect(classes(icon)).toEqual(expect.arrayContaining(['shrink-0', 'lg:@[22rem]/tools:hidden']));
  });

  it('аватар — коло 44 px, яке тісна шапка не стискає в овал', async () => {
    renderWithProviders(<PublicHeader layout="teacher" />, { route: '/me' });
    const avatar = await screen.findByRole('button', { name: 'Обліковий запис: Кренцін Максим Дмитрович' });
    expect(classes(avatar)).toEqual(expect.arrayContaining(['size-11', 'rounded-full', 'shrink-0']));
    expect(classes(avatar)).not.toContain('rounded-control');
  });

  it('на головній великого поля в шапці немає, а кнопка-іконка — лише вужче за 1024 px', () => {
    renderWithProviders(<PublicHeader />, { route: '/' });
    expect(screen.queryByRole('button', { name: /^Група, викладач, аудиторія\s?— пошук/ })).toBeNull();
    const icon = screen.getByRole('button', { name: 'Пошук розкладу' });
    expect(classes(icon)).toContain('lg:hidden');
    expect(classes(icon)).not.toContain('lg:@[22rem]/tools:hidden');
  });

  it('дзвіночок — поруч з аватаром; на стенді тісна шапка ховає назву на телефонах до 440 px, знак лишається', async () => {
    const wordmarkText = () => screen.getByText('Розклад ВТФК');
    const { unmount } = renderWithProviders(<PublicHeader layout="teacher" />, { route: '/me' });
    // спершу заглушка, потім довантажена панель на тому ж місці
    await waitFor(() => expect(screen.getByRole('button', { name: /^Сповіщення/ })).toHaveAttribute('aria-expanded', 'false'));
    expect(classes(wordmarkText())).not.toContain('max-[439.98px]:hidden');
    unmount();

    const real = Date.now();
    act(() => syncClock({ now: '2026-11-20T08:00:00Z', standTime: true }, real, real));
    renderWithProviders(<PublicHeader layout="teacher" />, { route: '/me' });
    expect(classes(wordmarkText())).toContain('max-[439.98px]:hidden');
  });
});

describe('шапка кабінету: розділи, що не вміщуються', () => {
  const sections = () => screen.getByRole('navigation', { name: 'Кабінет викладача' });
  // підпис посилання — перший рядок (другий, жирний і невидимий, лише тримає ширину)
  const linkLabels = () => within(sections()).getAllByRole('link').map((link) => link.querySelector('span > span')?.textContent);

  it('понад пʼять розділів: у рядку основні, решта — у меню «Інші розділи»', () => {
    renderWithProviders(<PublicHeader layout="teacher" />, { route: '/me' });
    const links = linkLabels();
    expect(links).toEqual(['Сьогодні', 'Журнал', 'Розклад коледжу']);
    expect(within(sections()).getByRole('button', { name: 'Інші розділи' })).toBeInTheDocument();
  });

  it('відкритий розділ з меню видно в рядку, позначеним', () => {
    renderWithProviders(<PublicHeader layout="teacher" />, { route: '/me/timesheet' });
    const links = linkLabels();
    expect(links).toEqual(['Сьогодні', 'Журнал', 'Табель', 'Розклад коледжу']);
    expect(within(sections()).getByRole('link', { name: 'Табель' })).toHaveAttribute('aria-current', 'page');
  });

  it('публічна шапка з трьома розділами меню не має', () => {
    renderWithProviders(<PublicHeader />, { route: '/zaminy' });
    expect(within(screen.getByRole('navigation', { name: 'Розділи сайту' })).queryByRole('button', { name: 'Інші розділи' })).toBeNull();
  });
});

