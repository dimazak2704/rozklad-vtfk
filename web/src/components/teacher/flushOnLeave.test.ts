import { expect, it, vi } from 'vitest';
import { flushOnLeave } from './flushOnLeave';

it('слухає beforeunload, поки є що надсилати: без нього Safari закриває вкладку, не сказавши pagehide', () => {
  const add = vi.spyOn(window, 'addEventListener');
  const remove = vi.spyOn(window, 'removeEventListener');
  const flush = vi.fn();
  const stop = flushOnLeave(flush);
  const listener = add.mock.calls.find(([type]) => type === 'beforeunload')?.[1];
  expect(listener).toBeDefined();

  // запитання «Залишити сторінку?» не зʼявляється, і сама спроба піти ще нічого не надсилає
  const leaving = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(leaving);
  expect(leaving.defaultPrevented).toBe(false);
  expect(flush).not.toHaveBeenCalled();
  window.dispatchEvent(new Event('pagehide'));
  expect(flush).toHaveBeenCalledTimes(1);

  stop();
  expect(flush).toHaveBeenCalledTimes(2);
  expect(remove).toHaveBeenCalledWith('beforeunload', listener);
  window.dispatchEvent(new Event('pagehide'));
  expect(flush).toHaveBeenCalledTimes(2);
});
