import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CalendarSemester } from '@/api/calendar';
import { api } from '@/api/client';
import type { LoadItem } from '@/api/load';
import type { ChangeDto, Conflict, CreateChangeRequest, PublicGroupDto, ScheduleDto, TeacherAvailabilityDto } from '@/api/types';
import { replyToChange } from '@/mocks/handlers/admin-daily/change-commands';
import { DISCIPLINES, GROUPS } from '@/mocks/fixtures';
import { apiPath, conflict } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { resetMockStores } from '@/mocks/store';
import ChangesPage from '@/pages/admin/ChangesPage';
import { renderWithProviders } from '@/test/render';
import { roomLabel } from '@/lib/schedule';
import { formatTeacherName } from '@/lib/teacher-name';
import { loadTeachers, teacherDisciplines } from './new-change';

const NOW = new Date('2026-11-09T05:40:00Z');
const WAIT = { timeout: 8_000 };
vi.setConfig({ testTimeout: 30_000 });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  resetMockStores();
});
afterEach(() => vi.useRealTimers());

const group = GROUPS.find((g) => g.code === '4КІ1') as (typeof GROUPS)[number];
const discipline = DISCIPLINES.find((d) => d.shortName === 'НДЕКСМ') as (typeof DISCIPLINES)[number];

