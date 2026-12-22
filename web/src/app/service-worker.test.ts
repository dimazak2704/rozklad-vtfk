import { afterEach, describe, expect, it, vi } from 'vitest';
import { keepFirstVisit, registerServiceWorkerLater, SW_DELAY_MS, SW_IDLE_TIMEOUT_MS } from './service-worker';

describe('реєстрація Service Worker після першої сторінки', () => {
  it('реєструє /sw.js не одразу, а після паузи й у вільну хвилину браузера', () => {
    vi.useFakeTimers();
    const register = vi.fn(() => Promise.resolve({} as ServiceWorkerRegistration));
    const idle: Array<() => void> = [];
    const requestIdleCallback = vi.fn((callback: () => void) => idle.push(callback));
    registerServiceWorkerLater({ register }, { setTimeout: (cb, ms) => setTimeout(cb, ms), requestIdleCallback }, () => Promise.resolve());

    vi.advanceTimersByTime(SW_DELAY_MS - 1);
    expect(requestIdleCallback).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(requestIdleCallback).toHaveBeenCalledWith(expect.any(Function), { timeout: SW_IDLE_TIMEOUT_MS });
    expect(register).not.toHaveBeenCalled();

    idle.shift()?.();
    expect(register).toHaveBeenCalledWith('/sw.js', { scope: '/' });
    vi.useRealTimers();
  });

  it('без requestIdleCallback (Safari) — одразу після паузи; збій реєстрації не стає неперехопленою помилкою', async () => {
    vi.useFakeTimers();
    const register = vi.fn(() => Promise.reject(new Error('SecurityError')));
    registerServiceWorkerLater({ register }, { setTimeout: (cb, ms) => setTimeout(cb, ms) });
    vi.advanceTimersByTime(SW_DELAY_MS);
    expect(register).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    vi.useRealTimers();
  });

  it('браузер без Service Worker — нічого не робить', () => {
    expect(() => registerServiceWorkerLater(undefined)).not.toThrow();
  });
});

describe('перший візит лишає копію для офлайну', () => {
  const ORIGIN = window.location.origin;
  const RESOURCES = [
    `${ORIGIN}/assets/shell-1.js`,
    `${ORIGIN}/assets/shell-1.js`,
    `${ORIGIN}/api/public/schedule/group/g-1?from=2026-11-16&to=2026-11-20`,
    `${ORIGIN}/api/public/search?q=4ки2`,
    `${ORIGIN}/api/me`,
    'https://example.test/assets/other.js',
  ];

  function setup({ saved = [] as string[], failing = '' } = {}) {
    const put = vi.fn(() => Promise.resolve());
    const open = vi.fn(() => Promise.resolve({ keys: () => Promise.resolve(saved.map((url) => new Request(`${ORIGIN}${url}`))), put }));
    vi.stubGlobal('caches', { open });
    const fetched: string[] = [];
    vi.stubGlobal('fetch', (url: string) => {
      fetched.push(url);
      return Promise.resolve(new Response('ok', { status: failing && url.includes(failing) ? 503 : 200 }));
    });
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue(RESOURCES.map((name) => ({ name }) as PerformanceEntry));
    return { put, open, fetched };
  }

  /** Воркер щойно встановлено: керування сторінкою він бере за мить після `ready`. */
  function container() {
    const target = new EventTarget() as EventTarget & { controller: unknown; ready: Promise<unknown> };
    target.controller = null;
    target.ready = Promise.resolve();
    setTimeout(() => {
      target.controller = {};
      target.dispatchEvent(new Event('controllerchange'));
    }, 5);
    return target as unknown as ServiceWorkerContainer;
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('код і публічні дані сторінки проходять через воркер ще раз, оболонка лягає в кеш останньою', async () => {
    const { put, open, fetched } = setup();
    await keepFirstVisit(container());
    expect(open).toHaveBeenCalledWith('rozklad-pages');
    // без повторів, чужих сайтів, особистих відповідей і набраного в пошуку
    expect(fetched).toEqual([RESOURCES[0], RESOURCES[2], '/']);
    expect(put).toHaveBeenCalledExactlyOnceWith('/', expect.any(Response));
  });

  it('код зберегти не вдалося — оболонки не лишаємо: без нього вона дала б порожню сторінку', async () => {
    const { put } = setup({ failing: '/assets/' });
    await keepFirstVisit(container());
    expect(put).not.toHaveBeenCalled();
  });

  it('збій даних оболонці не заважає', async () => {
    const { put } = setup({ failing: '/api/public/' });
    await keepFirstVisit(container());
    expect(put).toHaveBeenCalledOnce();
  });

  it('збережена сторінка вже є — нічого не просимо вдруге', async () => {
    const { put, fetched } = setup({ saved: ['/g/4КІ2'] });
    await keepFirstVisit(container());
    expect(fetched).toEqual([]);
    expect(put).not.toHaveBeenCalled();
  });
});
