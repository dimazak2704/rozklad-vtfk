import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { UserMenuSignedIn } from './UserMenuSignedIn';

const current = vi.hoisted(() => ({ roles: ['STUDENT'] as string[] }));

vi.mock('@/auth/useCurrentUser', () => ({
  useCurrentUser: () => ({
    status: 'authenticated',
    user: { name: 'Олена Тестова', username: 'student1' },
    roles: current.roles,
    isAdmin: current.roles.includes('ADMIN'),
    isTeacher: current.roles.includes('TEACHER'),
    isDevBypass: false,
    signOut: () => undefined,
  }),
}));

async function openMenu(route: string) {
  const user = userEvent.setup();
  renderWithProviders(<UserMenuSignedIn variant="avatar" />, { route });
  await user.click(screen.getByRole('button', { name: 'Обліковий запис: Олена Тестова' }));
}

describe('меню облікового запису: «Профіль»', () => {
  it('студент бачить «Профіль» (/s/profile) і роль «Студент»', async () => {
    current.roles = ['STUDENT'];
    await openMenu('/s');
    expect(await screen.findByRole('menuitem', { name: 'Профіль' })).toHaveAttribute('href', '/s/profile');
    expect(screen.getByText(/^Студент/)).toBeInTheDocument();
  });

  it('викладач бачить «Профіль» кабінету (/me/profile)', async () => {
    current.roles = ['TEACHER'];
    await openMenu('/me');
    expect(await screen.findByRole('menuitem', { name: 'Профіль' })).toHaveAttribute('href', '/me/profile');
  });
});
