import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { noteResponseSource, resetSavedCopies } from '@/api/saved-copy';
import { SAVED_COPY_HEADER } from '@/api/saved-copy-plugin';
import { DEMO_WEEK } from '@/pages/dev/demo-data';
import { mockId } from '@/mocks/ids';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import HomePage from '@/pages/public/HomePage';
import { useFavoritesStore } from '@/stores/favorites';
import { renderWithProviders } from '@/test/render';
import { GroupsDirectory } from './GroupsDirectory';
import { ScheduleFinder } from './ScheduleFinder';
import { StallNote } from './StallNote';
import { TodayChanges } from './TodayChanges';

beforeEach(() => {
  localStorage.clear();
  useFavoritesStore.setState({ favorites: [], recent: [], lastViewed: null });
});

afterEach(() => vi.useRealTimers());

describe('«Усі групи» на головній', () => {
  it('курси — рядками, курс розкривається на місці, і відкриті курси памʼятаються', async () => {
    const user = userEvent.setup();
    const { unmount } = renderWithProviders(<GroupsDirectory />);
    const fourth = await screen.findByRole('button', { name: /^4 курс · \d+\sгруп/ });
    // перший візит: жоден курс не відкритий, стіни з кодів немає
    expect(fourth).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('link', { name: '4КІ1' })).not.toBeInTheDocument();

    await user.click(fourth);
    expect(screen.getByRole('link', { name: '4КІ1' })).toHaveAttribute('href', expect.stringContaining('/g/'));
    expect(screen.queryByRole('link', { name: '1КІ2' })).not.toBeInTheDocument();
    unmount();

    // наступного разу 4 курс уже відкритий
    renderWithProviders(<GroupsDirectory />);
    expect(await screen.findByRole('link', { name: '4КІ1' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^4 курс/ })).toHaveAttribute('aria-expanded', 'true');
  });

  it('поки людина нічого не відкривала, відкритий курс її групи', async () => {
    useFavoritesStore.setState({ favorites: [], recent: [], lastViewed: { type: 'GROUP', id: mockId('group', '4КІ1'), label: '4КІ1', url: '/g/4КІ1' } });
    renderWithProviders(<GroupsDirectory />);
    const own = await screen.findByRole('link', { name: '4КІ1' });
    expect(own).toHaveAttribute('aria-current', 'true');
    expect(screen.getByRole('button', { name: /^1 курс/ })).toHaveAttribute('aria-expanded', 'false');
  });
});

