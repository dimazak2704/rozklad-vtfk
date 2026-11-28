import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PREFETCH_TTL_MS, peekPrefetched, takePrefetched, type PrefetchEntry } from './boot-prefetch';
import { api } from './client';
import { fetchPublicMeta } from './meta';
import { clockState } from '@/lib/clock';

vi.mock('@/auth/userManager', () => ({
  getAccessToken: vi.fn(() => Promise.resolve(null)),
}));

const fetchMock = vi.fn<typeof fetch>();

function early(url: string, response: Promise<Response>, extra: Partial<PrefetchEntry> = {}): void {
  void response.catch(() => undefined);
  window.__rozkladPrefetch = { ...window.__rozkladPrefetch, [url]: { response, sentAt: Date.now(), ...extra } };
}

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockImplementation(() => Promise.resolve(Response.json({ from: 'network' })));
});

afterEach(() => {
  fetchMock.mockReset();
  delete window.__rozkladPrefetch;
});

describe('запити наперед зі старту (boot-prefetch)', () => {
  it('take забирає запис: другий раз його вже немає; peek не забирає', () => {
    early('/api/public/groups', Promise.resolve(Response.json([])));
    expect(peekPrefetched('/api/public/groups')).toBeDefined();
    expect(takePrefetched('/api/public/groups')).toBeDefined();
    expect(takePrefetched('/api/public/groups')).toBeUndefined();
  });

  it('застарілий запис (довше за PREFETCH_TTL_MS) не віддає', () => {
    early('/api/public/groups', Promise.resolve(Response.json([])), { sentAt: Date.now() - PREFETCH_TTL_MS - 1 });
    expect(takePrefetched('/api/public/groups')).toBeUndefined();
    expect(window.__rozkladPrefetch?.['/api/public/groups']).toBeUndefined();
  });

  it('клієнт API бере готову відповідь замість запиту', async () => {
    early('/api/public/groups', Promise.resolve(Response.json([{ id: 'g-1' }])));
    await expect(api.get('/public/groups', undefined, { auth: false })).resolves.toEqual([{ id: 'g-1' }]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('запит наперед упав (мережа) — повторює звичайним запитом', async () => {
    early('/api/public/groups', Promise.reject(new TypeError('Failed to fetch')));
    await expect(api.get('/public/groups', undefined, { auth: false })).resolves.toEqual({ from: 'network' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('відповідь з помилкою сервера — та сама помилка, що й без запиту наперед', async () => {
    early('/api/public/groups', Promise.resolve(Response.json({ title: 'Збій' }, { status: 503 })));
    await expect(api.get('/public/groups', undefined, { auth: false })).rejects.toMatchObject({ status: 503 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('запит з токеном (персонал) готову гостьову відповідь не бере', async () => {
    const { getAccessToken } = await import('@/auth/userManager');
    vi.mocked(getAccessToken).mockResolvedValueOnce('staff-token');
    early('/api/public/changes?date=2026-11-19', Promise.resolve(Response.json({ from: 'guest' })));
    await expect(api.get('/public/changes', { date: '2026-11-19' })).resolves.toEqual({ from: 'network' });
    expect(new Headers(fetchMock.mock.calls[0]?.[1]?.headers).get('Authorization')).toBe('Bearer staff-token');
  });

  it('тайм-аут діє і на відповідь, яка ще не прийшла', async () => {
    early('/api/public/groups', new Promise<Response>(() => undefined));
    await expect(api.get('/public/groups', undefined, { auth: false, timeoutMs: 20 })).rejects.toMatchObject({ kind: 'timeout' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('meta з запиту наперед звіряє годинник за часом того запиту, а не виклику', async () => {
    const now = Date.now();
    const serverNow = new Date(now + 3_600_000).toISOString();
    early('/api/public/meta', Promise.resolve(Response.json({ standTime: true, now: serverNow })), {
      sentAt: now - 2000,
      receivedAt: now - 1000,
    });
    await fetchPublicMeta();
    // середина запиту наперед — now − 1500 мс: зсув = 1 год + 1,5 с
    expect(clockState().offsetMs).toBe(3_600_000 + 1500);
  });
});
