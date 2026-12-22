/**
 * «Розпорядження» і стан дня: що ще чекає відповіді (і посилання саме на цю зміну), «Вичитано» у вікні публікації,
 * відмова публікації, коли людина вже пішла, невдале оновлення, паперовий документ і пошук архіву в адресі.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import { qk } from '@/api/queryKeys';
import type { ChangeDto, CreateChangeRequest, GroupRef, OrderDto, TeacherRef } from '@/api/types';
import { ConfirmDialogHost } from '@/components/ui/ConfirmDialogHost';
import { notify } from '@/components/ui/toast';
import { ToasterHost } from '@/components/ui/ToasterHost';
import { TooltipProvider } from '@/components/ui/Tooltip';
import { DISCIPLINES } from '@/mocks/fixtures';
import { createChange } from '@/mocks/handlers/admin-daily/change-commands';
import { draftFor, importPaperOrder, publishOrder } from '@/mocks/handlers/admin-daily/order-commands';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { resetMockStores } from '@/mocks/store';
import OrdersPage from '@/pages/admin/OrdersPage';
import { useWorkingDateStore } from '@/stores/date';

/** День без відсутніх: на ньому лише те, що додасть тест. */
const DAY = '2026-11-12';
const DEMO = '2026-11-09';
const WAIT = { timeout: 10_000 };

vi.setConfig({ testTimeout: 20_000 });

let queryClient: QueryClient;

function renderAt(path: string, before: string[] = []) {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const entries = [...before, path];
  const router = createMemoryRouter(
    [
      { path: '/admin/orders', element: <OrdersPage /> },
      { path: '/admin', element: <h1>Сьогодні</h1> },
    ],
    { initialEntries: entries, initialIndex: entries.length - 1 },
  );
  const view = render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <RouterProvider router={router} />
        <ConfirmDialogHost />
        <ToasterHost />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return { router, ...view };
}

async function add(patch: Partial<CreateChangeRequest>): Promise<ChangeDto> {
  const teacher = (await api.get<TeacherRef[]>('/public/teachers')).find((t) => t.shortName.startsWith('Алексєєнко'));
  const group = (await api.get<GroupRef[]>('/public/groups')).find((g) => g.code === '1ЕА1');
  return createChange(
    {
      kind: 'ADDITIONAL',
      date: DAY,
      pairFrom: 6,
      pairTo: 6,
      groupId: group?.id,
      newTeacherId: teacher?.id,
      newDisciplineId: DISCIPLINES[0]?.id,
      reasonCode: 'OTHER',
      reasonText: 'Додаткова пара',
      ...patch,
    },
    new Date(),
  );
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-09T05:40:00Z'));
  resetMockStores();
  useWorkingDateStore.getState().setDate(null);
});
afterEach(() => {
  notify.dismiss();
  vi.useRealTimers();
});

describe('Розпорядження: що ще чекає відповіді', () => {
  it('одна додаткова пара чекає — «До замін» веде просто до неї; дві — на день', async () => {
    const extra = await add({});
    const { unmount } = renderAt(`/admin/orders?date=${DAY}`);
    expect(await screen.findByText('Ще не вирішено · 1', undefined, WAIT)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('link', { name: 'До замін' })).toHaveAttribute('href', `/admin/changes?date=${DAY}&change=${extra.id}`));
    unmount();

    await add({ pairFrom: 7, pairTo: 7 });
    renderAt(`/admin/orders?date=${DAY}`);
    expect(await screen.findByText('Ще не вирішено · 2', undefined, WAIT)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'До замін' })).toHaveAttribute('href', `/admin/changes?date=${DAY}`);
  });

  it('після публікації незакрите лишається на сторінці документа, а минулого дня вже нічого не просить', async () => {
    publishOrder(draftFor(DEMO, new Date()).id, new Date());
    const { unmount } = renderAt(`/admin/orders?date=${DEMO}`);
    expect(await screen.findByText(/^№36 на понеділок/, undefined, WAIT)).toBeInTheDocument();
    expect(await screen.findByText(/^Ще не вирішено · \d+$/, undefined, WAIT)).toBeInTheDocument();
    unmount();

    vi.setSystemTime(new Date('2026-11-13T08:00:00Z'));
    renderAt(`/admin/orders?date=${DEMO}`);
    expect(await screen.findByText(/^№36 на понеділок/, undefined, WAIT)).toBeInTheDocument();
    await waitFor(() => expect(queryClient.isFetching()).toBe(0), WAIT);
    expect(screen.queryByText(/^Ще не вирішено/)).not.toBeInTheDocument();
  });
});

