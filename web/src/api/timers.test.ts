import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSharedTimeoutProvider, MIN_SHARED_DELAY_MS, SHARED_SLACK_MS } from './timers';

describe('createSharedTimeoutProvider', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('довгі таймери з майже однаковим часом ділять один таймер браузера і не спрацьовують раніше', () => {
    const provider = createSharedTimeoutProvider();
    const first = vi.fn();
    const second = vi.fn();
    provider.setTimeout(first, 60_000);
    vi.advanceTimersByTime(100);
    provider.setTimeout(second, 60_000 - 100 - SHARED_SLACK_MS); // має спрацювати на 250 мс раніше за перший
    expect(vi.getTimerCount()).toBe(1);

    vi.advanceTimersByTime(60_000 - 100 - SHARED_SLACK_MS - 1);
    expect(second).not.toHaveBeenCalled();
    vi.advanceTimersByTime(SHARED_SLACK_MS + 1);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('таймер, що має спрацювати пізніше за спільний, отримує свій', () => {
    const provider = createSharedTimeoutProvider();
    const early = vi.fn();
    const late = vi.fn();
    provider.setTimeout(early, 30_000);
    provider.setTimeout(late, 30_001);
    expect(vi.getTimerCount()).toBe(2);

    vi.advanceTimersByTime(30_000);
    expect(early).toHaveBeenCalledTimes(1);
    expect(late).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(late).toHaveBeenCalledTimes(1);
  });

  it('знятий таймер не спрацьовує, а решта зі спільного — так', () => {
    const provider = createSharedTimeoutProvider();
    const kept = vi.fn();
    const cleared = vi.fn();
    provider.setTimeout(kept, 10_000);
    const id = provider.setTimeout(cleared, 10_000);
    provider.clearTimeout(id);
    provider.clearTimeout(undefined);

    vi.advanceTimersByTime(10_000);
    expect(kept).toHaveBeenCalledTimes(1);
    expect(cleared).not.toHaveBeenCalled();
  });

  it('виклик, що знімає сусіда зі спільного таймера, скасовує його', () => {
    const provider = createSharedTimeoutProvider();
    const second = vi.fn();
    let secondId = 0;
    provider.setTimeout(() => provider.clearTimeout(secondId), 5_000);
    secondId = provider.setTimeout(second, 5_000);

    vi.advanceTimersByTime(5_000);
    expect(second).not.toHaveBeenCalled();
  });

  it('короткі таймери йдуть у браузер як є, з точним часом', () => {
    const provider = createSharedTimeoutProvider();
    const retry = vi.fn();
    const id = provider.setTimeout(retry, MIN_SHARED_DELAY_MS - 1);
    provider.setTimeout(vi.fn(), MIN_SHARED_DELAY_MS - 1);
    expect(vi.getTimerCount()).toBe(2);
    provider.clearTimeout(id);
    expect(vi.getTimerCount()).toBe(1);

    vi.advanceTimersByTime(MIN_SHARED_DELAY_MS);
    expect(retry).not.toHaveBeenCalled();
  });

  it('інтервали з тим самим періодом, поставлені разом, ділять один інтервал; знятий зупиняється', () => {
    const provider = createSharedTimeoutProvider();
    const a = vi.fn();
    const b = vi.fn();
    const idA = provider.setInterval(a, 120_000);
    const idB = provider.setInterval(b, 120_000);
    expect(vi.getTimerCount()).toBe(1);

    vi.advanceTimersByTime(120_000 * 2);
    expect(a).toHaveBeenCalledTimes(2);
    expect(b).toHaveBeenCalledTimes(2);

    provider.clearInterval(idA);
    vi.advanceTimersByTime(120_000);
    expect(a).toHaveBeenCalledTimes(2);
    expect(b).toHaveBeenCalledTimes(3);

    provider.clearInterval(idB);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('інтервал, поставлений хоч трохи пізніше, отримує свій і не спрацьовує раніше за свій період', () => {
    const provider = createSharedTimeoutProvider();
    provider.setInterval(vi.fn(), 60_000);
    vi.advanceTimersByTime(1);
    const late = vi.fn();
    provider.setInterval(late, 60_000);
    provider.setInterval(vi.fn(), 30_000);
    expect(vi.getTimerCount()).toBe(3);

    vi.advanceTimersByTime(60_000 - 1);
    expect(late).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(late).toHaveBeenCalledTimes(1);
  });

  it('довга пауза повтору ділить таймер і спрацьовує не раніше, ніж просили', () => {
    const provider = createSharedTimeoutProvider();
    const retry = vi.fn();
    provider.setTimeout(vi.fn(), 2_000 + SHARED_SLACK_MS);
    provider.setTimeout(retry, 2_000);
    expect(vi.getTimerCount()).toBe(1);

    vi.advanceTimersByTime(2_000 + SHARED_SLACK_MS - 1);
    expect(retry).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('помилка одного виклику не зупиняє решту', () => {
    const provider = createSharedTimeoutProvider();
    const errors: unknown[] = [];
    vi.stubGlobal('queueMicrotask', (task: () => void) => {
      try {
        task();
      } catch (error) {
        errors.push(error);
      }
    });
    const after = vi.fn();
    provider.setTimeout(() => {
      throw new Error('boom');
    }, 2_000);
    provider.setTimeout(after, 2_000);

    vi.advanceTimersByTime(2_000);
    expect(after).toHaveBeenCalledTimes(1);
    expect(errors).toEqual([new Error('boom')]);
  });
});
