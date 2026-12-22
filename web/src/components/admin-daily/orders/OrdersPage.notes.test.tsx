/**
 * Незбережені примітки на сторінці «Розпорядження» не губляться мовчки: публікація спершу пропонує їх зберегти
 * (номер наскрізний, опубліковане змінюють лише виправленням), перехід в інший розділ чи на іншу дату питає підтвердження, а сусідній
 * документ тієї ж дати, архів і живі оновлення текст не стирають і не переносять в інший документ.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import { qk } from '@/api/queryKeys';
import type { ChangeDto, OrderDto } from '@/api/types';
import { ConfirmDialogHost } from '@/components/ui/ConfirmDialogHost';
import { ToasterHost } from '@/components/ui/ToasterHost';
import { TooltipProvider } from '@/components/ui/Tooltip';
import { useWorkingDate } from '@/hooks/useWorkingDate';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { resetMockStores } from '@/mocks/store';
import OrdersPage from '@/pages/admin/OrdersPage';
import { useConfirmStore } from '@/stores/confirm';
import { useWorkingDateStore } from '@/stores/date';

const DAY = '2026-11-09';
const WAIT = { timeout: 10_000 };
const NOTE = 'Практика у спортзалі';

vi.setConfig({ testTimeout: 20_000 });

/** Як верхня панель: перемикач дня пише дату через useWorkingDate (памʼять вкладки + адреса). */
function NextDay() {
  const { setDate } = useWorkingDate();
  return (
    <button type="button" onClick={() => setDate('2026-11-10')}>
      Наступний день
    </button>
  );
}

let queryClient: QueryClient;

/** Сторінка в data router (useBlocker) з хостами підтверджень і сповіщень, як у застосунку. */
function renderPage(path = '/admin/orders') {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const router = createMemoryRouter(
    [
      {
        path: '/admin/orders',
        element: (
          <>
            <NextDay />
            <OrdersPage />
          </>
        ),
      },
      { path: '/admin/changes', element: <h1>Заміни</h1> },
    ],
    { initialEntries: [path] },
  );
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <RouterProvider router={router} />
        <ConfirmDialogHost />
        <ToasterHost />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return router;
}

/** Інша людина щось змінила: SSE каже сторінці перечитати розпорядження. */
const refresh = () => act(() => queryClient.invalidateQueries({ queryKey: qk.admin.orders.all }));

async function typeNote(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: 'Додати примітку' }, WAIT));
  await user.type(screen.getByRole('textbox', { name: 'Примітка 1' }), NOTE);
}

const serverDraft = () => api.get<OrderDto>('/admin/orders/draft', { date: DAY });
const serverOrder = (id: string) => api.get<OrderDto>(`/admin/orders/${id}`);
const serverNotes = async () => (await serverDraft()).notes;

/** №36 опубліковано, а після нього підтверджено ще одну заміну: на дату є документ і чернетка його виправлення. */
async function publishedWithCorrection() {
  const draft = await serverDraft();
  const published = await api.post<OrderDto>(`/admin/orders/${draft.id}/publish`);
  const [pending] = await api.get<ChangeDto[]>('/admin/changes', { date: DAY, status: 'PENDING_CONFIRMATION' });
  if (!pending) throw new Error('У демо-ранку має бути заміна в очікуванні');
  await api.post<ChangeDto>(`/admin/changes/${pending.id}/confirm`);
  return { published, correction: await serverDraft() };
}

const documentTab = (name: RegExp) => within(screen.getByRole('group', { name: 'Документи на цю дату' })).getByRole('button', { name });
const lastNote = () => screen.getAllByRole('textbox', { name: /^Примітка \d+$/ }).at(-1);

/** Відкриває виправлення №36 і дописує примітку, не зберігаючи. */
async function typeIntoCorrection(user: ReturnType<typeof userEvent.setup>) {
  await screen.findByRole('heading', { level: 2, name: 'Примітки' }, WAIT);
  await waitFor(() => expect(documentTab(/^Виправлення №36/)).toHaveAttribute('aria-pressed', 'true'), WAIT);
  await user.click(screen.getByRole('button', { name: 'Додати примітку' }));
  await user.type(lastNote() as HTMLElement, NOTE);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-09T05:40:00Z'));
  // демо-ранок мока будується від поточного часу: скидаємо світ уже з підробленою датою
  resetMockStores();
  useWorkingDateStore.getState().setDate(null);
});
afterEach(() => {
  vi.useRealTimers();
  // вікно підтвердження живе в глобальному сховищі: незакрите не має перейти в наступний тест
  useConfirmStore.getState().settle(false);
});

