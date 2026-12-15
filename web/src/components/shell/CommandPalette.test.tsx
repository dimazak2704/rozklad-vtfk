import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useCommandStore } from '@/stores/commands';
import { renderWithProviders } from '@/test/render';
import { CommandPalette } from './CommandPalette';

// гість: сторінки панелі в палітрі не потрібні, а провайдер входу в тесті не піднімаємо
const signedIn = vi.hoisted(() => ({ roles: [] as string[] }));

vi.mock('@/auth/useCurrentUser', () => ({
  useCurrentUser: () => ({ hasRole: (...wanted: string[]) => wanted.some((role) => signedIn.roles.includes(role)) }),
}));

afterEach(() => {
  useCommandStore.getState().setOpen(false);
  signedIn.roles = [];
});

describe('CommandPalette', () => {
  it('групує результати пошуку за типом: викладач — під «Викладачі», а не під загальним «Розклад»', async () => {
    useCommandStore.getState().setOpen(true, 'Кренц');
    renderWithProviders(<CommandPalette />);
    const teachers = await screen.findByRole('group', { name: 'Викладачі' }, { timeout: 3000 });
    expect(within(teachers).getByRole('option', { name: /Кренцін/ })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Розклад' })).not.toBeInTheDocument();
  });

  it('повний код групи стоїть під «Групи»', async () => {
    useCommandStore.getState().setOpen(true, '4КІ1');
    renderWithProviders(<CommandPalette />);
    const groups = await screen.findByRole('group', { name: 'Групи' }, { timeout: 3000 });
    expect(within(groups).getAllByRole('option', { name: /4КІ1/ }).length).toBeGreaterThan(0);
  });

  it('список результатів має українську назву, а не типову англійську «Suggestions»', async () => {
    useCommandStore.getState().setOpen(true, 'Кренц');
    renderWithProviders(<CommandPalette />);
    expect(await screen.findByRole('listbox', { name: 'Результати пошуку' })).toBeInTheDocument();
    expect(screen.queryByRole('listbox', { name: 'Suggestions' })).not.toBeInTheDocument();
  });

  it('диспетчер знаходить сторінки панелі, системні теж (вони відкриються лише для перегляду)', async () => {
    signedIn.roles = ['DISPATCHER'];
    useCommandStore.getState().setOpen(true, 'Заміни');
    // з публічної сторінки: заміни панелі мають підказку «диспетчер», публічні — ні
    renderWithProviders(<CommandPalette />, { route: '/' });
    const options = await screen.findAllByRole('option', { name: /Заміни/ }, { timeout: 3000 });
    expect(options.some((option) => option.textContent?.includes('диспетчер'))).toBe(true);
  });

  it('без ролі працівника сторінок панелі в палітрі немає', async () => {
    signedIn.roles = ['TEACHER'];
    useCommandStore.getState().setOpen(true, 'Заміни');
    renderWithProviders(<CommandPalette />, { route: '/' });
    const options = await screen.findAllByRole('option', { name: /Заміни/ }, { timeout: 3000 });
    expect(options.some((option) => option.textContent?.includes('диспетчер'))).toBe(false);
  });

  it('диспетчер бачить і «Доступи»', async () => {
    signedIn.roles = ['DISPATCHER'];
    useCommandStore.getState().setOpen(true, 'Доступи');
    renderWithProviders(<CommandPalette />, { route: '/admin' });
    expect(await screen.findByRole('option', { name: /Доступи/ }, { timeout: 3000 })).toBeInTheDocument();
  });
});