describe('«Нова зміна» — зміна без відсутності', () => {
  it('з «Обліку годин» («Додати 2 пари»): форма додаткової пари для цієї групи й дисципліни, викладач — з навантаження', async () => {
    const semester = (await api.get<CalendarSemester[]>('/admin/semesters')).find((s) => s.active) as CalendarSemester;
    const load = await api.get<LoadItem[]>('/admin/load', {
      semesterId: semester.id,
      groupId: group.id,
    });
    const teacher = load.find((item) => item.discipline.id === discipline.id)?.teachers[0]?.teacher;
    expect(teacher).toBeDefined();

    let posted: CreateChangeRequest | null = null;
    server.use(
      http.post(apiPath('/admin/changes'), async ({ request }) => {
        posted = (await request.clone().json()) as CreateChangeRequest;
      }),
    );

    const user = userEvent.setup({
      advanceTimers: (ms) => vi.advanceTimersByTime(ms),
    });
    renderWithProviders(<ChangesPage />, {
      route: `/admin/changes?date=2026-11-09&group=${group.id}&discipline=${discipline.id}&suggest=ADDITIONAL`,
    });
    const dialog = await screen.findByRole('dialog', { name: 'Нова зміна' }, WAIT);
    // не перша-ліпша відсутність, а саме ця група й дисципліна
    expect(within(dialog).getByRole('radio', { name: 'Додаткова пара' })).toBeChecked();
    await waitFor(() => expect(within(dialog).getByRole('combobox', { name: /Група/ })).toHaveTextContent('4КІ1'), WAIT);
    await waitFor(() => expect(within(dialog).getByRole('combobox', { name: /Дисципліна/ })).toHaveTextContent('НДЕКСМ'), WAIT);
    await waitFor(
      () =>
        expect(within(dialog).getByRole('combobox', { name: /Викладач/ })).toHaveTextContent(
          formatTeacherName(teacher!, 'grid').split(' ')[0] as string,
        ),
      WAIT,
    );

    // пара не обрана — підказка, запиту немає
    await user.click(within(dialog).getByRole('button', { name: 'Додати пару' }));
    expect(await within(dialog).findByText('Оберіть пару')).toBeInTheDocument();
    expect(posted).toBeNull();

    await user.click(within(dialog).getByRole('button', { name: /^5 пара/ }));
    await user.click(within(dialog).getByRole('button', { name: /^6 пара/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Додати пару' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Нова зміна' })).not.toBeInTheDocument(), WAIT);
    expect(posted).toMatchObject({
      kind: 'ADDITIONAL',
      date: '2026-11-09',
      pairFrom: 5,
      pairTo: 6,
      groupId: group.id,
      newDisciplineId: discipline.id,
      newTeacherId: teacher!.id,
      absenceId: null,
    });
    // створена пара видно на сторінці, а не лише в розпорядженні
    expect(await screen.findByRole('heading', { name: 'Інші зміни' }, WAIT)).toBeInTheDocument();
    // нерозривний пробіл тримає «5–6 пари» разом; getByText нормалізує його до звичайного
    expect(screen.getByText('4КІ1 · 5–6 пари')).toBeInTheDocument();
  });

  it('кнопка «Нова зміна» й клавіша C відкривають ту саму форму; без пропозиції — порожня', async () => {
    const user = userEvent.setup({
      advanceTimers: (ms) => vi.advanceTimersByTime(ms),
    });
    renderWithProviders(<ChangesPage />, {
      route: '/admin/changes?date=2026-11-09',
    });
    await screen.findByRole('button', { name: 'Нова зміна' }, WAIT);
    await user.keyboard('c');
    const dialog = await screen.findByRole('dialog', { name: 'Нова зміна' });
    expect(within(dialog).getByRole('combobox', { name: /Група/ })).toHaveTextContent('Оберіть групу');
    await user.click(within(dialog).getByRole('radio', { name: 'Інша аудиторія' }));
    expect(within(dialog).getByText('Оберіть групу й дату — тут зʼявляться її пари.')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Скасувати' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Нова зміна' })).not.toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: 'Нова зміна' }));
    expect(await screen.findByRole('dialog', { name: 'Нова зміна' })).toBeInTheDocument();
  });

  it('на телефоні «⋯» має «Нову зміну» й «Розпорядження» — кожну один раз', async () => {
    // у jsdom matchMedia нічого не збігає — сторінка вважає екран вузьким, як на 375
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    renderWithProviders(<ChangesPage />, { route: '/admin/changes?date=2026-11-09' });
    await user.click(await screen.findByRole('button', { name: 'Ще дії' }, WAIT));
    const items = (await screen.findAllByRole('menuitem')).map((item) => item.textContent);
    expect(items.filter((text) => text === 'Нова зміна')).toHaveLength(1);
    expect(items.filter((text) => text === 'Розпорядження')).toHaveLength(1);
    expect(new Set(items).size).toBe(items.length);
  });

  it('викладач відмовився від додаткової пари: вона лишається з «відмова», а «Інший викладач…» ставить ту саму пару іншому', async () => {
    const semester = (await api.get<CalendarSemester[]>('/admin/semesters')).find((s) => s.active) as CalendarSemester;
    const load = await api.get<LoadItem[]>('/admin/load', { semesterId: semester.id, groupId: group.id });
    const teacher = load.find((item) => item.discipline.id === discipline.id)?.teachers[0]?.teacher;
    expect(teacher).toBeDefined();
    const body: CreateChangeRequest = {
      kind: 'ADDITIONAL',
      date: '2026-11-09',
      pairFrom: 6,
      pairTo: 6,
      groupId: group.id,
      subgroup: 0,
      originalLessonId: null,
      newDisciplineId: discipline.id,
      newTeacherId: teacher!.id,
      newRoomId: null,
      reasonCode: 'OTHER',
      reasonText: 'Додаткова пара',
      absenceId: null,
    } as unknown as CreateChangeRequest;
    const declined = await api.post<ChangeDto>('/admin/changes', body);
    replyToChange(declined.id, teacher!.id, 'DECLINE', null, new Date());

    let posted: CreateChangeRequest | null = null;
    const cancelled: string[] = [];
    server.use(
      http.post(apiPath('/admin/changes'), async ({ request }) => {
        posted = (await request.clone().json()) as CreateChangeRequest;
      }),
      http.delete(apiPath('/admin/changes/:id'), ({ params }) => {
        cancelled.push(String(params.id));
      }),
    );

    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    renderWithProviders(<ChangesPage />, { route: '/admin/changes?date=2026-11-09' });
    const others = (await screen.findByRole('heading', { name: 'Інші зміни' }, WAIT)).closest('section') as HTMLElement;
    expect(within(others).getByText('4КІ1 · 6 пара')).toBeInTheDocument();
    expect(within(others).getByText('відмова')).toBeInTheDocument();

    await user.click(within(others).getByRole('button', { name: 'Інший викладач…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Нова зміна' }, WAIT);
    const declinedName = formatTeacherName(teacher!, 'grid').split(' ')[0] as string;
    expect(within(dialog).getByRole('note')).toHaveTextContent('не може провести цю пару');
    // та сама група, дисципліна й пара; викладача, що відмовився, не підставляємо
    await waitFor(() => expect(within(dialog).getByRole('combobox', { name: /Група/ })).toHaveTextContent('4КІ1'), WAIT);
    await waitFor(() => expect(within(dialog).getByRole('combobox', { name: /Дисципліна/ })).toHaveTextContent('НДЕКСМ'), WAIT);
    expect(within(dialog).getByRole('button', { name: /^6 пара/ })).toHaveAttribute('aria-pressed', 'true');
    const teacherBox = within(dialog).getByRole('combobox', { name: /Викладач/ });
    expect(teacherBox).not.toHaveTextContent(declinedName);

    await user.click(teacherBox);
    const options = await screen.findAllByRole('option');
    const other = options.find((option) => !option.textContent?.includes(declinedName)) as HTMLElement;
    await user.click(other);
    await user.click(within(dialog).getByRole('button', { name: 'Додати пару' }));
    await waitFor(() => expect(cancelled).toEqual([declined.id]), WAIT);
    expect(posted).toMatchObject({ kind: 'ADDITIONAL', date: '2026-11-09', pairFrom: 6, pairTo: 6, groupId: group.id, newDisciplineId: discipline.id });
    expect((posted as CreateChangeRequest | null)?.newTeacherId).not.toBe(teacher!.id);
  });

  it('з «Обліку годин» у неділю: дата — понеділок, видно, скільки пар бракує і які пари в групи вже є', async () => {
    renderWithProviders(<ChangesPage />, {
      // неділя 29.11: 16–27.11 у 4КІ1 тижні НС без пар, тож беремо понеділок після них
      route: `/admin/changes?date=2026-11-29&group=${group.id}&discipline=${discipline.id}&suggest=ADDITIONAL&lessons=2`,
    });
    const dialog = await screen.findByRole('dialog', { name: 'Нова зміна' }, WAIT);
    expect(within(dialog).getByLabelText(/Дата/)).toHaveValue('30.11.2026');
    expect(within(dialog).getByRole('note')).toHaveTextContent(/бракує 2\sпар\./);
    // понеділок 30.11 у 4КІ1 є пари: їхні номери позначені ще до збереження
    await waitFor(() => expect(within(dialog).getAllByRole('button', { name: /у групи вже/ }).length).toBeGreaterThan(0), WAIT);
  });

  it('у пʼятницю — лише пари, що є за дзвінками (1–6), а дата — як у решті форм, дд.мм.рррр', async () => {
    renderWithProviders(<ChangesPage />, {
      route: `/admin/changes?date=2026-12-04&group=${group.id}&discipline=${discipline.id}&suggest=ADDITIONAL&lessons=1`,
    });
    const dialog = await screen.findByRole('dialog', { name: 'Нова зміна' }, WAIT);
    expect(within(dialog).getByLabelText(/Дата/)).toHaveValue('04.12.2026');
    const pairs = within(dialog).getByRole('group', { name: 'Номери пар' });
    // поки дзвінки їдуть, номерів може бути 8; щойно приїхали — лише ті, що є цього дня
    await waitFor(() => expect(within(pairs).queryByRole('button', { name: /^7 пара/ })).not.toBeInTheDocument(), WAIT);
    expect(within(pairs).queryByRole('button', { name: /^8 пара/ })).not.toBeInTheDocument();
    expect(within(pairs).getByRole('button', { name: /^6 пара, \d{2}:\d{2}/ })).toBeInTheDocument();
  });
});

