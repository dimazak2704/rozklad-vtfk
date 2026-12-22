import type { UseQueryResult } from '@tanstack/react-query';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { usePublicSchedule } from '@/api/public';
import { resetSavedCopies } from '@/api/saved-copy';
import { SAVED_COPY_HEADER } from '@/api/saved-copy-plugin';
import type { ScheduleDto } from '@/api/types';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { DEMO_WEEK } from '@/pages/dev/demo-data';
import { renderWithProviders } from '@/test/render';
import type { ScheduleParams } from './schedule-params';
import { ScheduleExplorer } from './ScheduleExplorer';

function params(date: string, from: string, to: string): ScheduleParams {
  return {
    date,
    today: '2026-11-09',
    homeDate: '2026-11-09',
    view: 'week',
    subgroup: null,
    week: { from, to },
    setDate: vi.fn(),
    setView: vi.fn(),
    setSubgroup: vi.fn(),
  };
}

/** Стан запиту так, як його віддає TanStack Query: дані, чи це дані попереднього ключа, і чи запит на паузі. */
function query(data: ScheduleDto | undefined, state: { placeholder: boolean; paused: boolean }): UseQueryResult<ScheduleDto> {
  return {
    data,
    isPlaceholderData: state.placeholder,
    fetchStatus: state.paused ? 'paused' : 'idle',
    isError: false,
    error: null,
    isFetching: false,
    refetch: vi.fn(),
  } as unknown as UseQueryResult<ScheduleDto>;
}

describe('ScheduleExplorer без мережі', () => {
  it('тиждень, який ще не переглядали, не підміняє розкладом попереднього тижня', () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    renderWithProviders(
      <ScheduleExplorer
        query={query(DEMO_WEEK, { placeholder: true, paused: true })}
        params={params('2026-11-16', '2026-11-16', '2026-11-20')}
        perspective="group"
        ownerLabel="4КІ1"
      />,
    );
    expect(screen.getByText('Цей тиждень не збережено на пристрої')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'До поточного тижня' })).toBeInTheDocument();
    // ні сітки попереднього тижня, ні обіцянки «показано збережений розклад»
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByText(/Показано збережений розклад/)).not.toBeInTheDocument();
  });

  it('уже переглянутий тиждень показує зі збереженого й попереджає про мережу', () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    renderWithProviders(
      <ScheduleExplorer
        query={query(DEMO_WEEK, { placeholder: false, paused: true })}
        params={params('2026-11-09', '2026-11-09', '2026-11-13')}
        perspective="group"
        ownerLabel="4КІ1"
      />,
    );
    expect(screen.getByText(/Немає інтернету\. Показано збережений розклад/)).toBeInTheDocument();
    expect(screen.queryByText('Цей тиждень не збережено на пристрої')).not.toBeInTheDocument();
  });

  it('перший відкритий без мережі розклад — пояснення замість нескінченного завантаження', () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    renderWithProviders(
      <ScheduleExplorer
        query={query(undefined, { placeholder: false, paused: true })}
        params={params('2026-11-09', '2026-11-09', '2026-11-13')}
        perspective="group"
        ownerLabel="4КІ1"
      />,
    );
    expect(screen.getByText('Цей тиждень не збережено на пристрої')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'До поточного тижня' })).not.toBeInTheDocument();
  });
});

/** Розклад групи на тиждень після блоку: `lessonsOn` — дати, коли пари є, решта днів навчальні, але без пар. */
function serveNextWeek(monday: number, month: string, lessonsOn: readonly string[], studyDay = true): string[] {
  const asked: string[] = [];
  server.use(
    http.get(apiPath('/public/schedule/:type/:id'), ({ request }) => {
      asked.push(new URL(request.url).searchParams.get('from') ?? '');
      const days = DEMO_WEEK.days.map((d, i) => {
        const date = `${month}-${String(monday + i).padStart(2, '0')}`;
        return { ...d, date, studyDay, note: studyDay ? null : 'Канікули', practices: [], lessons: lessonsOn.includes(date) ? (DEMO_WEEK.days[0]?.lessons ?? []) : [] };
      });
      return HttpResponse.json({ ...DEMO_WEEK, days });
    }),
  );
  return asked;
}

