import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import type { GenerationJobDto } from '@/api/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PUBLISHED_VERSION_ID, TEMPLATE_LESSONS } from '@/mocks/fixtures';
import { publicMetaNow } from '@/mocks/handlers/meta';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import { AUTO_STOP_SENTENCE } from '@/components/generation/model';
import { notify } from '@/components/ui';
import GenerationPage from './GenerationPage';
import OrdersPage from './OrdersPage';
import TimetablePage from './TimetablePage';

const LONG = { timeout: 10_000 };

// сторінки важкі (тисяча пар, перший прогін компілює модулі) — більше часу на тест
vi.setConfig({ testTimeout: 30_000 });

beforeEach(() => {
  // jsdom не вміє прокручувати вікно, а віртуалізатор дошки це робить
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
});

describe('Базовий розклад', () => {
  it('відкриває демо-чернетку з метриками, сіткою групи й конфліктами', async () => {
    renderWithProviders(<TimetablePage />, { route: '/admin/timetable?q=4КІ3' });
    expect(await screen.findByRole('grid', { name: /4КІ3/ }, LONG)).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Версія розкладу' })).toHaveTextContent('Чернетка: рівні дні 4КІ1');
    // на вузькому екрані (jsdom) конфлікти — за кнопкою, що відкриває шторку
    expect(await screen.findByRole('button', { name: /Конфлікти: 75 жорстких/ }, LONG)).toBeInTheDocument();
    expect(screen.getByLabelText('Рвані дні: 32')).toBeInTheDocument();
    const grid = screen.getByRole('grid', { name: /4КІ3/ });
    expect(
      within(grid).getAllByRole('button', {
        name: /Сучасні технології проєктування/,
      }),
    ).toHaveLength(2);
    // у тижневій сітці порожні клітинки без напису (пʼять колонок «пари немає» — шум); пошук — підказка-приклад
    expect(screen.queryByText('пари немає')).not.toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: 'Пошук у сітці' })).toHaveAttribute('placeholder', 'Група, напр. 4КІ1');
  });

  it('поки є жорсткі конфлікти, «Опублікувати» вимкнена, а шлях до конфліктів — одне речення (без глухого кута)', async () => {
    const user = userEvent.setup();
    renderWithProviders(<TimetablePage />, { route: '/admin/timetable?q=4КІ3' });
    // одне число в реченні; вікна й рвані дні — лише в «Подробицях»
    expect(await screen.findByText(/не дають опублікувати/, undefined, LONG)).toBeInTheDocument();
    expect(screen.queryByText(/вікон викладачів/)).not.toBeInTheDocument();
    // головна дія лишається публікацією, але вимкненою; третьої дороги до конфліктів у заголовку немає
    const publish = screen.getByRole('button', { name: 'Опублікувати' });
    expect(publish).toHaveAttribute('aria-disabled', 'true');
    expect(screen.queryByRole('button', { name: 'Показати конфлікти' })).not.toBeInTheDocument();
    await user.click(publish);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    // «показати» в реченні відкриває список конфліктів
    await user.click(screen.getByRole('button', { name: /Конфлікти: 75 жорстких/ }));
    expect(await screen.findByRole('dialog', { name: 'Конфлікти' }, LONG)).toBeInTheDocument();
  });

  it('«Перемістити» з клавіатури: сервер пояснює конфлікт, кнопка неактивна', async () => {
    const user = userEvent.setup();
    renderWithProviders(<TimetablePage />, { route: '/admin/timetable?q=4КІ3' });
    const grid = await screen.findByRole('grid', { name: /4КІ3/ }, LONG);
    const stp = within(grid).getByRole('button', { name: /Сучасні технології проєктування.*вівторок, 4 пара/ });
    stp.focus();
    await user.keyboard('m');
    const dialog = await screen.findByRole('dialog', { name: 'Перемістити пару' });
    await user.click(within(dialog).getByRole('radio', { name: 'Пн' }));
    expect(await within(dialog).findByText(/Кренцін веде одночасно 4КІ2 — СТП і 4КІ3 — СТП/, undefined, LONG)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Перемістити' })).toBeDisabled();
    await user.click(within(dialog).getByRole('radio', { name: 'Ср' }));
    expect(await within(dialog).findByText('Слот вільний — можна переносити', undefined, LONG)).toBeInTheDocument();
  });

  it('опублікована версія — лише перегляд, з пропозицією створити чернетку', async () => {
    renderWithProviders(<TimetablePage />, { route: `/admin/timetable?q=4КІ3&version=${PUBLISHED_VERSION_ID}` });
    expect(await screen.findByText(/Ця версія опублікована й діє/, undefined, LONG)).toBeInTheDocument();
    await screen.findByRole('grid', { name: /4КІ3/ }, LONG);
    // правок немає зовсім (не сірі кнопки): головна дія — почати чернетку з цієї версії
    expect(screen.queryByRole('button', { name: 'Додати пару' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Опублікувати' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Створити чернетку' })).toBeInTheDocument();
    // пару можна вибрати й роздивитись, вона не «вимкнена»
    const grid = screen.getByRole('grid', { name: /4КІ3/ });
    expect(within(grid).getAllByRole('button', { name: /Сучасні технології проєктування/ })[0]).not.toHaveAttribute('aria-disabled');
  });

  it('на телефоні сітка показує один день з перемикачем днів, а не пʼять стиснутих стовпців', async () => {
    const user = userEvent.setup();
    const original = window.matchMedia;
    window.matchMedia = (query: string) => ({ ...original(query), matches: query === '(max-width: 767px)' });
    try {
      renderWithProviders(<TimetablePage />, { route: '/admin/timetable?q=4КІ3' });
      const grid = await screen.findByRole('grid', { name: /4КІ3/ }, LONG);
      await user.click(screen.getByRole('radio', { name: 'Вт, вівторок' }));
      const headers = within(grid).getAllByRole('columnheader');
      expect(headers).toHaveLength(2);
      expect(headers[1]).toHaveTextContent('Вівторок');
      expect(
        within(grid).getAllByRole('button', {
          name: /Сучасні технології проєктування.*вівторок, 4 пара/,
        }),
      ).toHaveLength(1);
      // порожній рядок дня не стоїть пустим: «пари немає», як у публічному розкладі
      let labelled = 0;
      for (const day of screen.getAllByRole('radio', {
        name: /понеділок|вівторок|середа|четвер|ятниця/,
      })) {
        await user.click(day);
        labelled += within(grid).queryAllByText('пари немає').length;
      }
      expect(labelled).toBeGreaterThan(0);
    } finally {
      window.matchMedia = original;
    }
  });

  it('на телефоні стан версії видно біля назви: чернетка це чи чинний розклад', async () => {
    const original = window.matchMedia;
    window.matchMedia = (query: string) => ({ ...original(query), matches: query.startsWith('(max-width: 767') });
    try {
      const draft = renderWithProviders(<TimetablePage />, { route: '/admin/timetable?q=4КІ3' });
      expect(await screen.findByText('Чернетка', undefined, LONG)).toBeInTheDocument();
      draft.unmount();
      renderWithProviders(<TimetablePage />, { route: `/admin/timetable?q=4КІ3&version=${PUBLISHED_VERSION_ID}` });
      expect(await screen.findByText('Діє з 01.09.2026', undefined, LONG)).toBeInTheDocument();
    } finally {
      window.matchMedia = original;
    }
  });

  it('версії з посилання вже немає — кажемо про це, а не мовчки показуємо іншу', async () => {
    renderWithProviders(<TimetablePage />, { route: '/admin/timetable?q=4КІ3&version=00000000-0000-4000-8000-00000000dead' });
    await screen.findByRole('grid', { name: /4КІ3/ }, LONG);
    const note = await screen.findByText(/Версії з цього посилання немає в цьому семестрі/);
    expect(note).toHaveTextContent('Показано «Чернетка: рівні дні 4КІ1».');
    expect(note.closest('[role="status"]')).not.toBeNull();
  });

  it('без версії в адресі пояснення про посилання немає', async () => {
    renderWithProviders(<TimetablePage />, { route: '/admin/timetable?q=4КІ3' });
    await screen.findByRole('grid', { name: /4КІ3/ }, LONG);
    expect(screen.queryByText(/Версії з цього посилання немає/)).not.toBeInTheDocument();
  });

  it('«Видалити чернетку» питає з назвою, а потім відкриває опубліковану; для неї такого пункту немає', async () => {
    const user = userEvent.setup();
    renderWithProviders(<TimetablePage />, { route: '/admin/timetable?q=4КІ3' });
    await screen.findByRole('grid', { name: /4КІ3/ }, LONG);
    await user.click(screen.getByRole('button', { name: 'Ще дії' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Видалити чернетку' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Видалити чернетку?' });
    expect(dialog).toHaveTextContent('Чернетка: рівні дні 4КІ1');
    expect(dialog).toHaveTextContent('не можна відновити');
    await user.click(within(dialog).getByRole('button', { name: 'Видалити чернетку' }));

    expect(await screen.findByText(/Ця версія опублікована й діє/, undefined, LONG)).toBeInTheDocument();
    const select = screen.getByRole('combobox', { name: 'Версія розкладу' });
    expect(select).toHaveTextContent('Розклад I семестру 2026/2027');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Ще дії' }));
    expect(await screen.findByRole('menuitem', { name: 'Порожня версія' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Видалити чернетку' })).not.toBeInTheDocument();
  });

  it('відмова сервера видалити чернетку лишається в діалозі', async () => {
    server.use(
      http.delete(apiPath('/admin/timetable/versions/:id'), () =>
        problem({ status: 409, detail: 'Видалити можна лише чернетку: версія «Осінь» вже опублікована.' }),
      ),
    );
    const user = userEvent.setup();
    renderWithProviders(<TimetablePage />, { route: '/admin/timetable?q=4КІ3' });
    await screen.findByRole('grid', { name: /4КІ3/ }, LONG);
    await user.click(screen.getByRole('button', { name: 'Ще дії' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Видалити чернетку' }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Видалити чернетку' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('версія «Осінь» вже опублікована');
  });

  it('список версій показує, коли створено кожну: однакові назви можна розрізнити', async () => {
    const user = userEvent.setup();
    renderWithProviders(<TimetablePage />, { route: '/admin/timetable?q=4КІ3' });
    await user.click(await screen.findByRole('combobox', { name: 'Версія розкладу' }, LONG));
    expect(await screen.findByRole('option', { name: /Чернетка: рівні дні 4КІ1/ })).toHaveTextContent('створено 02.11.2026, 10:15');
  });

  it('«Порожня версія» з меню — фокус у назві', async () => {
    const user = userEvent.setup();
    renderWithProviders(<TimetablePage />, { route: '/admin/timetable?q=4КІ3' });
    await screen.findByRole('grid', { name: /4КІ3/ }, LONG);
    await user.click(screen.getByRole('button', { name: 'Ще дії' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Порожня версія' }));
    await waitFor(() => expect(screen.getByRole('textbox', { name: /Назва/ })).toHaveFocus());
  });

  it('N підставляє єдину показану групу; про непризначених викладача й аудиторію сказано, а не «вільні»', async () => {
    const user = userEvent.setup();
    renderWithProviders(<TimetablePage />, { route: '/admin/timetable?q=4КІ3' });
    await screen.findByRole('grid', { name: /4КІ3/ }, LONG);
    await user.keyboard('n');
    const dialog = await screen.findByRole('dialog', { name: 'Додати пару' });
    expect(within(dialog).getByRole('combobox', { name: /Група/ })).toHaveTextContent('4КІ3');
    await user.click(within(dialog).getByRole('radio', { name: 'Пт' }));
    await user.click(within(dialog).getByRole('combobox', { name: 'Пара' }));
    await user.click(await screen.findByRole('option', { name: '4 пара' }));
    const status = within(dialog).getByRole('status');
    await waitFor(() => expect(status).toHaveTextContent('Слот вільний для групи'));
    expect(status).not.toHaveTextContent('для групи,');
    expect(status).toHaveTextContent('Викладача й аудиторію не призначено');
    // онлайн-парі аудиторія не потрібна
    await user.click(within(dialog).getByRole('switch', { name: 'Онлайн' }));
    expect(status).toHaveTextContent('Викладача не призначено');
  });

  it('N з вибраною парою серед багатьох груп — група цієї пари', async () => {
    const user = userEvent.setup();
    renderWithProviders(<TimetablePage />, { route: '/admin/timetable?q=4КІ' });
    const grid = await screen.findByRole('grid', { name: /4КІ2/ }, LONG);
    await user.click(within(grid).getAllByRole('button', { name: /4КІ2/ })[0] as HTMLElement);
    await user.keyboard('n');
    const dialog = await screen.findByRole('dialog', { name: 'Додати пару' });
    expect(within(dialog).getByRole('combobox', { name: /Група/ })).toHaveTextContent('4КІ2');
  });

  it('накладка двох пар групи — один конфлікт у заголовку групи, як і в панелі', async () => {
    const [first, second] = TEMPLATE_LESSONS.filter((lesson) => lesson.group.code === '4КІ3');
    server.use(
      http.get(apiPath('/admin/timetable/versions/:id/conflicts'), () =>
        HttpResponse.json({
          hard: [{ type: 'GROUP', kind: 'GROUP', severity: 'HARD', message: 'Накладка', lessonIds: [first?.id, second?.id], weekday: 1, pair: 1 }],
          soft: [],
        }),
      ),
    );
    renderWithProviders(<TimetablePage />, { route: `/admin/timetable?q=4КІ3&version=${PUBLISHED_VERSION_ID}` });
    const heading = await screen.findByRole('heading', { name: /4КІ3/ }, LONG);
    await waitFor(() => expect(heading.closest('header')).toHaveTextContent(/1\sконфлікт$/));
  });

  it('збій сервера — пояснення і «Спробувати ще раз», а не порожня сторінка', async () => {
    server.use(http.get(apiPath('/admin/timetable/versions'), () => problem({ status: 503 })));
    renderWithProviders(<TimetablePage />, { route: '/admin/timetable' });
    expect(await screen.findByText(/Версії розкладу не завантажено/, undefined, LONG)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Спробувати ще раз' })).toBeInTheDocument();
  });
});

/** Порожня база (перший запуск) або проміжок, коли жоден семестр не активний: meta приходить без семестру. */
function withoutSemester() {
  server.use(
    http.get(apiPath('/public/meta'), () =>
      HttpResponse.json({ ...publicMetaNow(), semester: null, weekNumber: null, parity: null, studyDay: false }),
    ),
  );
}

describe('Без семестру', () => {
  it.each([
    ['Базовий розклад', <TimetablePage key="t" />, '/admin/timetable'],
    ['Генератор розкладу', <GenerationPage key="g" />, '/admin/generation'],
    ['Розпорядження', <OrdersPage key="o" />, '/admin/orders'],
  ])('%s веде до календаря, а не вантажиться без кінця', async (_name, page, route) => {
    withoutSemester();
    renderWithProviders(page, { route });
    expect(await screen.findByText('Активного семестру ще немає.', undefined, LONG)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'До календаря' })).toHaveAttribute('href', '/admin/calendar');
    expect(screen.queryByText(/Завантажуємо/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Запустити генерацію' })).not.toBeInTheDocument();
  });
});

describe('Генератор розкладу', () => {
  it('без запусків показує, що буде «Було», і не дає запустити «окремі курси» без курсу', async () => {
    const user = userEvent.setup();
    renderWithProviders(<GenerationPage />, { route: '/admin/generation' });
    expect(await screen.findByRole('heading', { name: 'Розклад I семестру 2026/2027' }, LONG)).toBeInTheDocument();
    expect(screen.getByText(/Нова чернетка не змінить опублікований розклад/)).toBeVisible();
    await user.click(screen.getByRole('radio', { name: 'Окремі курси' }));
    await user.click(screen.getByRole('button', { name: 'Запустити генерацію' }));
    expect(screen.getByText('Оберіть хоча б один курс')).toBeInTheDocument();
  });

  it('shows the semester load instead of the published metrics when starting from scratch', async () => {
    const user = userEvent.setup();
    renderWithProviders(<GenerationPage />, { route: '/admin/generation' });
    const baseline = await screen.findByRole('link', { name: 'Відкрити розклад' }, LONG);
    expect(baseline).toHaveAttribute('href', expect.stringMatching(/^\/admin\/timetable\?version=.+/));
    expect(screen.getByText('Максимум пар на день')).toBeVisible();
    await user.click(screen.getByRole('combobox', { name: 'Базова версія' }));
    await user.click(await screen.findByRole('option', { name: /Без базової/ }));
    expect(baseline).not.toBeInTheDocument();
    expect(screen.queryByText('Максимум пар на день')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Переглянути навантаження' })).toHaveAttribute('href', '/admin/load');
  });

  it('запуск — наприкінці панелі «Параметри»; правила — пріоритетами з типовими рівнями core', async () => {
    const user = userEvent.setup();
    renderWithProviders(<GenerationPage />, { route: '/admin/generation' });
    const panel = (await screen.findByRole('heading', { name: 'Параметри' }, LONG)).closest('section');
    expect(panel).not.toBeNull();
    expect(within(panel as HTMLElement).getByRole('button', { name: 'Запустити генерацію' })).toBeInTheDocument();
    expect(screen.queryByRole('slider')).not.toBeInTheDocument();
    expect(screen.getByText('Пріоритети').closest('details')).not.toHaveAttribute('open');
    await user.click(screen.getByText('Пріоритети'));
    // лише компроміси: 8 пріоритетів; 4-та пара зміни типово вимкнена, вікна викладачів — «Важливо» (власник)
    expect(within(panel as HTMLElement).getAllByRole('combobox').filter((box) => box.closest('[data-rule]'))).toHaveLength(8);
    expect(screen.getByRole('combobox', { name: '4-та пара зміни' })).toHaveTextContent('Не враховувати');
    expect(screen.getByRole('combobox', { name: 'Вікна викладачів' })).toHaveTextContent('Важливо');
    // підтверджені правила коледжу — не вибір: їх немає серед пріоритетів, вони в списку «Діє завжди»
    for (const name of ['Вікна груп', 'Підгрупи разом', 'Спортзал — як у базовій версії', 'Очікування між змінами', 'Рівномірні дні']) {
      expect(screen.queryByRole('combobox', { name })).not.toBeInTheDocument();
    }
    await user.click(screen.getByText('Правила коледжу'));
    const always = screen.getByRole('list', { name: 'Діє завжди' });
    // власник, 15.11.2026: вікна — викладачам, не групам; пʼятниця — з числом із налаштувань (у моку типові 3)
    expect(within(always).getByText(/Група не чекає між парами: якщо без вікна не обійтися, воно буде у викладача/)).toBeInTheDocument();
    expect(await within(always).findByText(/Пʼятниця розвантажена: у групи не більше 3 пар/)).toBeInTheDocument();
    expect(within(always).getByText(/Підгрупи однієї дисципліни займаються одночасно/)).toBeInTheDocument();
    expect(within(always).getByText(/Фізкультура — у спортзалі чи на спортмайданчику/)).toBeInTheDocument();
    expect(within(always).getByText(/заради однієї пари/)).toBeInTheDocument();
    // чесна підказка: 4-ту пару зміни коледж вважає звичайною
    expect(screen.getAllByText(/коледж вважає її звичайною, тому типово вимкнено/).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Типові пріоритети' })).not.toBeInTheDocument();
    // ліміту часу немає: генерація зупиняється сама
    expect(screen.queryByText('Ліміт часу')).not.toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: 'Ліміт часу' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Для всього коледжу краще 5 хв/)).not.toBeInTheDocument();
  });

  it('422 «навантаження не вміщується» — список проблем під формою (B9)', async () => {
    const user = userEvent.setup();
    server.use(
      http.post(apiPath('/admin/generation/jobs'), () =>
        problem({
          status: 422,
          slug: 'business-rule',
          title: 'Порушено правило',
          code: 'GENERATION_LOAD_EXCEEDS_SLOTS',
          detail: 'Навантаження не вміщується в сітку занять (1).',
          extensions: {
            problems: [
              { kind: 'GROUP', id: 'g', label: '2ТК', requiredPairs: 20.5, availablePairs: 19, message: 'Група 2ТК: 20,5 пари на тиждень, а в її зміні 19 слотів.' },
            ],
          },
        }),
      ),
    );
    renderWithProviders(<GenerationPage />, { route: '/admin/generation' });
    await user.click(await screen.findByRole('button', { name: 'Запустити генерацію' }, LONG));
    const alert = await screen.findByRole('alert', { name: 'Навантаження не вміщується в сітку занять' }, LONG);
    expect(within(alert).getByText('Група 2ТК: 20,5 пари на тиждень, а в її зміні 19 слотів.')).toBeInTheDocument();
  });

  it('стара задача без нових полів відкривається; SOLVED з hard < 0 — «Готово з конфліктами» (B6, genfix §5)', async () => {
    const old: GenerationJobDto = {
      id: 'old-job',
      semesterId: 'any',
      status: 'SOLVED',
      createdAt: '2026-11-11T10:00:00Z',
      startedAt: '2026-11-11T10:00:00Z',
      finishedAt: '2026-11-11T10:10:00Z',
      bestScore: '-1hard/-2089soft',
      progress: [
        { t: 0, hard: -34, soft: -9000 },
        { t: 594, hard: -1, soft: -2089 },
      ],
      resultVersionId: null,
      baseVersionId: null,
      timeLimitSeconds: 600,
      analysis: [{ constraint: 'Чисельник і знаменник в одному слоті (бонус)', matchCount: 12, score: '0hard/120soft' }],
      metricsBefore: null,
      metricsAfter: { groupWindows: 1, teacherWindows: 123, brokenDays: 22, latePairs: 377, maxPairsPerDay: 4, perGroup: [] },
      error: null,
      requestedBy: null,
    };
    server.use(
      http.get(apiPath('/admin/generation/jobs'), () => HttpResponse.json([old])),
      http.get(apiPath('/admin/generation/jobs/:id'), () => HttpResponse.json(old)),
    );
    renderWithProviders(<GenerationPage />, { route: '/admin/generation' });
    expect(await screen.findByText('Готово з конфліктами', undefined, LONG)).toBeInTheDocument();
    expect(screen.getByText('З конфліктами')).toBeInTheDocument();
    expect(screen.getByText('Параметри цього запуску невідомі: сервер їх не зберіг.')).toBeInTheDocument();
    // стара задача без причини зупинки: лише ліміт, з яким її запускали
    expect(screen.getByText(/^Запуск зі старим фіксованим лімітом 10\sхв\.$/)).toBeInTheDocument();
    expect(screen.getByText(/^10\sхв · ліміт 10\sхв/)).toBeInTheDocument();
    // без бази «Було» не вигадується з першої точки прогресу (34)
    const table = screen.getByRole('table', { name: 'Що вийшло' });
    expect(within(table).getByRole('row', { name: /Жорсткі порушення\s*за правилами генератора\s*1$/ })).toBeInTheDocument();
    // бонус — не «що лишилось»
    expect(screen.getByRole('heading', { name: 'Що вдалося' })).toBeInTheDocument();
    // готовий результат — перед формою параметрів (на телефоні він інакше під усією формою)
    const result = document.querySelector('[data-generation-result]');
    const form = document.querySelector('[data-generation-form]');
    expect(result && form && result.compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('запуск показує задачу в черзі, а потім хід розвʼязання і що вона зупиниться сама', async () => {
    const user = userEvent.setup();
    renderWithProviders(<GenerationPage />, { route: '/admin/generation' });
    await user.click(await screen.findByRole('button', { name: 'Запустити генерацію' }, LONG));
    expect((await screen.findAllByText(/^(У черзі|Розвʼязується)$/, undefined, LONG)).length).toBeGreaterThan(0);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Запустити генерацію' })).toBeDisabled());
    // кнопка зʼявляється, коли панель перемкнеться на нову задачу (до того видно попередній результат)
    expect(await screen.findByRole('button', { name: /^(Скасувати|Зупинити)$/ }, LONG)).toBeInTheDocument();
    expect(await screen.findByText(AUTO_STOP_SENTENCE, undefined, LONG)).toBeInTheDocument();
    expect(screen.getByText(/^Минуло /)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Зупинити' })).toBeInTheDocument();
    // поки задача йде, хід розвʼязання і «Зупинити» — перед заблокованою формою (на телефоні інакше під нею)
    const result = document.querySelector('[data-generation-result]');
    const form = document.querySelector('[data-generation-form]');
    expect(result && form && result.compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('«Зупинити» — панель чекає найкращий варіант, а потім показує чернетку й причину', async () => {
    const user = userEvent.setup();
    renderWithProviders(<GenerationPage />, { route: '/admin/generation' });
    const info = vi.spyOn(notify, 'info');
    await user.click(await screen.findByRole('button', { name: 'Запустити генерацію' }, LONG));
    await user.click(await screen.findByRole('button', { name: 'Зупинити' }, LONG));
    expect(await screen.findByText('Зупинено вручну — збережено найкращий варіант на той момент.', undefined, LONG)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Відкрити чернетку' })).toBeInTheDocument();
    // заголовок картки — «Зупинено» (мок зупиняється й з конфліктами), а не «Готово» поруч із «Зупинено вручну»
    expect(screen.getByText(/^Зупинено( з конфліктами)?$/)).toBeInTheDocument();
    expect(screen.queryByText(/^Готово/)).not.toBeInTheDocument();
    // історія оновлюється своїм опитуванням — чекаємо й на неї (рядки історії перевіряє JobHistory.test)
    await waitFor(() => expect(screen.queryByText(/^(Іде|У черзі)$/)).not.toBeInTheDocument(), LONG);
    // «запущено» і «зупиняємо» — одне сповіщення задачі (той самий id), а не стос
    const started = info.mock.calls.find(([title]) => title === 'Генерацію запущено');
    const stopping = info.mock.calls.find(([title]) => title === 'Зупиняємо генерацію');
    expect(started?.[1]?.id).toMatch(/^generation-job-/);
    expect(stopping?.[1]?.id).toBe(started?.[1]?.id);
  });
});