describe('Розпорядження: «Вичитано» у вікні публікації', () => {
  const WARNING = 'За «Вичитано» знімуться й усі наступні пари цієї дисципліни в групи до кінця семестру.';

  it('у чернетці є «Вичитано» — вікно каже про наступні пари; без нього — ні', async () => {
    const user = userEvent.setup();
    const open = async (day: string) => {
      const view = renderAt(`/admin/orders?date=${day}`);
      await user.click(await screen.findByRole('button', { name: /^Опублікувати №/ }, WAIT));
      return { dialog: await screen.findByRole('dialog'), ...view };
    };
    const plain = await open(DEMO);
    expect(within(plain.dialog).queryByText(WARNING)).not.toBeInTheDocument();
    plain.unmount();

    const group = (await api.get<GroupRef[]>('/public/groups')).find((g) => g.code === '1ЕА1');
    const schedule = await api.get<{ days: Array<{ lessons: Array<{ id: string; pair: number; subgroup: number }> }> }>(`/public/schedule/group/${group?.id}`, { from: DAY, to: DAY });
    const lesson = schedule.days[0]?.lessons[0];
    if (!lesson) throw new Error('У 1ЕА1 цього дня має бути пара');
    await add({
      kind: 'DISCIPLINE_FINISHED',
      pairFrom: lesson.pair,
      pairTo: null,
      subgroup: lesson.subgroup,
      originalLessonId: lesson.id,
      newTeacherId: null,
      newDisciplineId: null,
      reasonCode: 'FINISHED',
      reasonText: null,
    });
    const { dialog, unmount } = await open(DAY);
    expect(await within(dialog).findByText(WARNING, undefined, WAIT)).toBeInTheDocument();
    unmount();

    // змін дати не вдалося завантажити — рядок «Вичит.» у документі все одно є, тож попередження теж
    server.use(http.get(apiPath('/admin/changes'), () => problem({ status: 503 })));
    const blind = await open(DAY);
    expect(await within(blind.dialog).findByText(WARNING, undefined, WAIT)).toBeInTheDocument();
  });

  it('виправлення з уже опублікованим «Вичитано» вдруге про наступні пари не каже', async () => {
    const user = userEvent.setup();
    const group = (await api.get<GroupRef[]>('/public/groups')).find((g) => g.code === '1ЕА1');
    const schedule = await api.get<{ days: Array<{ lessons: Array<{ id: string; pair: number; subgroup: number }> }> }>(`/public/schedule/group/${group?.id}`, { from: DAY, to: DAY });
    const lesson = schedule.days[0]?.lessons[0];
    if (!lesson) throw new Error('У 1ЕА1 цього дня має бути пара');
    await add({
      kind: 'DISCIPLINE_FINISHED',
      pairFrom: lesson.pair,
      pairTo: null,
      subgroup: lesson.subgroup,
      originalLessonId: lesson.id,
      newTeacherId: null,
      newDisciplineId: null,
      reasonCode: 'FINISHED',
      reasonText: null,
    });
    publishOrder(draftFor(DAY, new Date()).id, new Date());
    // ще одна скасована пара — є що виправляти
    const second = schedule.days[0]?.lessons.find((other) => other.pair !== lesson.pair);
    if (!second) throw new Error('У 1ЕА1 цього дня має бути друга пара');
    await add({
      kind: 'CANCEL',
      pairFrom: second.pair,
      pairTo: null,
      subgroup: second.subgroup,
      originalLessonId: second.id,
      newTeacherId: null,
      newDisciplineId: null,
      reasonCode: 'OTHER',
      reasonText: 'Захід',
    });
    renderAt(`/admin/orders?date=${DAY}`);
    await user.click(await screen.findByRole('button', { name: /^Опублікувати виправлення №/ }, WAIT));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(queryClient.isFetching()).toBe(0), WAIT);
    expect(within(dialog).queryByText(WARNING)).not.toBeInTheDocument();
  });
});

