/** 409 щоденної дії: день уже інший, тож сторінка перечитує стан — після кожної дії, а не лише після створення зміни. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { apiPath, conflict, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import {
  isStaleDraft,
  useCancelAbsence,
  useCancelChange,
  useConfirmChange,
  useCreateAbsence,
  useCreateChange,
  useCreateChangesBatch,
  useDeleteImportedOrder,
  usePublishOrder,
  useResendConfirmation,
  useUpdateAbsence,
  useUpdateChange,
  useUpdateOrderNotes,
} from './admin-daily';
import { ApiError } from './errors';
import { qk } from './queryKeys';
import type { AbsenceDto, Conflict } from './types';

/** Дія без типів тіла: сервер тут відмовляє завжди, тож вміст запиту не важить. */
type Action = () => { mutateAsync: (input: never) => Promise<unknown> };

const ACTIONS: [string, Action, unknown][] = [
  ['створити відсутність', useCreateAbsence, {}],
  ['змінити відсутність', useUpdateAbsence, { id: 'x', body: {} }],
  ['скасувати відсутність', useCancelAbsence, 'x'],
  ['створити зміну', useCreateChange, {}],
  ['створити кілька змін', useCreateChangesBatch, { changes: [] }],
  ['змінити рішення', useUpdateChange, { id: 'x', body: {} }],
  ['скасувати рішення', useCancelChange, 'x'],
  ['нагадати', useResendConfirmation, 'x'],
  ['підтвердити за викладача', useConfirmChange, 'x'],
  ['зберегти примітки', useUpdateOrderNotes, { id: 'x', notes: [], version: 0 }],
  ['видалити імпортоване', useDeleteImportedOrder, 'x'],
  ['опублікувати', usePublishOrder, 'x'],
];
const DAILY = [qk.admin.changes.all, qk.admin.absences.all, ['admin', 'dashboard'], ['admin', 'lesson-options'], qk.admin.orders.all];

async function refusedKeys(action: Action, input: unknown, answer: () => Response): Promise<unknown[]> {
  server.use(http.all(apiPath('/admin/*'), answer));
  const client = new QueryClient();
  const spy = vi.spyOn(client, 'invalidateQueries');
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const { result } = renderHook(action, { wrapper });
  await act(async () => {
    await expect(result.current.mutateAsync(input as never)).rejects.toBeInstanceOf(ApiError);
  });
  return spy.mock.calls.map(([filters]) => filters?.queryKey);
}

const soft: Conflict = { kind: 'CAPACITY', severity: 'SOFT', message: 'Аудиторія замала', lessonIds: [], date: '2026-11-09', pair: 2 };

describe('409 щоденної дії', () => {
  it.each(ACTIONS)('%s: стан дня перечитано', async (_, action, input) => {
    expect(await refusedKeys(action, input, () => conflict('Викладач уже має пару'))).toEqual(expect.arrayContaining(DAILY));
  });

  it('лише попередження — не розбіжність: диспетчер ще вирішує, нічого не перечитуємо', async () => {
    expect(await refusedKeys(useCreateChange, {}, () => conflict('Є попередження', [soft]))).toEqual([]);
  });

  it('помилка введення (400) стану дня не чіпає', async () => {
    expect(await refusedKeys(useCreateChange, {}, () => problem({ status: 400 }))).toEqual([]);
  });
});

describe('збережена відсутність у кеші днів', () => {
  const absence = (id: string, dateFrom: string, dateTo: string, createdAt = '2026-11-01T08:00:00Z') => ({ id, dateFrom, dateTo, createdAt }) as AbsenceDto;
  const MON = { from: '2026-11-09', to: '2026-11-09' };
  const WEEK = { from: '2026-11-09', to: '2026-11-13' };
  const TUE = { from: '2026-11-10', to: '2026-11-10' };

  async function saved(action: Action, input: unknown, answer: AbsenceDto) {
    server.use(http.all(apiPath('/admin/*'), () => HttpResponse.json(answer)));
    const client = new QueryClient();
    const first = absence('first', '2026-11-09', '2026-11-13');
    const last = absence('last', '2026-11-10', '2026-11-10', '2026-11-05T08:00:00Z');
    client.setQueryData(qk.admin.absences.list(MON), [first]);
    client.setQueryData(qk.admin.absences.list(TUE), [first, last]);
    client.setQueryData(qk.admin.absences.list(WEEK), [first, last]);
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const { result } = renderHook(action, { wrapper });
    await act(() => result.current.mutateAsync(input as never));
    const ids = (range: { from: string; to: string }) => client.getQueryData<AbsenceDto[]>(qk.admin.absences.list(range))?.map(({ id }) => id);
    return { mon: ids(MON), tue: ids(TUE), week: ids(WEEK), other: ids({ from: '2026-11-16', to: '2026-11-16' }) };
  }

  it('додана — лише в списках своїх днів, у порядку сервера; списку, якого ще не читали, не вигадуємо', async () => {
    expect(await saved(useCreateAbsence, {}, absence('new', '2026-11-10', '2026-11-11', '2026-11-03T08:00:00Z'))).toEqual({
      mon: ['first'],
      tue: ['first', 'new', 'last'],
      week: ['first', 'new', 'last'],
      other: undefined,
    });
  });

  it('змінені дати: зникає зі старого дня, зʼявляється на новому, без повторів у тижні', async () => {
    expect(await saved(useUpdateAbsence, { id: 'last', body: {} }, absence('last', '2026-11-09', '2026-11-09', '2026-11-05T08:00:00Z'))).toEqual({
      mon: ['first', 'last'],
      tue: ['first'],
      week: ['first', 'last'],
      other: undefined,
    });
  });
});

describe('isStaleDraft', () => {
  const refused = (status: number, detail: string, conflicts: Conflict[] = []) => new ApiError({ status, detail, conflicts });

  it('лише про застарілу чернетку, а не про будь-який 409 без переліку', () => {
    expect(isStaleDraft(refused(409, 'Чернетка застаріла: після її формування змінилися підтверджені зміни. Оновіть чернетку.'))).toBe(true);
    expect(isStaleDraft(refused(409, 'Номер 36 уже зайнятий.'))).toBe(false);
    expect(isStaleDraft(refused(409, 'Розпорядження не опубліковано: у розкладі є конфлікти.', [{ ...soft, severity: 'HARD' }]))).toBe(false);
    expect(isStaleDraft(refused(422, 'Чернетка застаріла'))).toBe(false);
    expect(isStaleDraft(new Error('Чернетка застаріла'))).toBe(false);
  });
});
