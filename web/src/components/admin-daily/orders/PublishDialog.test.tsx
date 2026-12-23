/**
 * Публікація застарілої чернетки (409 STALE_DRAFT у core): клієнт перечитує чернетку, діалог каже
 * «Чернетку оновлено…» і показує свіжу кількість рядків; друга публікація проходить.
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useOrderDraft, usePublishOrder } from '@/api/admin-daily';
import { api } from '@/api/client';
import type { ChangeDto, Conflict, OrderDto } from '@/api/types';
import { apiPath, conflict } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { resetMockStores } from '@/mocks/store';
import { renderWithProviders } from '@/test/render';
import { NOTHING_LEFT_OUT, type LeftOut } from './left-out';
import { PublishDialog, STALE_DRAFT_MESSAGE } from './PublishDialog';

const DAY = '2026-11-09';

/** Як на сторінці «Розпорядження»: діалог отримує поточну чернетку з запиту. */
function Harness({ onPublished, leftOut = NOTHING_LEFT_OUT }: { onPublished: (order: OrderDto) => void; leftOut?: LeftOut }) {
  const draft = useOrderDraft(DAY);
  const publish = usePublishOrder();
  const [open, setOpen] = useState(true);
  if (!draft.data) return <p>Завантажуємо…</p>;
  return (
    <>
      <p data-testid="sheet-rows">{draft.data.items.length}</p>
      {/* як на сторінці: діалог лишається змонтованим і закритим, кнопка в шапці відкриває його знову */}
      <button type="button" onClick={() => setOpen(true)}>
        Опублікувати з шапки
      </button>
      <PublishDialog
        open={open}
        onOpenChange={setOpen}
        order={draft.data}
        parentNumber={null}
        nextNumber={36}
        leftOut={leftOut}
        onPublish={async () => {
          const published = await publish.mutateAsync(draft.data.id);
          onPublished(published);
          return published;
        }}
      />
    </>
  );
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-09T05:40:00Z'));
  // демо-ранок мока будується від поточного часу: скидаємо світ уже з підробленою датою
  resetMockStores();
});
afterEach(() => vi.useRealTimers());

describe('PublishDialog: чернетка застаріла', () => {
  it('409 STALE_DRAFT перечитує чернетку, пояснює й дає опублікувати свіжу', async () => {
    const user = userEvent.setup();
    const onPublished = vi.fn();
    renderWithProviders(<Harness onPublished={onPublished} />);
    const dialog = await screen.findByRole('dialog');
    const rowsBefore = Number(screen.getByTestId('sheet-rows').textContent);

    // поки діалог відкритий, викладач підтвердив ще одну заміну (подію SSE пропущено)
    const changes = await api.get<ChangeDto[]>('/admin/changes', { date: DAY });
    const pending = changes.find((c) => c.status === 'PENDING_CONFIRMATION');
    if (!pending) throw new Error('у демо-ранку немає заміни, що чекає підтвердження');
    await api.post(`/admin/changes/${pending.id}/confirm`);

    await user.click(within(dialog).getByRole('button', { name: /Опублікувати/ }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(STALE_DRAFT_MESSAGE);
    expect(onPublished).not.toHaveBeenCalled();
    // чернетку перечитано: за діалогом і в ньому — свіжі рядки
    await waitFor(() => expect(Number(screen.getByTestId('sheet-rows').textContent)).toBeGreaterThan(rowsBefore));
    expect(within(dialog).getByText(new RegExp(`${rowsBefore + 1} рядк`))).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Переглянути чернетку' })).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: /Опублікувати/ }));
    await waitFor(() => expect(onPublished).toHaveBeenCalledTimes(1));
    expect(onPublished.mock.calls[0]?.[0]).toMatchObject({ status: 'PUBLISHED' });
  });

  it('після «Переглянути чернетку» знову відкритий діалог не повторює старе попередження', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Harness onPublished={vi.fn()} />);
    let dialog = await screen.findByRole('dialog');

    const changes = await api.get<ChangeDto[]>('/admin/changes', { date: DAY });
    const pending = changes.find((c) => c.status === 'PENDING_CONFIRMATION');
    if (!pending) throw new Error('у демо-ранку немає заміни, що чекає підтвердження');
    await api.post(`/admin/changes/${pending.id}/confirm`);

    await user.click(within(dialog).getByRole('button', { name: /Опублікувати/ }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(STALE_DRAFT_MESSAGE);
    await user.click(within(dialog).getByRole('button', { name: 'Переглянути чернетку' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    // диспетчер переглянув чернетку й відкриває публікацію знову
    await user.click(screen.getByRole('button', { name: 'Опублікувати з шапки' }));
    dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Скасувати' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: /Опублікувати/ })).not.toHaveAttribute('aria-busy', 'true');
  });

  it('Esc теж забуває відмову', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Harness onPublished={vi.fn()} />);
    let dialog = await screen.findByRole('dialog');
    const changes = await api.get<ChangeDto[]>('/admin/changes', { date: DAY });
    const pending = changes.find((c) => c.status === 'PENDING_CONFIRMATION');
    if (!pending) throw new Error('у демо-ранку немає заміни, що чекає підтвердження');
    await api.post(`/admin/changes/${pending.id}/confirm`);

    await user.click(within(dialog).getByRole('button', { name: /Опублікувати/ }));
    await within(dialog).findByRole('alert');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: 'Опублікувати з шапки' }));
    dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Скасувати' })).toBeInTheDocument();
  });
});

