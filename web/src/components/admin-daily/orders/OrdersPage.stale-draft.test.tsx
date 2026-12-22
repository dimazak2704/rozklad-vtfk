/**
 * Опублікована чернетка не лишається в памʼяті сторінки: поки свіжа ще їде, примітку в неї не впишеш — документа, до
 * якого вона пішла б, уже немає. Кеш — як у застосунку (10 хвилин), відповідь про чернетку — повільна.
 */
import { QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import { useLiveConnection } from '@/api/live';
import { createQueryClient } from '@/api/queryClient';
import type { ChangeDto, OrderDto } from '@/api/types';
import { notify } from '@/components/ui/toast';
import { ToasterHost } from '@/components/ui/ToasterHost';
import { TooltipProvider } from '@/components/ui/Tooltip';
import { emitServerEvent, openEventStreams } from '@/mocks/events';
import { draftFor, publishOrder } from '@/mocks/handlers/admin-daily/order-commands';
import { toSummary } from '@/mocks/handlers/admin-daily/orders';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { resetMockStores } from '@/mocks/store';
import OrdersPage from '@/pages/admin/OrdersPage';
import { useWorkingDateStore } from '@/stores/date';

const DAY = '2026-11-09';
const WAIT = { timeout: 10_000 };
const NOTE = 'Практика у спортзалі';

vi.setConfig({ testTimeout: 20_000 });

function Live() {
  useLiveConnection(true);
  return null;
}

/** `live` — потік подій зʼєднано; без нього сторінка про чужу публікацію не дізнається. */
function renderPage({ live = false } = {}) {
  const router = createMemoryRouter(
    [
      { path: '/admin/orders', element: <OrdersPage /> },
      { path: '/admin/changes', element: <h1>Заміни</h1> },
    ],
    { initialEntries: [`/admin/orders?date=${DAY}`] },
  );
  render(
    <QueryClientProvider client={createQueryClient()}>
      <TooltipProvider>
        {live ? <Live /> : null}
        <RouterProvider router={router} />
        <ToasterHost />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return router;
}

/** Відтепер чернетка на дату їде, доки її не відпустять. */
function holdDraft() {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const asked = vi.fn();
  server.use(
    http.get(apiPath('/admin/orders/draft'), async () => {
      asked();
      await held;
      return HttpResponse.json(draftFor(DAY, new Date()));
    }),
  );
  return { release, asked };
}

const addNote = () => screen.queryByRole('button', { name: 'Додати примітку' });
const correctionOpen = () => screen.findByRole('button', { name: 'Опублікувати виправлення №36' }, WAIT);

async function openPublish(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: /^Опублікувати №36/ }, WAIT));
  return screen.findByRole('dialog', { name: 'Опублікувати розпорядження?' });
}
const publishIn = (user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) =>
  user.click(within(dialog).getByRole('button', { name: /^Опублікувати/ }));

async function confirmOneMore() {
  const [pending] = await api.get<ChangeDto[]>('/admin/changes', { date: DAY, status: 'PENDING_CONFIRMATION' });
  if (!pending) throw new Error('У демо-ранку має бути заміна в очікуванні');
  await api.post<ChangeDto>(`/admin/changes/${pending.id}/confirm`);
}

async function leave(router: ReturnType<typeof renderPage>) {
  await act(() => router.navigate('/admin/changes'));
  await screen.findByRole('heading', { name: 'Заміни' }, WAIT);
}

/** Повертається на сторінку й дочекується, що вона вже щось показує, а свіжа чернетка ще в дорозі. */
async function comeBack(router: ReturnType<typeof renderPage>, asked: ReturnType<typeof vi.fn>) {
  asked.mockClear();
  await act(() => router.navigate(`/admin/orders?date=${DAY}`));
  await waitFor(() => expect(asked).toHaveBeenCalled(), WAIT);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
  vi.setSystemTime(new Date('2026-11-09T05:40:00Z'));
  resetMockStores();
  useWorkingDateStore.getState().setDate(null);
});
afterEach(() => {
  notify.dismiss();
  vi.useRealTimers();
});

