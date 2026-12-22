/**
 * Вікно публікації належить одному документу. Чернетку опублікував колега, її прибрали чи сервер відмовив — вікно
 * закривається з поясненням і саме не відкривається над іншою чернеткою чи датою.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import { qk } from '@/api/queryKeys';
import type { ChangeDto, OrderDto } from '@/api/types';
import { notify } from '@/components/ui/toast';
import { ToasterHost } from '@/components/ui/ToasterHost';
import { TooltipProvider } from '@/components/ui/Tooltip';
import { publishOrder } from '@/mocks/handlers/admin-daily/order-commands';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { resetMockStores } from '@/mocks/store';
import OrdersPage from '@/pages/admin/OrdersPage';
import { useWorkingDateStore } from '@/stores/date';

const DAY = '2026-11-09';
const NEXT_DAY = '2026-11-10';
const WAIT = { timeout: 10_000 };
const GONE = 'Цю чернетку вже опублікували або змінили';

vi.setConfig({ testTimeout: 20_000 });

let queryClient: QueryClient;

function renderPage() {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const router = createMemoryRouter([{ path: '/admin/orders', element: <OrdersPage /> }], { initialEntries: [`/admin/orders?date=${DAY}`] });
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <RouterProvider router={router} />
        <ToasterHost />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return router;
}

/** Подія order.published чи change.updated: сторінка перечитує розпорядження. */
const refresh = () => act(() => queryClient.invalidateQueries({ queryKey: qk.admin.orders.all }));
const serverDraft = () => api.get<OrderDto>('/admin/orders/draft', { date: DAY });

async function confirmOneMore() {
  const [pending] = await api.get<ChangeDto[]>('/admin/changes', { date: DAY, status: 'PENDING_CONFIRMATION' });
  if (!pending) throw new Error('У демо-ранку має бути заміна в очікуванні');
  await api.post<ChangeDto>(`/admin/changes/${pending.id}/confirm`);
}

async function openPublish(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: /^Опублікувати №36/ }, WAIT));
  return screen.findByRole('dialog', { name: 'Опублікувати розпорядження?' });
}

const publishIn = (user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) =>
  user.click(within(dialog).getByRole('button', { name: /^Опублікувати/ }));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-09T05:40:00Z'));
  resetMockStores();
  useWorkingDateStore.getState().setDate(null);
});
afterEach(() => {
  // сповіщення живуть у глобальному сховищі: не мають перейти в наступний тест
  notify.dismiss();
  vi.useRealTimers();
});

describe('Розпорядження: вікно публікації і документ, для якого його відкрили', () => {
  it('колега опублікував: вікно закривається з поясненням і не вискакує над новим виправленням', async () => {
    const user = userEvent.setup();
    renderPage();
    await openPublish(user);
    await api.post<OrderDto>(`/admin/orders/${(await serverDraft()).id}/publish`);
    await refresh();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await screen.findByText(GONE, undefined, WAIT)).toBeInTheDocument();

    await confirmOneMore();
    await refresh();
    expect(await screen.findByRole('button', { name: 'Опублікувати виправлення №36' }, WAIT)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('після цього інша дата відкривається без вікна публікації', async () => {
    const user = userEvent.setup();
    const router = renderPage();
    await openPublish(user);
    await api.post<OrderDto>(`/admin/orders/${(await serverDraft()).id}/publish`);
    await refresh();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await act(() => router.navigate(`/admin/orders?date=${NEXT_DAY}`));
    expect(await screen.findByText(/^На вівторок, 10\s+листопада підтверджених змін ще немає/, undefined, WAIT)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('людина пішла на іншу дату «Назад» — вікно закрите без пояснень: з чернеткою нічого не сталося', async () => {
    const user = userEvent.setup();
    const router = renderPage();
    await openPublish(user);
    await act(() => router.navigate(`/admin/orders?date=${NEXT_DAY}`));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await act(() => router.navigate(`/admin/orders?date=${DAY}`));
    expect(await screen.findByRole('button', { name: /^Опублікувати №36/ }, WAIT)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByText(GONE)).not.toBeInTheDocument();
  });

  it('«Назад» до архіву: над архівом вікна публікації немає, і пояснень теж', async () => {
    const user = userEvent.setup();
    const router = renderPage();
    await user.click(await screen.findByRole('radio', { name: 'Архів' }));
    await user.click(await screen.findByRole('button', { name: '№35' }, WAIT));
    await user.click(await screen.findByRole('button', { name: /^До понеділка/ }, WAIT));
    await openPublish(user);

    await act(() => router.navigate(-1));
    await waitFor(() => expect(router.state.location.search).toContain('view=archive'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.queryByText(GONE)).not.toBeInTheDocument();
  });

  it('відмова «Розпорядження вже опубліковане»: сторінка перечитує документ, і кнопки публікації більше немає', async () => {
    const user = userEvent.setup();
    renderPage();
    const dialog = await openPublish(user);
    // колега опублікував, а подія до сторінки не дійшла
    publishOrder((await serverDraft()).id, new Date());
    await publishIn(user, dialog);
    expect(await screen.findByText(/^№36 на понеділок/, undefined, WAIT)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Опублікувати/ })).not.toBeInTheDocument();
    expect(await screen.findByText(GONE, undefined, WAIT)).toBeInTheDocument();
  });

  it('виправлення вже опублікував колега, його чернетки немає (404): сторінка показує виправлене розпорядження', async () => {
    const user = userEvent.setup();
    publishOrder((await serverDraft()).id, new Date());
    await confirmOneMore();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Опублікувати виправлення №36' }, WAIT));
    const dialog = await screen.findByRole('dialog', { name: 'Опублікувати виправлення?' });
    publishOrder((await serverDraft()).id, new Date());
    await publishIn(user, dialog);
    expect(await screen.findByText(/^№36 на понеділок.*виправлено/, undefined, WAIT)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Опублікувати/ })).not.toBeInTheDocument();
  });

  it('сервер опублікував, а відповідь загубилась: сторінка показує №36, а не пропонує публікувати вдруге', async () => {
    const user = userEvent.setup();
    server.use(
      http.post(apiPath('/admin/orders/:id/publish'), ({ params }) => {
        publishOrder(String(params.id), new Date());
        return problem({ status: 504 });
      }),
    );
    renderPage();
    await publishIn(user, await openPublish(user));
    expect(await screen.findByText(/^№36 на понеділок/, undefined, WAIT)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await screen.findByText(GONE, undefined, WAIT)).toBeInTheDocument();
  });

  it('власна публікація: лише «опубліковано», навіть коли свіжий документ приходить раніше за відповідь', async () => {
    const user = userEvent.setup();
    let answer = () => {};
    server.use(
      http.post(apiPath('/admin/orders/:id/publish'), async ({ params }) => {
        const published = publishOrder(String(params.id), new Date());
        await new Promise<void>((resolve) => {
          answer = resolve;
        });
        return HttpResponse.json(published);
      }),
    );
    renderPage();
    await publishIn(user, await openPublish(user));
    await waitFor(async () => expect((await serverDraft()).status).toBe('PUBLISHED'));
    await refresh();
    expect(await screen.findByText(/^№36 на понеділок/, undefined, WAIT)).toBeInTheDocument();
    answer();
    expect(await screen.findByText('Розпорядження №36 опубліковано', undefined, WAIT)).toBeInTheDocument();
    expect(screen.queryByText(GONE)).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
