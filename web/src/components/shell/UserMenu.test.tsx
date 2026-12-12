import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { UserMenu } from './UserMenu';

const current = vi.hoisted(() => ({ status: 'anonymous', signOut: vi.fn(() => Promise.resolve()) }));

vi.mock('@/auth/useCurrentUser', () => ({
  useCurrentUser: () => ({
    status: current.status,
    user: current.status === 'authenticated' ? { name: 'Кренцін Максим', username: 'krentsin' } : null,
    signOut: current.signOut,
  }),
}));

vi.mock('./UserMenuSignedIn', () => ({
  UserMenuSignedIn: ({ variant }: { variant: string }) => <button type="button">{`меню ${variant}`}</button>,
}));

beforeEach(() => {
  current.status = 'anonymous';
});

describe('UserMenu: меню користувача окремою частиною коду', () => {
  it('гість бачить лише «Увійти», що після входу веде на цю саму сторінку; меню не вантажиться', () => {
    renderWithProviders(<UserMenu />, { route: '/g/4КІ1?view=week' });
    expect(screen.getByRole('link', { name: 'Увійти' })).toHaveAttribute(
      'href',
      `/login?returnTo=${encodeURIComponent('/g/4КІ1?view=week')}`,
    );
  });

  it('увійшов: поки меню вантажиться — аватар на його місці, далі саме меню', async () => {
    current.status = 'authenticated';
    renderWithProviders(<UserMenu variant="block" />);
    // ініціали малює CSS (Avatar, `data-initials`), тож шукаємо атрибут, а не текст
    expect(document.querySelector('[data-initials="КМ"]')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'меню block' })).toBeInTheDocument();
  });

  it('меню не завантажилось — лишається «Вийти»', async () => {
    current.status = 'authenticated';
    vi.resetModules();
    vi.doMock('./UserMenuSignedIn', () => {
      throw new Error('Failed to fetch dynamically imported module');
    });
    const { UserMenu: Fresh } = await import('./UserMenu');
    renderWithProviders(<Fresh />);
    await userEvent.click(await screen.findByRole('button', { name: 'Вийти' }));
    expect(current.signOut).toHaveBeenCalledTimes(1);
  });
});
