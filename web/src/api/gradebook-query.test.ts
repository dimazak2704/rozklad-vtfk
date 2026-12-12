import { QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { demoGradebookId } from '@/mocks/handlers/gradebook';
import { GRADEBOOK_PREFETCH_STALE_MS, gradebookIdFromPath, keepNewerGradebook, prefetchGradebook, warmGradebookAt } from './gradebook-query';
import { warmCurrentGradebook } from './gradebook-warm';
import { qk } from './queryKeys';
import { queryClient } from './queryClient';
import type { GradebookDto } from './types';

const ID = '0b0a2c4e-1111-4a2b-8c3d-4e5f6a7b8c9d';

afterEach(() => {
  vi.restoreAllMocks();
  queryClient.clear();
});

describe('gradebookIdFromPath', () => {
  it('reads the id only from the gradebook page itself', () => {
    expect(gradebookIdFromPath(`/me/journal/${ID}`)).toBe(ID);
    expect(gradebookIdFromPath(`/me/journal/${ID}/`)).toBe(ID);
    expect(gradebookIdFromPath(`/me/journal/${ID}/print`)).toBeNull();
    expect(gradebookIdFromPath('/me/journal/settings')).toBeNull();
    expect(gradebookIdFromPath('/me/journal')).toBeNull();
    expect(gradebookIdFromPath(`/admin/journal/${ID}`)).toBeNull();
  });
});

describe('keepNewerGradebook', () => {
  it('never lets an older revision replace the cache', () => {
    const newer = { revision: 5 } as GradebookDto;
    const older = { revision: 4 } as GradebookDto;
    expect(keepNewerGradebook(newer, older)).toBe(newer);
    expect(keepNewerGradebook(older, newer)).toEqual(newer);
    expect(keepNewerGradebook(undefined, newer)).toEqual(newer);
  });
});

describe('prefetch together with the page chunk (1f-3)', () => {
  it('reads the gradebook into the page key once and keeps it fresh for a moment', async () => {
    const client = new QueryClient();
    const id = demoGradebookId('СТП');
    const fetch = vi.spyOn(client, 'fetchQuery');
    await prefetchGradebook(client, id);
    expect(client.getQueryData<GradebookDto>(qk.gradebook.detail(id))?.gradebook.id).toBe(id);
    await prefetchGradebook(client, id);
    // the second call finds a fresh cache and does not refetch
    expect(client.getQueryState(qk.gradebook.detail(id))?.dataUpdateCount).toBe(1);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(GRADEBOOK_PREFETCH_STALE_MS).toBeGreaterThan(0);
  });

  it('starts the read on a gradebook address only', () => {
    const client = new QueryClient();
    const prefetch = vi.spyOn(client, 'prefetchQuery').mockResolvedValue(undefined);
    warmGradebookAt(client, '/me/journal');
    warmGradebookAt(client, `/me/journal/${ID}/print`);
    expect(prefetch).not.toHaveBeenCalled();
    warmGradebookAt(client, `/me/journal/${ID}`);
    expect(prefetch).toHaveBeenCalledWith(expect.objectContaining({ queryKey: qk.gradebook.detail(ID), staleTime: GRADEBOOK_PREFETCH_STALE_MS }));
  });

  it('does not read anything without a session (the page sends the visitor to sign in)', () => {
    const prefetch = vi.spyOn(queryClient, 'prefetchQuery').mockResolvedValue(undefined);
    warmCurrentGradebook(`/me/journal/${ID}`, false);
    expect(prefetch).not.toHaveBeenCalled();
    warmCurrentGradebook(`/me/journal/${ID}`, true);
    expect(prefetch).toHaveBeenCalledTimes(1);
  });
});
