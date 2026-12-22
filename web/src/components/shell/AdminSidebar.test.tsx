import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { qk } from '@/api/queryKeys';
import { setMockTelegram } from '@/mocks/features';
import { renderWithProviders } from '@/test/render';
import { AdminSidebar } from './AdminSidebar';

describe('бічна панель диспетчера', () => {
  it('keeps daily tools on the compact rail and opens labelled destinations without changing desktop preferences', async () => {
    const user = userEvent.setup();
    localStorage.setItem('rozklad.sidebar.system', 'closed');
    renderWithProviders(<AdminSidebar collapsed />, { route: '/admin/changes' });
    const nav = screen.getByRole('navigation', { name: 'Розділи панелі диспетчера' });
    expect(within(nav).queryByRole('link', { name: 'Доступи' })).not.toBeInTheDocument();
    const system = within(nav).getByRole('button', { name: 'Система' });
    await user.click(system);
    const menu = await screen.findByRole('dialog', { name: 'Система' });
    expect(within(menu).getByRole('link', { name: 'Доступи' })).toHaveTextContent('Доступи');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(system).toHaveFocus());
    expect(screen.queryByRole('dialog', { name: 'Система' })).not.toBeInTheDocument();
    expect(localStorage.getItem('rozklad.sidebar.system')).toBe('closed');
    await user.click(within(nav).getByRole('button', { name: 'Планування' }));
    const planning = await screen.findByRole('dialog', { name: 'Планування' });
    await user.click(within(planning).getByRole('link', { name: 'Календар' }));
    expect(await within(nav).findByRole('link', { name: 'Календар' })).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByRole('dialog', { name: 'Планування' })).not.toBeInTheDocument();
  });

  it('згорнута рейка: іконки по центру, вибраний пункт з тлом (клас не губиться в підказці)', () => {
    renderWithProviders(<AdminSidebar collapsed onToggleCollapsed={() => undefined} />, { route: '/admin/changes' });
    const changes = screen.getByRole('link', { name: 'Заміни' });
    expect(changes.className).toContain('justify-center');
    expect(changes.className).toContain('bg-selected');
    expect(changes.className).not.toMatch(/=>|isActive/);
    expect(changes).toHaveAttribute('aria-current', 'page');
    const today = screen.getByRole('link', { name: 'Сьогодні' });
    expect(today.className).toContain('justify-center');
    expect(today.className).not.toContain('bg-selected');
    expect(today).not.toHaveAttribute('aria-current');
  });

  it('рейка, яку не можна розгорнути (планшет): перша в навігації — кнопка меню з назвами, решта її не показує', async () => {
    const user = userEvent.setup();
    const openMenu = vi.fn();
    const { unmount } = renderWithProviders(<AdminSidebar collapsed onOpenMenu={openMenu} />, { route: '/admin/changes' });
    const nav = screen.getByRole('navigation', { name: 'Розділи панелі диспетчера' });
    const button = screen.getByRole('button', { name: 'Меню розділів' });
    expect(button.compareDocumentPosition(within(nav).getByRole('link', { name: 'Сьогодні' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await user.click(button);
    expect(openMenu).toHaveBeenCalledTimes(1);
    unmount();

    // широка панель і рейка без шухляди: друга кнопка меню лише плутала б
    const wide = renderWithProviders(<AdminSidebar collapsed={false} onOpenMenu={openMenu} />, { route: '/admin/changes' });
    expect(screen.queryByRole('button', { name: 'Меню розділів' })).not.toBeInTheDocument();
    wide.unmount();
    renderWithProviders(<AdminSidebar collapsed onToggleCollapsed={() => undefined} />, { route: '/admin/changes' });
    expect(screen.queryByRole('button', { name: 'Меню розділів' })).not.toBeInTheDocument();
  });

  it('розгорнута: підпис поруч з іконкою, «Сьогодні» підсвічене лише на /admin', () => {
    renderWithProviders(<AdminSidebar collapsed={false} />, {
      route: '/admin',
    });
    const today = screen.getByRole('link', { name: 'Сьогодні' });
    expect(today.className).toContain('bg-selected');
    expect(today.className).not.toContain('justify-center');
    expect(screen.getByRole('link', { name: 'Заміни' }).className).not.toContain('bg-selected');
  });

  it('розділ, підсвічений за префіксом («Довідники» на сторінці викладачів), — поточний і для читача екрана', () => {
    renderWithProviders(<AdminSidebar collapsed={false} />, { route: '/admin/catalog/teachers' });
    const catalog = screen.getByRole('link', { name: 'Довідники' });
    expect(catalog.className).toContain('bg-selected');
    expect(catalog).toHaveAttribute('aria-current', 'true');
  });

  it('без бота (курсова) пункту «Telegram» немає, «Сповіщення» на місці', async () => {
    const { queryClient } = renderWithProviders(<AdminSidebar collapsed={false} />, { route: '/admin/settings' });
    await waitFor(() => expect(queryClient.getQueryData(qk.public.meta())).toBeDefined());
    expect(screen.getByRole('link', { name: 'Сповіщення' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Telegram' })).not.toBeInTheDocument();
  });

  it('«Система» — окрема група після «Планування», що згортається незалежно й запамʼятовує стан', async () => {
    const user = userEvent.setup();
    localStorage.removeItem('rozklad.sidebar.system');
    localStorage.removeItem('rozklad.sidebar.planning');
    renderWithProviders(<AdminSidebar collapsed={false} />, { route: '/admin/load' });
    const system = screen.getByRole('button', { name: 'Система' });
    expect(system).toHaveAttribute('aria-expanded', 'false');
    await user.click(system);
    expect(system).toHaveAttribute('aria-expanded', 'true');
    expect(localStorage.getItem('rozklad.sidebar.system')).toBe('open');
    const list = document.getElementById(system.getAttribute('aria-controls')!)!;
    expect(within(list).getAllByRole('link').map((link) => link.textContent)).toEqual(['Налаштування', 'Сповіщення', 'Доступи']);
    // у «Плануванні» системних пунктів немає
    const planning = document.getElementById('sidebar-planning')!;
    expect(within(planning).queryByRole('link', { name: 'Налаштування' })).not.toBeInTheDocument();

    await user.click(system);
    expect(system).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('link', { name: 'Доступи' })).not.toBeInTheDocument();
    expect(localStorage.getItem('rozklad.sidebar.system')).toBe('closed');
    // «Планування» з поточною сторінкою лишається відкритим
    expect(screen.getByRole('link', { name: 'Навантаження' })).toBeInTheDocument();
    expect(localStorage.getItem('rozklad.sidebar.planning')).toBeNull();
    localStorage.removeItem('rozklad.sidebar.system');
  });

  it('starts with daily navigation and restores explicitly opened sections on the next visit', async () => {
    const user = userEvent.setup();
    localStorage.removeItem('rozklad.sidebar.system');
    localStorage.removeItem('rozklad.sidebar.planning');
    const first = renderWithProviders(<AdminSidebar collapsed={false} />, { route: '/admin' });
    expect(screen.getByRole('button', { name: 'Планування' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('button', { name: 'Система' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('link', { name: 'Заміни' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Планування' }));
    first.unmount();
    renderWithProviders(<AdminSidebar collapsed={false} />, { route: '/admin/changes' });
    expect(screen.getByRole('link', { name: 'Навантаження' })).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Доступи' })).not.toBeInTheDocument();
    localStorage.removeItem('rozklad.sidebar.planning');
  });

  it('поточна сторінка в «Системі» — групу не згорнути, але кнопка в порядку Tab і каже чому', async () => {
    const user = userEvent.setup();
    localStorage.setItem('rozklad.sidebar.system', 'closed');
    renderWithProviders(<AdminSidebar collapsed={false} />, { route: '/admin/access' });
    const system = screen.getByRole('button', { name: 'Система' });
    expect(system).not.toBeDisabled();
    expect(system).toHaveAttribute('aria-disabled', 'true');
    expect(system).toHaveAccessibleDescription('містить відкриту сторінку');
    system.focus();
    expect(system).toHaveFocus();
    await user.click(system);
    expect(system).toHaveAttribute('aria-expanded', 'true');
    expect(localStorage.getItem('rozklad.sidebar.system')).toBe('closed');
    expect(screen.getByRole('link', { name: 'Доступи' })).toHaveAttribute('aria-current', 'page');
    localStorage.removeItem('rozklad.sidebar.system');
  });

  it('з ботом пункт «Telegram» є', async () => {
    setMockTelegram(true);
    renderWithProviders(<AdminSidebar collapsed={false} />, { route: '/admin/settings' });
    expect(await screen.findByRole('link', { name: 'Telegram' })).toHaveAttribute('href', '/admin/telegram');
  });
});
