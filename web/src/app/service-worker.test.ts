import { describe, expect, it, vi } from 'vitest';
import { registerServiceWorkerLater, SW_DELAY_MS, SW_IDLE_TIMEOUT_MS } from './service-worker';

describe('реєстрація Service Worker після першої сторінки', () => {
  it('реєструє /sw.js не одразу, а після паузи й у вільну хвилину браузера', () => {
    vi.useFakeTimers();
    const register = vi.fn(() => Promise.resolve({} as ServiceWorkerRegistration));
    const idle: Array<() => void> = [];
    const requestIdleCallback = vi.fn((callback: () => void) => idle.push(callback));
    registerServiceWorkerLater({ register }, { setTimeout: (cb, ms) => setTimeout(cb, ms), requestIdleCallback });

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