/**
 * Демо-дані для поділу: пара всієї групи 09.11 без рішення й дисципліна групи, що за навантаженням іде підгрупами,
 * обидва викладачі якої вільні на цій парі; викладач 1 підгрупи не веде дисципліну пари і її власна дисципліна —
 * саме ця (тож форма підставить її сама).
 */
async function splitScenario() {
  const semester = (await api.get<CalendarSemester[]>('/admin/semesters')).find((s) => s.active) as CalendarSemester;
  for (const g of await api.get<PublicGroupDto[]>('/public/groups')) {
    const load = await api.get<LoadItem[]>('/admin/load', { semesterId: semester.id, groupId: g.id });
    const schedule = await api.get<ScheduleDto>(`/public/schedule/group/${g.id}`, { from: '2026-11-09', to: '2026-11-09' });
    for (const lesson of schedule.days.flatMap((day) => day.lessons)) {
      if (lesson.kind !== 'REGULAR' || lesson.subgroup !== 0 || lesson.changeId !== null || lesson.pair < 3) continue;
      const free = new Set(
        (await api.get<TeacherAvailabilityDto[]>(`/admin/lessons/${lesson.id}/teacher-availability`, { q: '' }))
          .filter((a) => a.status === 'FREE')
          .map((a) => a.teacher.id),
      );
      for (const item of load) {
        if (item.discipline.id === lesson.discipline.id) continue;
        const assigned = loadTeachers(load, g.id, item.discipline.id);
        const first = assigned.find((t) => t.subgroup === 1)?.teacher;
        const second = assigned.find((t) => t.subgroup === 2)?.teacher;
        if (!first || !second || first.id === second.id || !free.has(first.id) || !free.has(second.id)) continue;
        const own = teacherDisciplines(load, g.id, first.id);
        if (own[0]?.id !== item.discipline.id || own.some((d) => d.id === lesson.discipline.id)) continue;
        return { group: g, lesson, discipline: item.discipline, first, second };
      }
    }
  }
  throw new Error('У демо-даних має бути пара всієї групи й дисципліна підгрупами з вільними викладачами');
}

