import { QueryClient } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { qk } from '@/api/queryKeys';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { needsProfile, startBootQueries } from './bootPrefetch';

afterEach(() => server.events.removeAllListeners());

const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const signedIn = { getUser: vi.fn(() => Promise.resolve({ expired: false } as never)) };

/** Лічить запити до адрес API, щоб перевірити, що саме пішло на старті. */
function countRequests(...paths: string[]): Record<string, number> {
  const counts = Object.fromEntries(paths.map((path) => [path, 0]));
  server.events.on('request:start', ({ request }) => {
    const path = new URL(request.url).pathname.replace(/^\/api/, '');
    if (path in counts) counts[path] = (counts[path] ?? 0) + 1;
  });
  return counts;
}

describe('needsProfile', () => {
  it('профіль потрібен кабінету викладача й студента, але не журналу і не публічним сторінкам', () => {
    expect(needsProfile('/me')).toBe(true);
    expect(needsProfile('/me/absences')).toBe(true);
    expect(needsProfile('/s')).toBe(true);
    expect(needsProfile('/s/grades')).toBe(true);
    expect(needsProfile('/me/journal')).toBe(false);
    expect(needsProfile('/me/journal/01a1')).toBe(false);
    expect(needsProfile('/')).toBe(false);
    expect(needsProfile('/admin')).toBe(false);
    expect(needsProfile('/meetings')).toBe(false);
    expect(needsProfile('/schedule')).toBe(false);
  });
});

describe('startBootQueries', () => {
  it('кладе meta в кеш ще до сторінки — сторінка не питає її вдруге', async () => {
    const queries = client();
    const counts = countRequests('/public/meta', '/me');
    await startBootQueries({ client: queries, manager: signedIn, pathname: '/' });
    expect(queries.getQueryData(qk.public.meta())).toMatchObject({ semester: expect.anything() });
    expect(counts).toEqual({ '/public/meta': 1, '/me': 0 });
    // сторінка з тим самим ключем і свіжістю бере відповідь із кешу
    await queries.prefetchQuery({ queryKey: qk.public.meta(), queryFn: () => Promise.reject(new Error('no')), staleTime: 60_000 });
    expect(counts['/public/meta']).toBe(1);
  });

  it('на сторінці кабінету з живим входом паралельно бере профіль', async () => {
    const queries = client();
    const counts = countRequests('/public/meta', '/me');
    await startBootQueries({ client: queries, manager: signedIn, pathname: '/me' });
    expect(counts).toEqual({ '/public/meta': 1, '/me': 1 });
    expect(queries.getQueryData(qk.me.profile())).toBeDefined();
  });

  it('гість або прострочений вхід — профіль не питаємо (401 чи тихе оновлення — справа сторінки)', async () => {
    for (const user of [null, { expired: true }]) {
      const queries = client();
      const counts = countRequests('/me');
      await startBootQueries({ client: queries, manager: { getUser: () => Promise.resolve(user as never) }, pathname: '/me' });
      expect(counts['/me']).toBe(0);
    }
  });

  it('сховище входу недоступне — meta однаково береться, старт не падає', async () => {
    const queries = client();
    const broken = { getUser: () => Promise.reject(new Error('storage')) };
    await expect(startBootQueries({ client: queries, manager: broken, pathname: '/me' })).resolves.toBeUndefined();
    expect(queries.getQueryData(qk.public.meta())).toBeDefined();
  });

  it('сервер не відповів — помилка не виходить назовні, а запит лишається для повтору сторінкою', async () => {
    server.use(http.get(apiPath('/public/meta'), () => HttpResponse.json({ title: 'down' }, { status: 503 })));
    const queries = client();
    await expect(startBootQueries({ client: queries, manager: signedIn, pathname: '/' })).resolves.toBeUndefined();
    expect(queries.getQueryState(qk.public.meta())?.status).toBe('error');
  });
});
