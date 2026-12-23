import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AbsenceDto, DayDto, LessonView, Weekday } from '@/api/types';
import { teacherNamed } from '@/mocks/fixtures';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { useConfirmStore } from '@/stores/confirm';
import { renderInDataRouter } from './render-in-data-router';
import { AbsenceForm } from './AbsenceForm';

const krentsin = teacherNamed('Кренцін');
const nepyivoda = teacherNamed('Непийвода');
/** Де браузер тримає останню причину викладача. */
const reasonKey = (teacherId: string) => `rozklad.absenceReason.${teacherId}`;
const FRIDAY_20 = /пʼятниця, 20|п’ятниця, 20|п'ятниця, 20/;

/** Тіла POST /me/absences; відповідь — 422, щоб форма лишилась як є. */
function trackAbsences() {
  const bodies: unknown[] = [];
  server.use(
    http.post(apiPath('/me/absences'), async ({ request }) => {
      bodies.push(await request.json());
      return problem({ status: 422, detail: 'Тест' });
    }),
  );
  return bodies;
}

describe('AbsenceForm: причина «Інше»', () => {
  beforeEach(() => window.localStorage.clear());

  it('«Інше» мишею: поле коментаря переїжджає під варіанти як «Що саме?» і отримує фокус; текст іде в comment', async () => {
    const bodies = trackAbsences();
    const user = userEvent.setup();
    renderInDataRouter(<AbsenceForm teacherId={krentsin.id} today="2026-11-20" />);
    expect(screen.getByRole('textbox', { name: /^Коментар для диспетчера/ })).toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: 'Інше' }));
    const what = screen.getByRole('textbox', { name: 'Що саме? (необовʼязково)' });
    // одне поле на одні дані: коментаря внизу більше немає, а «Що саме?» — усередині групи «Причина»
    expect(screen.queryByRole('textbox', { name: /^Коментар для диспетчера/ })).not.toBeInTheDocument();
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
    expect(within(screen.getByRole('group', { name: 'Причина' })).getByRole('textbox')).toBe(what);
    expect(what).toHaveFocus();

    await user.type(what, '  Курси підвищення кваліфікації ');
    await user.click(screen.getByRole('button', { name: 'Повідомити диспетчера' }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ reasonCategory: 'OTHER', comment: 'Курси підвищення кваліфікації', dateFrom: '2026-11-20', dateTo: '2026-11-20' });
  });

  it('текст не губиться, коли причину змінили: він знову в «Коментар для диспетчера»', async () => {
    const user = userEvent.setup();
    renderInDataRouter(<AbsenceForm teacherId={krentsin.id} today="2026-11-20" />);
    await user.click(screen.getByRole('radio', { name: 'Інше' }));
    await user.type(screen.getByRole('textbox', { name: /^Що саме\?/ }), 'Конференція');

    await user.click(screen.getByRole('radio', { name: 'Відрядження' }));
    expect(screen.getByRole('textbox', { name: /^Коментар для диспетчера/ })).toHaveValue('Конференція');
    await user.click(screen.getByRole('radio', { name: 'Інше' }));
    expect(screen.getByRole('textbox', { name: /^Що саме\?/ })).toHaveValue('Конференція');
  });

  it('стрілки клавіатури по причинах не перестрибують у поле: фокус лишається на варіанті', async () => {
    const user = userEvent.setup();
    renderInDataRouter(<AbsenceForm teacherId={krentsin.id} today="2026-11-20" />);
    const personal = screen.getByRole('radio', { name: 'Особисті обставини' });
    await user.click(personal);
    // Radix обирає варіант, коли фокус приходить (у таймері) ще з натиснутою стрілкою — тримаємо її до того
    await user.keyboard('{ArrowDown>}');
    const other = screen.getByRole('radio', { name: 'Інше' });
    await waitFor(() => expect(other).toBeChecked());
    await user.keyboard('{/ArrowDown}');
    expect(other).toHaveFocus();
    expect(screen.getByRole('textbox', { name: /^Що саме\?/ })).not.toHaveFocus();
    // поле — наступне за Tab
    await user.tab();
    expect(screen.getByRole('textbox', { name: /^Що саме\?/ })).toHaveFocus();
  });

  it('«Інше», запамʼятане з минулого разу, показує «Що саме?» одразу, але фокус не краде', () => {
    window.localStorage.setItem(reasonKey(krentsin.id), 'OTHER');
    renderInDataRouter(<AbsenceForm teacherId={krentsin.id} today="2026-11-20" />);
    const what = screen.getByRole('textbox', { name: /^Що саме\?/ });
    expect(what).not.toHaveFocus();
    expect(screen.getByRole('radio', { name: 'Інше' })).toBeChecked();
  });
});

