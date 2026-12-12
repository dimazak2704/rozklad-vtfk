import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { JournalNowView } from './attendance';
import { attendanceKeys } from './attendance-keys';
import { inboxKeys } from './inbox';
import { invalidateFor, useLiveConnection } from './live';
import { qk } from './queryKeys';

vi.mock('@/auth/session', async (importOriginal) => ({ ...(await importOriginal<object>()), getAccessToken: () => Promise.resolve(null) }));

function invalidatedKeys(run: (client: QueryClient) => void): unknown[] {
  const client = new QueryClient();
  const spy = vi.spyOn(client, 'invalidateQueries');
  run(client);
  return spy.mock.calls.map(([filters]) => filters?.queryKey);
}

const DAILY = [
  qk.admin.changes.all,
  qk.admin.absences.all,
  ['admin', 'lesson-options'],
  ['admin', 'dashboard'],
  qk.admin.orders.all,
  qk.admin.accounting.all,
];

describe('invalidateFor: schedule.changed', () => {
  it('після публікації версії оновлює і щоденні дані диспетчера: старі id пар там уже недійсні', () => {
    const data = { dates: ['2026-11-12'], groupIds: [], teacherIds: [], reason: 'TIMETABLE_PUBLISHED' };
    const keys = invalidatedKeys((client) => invalidateFor(client, { type: 'schedule.changed', data }));
    expect(keys).toEqual(expect.arrayContaining([qk.public.scheduleAll, ['public', 'changes'], qk.me.all, ...DAILY]));
    expect(keys).toContainEqual(['admin', 'timetable', 'versions']);
    // уроки редактора розкладу не перечитуємо посеред редагування
    expect(keys).not.toContainEqual(qk.admin.timetable.all);
  });
});

describe('invalidateFor: journal.changed', () => {
  const GB = 'gb-1';
  const event = (revision: number) => ({ type: 'journal.changed' as const, data: { gradebookId: GB, revision } });

  it('новіша ревізія за ту, що в кеші, — перечитати журнал, його історію й списки', () => {
    const keys = invalidatedKeys((client) => {
      client.setQueryData(qk.gradebook.detail(GB), { revision: 4 });
      invalidateFor(client, event(5));
    });
    expect(keys).toEqual(expect.arrayContaining([qk.gradebook.detail(GB), ['gradebook', 'history', GB], ['gradebook', 'list']]));
  });

  it('та сама ревізія (власний запис уже в кеші) нічого не перечитує', () => {
    const keys = invalidatedKeys((client) => {
      client.setQueryData(qk.gradebook.detail(GB), { revision: 5 });
      invalidateFor(client, event(5));
    });
    expect(keys).toEqual([]);
  });

  it('журнал ще не відкривали — позначити застарілим, щоб відкрився свіжим', () => {
    expect(invalidatedKeys((client) => invalidateFor(client, event(1)))).toContainEqual(qk.gradebook.detail(GB));
  });

  it('пару відмітки й «сьогодні» перечитує лише тоді, коли там цей журнал зі старшою ревізією', () => {
    const target = (gradebookId: string, revision: number) => ({ gradebookId, revision });
    const view = (lessons: unknown[]) => ({ now: { pair: { lessons } }, source: 'network', receivedAt: 0 }) as unknown as JournalNowView;
    const keys = invalidatedKeys((client) => {
      client.setQueryData(qk.gradebook.detail(GB), { revision: 9 });
      client.setQueryData(attendanceKeys.now(null), view([target(GB, 3)]));
      client.setQueryData(attendanceKeys.now('col-x'), view([target('other', 1)]));
      client.setQueryData(attendanceKeys.today(), { pairs: [{ lessons: [target(GB, 9)] }] });
      invalidateFor(client, event(9));
    });
    expect(keys).toEqual([attendanceKeys.now(null)]);
  });

  it('структурна зміна (`reason`) перечитує журнал і пару навіть з тією самою ревізією', () => {
    const view = { now: { pair: { lessons: [{ gradebookId: GB, revision: 5 }] } }, source: 'network', receivedAt: 0 } as unknown as JournalNowView;
    const keys = invalidatedKeys((client) => {
      client.setQueryData(qk.gradebook.detail(GB), { revision: 5 });
      client.setQueryData(attendanceKeys.now(null), view);
      invalidateFor(client, { type: 'journal.changed', data: { gradebookId: GB, revision: 5, reason: 'MARK_EDITED' } } as never);
    });
    expect(keys).toEqual(expect.arrayContaining([qk.gradebook.detail(GB), attendanceKeys.now(null)]));
  });

  it('подія без чисел (зламаний сервер) нічого не робить', () => {
    const keys = invalidatedKeys((client) => invalidateFor(client, { type: 'journal.changed', data: { gradebookId: GB, revision: 'x' } } as never));
    expect(keys).toEqual([]);
  });
});

describe('invalidateFor: inbox.changed', () => {
  it('лічильник дзвіночка береться з події одразу, список — перечитати', () => {
    const client = new QueryClient();
    const spy = vi.spyOn(client, 'invalidateQueries');
    invalidateFor(client, { type: 'inbox.changed', data: { unread: 3 } });
    expect(client.getQueryData(inboxKeys.unread())).toEqual({ unread: 3 });
    expect(spy.mock.calls.map(([f]) => f?.queryKey)).toContainEqual(inboxKeys.lists());
  });

  it('відʼємне чи не число — лічильник не чіпаємо', () => {
    const client = new QueryClient();
    client.setQueryData(inboxKeys.unread(), { unread: 2 });
    invalidateFor(client, { type: 'inbox.changed', data: { unread: -1 } });
    expect(client.getQueryData(inboxKeys.unread())).toEqual({ unread: 2 });
  });
});

/** fetch для SSE: перший потік сервер закриває, другий тримає відкритим. */
function installStreams() {
  const closers: (() => void)[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(() => {
      let controller!: ReadableStreamDefaultController<Uint8Array>;
      const body = new ReadableStream<Uint8Array>({ start: (c) => void (controller = c) });
      closers.push(() => controller.close());
      return Promise.resolve(new Response(body, { status: 200 }));
    }),
  );
  return closers;
}

async function flush(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe('useLiveConnection: розрив потоку', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] }));
  afterEach(() => vi.useRealTimers());

  it('перше підключення нічого не перечитує, а відновлене — перечитує все, що оновили б загублені події', async () => {
    const closers = installStreams();
    const client = new QueryClient();
    const spy = vi.spyOn(client, 'invalidateQueries');
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    renderHook(() => useLiveConnection(true), { wrapper });

    await flush();
    expect(spy).not.toHaveBeenCalled();

    // сервер закрив потік (тайм-аут SseEmitter): за кілька секунд підключаємося знову
    closers[0]!();
    await flush(30_000);
    const keys = spy.mock.calls.map(([filters]) => filters?.queryKey);
    expect(keys).toEqual(expect.arrayContaining([...DAILY, qk.admin.generation.all, qk.public.all, qk.me.all, qk.notify.inbox, qk.gradebook.all]));
  });
});
