import { act, fireEvent, render, screen } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfirmDialog } from './ConfirmDialog';

const escape = () => new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });

/** Натискає Escape тієї ж миті, як вікно намальоване: ефекти Radix (і його обробник клавіші) ще не виконались. */
function EscapeAtOnce() {
  useLayoutEffect(() => {
    document.body.dispatchEvent(escape());
  }, []);
  return null;
}

describe('ConfirmDialog: Escape', () => {
  // форма під вікном слухає клавішу на документі, як і Radix
  const formBelow = vi.fn();
  afterEach(() => {
    document.removeEventListener('keydown', formBelow, { capture: true });
    formBelow.mockReset();
  });

  it('щойно вікно намальоване — уже «ні», а форма під ним клавіші не бачить', () => {
    document.addEventListener('keydown', formBelow, { capture: true });
    const onOpenChange = vi.fn();
    render(
      <>
        <ConfirmDialog open onOpenChange={onOpenChange} title="Закрити без збереження?" onConfirm={() => undefined} />
        <EscapeAtOnce />
      </>,
    );
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
    expect(formBelow).not.toHaveBeenCalled();
  });

  it('поки дія виконується, вікно не закривається; закрите вікно клавіші не чіпає', async () => {
    document.addEventListener('keydown', formBelow, { capture: true });
    const onOpenChange = vi.fn();
    let done = () => {};
    const action = () => new Promise<void>((resolve) => (done = resolve));
    const dialog = (open: boolean) => <ConfirmDialog open={open} onOpenChange={onOpenChange} title="Видалити?" confirmLabel="Видалити" onConfirm={action} />;
    const { rerender } = render(dialog(true));
    fireEvent.click(screen.getByRole('button', { name: 'Видалити' }));
    act(() => void document.body.dispatchEvent(escape()));
    expect(onOpenChange).not.toHaveBeenCalled();
    await act(() => Promise.resolve(done()));
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);

    rerender(dialog(false));
    act(() => void document.body.dispatchEvent(escape()));
    expect(formBelow).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledTimes(1);
  });
});
