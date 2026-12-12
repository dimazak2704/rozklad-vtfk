import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { testEntry, testGradebook } from '@/test/gradebook';
import { qk } from './queryKeys';
import type { GradebookDto, ServerEventMap } from './types';

/*
 * useGradebookLive (J-06): the SSE bus is replaced by a captured handler, so a test can deliver
 * `journal.changed` exactly as useLiveConnection would.
 */
type JournalHandler = (data: ServerEventMap['journal.changed']) => void;
const handlers = vi.hoisted(() => new Set<JournalHandler>());
vi.mock('./live', () => ({
  useServerEvent: (type: string, handler: JournalHandler) => {
    if (type !== 'journal.changed') return;
    handlers.clear();
    handlers.add(handler);
  },
}));

const { changedCells, entryKey, REMOTE_FLASH_MS, useGradebookLive } = await import('./gradebook');

/** The page reads the gradebook (useGradebook) next to the live hook: the reread goes through that observer. */
function useLivePage(): ReturnType<typeof useGradebookLive> {
  useQuery({ queryKey: qk.gradebook.detail('gradebook-1'), queryFn: () => Promise.resolve(server), staleTime: Infinity });
  return useGradebookLive('gradebook-1');
}

const deliver = (data: ServerEventMap['journal.changed']) => act(() => handlers.forEach((handler) => handler(data)));

describe('changedCells', () => {
  const before = testGradebook({ entries: [testEntry(0, 0, { grade: 5 }), testEntry(1, 0, { grade: 4 }), testEntry(2, 1, { comment: 'Здав' })] });

  it('names cells whose grade, mark or comment changed, appeared or vanished', () => {
    const after: GradebookDto = {
      ...before,
      entries: [testEntry(0, 0, { grade: 6 }), testEntry(1, 0, { grade: 4, version: 3 }), testEntry(3, 2, { grade: 2 })],
    };
    expect([...changedCells(before, after)].sort()).toEqual([entryKey('col-0', before.students[0]!.student.id), entryKey('col-2', before.students[1]!.student.id), entryKey('col-3', before.students[2]!.student.id)].sort());
  });

  it('ignores a new version with the same face and notices a recomputed КП', () => {
    const derived = (value: number | null) => [{ columnId: 'kp', studentId: 's1', value, status: 'COMPUTED' as const, overridden: false, reason: null }];
    expect(changedCells({ ...before, derived: derived(4) }, { ...before, derived: derived(4) }).size).toBe(0);
    expect([...changedCells({ ...before, derived: derived(4) }, { ...before, derived: derived(5) })]).toEqual([entryKey('kp', 's1')]);
  });
});

let server: GradebookDto;

describe('useGradebookLive', () => {
  let client: QueryClient;
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

  beforeEach(() => {
    handlers.clear();
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const cached = testGradebook({ entries: [testEntry(0, 0, { grade: 5 })] });
    cached.revision = 7;
    server = { ...cached, revision: 8, entries: [testEntry(0, 0, { grade: 9, updatedBy: 'Колега Т. В.' })] };
    client.setQueryData(qk.gradebook.detail('gradebook-1'), cached);
  });

  afterEach(() => vi.useRealTimers());

  it('rereads the gradebook on a newer revision and flashes the changed cell, then lets the flash go', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], shouldAdvanceTime: true });
    const { result } = renderHook(useLivePage, { wrapper });
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    deliver({ gradebookId: 'gradebook-1', revision: 8 });
    await waitFor(() => expect(result.current.flash).not.toBeNull());
    const key = entryKey('col-0', server.students[0]!.student.id);
    expect([...(result.current.flash?.keys ?? [])]).toEqual([key]);
    expect(client.getQueryData<GradebookDto>(qk.gradebook.detail('gradebook-1'))?.revision).toBe(8);
    // the open КП computation and the cell history may be stale too
    expect(invalidate.mock.calls.map(([filters]) => filters?.queryKey)).toEqual(expect.arrayContaining([['gradebook', 'computation'], ['gradebook', 'history', 'gradebook-1']]));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(REMOTE_FLASH_MS + 10);
    });
    expect(result.current.flash).toBeNull();
    // the editor still knows about the last change after the flash is gone
    expect(result.current.last?.keys.has(key)).toBe(true);
  });

  it('ignores its own and older revisions and other gradebooks', () => {
    const refetch = vi.spyOn(client, 'refetchQueries');
    const { result } = renderHook(useLivePage, { wrapper });
    deliver({ gradebookId: 'gradebook-1', revision: 7 });
    deliver({ gradebookId: 'gradebook-1', revision: 3 });
    deliver({ gradebookId: 'other', revision: 99 });
    expect(refetch).not.toHaveBeenCalled();
    expect(result.current).toEqual({ flash: null, last: null });
  });

  it('stays quiet when the reread brings no visible change', async () => {
    server = { ...server, entries: [testEntry(0, 0, { grade: 5, version: 4 })] };
    const { result } = renderHook(useLivePage, { wrapper });
    deliver({ gradebookId: 'gradebook-1', revision: 8 });
    await waitFor(() => expect(client.getQueryData<GradebookDto>(qk.gradebook.detail('gradebook-1'))?.revision).toBe(8));
    expect(result.current.flash).toBeNull();
  });
});