describe('«Заміни» на головній', () => {
  it('opens the week of the displayed Monday after the final Friday bell', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-13T18:25:00Z'));
    useFavoritesStore.setState({ lastViewed: { type: 'GROUP', id: mockId('group', '4КІ1'), label: '4КІ1', url: '/g/4КІ1' } });
    renderWithProviders(<HomePage />);
    const week = await screen.findByRole('link', { name: 'Тиждень' });
    await waitFor(() => expect(week).toHaveAttribute('href', '/g/4КІ1?view=week&date=2026-11-16'));
    expect(screen.getByRole('heading', { name: /4КІ1 на понеділок/ })).toBeVisible();
  });

  it('група не на парах: головна каже, де вона і до якого числа, а не лише «пар немає»', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-17T08:05:00Z'));
    useFavoritesStore.setState({ lastViewed: { type: 'GROUP', id: mockId('group', '4КІ1'), label: '4КІ1', url: '/g/4КІ1' } });
    renderWithProviders(<HomePage />);
    expect(await screen.findByText('У 4КІ1 сьогодні пар немає.')).toBeVisible();
    expect(screen.getByText(/^Національний спротив: Основи національного спротиву, ауд\.\s401, до 27\sлистопада\.$/)).toBeVisible();
  });

  it('changes only the preview and the destination for changes, keeping the day of the group', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-09T08:05:00Z'));
    useFavoritesStore.setState({ lastViewed: { type: 'GROUP', id: mockId('group', '4КІ1'), label: '4КІ1', url: '/g/4КІ1' } });
    const user = userEvent.setup();
    renderWithProviders(<HomePage />);
    const preview = await screen.findByRole('link', { name: 'Усі заміни' });
    expect(preview).toHaveAttribute('href', '/changes');
    await user.click(await screen.findByLabelText(/Вт 10\. Вівторок/));
    expect(preview).toHaveAttribute('href', '/changes?date=2026-11-10');
    expect(await screen.findByRole('heading', { name: '4КІ1 сьогодні' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Тиждень' })).toHaveAttribute('href', '/g/4КІ1?view=week');
    await user.click(screen.getByLabelText(/Пн 9\. Понеділок/));
    expect(preview).toHaveAttribute('href', '/changes');
  });

  it('disables days before the public changes boundary and includes the first public date', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-11T08:05:00Z'));
    const select = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<TodayChanges date="2026-11-11" minDate="2026-11-10" onSelect={select} />);
    const monday = screen.getByLabelText(/Пн 9\. Понеділок/);
    expect(monday).toBeDisabled();
    await user.click(monday);
    expect(select).not.toHaveBeenCalled();
    await user.click(screen.getByLabelText(/Вт 10\. Вівторок/));
    expect(select).toHaveBeenCalledWith('2026-11-10');
  });

  it('каже реченням, скільки замін, і веде до своєї групи', async () => {
    // посеред дня: після останнього дзвінка головна вже говорила б про завтра
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-11T10:00:00Z'));
    server.use(
      http.get(apiPath('/public/changes'), () =>
        HttpResponse.json({
          date: '2026-11-11',
          parity: 'NUMERATOR',
          studyDay: true,
          weekdayLabel: 'Середа',
          order: { id: 'order-52', number: 52, publishedAt: '2026-11-10T12:20:00Z', imported: false },
          amendments: [],
          groups: [
            {
              group: { id: 'g-4ki1', code: '4КІ1', course: 4 },
              items: [
                { pairLabel: '1', rowType: 'REPLACEMENT', from: { discipline: 'ДК', teacher: 'Паламарчук' }, reasonText: 'Відп.', to: { discipline: 'ДК', teacher: 'Резнік' }, room: '203', subgroupNote: null },
              ],
            },
            {
              group: { id: 'g-1ki2', code: '1КІ2', course: 1 },
              items: [
                { pairLabel: '3', rowType: 'CANCELLATION', from: { discipline: 'Матем.', teacher: 'Вихристюк' }, reasonText: 'Відп.', to: { discipline: null, teacher: null }, room: null, subgroupNote: null },
              ],
            },
          ],
        }),
      ),
    );
    useFavoritesStore.setState({ favorites: [], recent: [{ type: 'GROUP', id: 'g-4ki1', label: '4КІ1', url: '/g/4КІ1' }], lastViewed: null });
    const { container } = renderWithProviders(<TodayChanges />);
    expect(await screen.findByRole('link', { name: '4КІ1' })).toHaveAttribute('href', expect.stringContaining('view=day'));
    // «змін», а не «замін»: тут і скасування, і інші аудиторії
    expect(container.textContent).toMatch(/2\sзміни у 2\sгрупах, серед них у 4КІ1\./);
    // жодних табличок з кодами всіх груп
    expect(screen.queryByRole('link', { name: /1КІ2/ })).not.toBeInTheDocument();
  });
});