describe('«Інший викладач»: пара всієї групи → дисципліна підгрупами', () => {
  it('дисципліна за навантаженням іде підгрупами: два викладачі з навантаження, у запиті — second*', async () => {
    const c = await splitScenario();
    let posted: CreateChangeRequest | null = null;
    server.use(
      http.post(apiPath('/admin/changes'), async ({ request }) => {
        posted = (await request.clone().json()) as CreateChangeRequest;
      }),
    );
    const surname = (t: { shortName: string; displayName: string }) => formatTeacherName(t, 'grid').split(' ')[0] as string;

    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    renderWithProviders(<ChangesPage />, { route: '/admin/changes?date=2026-11-09' });
    await user.click(await screen.findByRole('button', { name: 'Нова зміна' }, WAIT));
    const dialog = await screen.findByRole('dialog', { name: 'Нова зміна' });
    await user.click(within(dialog).getByRole('radio', { name: 'Інший викладач' }));
    await user.click(within(dialog).getByRole('combobox', { name: /Група/ }));
    await user.click(await screen.findByRole('option', { name: new RegExp(`^${c.group.code}`) }, WAIT));

    const lessons = await within(dialog).findByRole('radiogroup', { name: 'Пари групи' }, WAIT);
    const lessonButton = within(lessons)
      .getAllByRole('radio')
      .find((radio) => radio.textContent?.startsWith(String(c.lesson.pair)) && radio.textContent.includes(c.lesson.discipline.shortName)) as HTMLElement;
    await user.click(lessonButton);

    // поки поділу немає — один «Хто проведе»; режим демо — CONFIRM, тож звичайна заміна — прохання
    expect(within(dialog).queryByRole('checkbox', { name: 'Поділити на підгрупи' })).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Надіслати прохання' })).toBeInTheDocument();
    const who = within(dialog).getByRole('combobox', { name: /Хто проведе/ });
    await waitFor(() => expect(who).toBeEnabled(), WAIT);
    await user.click(who);
    const options = await screen.findAllByRole('option', {}, WAIT);
    await user.click(options.find((o) => o.textContent?.includes(surname(c.first))) as HTMLElement);

    // своя дисципліна викладача йде підгрупами — поділ увімкнено, обидва викладачі з навантаження
    const toggle = await within(dialog).findByRole('checkbox', { name: 'Поділити на підгрупи' }, WAIT);
    expect(toggle).toBeChecked();
    expect(within(dialog).queryByRole('combobox', { name: /Хто проведе/ })).not.toBeInTheDocument();
    // поле, де був фокус, зникло: фокус — на прапорці поділу, а читач екрана чує, що сталося
    await waitFor(() => expect(toggle).toHaveFocus(), WAIT);
    const said = within(dialog).getByText(/^Пару поділено на підгрупи: /);
    expect(said).toHaveAttribute('aria-live', 'polite');
    expect(said).toHaveTextContent(c.discipline.shortName);
    expect(within(dialog).getByRole('combobox', { name: 'Викладач 1 підгрупи' })).toHaveTextContent(surname(c.first));
    expect(within(dialog).getByRole('combobox', { name: 'Викладач 2 підгрупи' })).toHaveTextContent(surname(c.second));
    // 1 підгрупа без вказаної аудиторії лишається в аудиторії пари, 2-га — без аудиторії
    // toHaveTextContent зводить нерозривний пробіл до звичайного
    const lessonRoom = roomLabel(c.lesson.room?.name)?.replace(/\u00a0/g, ' ');
    expect(within(dialog).getByRole('combobox', { name: 'Аудиторія 1 підгрупи' })).toHaveTextContent(lessonRoom ? `Як у пари: ${lessonRoom}` : 'Без аудиторії');
    expect(within(dialog).getByRole('combobox', { name: 'Аудиторія 2 підгрупи' })).toHaveTextContent('Без аудиторії');

    // поділ core підтверджує одразу і в режимі CONFIRM: прохання нікому не йде
    await user.click(within(dialog).getByRole('button', { name: 'Призначити' }));
    await waitFor(() => expect(posted).not.toBeNull(), WAIT);
    expect(posted).toMatchObject({
      kind: 'REPLACE_DISCIPLINE',
      groupId: c.group.id,
      subgroup: 0,
      originalLessonId: c.lesson.id,
      newDisciplineId: c.discipline.id,
      newTeacherId: c.first.id,
      newRoomId: null,
      secondTeacherId: c.second.id,
      secondRoomId: null,
      // причина за замовчуванням — як для взаємної заміни («Зв.зам.»)
      reasonCode: 'MUTUAL',
    });
  });

  it('без поділу в навантаженні — прапорець вимкнений; увімкнений вручну вимагає двох різних викладачів', async () => {
    const c = await splitScenario();
    const posts: CreateChangeRequest[] = [];
    server.use(
      http.post(apiPath('/admin/changes'), async ({ request }) => {
        posts.push((await request.clone().json()) as CreateChangeRequest);
      }),
    );
    // навантаження без поділу: дисципліну веде лише 1 підгрупа
    const semester = (await api.get<CalendarSemester[]>('/admin/semesters')).find((s) => s.active) as CalendarSemester;
    const real = await api.get<LoadItem[]>('/admin/load', { semesterId: semester.id, groupId: c.group.id });
    const unsplit = real.map((item) => ({ ...item, teachers: item.teachers.filter((t) => t.subgroup !== 2) }));
    server.use(http.get(apiPath('/admin/load'), () => Response.json(unsplit)));
    const surname = (t: { shortName: string; displayName: string }) => formatTeacherName(t, 'grid').split(' ')[0] as string;
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    renderWithProviders(<ChangesPage />, { route: '/admin/changes?date=2026-11-09' });
    await user.click(await screen.findByRole('button', { name: 'Нова зміна' }, WAIT));
    const dialog = await screen.findByRole('dialog', { name: 'Нова зміна' });
    await user.click(within(dialog).getByRole('radio', { name: 'Інший викладач' }));
    await user.click(within(dialog).getByRole('combobox', { name: /Група/ }));
    await user.click(await screen.findByRole('option', { name: new RegExp(`^${c.group.code}`) }, WAIT));
    const lessons = await within(dialog).findByRole('radiogroup', { name: 'Пари групи' }, WAIT);
    await user.click(
      within(lessons)
        .getAllByRole('radio')
        .find((radio) => radio.textContent?.startsWith(String(c.lesson.pair)) && radio.textContent.includes(c.lesson.discipline.shortName)) as HTMLElement,
    );
    const who = within(dialog).getByRole('combobox', { name: /Хто проведе/ });
    await waitFor(() => expect(who).toBeEnabled(), WAIT);
    await user.click(who);
    await user.click((await screen.findAllByRole('option', {}, WAIT)).find((o) => o.textContent?.includes(surname(c.first))) as HTMLElement);

    const toggle = await within(dialog).findByRole('checkbox', { name: 'Поділити на підгрупи' }, WAIT);
    expect(toggle).not.toBeChecked();
    await user.click(toggle);
    // 1 підгрупа — той, кого обрали; 2 підгрупу треба обрати
    expect(within(dialog).getByRole('combobox', { name: 'Викладач 1 підгрупи' })).toHaveTextContent(surname(c.first));
    expect(within(dialog).getByRole('combobox', { name: 'Викладач 2 підгрупи' })).toHaveTextContent('Оберіть викладача');
    await user.click(within(dialog).getByRole('button', { name: /Надіслати|Призначити|Зберегти/ }));
    expect(await within(dialog).findByText('Оберіть викладача 2 підгрупи')).toBeInTheDocument();
    expect(posts).toEqual([]);

    await user.click(within(dialog).getByRole('combobox', { name: 'Викладач 2 підгрупи' }));
    await user.click((await screen.findAllByRole('option', {}, WAIT)).find((o) => o.textContent?.includes(surname(c.first))) as HTMLElement);
    await user.click(within(dialog).getByRole('button', { name: /Надіслати|Призначити|Зберегти/ }));
    expect(await within(dialog).findByText('Підгрупи мають вести різні викладачі')).toBeInTheDocument();
    expect(posts).toEqual([]);
  });

  it('викладача підгрупи з навантаження, зайнятого на цій парі, не підставляємо', async () => {
    const c = await splitScenario();
    const real = await api.get<TeacherAvailabilityDto[]>(`/admin/lessons/${c.lesson.id}/teacher-availability`, { q: '' });
    const busy = real.map((a) => (a.teacher.id === c.second.id ? { ...a, status: 'BUSY' as const } : a));
    server.use(http.get(apiPath('/admin/lessons/:id/teacher-availability'), () => Response.json(busy)));
    const surname = (t: { shortName: string; displayName: string }) => formatTeacherName(t, 'grid').split(' ')[0] as string;
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    renderWithProviders(<ChangesPage />, { route: '/admin/changes?date=2026-11-09' });
    await user.click(await screen.findByRole('button', { name: 'Нова зміна' }, WAIT));
    const dialog = await screen.findByRole('dialog', { name: 'Нова зміна' });
    await user.click(within(dialog).getByRole('radio', { name: 'Інший викладач' }));
    await user.click(within(dialog).getByRole('combobox', { name: /Група/ }));
    await user.click(await screen.findByRole('option', { name: new RegExp(`^${c.group.code}`) }, WAIT));
    const lessons = await within(dialog).findByRole('radiogroup', { name: 'Пари групи' }, WAIT);
    await user.click(
      within(lessons)
        .getAllByRole('radio')
        .find((radio) => radio.textContent?.startsWith(String(c.lesson.pair)) && radio.textContent.includes(c.lesson.discipline.shortName)) as HTMLElement,
    );
    const who = within(dialog).getByRole('combobox', { name: /Хто проведе/ });
    await waitFor(() => expect(who).toBeEnabled(), WAIT);
    await user.click(who);
    await user.click((await screen.findAllByRole('option', {}, WAIT)).find((o) => o.textContent?.includes(surname(c.first))) as HTMLElement);

    expect(await within(dialog).findByRole('checkbox', { name: 'Поділити на підгрупи' }, WAIT)).toBeChecked();
    expect(within(dialog).getByRole('combobox', { name: 'Викладач 1 підгрупи' })).toHaveTextContent(surname(c.first));
    expect(within(dialog).getByRole('combobox', { name: 'Викладач 2 підгрупи' })).toHaveTextContent('Оберіть викладача');
  });
});