describe('Розпорядження: публікацію відхилено', () => {
  /** Публікація, що чекає на `answer()` і тоді відповідає відмовою. */
  function refuseLater() {
    let answer = () => {};
    server.use(
      http.post(apiPath('/admin/orders/:id/publish'), async () => {
        await new Promise<void>((resolve) => {
          answer = resolve;
        });
        return problem({ status: 422, detail: 'У розкладі є конфлікти.' });
      }),
    );
    return () => answer();
  }

  async function publish(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole('button', { name: /^Опублікувати №36/ }, WAIT));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^Опублікувати/ }));
    return dialog;
  }
  const TOAST = /^Не вдалося опублікувати розпорядження на понеділок, 9\s+листопада/;

  it.each([
    ['в інший розділ', '/admin'],
    ['на іншу дату', `/admin/orders?date=${DAY}`],
    ['в архів', `/admin/orders?date=${DEMO}&view=archive`],
  ])('людина пішла «Назад» %s, поки надсилалося, — про відмову каже сповіщення', async (_, previous) => {
    const answer = refuseLater();
    const user = userEvent.setup();
    const { router } = renderAt(`/admin/orders?date=${DEMO}`, [previous]);
    await publish(user);
    await act(() => router.navigate(-1));
    answer();
    expect(await screen.findByText(TOAST, undefined, WAIT)).toBeInTheDocument();
    expect(screen.getByText('У розкладі є конфлікти.')).toBeInTheDocument();
  });

  it('людина лишилася — відмова у вікні, без другого повідомлення', async () => {
    const answer = refuseLater();
    const user = userEvent.setup();
    renderAt(`/admin/orders?date=${DEMO}`);
    const dialog = await publish(user);
    answer();
    expect(await within(dialog).findByText('У розкладі є конфлікти.', undefined, WAIT)).toBeInTheDocument();
    expect(screen.queryByText(TOAST)).not.toBeInTheDocument();
  });
});

describe('Розпорядження: не вдалося лише оновити', () => {
  it('документ лишається, а замість помилки — тихий рядок; оновилося — рядка немає', async () => {
    const user = userEvent.setup();
    renderAt(`/admin/orders?date=${DEMO}`);
    expect(await screen.findByRole('button', { name: /^Опублікувати №36/ }, WAIT)).toBeInTheDocument();
    server.use(http.get(apiPath('/admin/orders/draft'), () => problem({ status: 503 })));
    await act(() => queryClient.invalidateQueries({ queryKey: qk.admin.orders.all }));

    expect(await screen.findByText(/Не вдалося оновити розпорядження, показано попередні дані\./, undefined, WAIT)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Опублікувати №36/ })).toBeInTheDocument();

    server.resetHandlers();
    await user.click(screen.getByRole('button', { name: 'Оновити' }));
    await waitFor(() => expect(screen.queryByText(/показано попередні дані/)).not.toBeInTheDocument(), WAIT);
  });
});

