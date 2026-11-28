import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

describe('ConfirmDialogHost: вікно підтвердження окремою частиною коду', () => {
  it('вікно вантажиться з першим запитом і повертає відповідь людини', async () => {
    const { ConfirmDialogHost } = await import('./ConfirmDialogHost');
    const { confirm } = await import('@/stores/confirm');
    render(<ConfirmDialogHost />);
    expect(screen.queryByRole('alertdialog')).toBeNull();

    let answer: Promise<boolean> = Promise.resolve(false);
    act(() => {
      answer = confirm({ title: 'Скасувати заміну?', confirmLabel: 'Скасувати заміну' });
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Скасувати заміну' }));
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
});
