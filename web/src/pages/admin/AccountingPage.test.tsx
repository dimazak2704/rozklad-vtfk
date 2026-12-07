import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import type { AccountingRow } from '@/api/accounting';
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