describe('PublishDialog: публікацію відхилено через конфлікти', () => {
  it('названо кожен рядок, що заважає, однакові — раз; це не «застаріла чернетка»', async () => {
    const user = userEvent.setup();
    const at = (message: string, pair: number) => ({ kind: 'UNAVAILABLE', severity: 'HARD', message, lessonIds: [], date: DAY, pair });
    server.use(
      http.post(apiPath('/admin/orders/:id/publish'), () =>
        conflict('Розпорядження не опубліковано: у розкладі є конфлікти.', [
          at('1КІ2, 2 пара 09.11.2026 — замінник Прокопчук О.В. відсутній.', 2),
          at('4КІ1, 3 пара 09.11.2026, Непийвода М.В. — аудиторія 12 зайнята на 3 парі: група 4КІ2.', 3),
          at('4КІ1, 3 пара 09.11.2026, Непийвода М.В. — аудиторія 12 зайнята на 3 парі: група 4КІ2.', 3),
        ] as Conflict[]),
      ),
    );
    renderWithProviders(<Harness onPublished={vi.fn()} />);
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /Опублікувати/ }));
    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent('Розпорядження не опубліковано: у розкладі є конфлікти.');
    expect(within(alert).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      '1КІ2, 2 пара 09.11.2026 — замінник Прокопчук О.В. відсутній.',
      '4КІ1, 3 пара 09.11.2026, Непийвода М.В. — аудиторія 12 зайнята на 3 парі: група 4КІ2.',
    ]);
    expect(within(dialog).queryByRole('button', { name: 'Переглянути чернетку' })).not.toBeInTheDocument();
  });

  it('409 без переліку, але не про чернетку, показує слова сервера', async () => {
    const user = userEvent.setup();
    server.use(http.post(apiPath('/admin/orders/:id/publish'), () => conflict('Номер 36 уже зайнятий.')));
    renderWithProviders(<Harness onPublished={vi.fn()} />);
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /Опублікувати/ }));
    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent('Номер 36 уже зайнятий.');
    expect(alert).not.toHaveTextContent(STALE_DRAFT_MESSAGE);
  });
});

describe('PublishDialog: що не потрапить у документ', () => {
  it('пари без викладача — червоне попередження разом з очікуваннями й відмовами', async () => {
    renderWithProviders(<Harness onPublished={vi.fn()} leftOut={{ undecided: 3, pending: 1, declined: 1 }} />);
    const dialog = await screen.findByRole('dialog');
    const warning = within(dialog).getByText(/без викладача/).closest('p');
    expect(warning).toHaveTextContent(
      'Ще не вирішено: 3 пари без викладача, 1 пара після відмови, 1 заміна чекає підтвердження. Вирішене пізніше піде у виправлення цього розпорядження.',
    );
    expect(warning).toHaveAttribute('data-tone', 'danger');
  });

  it('лише очікування — бурштинове, без пар без викладача', async () => {
    renderWithProviders(<Harness onPublished={vi.fn()} leftOut={{ undecided: 0, pending: 2, declined: 0 }} />);
    const dialog = await screen.findByRole('dialog');
    const warning = within(dialog).getByText(/чекають підтвердження/).closest('p');
    expect(warning).toHaveAttribute('data-tone', 'change');
    expect(within(dialog).queryByText(/без викладача/)).not.toBeInTheDocument();
  });

  it('усе вирішено — попередження немає', async () => {
    renderWithProviders(<Harness onPublished={vi.fn()} />);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByText(/Ще не вирішено/)).not.toBeInTheDocument();
  });
});

