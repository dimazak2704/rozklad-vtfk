import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { ROOMS } from '@/mocks/fixtures/catalog';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import RoomsPage from './RoomsPage';

describe('сторінка «Аудиторії»', () => {
  it('нова аудиторія: помилка форми, потім дубль із сервера, потім успіх', { timeout: 20_000 }, async () => {
    const user = userEvent.setup();
    renderWithProviders(<RoomsPage />, { route: '/admin/catalog/rooms' });
    expect(await screen.findByRole('rowheader', { name: '301' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Додати аудиторію' }));
    const dialog = await screen.findByRole('dialog', { name: 'Нова аудиторія' });
    const submit = within(dialog).getByRole('button', { name: 'Додати аудиторію' });
    const name = within(dialog).getByRole('textbox', { name: /Назва/ });

    await user.click(submit);
    expect(await within(dialog).findByText('Вкажіть назву або номер аудиторії')).toBeInTheDocument();
    expect(name).toHaveAttribute('aria-invalid', 'true');

    await user.type(name, '301');
    await user.click(submit);
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Аудиторія «301» уже існує.');
    expect(name).toHaveValue('301');

    await user.clear(name);
    await user.type(name, '512');
    await user.click(submit);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Нова аудиторія' })).not.toBeInTheDocument());

    await user.type(screen.getByRole('searchbox', { name: 'Пошук аудиторії' }), '512');
    // пошук іде із затримкою (поле → адреса → запит), під навантаженням набору це довше за секунду
    expect(await screen.findByRole('rowheader', { name: '512' }, { timeout: 5_000 })).toBeInTheDocument();
  });

  it('пошук без результатів: одне «немає» з однією «Показати всі», без підвалу «Немає аудиторій»', async () => {
    renderWithProviders(<RoomsPage />, { route: '/admin/catalog/rooms?q=щщщзз' });
    expect(await screen.findByText('Аудиторії «щщщзз» немає.')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Показати всі' })).toHaveLength(1);
    expect(screen.queryByText('Немає аудиторій')).not.toBeInTheDocument();
  });

  it('видалення використаної аудиторії пояснює 409 і пропонує зробити її неактивною', async () => {
    const user = userEvent.setup();
    renderWithProviders(<RoomsPage />, { route: '/admin/catalog/rooms?q=301' });
    const row = (await screen.findByRole('rowheader', { name: '301' })).closest('tr') as HTMLElement;

    await user.click(within(row).getByRole('button', { name: 'Дії: аудиторія 301' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Видалити' }));
    const confirmDialog = await screen.findByRole('alertdialog', { name: 'Видалити аудиторію?' });
    await user.click(within(confirmDialog).getByRole('button', { name: 'Видалити' }));

    const blocked = await screen.findByRole('alertdialog', { name: 'Видалити не можна' });
    expect(blocked).toHaveTextContent('вона є в розкладі, навантаженні або закріплена за групою');
    await user.click(within(blocked).getByRole('button', { name: 'Позначити неактивною' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(await within(row).findByText('неактивна')).toBeInTheDocument();
  });

  it('однакові тип і «Груп одночасно» на сторінці довшого списку не ховають колонки: на інших сторінках вони різні', async () => {
    const items = [
      { ...ROOMS[0]!, id: 'r-a', name: '101', type: 'CLASSROOM', maxParallel: 1, version: 0 },
      { ...ROOMS[0]!, id: 'r-b', name: '102', type: 'CLASSROOM', maxParallel: 1, version: 0 },
    ];
    server.use(http.get(apiPath('/admin/rooms'), () => HttpResponse.json({ items, page: 0, size: 25, total: 40 })));
    renderWithProviders(<RoomsPage />, { route: '/admin/catalog/rooms' });
    expect(await screen.findByRole('rowheader', { name: '101' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /Тип/ })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /Груп одночасно/ })).toBeInTheDocument();
  });

  it('увесь список на екрані — однакові колонки ховає', async () => {
    const items = [
      { ...ROOMS[0]!, id: 'r-a', name: '101', type: 'CLASSROOM', maxParallel: 1, version: 0 },
      { ...ROOMS[0]!, id: 'r-b', name: '102', type: 'CLASSROOM', maxParallel: 1, version: 0 },
    ];
    server.use(http.get(apiPath('/admin/rooms'), () => HttpResponse.json({ items, page: 0, size: 25, total: 2 })));
    renderWithProviders(<RoomsPage />, { route: '/admin/catalog/rooms' });
    expect(await screen.findByRole('rowheader', { name: '101' })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: /Груп одночасно/ })).not.toBeInTheDocument();
  });
});
