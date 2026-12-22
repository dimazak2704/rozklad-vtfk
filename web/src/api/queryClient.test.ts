import { onlineManager, QueryObserver } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { ApiError } from './errors';
import { busyRetryDelay, createQueryClient, refreshAfterOfflineStart } from './queryClient';

const DATA = { ok: true };

/** Скільки разів запитали сервер, що відповідає по черзі `answers` (остання — далі без кінця), і за який час є підсумок. */
async function ask(answers: Array<ApiError | typeof DATA>): Promise<{ calls: number; result: unknown; ms: number }> {
  const queryFn = vi.fn(() => {
    const answer = answers[Math.min(queryFn.mock.calls.length, answers.length) - 1];
    return answer instanceof ApiError ? Promise.reject(answer) : Promise.resolve(answer);
  });
  const client = createQueryClient();
  const started = Date.now();
  let ms = -1;
  const query = client
    .fetchQuery({ queryKey: ['probe'], queryFn, retry: client.getDefaultOptions().queries?.retry })
    .catch((error: unknown) => error)
    .finally(() => {
      ms = Date.now() - started;
    });
  await vi.advanceTimersByTimeAsync(60_000);
  return { result: await query, calls: queryFn.mock.calls.length, ms };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('повтори запитів', () => {
  it('429 (спільний ліміт адреси коледжу) — чекає й питає ще, а не показує помилку', async () => {
    const busy = new ApiError({ status: 429 });
    const { result, calls, ms } = await ask([busy, busy, busy, DATA]);
    expect(result).toEqual(DATA);
    expect(calls).toBe(4);
    expect(ms).toBeGreaterThanOrEqual(5_000);
  });

  it('429 без кінця — чотири повтори, далі помилка, а не вічний скелет', async () => {
    const { result, calls, ms } = await ask([new ApiError({ status: 429 })]);
    expect(result).toMatchObject({ status: 429 });
    expect(calls).toBe(5);
    expect(ms).toBeLessThan(14_000);
  });

  it('збій сервера — один повтор за 0,7 с; 404 — без повторів', async () => {
    expect(await ask([new ApiError({ status: 503 })])).toMatchObject({ calls: 2, ms: 700 });
    expect(await ask([new ApiError({ status: 404 })])).toMatchObject({ calls: 1, ms: 0 });
  });

  it('паузи ростуть і мають розкид до секунди: відмовлені разом не повертаються разом', () => {
    expect([0, 1, 2, 3].map((attempt) => Math.round(busyRetryDelay(attempt, () => 0)))).toEqual([1000, 1600, 2560, 4096]);
    expect(busyRetryDelay(0, () => 0.5)).toBe(1500);
  });
});

describe('сторінку відкрили без мережі', () => {
  /** Сторінка з двома запитами: один дістав стару копію з кешу воркера, другий не вдався. */
  async function openPage(online: boolean) {
    const state = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online);
    onTestFinished(() => state.mockRestore());
    const client = createQueryClient();
    client.mount();
    refreshAfterOfflineStart(client);
    const cached = vi.fn(() => Promise.resolve(DATA));
    const failed = vi.fn(() => (online ? Promise.resolve(DATA) : Promise.reject(new ApiError({ status: 404 }))));
    const observers = [cached, failed].map((queryFn, i) => new QueryObserver(client, { queryKey: ['probe', i], queryFn }));
    const stop = observers.map((observer) => observer.subscribe(() => undefined));
    onTestFinished(() => {
      stop.forEach((unsubscribe) => unsubscribe());
      client.unmount();
    });
    await vi.advanceTimersByTimeAsync(3_000);
    return { cached, failed };
  }

  it('зʼявився звʼязок — перечитує і те, що не вдалося, і взяте зі старого кешу', async () => {
    const { cached, failed } = await openPage(false);
    expect([cached.mock.calls.length, failed.mock.calls.length]).toEqual([1, 1]);
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(100);
    expect([cached.mock.calls.length, failed.mock.calls.length]).toEqual([2, 2]);
  });

  it('сторінку відкрили з мережею — свіжі дані вдруге не питає', async () => {
    const { cached, failed } = await openPage(true);
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(100);
    expect([cached.mock.calls.length, failed.mock.calls.length]).toEqual([1, 1]);
  });
});

describe('дія без мережі', () => {
  it('одразу каже, що не вийшло, і не спрацьовує сама, коли мережа повернеться', async () => {
    const client = createQueryClient();
    client.mount();
    onlineManager.setOnline(false);
    onTestFinished(() => {
      onlineManager.setOnline(true);
      client.unmount();
    });
    const publish = vi.fn(() => Promise.reject(new ApiError({ status: 0, kind: 'network' })));
    const mutation = client.getMutationCache().build(client, { mutationFn: publish });
    const result = mutation.execute(undefined).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(0);
    expect(mutation.state.isPaused).toBe(false);
    expect(await result).toMatchObject({ kind: 'network' });

    onlineManager.setOnline(true);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(publish).toHaveBeenCalledTimes(1);
  });
});
