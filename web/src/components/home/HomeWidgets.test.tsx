import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import type { JournalOverviewDto, StaffHomeDto, StudentHomeDto } from '@/api/home';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import { JournalsWidget } from './JournalsWidget';
import { StudentHomeSummary } from './StudentHomeSummary';
import { TeacherHomeSummary } from './TeacherHomeSummary';

const FRIDAY = '2026-11-20';

const STAFF: StaffHomeDto = {
  date: FRIDAY,
  teacher: { teacherId: 't', pairs: 3, changes: 1, unmarked: 1, next: null, lastDay: { date: '2026-11-19', pairs: 2, filledPairs: 2 } },
  curator: [{ groupId: 'g1', code: '4КІ1', absentStudents: 2, absentHours: 4, unexcusedStudents: 1 }],
};

const OVERVIEW: JournalOverviewDto = {
  date: FRIDAY,
  day: { from: FRIDAY, to: FRIDAY, pairs: 50, filledPairs: 41 },
  week: { from: '2026-11-13', to: '2026-11-19', pairs: 200, filledPairs: 174 },
  unmarkedTotal: 7,
  unmarked: Array.from({ length: 7 }, (_, i) => ({
    columnId: `c${i}`,
    gradebookId: `gb${i}`,
    pair: 1 + (i % 3),
    startsAt: '08:30',
    endsAt: '09:50',
    group: { id: `g${i}`, label: `${i + 1}КІ1` },
    discipline: { id: 'd', label: 'СТП' },
    teacher: i === 0 ? null : { id: 't', label: 'Тестенко О.П.' },
    subgroup: i === 1 ? 2 : 0,
    fromChange: false,
  })),
  lowestGroups: [{ group: { id: 'g9', label: '2ОП1' }, pairs: 20, filledPairs: 9 }],
};

describe('підсумок викладача на «Сьогодні»', () => {
  it('речення дня з посиланням на журнал і рядок куратора з посиланням на групу', async () => {
    server.use(http.get(apiPath('/me/home'), () => HttpResponse.json(STAFF)));
    renderWithProviders(<TeacherHomeSummary />, { route: '/me' });
    const summary = await screen.findByTestId('home-summary');
    expect(summary).toHaveTextContent('Сьогодні 3 пари, 1 заміна, 1 пара без відмітки, журнал за вчора заповнено.');
    expect(within(summary).getByRole('link', { name: /^1\sпара без відмітки$/ })).toHaveAttribute('href', '/me/journal');
    expect(screen.getByRole('link', { name: /^4КІ1: сьогодні відсутні 2\sстуденти$/ })).toHaveAttribute('href', '/me/curator/g1');
  });

  it('без викладача й груп — нічого; збій — тихий рядок із повтором', async () => {
    server.use(http.get(apiPath('/me/home'), () => HttpResponse.json({ date: FRIDAY, teacher: null, curator: [] })));
    const { container, unmount } = renderWithProviders(<TeacherHomeSummary />, { route: '/me' });
    // поки підсумок їде, стоїть скелет; коли він зник — компонент вирішив нічого не малювати
    await waitFor(() => expect(container.querySelector('[aria-busy="true"]')).toBeNull());
    expect(container).toBeEmptyDOMElement();
    unmount();

    server.use(http.get(apiPath('/me/home'), () => problem({ status: 503, detail: 'Сервіс недоступний' })));
    renderWithProviders(<TeacherHomeSummary />, { route: '/me' });
    expect(await screen.findByText('Не вдалося скласти підсумок дня.', {}, { timeout: 10_000 })).toBeInTheDocument();
  });
});

