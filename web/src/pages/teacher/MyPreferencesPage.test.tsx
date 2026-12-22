import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notify } from '@/components/ui';
import { TooltipProvider } from '@/components/ui/Tooltip';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { resetMockStores } from '@/mocks/store';
import { useConfirmStore } from '@/stores/confirm';
import MyPreferencesPage from './MyPreferencesPage';

const WAIT = { timeout: 10_000 };

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  // сторінка тримає незбережене через useBlocker — потрібен роутер з даними
  const router = createMemoryRouter([{ path: '/me/preferences', element: <MyPreferencesPage /> }, { path: '/me/absences', element: null }], { initialEntries: ['/me/preferences'] });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <RouterProvider router={router} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return { ...view, queryClient, router };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  // середа 18.11: 4КІ1 на НС (16–27.11), тож у датованому розкладі цих двох тижнів її пар немає
  vi.setSystemTime(new Date('2026-11-18T08:00:00Z'));
  resetMockStores();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('сторінка «Побажання»', () => {
  it('мої пари — з базового розкладу семестру: групи на НС теж є', { timeout: 20_000 }, async () => {
    renderPage();
    // 4КІ1 · СТП у вівторок, 3 пара — постійний слот Кренціна, хоч група цього й наступного тижня на НС
    expect(await screen.findByRole('button', { name: /^Вівторок, 3 пара.*Ваші пари тут: 4КІ1 · СТП/ }, WAIT)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Понеділок, 2 пара.*4КІ1 · СТП/ })).toBeInTheDocument();
  });

  it('незбережена сітка: перезавантаження чи закриття вкладки браузер спершу перепитує', { timeout: 20_000 }, async () => {
    const user = userEvent.setup();
    renderPage();
    const unloadBlocked = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const cell = await screen.findByRole('button', { name: /^Вівторок, 1 пара/ }, WAIT);
    expect(unloadBlocked()).toBe(false);
    await user.click(cell);
    expect(screen.getByRole('region', { name: 'Незбережені зміни' })).toHaveTextContent('1 клітинка');
    expect(unloadBlocked()).toBe(true);
    // повернули як було — питати нема про що
    await user.click(cell);
    await user.click(cell);
    expect(unloadBlocked()).toBe(false);
  });

  it('перехід в інший розділ питає тими самими словами, що й панель: «Не збережено: 1 клітинка»', { timeout: 20_000 }, async () => {
    const user = userEvent.setup();
    const { router } = renderPage();
    await user.click(await screen.findByRole('button', { name: /^Вівторок, 1 пара/ }, WAIT));
    act(() => void router.navigate('/me/absences'));
    await waitFor(() => expect(useConfirmStore.getState().current).not.toBeNull());
    expect(useConfirmStore.getState().current).toMatchObject({ title: 'Піти без збереження?', description: expect.stringMatching(/^Не збережено: 1\sклітинка\.$/) });
    act(() => useConfirmStore.getState().settle(false));
  });

  it('панель «Не збережено» ховається після збереження чи скасування — фокус повертається на клітинку сітки', { timeout: 20_000 }, async () => {
    const user = userEvent.setup();
    renderPage();
    const cell = await screen.findByRole('button', { name: /^Вівторок, 1 пара/ }, WAIT);
    await user.click(cell);
    const bar = screen.getByRole('region', { name: 'Незбережені зміни' });
    within(bar).getByRole('button', { name: 'Зберегти' }).focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(bar).toHaveClass('hidden'), WAIT);
    expect(screen.getByRole('button', { name: /^Вівторок, 1 пара/ })).toHaveFocus();

    await user.keyboard('{Enter}');
    within(bar).getByRole('button', { name: 'Скасувати' }).focus();
    await user.keyboard('{Enter}');
    expect(bar).toHaveClass('hidden');
    expect(screen.getByRole('button', { name: /^Вівторок, 1 пара/ })).toHaveFocus();
  });
});

describe('«Побажання»: незбережене не зникає', () => {
  const cell = (name: RegExp) => screen.findByRole('button', { name }, WAIT);
  const bar = () => screen.getByRole('region', { name: 'Незбережені зміни' });

  it('клітинка, змінена під час збереження, лишається незбереженою', { timeout: 20_000 }, async () => {
    let answer: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (answer = resolve));
    server.use(http.put(apiPath('/me/preferences'), async ({ request }) => HttpResponse.json((await gate, await request.json()) as object[])));
    const success = vi.spyOn(notify, 'success');
    const user = userEvent.setup();
    renderPage();
    await user.click(await cell(/^Вівторок, 1 пара/));
    await user.click(within(bar()).getByRole('button', { name: 'Зберегти' }));
    await user.click(await cell(/^Середа, 1 пара/));
    const marked = (await cell(/^Середа, 1 пара/)).getAttribute('aria-label');
    await act(async () => {
      answer();
      await gate;
    });
    await waitFor(() => expect(success).toHaveBeenCalledWith('Побажання збережено', expect.anything()));
    expect(screen.getByRole('button', { name: /^Середа, 1 пара/ })).toHaveAttribute('aria-label', marked);
    expect(bar()).not.toHaveClass('hidden');
    expect(bar()).toHaveTextContent('1 клітинка');
  });

  it('нова клітинка після «Скасувати» закриває сповіщення, і повернення старої чернетки її вже не стирає', { timeout: 20_000 }, async () => {
    const undo = vi.spyOn(notify, 'undo').mockReturnValue('toast-1');
    const dismiss = vi.spyOn(notify, 'dismiss');
    const user = userEvent.setup();
    renderPage();
    await user.click(await cell(/^Вівторок, 1 пара/));
    await user.click(within(bar()).getByRole('button', { name: 'Скасувати' }));
    expect(dismiss).not.toHaveBeenCalled();
    await user.click(await cell(/^Середа, 1 пара/));
    const marked = (await cell(/^Середа, 1 пара/)).getAttribute('aria-label');
    expect(dismiss).toHaveBeenCalledWith('toast-1');
    act(() => undo.mock.calls[0]?.[1].onUndo());
    expect(screen.getByRole('button', { name: /^Середа, 1 пара/ })).toHaveAttribute('aria-label', marked);
  });

  it('«Скасувати» без нових змін і далі можна повернути', { timeout: 20_000 }, async () => {
    const undo = vi.spyOn(notify, 'undo');
    const user = userEvent.setup();
    renderPage();
    await user.click(await cell(/^Вівторок, 1 пара/));
    await user.click(within(bar()).getByRole('button', { name: 'Скасувати' }));
    act(() => undo.mock.calls[0]?.[1].onUndo());
    expect(bar()).toHaveTextContent('1 клітинка');
  });

  it('фонове оновлення не вдалося — сітка й «Зберегти» лишаються', { timeout: 20_000 }, async () => {
    const user = userEvent.setup();
    const { queryClient } = renderPage();
    await user.click(await cell(/^Вівторок, 1 пара/));
    server.use(http.get(apiPath('/*'), () => problem({ status: 503, detail: 'Збій' })));
    await act(() => queryClient.refetchQueries());
    expect(within(bar()).getByRole('button', { name: 'Зберегти' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Не вдалося оновити побажання, показано попередні дані.');
  });
});
