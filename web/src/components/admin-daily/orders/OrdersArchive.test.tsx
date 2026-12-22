import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import type { OrderSummaryDto } from '@/api/types';
import { ConfirmDialogHost } from '@/components/ui/ConfirmDialogHost';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import { OrdersArchive } from './OrdersArchive';

const imported: OrderSummaryDto = {
  id: 'o-85',
  number: 85,
  date: '2026-10-16',
  kind: 'ORDER',
  status: 'PUBLISHED',
  itemCount: 26,
  publishedAt: '2026-11-08T10:00:00Z',
  imported: true,
  correctedAt: null,
};

describe('архів розпоряджень: імпортоване з помилкою', () => {
  it('імпортоване розпорядження можна видалити (після підтвердження), щоб імпортувати правильне', async () => {
    const deleted = vi.fn();
    server.use(
      http.get(apiPath('/admin/orders'), () => HttpResponse.json({ items: [imported], page: 0, size: 10, total: 1 })),
      http.delete(apiPath('/admin/orders/:id'), ({ params }) => {
        deleted(params.id);
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const user = userEvent.setup();
    renderWithProviders(
      <>
        <OrdersArchive semester={null} selectedId={null} onOpen={() => undefined} />
        <ConfirmDialogHost />
      </>,
    );
    await user.click(await screen.findByRole('button', { name: /Дії.*№85/ }));
    expect(screen.queryByRole('menuitem', { name: /Завантажити PDF/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: 'Видалити імпортоване' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(/№85 на 16\.10\.2026/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Видалити' }));

    await waitFor(() => expect(deleted).toHaveBeenCalledWith('o-85'));
  });
});

describe('архів розпоряджень: виправлені', () => {
  it('у виправленого розпорядження видно, коли його виправили; в інших цього рядка немає', async () => {
    const plain: OrderSummaryDto = { ...imported, id: 'o-61', number: 61, imported: false, publishedAt: '2026-11-19T17:22:00Z' };
    const corrected: OrderSummaryDto = { ...plain, id: 'o-62', number: 62, correctedAt: '2026-11-20T07:55:00Z' };
    server.use(http.get(apiPath('/admin/orders'), () => HttpResponse.json({ items: [corrected, plain], page: 0, size: 10, total: 2 })));
    renderWithProviders(<OrdersArchive semester={null} selectedId={null} onOpen={() => undefined} />);

    expect(await screen.findByRole('row', { name: /№62.*виправлено 20\.11\.2026, 09:55/ })).toBeInTheDocument();
    expect(screen.getByRole('row', { name: /№61.*19\.11\.2026, 19:22/ })).not.toHaveTextContent('виправлено');
  });
});

/** Архів, що запамʼятовує параметри кожного запиту. */
function renderArchive() {
  const requests: URLSearchParams[] = [];
  server.use(
    http.get(apiPath('/admin/orders'), ({ request }) => {
      requests.push(new URL(request.url).searchParams);
      return HttpResponse.json({ items: [imported], page: 0, size: 10, total: 1 });
    }),
  );
  renderWithProviders(
    <OrdersArchive semester={{ startsOn: '2026-09-01', endsOn: '2026-12-31' }} selectedId={null} onOpen={() => undefined} />,
  );
  return requests;
}

describe('архів розпоряджень: пошук і дати', () => {
  it('«№60» шукає номер 60, а в полі лишається набране', async () => {
    const user = userEvent.setup();
    const requests = renderArchive();
    const search = screen.getByRole('textbox', { name: 'Пошук' });
    await user.type(search, '№60');
    await waitFor(() => expect(requests.at(-1)?.get('q')).toBe('60'));
    expect(search).toHaveValue('№60');

    await user.clear(search);
    await user.type(search, 'Кренцін М. Д.');
    await waitFor(() => expect(requests.at(-1)?.get('q')).toBe('Кренцін'));
    expect(search).toHaveValue('Кренцін М. Д.');
  });

  it('дата — «дд.мм.рррр», у запит іде лише повна справжня, а стерта знімає фільтр', async () => {
    const user = userEvent.setup();
    const requests = renderArchive();
    await user.click(screen.getByRole('button', { name: 'За датами' }));
    const from = screen.getByRole('textbox', { name: 'Від' });
    expect(from).toHaveAttribute('placeholder', 'дд.мм.рррр');

    await user.type(from, '05.11');
    await user.tab();
    expect(await screen.findByText('Дата у форматі дд.мм.рррр')).toBeInTheDocument();
    expect(from).toHaveAttribute('aria-invalid', 'true');

    await user.clear(from);
    await user.type(from, '05.11.2026');
    await waitFor(() => expect(requests.at(-1)?.get('from')).toBe('2026-11-05'));
    expect(screen.queryByText('Дата у форматі дд.мм.рррр')).not.toBeInTheDocument();

    await user.clear(from);
    await user.tab();
    await waitFor(() => expect(requests.at(-1)?.get('from')).toBeNull());
    expect(from).toHaveValue('');
    expect(new Set(requests.map((query) => query.get('from')))).toEqual(new Set([null, '2026-11-05']));
  });

  it('«Від» пізніше за «До»: помилка біля поля, а порожній список каже виправити період', async () => {
    server.use(http.get(apiPath('/admin/orders'), () => HttpResponse.json({ items: [], page: 0, size: 10, total: 0 })));
    renderWithProviders(<OrdersArchive semester={null} selectedId={null} onOpen={() => undefined} />, { route: '/?from=2026-12-10&to=2026-12-01' });
    expect(await screen.findByText('Дата «До» раніша за «Від»: виправте період.')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'До' })).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Дата «До» раніша за «Від»')).toBeInTheDocument();
    expect(screen.queryByText(/інше написання/)).not.toBeInTheDocument();
  });

  it.each([
    ['?q=1 грудня', /Щоб знайти за днем, натисніть «За датами»\.$/],
    ['?from=2026-12-01', /^За ці дати опублікованих розпоряджень немає/],
    ['?q=кренц&from=2026-12-01', /^Змініть пошук або дати/],
  ])('нічого не знайдено за %s — сказано, що змінити', async (search, text) => {
    server.use(http.get(apiPath('/admin/orders'), () => HttpResponse.json({ items: [], page: 0, size: 10, total: 0 })));
    renderWithProviders(<OrdersArchive semester={null} selectedId={null} onOpen={() => undefined} />, { route: `/${search}` });
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it('не вдалося лише оновити архів: рядки лишаються, про збій каже тихий рядок', async () => {
    server.use(http.get(apiPath('/admin/orders'), () => HttpResponse.json({ items: [imported], page: 0, size: 10, total: 1 })));
    const { queryClient } = renderWithProviders(<OrdersArchive semester={null} selectedId={null} onOpen={() => undefined} />);
    expect(await screen.findByRole('button', { name: '№85' })).toBeInTheDocument();
    server.use(http.get(apiPath('/admin/orders'), () => problem({ status: 503 })));
    await act(() => queryClient.invalidateQueries());
    expect(await screen.findByText(/Не вдалося оновити архів, показано попередні дані\./)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '№85' })).toBeInTheDocument();
  });
});

describe('архів розпоряджень: паперові', () => {
  it('імпортоване позначено «паперове», звичайне — ні', async () => {
    const own: OrderSummaryDto = { ...imported, id: 'o-86', number: 86, imported: false };
    server.use(http.get(apiPath('/admin/orders'), () => HttpResponse.json({ items: [imported, own], page: 0, size: 10, total: 2 })));
    renderWithProviders(<OrdersArchive semester={null} selectedId={null} onOpen={() => undefined} />);
    expect(await screen.findByRole('row', { name: /№85 · паперове/ })).toBeInTheDocument();
    expect(screen.getByRole('row', { name: /№86/ })).not.toHaveTextContent('паперове');
  });
});
