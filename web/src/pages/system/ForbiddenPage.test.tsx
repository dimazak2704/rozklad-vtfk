import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { ForbiddenPage } from './ForbiddenPage';

vi.mock('@/auth/useCurrentUser', () => ({
  useCurrentUser: () => ({ user: { name: 'Кренцін М. Д.' }, isTeacher: true, signOut: vi.fn() }),
}));

describe('ForbiddenPage', () => {
  it('у вкладці — «Немає доступу», а не назва розділу, якого людина не бачить', async () => {
    document.title = 'Панель диспетчера — Розклад ВТФК';
    renderWithProviders(<ForbiddenPage />, { route: '/admin' });
    await waitFor(() => expect(document.title).toBe('Немає доступу — Розклад ВТФК'));
  });

  it('зі звичайною шапкою сайту: основний вміст має орієнтир main, а піти можна й розділами', () => {
    renderWithProviders(<ForbiddenPage />, { route: '/admin' });
    expect(within(screen.getByRole('main')).getByRole('heading', { level: 1, name: 'Цей розділ для диспетчерів' })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Розділи сайту' })).toBeInTheDocument();
  });

  it('викладача веде до його розкладу', () => {
    renderWithProviders(<ForbiddenPage />, { route: '/admin' });
    expect(screen.getByRole('link', { name: 'До мого розкладу' })).toHaveAttribute('href', '/me');
  });
});
