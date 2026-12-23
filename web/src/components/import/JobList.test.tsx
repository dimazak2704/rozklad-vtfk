import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import { JobList } from './JobList';

function Location() {
  const location = useLocation();
  return <output aria-label="Адреса">{location.search}</output>;
}

/** Як на ноутбуці: список-телефон схований CSS, рядки таблиці мають розмір (jsdom розмітки не рахує). */
function emulateDesktopLayout() {
  vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(function (this: Element) {
    const hidden = this.closest('ul[aria-label="Завдання імпорту"]') !== null;
    return (hidden ? [] : [new DOMRect(0, 0, 100, 20)]) as unknown as DOMRectList;
  });
}

describe('JobList: завдання відкривається з клавіатури', () => {
  beforeEach(emulateDesktopLayout);
  afterEach(() => vi.restoreAllMocks());

  it('назва файлу в таблиці — посилання на ?job=, до якого доходить Tab', async () => {
    const user = userEvent.setup();
    renderWithProviders(<JobList onOpen={vi.fn()} />, { route: '/admin/import' });
    const table = await screen.findByRole('table', { name: 'Завдання імпорту' });
    const link = await within(table).findByRole('link', { name: 'навчальний-план-КІ.pdf' });
    expect(link.getAttribute('href')).toMatch(/^\/admin\/import\?job=[\w-]+$/);
    // жодної кнопки чи посилання всередині посилання: рядок не стає вкладеним інтерактивом
    expect(link.querySelector('a, button')).toBeNull();

    await user.tab();
    while (document.activeElement !== link && document.activeElement !== document.body) await user.tab();
    expect(link).toHaveFocus();
  });

  it('Enter на назві відкриває завдання один раз: адресою, без повторного onOpen від рядка', async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    renderWithProviders(
      <>
        <JobList onOpen={onOpen} />
        <Location />
      </>,
      { route: '/admin/import' },
    );
    const link = await within(await screen.findByRole('table')).findByRole('link', { name: 'навчальний-план-КІ.pdf' });
    link.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('status', { name: 'Адреса' })).toHaveTextContent(/^\?job=[\w-]+$/);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('клік по решті рядка, як і раніше, відкриває завдання через onOpen', async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    renderWithProviders(<JobList onOpen={onOpen} />, { route: '/admin/import' });
    const table = await screen.findByRole('table');
    const row = (await within(table).findByRole('link', { name: 'Програма ЕУІТП.docx' })).closest('tr');
    expect(row).not.toBeNull();
    // клітинка «Стан» — не посилання, тож клік іде рядку
    const [status] = within(row as HTMLElement).getAllByRole('cell');
    await user.click(status as HTMLElement);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ fileName: 'Програма ЕУІТП.docx' }));
  });

  it('після повернення до списку фокус стає на назву того самого завдання, щойно список завантажиться', async () => {
    const first = renderWithProviders(<JobList onOpen={vi.fn()} returnFocusTo={null} />, { route: '/admin/import' });
    const table = await screen.findByRole('table');
    const link = await within(table).findByRole('link', { name: 'Розклад 2025-2026.xlsx' });
    // без завдання, з якого повернулися, фокус не чіпаємо
    expect(link).not.toHaveFocus();
    const id = new URLSearchParams(link.getAttribute('href')?.split('?')[1]).get('job');
    first.unmount();

    // список монтується заново, як після «Усі імпорти»
    renderWithProviders(<JobList onOpen={vi.fn()} returnFocusTo={id} />, { route: '/admin/import' });
    const again = await within(await screen.findByRole('table')).findByRole('link', { name: 'Розклад 2025-2026.xlsx' });
    await waitFor(() => expect(again).toHaveFocus());
  });

  it('завдання, якого вже немає в списку, фокус не забирає й нічого не ламає', async () => {
    renderWithProviders(<JobList onOpen={vi.fn()} returnFocusTo="00000000-0000-0000-0000-000000000000" />, { route: '/admin/import' });
    await within(await screen.findByRole('table')).findByRole('link', { name: 'навчальний-план-КІ.pdf' });
    expect(document.body).toHaveFocus();
  });

  it('помилка списку: повернення фокусу не падає, видно стан помилки', async () => {
    server.use(http.get(apiPath('/import/jobs'), () => HttpResponse.json({ title: 'Збій' }, { status: 500 })));
    renderWithProviders(<JobList onOpen={vi.fn()} returnFocusTo="job-1" />, { route: '/admin/import' });
    expect(await screen.findByRole('button', { name: /Спробувати/ })).toBeInTheDocument();
    expect(document.body).toHaveFocus();
  });
});
