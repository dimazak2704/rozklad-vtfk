/**
 * ?order=… на «Розпорядженнях» (подія «Розпорядження №35 опубліковано», «Відкрити розпорядження» в картці рішення)
 * відкриває саме цей документ, а не чернетку чи останній документ дати; зниклий документ — пояснення з дорогою назад.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import type { OrderSummaryDto, Page } from '@/api/types';
import { TooltipProvider } from '@/components/ui/Tooltip';
import { resetMockStores } from '@/mocks/store';
import OrdersPage from '@/pages/admin/OrdersPage';
import { useWorkingDateStore } from '@/stores/date';
import { orderHref } from '../model';

const DAY = '2026-11-09';
const WAIT = { timeout: 10_000 };

vi.setConfig({ testTimeout: 20_000 });

function renderAt(path: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const router = createMemoryRouter([{ path: '/admin/orders', element: <OrdersPage /> }], { initialEntries: [path] });
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <RouterProvider router={router} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return router;
}

async function published(): Promise<OrderSummaryDto> {
  const page = await api.get<Page<OrderSummaryDto>>('/admin/orders', { status: 'PUBLISHED' });
  const order = page.items.find((o) => o.number === 35);
  if (!order) throw new Error('У моку немає розпорядження №35');
  return order;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-09T08:05:00Z'));
  resetMockStores();
  useWorkingDateStore.getState().setDate(null);
});
afterEach(() => vi.useRealTimers());

describe('Розпорядження: адресна ціль', () => {
  it('посилання на №35 відкриває саме його, а без цілі дата показує свою чернетку', async () => {
    const order = await published();
    const router = renderAt(orderHref(order));
    expect(await screen.findByText(/^№35 на /, undefined, WAIT)).toBeInTheDocument();

    // «Назад/Вперед» на ту саму сторінку без ?order — звичний документ дати (чернетка)
    await router.navigate(`/admin/orders?date=${DAY}`);
    expect(await screen.findByText(/^Чернетка на /, undefined, WAIT)).toBeInTheDocument();
    await router.navigate(`/admin/orders?date=${DAY}&order=${order.id}`);
    expect(await screen.findByText(/^Документ з архіву на 19\s+жовтня/, undefined, WAIT)).toBeInTheDocument();
    expect(screen.getByText(/^№35 на /)).toBeInTheDocument();
  });

  it('документа вже немає: пояснення й дорога до документа дати, без чужого документа', async () => {
    const user = userEvent.setup();
    const router = renderAt(`/admin/orders?date=${DAY}&order=no-such-order`);
    expect(await screen.findByText('Цього розпорядження вже немає.', undefined, WAIT)).toBeInTheDocument();
    expect(screen.queryByText('Не вдалося скласти розпорядження')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^До розпорядження на понеділок/ }));
    expect(await screen.findByText(/^Чернетка на /, undefined, WAIT)).toBeInTheDocument();
    // адреса більше не вказує на зниклий документ: оновлення сторінки не поверне пояснення
    await waitFor(() => expect(router.state.location.search).not.toContain('order='));
  });

  it('архів → №35 → «Назад»: знову архів з тим самим пошуком і фокусом на №35; «Вперед» — знову документ', async () => {
    const user = userEvent.setup();
    const router = renderAt(`/admin/orders?date=${DAY}`);
    expect(await screen.findByText(/^Чернетка на /, undefined, WAIT)).toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: 'Архів' }));
    expect(router.state.location.search).toContain('view=archive');
    await user.type(screen.getByRole('textbox', { name: 'Пошук' }), '35');
    await user.click(await screen.findByRole('button', { name: '№35' }, WAIT));
    expect(await screen.findByText(/^Документ з архіву на 19\s+жовтня/, undefined, WAIT)).toBeInTheDocument();
    expect(router.state.location.search).toContain('order=');

    await act(() => router.navigate(-1));
    await waitFor(() => expect(router.state.location.search).toContain('view=archive'));
    expect(screen.getByRole('textbox', { name: 'Пошук' })).toHaveValue('35');
    await waitFor(() => expect(screen.getByRole('button', { name: '№35' })).toHaveFocus());

    await act(() => router.navigate(1));
    expect(await screen.findByText(/^Документ з архіву на 19\s+жовтня/, undefined, WAIT)).toBeVisible();
  });
});

describe('Розпорядження: дата поза семестром', () => {
  // у моку семестр 01.09–30.12.2026: 05.01.2027 — вівторок зимових канікул
  it('каже, що розпоряджень тут не складають, і веде до останнього дня семестру, а не вантажиться без кінця', async () => {
    const user = userEvent.setup();
    const router = renderAt('/admin/orders?date=2027-01-05');
    expect(await screen.findByText(/^Вівторок, 5\s+січня — поза семестром/, undefined, WAIT)).toBeInTheDocument();
    expect(screen.queryByText('Складаємо розпорядження…')).not.toBeInTheDocument();
    expect(screen.queryByText('Не вдалося скласти розпорядження')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^До середи, 30\s+грудня$/ }));
    await waitFor(() => expect(router.state.location.search).toContain('date=2026-12-30'));
  });
});
