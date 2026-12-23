import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { Dialog, DialogContent } from './Dialog';
import { Drawer, DrawerContent } from './Drawer';

/** Сповіщення sonner рендерить поза вікном, у власному `<ol data-sonner-toaster>`. */
function Outside() {
  return (
    <>
      <ol data-sonner-toaster="">
        <li>
          <button type="button">Скасувати</button>
        </li>
      </ol>
      <button type="button">Інша кнопка</button>
    </>
  );
}

async function pointerDownOn(name: string) {
  // модальний шар ставить на body pointer-events: none; у браузері його знімає Toaster (`pointer-events-auto`)
  const user = userEvent.setup({ pointerEventsCheck: 0 });
  await user.click(screen.getByRole('button', { name, hidden: true }));
}

describe('модальні шари й сповіщення', () => {
  it('натиск на сповіщення не закриває вікно, а натиск повз нього закриває і доходить до обробника сторінки', async () => {
    const onOpenChange = vi.fn();
    const onInteractOutside = vi.fn();
    renderWithProviders(
      <>
        <Outside />
        <Dialog open onOpenChange={onOpenChange}>
          <DialogContent title="Надати доступ" onInteractOutside={onInteractOutside}>
            <p>Форма</p>
          </DialogContent>
        </Dialog>
      </>,
    );
    expect(await screen.findByRole('dialog', { name: 'Надати доступ' })).toBeInTheDocument();

    await pointerDownOn('Скасувати');
    expect(onOpenChange).not.toHaveBeenCalled();

    await pointerDownOn('Інша кнопка');
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(onInteractOutside).toHaveBeenCalled();
  });

  it('шторка так само лишається відкритою після натиску на сповіщення', async () => {
    const onOpenChange = vi.fn();
    renderWithProviders(
      <>
        <Outside />
        <Drawer open onOpenChange={onOpenChange}>
          <DrawerContent title="3Ф, 4 пара">
            <p>Варіанти</p>
          </DrawerContent>
        </Drawer>
      </>,
    );
    expect(await screen.findByRole('dialog', { name: '3Ф, 4 пара' })).toBeInTheDocument();

    await pointerDownOn('Скасувати');
    expect(onOpenChange).not.toHaveBeenCalled();

    await pointerDownOn('Інша кнопка');
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });
});