/**
 * Демо-дані для обʼєднання підгруп: пари обох підгруп групи на одній парі 09.11 без рішення і вільний на цій парі
 * викладач групи, чия власна дисципліна (перша з його дисциплін групи) за навантаженням іде всій групі.
 */
async function joinScenario() {
  const semester = (await api.get<CalendarSemester[]>('/admin/semesters')).find((s) => s.active) as CalendarSemester;
  for (const g of await api.get<PublicGroupDto[]>('/public/groups')) {
    const load = await api.get<LoadItem[]>('/admin/load', { semesterId: semester.id, groupId: g.id });
    const schedule = await api.get<ScheduleDto>(`/public/schedule/group/${g.id}`, { from: '2026-11-09', to: '2026-11-09' });
    const lessons = schedule.days.flatMap((day) => day.lessons).filter((l) => l.kind === 'REGULAR' && l.changeId === null);
    for (const lesson of lessons) {
      if (lesson.subgroup !== 1) continue;
      const partner = lessons.find((l) => l.pair === lesson.pair && l.subgroup === 2);
      if (!partner) continue;
      const free = (await api.get<TeacherAvailabilityDto[]>(`/admin/lessons/${lesson.id}/teacher-availability`, { q: '' })).filter(
        (a) => a.status === 'FREE',
      );
      for (const { teacher } of free) {
        const own = teacherDisciplines(load, g.id, teacher.id);
        const discipline = own[0];
        if (!discipline || own.some((d) => d.id === lesson.discipline.id)) continue;
        if (!loadTeachers(load, g.id, discipline.id).some((t) => t.subgroup === 0 && t.teacher.id === teacher.id)) continue;
        return { group: g, lesson, partner, discipline, teacher };
      }
    }
  }
  throw new Error('У демо-даних має бути пара двох підгруп і вільний викладач дисципліни всієї групи');
}