describe('AbsenceForm: остання причина — своя в кожного викладача', () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(() => window.localStorage.clear());

  it('після викладача А викладач Б на тому ж компʼютері обирає причину сам, а в А вона лишається обраною', async () => {
    server.use(
      http.post(apiPath('/me/absences'), async ({ request }) => {
        const body = (await request.json()) as object;
        return Response.json({ id: 'a', teacher: krentsin, source: 'WEB', status: 'ACTIVE', createdBy: null, createdAt: '2026-11-20T08:00:00Z', version: 0, ...body }, { status: 201 });
      }),
    );
    const user = userEvent.setup();
    const first = renderInDataRouter(<AbsenceForm teacherId={krentsin.id} today="2026-11-20" />);
    await user.click(screen.getByRole('radio', { name: 'Лікарняний' }));
    await user.click(screen.getByRole('button', { name: 'Повідомити диспетчера' }));
    await waitFor(() => expect(window.localStorage.getItem(reasonKey(krentsin.id))).toBe('SICK_LEAVE'));
    first.unmount();

    const second = renderInDataRouter(<AbsenceForm teacherId={nepyivoda.id} today="2026-11-20" />);
    const group = screen.getByRole('group', { name: 'Причина' });
    expect(within(group).queryByRole('radio', { checked: true })).not.toBeInTheDocument();
    second.unmount();

    renderInDataRouter(<AbsenceForm teacherId={krentsin.id} today="2026-11-20" />);
    expect(screen.getByRole('radio', { name: 'Лікарняний' })).toBeChecked();
  });

  it('причину, збережену раніше спільним ключем, не підставляємо й прибираємо', () => {
    window.localStorage.setItem('rozklad.absenceReason', 'SICK_LEAVE');
    renderInDataRouter(<AbsenceForm teacherId={nepyivoda.id} today="2026-11-20" />);
    expect(within(screen.getByRole('group', { name: 'Причина' })).queryByRole('radio', { checked: true })).not.toBeInTheDocument();
    expect(window.localStorage.getItem('rozklad.absenceReason')).toBeNull();
  });
});

