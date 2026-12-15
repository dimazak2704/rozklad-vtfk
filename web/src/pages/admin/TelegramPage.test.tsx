import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/render';
import TelegramPage from './TelegramPage';

/** Хто дивиться: типово адміністратор; диспетчер — без права змінювати систему. */
const viewer = vi.hoisted(() => ({ canManageSystem: true }));

vi.mock('@/auth/useCurrentUser', () => ({
  useCurrentUser: () => ({ status: 'authenticated', canManageSystem: viewer.canManageSystem }),
}));

afterEach(() => {
  viewer.canManageSystem = true;
});

const WAIT = { timeout: 10_000 };

async function openMore() {
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Ще дії' }));
  await screen.findByRole('menu', undefined, WAIT);
  return user;
}

describe('сторінка Telegram', () => {
  it('адміністратор: код привʼязки й тестове повідомлення є, примітки немає', async () => {
    renderWithProviders(<TelegramPage />, { route: '/admin/telegram' });
    expect(screen.getByRole('button', { name: 'Код привʼязки' })).toBeInTheDocument();
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
    await openMore();
    expect(screen.getByRole('menuitem', { name: 'Тестове повідомлення' })).toBeInTheDocument();
  });

  it('диспетчер бачить чати лише для перегляду: без коду привʼязки, тестового повідомлення й відвʼязування', async () => {
    viewer.canManageSystem = false;
    renderWithProviders(<TelegramPage />, { route: '/admin/telegram' });
    expect(screen.getByRole('note')).toHaveTextContent('Лише перегляд: змінювати може адміністратор.');
    expect(screen.queryByRole('button', { name: 'Код привʼязки' })).not.toBeInTheDocument();
    // таблиця чатів завантажилась, але меню рядків немає
    const table = await screen.findByRole('table', { name: 'Привʼязані чати Telegram' }, WAIT);
    // демо-чати завантажено: без рядків перевірка меню нічого б не довела
    await waitFor(() => expect(within(table).getAllByRole('rowheader').length).toBeGreaterThan(0), WAIT);
    expect(screen.queryByRole('button', { name: /^Дії:/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();

    // «⋯» лишає лише «Відкрити бота» (пункт зʼявляється, щойно завантажено стан бота)
    await screen.findByRole('button', { name: 'Ще дії' }, WAIT);
    await openMore();
    expect(screen.getByRole('menuitem', { name: 'Відкрити бота' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Тестове повідомлення' })).not.toBeInTheDocument();
    await userEvent.keyboard('{Escape}');

    // клавіша «n» не відкриває вікна коду
    await userEvent.keyboard('n');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
