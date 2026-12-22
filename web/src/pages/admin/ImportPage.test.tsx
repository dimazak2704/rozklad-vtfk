import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { useLocation } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import type { ImportJob } from '@/api/import';
import type { Page } from '@/api/types';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { IMPORT_KIND_HINT, IMPORT_KIND_LABEL } from '@/components/import/labels';
import { renderWithProviders } from '@/test/render';
import ImportPage from './ImportPage';

describe('ImportPage: довідка «Що можна імпортувати?»', () => {
  it('називає всі види, які приймає вибір файлу, разом із графіком освітнього процесу', async () => {
    renderWithProviders(<ImportPage />, { route: '/admin/import' });
    const help = await screen.findByRole('complementary', { name: 'Довідка про імпорт' });
    const terms = within(help)
      .getAllByRole('term')
      .map((term) => term.textContent);
    expect(terms).toEqual(['Розклад (Excel)', 'Графік освітнього процесу', 'Програма дисципліни', 'Навчальний план', 'Розпорядження']);
    expect(within(help).getByText(IMPORT_KIND_HINT.ACADEMIC_CALENDAR_XLSX)).toBeInTheDocument();
    expect(within(help).getByText(IMPORT_KIND_LABEL.ACADEMIC_CALENDAR_XLSX).tagName).toBe('DT');
  });
});

describe('ImportPage: завдання з клавіатури', () => {
  afterEach(() => vi.restoreAllMocks());

  it('Enter на назві → повний текст помилки → «Усі імпорти» повертає фокус на те саме завдання', async () => {
    // як на ноутбуці: список-телефон схований CSS (jsdom розмітки не рахує)
    vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(function (this: Element) {
      return (this.closest('ul[aria-label="Завдання імпорту"]') ? [] : [new DOMRect(0, 0, 100, 20)]) as unknown as DOMRectList;
    });
    const user = userEvent.setup();
    renderWithProviders(<ImportPage />, { route: '/admin/import' });
    const name = 'навчальний-план-КІ.pdf';
    const link = await within(await screen.findByRole('table', { name: 'Завдання імпорту' })).findByRole('link', { name });
    link.focus();
    await user.keyboard('{Enter}');

    expect(await screen.findByRole('heading', { level: 2, name })).toBeInTheDocument();
    const review = await screen.findByRole('region', { name: 'Застосування імпорту' });
    expect(await within(review).findByText(/^Денний бюджет ШІ.*збільште бюджет у налаштуваннях\.$/)).toBeInTheDocument();

    screen.getByRole('link', { name: /Усі імпорти/ }).focus();
    await user.keyboard('{Enter}');
    const table = await screen.findByRole('table', { name: 'Завдання імпорту' });
    const back = await within(table).findByRole('link', { name });
    await waitFor(() => expect(back).toHaveFocus());
  });
});

describe('ImportPage: повернення до тієї самої сторінки списку', () => {
  afterEach(() => vi.restoreAllMocks());

  function LocationProbe() {
    const location = useLocation();
    return <output data-testid="location">{location.search}</output>;
  }

  it('завдання з другої сторінки → «Усі імпорти» повертає на другу сторінку й фокус на те саме завдання', async () => {
    vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(function (this: Element) {
      return (this.closest('ul[aria-label="Завдання імпорту"]') ? [] : [new DOMRect(0, 0, 100, 20)]) as unknown as DOMRectList;
    });
    // 25 завершених завдань (сторінка — 20): шаблон — справжнє завдання з мок-API, міняємо лише id і назву
    const [template] = (await api.get<Page<ImportJob>>('/import/jobs')).items;
    if (!template) throw new Error('у мок-API немає завдань імпорту');
    const all = Array.from({ length: 25 }, (_, i) => ({ ...template, status: 'APPLIED' as const, id: `job-${i}`, fileName: `Розклад-${i}.xlsx` }));
    server.use(
      http.get(apiPath('/import/jobs'), ({ request }) => {
        const url = new URL(request.url);
        const page = Number(url.searchParams.get('page') ?? 0);
        const size = Number(url.searchParams.get('size') ?? 20);
        return HttpResponse.json({ items: all.slice(page * size, (page + 1) * size), page, size, total: all.length });
      }),
      http.get(apiPath('/import/jobs/:id'), ({ params }) => HttpResponse.json(all.find((job) => job.id === params.id))),
    );
    const user = userEvent.setup();
    renderWithProviders(
      <>
        <ImportPage />
        <LocationProbe />
      </>,
      { route: '/admin/import' },
    );
    await within(await screen.findByRole('table', { name: 'Завдання імпорту' })).findByRole('link', { name: 'Розклад-0.xlsx' });
    await user.click(screen.getByRole('button', { name: 'Наступна сторінка' }));
    const link = await within(screen.getByRole('table', { name: 'Завдання імпорту' })).findByRole('link', { name: 'Розклад-22.xlsx' });
    expect(screen.getByTestId('location')).toHaveTextContent('?page=1');

    await user.click(link);
    expect(await screen.findByRole('heading', { level: 2, name: 'Розклад-22.xlsx' })).toBeInTheDocument();
    expect(screen.getByTestId('location').textContent).toBe('?page=1&job=job-22');
    const listLink = screen.getByRole('link', { name: /Усі імпорти/ });
    expect(listLink).toHaveAttribute('href', '/admin/import?page=1');

    await user.click(listLink);
    const back = await within(await screen.findByRole('table', { name: 'Завдання імпорту' })).findByRole('link', { name: 'Розклад-22.xlsx' });
    await waitFor(() => expect(back).toHaveFocus());
    expect(screen.getByTestId('location').textContent).toBe('?page=1');
  });

  it('сторінки з адреси вже немає — показує останню наявну, а не «Імпортів ще не було»', async () => {
    renderWithProviders(<ImportPage />, { route: '/admin/import?page=7' });
    const table = await screen.findByRole('table', { name: 'Завдання імпорту' });
    expect(await within(table).findAllByRole('link')).not.toHaveLength(0);
    expect(screen.queryByText('Імпортів ще не було.')).not.toBeInTheDocument();
  });
});