describe('«Інший викладач»: пари обох підгруп → одна пара всієї групи', () => {
  async function openFor(c: Awaited<ReturnType<typeof joinScenario>>) {
    const surname = formatTeacherName(c.teacher, 'grid').split(' ')[0] as string;
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    renderWithProviders(<ChangesPage />, { route: '/admin/changes?date=2026-11-09' });
    await user.click(await screen.findByRole('button', { name: 'Нова зміна' }, WAIT));
    const dialog = await screen.findByRole('dialog', { name: 'Нова зміна' });
    await user.click(within(dialog).getByRole('radio', { name: 'Інший викладач' }));
    await user.click(within(dialog).getByRole('combobox', { name: /Група/ }));
    await user.click(await screen.findByRole('option', { name: new RegExp(`^${c.group.code}`) }, WAIT));
    const lessons = await within(dialog).findByRole('radiogroup', { name: 'Пари групи' }, WAIT);
    const radios = within(lessons).getAllByRole('radio');
    // радіо пари 1 підгрупи: потрібна пара й дисципліна, і перша з однаковим текстом — у порядку підгруп
    const button = radios.find((radio) => radio.textContent?.startsWith(String(c.lesson.pair)) && radio.textContent.includes(c.lesson.discipline.shortName)) as HTMLElement;
    await user.click(button);
    // пара підгрупи без вибору дисципліни — прапорця немає
    expect(within(dialog).queryByRole('checkbox', { name: /Для всієї групи/ })).not.toBeInTheDocument();
    const who = within(dialog).getByRole('combobox', { name: /Хто проведе/ });
    await waitFor(() => expect(who).toBeEnabled(), WAIT);
    await user.click(who);
    await user.click((await screen.findAllByRole('option', {}, WAIT)).find((o) => o.textContent?.includes(surname)) as HTMLElement);
    return { user, dialog };
  }

  it('дисципліна замінника йде всій групі: обʼєднання увімкнено, у запиті — joinLessonId пари іншої підгрупи', async () => {
    const c = await joinScenario();
    let posted: CreateChangeRequest | null = null;
    server.use(
      http.post(apiPath('/admin/changes'), async ({ request }) => {
        posted = (await request.clone().json()) as CreateChangeRequest;
      }),
    );
    const { user, dialog } = await openFor(c);
    const toggle = await within(dialog).findByRole('checkbox', { name: 'Для всієї групи (обʼєднати підгрупи)' }, WAIT);
    expect(toggle).toBeChecked();
    // пояснення називає пару іншої підгрупи, яку теж буде замінено
    expect(dialog).toHaveTextContent(`пару 2 підгрупи (${c.partner.discipline.shortName}`);
    const lessonRoom = roomLabel(c.lesson.room?.name)?.replace(/\u00a0/g, ' ');
    expect(within(dialog).getByRole('combobox', { name: 'Аудиторія для всієї групи' })).toHaveTextContent(lessonRoom ? `Як у пари: ${lessonRoom}` : 'Без аудиторії');

    await user.click(within(dialog).getByRole('button', { name: /Надіслати|Призначити|Зберегти/ }));
    await waitFor(() => expect(posted).not.toBeNull(), WAIT);
    expect(posted).toEqual({
      kind: 'REPLACE_DISCIPLINE',
      date: '2026-11-09',
      pairFrom: c.lesson.pair,
      groupId: c.group.id,
      subgroup: c.lesson.subgroup,
      originalLessonId: c.lesson.id,
      absenceId: null,
      newTeacherId: c.teacher.id,
      newDisciplineId: c.discipline.id,
      newRoomId: null,
      joinLessonId: c.partner.id,
      reasonCode: 'MUTUAL',
      reasonText: null,
    });
  });

  it('вимкнене обʼєднання — звичайна заміна пари підгрупи без joinLessonId і без вибору аудиторії', async () => {
    const c = await joinScenario();
    let posted: CreateChangeRequest | null = null;
    server.use(
      http.post(apiPath('/admin/changes'), async ({ request }) => {
        posted = (await request.clone().json()) as CreateChangeRequest;
      }),
    );
    const { user, dialog } = await openFor(c);
    const toggle = await within(dialog).findByRole('checkbox', { name: 'Для всієї групи (обʼєднати підгрупи)' }, WAIT);
    await user.click(toggle);
    expect(toggle).not.toBeChecked();
    expect(within(dialog).queryByRole('combobox', { name: 'Аудиторія для всієї групи' })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: /Надіслати|Призначити|Зберегти/ }));
    await waitFor(() => expect(posted).not.toBeNull(), WAIT);
    expect(posted).toMatchObject({ kind: 'REPLACE_DISCIPLINE', subgroup: c.lesson.subgroup, originalLessonId: c.lesson.id, newRoomId: null });
    expect(posted).not.toHaveProperty('joinLessonId');
  });
});

