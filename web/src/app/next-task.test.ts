import { afterEach, describe, expect, it, vi } from 'vitest';
import { nextTask } from './next-task';

function setVisibility(state: DocumentVisibilityState) {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
}

describe('nextTask', () => {
  afterEach(() => vi.useRealTimers());

  it('у видимій вкладці продовжує окремою задачею', async () => {
    vi.useFakeTimers();
    setVisibility('visible');
    const done = vi.fn();
    void nextTask().then(done);
    await Promise.resolve();
    expect(done).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(0);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it('у прихованій вкладці не чекає на пригальмований таймер', async () => {
    vi.useFakeTimers();
    setVisibility('hidden');
    const done = vi.fn();
    void nextTask().then(done);
    await Promise.resolve();
    expect(done).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
