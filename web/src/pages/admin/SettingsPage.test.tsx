import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/Tooltip';
import { renderWithProviders } from '@/test/render';
import SettingsPage from './SettingsPage';

/** Хто дивиться: типово адміністратор; диспетчер — без права змінювати систему. */
const viewer = vi.hoisted(() => ({ canManageSystem: true }));

vi.mock('@/auth/useCurrentUser', () => ({
  useCurrentUser: () => ({ status: 'authenticated', canManageSystem: viewer.canManageSystem }),
}));

afterEach(() => {
  viewer.canManageSystem = true;
});

const WAIT = { timeout: 10_000 };

/** Форма адміністратора питає перед виходом з незбереженими змінами (useBlocker) — потрібен data router. */
function renderInDataRouter() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const router = createMemoryRouter([{ path: '/admin/settings', element: <SettingsPage /> }], { initialEntries: ['/admin/settings'] });
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <RouterProvider router={router} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

/** Мережі немає, поки виконується `check`; далі вона повертається, і запити йдуть самі. */
async function offline(check: () => Promise<void>) {
  onlineManager.setOnline(false);
  try {
    await check();
  } finally {
    act(() => onlineManager.setOnline(true));
  }
}

describe('сторінка «Налаштування»', () => {
  it('без мережі каже про це замість вічних силуетів, а з мережею завантажується сама', async () => {
    await offline(async () => {
      renderInDataRouter();
      expect(await screen.findByText('Немає звʼязку з сервером')).toBeInTheDocument();
      expect(screen.getByText(/Налаштування ще не завантажені/)).toBeInTheDocument();
      expect(screen.queryByText('Завантажуємо налаштування…')).not.toBeInTheDocument();
    });
    expect(await screen.findByRole('textbox', { name: /Посада підписанта/ }, WAIT)).toBeEnabled();
    expect(screen.queryByText('Немає звʼязку з сервером')).not.toBeInTheDocument();
  });

  it('вступ — один абзац: крапка тримається посилання, а не стоїть окремим елементом рядка', () => {
    renderWithProviders(<SettingsPage />, { route: '/admin/settings' });
    const link = screen.getByRole('link', { name: 'у «Сповіщеннях»' });
    expect(link.parentElement).toHaveTextContent(/^у «Сповіщеннях»\.$/);
    expect(link.parentElement).toHaveClass('whitespace-nowrap');
    expect(link.parentElement?.parentElement).toHaveTextContent(/^Зміни діють одразу після збереження\./);
  });

  it('адміністратор змінює поля, примітки «Лише перегляд» немає', async () => {
    renderInDataRouter();
    expect(await screen.findByRole('textbox', { name: /Посада підписанта/ }, WAIT)).toBeEnabled();
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
  });

  it('диспетчер бачить налаштування лише для перегляду: примітка, значення текстом, ні полів, ні «Зберегти»', async () => {
    viewer.canManageSystem = false;
    renderWithProviders(<SettingsPage />, { route: '/admin/settings' });
    expect(screen.getByRole('note')).toHaveTextContent('Лише перегляд: змінювати може адміністратор.');
    // значення з сервера видно звичайним текстом (мок: режим CONFIRM, 120 хв, підписант Микола ПОЛІЩУК)
    const position = await screen.findByText('Заступник директора з НР', { selector: 'dd' }, WAIT);
    expect(position.previousElementSibling).toHaveTextContent('Посада підписанта');
    expect(screen.getByText('Микола ПОЛІЩУК', { selector: 'dd' })).toBeInTheDocument();
    expect(screen.getByText('Чекати згоди викладача')).toBeInTheDocument();
    expect(screen.getByText('120 хв')).toBeInTheDocument();
    expect(screen.getByText('Вінницький технічний фаховий коледж', { selector: 'dd' })).toBeInTheDocument();
    expect(screen.getByText(/Лише прізвище та ініціали/)).toBeInTheDocument();
    // керувань зміни немає взагалі — не вимкнені, а відсутні
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    // (combobox на сторінці лишається один — зміст розділів SettingsNav, а не профіль дзвінків)
    expect(screen.queryByRole('combobox', { name: /Профіль дзвінків/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Зберегти' })).not.toBeInTheDocument();
    // вступ не обіцяє «зміни діють після збереження»
    expect(screen.getByText(/Тут видно, як налаштовано систему\./)).toBeInTheDocument();
    // посилання для читання (Сповіщення) працюють
    expect(screen.getByRole('link', { name: 'у «Сповіщеннях»' })).toHaveAttribute('href', '/admin/notifications');
  });
});
