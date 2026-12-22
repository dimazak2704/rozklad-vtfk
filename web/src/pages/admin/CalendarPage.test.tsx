import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfirmDialogHost } from '@/components/ui/ConfirmDialogHost';
import { TooltipProvider } from '@/components/ui/Tooltip';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { resetMockStores } from '@/mocks/store';
import CalendarPage from './CalendarPage';

vi.setConfig({ testTimeout: 20_000 });
beforeEach(() => resetMockStores());

const WAIT = { timeout: 10_000 };

/** Календар у роутері з даними (блокувальник виходу працює лише в ньому), прийшли з «Навантаження». */
function renderBells(queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })) {
  const router = createMemoryRouter(
    [
      { path: '/admin/load', element: <p>Навантаження</p> },
      { path: '/admin/calendar', element: <CalendarPage /> },
    ],
    { initialEntries: ['/admin/load', '/admin/calendar?tab=bells'], initialIndex: 1 },
  );
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <RouterProvider router={router} />
        <ConfirmDialogHost />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return router;
}

async function changeProfileName(user: ReturnType<typeof userEvent.setup>) {
  const name = await screen.findByRole('textbox', { name: /Назва профілю/ }, WAIT);
  await user.clear(name);
  await user.type(name, 'Змінена назва');
  expect(screen.getByText('Є незбережені зміни')).toBeInTheDocument();
  return name;
}

describe('Календар → Дзвінки: змінений час не зникає мовчки', () => {
  it('фонове оновлення не вдалося — форма з введеним лишається', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    const user = userEvent.setup();
    renderBells(queryClient);
    await changeProfileName(user);
    server.use(http.get(apiPath('/*'), () => problem({ status: 503, detail: 'Збій' })));
    await act(async () => {
      await queryClient.refetchQueries();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.getByRole('textbox', { name: /Назва профілю/ })).toHaveValue('Змінена назва');
    expect(screen.getByText('Є незбережені зміни')).toBeInTheDocument();
  });

  it('інший профіль: «Лишитися» тримає введене, «Перейти без збереження» відкриває вибраний профіль', async () => {
    const user = userEvent.setup();
    renderBells();
    const name = await changeProfileName(user);
    const profiles = screen.getByRole('list', { name: 'Профілі дзвінків' });
    const other = within(profiles).getAllByRole('button')[1];
    if (!other) throw new Error('у мок-API лише один профіль дзвінків');
    const otherName = other.querySelector('span')?.textContent ?? '';

    await user.click(other);
    const ask = await screen.findByRole('alertdialog', { name: 'Перейти без збереження?' }, WAIT);
    await user.click(within(ask).getByRole('button', { name: 'Лишитися' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(name).toHaveValue('Змінена назва');

    await user.click(other);
    await user.click(await screen.findByRole('button', { name: 'Перейти без збереження' }, WAIT));
    await waitFor(() => expect(screen.getByRole('textbox', { name: /Назва профілю/ })).toHaveValue(otherName));
    expect(screen.queryByText('Є незбережені зміни')).toBeNull();
  });

  it('вкладка «Тижні й періоди» й «Назад» питають; «Лишитися» не повторює питання', async () => {
    const user = userEvent.setup();
    const router = renderBells();
    await changeProfileName(user);

    await user.click(screen.getByRole('tab', { name: 'Тижні й періоди' }));
    await user.click(within(await screen.findByRole('alertdialog', { name: 'Піти без збереження?' }, WAIT)).getByRole('button', { name: 'Лишитися' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    // фокус повернувся на вкладку, але вона вмикається кліком чи Enter, а не фокусом: питання не зʼявляється знову
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(router.state.location.search).toBe('?tab=bells');
    expect(screen.getByRole('textbox', { name: /Назва профілю/ })).toHaveValue('Змінена назва');

    void router.navigate(-1);
    await user.click(await screen.findByRole('button', { name: 'Піти без збереження' }, WAIT));
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin/load'));
  });
});