/** Тиждень 21–25 грудня, який усі дні займають збори. */
const CAMP_WEEK: ScheduleDto = {
  ...DEMO_WEEK,
  days: DEMO_WEEK.days.map((d, i) => ({
    ...d,
    date: `2026-12-${21 + i}`,
    studyDay: false,
    note: 'Збори',
    lessons: [],
    practices: [
      {
        periodId: 'p-camp',
        title: 'Збори',
        startsOn: '2026-12-21',
        endsOn: '2026-12-25',
        supervisors: [],
        groups: [{ id: 'g-1', code: '1КІ1', course: 1 }],
        courses: [],
        kind: { code: 'ЗБ', name: 'Збори', color: null, effect: 'SUSPEND' as const },
        room: null,
      },
    ],
  })),
};

describe('ScheduleExplorer: коли пари повернуться після блоку', () => {
  const show = (week: ScheduleDto = CAMP_WEEK) => {
    const shown = params('2026-12-22', '2026-12-21', '2026-12-25');
    renderWithProviders(<ScheduleExplorer query={query(week, { placeholder: false, paused: false })} params={shown} perspective="group" ownerLabel="1КІ1" />);
    return shown;
  };
  const settled = () => new Promise((resolve) => setTimeout(resolve, 50));

  it('після блоку канікули: лише «до 25 грудня», без дати занять і без кнопки', async () => {
    const asked = serveNextWeek(28, '2026-12', [], false);
    show();
    await vi.waitFor(() => expect(asked).toEqual(['2026-12-28']));
    await settled();
    expect(screen.getByText(/^Збори, до 25\sгрудня\. Розклад на інші тижні/)).toBeInTheDocument();
    expect(screen.queryByText(/Заняття з/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^До (\d|поточного)/ })).not.toBeInTheDocument();
  });

  it('понеділок без пар: називає перший день, коли вони справді є', async () => {
    serveNextWeek(28, '2026-12', ['2026-12-30', '2026-12-31']);
    const shown = show();
    expect(await screen.findByText(/до 25\sгрудня\. Заняття з 30\sгрудня\./)).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: /^До 30\sгрудня$/ }));
    expect(shown.setDate).toHaveBeenCalledWith('2026-12-30');
  });

  it('розклад наступного тижня не завантажився: дати не обіцяє', async () => {
    let asked = 0;
    server.use(
      http.get(apiPath('/public/schedule/:type/:id'), () => {
        asked += 1;
        return new HttpResponse(null, { status: 500 });
      }),
    );
    show();
    await vi.waitFor(() => expect(asked).toBeGreaterThan(0));
    await settled();
    expect(screen.getByText(/^Збори, до 25\sгрудня\. Розклад/)).toBeInTheDocument();
    expect(screen.queryByText(/Заняття з/)).not.toBeInTheDocument();
  });

  it('порожній тиждень без блоку: зайвого запиту немає', async () => {
    const asked = serveNextWeek(28, '2026-12', ['2026-12-28']);
    show({ ...CAMP_WEEK, days: CAMP_WEEK.days.map((d) => ({ ...d, note: 'Канікули', practices: [] })) });
    await settled();
    expect(asked).toEqual([]);
    expect(screen.getByRole('button', { name: 'До поточного тижня' })).toBeInTheDocument();
  });
});

