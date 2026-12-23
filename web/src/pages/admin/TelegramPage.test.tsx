import { onlineManager } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useLocation } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { http, HttpResponse } from 'msw';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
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

function LocationProbe() {
  const { search, hash } = useLocation();
  return <output data-testid="location">{search + hash}</output>;
}

function renderPage(route: string) {
  return renderWithProviders(
    <>
      <TelegramPage />
      <LocationProbe />
    </>,
    { route },
  );
}

const params = () => new URLSearchParams(screen.getByTestId('location').textContent ?? '');

/** Мережі немає, поки виконується `check`; далі вона повертається, і запити йдуть самі. */
async function offline(check: () => Promise<void>) {
  onlineManager.setOnline(false);
  try {
    await check();
  } finally {
    act(() => onlineManager.setOnline(true));
  }
}

describe('сторінка Telegram', () => {
  it('без мережі: чати, журнал і стан бота кажуть про це, а з мережею завантажуються самі', async () => {
    await offline(async () => {
      renderPage('/admin/telegram');
      expect(await screen.findByText(/Чати ще не завантажені/)).toBeInTheDocument();
      expect(screen.getByText('Стан бота невідомий: немає звʼязку.')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('tab', { name: 'Журнал розсилки' }));
      expect(await screen.findByText(/Журнал ще не завантажено/)).toBeInTheDocument();
    });
    await waitFor(() => expect(screen.getAllByRole('rowheader').length).toBeGreaterThan(0), WAIT);
    expect(screen.queryByText('Немає звʼязку з сервером')).not.toBeInTheDocument();
  });

  it('чати не завантажились: у фільтрах немає вигаданих нулів', async () => {
    server.use(http.get(apiPath('/notify/bindings'), () => new HttpResponse(null, { status: 500 })));
    renderPage('/admin/telegram');
    await screen.findByRole('button', { name: 'Спробувати ще раз' }, WAIT);
    const filters = screen.getByRole('group', { name: 'Тип чату' });
    expect(filters).not.toHaveTextContent('0');
    expect(within(filters).queryByRole('button', { name: /Підписник/ })).not.toBeInTheDocument();
  });

  it('журнал: стан і сторінка — в адресі, а на «Чатах» їх немає', async () => {
    const user = userEvent.setup();
    // старе посилання з розпорядження: вкладка — у «#…», і вибір фільтра не викидає з журналу
    renderPage('/admin/telegram#deliveries');
    const status = await screen.findByRole('group', { name: 'Стан доставки' });
    await user.click(within(status).getByRole('button', { name: 'Не доставлено' }));
    await waitFor(() => expect(Object.fromEntries(params())).toEqual({ tab: 'log', status: 'FAILED' }));
    const table = screen.getByRole('table', { name: 'Журнал розсилки Telegram' });
    await waitFor(() => expect(within(table).getAllByRole('rowheader')).toHaveLength(1), WAIT);
    await user.click(screen.getByRole('tab', { name: 'Привʼязані чати' }));
    await waitFor(() => expect(params().toString()).toBe(''));
  });

  it('журнал за посиланням відкривається з фільтром; невідомий стан — як «Усі»', async () => {
    const { unmount } = renderPage('/admin/telegram?tab=log&status=FAILED');
    expect(await screen.findByRole('button', { name: 'Не доставлено' })).toHaveAttribute('aria-pressed', 'true');
    unmount();
    renderPage('/admin/telegram?tab=log&status=LOST');
    expect(await screen.findByRole('button', { name: 'Усі' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('журнал каже, про яку заміну повідомлення', async () => {
    renderPage('/admin/telegram?tab=log');
    const table = await screen.findByRole('table', { name: 'Журнал розсилки Telegram' });
    expect(await within(table).findByText('вт, 20.10 · 2–3 пари · 4КІ1', undefined, WAIT)).toBeInTheDocument();
    expect(within(table).getAllByText('пн, 19.10 · 2 пара · 4КІ2').length).toBeGreaterThan(0);
  });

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
