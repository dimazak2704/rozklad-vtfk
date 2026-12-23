import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import type { AccountingRow } from '@/api/accounting';
import { SEMESTERS } from '@/mocks/fixtures';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import AccountingPage from './AccountingPage';

const WAIT = { timeout: 10_000 };

/** 60 дисциплін: перша не встигне (з дією «Додати 2 пари»), решта йдуть за планом. */
function rows(): AccountingRow[] {
  return Array.from({ length: 60 }, (_, index) => {
    const behind = index === 0;
    return {
      group: { id: `g-${Math.floor(index / 10)}`, code: `${Math.floor(index / 10) + 1}КІ1`, course: 1 },
      discipline: { id: `d-${index}`, shortName: `Д${String(index).padStart(2, '0')}`, name: index === 0 ? 'Культурологія' : `Д${String(index).padStart(2, '0')}`, color: null },
      plan: 46,
      fact: 30,
      remaining: behind ? 12 : 16,
      forecast: behind ? 42 : 46,
      status: behind ? 'WILL_UNDERRUN' : 'ON_TRACK',
      forecastFinishDate: behind ? null : '2026-12-14',
      suggestion: behind ? { kind: 'ADDITIONAL', text: 'Не вистачає 4 год: додати 2 пари', fromDate: null, lessons: 2, lessonIds: [] } : null,
      hoursPerWeek: 3,
      planSource: 'AUTO',
    };
  });
}

describe('Облік годин', () => {
  it('дія «Додати 2 пари» видна одразу, без наведення на рядок; повна назва — лише там, де вона є', { timeout: 20_000 }, async () => {
    server.use(http.get(apiPath('/admin/accounting'), () => HttpResponse.json(rows())));
    renderWithProviders(<AccountingPage />, { route: '/admin/accounting' });
    const table = await screen.findByRole('table', { name: /Облік годин/ }, WAIT);
    const action = await within(table).findByRole('link', { name: /^Додати 2 пари: 1КІ1, Д00/ }, WAIT);
    expect(action.className).not.toMatch(/opacity-0/);
    expect(within(table).getByText('Культурологія')).toBeInTheDocument();
  });

  it('дисципліни без жодної пари немає в розкладі: веде до групи в розкладі, а не до 23 додаткових пар', { timeout: 20_000 }, async () => {
    const [first, ...rest] = rows() as [AccountingRow, ...AccountingRow[]];
    const missing: AccountingRow = {
      ...first,
      fact: 0,
      remaining: 0,
      forecast: 0,
      suggestion: { kind: 'ADDITIONAL', text: 'Не вистачає 46 год: додати 23 пари', fromDate: null, lessons: 23, lessonIds: [] },
    };
    server.use(http.get(apiPath('/admin/accounting'), () => HttpResponse.json([missing, ...rest])));
    renderWithProviders(<AccountingPage />, { route: '/admin/accounting' });
    const table = await screen.findByRole('table', { name: /Облік годин/ }, WAIT);
    const link = await within(table).findByRole('link', { name: 'Немає в розкладі: 1КІ1, Д00 — відкрити розклад групи' }, WAIT);
    const target = new URL(link.getAttribute('href') ?? '', 'http://x');
    expect([target.pathname, target.searchParams.get('q')]).toEqual(['/admin/timetable', '1КІ1']);
    expect(within(table).queryByRole('link', { name: /^Додати/ })).not.toBeInTheDocument();
  });

  it('інший семестр: посилання, що відкрили б активний, немає — лише слова; зняти пари з дати можна', { timeout: 20_000 }, async () => {
    const [first, second, third] = rows() as [AccountingRow, AccountingRow, AccountingRow];
    const other = SEMESTERS.find((s) => !s.active)?.id ?? '';
    const missing: AccountingRow = { ...first, fact: 0, remaining: 0, forecast: 0 };
    const behind: AccountingRow = { ...second, status: 'WILL_UNDERRUN', forecast: 42, suggestion: first.suggestion };
    const surplus: AccountingRow = {
      ...third,
      suggestion: { kind: 'DISCIPLINE_FINISHED', text: 'Вичитано 3 грудня: зняти 2 пари після цієї дати', fromDate: '2027-05-20', lessons: 2, lessonIds: [] },
    };
    server.use(http.get(apiPath('/admin/accounting'), () => HttpResponse.json([missing, behind, surplus])));
    renderWithProviders(<AccountingPage />, { route: `/admin/accounting?semester=${other}` });
    const table = await screen.findByRole('table', { name: /Облік годин/ }, WAIT);
    expect(await within(table).findByText('Немає в розкладі', undefined, WAIT)).toBeInTheDocument();
    const links = within(table).getAllByRole('link');
    expect(links).toHaveLength(1);
    expect(new URL(links[0]?.getAttribute('href') ?? '', 'http://x').searchParams.get('date')).toBe('2027-05-20');
  });

  it('інший семестр без плану: «Внести навантаження» відкриває його ж', { timeout: 20_000 }, async () => {
    const other = SEMESTERS.find((s) => !s.active)?.id ?? '';
    server.use(http.get(apiPath('/admin/accounting'), () => HttpResponse.json([])));
    renderWithProviders(<AccountingPage />, { route: `/admin/accounting?semester=${other}` });
    expect(await screen.findByRole('link', { name: 'Внести навантаження' }, WAIT)).toHaveAttribute('href', `/admin/load?semester=${other}`);
  });

  it('на дотику повна назва дисципліни переноситься, а стрілка дії тримається за останнє слово й є натискання', { timeout: 20_000 }, async () => {
    server.use(http.get(apiPath('/admin/accounting'), () => HttpResponse.json(rows())));
    renderWithProviders(<AccountingPage />, { route: '/admin/accounting' });
    const table = await screen.findByRole('table', { name: /Облік годин/ }, WAIT);
    // рядок обліку нікуди не веде, а підказки на дотику немає — тож на планшеті назва не обрізається
    const full = await within(table).findByText('Культурологія', undefined, WAIT);
    expect(full).toHaveClass('truncate', 'pointer-coarse:whitespace-normal', 'pointer-coarse:w-auto');

    const action = await within(table).findByRole('link', { name: /^Додати 2 пари: 1КІ1, Д00/ }, WAIT);
    expect(action).toHaveClass('active:bg-active');
    const tail = action.querySelector('svg')?.parentElement;
    expect(tail).toHaveClass('whitespace-nowrap');
    expect(tail?.textContent).toBe('пари\u00a0');
  });

  it('«Усі дисципліни» — сторінками по 50, як у навантаженні', { timeout: 20_000 }, async () => {
    const user = userEvent.setup();
    server.use(http.get(apiPath('/admin/accounting'), () => HttpResponse.json(rows())));
    renderWithProviders(<AccountingPage />, { route: '/admin/accounting?status=all' });
    const table = await screen.findByRole('table', { name: /Облік годин/ }, WAIT);
    expect(await screen.findByText('1–50 з 60 дисциплін', undefined, WAIT)).toBeInTheDocument();
    expect(within(table).getAllByRole('row')).toHaveLength(51);
    await user.click(screen.getByRole('button', { name: 'Наступна сторінка' }));
    expect(await screen.findByText('51–60 з 60 дисциплін')).toBeInTheDocument();
    expect(within(table).getAllByRole('row')).toHaveLength(11);
  });
});
