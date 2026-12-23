import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { UseQueryResult } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ScheduleDto } from '@/api/types';
import type { ScheduleParams } from '@/components/public/schedule/schedule-params';
import { DEMO_WEEK } from '@/pages/dev/demo-data';
import { renderWithProviders } from '@/test/render';
import { MyLessons } from './MyLessons';

const params: ScheduleParams = {
  date: '2026-11-12',
  today: '2026-11-12',
  homeDate: '2026-11-12',
  view: 'day',
  subgroup: null,
  week: { from: '2026-11-09', to: '2026-11-13' },
  setDate: vi.fn(),
  setView: vi.fn(),
  setSubgroup: vi.fn(),
};

// ще вантажиться: перевіряємо лише заголовок розділу з керуваннями
const pending = { data: undefined, isError: false, isPlaceholderData: false, isFetching: true } as unknown as UseQueryResult<ScheduleDto>;

function phone(matches: boolean) {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: matches && query.includes('max-width: 639.98px'),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }),
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('MyLessons: керування тижнем', () => {
  it('на телефоні тиждень і «День / Тиждень» стоять одним рядком, дати — коротко', () => {
    phone(true);
    renderWithProviders(<MyLessons query={pending} params={params} weekNumber={11} />);
    const week = screen.getByRole('group', { name: 'Вибір тижня' });
    const view = screen.getByRole('radiogroup', { name: 'Подання розкладу' });
    expect(week.parentElement).toBe(view.parentElement);
    expect(week.parentElement).toHaveClass('justify-between');
    expect(week).toHaveTextContent('9–13 лист.');
  });

  it('на ширшому екрані — повна дата тижня', () => {
    phone(false);
    renderWithProviders(<MyLessons query={pending} params={params} weekNumber={11} />);
    expect(screen.getByRole('group', { name: 'Вибір тижня' })).toHaveTextContent('9–13 листопада');
  });

  it('на телефоні інший тиждень має видиме «До цього тижня»: веде до сьогодні, а фокус стає на розклад', async () => {
    phone(true);
    const setDate = vi.fn();
    const away = { ...params, date: '2026-12-09', week: { from: '2026-12-07', to: '2026-12-11' }, setDate };
    const { rerender } = renderWithProviders(<MyLessons query={pending} params={away} weekNumber={15} />);
    const back = screen.getByRole('button', { name: 'До цього тижня' });
    expect(back).not.toHaveClass('hidden');
    await userEvent.setup().click(back);
    expect(setDate).toHaveBeenCalledWith('2026-11-12');
    expect(document.activeElement).toHaveAttribute('tabindex', '-1');
    expect(screen.getByRole('region', { name: 'Мої пари' })).toContainElement(document.activeElement as HTMLElement);

    rerender(<MyLessons query={pending} params={params} weekNumber={11} />);
    expect(screen.queryByRole('button', { name: 'До цього тижня' })).not.toBeInTheDocument();
  });
});

describe('MyLessons: тиждень без пар', () => {
  it('цей тиждень — «Цього тижня», інший — з датами', () => {
    phone(false);
    const empty: ScheduleDto = { ...DEMO_WEEK, days: DEMO_WEEK.days.map((d) => ({ ...d, lessons: [] })) };
    const loaded = { data: empty, isError: false, isPlaceholderData: false, isFetching: false } as unknown as UseQueryResult<ScheduleDto>;
    const { rerender } = renderWithProviders(<MyLessons query={loaded} params={params} weekNumber={11} />);
    expect(screen.getByText('Цього тижня у вас пар немає.')).toBeInTheDocument();
    const other = { ...params, date: '2026-11-16', week: { from: '2026-11-16', to: '2026-11-20' } };
    rerender(<MyLessons query={loaded} params={other} weekNumber={12} />);
    expect(screen.getByText(/^На тижні 16–20\sлистопада у вас пар немає\.$/)).toBeInTheDocument();
  });
});

describe('MyLessons: тиждень сіткою', () => {
  it('під часом рядка — пʼятничний час пари, як на публічній сторінці', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query: string) => ({ matches: query.includes('min-width: 768px'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as MediaQueryList,
    );
    const mine: ScheduleDto = { ...DEMO_WEEK, owner: { type: 'TEACHER', id: 't-krentsin', label: 'Кренцін' } };
    const loaded = { data: mine, isError: false, isPlaceholderData: false, isFetching: false } as unknown as UseQueryResult<ScheduleDto>;
    renderWithProviders(<MyLessons query={loaded} params={{ ...params, view: 'week' }} weekNumber={11} />);
    const table = await screen.findByRole('table', { name: /^Розклад: Кренцін/ });
    const fourth = within(table).getAllByRole('rowheader')[3] as HTMLElement;
    expect(fourth).toHaveTextContent(/^412:10до 13:10/);
    await waitFor(() => expect(fourth).toHaveTextContent('у пʼятницю Пт 12:20до 13:20'));
  });
});

describe('MyLessons: без інтернету', () => {
  it('тиждень, якого ще немає, не «вантажиться» без кінця: сказано, що немає інтернету й що далі', () => {
    const paused = { ...pending, fetchStatus: 'paused', isFetching: false } as unknown as UseQueryResult<ScheduleDto>;
    renderWithProviders(<MyLessons query={paused} params={params} weekNumber={11} />);
    expect(screen.getByText('Немає інтернету')).toBeInTheDocument();
    expect(screen.getByText('Розклад завантажиться сам, щойно зʼявиться звʼязок.')).toBeInTheDocument();
    expect(screen.queryByText('Завантажуємо розклад…')).not.toBeInTheDocument();
  });

  it('на екрані дані попереднього тижня — їх не показуємо; дані цього тижня лишаються', () => {
    const data = DEMO_WEEK;
    const other = { ...pending, data, isPlaceholderData: true, fetchStatus: 'paused', isFetching: false } as unknown as UseQueryResult<ScheduleDto>;
    const view = renderWithProviders(<MyLessons query={other} params={{ ...params, view: 'week' }} weekNumber={11} />);
    expect(screen.getByText('Немає інтернету')).toBeInTheDocument();
    view.unmount();
    const own = { ...other, isPlaceholderData: false } as unknown as UseQueryResult<ScheduleDto>;
    renderWithProviders(<MyLessons query={own} params={{ ...params, view: 'week' }} weekNumber={11} />);
    expect(screen.queryByText('Немає інтернету')).not.toBeInTheDocument();
  });
});
