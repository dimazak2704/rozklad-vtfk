import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerPendingActions, sendPendingActions, trackSending, UnsentActionsError } from './pendingActions';

afterEach(() => vi.useRealTimers());

describe('sendPendingActions', () => {
  it('надсилає всі черги й чекає відповідей; зняту чергу не чіпає', async () => {
    let answer: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (answer = resolve));
    const waiting = ['Дія'];
    const sent: string[] = [];
    const flush = () => {
      for (const label of waiting.splice(0)) {
        sent.push(label);
        trackSending(label, gate);
      }
    };
    const removed = vi.fn();
    const unregister = registerPendingActions(flush);
    registerPendingActions(removed)();

    let finished = false;
    const all = sendPendingActions().then(() => (finished = true));
    expect(sent).toEqual(['Дія']);
    await Promise.resolve();
    expect(finished).toBe(false);
    answer();
    await all;
    unregister();
    expect(removed).not.toHaveBeenCalled();
  });

  it('відмова сервера й відповідь, що не встигла, — помилка з назвами дій; збережена до неї не входить', async () => {
    vi.useFakeTimers();
    let answer: () => void = () => undefined;
    trackSending('Збережена', Promise.resolve());
    trackSending('Відхилена', Promise.reject(new Error('409')));
    trackSending('Повільна', new Promise<void>((resolve) => (answer = resolve)));
    const failure = sendPendingActions().catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(5000);
    const error = await failure;
    expect(error).toBeInstanceOf(UnsentActionsError);
    expect((error as UnsentActionsError).labels).toEqual(['Відхилена', 'Повільна']);

    // повільна відповідь усе ж прийшла: наступного разу чекати вже нічого
    answer();
    await vi.advanceTimersByTimeAsync(0);
    await expect(sendPendingActions()).resolves.toBeUndefined();
  });

  it('про запит, що ще в дорозі, вихід каже один раз: удруге людину не тримає, а нова відсутність і далі чекає', async () => {
    vi.useFakeTimers();
    let answer: () => void = () => undefined;
    trackSending('Повільна', new Promise<void>((resolve) => (answer = resolve)));
    const first = sendPendingActions({ leaving: true }).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(5000);
    expect(await first).toBeInstanceOf(UnsentActionsError);
    await expect(sendPendingActions({ leaving: true })).resolves.toBeUndefined();

    const absence = sendPendingActions().catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(5000);
    expect(await absence).toBeInstanceOf(UnsentActionsError);
    answer();
    await vi.advanceTimersByTimeAsync(0);
  });

  it('дія, яку зробили, поки чекали попередньої, теж іде', async () => {
    const waiting = ['Перша'];
    const sent: string[] = [];
    let answer: () => void = () => undefined;
    const unregister = registerPendingActions(() => {
      for (const label of waiting.splice(0)) {
        sent.push(label);
        trackSending(label, label === 'Перша' ? new Promise<void>((resolve) => (answer = resolve)) : Promise.resolve());
      }
    });
    const done = sendPendingActions();
    waiting.push('Друга');
    answer();
    await done;
    unregister();
    expect(sent).toEqual(['Перша', 'Друга']);
  });
});