describe('Розпорядження: незбережені примітки', () => {
  it('публікація з незбереженою приміткою спершу пропонує зберегти її, а «Залишитися» не відкриває публікацію', async () => {
    const user = userEvent.setup();
    renderPage();
    await typeNote(user);

    await user.click(screen.getByRole('button', { name: /^Опублікувати №/ }));
    const ask = await screen.findByRole('alertdialog', { name: 'Спершу зберегти примітки?' }, WAIT);
    // те саме правило, що й у вікні публікації: далі — лише виправленням
    expect(within(ask).getByText(/Після публікації його змінюють лише виправленням\.$/)).toBeInTheDocument();
    await user.click(within(ask).getByRole('button', { name: 'Залишитися' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(screen.queryByRole('dialog', { name: 'Опублікувати розпорядження?' })).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Примітка 1' })).toHaveValue(NOTE);
    expect(await serverNotes()).not.toContain(NOTE);

    await user.click(screen.getByRole('button', { name: /^Опублікувати №/ }));
    await user.click(within(await screen.findByRole('alertdialog', undefined, WAIT)).getByRole('button', { name: 'Зберегти примітки' }));
    expect(await screen.findByRole('dialog', { name: 'Опублікувати розпорядження?' }, WAIT)).toBeInTheDocument();
    expect(await serverNotes()).toContain(NOTE);
  });

  it('примітка, яку не можна зберегти, не відкриває публікацію: вікно пояснює, що не так', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Додати примітку' }, WAIT));
    const field = screen.getByRole('textbox', { name: 'Примітка 1' });
    await user.click(field);
    await user.paste('х'.repeat(501));

    await user.click(screen.getByRole('button', { name: /^Опублікувати №/ }));
    const ask = await screen.findByRole('alertdialog', undefined, WAIT);
    await user.click(within(ask).getByRole('button', { name: 'Зберегти примітки' }));
    expect(await within(ask).findByText('Примітки не збережено. Виправте їх і спробуйте ще раз.', undefined, WAIT)).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Опублікувати розпорядження?' })).not.toBeInTheDocument();
    expect(screen.getByText('Не довше 500 символів')).toBeInTheDocument();
  });

  it('перехід в інший розділ питає, і «Залишитися» лишає примітку на місці', async () => {
    const user = userEvent.setup();
    const router = renderPage();
    await typeNote(user);

    void router.navigate('/admin/changes');
    const ask = await screen.findByRole('alertdialog', { name: 'Піти без збереження?' }, WAIT);
    await user.click(within(ask).getByRole('button', { name: 'Залишитися' }));
    expect(router.state.location.pathname).toBe('/admin/orders');
    expect(screen.getByRole('textbox', { name: 'Примітка 1' })).toHaveValue(NOTE);

    void router.navigate('/admin/changes');
    await user.click(within(await screen.findByRole('alertdialog', undefined, WAIT)).getByRole('button', { name: 'Піти без збереження' }));
    expect(await screen.findByRole('heading', { name: 'Заміни' }, WAIT)).toBeInTheDocument();
  });

  it('інша робоча дата з верхньої панелі питає, і «Залишитися» не перемикає день навіть без дати в адресі', async () => {
    const user = userEvent.setup();
    const router = renderPage();
    await typeNote(user);

    await user.click(screen.getByRole('button', { name: 'Наступний день' }));
    const ask = await screen.findByRole('alertdialog', { name: 'Піти без збереження?' }, WAIT);
    await user.click(within(ask).getByRole('button', { name: 'Залишитися' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    // памʼять вкладки повернуто: інакше без ?date сторінка все одно показала б 10 листопада
    expect(useWorkingDateStore.getState().date).toBeNull();
    expect(router.state.location.search).toBe('');
    expect(screen.getByRole('textbox', { name: 'Примітка 1' })).toHaveValue(NOTE);

    await user.click(screen.getByRole('button', { name: 'Наступний день' }));
    await user.click(within(await screen.findByRole('alertdialog', undefined, WAIT)).getByRole('button', { name: 'Піти без збереження' }));
    await waitFor(() => expect(router.state.location.search).toBe('?date=2026-11-10'));
    expect(useWorkingDateStore.getState().date).toBe('2026-11-10');
  });

  it('збережені примітки не заважають ні переходу, ні публікації', async () => {
    const user = userEvent.setup();
    const router = renderPage();
    await typeNote(user);
    await user.click(screen.getByRole('button', { name: 'Зберегти примітки' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Зберегти примітки' })).not.toBeInTheDocument(), WAIT);

    await user.click(screen.getByRole('button', { name: /^Опублікувати №/ }));
    expect(await screen.findByRole('dialog', { name: 'Опублікувати розпорядження?' }, WAIT)).toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    await user.keyboard('{Escape}');

    await router.navigate('/admin/changes');
    expect(await screen.findByRole('heading', { name: 'Заміни' }, WAIT)).toBeInTheDocument();
  });
});

describe('Розпорядження: примітки сусідніх документів однієї дати', () => {
  it('виправлення №36 → розпорядження №36 → назад: текст на місці, у чужий документ не потрапив і зберігається у своєму', async () => {
    const user = userEvent.setup();
    const { published, correction } = await publishedWithCorrection();
    renderPage();
    await typeIntoCorrection(user);

    await user.click(documentTab(/^Розпорядження №36/));
    // опублікований документ приміток не редагує й чужого тексту не показує; вкладка чернетки каже, що там є незбережене
    await waitFor(() => expect(screen.queryByRole('textbox', { name: /^Примітка/ })).not.toBeInTheDocument(), WAIT);
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(documentTab(/^Виправлення №36/)).toHaveTextContent('не збережено');

    await user.click(documentTab(/^Виправлення №36/));
    await waitFor(() => expect(lastNote()).toHaveValue(NOTE), WAIT);
    await user.click(screen.getByRole('button', { name: 'Зберегти примітки' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Зберегти примітки' })).not.toBeInTheDocument(), WAIT);
    expect(documentTab(/^Виправлення №36/)).not.toHaveTextContent('не збережено');
    expect((await serverOrder(correction.id)).notes).toContain(NOTE);
    expect((await serverOrder(published.id)).notes).not.toContain(NOTE);
  });

  it('архів і документ з архіву текст не стирають, а сторінка каже, де він чекає', async () => {
    const user = userEvent.setup();
    const router = renderPage();
    await typeNote(user);

    await user.click(screen.getByRole('radio', { name: 'Архів' }));
    await user.click(await screen.findByRole('button', { name: '№35' }, WAIT));
    expect(await screen.findByText(/^Документ з архіву на 19\s+жовтня/, undefined, WAIT)).toBeInTheDocument();
    expect(screen.getByText('Там є незбережені примітки.')).toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();

    // «Назад» — в архів, ще раз «Документ» — у чернетку
    await act(() => router.navigate(-1));
    await user.click(screen.getByRole('radio', { name: 'Документ' }));
    await user.click(await screen.findByRole('button', { name: /^До понеділка/ }, WAIT));
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Примітка 1' })).toHaveValue(NOTE), WAIT);
    expect(await serverNotes()).not.toContain(NOTE);
  });

  it('поки пишуть, колега зберіг свою примітку: обидві на місці, й обидві зберігаються', async () => {
    const user = userEvent.setup();
    renderPage();
    await typeNote(user);

    const draft = await serverDraft();
    await api.put(`/admin/orders/${draft.id}/notes`, { notes: ['2КІ3 – практика'], version: draft.version });
    await refresh();
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Примітка 2' })).toHaveValue('2КІ3 – практика'), WAIT);
    expect(screen.getByRole('textbox', { name: 'Примітка 1' })).toHaveValue(NOTE);

    await user.click(screen.getByRole('button', { name: 'Зберегти примітки' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Зберегти примітки' })).not.toBeInTheDocument(), WAIT);
    expect(await serverNotes()).toEqual([NOTE, '2КІ3 – практика']);
  });

  it('збереження не вдалося: текст лишається; застаріла чернетка перечитується, і наступна спроба зберігає', async () => {
    const user = userEvent.setup();
    renderPage();
    await typeNote(user);

    server.use(http.put(apiPath('/admin/orders/:id/notes'), () => problem({ status: 503, detail: 'Сервіс тимчасово недоступний.' }), { once: true }));
    await user.click(screen.getByRole('button', { name: 'Зберегти примітки' }));
    expect(await screen.findByText('Не вдалося зберегти примітки', undefined, WAIT)).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Примітка 1' })).toHaveValue(NOTE);

    // колега зберіг раніше, а ця вкладка ще не знає
    const draft = await serverDraft();
    await api.put(`/admin/orders/${draft.id}/notes`, { notes: ['2КІ3 – практика'], version: draft.version });
    await user.click(screen.getByRole('button', { name: 'Зберегти примітки' }));
    expect(await screen.findByText(/^Чернетка щойно змінилася, а ваш текст на місці\./, undefined, WAIT)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Примітка 2' })).toHaveValue('2КІ3 – практика'), WAIT);
    await user.click(screen.getByRole('button', { name: 'Зберегти примітки' }));
    await waitFor(async () => expect(await serverNotes()).toEqual([NOTE, '2КІ3 – практика']), WAIT);
  });

  it('«Назад» із сусіднього документа називає, де лишився текст; «Залишитися» нічого не втрачає, відмова від тексту — лише явна', async () => {
    const user = userEvent.setup();
    await publishedWithCorrection();
    const router = renderPage();
    await typeIntoCorrection(user);
    await user.click(documentTab(/^Розпорядження №36/));

    void router.navigate('/admin/changes');
    const ask = await screen.findByRole('alertdialog', { name: 'Піти без збереження?' }, WAIT);
    expect(ask).toHaveTextContent('У документі «Виправлення №36» є незбережені примітки.');
    await user.click(within(ask).getByRole('button', { name: 'Залишитися' }));
    await user.click(documentTab(/^Виправлення №36/));
    await waitFor(() => expect(lastNote()).toHaveValue(NOTE), WAIT);

    // явна відмова: пішли без збереження — після повернення тексту немає
    void router.navigate('/admin/changes');
    await user.click(within(await screen.findByRole('alertdialog', undefined, WAIT)).getByRole('button', { name: 'Піти без збереження' }));
    await screen.findByRole('heading', { name: 'Заміни' }, WAIT);
    await act(() => router.navigate('/admin/orders'));
    await screen.findByRole('heading', { level: 2, name: 'Примітки' }, WAIT);
    expect(screen.queryByDisplayValue(NOTE)).not.toBeInTheDocument();
    expect(screen.queryByText(/не збережено/)).not.toBeInTheDocument();
  });

  it('«Скасувати зміни» прибирає лише незбережене, а порожнє поле — не правка й не питає при переході', async () => {
    const user = userEvent.setup();
    const router = renderPage();
    await typeNote(user);
    await user.click(screen.getByRole('button', { name: 'Скасувати зміни' }));
    expect(screen.queryByDisplayValue(NOTE)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Додати примітку' }));
    expect(screen.getByRole('textbox', { name: 'Примітка 1' })).toHaveValue('');
    expect(screen.queryByRole('button', { name: 'Зберегти примітки' })).not.toBeInTheDocument();
    await act(() => router.navigate('/admin/changes'));
    expect(await screen.findByRole('heading', { name: 'Заміни' }, WAIT)).toBeInTheDocument();
  });

  it('виправлення з приміткою, яку писали до переходу на сусідній документ, публікується разом з нею', async () => {
    const user = userEvent.setup();
    const { published } = await publishedWithCorrection();
    renderPage();
    await typeIntoCorrection(user);
    await user.click(documentTab(/^Розпорядження №36/));
    await user.click(documentTab(/^Виправлення №36/));

    await user.click(await screen.findByRole('button', { name: 'Опублікувати виправлення №36' }, WAIT));
    await user.click(within(await screen.findByRole('alertdialog', { name: 'Спершу зберегти примітки?' }, WAIT)).getByRole('button', { name: 'Зберегти примітки' }));
    const publish = await screen.findByRole('dialog', undefined, WAIT);
    await user.click(within(publish).getByRole('button', { name: /^Опублікувати/ }));
    await waitFor(async () => expect((await serverOrder(published.id)).revision).toBe(2), WAIT);
    expect((await serverOrder(published.id)).notes).toContain(NOTE);
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Незбережені примітки' })).not.toBeInTheDocument(), WAIT);
  });

  it('чернетку опублікував колега, поки писали: текст не зник і не потрапив у документ, його можна скопіювати й прибрати', async () => {
    const user = userEvent.setup();
    const { published, correction } = await publishedWithCorrection();
    renderPage();
    await typeIntoCorrection(user);

    await api.post(`/admin/orders/${correction.id}/publish`);
    await refresh();
    const lost = await screen.findByRole('region', { name: 'Незбережені примітки' }, WAIT);
    expect(lost).toHaveTextContent(NOTE);
    expect((await serverOrder(published.id)).notes).not.toContain(NOTE);

    await user.click(within(lost).getByRole('button', { name: 'Скопіювати' }));
    expect(await navigator.clipboard.readText()).toContain(NOTE);
    await user.click(within(lost).getByRole('button', { name: 'Прибрати' }));
    expect(screen.queryByRole('region', { name: 'Незбережені примітки' })).not.toBeInTheDocument();
  });
});
