import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { beforeAll, describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import type { ClaimQueueDto } from '@/api/rating';
import { Toaster } from '@/components/ui/Toaster';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import ClaimsReviewPage from './ClaimsReviewPage';

// jsdom has no pointer capture (Radix radio groups call it on a click)
beforeAll(() => {
  Element.prototype.setPointerCapture ??= () => undefined;
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => undefined;
});

function renderPage(route = '/me/curator/claims') {
  return renderWithProviders(
    <>
      <ClaimsReviewPage />
      <Toaster />
    </>,
    { route },
  );
}

const waiting = () => screen.findByRole('list', { name: 'Заявки на розгляді' });
const queue = (status: string) => api.get<ClaimQueueDto>('/me/curator/claims', { status });

describe('curator «Заявки на бали»', () => {
  it('lists waiting claims with points and evidence and counts them in the header', async () => {
    renderPage();
    const list = await waiting();
    const cards = within(list).getAllByTestId('claim-card');
    expect(cards).toHaveLength(2);
    expect(screen.getByText('2 чекають рішення')).toBeInTheDocument();
    expect(within(cards[0]!).getByText('+5 балів')).toBeInTheDocument();
    expect(within(list).getByRole('button', { name: /^Відкрити PDF до «Студентська конференція/ })).toBeInTheDocument();
  });

  it('approves with undo: the card leaves at once and comes back on «Скасувати» without a request', async () => {
    const user = userEvent.setup();
    renderPage();
    const list = await waiting();
    const first = within(list).getAllByTestId('claim-card')[0]!;
    await user.click(within(first).getByRole('button', { name: /Погодити/ }));
    expect(within(list).getAllByTestId('claim-card')).toHaveLength(1);
    expect(screen.getByText('1 чекають рішення')).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Скасувати' }));
    await waitFor(() => expect(within(list).getAllByTestId('claim-card')).toHaveLength(2));
    expect((await queue('SUBMITTED')).items).toHaveLength(2);
  });

  it('sends a waiting approval when the curator leaves the page', async () => {
    const user = userEvent.setup();
    const view = renderPage();
    const list = await waiting();
    await user.click(within(within(list).getAllByTestId('claim-card')[0]!).getByRole('button', { name: /Погодити/ }));
    view.unmount();
    await waitFor(async () => expect((await queue('SUBMITTED')).items).toHaveLength(1));
    expect((await queue('APPROVED')).items.some((c) => c.title.startsWith('Обласна олімпіада'))).toBe(true);
  });

  it('rejects only with a reason and shows the decision under «Відхилені»', async () => {
    const user = userEvent.setup();
    renderPage();
    const list = await waiting();
    await user.click(within(within(list).getAllByTestId('claim-card')[1]!).getByRole('button', { name: /Відхилити/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Відхилити заявку' });
    await user.click(within(dialog).getByRole('button', { name: 'Відхилити' }));
    expect(within(dialog).getByText(/студент побачить цю причину/)).toBeInTheDocument();
    await user.type(within(dialog).getByRole('textbox', { name: /^Причина/ }), 'На грамоті немає печатки.');
    await user.click(within(dialog).getByRole('button', { name: 'Відхилити' }));
    expect(await screen.findByText(/^Заявку відхилено/)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await user.click(screen.getByRole('radio', { name: 'Відхилені' }));
    expect(await screen.findByText('«На грамоті немає печатки.»')).toBeInTheDocument();
  });

  it('reports a claim someone else already decided and closes the dialog', async () => {
    const user = userEvent.setup();
    server.use(
      http.post(apiPath('/me/curator/claims/:id/reject'), () =>
        problem({ status: 409, slug: 'conflict', code: 'RATING_CLAIM_ALREADY_DECIDED', title: 'Заявку вже розглянуто', detail: 'Цю заявку вже погоджено або відхилено. Оновіть сторінку.' }),
      ),
    );
    renderPage();
    const list = await waiting();
    await user.click(within(within(list).getAllByTestId('claim-card')[0]!).getByRole('button', { name: /Відхилити/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Відхилити заявку' });
    await user.type(within(dialog).getByRole('textbox', { name: /^Причина/ }), 'Дубль');
    await user.click(within(dialog).getByRole('button', { name: 'Відхилити' }));
    expect(await screen.findByText(/Цю заявку вже погоджено або відхилено/)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('brings an approved card back with the reason when the server refuses', async () => {
    const user = userEvent.setup();
    server.use(
      http.post(apiPath('/me/curator/claims/:id/approve'), () =>
        problem({ status: 409, slug: 'stale-data', code: 'RATING_CLAIM_CHANGED', title: 'Дані змінилися', detail: 'Заявку щойно змінили. Оновіть сторінку та повторіть дію.' }),
      ),
    );
    const view = renderPage();
    const list = await waiting();
    await user.click(within(within(list).getAllByTestId('claim-card')[0]!).getByRole('button', { name: /Погодити/ }));
    view.unmount();
    renderPage();
    expect(await screen.findByText(/Заявку щойно змінили/)).toBeInTheDocument();
    expect(within(await waiting()).getAllByTestId('claim-card')).toHaveLength(2);
  });

  it('says so when nothing is waiting', async () => {
    server.use(http.get(apiPath('/me/curator/claims'), () => Response.json({ items: [], pending: 0 })));
    renderPage();
    expect(await screen.findByText(/^Нових заявок немає\./)).toBeInTheDocument();
  });
});