describe('AbsenceForm: окремі пари на кілька днів', () => {
  const lesson = (id: string, pair: number, startsAt: string, group: string): LessonView => ({
    id,
    pair,
    startsAt,
    endsAt: '00:00',
    discipline: { id: '00000000-0000-4000-8000-0000000000d2', shortName: 'СТП', name: 'СТП', color: null },
    teacher: { id: krentsin.id, shortName: 'Кренцін М.Д.', displayName: 'Кренцін М.Д.' },
    room: null,
    group: { id: `00000000-0000-4000-8000-0000000000${group === '4КІ1' ? 'b1' : 'b2'}`, code: group, course: 4 },
    subgroup: 0,
    kind: 'REGULAR',
    online: false,
    original: null,
    reasonText: null,
    changeId: null,
  });
  const day = (date: string, weekday: Weekday, lessons: LessonView[]): DayDto => ({
    date,
    weekday,
    weekdayLabel: '',
    parity: 'NUMERATOR',
    studyDay: true,
    note: null,
    lessons,
  });

  beforeEach(() => {
    // пт 20.11: 3 пара — 4КІ1; пн 23.11: 3 пара — 4КІ2 і 5 пара — 4КІ1
    const all = [
      day('2026-11-20', 5, [lesson('00000000-0000-4000-8000-0000000000c1', 3, '11:20', '4КІ1')]),
      day('2026-11-23', 1, [lesson('00000000-0000-4000-8000-0000000000c2', 3, '11:20', '4КІ2'), lesson('00000000-0000-4000-8000-0000000000c3', 5, '14:40', '4КІ1')]),
    ];
    server.use(
      http.get(apiPath('/me/schedule'), ({ request }) => {
        const url = new URL(request.url);
        const from = url.searchParams.get('from') ?? '';
        const to = url.searchParams.get('to') ?? '';
        const days = all.filter((d) => d.date >= from && d.date <= to);
        return Response.json({ owner: { type: 'TEACHER', id: krentsin.id, label: 'Кренцін М.Д.' }, from, to, days });
      }),
    );
  });

  it('пара за номером — одна на весь діапазон: підпис перелічує кожен день, позначене не губиться, коли діапазон росте', async () => {
    const bodies = trackAbsences();
    const user = userEvent.setup();
    renderInDataRouter(<AbsenceForm teacherId={krentsin.id} today="2026-11-20" />);
    await user.click(screen.getByRole('radio', { name: 'Окремі пари' }));
    // перший клік — лише пʼятниця
    await user.click(screen.getByRole('button', { name: FRIDAY_20 }));
    const friday3 = await screen.findByRole('checkbox', { name: /^3 пара · 11:20\s*·\s*4КІ1, СТП$/ });
    await user.click(friday3);
    expect(screen.queryByText('Позначена пара — в усі обрані дні, де вона у вас є.')).not.toBeInTheDocument();

    // другий клік — до понеділка: 3 пара тепер про обидва дні, і вона лишилась позначеною
    await user.click(screen.getByRole('button', { name: /понеділок, 23/ }));
    const pair3 = await screen.findByRole('checkbox', { name: /^3 пара · 11:20$/ });
    expect(pair3).toBeChecked();
    expect(pair3).toHaveAccessibleDescription('Пт, 20.11 — 4КІ1, СТП; Пн, 23.11 — 4КІ2, СТП');
    const pair5 = screen.getByRole('checkbox', { name: /^5 пара · 14:40$/ });
    expect(pair5).not.toBeChecked();
    expect(pair5).toHaveAccessibleDescription('Пн, 23.11 — 4КІ1, СТП');
    expect(screen.getByText('Позначена пара — в усі обрані дні, де вона у вас є.')).toBeInTheDocument();
    // «Інша пара…» закрита: позначене є серед пар списку
    expect(screen.getByRole('button', { name: 'Інша пара…' })).toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: 'Лікарняний' }));
    await user.click(screen.getByRole('button', { name: 'Повідомити диспетчера' }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ dateFrom: '2026-11-20', dateTo: '2026-11-23', pairs: [3], reasonCategory: 'SICK_LEAVE' });
  });

  it('сервер не зберіг — пояснення над кнопкою, а дні, пари, причина й коментар лишаються як були', async () => {
    let attempts = 0;
    server.use(
      http.post(apiPath('/me/absences'), () => {
        attempts += 1;
        return problem({ status: 503, detail: 'Сервер тимчасово недоступний.' });
      }),
    );
    const user = userEvent.setup();
    renderInDataRouter(<AbsenceForm teacherId={krentsin.id} today="2026-11-20" />);
    await user.click(screen.getByRole('radio', { name: 'Окремі пари' }));
    await user.click(screen.getByRole('button', { name: FRIDAY_20 }));
    await user.click(await screen.findByRole('checkbox', { name: /^3 пара/ }));
    await user.click(screen.getByRole('radio', { name: 'Відрядження' }));
    await user.type(screen.getByRole('textbox', { name: /^Коментар для диспетчера/ }), 'Конференція в Києві');
    await user.click(screen.getByRole('button', { name: 'Повідомити диспетчера' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Сервер тимчасово недоступний.');
    expect(attempts).toBe(1);
    expect(screen.getByRole('radio', { name: 'Окремі пари' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /^3 пара/ })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Відрядження' })).toBeChecked();
    expect(screen.getByRole('textbox', { name: /^Коментар для диспетчера/ })).toHaveValue('Конференція в Києві');
    // повтор іде з тими самими даними
    await user.click(screen.getByRole('button', { name: 'Повідомити диспетчера' }));
    await waitFor(() => expect(attempts).toBe(2));
  });

  it('пара, якої в нових днях немає, лишається видно позначеною в «Інша пара», а не зникає мовчки', async () => {
    const user = userEvent.setup();
    renderInDataRouter(<AbsenceForm teacherId={krentsin.id} today="2026-11-20" />);
    await user.click(screen.getByRole('radio', { name: 'Окремі пари' }));
    await user.click(screen.getByRole('button', { name: /понеділок, 23/ }));
    await user.click(await screen.findByRole('checkbox', { name: /^5 пара/ }));

    // новий вибір — лише пʼятниця, де 5 пари немає
    await user.click(screen.getByRole('button', { name: /понеділок, 23/ }));
    await user.click(screen.getByRole('button', { name: /вівторок, 24/ }));
    await user.click(screen.getByRole('button', { name: FRIDAY_20 }));
    await user.click(screen.getByRole('button', { name: FRIDAY_20 }));
    await screen.findByRole('checkbox', { name: /^3 пара/ });
    expect(screen.getByRole('button', { name: '5 пара' })).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('AbsenceForm: обране не зникає мовчки', () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(() => useConfirmStore.getState().settle(false));

  /** Чи попросить браузер підтвердити перезавантаження чи закриття вкладки. */
  function unloadBlocked(): boolean {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  }

  it('порожня форма нікого не тримає: ні перехід, ні закриття вкладки', async () => {
    const { router } = renderInDataRouter(<AbsenceForm teacherId={krentsin.id} today="2026-11-20" />);
    expect(unloadBlocked()).toBe(false);
    await act(() => router.navigate('/elsewhere'));
    expect(router.state.location.pathname).toBe('/elsewhere');
  });

  it('з причиною й коментарем: інша сторінка кабінету спершу питає, а закриття вкладки — браузер', async () => {
    const user = userEvent.setup();
    const { router } = renderInDataRouter(<AbsenceForm teacherId={krentsin.id} today="2026-11-20" />);
    await user.click(screen.getByRole('radio', { name: 'Інше' }));
    await user.type(screen.getByRole('textbox', { name: /^Що саме\?/ }), 'Конференція');
    expect(unloadBlocked()).toBe(true);

    await act(() => router.navigate('/elsewhere'));
    expect(router.state.location.pathname).toBe('/me/absences');
    await waitFor(() => expect(useConfirmStore.getState().current?.title).toBe('Піти, не повідомивши диспетчера?'));
    // «Лишитися» — форма на місці з тим самим текстом
    act(() => useConfirmStore.getState().settle(false));
    await waitFor(() => expect(router.state.location.pathname).toBe('/me/absences'));
    expect(screen.getByRole('textbox', { name: /^Що саме\?/ })).toHaveValue('Конференція');

    // «Піти без збереження» — перехід відбувається
    await act(() => router.navigate('/elsewhere'));
    await waitFor(() => expect(useConfirmStore.getState().current).not.toBeNull());
    act(() => useConfirmStore.getState().settle(true));
    await waitFor(() => expect(router.state.location.pathname).toBe('/elsewhere'));
  });
});

describe('AbsenceForm: зайняті й ненавчальні дні', () => {
  beforeEach(() => window.localStorage.clear());

  const lesson = (pair: number): LessonView => ({
    id: `l-${pair}`,
    pair,
    startsAt: '08:30',
    endsAt: '09:30',
    discipline: { id: 'd1', shortName: 'СТП', name: 'Сучасні технології проєктування', color: null },
    teacher: { id: krentsin.id, shortName: 'Кренцін', displayName: 'Кренцін' },
    room: null,
    group: { id: 'g1', code: '4КІ2', course: 4 },
    subgroup: 0,
    kind: 'REGULAR',
    online: false,
    original: null,
    reasonText: null,
    changeId: null,
  });
  const day = (date: string, patch: Partial<DayDto> = {}): DayDto => ({ date, weekday: 4, weekdayLabel: '', parity: 'NUMERATOR', studyDay: true, note: null, lessons: [lesson(1), lesson(2)], ...patch });
  const absence = (dateFrom: string, dateTo: string, pairs: number[] | null): AbsenceDto => ({
    id: `a-${dateFrom}`,
    teacher: krentsin,
    dateFrom,
    dateTo,
    pairs,
    reasonCategory: 'SICK_LEAVE',
    comment: null,
    source: 'ADMIN',
    status: 'ACTIVE',
    createdBy: null,
    createdAt: '2026-11-19T08:00:00Z',
    version: 0,
  });
  function serve(days: DayDto[], absences: AbsenceDto[] = []) {
    server.use(
      http.get(apiPath('/me/absences'), () => Response.json(absences)),
      http.get(apiPath('/me/schedule'), ({ request }) => {
        const query = new URL(request.url).searchParams;
        const from = query.get('from') ?? '';
        const to = query.get('to') ?? '';
        return Response.json({ owner: { type: 'TEACHER', id: krentsin.id, label: 'Кренцін' }, from, to, days: days.filter((d) => d.date >= from && d.date <= to) });
      }),
    );
  }
  const send = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole('radio', { name: 'Лікарняний' }));
    await user.click(screen.getByRole('button', { name: 'Повідомити диспетчера' }));
  };
  const NOT_STUDY = 'Оберіть хоча б один навчальний день';

  it('на обраний день відсутність уже внесено — речення про це замість «Зачепить … пари»', async () => {
    serve([day('2026-11-20')], [absence('2026-11-18', '2026-11-20', null)]);
    renderInDataRouter(<AbsenceForm teacherId={krentsin.id} today="2026-11-19" first="2026-11-20" />);
    expect(await screen.findByText(/^На 20\sлистопада відсутність уже внесено\.$/)).toBeInTheDocument();
    expect(screen.queryByText(/Зачепить/)).not.toBeInTheDocument();
  });

  it('внесено лише окремі пари — кажемо які, а решту можна повідомити', async () => {
    const bodies = trackAbsences();
    serve([day('2026-11-20')], [absence('2026-11-20', '2026-11-20', [1])]);
    const user = userEvent.setup();
    renderInDataRouter(<AbsenceForm teacherId={krentsin.id} today="2026-11-19" first="2026-11-20" />);
    expect(await screen.findByText(/^Відсутність уже внесено: 20\sлистопада, 1 пара\. Щоб додати решту пар, оберіть «Окремі пари»\.$/)).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'Окремі пари' }));
    expect(screen.getByText(/^Відсутність уже внесено: 20\sлистопада, 1 пара\.$/)).toBeInTheDocument();
    await user.click(await screen.findByRole('checkbox', { name: /^2 пара/ }));
    await send(user);
    await waitFor(() => expect(bodies).toEqual([expect.objectContaining({ dateFrom: '2026-11-20', pairs: [2] })]));
  });

  it('самі вихідні — помилка біля календаря, запит не йде; з навчальним днем — іде', async () => {
    const bodies = trackAbsences();
    serve([day('2026-11-20'), day('2026-11-23')]);
    const user = userEvent.setup();
    renderInDataRouter(<AbsenceForm teacherId={krentsin.id} today="2026-11-19" first="2026-11-20" />);
    await user.click(screen.getByRole('button', { name: /субота, 21/ }));
    await user.click(screen.getByRole('button', { name: /неділя, 22/ }));
    await send(user);
    expect(await screen.findByText(NOT_STUDY)).toBeInTheDocument();
    expect(bodies).toEqual([]);

    await user.click(screen.getByRole('button', { name: /понеділок, 23/ }));
    await waitFor(() => expect(screen.queryByText(NOT_STUDY)).not.toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Повідомити диспетчера' }));
    await waitFor(() => expect(bodies).toHaveLength(1));
  });

  it('вільний день коледжу — теж не навчальний, але лише коли календар це сказав', async () => {
    const bodies = trackAbsences();
    serve([day('2026-11-20', { studyDay: false, note: 'Вихідний', lessons: [] })]);
    const user = userEvent.setup();
    const view = renderInDataRouter(<AbsenceForm teacherId={krentsin.id} today="2026-11-19" first="2026-11-20" />);
    expect(await screen.findByText(', не навчальний день')).toBeInTheDocument();
    await send(user);
    expect(await screen.findByText(NOT_STUDY)).toBeInTheDocument();
    expect(bodies).toEqual([]);
    view.unmount();

    // календар не відповів — не заважаємо
    server.use(http.get(apiPath('/me/schedule'), () => problem({ status: 503, slug: 'unavailable', detail: 'Сервіс недоступний.' })));
    renderInDataRouter(<AbsenceForm teacherId={krentsin.id} today="2026-11-19" first="2026-11-20" />);
    await send(user);
    await waitFor(() => expect(bodies).toHaveLength(1));
  });

  it('день поза семестром — невідомий, а не вихідний: семестр могли ще не завести', async () => {
    const bodies = trackAbsences();
    serve([day('2026-11-20', { studyDay: false, parity: null, lessons: [] })]);
    const user = userEvent.setup();
    renderInDataRouter(<AbsenceForm teacherId={krentsin.id} today="2026-11-19" first="2026-11-20" />);
    await screen.findByText('У ці дні за розкладом у вас пар немає.');
    await send(user);
    await waitFor(() => expect(bodies).toHaveLength(1));
  });
});

describe('AbsenceForm: після надсилання', () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(() => window.localStorage.clear());

  /** Справжній порядок: відсутність зберігається і є в наступній відповіді списку. */
  function storeAbsences() {
    const saved: AbsenceDto[] = [];
    server.use(
      http.get(apiPath('/me/absences'), () => Response.json(saved)),
      http.post(apiPath('/me/absences'), async ({ request }) => {
        const body = (await request.json()) as object;
        const absence = { id: `a-${saved.length}`, teacher: krentsin, source: 'WEB', status: 'ACTIVE', createdBy: null, createdAt: '2026-11-20T08:00:00Z', version: 0, ...body };
        saved.unshift(absence as unknown as AbsenceDto);
        return Response.json(absence, { status: 201 });
      }),
    );
    return saved;
  }
  const send = () => screen.getByRole('button', { name: 'Повідомити диспетчера' });
  const next = () => '2026-11-23';

  it('Enter двічі — один запит: причини немає, а фокус на заголовку форми, бо списку поруч немає', async () => {
    const saved = storeAbsences();
    const user = userEvent.setup();
    renderInDataRouter(<AbsenceForm teacherId={krentsin.id} today="2026-11-20" nextDay={next} />);
    await user.click(screen.getByRole('radio', { name: 'Лікарняний' }));
    send().focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Нова відсутність' })).toHaveFocus());
    expect(screen.getByRole('radio', { name: 'Лікарняний' })).not.toBeChecked();
    await user.keyboard('{Enter}');
    expect(saved).toHaveLength(1);
    expect(screen.queryByText('Оберіть причину')).not.toBeInTheDocument();
  });

  it('Safari: кнопка не отримує фокуса від дотику, він на <main>, — і тоді людину ведемо до результату', async () => {
    storeAbsences();
    const user = userEvent.setup();
    renderInDataRouter(
      <main tabIndex={-1}>
        <AbsenceForm teacherId={krentsin.id} today="2026-11-20" nextDay={next} />
      </main>,
    );
    await user.click(screen.getByRole('radio', { name: 'Лікарняний' }));
    screen.getByRole('main').focus();
    fireEvent.click(send(), { detail: 1 });
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Нова відсутність' })).toHaveFocus());
  });

  it('другий клік подвійного вже після відповіді сервера нічого не надсилає й не показує помилки', async () => {
    const saved = storeAbsences();
    const user = userEvent.setup();
    renderInDataRouter(<AbsenceForm teacherId={krentsin.id} today="2026-11-20" nextDay={next} />);
    await user.click(screen.getByRole('radio', { name: 'Лікарняний' }));
    fireEvent.click(send(), { detail: 1 });
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Лікарняний' })).not.toBeChecked());
    fireEvent.click(send(), { detail: 2 });
    await new Promise((done) => setTimeout(done, 50));
    expect(saved).toHaveLength(1);
    expect(screen.queryByText('Оберіть причину')).not.toBeInTheDocument();
    // свідоме натискання порожньої форми каже, чого бракує
    await user.click(send());
    expect(await screen.findByText('Оберіть причину')).toBeInTheDocument();
    expect(saved).toHaveLength(1);
  });
});