describe('«Нова зміна» — попередження, які диспетчер приймає', () => {
  const TOO_SMALL: Conflict = {
    kind: 'CAPACITY',
    severity: 'SOFT',
    message: 'Аудиторія 304 розрахована на 10 місць, а в групі 4КІ1 — 25 студентів',
    lessonIds: [],
    date: '2026-11-09',
    pair: 5,
  };
  const BUSY: Conflict = { ...TOO_SMALL, kind: 'ROOM', severity: 'HARD', message: 'Аудиторія 304 зайнята на 5 парі: група 4КІ2' };

  /** Форма додаткової пари з «Обліку годин» з обраною 5 парою; POST спершу відповідає `refusal`, далі — як мок core. */
  async function additionalPairRefusedWith(conflicts: Conflict[]) {
    const posted: CreateChangeRequest[] = [];
    server.use(
      http.post(apiPath('/admin/changes'), async ({ request }) => {
        const body = (await request.clone().json()) as CreateChangeRequest;
        posted.push(body);
        if (posted.length === 1) return conflict('Зміну не збережено: є попередження.', conflicts);
        return undefined;
      }),
    );
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    renderWithProviders(<ChangesPage />, {
      route: `/admin/changes?date=2026-11-09&group=${group.id}&discipline=${discipline.id}&suggest=ADDITIONAL`,
    });
    const dialog = await screen.findByRole('dialog', { name: 'Нова зміна' }, WAIT);
    await waitFor(() => expect(within(dialog).getByRole('combobox', { name: /Викладач/ })).not.toHaveTextContent('Оберіть'), WAIT);
    await user.click(within(dialog).getByRole('button', { name: /^5 пара/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Додати пару' }));
    return { user, dialog, posted };
  }

  it('лише попередження: показуємо їх, а «Зберегти все одно» надсилає ту саму зміну з acceptWarnings', async () => {
    const { user, dialog, posted } = await additionalPairRefusedWith([TOO_SMALL]);

    const warning = await within(dialog).findByRole('alert', {}, WAIT);
    expect(warning).toHaveTextContent(TOO_SMALL.message);
    expect(posted[0]).not.toHaveProperty('acceptWarnings');

    await user.click(within(warning).getByRole('button', { name: 'Зберегти все одно' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Нова зміна' })).not.toBeInTheDocument(), WAIT);
    expect(posted).toHaveLength(2);
    expect(posted[1]).toEqual({ ...posted[0], acceptWarnings: true });
  });

  it('жорсткий конфлікт поруч із попередженням: лише помилка, зберегти все одно не можна', async () => {
    const { dialog, posted } = await additionalPairRefusedWith([BUSY, TOO_SMALL]);

    const error = await within(dialog).findByRole('alert', {}, WAIT);
    expect(error).toHaveTextContent(BUSY.message);
    expect(within(dialog).queryByRole('button', { name: 'Зберегти все одно' })).not.toBeInTheDocument();
    expect(posted).toHaveLength(1);
  });

  it('інший вибір у формі прибирає попередження попередньої спроби', async () => {
    const { user, dialog } = await additionalPairRefusedWith([TOO_SMALL]);

    await within(dialog).findByRole('button', { name: 'Зберегти все одно' }, WAIT);
    await user.click(within(dialog).getByRole('button', { name: /^6 пара/ }));
    expect(within(dialog).queryByRole('button', { name: 'Зберегти все одно' })).not.toBeInTheDocument();
  });
});
