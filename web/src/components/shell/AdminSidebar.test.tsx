import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { qk } from '@/api/queryKeys';
import { setMockTelegram } from '@/mocks/features';
import { renderWithProviders } from '@/test/render';
import { AdminSidebar } from './AdminSidebar';

describe('бічна панель диспетчера', () => {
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

  it('з ботом пункт «Telegram» є', async () => {
    setMockTelegram(true);
    renderWithProviders(<AdminSidebar collapsed={false} />, { route: '/admin/settings' });
    expect(await screen.findByRole('link', { name: 'Telegram' })).toHaveAttribute('href', '/admin/telegram');
  });
});
