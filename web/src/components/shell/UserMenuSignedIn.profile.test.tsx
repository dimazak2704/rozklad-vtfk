import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type * as Routes from '@/app/routes';
import type { AppRoute } from '@/app/routes';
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

/** Сторінка профілю студента вже є (як після 1-4b); профілю персоналу — ще ні. */
vi.mock('@/app/routes', async (importOriginal) => {
  const actual = await importOriginal<typeof Routes>();
  const profile: AppRoute = {
    id: 's-profile',
    path: '/s/profile',
    title: 'Профіль',
    description: '',
    layout: 'student',
    roles: ['STUDENT'],
    page: () => Promise.resolve({ default: () => null }),
  };
  return { ...actual, ACTIVE_ROUTES: [...actual.ACTIVE_ROUTES, profile] };
});

async function openMenu(route: string) {
  const user = userEvent.setup();
  renderWithProviders(<UserMenuSignedIn variant="avatar" />, { route });
  await user.click(screen.getByRole('button', { name: 'Обліковий запис: Олена Тестова' }));
}

describe('меню облікового запису: «Профіль»', () => {
  it('студент бачить «Профіль», коли сторінка є в реєстрі, і роль «Студент»', async () => {
    current.roles = ['STUDENT'];
    await openMenu('/s');
    expect(await screen.findByRole('menuitem', { name: 'Профіль' })).toHaveAttribute('href', '/s/profile');
    expect(screen.getByText(/^Студент/)).toBeInTheDocument();
  });

  it('викладач пункту не бачить, поки сторінки /me/profile немає', async () => {
    current.roles = ['TEACHER'];
    await openMenu('/me');
    await screen.findByRole('menuitem', { name: 'Вийти' });
    expect(screen.queryByRole('menuitem', { name: 'Профіль' })).not.toBeInTheDocument();
  });
});