describe('Розпорядження: чернетка, яку вже опублікували', () => {
  it('опублікували, пішли раніше, ніж сторінка перечиталась, підтвердили ще заміну й повернулись: примітка — лише у виправлення', async () => {
    const user = userEvent.setup();
    const router = renderPage();
    const dialog = await openPublish(user);
    const { release, asked } = holdDraft();
    await publishIn(user, dialog);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument(), WAIT);
    await leave(router);
    await confirmOneMore();

    await comeBack(router, asked);
    expect(addNote()).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Опублікувати №/ })).not.toBeInTheDocument();

    release();
    await correctionOpen();
    await user.click(screen.getByRole('button', { name: 'Додати примітку' }));
    await user.type(screen.getAllByRole('textbox', { name: /^Примітка \d+$/ }).at(-1) as HTMLElement, NOTE);
    await user.click(screen.getByRole('button', { name: 'Зберегти примітки' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Зберегти примітки' })).not.toBeInTheDocument(), WAIT);
    expect((await api.get<OrderDto>('/admin/orders/draft', { date: DAY })).notes).toContain(NOTE);
  });

  it('опублікував колега, сторінка відкрита: подія одразу забирає чернетку, а написане лишається', async () => {
    const user = userEvent.setup();
    renderPage({ live: true });
    await user.click(await screen.findByRole('button', { name: 'Додати примітку' }, WAIT));
    await user.type(screen.getByRole('textbox', { name: 'Примітка 1' }), NOTE);
    await waitFor(() => expect(openEventStreams()).toBeGreaterThan(0), WAIT);
    const { release } = holdDraft();
    act(() => void publishOrder(draftFor(DAY, new Date()).id, new Date()));
    await waitFor(() => expect(addNote()).not.toBeInTheDocument(), WAIT);
    release();
    expect(await screen.findByRole('region', { name: 'Незбережені примітки' }, WAIT)).toHaveTextContent(NOTE);
  });

  it('подія про розпорядження, чиє виправлення вже пишуть, редактора не чіпає', async () => {
    const user = userEvent.setup();
    const published = publishOrder(draftFor(DAY, new Date()).id, new Date());
    await confirmOneMore();
    renderPage({ live: true });
    await correctionOpen();
    await user.click(screen.getByRole('button', { name: 'Додати примітку' }));
    const field = screen.getAllByRole('textbox', { name: /^Примітка \d+$/ }).at(-1) as HTMLElement;
    await user.type(field, NOTE);
    await waitFor(() => expect(openEventStreams()).toBeGreaterThan(0), WAIT);
    const { release, asked } = holdDraft();
    act(() => emitServerEvent('order.published', toSummary(published)));
    await waitFor(() => expect(asked).toHaveBeenCalled(), WAIT);
    expect(field).toHaveFocus();
    expect(field).toHaveValue(NOTE);
    release();
  });

  it('опублікував колега, поки ми були в іншому розділі, а подія не дійшла: старої чернетки немає', async () => {
    const router = renderPage();
    await screen.findByRole('button', { name: 'Додати примітку' }, WAIT);
    await leave(router);
    publishOrder(draftFor(DAY, new Date()).id, new Date());
    const { release, asked } = holdDraft();
    await comeBack(router, asked);
    expect(addNote()).not.toBeInTheDocument();
    release();
    await waitFor(() => expect(screen.getByText(/^№36 на понеділок/)).toBeInTheDocument(), WAIT);
  });

  it('чернетку відкривали за посиланням, а опублікували її, поки ми були деінде: у стару копію приміток не пишемо', async () => {
    const { id } = draftFor(DAY, new Date());
    const router = renderPage();
    await act(() => router.navigate(`/admin/orders?date=${DAY}&order=${id}`));
    await screen.findByRole('button', { name: 'Додати примітку' }, WAIT);
    await leave(router);
    const published = publishOrder(id, new Date());
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get(apiPath('/admin/orders/:id'), async ({ params }) => {
        if (params.id !== id) return undefined;
        await held;
        return HttpResponse.json(published);
      }),
    );
    await act(() => router.navigate(`/admin/orders?date=${DAY}&order=${id}`));
    await screen.findByRole('heading', { name: 'Розпорядження' }, WAIT);
    expect(addNote()).not.toBeInTheDocument();
    release();
    await waitFor(() => expect(screen.getByText(/^№36 на понеділок/)).toBeInTheDocument(), WAIT);
    expect(addNote()).not.toBeInTheDocument();
  });

  describe('відповідь про публікацію загубилась', () => {
    beforeEach(() => {
      server.use(
        http.post(apiPath('/admin/orders/:id/publish'), ({ params }) => {
          publishOrder(String(params.id), new Date());
          return problem({ status: 504 });
        }),
      );
    });

    it('вікно закрили раніше, ніж сторінка перечиталась: приміток не пишемо, доки не знаємо, що з чернеткою', async () => {
      const user = userEvent.setup();
      renderPage();
      const dialog = await openPublish(user);
      const { release } = holdDraft();
      await publishIn(user, dialog);
      await user.click(await within(dialog).findByRole('button', { name: 'Скасувати' }, WAIT));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument(), WAIT);
      expect(addNote()).not.toBeInTheDocument();
      expect(screen.getByText('Примітки відкриються, щойно стане відомо, чи розпорядження вже опубліковане.')).toBeInTheDocument();
      release();
      await waitFor(() => expect(screen.getByText(/^№36 на понеділок/)).toBeInTheDocument(), WAIT);
    });

    it('пішли й повернулись: старої чернетки вже немає', async () => {
      const user = userEvent.setup();
      const router = renderPage();
      const dialog = await openPublish(user);
      const { release, asked } = holdDraft();
      await publishIn(user, dialog);
      await within(dialog).findByRole('alert', undefined, WAIT);
      await leave(router);
      await comeBack(router, asked);
      expect(addNote()).not.toBeInTheDocument();
      release();
      await waitFor(() => expect(screen.getByText(/^№36 на понеділок/)).toBeInTheDocument(), WAIT);
    });
  });

  it('сервер відмовив, а чернетка та сама: після перечитування примітки знову пишуть', async () => {
    const user = userEvent.setup();
    server.use(http.post(apiPath('/admin/orders/:id/publish'), () => problem({ status: 503 })));
    renderPage();
    const dialog = await openPublish(user);
    await publishIn(user, dialog);
    await user.click(await within(dialog).findByRole('button', { name: 'Скасувати' }, WAIT));
    expect(await screen.findByRole('button', { name: 'Додати примітку' }, WAIT)).toBeInTheDocument();
  });
});
