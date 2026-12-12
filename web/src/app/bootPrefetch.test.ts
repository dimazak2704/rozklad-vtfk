import { QueryClient } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { qk } from '@/api/queryKeys';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { needsProfile, prefetchBootProfile } from './bootPrefetch';

afterEach(() => server.events.removeAllListeners());

const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const signedIn = vi.fn(() => Promise.resolve({ expired: false }));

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

describe('prefetchBootProfile', () => {
  it('публічна сторінка — профіль не питаємо і модуль входу не чіпаємо', async () => {
    const getUser = vi.fn(() => Promise.resolve({ expired: false }));
    const counts = countRequests('/me');
    await prefetchBootProfile({ client: client(), getUser, pathname: '/' });
    expect(counts['/me']).toBe(0);
    expect(getUser).not.toHaveBeenCalled();
  });

  it('на сторінці кабінету з живим входом кладе профіль у кеш — сторінка не питає його вдруге', async () => {
    const queries = client();
    const counts = countRequests('/me');
    await prefetchBootProfile({ client: queries, getUser: signedIn, pathname: '/me' });
    expect(counts['/me']).toBe(1);
    expect(queries.getQueryData(qk.me.profile())).toBeDefined();
  });

  it('гість або прострочений вхід — профіль не питаємо (401 чи тихе оновлення — справа сторінки)', async () => {
    for (const user of [null, { expired: true }]) {
      const counts = countRequests('/me');
      await prefetchBootProfile({ client: client(), getUser: () => Promise.resolve(user), pathname: '/me' });
      expect(counts['/me']).toBe(0);
    }
  });

  it('сховище входу недоступне — старт не падає', async () => {
    const broken = () => Promise.reject(new Error('storage'));
    await expect(prefetchBootProfile({ client: client(), getUser: broken, pathname: '/me' })).resolves.toBeUndefined();
  });

  it('сервер не відповів — помилка не виходить назовні, а запит лишається для повтору сторінкою', async () => {
    server.use(http.get(apiPath('/me'), () => HttpResponse.json({ title: 'down' }, { status: 503 })));
    const queries = client();
    await expect(prefetchBootProfile({ client: queries, getUser: signedIn, pathname: '/s' })).resolves.toBeUndefined();
    expect(queries.getQueryState(qk.me.profile())?.status).toBe('error');
  });
});