describe('підсумок студента', () => {
  it('поріг перейдено — червоне посилання на «Пропуски»', async () => {
    const home: StudentHomeDto = {
      date: FRIDAY,
      studyDay: true,
      pairs: 2,
      changes: 0,
      unseenChanges: 0,
      firstStartsAt: '08:30',
      lastEndsAt: '12:00',
      absences: { from: '2026-09-01', to: FRIDAY, hours: 24, unexcusedHours: 22, level: 'WARN', warnHours: 20, criticalHours: 40 },
    };
    server.use(http.get(apiPath('/student/me/home'), () => HttpResponse.json(home)));
    renderWithProviders(<StudentHomeSummary />, { route: '/s' });
    const link = await screen.findByRole('link', { name: /понад поріг 20/ });
    expect(link).toHaveAttribute('href', '/s/absences');
    expect(link).toHaveClass('text-danger');
    expect(screen.getByTestId('student-home-summary')).toHaveTextContent('Сьогодні 2 пари, з 08:30 до 12:00');
  });
});

describe('віджет «Журнали»', () => {
  it('речення, тиждень, пʼять пар без відмітки з переходом у журнал і найгірші групи', async () => {
    server.use(http.get(apiPath('/admin/journal/overview'), () => HttpResponse.json(OVERVIEW)));
    renderWithProviders(<JournalsWidget date={FRIDAY} today={FRIDAY} />, { route: '/admin' });
    expect(await screen.findByTestId('journals-fill')).toHaveTextContent('Сьогодні відмічено 41 з 50 пар.');
    expect(screen.getByTestId('journals-week')).toHaveTextContent('За попередні 7 днів заповнено 87 %.');
    expect(screen.getByRole('progressbar', { name: 'Заповнено пар' })).toHaveAttribute('aria-valuenow', '41');
    expect(screen.getByRole('heading', { name: /^7\sпар без відмітки$/ })).toBeInTheDocument();
    const rows = within(screen.getByRole('list', { name: 'Пари без відмітки' })).getAllByRole('link');
    expect(rows).toHaveLength(5);
    expect(rows[0]).toHaveAttribute('href', '/admin/journals/gb0');
    expect(rows[1]).toHaveTextContent('2 підгрупа');
    expect(screen.getByText('І ще 2 пари.')).toBeInTheDocument();
    expect(screen.getByTestId('journals-lowest')).toHaveTextContent('Найменше заповнено за тиждень: 2ОП1 45 %.');
  });

  it('усе відмічено, день без пар, інша дата, збій', async () => {
    server.use(http.get(apiPath('/admin/journal/overview'), () => HttpResponse.json({ ...OVERVIEW, unmarkedTotal: 0, unmarked: [], lowestGroups: [] })));
    const first = renderWithProviders(<JournalsWidget date={FRIDAY} today={FRIDAY} />, { route: '/admin' });
    expect(await screen.findByText('Усі пари, що вже скінчилися, відмічено.')).toBeInTheDocument();
    first.unmount();

    const past = { ...OVERVIEW, date: '2026-11-19', unmarkedTotal: 0, unmarked: [] };
    server.use(http.get(apiPath('/admin/journal/overview'), () => HttpResponse.json(past)));
    const yesterday = renderWithProviders(<JournalsWidget date="2026-11-19" today={FRIDAY} />, { route: '/admin' });
    expect(await screen.findByTestId('journals-fill')).toHaveTextContent('Вчора заповнено 41 з 50 пар (82 %).');
    yesterday.unmount();

    const empty = { ...OVERVIEW, date: '2026-11-18', day: { from: '2026-11-18', to: '2026-11-18', pairs: 0, filledPairs: 0 }, unmarkedTotal: 0, unmarked: [] };
    server.use(http.get(apiPath('/admin/journal/overview'), () => HttpResponse.json(empty)));
    const second = renderWithProviders(<JournalsWidget date="2026-11-18" today={FRIDAY} />, { route: '/admin' });
    expect(await screen.findByTestId('journals-fill')).toHaveTextContent('Цього дня пар у журналах немає.');
    expect(screen.queryByRole('progressbar')).toBeNull();
    second.unmount();

    server.use(http.get(apiPath('/admin/journal/overview'), () => problem({ status: 500, detail: 'Збій' })));
    renderWithProviders(<JournalsWidget date={FRIDAY} today={FRIDAY} />, { route: '/admin' });
    expect(await screen.findByRole('button', { name: 'Спробувати ще раз' }, { timeout: 10_000 })).toBeInTheDocument();
  });
});