describe('Розпорядження: паперовий документ', () => {
  it('видаляється на власній сторінці після підтвердження, і сторінка показує документ дати', async () => {
    const paper = importPaperOrder(
      {
        number: 29,
        date: '2026-10-07',
        kind: 'ORDER',
        parentNumber: null,
        rows: [],
        notes: ['1ЕА1 – практика'],
      } as unknown as Parameters<typeof importPaperOrder>[0],
      new Date(),
    );
    const user = userEvent.setup();
    renderAt('/admin/orders?date=2026-10-07');
    expect(await screen.findByText(/^№29 на /, undefined, WAIT)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Видалити імпортоване' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText('№29 на 07.10.2026')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Видалити' }));

    expect(await screen.findByText('Імпортоване розпорядження №29 видалено', undefined, WAIT)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText(/^№29 на /)).not.toBeInTheDocument(), WAIT);
    expect(await screen.findByText(/^(Чернетка на середу|На середу, 7\s+жовтня підтверджених змін ще немає)/, undefined, WAIT)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await expect(api.get<OrderDto>(`/admin/orders/${paper.orderId}`)).rejects.toMatchObject({ status: 404 });
  });
});

describe('Розпорядження: пошук архіву в адресі', () => {
  it('пошук і дати переживають перезавантаження й не додають кроків «Назад»', async () => {
    const user = userEvent.setup();
    const { router, unmount } = renderAt('/admin/orders?view=archive', ['/admin']);
    await user.type(await screen.findByRole('textbox', { name: 'Пошук' }), '35');
    await user.click(screen.getByRole('button', { name: 'За датами' }));
    await user.type(screen.getByRole('textbox', { name: 'Від' }), '01.10.2026');
    await user.tab();
    await waitFor(() => expect(new URLSearchParams(router.state.location.search).get('from')).toBe('2026-10-01'));
    await waitFor(() => expect(new URLSearchParams(router.state.location.search).get('q')).toBe('35'));
    const address = router.state.location.pathname + router.state.location.search;
    await act(() => router.navigate(-1));
    expect(await screen.findByRole('heading', { name: 'Сьогодні' })).toBeInTheDocument();
    unmount();

    renderAt(address);
    expect(await screen.findByRole('textbox', { name: 'Пошук' })).toHaveValue('35');
    expect(screen.getByRole('textbox', { name: 'Від' })).toHaveValue('01.10.2026');
    expect(await screen.findByRole('button', { name: '№35' }, WAIT)).toBeInTheDocument();
  });

  it('дату стерли й одразу набрали пошук: стара дата не повертається', async () => {
    const user = userEvent.setup();
    const { router } = renderAt('/admin/orders?view=archive&from=2026-10-01&to=2026-12-01');
    await user.clear(await screen.findByRole('textbox', { name: 'До' }));
    await user.type(screen.getByRole('textbox', { name: 'Пошук' }), '35');
    await waitFor(() => expect(router.state.location.search).toBe('?view=archive&from=2026-10-01&q=35'));
    expect(screen.getByRole('textbox', { name: 'До' })).toHaveValue('');
  });

  it('адресу змінили ззовні («Розпорядження» в меню, «Назад») — поля переймають її', async () => {
    const { router } = renderAt('/admin/orders?view=archive&q=35');
    expect(await screen.findByRole('textbox', { name: 'Пошук' })).toHaveValue('35');
    await act(() => router.navigate('/admin/orders?view=archive'));
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Пошук' })).toHaveValue(''));
    await act(() => router.navigate(-1));
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Пошук' })).toHaveValue('35'));
  });

  it('несправжня дата в адресі («?from=abc») у запит не йде', async () => {
    const asked: Array<string | null> = [];
    server.use(
      http.get(apiPath('/admin/orders'), ({ request }) => {
        asked.push(new URL(request.url).searchParams.get('from'));
        return HttpResponse.json({ items: [], page: 0, size: 10, total: 0 });
      }),
    );
    renderAt('/admin/orders?view=archive&from=abc');
    expect(await screen.findByText('Опублікованих розпоряджень ще немає', undefined, WAIT)).toBeInTheDocument();
    expect(asked).not.toContain('abc');
  });
});
