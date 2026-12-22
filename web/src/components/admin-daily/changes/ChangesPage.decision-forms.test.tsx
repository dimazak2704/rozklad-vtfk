/**
 * Усе, що диспетчер розгорнув чи ввів у колонці рішення (причина, «Інший викладач…»), належить своїй парі й до іншої
 * не переходить; про відповідь викладача сказано один раз.
 */
import { act, screen, waitFor } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import { useLiveConnection } from '@/api/live';
import type { ChangeDto, OrderDto } from '@/api/types';
import { notify, resetToasts } from '@/components/ui/toast';
import { ToasterHost } from '@/components/ui/ToasterHost';
import { emitServerEvent, openEventStreams } from '@/mocks/events';
import { resetMockStores } from '@/mocks/store';
import ChangesPage from '@/pages/admin/ChangesPage';
import { useWorkingDateStore } from '@/stores/date';
import { renderWithProviders } from '@/test/render';

// понеділок, 9 листопада: 1М (Крисак) і 4КІ2 (Кренцін) чекають відповіді
const DAY = '2026-11-09';
const WAIT = { timeout: 10_000 };

vi.setConfig({ testTimeout: 30_000 });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-09T08:05:00Z'));
  resetMockStores();
  useWorkingDateStore.getState().setDate(null);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  resetToasts();
});

/** Живі події, як в оболонці кабінету. */
function Live() {
  useLiveConnection(true);
  return null;
}

function open() {
  return renderWithProviders(
    <>
      <Live />
      <ChangesPage />
      <ToasterHost />
    </>,
    { route: `/admin/changes?date=${DAY}` },
  );
}

const row = (group: string) => screen.findByRole('button', { name: new RegExp(`пара\\s*${group}`) }, WAIT);
const pendingChange = async (group: string) =>
  (await api.get<ChangeDto[]>('/admin/changes', { date: DAY })).find((c) => c.group.code === group && c.status === 'PENDING_CONFIRMATION') as ChangeDto;

async function editReason(user: UserEvent, text: string) {
  await user.click(await row('1М'));
  await user.click(await screen.findByRole('button', { name: 'Ще дії з рішенням' }, WAIT));
  await user.click(await screen.findByRole('menuitem', { name: 'Змінити причину' }));
  await user.click(await screen.findByRole('radio', { name: /^Інше/ }));
  await user.type(screen.getByRole('textbox', { name: /Текст причини/ }), text);
}

describe('форма причини', () => {
  it('належить своїй зміні: до рішення іншої пари не переходить', async () => {
    const user = userEvent.setup();
    open();
    await editReason(user, 'лише для 1М');
    // інша пара з рішенням — прямо в тому самому місці, без проміжного екрана
    await user.click(screen.getAllByRole('button', { name: /^Кренцін/ })[0] as HTMLElement);
    await user.click(await row('4КІ2'));
    expect(await screen.findByRole('heading', { level: 3, name: /^4КІ2/ })).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: /Текст причини/ })).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue('лише для 1М')).not.toBeInTheDocument();
  });

  it('зникає, коли причину вже не змінити: рішення тим часом опублікували', async () => {
    const user = userEvent.setup();
    open();
    await editReason(user, 'запізно');
    for (const change of await api.get<ChangeDto[]>('/admin/changes', { date: DAY })) {
      if (change.status === 'PENDING_CONFIRMATION') await api.post(`/admin/changes/${change.id}/confirm`);
    }
    const draft = await api.get<OrderDto>('/admin/orders/draft', { date: DAY });
    await api.post(`/admin/orders/${draft.id}/publish`);
    await waitFor(() => expect(screen.queryByRole('textbox', { name: /Текст причини/ })).not.toBeInTheDocument(), WAIT);
  });
});

it('від відхиленої пари (картка разом із варіантами) до іншої: на екрані рішення лише обраної', async () => {
  const errors = vi.spyOn(console, 'error');
  const user = userEvent.setup();
  open();
  await user.click((await screen.findAllByRole('button', { name: /^Кренцін/ }, WAIT))[0] as HTMLElement);
  await user.click(await row('4КІ1'));
  expect(await screen.findByRole('button', { name: 'Надіслати прохання ще раз' }, WAIT)).toBeInTheDocument();
  await screen.findByRole('list', { name: 'Варіанти' }, WAIT);

  await user.click(await row('4КІ2'));
  expect(await screen.findByRole('button', { name: 'Нагадати' }, WAIT)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Надіслати прохання ще раз' })).not.toBeInTheDocument();
  expect(screen.getAllByText(/^Причина в розпорядженні:/)).toHaveLength(1);
  expect(errors.mock.calls.filter(([message]) => String(message).includes('same key'))).toEqual([]);
});

describe('відповідь викладача', () => {
  async function openLive() {
    open();
    await row('1М');
    await waitFor(() => expect(openEventStreams()).toBeGreaterThan(0), WAIT);
  }

  it('один тост: наступна подія про ту саму зміну (виправлено причину) про відповідь не повторює', async () => {
    const said = vi.spyOn(notify, 'success');
    await openLive();
    const { id } = await pendingChange('1М');
    const confirmed = await api.post<ChangeDto>(`/admin/changes/${id}/confirm`);
    await waitFor(() => expect(said).toHaveBeenCalledTimes(1), WAIT);
    act(() => emitServerEvent('change.updated', { ...confirmed, reasonCode: 'BUSINESS_TRIP', version: confirmed.version + 1 }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
    expect(said).toHaveBeenCalledTimes(1);
  });

  it('рішення, на яке відповіли ще до відкриття сторінки: виправлена причина — не новина', async () => {
    const { id } = await pendingChange('1М');
    const confirmed = await api.post<ChangeDto>(`/admin/changes/${id}/confirm`);
    const said = vi.spyOn(notify, 'success');
    await openLive();
    act(() => emitServerEvent('change.updated', confirmed));
    await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
    expect(said).not.toHaveBeenCalled();
  });
});