describe('Головна без сервера', () => {
  it('lets the user return to today when a different day of changes fails to load', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-09T08:05:00Z'));
    server.use(http.get(apiPath('/public/changes'), ({ request }) => {
      if (new URL(request.url).searchParams.get('date') === '2026-11-10') {
        return problem({ status: 503, detail: 'Сервіс недоступний.' });
      }
    }));
    const user = userEvent.setup();
    renderWithProviders(<HomePage />);
    await user.click(await screen.findByLabelText(/Вт 10\. Вівторок/));
    expect(await screen.findByRole('button', { name: 'Спробувати ще раз' })).toBeVisible();
    expect(screen.queryByText('Розклад зараз не завантажується')).not.toBeInTheDocument();
    await user.click(screen.getByLabelText(/Пн 9\. Понеділок/));
    expect(await screen.findByRole('link', { name: 'Усі заміни' })).toHaveAttribute('href', '/changes');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('одна помилка на сторінку з однією кнопкою, а не чотири однакові', async () => {
    server.use(http.get(apiPath('/public/*'), () => problem({ status: 503, detail: 'Сервіс недоступний.' })));
    renderWithProviders(<HomePage />);
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Спробувати ще раз' })).toHaveLength(1));
    expect(screen.getByRole('alert')).toHaveTextContent('Розклад зараз не завантажується');
    // пошук лишається — ним можна скористатися, щойно сервер оживе
    expect(screen.getByRole('combobox', { name: /Знайти розклад/ })).toBeInTheDocument();
  });
});

describe('Пошук на головній без довідників', () => {
  function Address() {
    return <output aria-label="Адреса">{decodeURIComponent(useLocation().pathname)}</output>;
  }

  it('шукає на сервері, і швидкий Enter відкриває набране, а не перше з попередньої відповіді', async () => {
    server.use(
      http.get(apiPath('/public/groups'), () => problem({ status: 503, detail: 'Сервіс недоступний.' })),
      http.get(apiPath('/public/search'), ({ request }) =>
        new URL(request.url).searchParams.get('q') === '4К' ? undefined : new Promise<Response>(() => {}),
      ),
    );
    const user = userEvent.setup();
    renderWithProviders(
      <>
        <ScheduleFinder />
        <Address />
      </>,
    );
    await user.type(screen.getByRole('combobox', { name: /Знайти розклад/ }), '4К');
    expect(await screen.findByRole('option', { name: /^4КІ1/ }, { timeout: 3000 })).toBeInTheDocument();
    await user.keyboard('І2{Enter}');
    expect(screen.getByLabelText('Адреса')).toHaveTextContent('/g/4КІ2');
  });
});

describe('Рядок «немає звʼязку»', () => {
  it('запит на паузі без мережі — спокійне речення замість силуету', () => {
    renderWithProviders(<StallNote queries={[{ isPending: true, fetchStatus: 'paused', isError: false, error: null, refetch: vi.fn() }]} />);
    expect(screen.getByRole('status')).toHaveTextContent('Немає звʼязку. Розклад завантажиться сам, щойно зʼявиться інтернет.');
  });

  it('коли все завантажилось — мовчить', () => {
    const { container } = renderWithProviders(<StallNote queries={[{ isPending: false, fetchStatus: 'idle', isError: false, error: null, refetch: vi.fn() }]} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('Головна: збережена копія Service Worker, коли мережа є', () => {
  afterEach(() => {
    resetSavedCopies();
  });
  const SAVED = { [SAVED_COPY_HEADER]: new Date('2026-11-05T06:15:00Z').toUTCString() };
  const changesOf = (date: string) => ({ date, parity: 'NUMERATOR', studyDay: true, weekdayLabel: 'Четвер', order: null, amendments: [], groups: [] });

  it('заміни прийшли з кешу — рядок з датою копії замість мовчанки; свіжа відповідь його прибирає', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    let fromCache = true;
    server.use(
      http.get(apiPath('/public/changes'), ({ request }) =>
        HttpResponse.json(changesOf(new URL(request.url).searchParams.get('date') ?? ''), { headers: fromCache ? SAVED : {} }),
      ),
    );
    renderWithProviders(<HomePage />);

    const note = (await screen.findByText(/Сервер не відповів/)).closest('[role="status"]');
    expect(note).toHaveTextContent('Сервер не відповів. Показано розклад, збережений 5 листопада о 08:15 — заміни могли змінитися.');

    fromCache = false;
    await userEvent.click(screen.getByRole('button', { name: 'Оновити' }));
    await waitFor(() => expect(screen.queryByText(/Сервер не відповів/)).not.toBeInTheDocument());
  });

  it('день своєї групи з кешу — теж кажемо', async () => {
    // посеред дня: після останнього дзвінка головна показала б завтра, а не день із кешу
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-11T10:00:00Z'));
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    useFavoritesStore.setState({ favorites: [], recent: [], lastViewed: { type: 'GROUP', id: mockId('group', '4КІ1'), label: '4КІ1', url: '/g/4КІ1' } });
    server.use(http.get(apiPath('/public/schedule/:type/:id'), () => HttpResponse.json(DEMO_WEEK, { headers: SAVED })));
    renderWithProviders(<HomePage />);

    expect(await screen.findByText(/Показано розклад, збережений 5 листопада о 08:15/)).toBeInTheDocument();
  });

  it('звичайні відповіді сервера — без рядка', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    let served = false;
    server.use(
      http.get(apiPath('/public/changes'), ({ request }) => {
        served = true;
        return HttpResponse.json(changesOf(new URL(request.url).searchParams.get('date') ?? ''));
      }),
    );
    renderWithProviders(<HomePage />);
    await waitFor(() => expect(served).toBe(true));
    await screen.findByRole('heading', { name: 'Знайти розклад' });
    expect(screen.queryByText(/Сервер не відповів/)).not.toBeInTheDocument();
  });

  it('копія сторінки без своєї адреси в savedUrls рядка не викликає', () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    noteResponseSource('/api/public/changes?date=2026-11-12', new Headers(SAVED));
    const idle = { isPending: false, fetchStatus: 'idle' as const, isError: false, error: null, refetch: vi.fn() };
    const { container, rerender } = renderWithProviders(<StallNote queries={[idle]} savedUrls={['/api/public/meta']} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<StallNote queries={[idle]} savedUrls={['/api/public/meta', '/api/public/changes?date=2026-11-12']} />);
    expect(screen.getByRole('status')).toHaveTextContent('Показано розклад, збережений 5 листопада о 08:15');
  });
});

describe('Пошук на головній, коли сервер не відповідає', () => {
  const down = () => problem({ status: 503, detail: 'Збій' });
  const catalogs = ['/public/groups', '/public/teachers', '/public/rooms'];
  const field = () => screen.getByRole('combobox', { name: /Знайти розклад/ });

  it('ні довідників, ні пошуку: каже про збій, а не «Нічого не знайшли», і «Спробувати ще раз» шукає знову', async () => {
    server.use(...[...catalogs, '/public/search'].map((path) => http.get(apiPath(path), down)));
    const user = userEvent.setup();
    const { container } = renderWithProviders(<ScheduleFinder />);
    await user.type(field(), 'Кренц');

    const retry = await screen.findByRole('button', { name: 'Спробувати ще раз' });
    expect(screen.getByText('Пошук зараз не працює.', { exact: false })).toBeInTheDocument();
    expect(container.querySelector('[aria-live]')).toHaveTextContent('Пошук зараз не працює');
    expect(container).not.toHaveTextContent(/Нічого не знай/);

    server.resetHandlers();
    await user.click(retry);
    expect(field()).toHaveFocus();
    expect(await screen.findByRole('option', { name: /Кренцін/ })).toBeInTheDocument();
  });

  it('запасний пошук ще в дорозі: читач екрана не чує «Нічого не знайдено»', async () => {
    server.use(
      ...catalogs.map((path) => http.get(apiPath(path), down)),
      http.get(apiPath('/public/search'), () => new Promise<Response>(() => {})),
    );
    const user = userEvent.setup();
    const { container } = renderWithProviders(<ScheduleFinder />);
    await user.type(field(), 'Кренц');
    expect(await screen.findByText('Шукаємо…', { exact: false, selector: 'p' })).toBeInTheDocument();
    await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
    expect(container.querySelector('[aria-live]')).toBeEmptyDOMElement();
  });

  it('довідники не вдалося лише оновити — шукаємо в тих, що вже є', async () => {
    const user = userEvent.setup();
    const { queryClient } = renderWithProviders(<ScheduleFinder />);
    await user.type(field(), 'Кренц');
    expect(await screen.findByRole('option', { name: /Кренцін/ })).toBeInTheDocument();
    server.use(...[...catalogs, '/public/search'].map((path) => http.get(apiPath(path), down)));
    await act(() => queryClient.refetchQueries());
    await user.type(field(), 'ін');
    expect(screen.getByRole('option', { name: /Кренцін/ })).toBeInTheDocument();
  });
});

describe('Головна: фонове оновлення не вдалося', () => {
  it('розклад, заміни й групи лишаються, а про збій каже один тихий рядок', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-09T08:05:00Z'));
    useFavoritesStore.setState({ favorites: [], recent: [], lastViewed: { type: 'GROUP', id: mockId('group', '4КІ1'), label: '4КІ1', url: '/g/4КІ1' } });
    const { queryClient } = renderWithProviders(<HomePage />);
    expect(await screen.findByText(/^Сьогодні .+ у .+ груп/)).toBeInTheDocument();
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));

    server.use(http.get(apiPath('/*'), () => problem({ status: 503, detail: 'Збій' })));
    await act(() => queryClient.refetchQueries());

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getAllByText(/Не вдалося оновити/)).toHaveLength(1);
    expect(screen.getByText('Не вдалося оновити розклад, показано попередні дані.', { exact: false })).toBeInTheDocument();
    expect(screen.getByText(/^Сьогодні .+ у .+ груп/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^4 курс/ })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Стан навчального дня' })).toBeInTheDocument();
  });
});