describe('ScheduleExplorer: тиждень без пар', () => {
  it('група на практиці бачить назву практики, а не «канікули або дні поза семестром»', () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    const practice: ScheduleDto = {
      ...DEMO_WEEK,
      days: DEMO_WEEK.days.map((d) => ({ ...d, studyDay: false, note: 'Електрорадіомонтажна практика 2КІ3', lessons: [] })),
    };
    renderWithProviders(
      <ScheduleExplorer
        query={query(practice, { placeholder: false, paused: false })}
        params={params('2026-11-09', '2026-11-09', '2026-11-13')}
        perspective="group"
        ownerLabel="2КІ3"
      />,
    );
    expect(screen.getByText('Цього тижня занять немає')).toBeInTheDocument();
    expect(screen.getByText(/Електрорадіомонтажна практика 2КІ3\. Розклад на інші тижні/)).toBeInTheDocument();
    expect(screen.queryByText(/канікули або дні поза семестром/)).not.toBeInTheDocument();
  });

  it('порожній інший тиждень зветься датами, а не «цього тижня»', () => {
    const empty = (studyDay: boolean): ScheduleDto => ({ ...DEMO_WEEK, days: DEMO_WEEK.days.map((d) => ({ ...d, studyDay, note: null, lessons: [] })) });
    const explorer = (studyDay: boolean) => (
      <ScheduleExplorer
        query={query(empty(studyDay), { placeholder: false, paused: false })}
        params={params('2026-11-16', '2026-11-16', '2026-11-20')}
        perspective="group"
        ownerLabel="2КІ3"
      />
    );
    const view = renderWithProviders(explorer(false));
    expect(screen.getByText(/^На тижні 16–20\sлистопада занять немає$/)).toBeInTheDocument();
    view.rerender(explorer(true));
    expect(screen.getByText(/^У 2КІ3 на тижні 16–20\sлистопада пар немає$/)).toBeInTheDocument();
    expect(screen.queryByText(/цього тижня (занять|пар)/i)).not.toBeInTheDocument();
  });

  it('тиждень НС: блок виду з аудиторією й керівником замість голої примітки, назва не двічі', async () => {
    serveNextWeek(30, '2026-11', ['2026-11-30']);
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    const ons = {
      periodId: 'p-ns',
      title: 'Основи національного спротиву',
      startsOn: '2026-11-16',
      endsOn: '2026-11-27',
      supervisors: [{ id: 't-1', shortName: 'Кренцін М.Д.', displayName: 'Кренцін' }],
      groups: [{ id: 'g-1', code: '4КІ1', course: 4 }],
      courses: [],
      kind: { code: 'НС', name: 'Національний спротив', color: null, effect: 'SUSPEND' as const },
      room: { id: 'r-401', name: '401', type: 'CLASSROOM' as const },
    };
    const week: ScheduleDto = {
      ...DEMO_WEEK,
      days: DEMO_WEEK.days.map((d) => ({ ...d, studyDay: false, note: ons.title, lessons: [], practices: [ons] })),
    };
    renderWithProviders(
      <ScheduleExplorer
        query={query(week, { placeholder: false, paused: false })}
        params={params('2026-11-16', '2026-11-16', '2026-11-20')}
        perspective="group"
        ownerLabel="4КІ1"
      />,
    );
    expect(
      await screen.findByText(
        /^Національний спротив: Основи національного спротиву, ауд\. 401, до 27\sлистопада\. Керівник: Кренцін\sМ\.\sД\. Заняття з 30\sлистопада\. Розклад на інші тижні/,
      ),
    ).toBeInTheDocument();
  });

  it('тиждень НС: одна кнопка до дня, коли повернуться заняття, без другого «До поточного тижня»', async () => {
    serveNextWeek(30, '2026-11', ['2026-11-30']);
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    const ons = {
      periodId: 'p-ns',
      title: 'Основи національного спротиву',
      startsOn: '2026-11-16',
      endsOn: '2026-11-27',
      supervisors: [],
      groups: [{ id: 'g-1', code: '4КІ1', course: 4 }],
      courses: [],
      kind: { code: 'НС', name: 'Національний спротив', color: null, effect: 'SUSPEND' as const },
      room: { id: 'r-401', name: '401', type: 'CLASSROOM' as const },
    };
    const week: ScheduleDto = {
      ...DEMO_WEEK,
      days: DEMO_WEEK.days.map((d, i) => ({ ...d, date: `2026-11-${16 + i}`, studyDay: false, note: ons.title, lessons: [], practices: [ons] })),
    };
    const shown = params('2026-11-16', '2026-11-16', '2026-11-20');
    renderWithProviders(<ScheduleExplorer query={query(week, { placeholder: false, paused: false })} params={shown} perspective="group" ownerLabel="4КІ1" />);
    // «До цього тижня» вже є біля перемикача тижня: порожній стан не дублює його
    expect(screen.queryByRole('button', { name: 'До поточного тижня' })).not.toBeInTheDocument();
    await userEvent.setup().click(await screen.findByRole('button', { name: /^До 30\sлистопада$/ }));
    expect(shown.setDate).toHaveBeenCalledWith('2026-11-30');
    // кнопка зникне разом з порожнім станом: фокус уже на самому розкладі, а не на body
    expect(screen.getByRole('button', { name: /^До 30\sлистопада$/ }).closest('[tabindex="-1"]')).toHaveFocus();
  });

  it('подання «День» на НС: «Сьогодні занять немає», до якого числа період і коли заняття', async () => {
    serveNextWeek(30, '2026-11', ['2026-11-30']);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-18T08:00:00Z'));
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    const ons = {
      periodId: 'p-ns',
      title: 'Основи національного спротиву',
      startsOn: '2026-11-16',
      endsOn: '2026-11-27',
      supervisors: [],
      groups: [{ id: 'g-1', code: '4КІ1', course: 4 }],
      courses: [],
      kind: { code: 'НС', name: 'Національний спротив', color: null, effect: 'SUSPEND' as const },
      room: { id: 'r-401', name: '401', type: 'CLASSROOM' as const },
    };
    const week: ScheduleDto = {
      ...DEMO_WEEK,
      days: DEMO_WEEK.days.map((d, i) => ({ ...d, date: `2026-11-${16 + i}`, studyDay: false, note: ons.title, lessons: [], practices: [ons] })),
    };
    try {
      renderWithProviders(
        <ScheduleExplorer
          query={query(week, { placeholder: false, paused: false })}
          params={{ ...params('2026-11-18', '2026-11-16', '2026-11-20'), today: '2026-11-18', view: 'day' }}
          perspective="group"
          ownerLabel="4КІ1"
        />,
      );
      expect(screen.getByText('Сьогодні занять немає')).toBeInTheDocument();
      expect(screen.queryByText('Цього тижня занять немає')).not.toBeInTheDocument();
      expect(await screen.findByText(/до 27\sлистопада\. Заняття з 30\sлистопада\. Розклад на інші дні/)).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('ScheduleExplorer: сьогодні без пар у поданні «День»', () => {
  afterEach(() => vi.useRealTimers());

  it('«пар немає» звучить один раз — списком, без рядка стану над ним', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-09T08:00:00Z')); // понеділок, 10:00 у Києві
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    const free: ScheduleDto = { ...DEMO_WEEK, days: DEMO_WEEK.days.map((d) => (d.date === '2026-11-09' ? { ...d, lessons: [] } : d)) };
    renderWithProviders(
      <ScheduleExplorer
        query={query(free, { placeholder: false, paused: false })}
        params={{ ...params('2026-11-09', '2026-11-09', '2026-11-13'), view: 'day' }}
        perspective="teacher"
        ownerLabel="Кренцін"
      />,
    );
    expect(await screen.findByText('Цього дня пар немає.')).toBeInTheDocument();
    // дзвінки вже прийшли (їх показує бічна колонка), а рядка «Сьогодні пар немає» над списком немає
    expect(await screen.findByRole('heading', { name: 'Дзвінки цього дня' })).toBeInTheDocument();
    expect(screen.queryByText('Сьогодні пар немає')).not.toBeInTheDocument();
  });
});

describe('ScheduleExplorer: копія з кешу Service Worker, коли мережа є', () => {
  afterEach(() => resetSavedCopies());

  /** Справжній запит розкладу: клієнт API бачить позначку Service Worker у відповіді. */
  function LiveSchedule() {
    const p = params('2026-11-09', '2026-11-09', '2026-11-13');
    const schedule = usePublicSchedule('GROUP', DEMO_WEEK.owner.id, p.week.from, p.week.to);
    return <ScheduleExplorer query={schedule} params={p} perspective="group" ownerLabel="4КІ1" />;
  }

  it('сервер не відповів і Service Worker віддав стару копію: кажемо про це з датою копії, свіжа відповідь прибирає примітку', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    let fromCache = true;
    server.use(
      http.get(apiPath('/public/schedule/:type/:id'), () =>
        HttpResponse.json(DEMO_WEEK, {
          headers: fromCache ? { [SAVED_COPY_HEADER]: new Date('2026-11-05T06:15:00Z').toUTCString() } : {},
        }),
      ),
    );
    renderWithProviders(<LiveSchedule />);

    const note = (await screen.findByText(/Сервер не відповів/)).closest('[role="status"]');
    expect(note).toHaveTextContent(
      // toHaveTextContent зводить нерозривний пробіл до звичайного
      'Сервер не відповів. Показано розклад, збережений 5 листопада о 08:15 — заміни могли змінитися.',
    );

    fromCache = false;
    await userEvent.click(screen.getByRole('button', { name: 'Оновити' }));
    await vi.waitFor(() => expect(screen.queryByText(/Сервер не відповів/)).not.toBeInTheDocument());
  });

  it('звичайна відповідь сервера — без примітки', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    let served = false;
    server.use(
      http.get(apiPath('/public/schedule/:type/:id'), () => {
        served = true;
        return HttpResponse.json(DEMO_WEEK);
      }),
    );
    renderWithProviders(<LiveSchedule />);
    await vi.waitFor(() => expect(served).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByText(/Показано/)).not.toBeInTheDocument();
  });
});
