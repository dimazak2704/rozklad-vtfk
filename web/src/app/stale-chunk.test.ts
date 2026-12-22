import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reloadOnStaleChunk } from './stale-chunk';

const KEY = 'rozklad.reloadedAfterUpdate';

describe('частина коду не завантажилась', () => {
  const reload = vi.fn();
  let stop: () => void;

  /** Vite кидає скасовувану подію; true — помилку приховано (сторінка перезавантажується). */
  const fail = () => !window.dispatchEvent(new Event('vite:preloadError', { cancelable: true }));

  beforeEach(() => {
    reload.mockReset();
    sessionStorage.removeItem(KEY);
    stop = reloadOnStaleChunk(reload);
  });
  afterEach(() => {
    stop();
    vi.restoreAllMocks();
  });

  it('з мережею сторінка перезавантажується рівно раз: далі помилку показує межа маршруту', () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    expect(fail()).toBe(true);
    expect(fail()).toBe(false);
    expect(reload).toHaveBeenCalledOnce();
  });

  it('без мережі не перезавантажується і спроби не витрачає: після повернення мережі оновлення сайту ще спрацює', () => {
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    expect(fail()).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    onLine.mockReturnValue(true);
    expect(fail()).toBe(true);
    expect(reload).toHaveBeenCalledOnce();
  });
});
