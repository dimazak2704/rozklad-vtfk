import { QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OIDC_USER_KEY } from '@/auth/session';
import { queryForPrefetchedUrl, warmBootQueries } from './boot-warm';
import { qk } from './queryKeys';

const fetchMock = vi.fn<typeof fetch>();

afterEach(() => {
  delete window.__rozkladPrefetch;
  delete window.__rozkladPrefetchReady;
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

function early(urls: Record<string, unknown>) {
  window.__rozkladPrefetch = Object.fromEntries(
    Object.entries(urls).map(([url, body]) => [url, { response: Promise.resolve(Response.json(body)), sentAt: Date.now() }]),
  );
}

describe('запити зі старту → ключі кешу сторінок', () => {
  it('кожна адреса скрипту старту отримує той самий ключ, що й хук сторінки', () => {
    const key = (url: string) => queryForPrefetchedUrl(url, true)?.queryKey;
    expect(key('/api/public/groups')).toEqual(qk.public.groups());
    expect(key('/api/public/teachers')).toEqual(qk.public.teachers());
    expect(key('/api/public/rooms')).toEqual(qk.public.rooms());
    expect(key('/api/public/bells')).toEqual(qk.public.bells());
    expect(key('/api/public/bells?date=2026-11-19')).toEqual(qk.public.bells('2026-11-19'));
    expect(key('/api/public/changes?date=2026-11-19')).toEqual(qk.public.changes('2026-11-19', 'guest'));
    expect(key('/api/public/schedule/group/g%201?from=2026-11-16&to=2026-11-20')).toEqual(
      qk.public.schedule('GROUP', 'g 1', '2026-11-16', '2026-11-20', 'guest'),
    );
  });

  it('meta, незнайомі й зіпсовані адреси пропускає; персоналу розклад і заміни не підставляє', () => {
    expect(queryForPrefetchedUrl('/api/public/meta', true)).toBeNull();
    expect(queryForPrefetchedUrl('/api/public/search?q=4', true)).toBeNull();
    expect(queryForPrefetchedUrl('/api/public/changes?date=вчора', true)).toBeNull();
    expect(queryForPrefetchedUrl('/api/public/schedule/hall/1?from=2026-11-16&to=2026-11-20', true)).toBeNull();
    expect(queryForPrefetchedUrl('/other/public/groups', true)).toBeNull();
    expect(queryForPrefetchedUrl('/api/public/changes?date=2026-11-19', false)).toBeNull();
    expect(queryForPrefetchedUrl('/api/public/groups', false)?.queryKey).toEqual(qk.public.groups());
  });

  it('є сесія входу — за замовчуванням не гість', () => {
    window.sessionStorage.setItem(OIDC_USER_KEY, '{}');
    expect(queryForPrefetchedUrl('/api/public/changes?date=2026-11-19')).toBeNull();
  });

  it('кладе відповіді в кеш до рендеру, без власних запитів, і дочікується запитів, що чекали на meta', async () => {
    vi.stubGlobal('fetch', fetchMock);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    early({ '/api/public/groups': [{ id: 'g-1', code: '4КІ1' }] });
    let release!: () => void;
    window.__rozkladPrefetchReady = new Promise<void>((resolve) => {
      release = () => {
        window.__rozkladPrefetch!['/api/public/changes?date=2026-11-19'] = {
          response: Promise.resolve(Response.json({ date: '2026-11-19', groups: [] })),
          sentAt: Date.now(),
        };
        resolve();
      };
    });
    const warming = warmBootQueries(client);
    release();
    await warming;

    expect(client.getQueryData(qk.public.groups())).toEqual([{ id: 'g-1', code: '4КІ1' }]);
    expect(client.getQueryData(qk.public.changes('2026-11-19', 'guest'))).toEqual({ date: '2026-11-19', groups: [] });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('без скрипту старту (dev) і при збої запиту наперед — нічого не ламає', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await expect(warmBootQueries(client)).resolves.toBeUndefined();

    vi.stubGlobal('fetch', fetchMock.mockRejectedValue(new TypeError('offline')));
    window.__rozkladPrefetch = { '/api/public/groups': { response: Promise.reject(new TypeError('offline')), sentAt: Date.now() } };
    void window.__rozkladPrefetch['/api/public/groups']?.response.catch(() => undefined);
    window.__rozkladPrefetchReady = Promise.reject(new Error('meta'));
    await expect(warmBootQueries(client)).resolves.toBeUndefined();
    // збій не кладемо в кеш: його забере хук сторінки, і той самий запит не піде вдруге
    expect(client.getQueryState(qk.public.groups())).toBeUndefined();
    expect(window.__rozkladPrefetch['/api/public/groups']).toBeDefined();
  });

  it('404 зі старту (архів, невідомий id) не розігріває: її бере хук сторінки, і запит іде один раз', async () => {
    vi.stubGlobal('fetch', fetchMock);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const url = '/api/public/schedule/group/g-1?from=2026-11-16&to=2026-11-20';
    window.__rozkladPrefetch = {
      [url]: {
        response: Promise.resolve(Response.json({ status: 404, code: 'history-not-public' }, { status: 404, headers: { 'Content-Type': 'application/problem+json' } })),
        sentAt: Date.now(),
      },
    };

    await warmBootQueries(client);
    const key = qk.public.schedule('GROUP', 'g-1', '2026-11-16', '2026-11-20', 'guest');
    expect(client.getQueryState(key)).toBeUndefined();

    // хук сторінки: той самий запит забирає відповідь зі старту, а не йде на сервер
    const query = queryForPrefetchedUrl(url, true)!;
    await expect(client.fetchQuery(query)).rejects.toMatchObject({ status: 404 });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(window.__rozkladPrefetch[url]).toBeUndefined();
  });
});