describe('PublishDialog: виправлення опублікованого розпорядження', () => {
  it('номер лишається, нового не присвоюють, а сказано, хто отримає виправлення', async () => {
    const draft = await api.get<OrderDto>('/admin/orders/draft', { date: DAY });
    const published = await api.post<OrderDto>(`/admin/orders/${draft.id}/publish`);
    const [pending] = await api.get<ChangeDto[]>('/admin/changes', { date: DAY, status: 'PENDING_CONFIRMATION' });
    if (!pending) throw new Error('у демо-ранку немає заміни, що чекає підтвердження');
    await api.post(`/admin/changes/${pending.id}/confirm`);
    const correction = await api.get<OrderDto>('/admin/orders/draft', { date: DAY });

    renderWithProviders(
      <PublishDialog
        open
        onOpenChange={() => undefined}
        order={correction}
        parentNumber={published.number}
        nextNumber={published.number}
        leftOut={{ undecided: 1, pending: 0, declined: 0 }}
        onPublish={() => Promise.resolve(published)}
      />,
    );

    const dialog = await screen.findByRole('dialog', { name: 'Опублікувати виправлення?' });
    expect(within(dialog).getByText('Номер лишається')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Опублікувати виправлення №36' })).toBeInTheDocument();
    // без бота (курсова) групам нічого не йде, а лист — лише тим, у кого є обліковий запис
    expect(
      within(dialog).getByText('Лише викладачі нових, змінених чи вилучених рядків отримають лист «Виправлено розпорядження», якщо мають обліковий запис.'),
    ).toBeInTheDocument();
    expect(within(dialog).getByText(/^Ще не вирішено/)).toHaveTextContent(
      'Ще не вирішено: 1 пара без викладача. Вирішене пізніше піде в наступне виправлення.',
    );
    expect(within(dialog).queryByText(/скасувати публікацію не можна/)).not.toBeInTheDocument();
  });
});

describe('PublishDialog: у документі немає жодного рядка', () => {
  async function open(patch: Partial<OrderDto>, leftOut: LeftOut = NOTHING_LEFT_OUT) {
    const draft = await api.get<OrderDto>('/admin/orders/draft', { date: DAY });
    renderWithProviders(
      <PublishDialog
        open
        onOpenChange={() => undefined}
        order={{ ...draft, items: [], roomChanges: [], notes: [], ...patch }}
        parentNumber={35}
        nextNumber={36}
        leftOut={leftOut}
        onPublish={() => Promise.resolve(draft)}
      />,
    );
    return screen.findByRole('dialog');
  }

  it.each<[string, Partial<OrderDto>, LeftOut, string]>([
    ['лише примітка', { notes: ['4КІ1 – ОНС'] }, NOTHING_LEFT_OUT, 'Змін на цю дату немає — у розпорядженні буде лише примітка.'],
    ['кілька приміток', { notes: ['4КІ1 – ОНС', 'Практика'] }, NOTHING_LEFT_OUT, 'Змін на цю дату немає — у розпорядженні будуть лише примітки.'],
    ['без примітки', { notes: [' '] }, NOTHING_LEFT_OUT, 'Змін на цю дату немає. У розпорядженні не буде жодного рядка.'],
    ['зміни ще не вирішено', { notes: ['4КІ1 – ОНС'] }, { undecided: 1, pending: 0, declined: 0 }, 'Підтверджених змін на цю дату немає — у розпорядженні буде лише примітка.'],
    ['доповнення', { kind: 'AMENDMENT', notes: ['4КІ1 – ОНС'] }, NOTHING_LEFT_OUT, 'Нових змін на цю дату немає — у доповненні буде лише примітка.'],
  ])('%s — сказано прямо, опублікувати можна', async (_name, patch, leftOut, text) => {
    const dialog = await open(patch, leftOut);
    expect(within(dialog).getByText(text).closest('p')).toHaveAttribute('data-tone', 'change');
    expect(within(dialog).queryByText(/Підтверджені заміни внесуться/)).not.toBeInTheDocument();
    expect(within(dialog).queryByText(/отримають свої рядки/)).not.toBeInTheDocument();
    expect(within(dialog).getByText(/скасувати публікацію не можна/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Опублікувати №36' })).toBeEnabled();
  });

  it('виправлення без рядків: зміни прибрали, тож про «немає змін» і нові заміни не кажемо', async () => {
    const dialog = await open({ kind: 'CORRECTION', notes: ['4КІ1 – ОНС'] });
    expect(within(dialog).queryByText(/на цю дату немає/)).not.toBeInTheDocument();
    expect(within(dialog).queryByText(/Підтверджені заміни внесуться/)).not.toBeInTheDocument();
    // без бота (курсова) групам нічого не йде, а лист — лише тим, у кого є обліковий запис
    expect(
      within(dialog).getByText('Лише викладачі нових, змінених чи вилучених рядків отримають лист «Виправлено розпорядження», якщо мають обліковий запис.'),
    ).toBeInTheDocument();
  });

  it('з рядками — без попередження', async () => {
    renderWithProviders(<Harness onPublished={vi.fn()} />);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByText(/на цю дату немає/)).not.toBeInTheDocument();
    expect(within(dialog).getByText(/Підтверджені заміни внесуться/)).toBeInTheDocument();
  });
});
