import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

describe('ConfirmDialogHost: вікно підтвердження окремою частиною коду', () => {
  it('вікно вантажиться з першим запитом і повертає відповідь людини', { timeout: 10_000 }, async () => {
    const { ConfirmDialogHost } = await import('./ConfirmDialogHost');
    const { confirm } = await import('@/stores/confirm');
    render(<ConfirmDialogHost />);
    expect(screen.queryByRole('alertdialog')).toBeNull();

    let answer: Promise<boolean> = Promise.resolve(false);
    act(() => {
      answer = confirm({ title: 'Скасувати заміну?', confirmLabel: 'Скасувати заміну' });
    });
    // частина коду вантажиться ліниво: під паралельним прогоном усього набору 1 с (типове) буває замало
    await userEvent.click(await screen.findByRole('button', { name: 'Скасувати заміну' }, { timeout: 5000 }));
    await expect(answer).resolves.toBe(true);
  });

  it('вікно не завантажилось — питає стандартним вікном браузера й виконує дію', async () => {
    vi.resetModules();
    vi.doMock('./ConfirmDialog', () => {
      throw new Error('Failed to fetch dynamically imported module');
    });
    const { ConfirmDialogHost } = await import('./ConfirmDialogHost');
    const { confirm } = await import('@/stores/confirm');
    const ask = vi.spyOn(window, 'confirm').mockReturnValueOnce(true).mockReturnValueOnce(false);
    const onConfirm = vi.fn();
    render(<ConfirmDialogHost />);

    let first: Promise<boolean> = Promise.resolve(false);
    act(() => {
      first = confirm({ title: 'Видалити групу?', objectName: '4КІ1', onConfirm });
    });
    await expect(first).resolves.toBe(true);
    expect(ask).toHaveBeenCalledWith('Видалити групу?\n\n4КІ1');
    expect(onConfirm).toHaveBeenCalledTimes(1);

    let second: Promise<boolean> = Promise.resolve(true);
    act(() => {
      second = confirm({ title: 'Видалити ще одну?' });
    });
    await expect(second).resolves.toBe(false);
    vi.doUnmock('./ConfirmDialog');
  });

  it('вікно не завантажилось, а дія впала — помилку видно сповіщенням, відповідь «ні»', async () => {
    vi.resetModules();
    vi.doMock('./ConfirmDialog', () => {
      throw new Error('Failed to fetch dynamically imported module');
    });
    const { ConfirmDialogHost } = await import('./ConfirmDialogHost');
    const { confirm } = await import('@/stores/confirm');
    const { notify } = await import('./toast');
    const shown = vi.spyOn(notify, 'error').mockReturnValue('id');
    vi.spyOn(window, 'confirm').mockReturnValueOnce(true);
    const failure = new Error('Сервер не відповів');
    render(<ConfirmDialogHost />);

    let answer: Promise<boolean> = Promise.resolve(true);
    act(() => {
      answer = confirm({ title: 'Видалити групу?', onConfirm: () => Promise.reject(failure) });
    });
    await expect(answer).resolves.toBe(false);
    expect(shown).toHaveBeenCalledWith(failure);
    vi.doUnmock('./ConfirmDialog');
  });
});
