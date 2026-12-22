import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { createMemoryRouter, MemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { ConfirmDialogHost } from '@/components/ui/ConfirmDialogHost';
import { TooltipProvider } from '@/components/ui/Tooltip';
import { FormDialog } from './FormParts';

/** Форма довідника: поле й прапорець «змінено», як у react-hook-form. */
function TestForm({ onOpenChange = vi.fn() }: { onOpenChange?: (open: boolean) => void }) {
  const [value, setValue] = useState('');
  return (
    <FormDialog open onOpenChange={onOpenChange} title="Аудиторія 1" formId="f" submitLabel="Зберегти" pending={false} dirty={value !== ''}>
      <form id="f">
        <label>
          Назва
          <input value={value} onChange={(event) => setValue(event.target.value)} />
        </label>
      </form>
    </FormDialog>
  );
}

/** Сторінка довідника після переходу з іншої (два записи історії — є куди натиснути «Назад»). */
function renderInDataRouter() {
  const router = createMemoryRouter(
    [
      { path: '/admin/catalog/groups', element: <p>Групи</p> },
      { path: '/admin/catalog/rooms', element: <TestForm /> },
    ],
    { initialEntries: ['/admin/catalog/groups', '/admin/catalog/rooms'], initialIndex: 1 },
  );
  render(
    <TooltipProvider>
      <RouterProvider router={router} />
      <ConfirmDialogHost />
    </TooltipProvider>,
  );
  return router;
}

describe('FormDialog: фокус усередині', () => {
  /** Правка навантаження: перші поля змінити не можна, доступне лише останнє — або жодне. */
  function renderLocked(last: boolean, onOpenChange = vi.fn()) {
    render(
      <TooltipProvider>
        <MemoryRouter>
          <FormDialog open onOpenChange={onOpenChange} title="Навантаження" formId="f" submitLabel="Зберегти" pending={false} dirty={false}>
            <form id="f">
              <input aria-label="Група" disabled />
              <button type="button" role="combobox" aria-label="Дисципліна" aria-expanded="false" aria-controls="x" disabled />
              <input aria-label="Години" disabled={!last} />
            </form>
          </FormDialog>
        </MemoryRouter>
      </TooltipProvider>,
    );
    return onOpenChange;
  }

  it('перші поля вимкнені — фокус на першому доступному, Escape закриває з першого разу', async () => {
    const onOpenChange = renderLocked(true);
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Години' })).toHaveFocus());
    await userEvent.setup().keyboard('{Escape}');
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('жодного доступного поля — фокус усе одно у вікні', async () => {
    renderLocked(false);
    const dialog = screen.getByRole('dialog', { name: 'Навантаження' });
    await waitFor(() => expect(dialog).toContainElement(document.activeElement as HTMLElement));
  });
});

describe('FormDialog: незбережене не зникає мовчки при виході зі сторінки', () => {
  it('«Назад» зі зміненою формою питає; «Лишитися» лишає форму з введеним, «Піти без збереження» — виходить', { timeout: 15_000 }, async () => {
    const user = userEvent.setup();
    const router = renderInDataRouter();
    await user.type(screen.getByRole('textbox', { name: 'Назва' }), '301');

    act(() => void router.navigate(-1));
    expect(await screen.findByRole('alertdialog', { name: 'Піти без збереження?' }, { timeout: 5000 })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Лишитися' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(router.state.location.pathname).toBe('/admin/catalog/rooms');
    expect(screen.getByRole('textbox', { name: 'Назва' })).toHaveValue('301');

    act(() => void router.navigate(-1));
    await user.click(await screen.findByRole('button', { name: 'Піти без збереження' }, { timeout: 5000 }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin/catalog/groups'));
    expect(screen.getByText('Групи')).toBeInTheDocument();
  });

  it('незмінена форма не заважає: «Назад» одразу веде на попередню сторінку', async () => {
    const router = renderInDataRouter();
    act(() => void router.navigate(-1));
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin/catalog/groups'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('перезавантаження чи закриття вкладки зі зміненою формою — браузер питає (beforeunload)', async () => {
    const user = userEvent.setup();
    renderInDataRouter();
    const clean = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(clean);
    expect(clean.defaultPrevented).toBe(false);

    await user.type(screen.getByRole('textbox', { name: 'Назва' }), '3');
    const dirty = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(dirty);
    expect(dirty.defaultPrevented).toBe(true);
  });

  it('у роутері без даних (MemoryRouter у тестах форм) форма працює без блокувальника', async () => {
    const user = userEvent.setup();
    render(
      <TooltipProvider>
        <MemoryRouter>
          <TestForm />
        </MemoryRouter>
      </TooltipProvider>,
    );
    await user.type(screen.getByRole('textbox', { name: 'Назва' }), '301');
    expect(screen.getByRole('dialog', { name: 'Аудиторія 1' })).toBeInTheDocument();
  });
});
