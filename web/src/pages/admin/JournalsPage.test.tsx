import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import JournalsPage from './JournalsPage';
import { matchesQuery } from './journals-filter';

describe('JournalsPage', () => {
  it('усі журнали семестру за групами; пошук і група звужують список, «Скинути» повертає все', async () => {
    const user = userEvent.setup();
    renderWithProviders(<JournalsPage />, { route: '/admin/journals' });
    expect(await screen.findByRole('heading', { name: 'Журнали', level: 1 })).toBeInTheDocument();
    // перший виклик мок-API будує журнали семестру — це повільно
    const groups = await screen.findAllByRole('heading', { level: 2 }, { timeout: 15_000 });
    expect(groups.length).toBeGreaterThan(0);
    // журнал відкривається в панелі диспетчера, а не в кабінеті викладача
    expect(screen.getAllByRole('link').some((link) => link.getAttribute('href')?.startsWith('/me/journal/'))).toBe(false);
    const links = screen.getAllByRole('link').filter((link) => link.getAttribute('href')?.startsWith('/admin/journals/'));
    expect(links.length).toBeGreaterThan(1);

    const firstDiscipline = links[0]!.querySelector('.text-cell')!.textContent;
    await user.type(screen.getByRole('searchbox', { name: 'Дисципліна або викладач' }), firstDiscipline);
    const filtered = screen.getAllByRole('link').filter((link) => link.getAttribute('href')?.startsWith('/admin/journals/'));
    expect(filtered.length).toBeLessThanOrEqual(links.length);
    expect(filtered.every((link) => link.textContent?.includes(firstDiscipline))).toBe(true);

    await user.type(screen.getByRole('searchbox', { name: 'Дисципліна або викладач' }), ' такої дисципліни немає');
    expect(screen.getByText('Таких журналів немає.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Скинути' }));
    expect(screen.getAllByRole('link').filter((link) => link.getAttribute('href')?.startsWith('/admin/journals/'))).toHaveLength(links.length);
  }, 30_000);

  it('порожній семестр — речення замість списку і без фільтрів', async () => {
    server.use(http.get(apiPath('/admin/journal/gradebooks'), () => HttpResponse.json([])));
    renderWithProviders(<JournalsPage />);
    expect(await screen.findByText('У цьому семестрі ще немає журналів.')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Фільтри' })).not.toBeInTheDocument();
  });

  it('помилка сервера — одна помилка на сторінку з повтором', async () => {
    server.use(http.get(apiPath('/admin/journal/gradebooks'), () => HttpResponse.json({ status: 503 }, { status: 503 })));
    renderWithProviders(<JournalsPage />);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Спробувати ще раз/ })).toBeInTheDocument();
  });
});

describe('matchesQuery', () => {
  const gradebook = {
    discipline: { name: "Об'єктно-орієнтоване програмування" },
    teachers: [{ id: 't', shortName: 'Кравчук О. П.', firstName: 'Олег', lastName: 'Кравчук', middleName: 'Петрович' }],
  } as unknown as Parameters<typeof matchesQuery>[0];

  it('порожній пошук пропускає все; регістр і апострофи не важать', () => {
    expect(matchesQuery(gradebook, '  ')).toBe(true);
    expect(matchesQuery(gradebook, 'обʼєктно')).toBe(true);
    expect(matchesQuery(gradebook, 'ООП-курс')).toBe(false);
  });
});
