import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CalendarSemester } from '@/api/calendar';
import { api } from '@/api/client';
import type { LoadItem } from '@/api/load';
import type { ChangeDto, Conflict, CreateChangeRequest, PublicGroupDto, ScheduleDto, TeacherAvailabilityDto } from '@/api/types';
import { replyToChange } from '@/mocks/handlers/admin-daily/change-commands';
import { DISCIPLINES, GROUPS, ROOMS } from '@/mocks/fixtures';
import { apiPath, conflict, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { resetMockStores } from '@/mocks/store';
import ChangesPage from '@/pages/admin/ChangesPage';
import { ConfirmDialogHost } from '@/components/ui/ConfirmDialogHost';
import { useJournal } from '@/lib/undo/journal';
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
    // кнопка називає, скільки пар додасть: на телефоні вибір пар уже прокручено вгору
    await user.click(within(dialog).getByRole('button', { name: /^Додати 2\sпари$/ }));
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

  it.each([
    ['усієї групи', 0],
    ['2 підгрупи', 2],
  ])('викладач відмовився від додаткової пари %s: вона лишається з «відмова», а «Інший викладач…» ставить ту саму пару іншому', async (_, subgroup) => {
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
      subgroup,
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
    expect(within(others).getByText(subgroup === 0 ? '4КІ1 · 6 пара' : `4КІ1 (${subgroup} п/г) · 6 пара`)).toBeInTheDocument();
    expect(within(others).getByText('відмова')).toBeInTheDocument();

    await user.click(within(others).getByRole('button', { name: 'Інший викладач…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Нова зміна' }, WAIT);
    const declinedName = formatTeacherName(teacher!, 'grid').split(' ')[0] as string;
    expect(within(dialog).getByRole('note')).toHaveTextContent('не може провести цю пару');
    // та сама група, дисципліна й пара; викладача, що відмовився, не підставляємо
    await waitFor(() => expect(within(dialog).getByRole('combobox', { name: /Група/ })).toHaveTextContent('4КІ1'), WAIT);
    await waitFor(() => expect(within(dialog).getByRole('combobox', { name: /Дисципліна/ })).toHaveTextContent('НДЕКСМ'), WAIT);
    expect(within(dialog).getByRole('button', { name: /^6 пара/ })).toHaveAttribute('aria-pressed', 'true');
    // пара підгрупи лишається її парою, і це видно, хоч навантаження цю дисципліну на підгрупи не ділить
    if (subgroup === 0) expect(within(dialog).queryByRole('combobox', { name: 'Для кого' })).not.toBeInTheDocument();
    else expect(within(dialog).getByRole('combobox', { name: 'Для кого' })).toHaveTextContent(/^2 підгрупа$/);
    const teacherBox = within(dialog).getByRole('combobox', { name: /Викладач/ });
    expect(teacherBox).not.toHaveTextContent(declinedName);

    await user.click(teacherBox);
    const options = await screen.findAllByRole('option');
    const other = options.find((option) => !option.textContent?.includes(declinedName)) as HTMLElement;
    await user.click(other);
    await user.click(within(dialog).getByRole('button', { name: 'Додати пару' }));
    await waitFor(() => expect(cancelled).toEqual([declined.id]), WAIT);
    expect(posted).toMatchObject({ kind: 'ADDITIONAL', date: '2026-11-09', pairFrom: 6, pairTo: 6, groupId: group.id, subgroup, newDisciplineId: discipline.id });
    expect((posted as CreateChangeRequest | null)?.newTeacherId).not.toBe(teacher!.id);
    // сповіщення й журнал: яка саме підгрупа, і без обіцянки, що викладач уже отримав прохання
    const cohort = subgroup === 0 ? '4КІ1' : `4КІ1 (${subgroup} п/г)`;
    expect(useJournal.getState().entries[0]?.label.replaceAll('\u00a0', ' ')).toMatch(`Додаткова пара — ${cohort}, 6 пара`);
    expect(useJournal.getState().entries[0]?.label).toMatch(/: чекає підтвердження$/);
  });

  it('з «Обліку годин» у неділю: дата — понеділок, видно, скільки пар бракує і які пари в групи вже є', async () => {
    renderWithProviders(<ChangesPage />, {
      // неділя 29.11: 16–27.11 у 4КІ1 тижні НС без пар, тож беремо понеділок після них
      route: `/admin/changes?date=2026-11-29&group=${group.id}&discipline=${discipline.id}&suggest=ADDITIONAL&lessons=2`,
    });
    const dialog = await screen.findByRole('dialog', { name: 'Нова зміна' }, WAIT);
    expect(within(dialog).getByLabelText(/Дата/)).toHaveValue('30.11.2026');
    expect(within(dialog).getByRole('note')).toHaveTextContent(/^Бракує 2\sпар\. На різні дні додайте їх окремо\.$/);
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
    // пара іншої підгрупи теж зникає, тож її аудиторія не «зайнята»
    await user.click(within(dialog).getByRole('combobox', { name: 'Аудиторія для всієї групи' }));
    expect((await screen.findAllByRole('option', { name: /зайнята/ }, WAIT)).length).toBeGreaterThan(0);
    expect(screen.getByRole('option', { name: new RegExp(`${c.partner.room?.name}(?!.*зайнята)`) })).toBeInTheDocument();
    await user.keyboard('{Escape}');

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

describe('«Нова зміна» — довідка за контекстом, помилки й незбережене введення', () => {
  const fromAccounting = (lessons: number) =>
    `/admin/changes?date=2026-11-09&group=${group.id}&discipline=${discipline.id}&suggest=ADDITIONAL&lessons=${lessons}`;

  /** Форма з «Обліку годин», коли викладач з навантаження вже підставився (без нього зберегти не можна). */
  async function openFromAccounting(lessons: number) {
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    renderWithProviders(
      <>
        <ChangesPage />
        <ConfirmDialogHost />
      </>,
      { route: fromAccounting(lessons) },
    );
    const dialog = await screen.findByRole('dialog', { name: 'Нова зміна' }, WAIT);
    await waitFor(() => expect(within(dialog).getByRole('combobox', { name: /Викладач/ })).not.toHaveTextContent('Оберіть'), WAIT);
    return { user, dialog };
  }

  async function openPlain() {
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    renderWithProviders(
      <>
        <ChangesPage />
        <ConfirmDialogHost />
      </>,
      { route: '/admin/changes?date=2026-11-09' },
    );
    await user.click(await screen.findByRole('button', { name: 'Нова зміна' }, WAIT));
    const dialog = await screen.findByRole('dialog', { name: 'Нова зміна' });
    return { user, dialog };
  }

  it('з «Обліку годин»: короткий опис вікна — скільки бракує; пояснення — лише за запитом «Як це працює»', async () => {
    const { user, dialog } = await openFromAccounting(2);
    expect(dialog).toHaveAccessibleDescription(/^Бракує 2\sпар\. На різні дні додайте їх окремо\.$/);
    // загальний опис усіх видів, що дублював перемикач, зник
    expect(within(dialog).queryByText(/Зміна без відсутності/)).not.toBeInTheDocument();
    // довідка до виду — всередині «Як це працює», а не окремим рядком під перемикачем
    const more = within(dialog).getByText('Як це працює').closest('details') as HTMLDetailsElement;
    expect(more.open).toBe(false);
    await user.click(within(dialog).getByText('Як це працює'));
    expect(more.open).toBe(true);
    expect(within(more).getByText(/Одна зміна — одна пара або кілька пар підряд/)).toBeVisible();
  });

  it('фокус при відкритті з «Обліку годин» з мишею — на дату: група й дисципліна вже обрані', async () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({ ...original(query), matches: query === '(pointer: fine)' }));
    try {
      const { dialog } = await openFromAccounting(2);
      expect(within(dialog).getByLabelText(/Дата/)).toHaveFocus();
    } finally {
      window.matchMedia = original;
    }
  });

  it('фокус при відкритті на дотиковому екрані: на вид зміни, без поля з клавіатурою', async () => {
    const { dialog } = await openFromAccounting(2);
    expect(within(dialog).getByRole('radio', { name: 'Додаткова пара' })).toHaveFocus();
  });

  it('бракує 1 пари — без поради про різні дні', async () => {
    const { dialog } = await openFromAccounting(1);
    expect(dialog).toHaveAccessibleDescription(/^Бракує 1\sпари\.$/);
  });

  it('звичайний вхід: опис вікна — довідка лише до вибраного виду, і вона змінюється разом із видом', async () => {
    const { user, dialog } = await openPlain();
    expect(within(dialog).getByRole('radio', { name: 'Додаткова пара' })).toHaveFocus();
    expect(dialog).toHaveAccessibleDescription(/^Відпрацювання чи пара понад розклад/);
    expect(within(dialog).queryByText('Як це працює')).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('note')).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('radio', { name: 'Інший викладач' }));
    expect(dialog).toHaveAccessibleDescription(/^Пару групи веде інший викладач.*Викладач відсутній — додайте відсутність/);
  });

  it('інший вид чи інша дисципліна — кількість із «Обліку годин» уже не про них; повернення до додаткової пари повертає й дисципліну', async () => {
    const { user, dialog } = await openFromAccounting(2);
    await user.click(within(dialog).getByRole('radio', { name: 'Інша аудиторія' }));
    expect(within(dialog).queryByRole('note')).not.toBeInTheDocument();
    expect(dialog).toHaveAccessibleDescription(/^Пара лишається, міняється лише аудиторія/);

    await user.click(within(dialog).getByRole('radio', { name: 'Інший викладач' }));
    await user.click(within(dialog).getByRole('radio', { name: 'Додаткова пара' }));
    await waitFor(() => expect(within(dialog).getByRole('combobox', { name: /Дисципліна/ })).toHaveTextContent('НДЕКСМ'), WAIT);
    expect(within(dialog).getByRole('note')).toHaveTextContent(/^Бракує 2\sпар/);
  });

  it('пару не обрано: фокус — на номери пар, а помилку чути, бо в кнопок пар немає поля для неї', async () => {
    const { user, dialog } = await openFromAccounting(2);
    within(dialog).getByRole('button', { name: /^Додати пару$/ }).focus();
    await user.keyboard('{Enter}');
    expect(await within(dialog).findByText('Оберіть пару')).toBeInTheDocument();
    await waitFor(() => expect(within(dialog).getByRole('button', { name: /^1 пара/ })).toHaveFocus());
    expect(within(dialog).getByText('Не збережено: оберіть пару', { selector: '.sr-only' })).toBeInTheDocument();
    // сама група пар описана своєю помилкою: її чути й тоді, коли фокус заходить у групу пізніше
    expect(within(dialog).getByRole('group', { name: 'Номери пар' })).toHaveAccessibleDescription('Оберіть пару');
  });

  it('порожня форма: фокус — на перше поле з помилкою (група), її опис — сама помилка', async () => {
    const { user, dialog } = await openPlain();
    await user.click(within(dialog).getByRole('button', { name: 'Додати пару' }));
    const groupBox = within(dialog).getByRole('combobox', { name: /Група/ });
    await waitFor(() => expect(groupBox).toHaveFocus());
    expect(groupBox).toHaveAttribute('aria-invalid', 'true');
    expect(groupBox).toHaveAccessibleDescription(/Оберіть групу/);
  });

  it('з «Обліку годин» бракує 2 пар: після першої форма лишається відкритою з тим самим, після другої — закривається', async () => {
    const posted: CreateChangeRequest[] = [];
    server.use(
      http.post(apiPath('/admin/changes'), async ({ request }) => {
        posted.push((await request.clone().json()) as CreateChangeRequest);
      }),
    );
    const { user, dialog } = await openFromAccounting(2);
    await user.click(within(dialog).getByRole('button', { name: /^5 пара/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Додати пару' }));

    await waitFor(() => expect(within(dialog).getByRole('note')).toHaveTextContent(/^Додано 1\sпару\. Бракує ще 1\sпари: оберіть день і пару\.$/), WAIT);
    expect(screen.getByRole('dialog', { name: 'Нова зміна' })).toBe(dialog);
    expect(posted).toHaveLength(1);
    // збережене не скасовується, тож і кнопка вже не «Скасувати»
    expect(within(dialog).getAllByRole('button', { name: 'Закрити' })).toHaveLength(2);
    expect(within(dialog).queryByRole('button', { name: 'Скасувати' })).not.toBeInTheDocument();
    // форма знову з тією самою групою й дисципліною, пару — обрати заново
    expect(within(dialog).getByRole('combobox', { name: /Група/ })).toHaveTextContent('4КІ1');
    expect(within(dialog).getByRole('combobox', { name: /Дисципліна/ })).toHaveTextContent('НДЕКСМ');
    expect(within(dialog).getByRole('button', { name: /^5 пара/ })).toHaveAttribute('aria-pressed', 'false');
    // щойно додана пара ще не в розкладі групи (не опублікована), але вже зайнята — пунктиром і з підказкою
    await waitFor(() => expect(within(dialog).getByRole('button', { name: /^5 пара/ })).toHaveAccessibleName(/у групи вже НДЕКСМ$/), WAIT);

    await waitFor(() => expect(within(dialog).getByRole('combobox', { name: /Викладач/ })).not.toHaveTextContent('Оберіть'), WAIT);
    await user.click(within(dialog).getByRole('button', { name: /^6 пара/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Додати пару' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Нова зміна' })).not.toBeInTheDocument(), WAIT);
    expect(posted.map((body) => body.pairFrom)).toEqual([5, 6]);
  });

  it('введене не губиться мовчки: «Скасувати» й Esc питають, «Повернутися до форми» лишає все як було', async () => {
    const { user, dialog } = await openFromAccounting(2);
    await user.click(within(dialog).getByRole('button', { name: /^5 пара/ }));

    await user.click(within(dialog).getByRole('button', { name: 'Скасувати' }));
    const ask = await screen.findByRole('alertdialog', { name: 'Закрити без збереження?' });
    await user.click(within(ask).getByRole('button', { name: 'Повернутися до форми' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(within(dialog).getByRole('button', { name: /^5 пара/ })).toHaveAttribute('aria-pressed', 'true');

    await user.keyboard('{Escape}');
    const again = await screen.findByRole('alertdialog', { name: 'Закрити без збереження?' });
    await user.click(within(again).getByRole('button', { name: 'Закрити' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Нова зміна' })).not.toBeInTheDocument(), WAIT);
  });

  it('заготовка з «Обліку годин» — не введення: без змін вікно закривається одразу', async () => {
    const { user, dialog } = await openFromAccounting(2);
    await user.click(within(dialog).getByRole('button', { name: 'Скасувати' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Нова зміна' })).not.toBeInTheDocument(), WAIT);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });
});

describe('«Нова зміна» — зміна пари групи: що обрано, що зайнято й чому сервер відмовив', () => {
  /** Звичайна форма для групи 4КІ1; `reopen` — відкрити її ще раз на тій самій сторінці. */
  async function openLessonForm(mode: string) {
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    renderWithProviders(<ChangesPage />, { route: '/admin/changes?date=2026-11-09' });
    const reopen = async (nextMode: string) => {
      await user.click(await screen.findByRole('button', { name: 'Нова зміна' }, WAIT));
      const dialog = await screen.findByRole('dialog', { name: 'Нова зміна' });
      await user.click(within(dialog).getByRole('radio', { name: nextMode }));
      await user.click(within(dialog).getByRole('combobox', { name: /Група/ }));
      await user.click(await screen.findByRole('option', { name: '4КІ1' }, WAIT));
      const lessons = await within(dialog).findByRole('radiogroup', { name: 'Пари групи' }, WAIT);
      return { dialog, lessons };
    };
    return { user, reopen, ...(await reopen(mode)) };
  }
  const openLessons = (lessons: HTMLElement) => within(lessons).getAllByRole<HTMLButtonElement>('radio').filter((radio) => !radio.disabled);
  const roomOptions = () => screen.findAllByRole('option', {}, WAIT);

  it('інший вид зміни лишає обрану пару й не показує помилок того, чого ще не заповнювали', async () => {
    const { user, dialog, lessons } = await openLessonForm('Інша аудиторія');
    await user.click(openLessons(lessons)[0] as HTMLElement);
    await user.click(within(dialog).getByRole('button', { name: 'Зберегти зміну' }));
    expect(await within(dialog).findByText('Оберіть аудиторію', { selector: '[id$="-error"], [id$="-error"] *' })).toBeInTheDocument();

    await user.click(within(dialog).getByRole('radio', { name: 'Інший викладач' }));
    expect(openLessons(within(dialog).getByRole('radiogroup', { name: 'Пари групи' }))[0]).toBeChecked();
    expect(dialog.querySelector('[aria-invalid="true"], [data-field-error]')).toBeNull();
    // і назад через додаткову пару, де пари групи не обирають
    await user.click(within(dialog).getByRole('radio', { name: 'Додаткова пара' }));
    await user.click(within(dialog).getByRole('radio', { name: 'Пари не буде' }));
    expect(openLessons(within(dialog).getByRole('radiogroup', { name: 'Пари групи' }))[0]).toBeChecked();
  });

  it('обʼєднана пара підгруп: форма попереджає, що викладач візьме обидві, і каже, як їх розділити', async () => {
    const day = await api.get<ScheduleDto>(`/public/schedule/group/${group.id}`, { from: '2026-11-09', to: '2026-11-09' });
    server.use(
      http.get(apiPath('/public/schedule/group/:id'), () =>
        HttpResponse.json({
          ...day,
          days: day.days.map((d) => ({ ...d, lessons: d.lessons.map((l, i) => (i === 0 ? { ...l, kind: 'REGULAR', subgroup: 0, mergedSubgroups: true } : l)) })),
        }),
      ),
    );
    const { user, dialog, lessons } = await openLessonForm('Інший викладач');
    expect(within(dialog).queryByText(/викладач візьме обидві/)).not.toBeInTheDocument();
    await user.click(openLessons(lessons)[0] as HTMLElement);
    expect(await within(dialog).findByText(/Підгрупи обʼєднано, тож викладач візьме обидві\. .*поверніть пару 1 і 2 підгрупі окремо\./)).toBeInTheDocument();
    await user.click(openLessons(within(dialog).getByRole('radiogroup', { name: 'Пари групи' }))[1] as HTMLElement);
    expect(within(dialog).queryByText(/викладач візьме обидві/)).not.toBeInTheDocument();
  });

  it('пару, для якої рішення вже є, вдруге не обрати', async () => {
    const { user, dialog, lessons, reopen } = await openLessonForm('Пари не буде');
    const chosen = openLessons(lessons)[0] as HTMLElement;
    const at = within(lessons).getAllByRole('radio').indexOf(chosen);
    await user.click(chosen);
    await user.click(within(dialog).getByRole('button', { name: 'Зберегти зміну' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Нова зміна' })).not.toBeInTheDocument(), WAIT);

    const again = await reopen('Інша аудиторія');
    await waitFor(() => expect(within(again.lessons).getAllByRole('radio')[at]).toBeDisabled(), WAIT);
    expect(within(again.lessons).getAllByRole('radio')[at]).toHaveTextContent('вже є рішення');
  });

  it('409 про саму пару: причина лишається під списком пар, доки не обрано іншу', async () => {
    const reason = 'Для цієї пари вже є рішення. Оновіть сторінку.';
    server.use(http.post(apiPath('/admin/changes'), () => conflict(reason)));
    const { user, dialog, lessons } = await openLessonForm('Пари не буде');
    await user.click(openLessons(lessons)[0] as HTMLElement);
    await user.click(within(dialog).getByRole('button', { name: 'Зберегти зміну' }));
    await waitFor(() => expect(within(dialog).getByRole('radiogroup', { name: 'Пари групи' })).toHaveAccessibleDescription(reason), WAIT);
    expect(within(dialog).getByText(/^Не збережено: для цієї пари вже є рішення/, { selector: '.sr-only' })).toBeInTheDocument();

    await user.click(openLessons(within(dialog).getByRole('radiogroup', { name: 'Пари групи' }))[1] as HTMLElement);
    expect(within(dialog).queryByText(reason)).not.toBeInTheDocument();
  });

  it('422: відмова лишається у формі, а не лише в тості', async () => {
    const reason = 'Пара вже минула.';
    server.use(http.post(apiPath('/admin/changes'), () => problem({ status: 422, detail: reason })));
    const { user, dialog, lessons } = await openLessonForm('Пари не буде');
    await user.click(openLessons(lessons)[0] as HTMLElement);
    await user.click(within(dialog).getByRole('button', { name: 'Зберегти зміну' }));
    expect(await within(dialog).findByRole('alert', {}, WAIT)).toHaveTextContent(reason);
  });

  it('аудиторії: спершу вільні на цій парі, решта — «зайнята», але обрати її можна', async () => {
    const free = ROOMS.filter((room) => room.active).slice(-2);
    server.use(http.get(apiPath('/public/rooms/free'), () => HttpResponse.json({ rooms: free })));
    const { user, dialog, lessons } = await openLessonForm('Інша аудиторія');
    await user.click(openLessons(lessons)[0] as HTMLElement);
    const field = within(dialog).getByRole('combobox', { name: /Нова аудиторія/ });
    await user.click(field);
    await waitFor(async () => expect((await roomOptions()).some((option) => option.textContent.includes('зайнята'))).toBe(true), WAIT);
    const options = await roomOptions();
    const firstBusy = options.findIndex((option) => option.textContent.includes('зайнята'));
    // вільні (і аудиторія самої пари) — усі перед зайнятими
    for (const room of free) expect(options.findIndex((o) => o.textContent.startsWith(roomLabel(room.name) as string))).toBeLessThan(firstBusy);
    expect(options.slice(firstBusy).every((option) => option.textContent.includes('зайнята'))).toBe(true);
    await user.click(options[firstBusy] as HTMLElement);
    expect(field).not.toHaveTextContent('Оберіть аудиторію');
  });

  it('список вільних аудиторій не прийшов: форма працює зі звичайним списком', async () => {
    server.use(http.get(apiPath('/public/rooms/free'), () => problem({ status: 500 })));
    const { user, dialog, lessons } = await openLessonForm('Інша аудиторія');
    await user.click(openLessons(lessons)[0] as HTMLElement);
    await user.click(within(dialog).getByRole('combobox', { name: /Нова аудиторія/ }));
    const options = await roomOptions();
    expect(options.length).toBeGreaterThan(5);
    expect(options.some((option) => option.textContent.includes('зайнята'))).toBe(false);
  });

  it('кілька додаткових пар: вільна — та, що вільна на кожній', async () => {
    const [both, onlyFifth] = ROOMS.filter((room) => room.active).slice(-2) as [(typeof ROOMS)[number], (typeof ROOMS)[number]];
    server.use(
      http.get(apiPath('/public/rooms/free'), ({ request }) =>
        HttpResponse.json({ rooms: new URL(request.url).searchParams.get('pair') === '5' ? [both, onlyFifth] : [both] }),
      ),
    );
    const { user, dialog } = await openLessonForm('Інша аудиторія');
    await user.click(within(dialog).getByRole('radio', { name: 'Додаткова пара' }));
    await user.click(within(dialog).getByRole('button', { name: /^5 пара/ }));
    await user.click(within(dialog).getByRole('button', { name: /^6 пара/ }));
    await user.click(within(dialog).getByRole('combobox', { name: /Аудиторія/ }));
    await waitFor(async () => expect((await roomOptions()).some((option) => option.textContent.includes('зайнята'))).toBe(true), WAIT);
    const [first, ...others] = await roomOptions();
    expect(first).toHaveTextContent(new RegExp(`${both.name}$`));
    expect(others.every((option) => option.textContent.includes('зайнята'))).toBe(true);
  });

  it('викладач без облікового запису: про дзвінок видно ще до «Надіслати прохання»', async () => {
    server.use(
      http.get(apiPath('/notify/email/reach'), ({ request }) =>
        HttpResponse.json(new URL(request.url).searchParams.getAll('teacherId').map((teacherId) => ({ teacherId, reached: false, obstacle: 'NO_ACCOUNT' }))),
      ),
    );
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    renderWithProviders(<ChangesPage />, {
      route: `/admin/changes?date=2026-11-09&group=${group.id}&discipline=${discipline.id}&suggest=ADDITIONAL`,
    });
    const dialog = await screen.findByRole('dialog', { name: 'Нова зміна' }, WAIT);
    await waitFor(() => expect(within(dialog).getByRole('combobox', { name: /Викладач/ })).not.toHaveTextContent('Оберіть'), WAIT);
    await user.click(within(dialog).getByRole('button', { name: /^5 пара/ }));
    const note = await within(dialog).findByText(/не має облікового запису й прохання не отримає\. Зателефонуйте/, {}, WAIT);
    // біля кнопки, поза прокручуваною формою: на телефоні її кінця не видно
    expect(note.closest('form')).toBeNull();
    expect(note.compareDocumentPosition(within(dialog).getByRole('button', { name: 'Додати пару' }))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('інший викладач без облікового запису: кнопка не обіцяє прохання, якого він не отримає', async () => {
    server.use(
      http.get(apiPath('/notify/email/reach'), ({ request }) =>
        HttpResponse.json(new URL(request.url).searchParams.getAll('teacherId').map((teacherId) => ({ teacherId, reached: false, obstacle: 'NO_ACCOUNT' }))),
      ),
    );
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    renderWithProviders(<ChangesPage />, { route: '/admin/changes?date=2026-11-09' });
    await user.click(await screen.findByRole('button', { name: 'Нова зміна' }, WAIT));
    const dialog = await screen.findByRole('dialog', { name: 'Нова зміна' });
    await user.click(within(dialog).getByRole('radio', { name: 'Інший викладач' }));
    await user.click(within(dialog).getByRole('combobox', { name: /Група/ }));
    await user.click(await screen.findByRole('option', { name: /^4КІ1/ }, WAIT));
    const lessons = await within(dialog).findByRole('radiogroup', { name: 'Пари групи' }, WAIT);
    await user.click(within(lessons).getAllByRole('radio').at(-1) as HTMLElement);
    expect(within(dialog).getByRole('button', { name: 'Надіслати прохання' })).toBeInTheDocument();
    const who = within(dialog).getByRole('combobox', { name: /Хто проведе/ });
    await waitFor(() => expect(who).toBeEnabled(), WAIT);
    await user.click(who);
    const free = (await screen.findAllByRole('option', {}, WAIT)).filter((option) => option.getAttribute('aria-disabled') !== 'true');
    await user.click(free.at(-1) as HTMLElement);
    expect(await within(dialog).findByRole('button', { name: 'Запропонувати' }, WAIT)).toBeInTheDocument();
  });
});
