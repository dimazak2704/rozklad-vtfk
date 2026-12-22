import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FreeRoomsDto } from '@/api/types';
import { historyNotPublic } from '@/mocks/handlers/meta';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import FreeRoomsPage from './FreeRoomsPage';

const PAIRS = [
  { pair: 1, startsAt: '08:30', endsAt: '09:50' },
  { pair: 2, startsAt: '10:00', endsAt: '11:20' },
  { pair: 3, startsAt: '11:40', endsAt: '13:00' },
];

function answer(over: Partial<FreeRoomsDto> = {}): FreeRoomsDto {
  return {
    date: '2026-11-18',
    pair: 2,
    startsAt: '10:00',
    endsAt: '11:20',
    studyDay: true,
    pairs: PAIRS,
    rooms: [
      { id: 'r304', name: '304', type: 'CLASSROOM', capacity: 32, building: 'Корпус 1', maxParallel: 1, freePlaces: 1 },
      { id: 'r6', name: '6', type: 'COMPUTER_LAB', capacity: 30, building: 'Корпус 2', maxParallel: 1, freePlaces: 1 },
      { id: 'gym', name: 'с.з.', type: 'GYM', capacity: null, building: null, maxParallel: 10, freePlaces: 4 },
    ],
    ...over,
  };
}

/** Запити сторінки до /public/rooms/free: що вона просила (date, pair). */
function serve(respond: (url: URL) => Response): Array<{ date: string | null; pair: string | null }> {
  const seen: Array<{ date: string | null; pair: string | null }> = [];
  server.use(
    http.get(apiPath('/public/rooms/free'), ({ request }) => {
      const url = new URL(request.url);
      seen.push({ date: url.searchParams.get('date'), pair: url.searchParams.get('pair') });
      return respond(url);
    }),
  );
  return seen;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-18T08:30:00Z'));
});

afterEach(() => vi.useRealTimers());

describe('«Вільні аудиторії»', () => {
  it('без параметрів показує дату й пару, які взяв сервер, і аудиторії за корпусами', async () => {
    const seen = serve(() => HttpResponse.json(answer()));
    renderWithProviders(<FreeRoomsPage />, { route: '/free-rooms' });

    expect(await screen.findByText(/Вільно 3\s+аудиторії/)).toBeInTheDocument();
    expect(seen[0]).toEqual({ date: null, pair: null });
    expect(screen.getByText('2 пара, 10:00–11:20')).toBeInTheDocument();
    // 10:30 за Києвом — друга пара йде: перемикач називає її «зараз», а вибір — окремо
    expect(screen.getByRole('radio', { name: '2 пара, 10:00–11:20, зараз' })).toBeChecked();
    expect(screen.getByRole('radio', { name: '3 пара, 11:40–13:00' })).not.toBeChecked();

    const first = screen.getByRole('region', { name: 'Корпус 1' });
    expect(within(first).getByRole('link', { name: /Аудиторія 304/ })).toHaveAttribute('href', '/r/r304?date=2026-11-18&view=day');
    expect(within(first).getByText(/^32\s+місця$/)).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Корпус 2' })).getByText(/Компʼютерний клас · 30\s+місць/)).toBeInTheDocument();
    const other = screen.getByRole('region', { name: 'Корпус не вказано' });
    expect(within(other).getByText('вільно місць для груп: 4')).toBeInTheDocument();
  });

  it('після останнього дзвінка пʼятниці без дати показує понеділок, а не минулу 1 пару', async () => {
    // пʼятниця, 13 листопада, 18:30 за Києвом: пари скінчилися (головна вже каже про понеділок)
    vi.setSystemTime(new Date('2026-11-13T16:30:00Z'));
    const seen = serve((url) =>
      HttpResponse.json(answer({ date: url.searchParams.get('date') ?? '2026-11-13', pair: 1, startsAt: '08:30', endsAt: '09:50' })),
    );
    renderWithProviders(<FreeRoomsPage />, { route: '/free-rooms' });

    expect(await screen.findByText(/Вільно 3\s+аудиторії/)).toBeInTheDocument();
    expect(seen.at(-1)).toEqual({ date: '2026-11-16', pair: null });
    expect(screen.getByText('пн, 16 лист.')).toBeInTheDocument();
    expect(screen.queryByText('пт, 13 лист.')).not.toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Корпус 1' })).getByRole('link', { name: /Аудиторія 304/ })).toHaveAttribute(
      'href',
      '/r/r304?date=2026-11-16&view=day',
    );
  });

  it('вибір пари просить сервер саме її на ту саму дату', async () => {
    const user = userEvent.setup();
    const seen = serve((url) => HttpResponse.json(answer({ pair: Number(url.searchParams.get('pair') ?? 2) })));
    renderWithProviders(<FreeRoomsPage />, { route: '/free-rooms' });
    await screen.findByText(/Вільно 3\s+аудиторії/);

    await user.click(screen.getByRole('radio', { name: '3 пара, 11:40–13:00' }));

    expect(await screen.findByText('3 пара, 11:40–13:00')).toBeInTheDocument();
    expect(seen.at(-1)).toEqual({ date: '2026-11-18', pair: '3' });
  });

  it('усі зайняті, вихідний і збій — свої стани', async () => {
    serve((url) =>
      url.searchParams.get('pair') === '1'
        ? HttpResponse.json(answer({ pair: 1, rooms: [] }))
        : url.searchParams.get('date') === '2026-11-21'
          ? HttpResponse.json(answer({ date: '2026-11-21', studyDay: false, pairs: [], startsAt: null, endsAt: null }))
          : problem({ status: 500 }),
    );
    const busy = renderWithProviders(<FreeRoomsPage />, { route: '/free-rooms?date=2026-11-18&pair=1' });
    expect(await screen.findByText('Усі аудиторії на цій парі зайняті')).toBeInTheDocument();
    busy.unmount();

    const weekend = renderWithProviders(<FreeRoomsPage />, { route: '/free-rooms?date=2026-11-21&pair=2' });
    expect(await screen.findByText('Цього дня занять немає')).toBeInTheDocument();
    // без дзвінків — пари 1..8 без часу
    expect(screen.getByRole('radio', { name: '8 пара' })).toBeInTheDocument();
    weekend.unmount();

    renderWithProviders(<FreeRoomsPage />, { route: '/free-rooms?date=2026-11-18&pair=2' });
    expect(await screen.findByText(/Не вдалося знайти вільні аудиторії/)).toBeInTheDocument();
  });

  it('давня дата гостю — спокійне пояснення про архів, а не помилка', async () => {
    serve(() => historyNotPublic('2026-11-11'));
    renderWithProviders(<FreeRoomsPage />, { route: '/free-rooms?date=2026-10-01&pair=2' });
    expect(await screen.findByText('Ця дата вже в архіві')).toBeInTheDocument();
    expect(screen.getByText('Старіший розклад бачить лише персонал коледжу.')).toBeInTheDocument();
  });
});

describe('«Вільні аудиторії»: фонове оновлення не вдалося', () => {
  it('список лишається, а рядок над ним каже про збій', async () => {
    let down = false;
    serve(() => (down ? problem({ status: 503, detail: 'Збій' }) : HttpResponse.json(answer())));
    const { queryClient } = renderWithProviders(<FreeRoomsPage />, { route: '/rooms/free' });
    expect(await screen.findByRole('link', { name: /304/ })).toBeInTheDocument();
    down = true;
    await act(() => queryClient.refetchQueries());
    expect(screen.getByRole('link', { name: /304/ })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('Не вдалося оновити вільні аудиторії, показано попередні дані.', { exact: false })).toBeInTheDocument();
  });
});
