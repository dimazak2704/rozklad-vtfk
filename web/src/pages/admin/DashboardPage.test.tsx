/**
 * «Сьогодні», коли панель сервера (/admin/dashboard) не прийшла, а пари відсутніх — так: головний список пар
 * лишається на місці під рядком помилки, а не порожньою рамкою.
 */
import { onlineManager } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import type { BellsDto, DashboardDto, GroupRef, ScheduleDto, TeacherRef } from '@/api/types';
import { DISCIPLINES } from '@/mocks/fixtures';
import { createChange } from '@/mocks/handlers/admin-daily/change-commands';
import { draftFor, publishOrder } from '@/mocks/handlers/admin-daily/order-commands';
import { affectedLessons } from '@/mocks/handlers/admin-daily/rules';
import { world } from '@/mocks/handlers/admin-daily/state';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { resetMockStores } from '@/mocks/store';
import { useWorkingDateStore } from '@/stores/date';
import { renderWithProviders } from '@/test/render';
import DashboardPage from './DashboardPage';

const WAIT = { timeout: 10_000 };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-09T08:05:00Z'));
  resetMockStores();
  useWorkingDateStore.getState().setDate(null);
});
afterEach(() => {
  act(() => onlineManager.setOnline(true));
  vi.useRealTimers();
});

describe('«Сьогодні»: панель сервера не завантажилась', () => {
  it('пари, що потребують рішення, видно під рядком помилки', { timeout: 20_000 }, async () => {
    server.use(http.get(apiPath('/admin/dashboard'), () => problem({ status: 503, detail: 'Панель недоступна' })));
    renderWithProviders(<DashboardPage />, { route: '/admin?date=2026-11-09' });

    expect(await screen.findByText(/Спробувати ще раз/, undefined, WAIT)).toBeInTheDocument();
    const needs = screen.getByRole('heading', { name: 'Потребують уваги' }).closest('section');
    if (!needs) throw new Error('Немає розділу «Потребують уваги»');
    // та сама пара, що й без збою: 3Ф, 4 пара Крисак — з посиланням саме на неї
    const row = await within(needs).findByRole('link', { name: /3Ф · Ін\.мова/ }, WAIT);
    expect(row).toHaveAttribute('href', expect.stringContaining('lesson='));
    expect(within(needs).getAllByRole('link').length).toBeGreaterThanOrEqual(5);
  });
});

describe('«Сьогодні»: рішень більше не потрібно', () => {
  const WEDNESDAY = '2026-11-11';
  /** 09:52 за Києвом того дня, який «сьогодні» в цих тестах. */
  const TODAY = '2026-11-09T07:52:00Z';
  const needs = async () => {
    const section = (await screen.findByRole('heading', { name: 'Потребують уваги' }, WAIT)).closest('section');
    if (!section) throw new Error('Немає розділу «Потребують уваги»');
    return within(section);
  };

  it('усе вирішено й опубліковано: про пари каже підзаголовок, про розпорядження — розділ, без повтору', { timeout: 20_000 }, async () => {
    const now = new Date();
    for (const absence of world().absences.values()) {
      for (const { date, lesson } of affectedLessons(world(), absence).filter((item) => item.date === WEDNESDAY)) {
        createChange(
          { kind: 'CANCEL', date, pairFrom: lesson.pair, groupId: lesson.group.id, originalLessonId: lesson.id, reasonCode: 'ABSENT', absenceId: absence.id, acceptWarnings: true },
          now,
        );
      }
    }
    const { number } = publishOrder(draftFor(WEDNESDAY, now).id, now);
    renderWithProviders(<DashboardPage />, { route: `/admin?date=${WEDNESDAY}` });

    const section = await needs();
    expect(await section.findByText(new RegExp(`^Розпорядження №${number} опубліковане о `), undefined, WAIT)).toBeInTheDocument();
    expect(screen.getAllByText(/ус[іе] пари вирішено/i)).toHaveLength(1);
  });

  it.each([
    ['виправили того самого дня — лише час', TODAY, '2026-11-09T08:01:00Z', /^Розпорядження №40 опубліковане о 09:52, виправлене о 10:01\.$/],
    ['виправили іншого дня — з датою', TODAY, '2026-11-10T06:10:00Z', /^Розпорядження №40 опубліковане о 09:52, виправлене 10\.11 о 08:10\.$/],
    ['не виправляли', TODAY, null, /^Розпорядження №40 опубліковане о 09:52\.$/],
    ['старіший сервер поля не надсилає', TODAY, undefined, /^Розпорядження №40 опубліковане о 09:52\.$/],
    ['опублікували ще вчора — з датою', '2026-11-08T17:22:00Z', '2026-11-08T17:25:00Z', /^Розпорядження №40 опубліковане 08\.11 о 19:22, виправлене о 19:25\.$/],
  ])('рядок про розпорядження: %s', { timeout: 20_000 }, async (_, publishedAt, correctedAt, line) => {
    const order = { id: 'o-40', number: 40, date: WEDNESDAY, kind: 'ORDER', status: 'PUBLISHED', itemCount: 1, publishedAt, imported: false, correctedAt };
    const decided = { changeId: 'c-1', status: 'APPLIED', kind: 'CANCEL' };
    server.use(
      http.get(apiPath('/admin/orders'), () => HttpResponse.json({ items: [order], page: 0, size: 20, total: 1 })),
      http.get(apiPath('/admin/absences/:id/affected'), ({ params }) => {
        const absence = world().absences.get(String(params.id));
        const items = absence ? affectedLessons(world(), absence).filter((item) => item.date === WEDNESDAY) : [];
        return HttpResponse.json(items.map((item) => ({ ...item, decision: decided })));
      }),
    );
    renderWithProviders(<DashboardPage />, { route: `/admin?date=${WEDNESDAY}` });
    expect(await (await needs()).findByText(line, undefined, WAIT)).toBeInTheDocument();
  });

  it('у відсутнього немає пар цього дня: не радимо публікувати розпорядження, у якому нічого немає', { timeout: 20_000 }, async () => {
    server.use(
      http.get(apiPath('/admin/absences/:id/affected'), () => HttpResponse.json([])),
      http.get(apiPath('/admin/dashboard'), () =>
        HttpResponse.json({
          date: WEDNESDAY,
          parity: 'NUMERATOR',
          absences: 1,
          uncoveredLessons: 0,
          undecidedLessons: 0,
          pending: 0,
          confirmed: 0,
          declined: 0,
          orderDraft: null,
          generation: null,
          aiSpendToday: null,
          alerts: [],
        } satisfies DashboardDto),
      ),
    );
    renderWithProviders(<DashboardPage />, { route: `/admin?date=${WEDNESDAY}` });

    const section = await needs();
    expect(await section.findByText('У відсутніх викладачів цього дня немає пар — замін не потрібно.', undefined, WAIT)).toBeInTheDocument();
    expect(section.queryByText(/опублікувати/)).not.toBeInTheDocument();
  });
});

describe('«Сьогодні»: дані про відсутніх завантажились не всі', () => {
  const DAY = '2026-11-09';
  const CALM = /замін не потрібно|рішень не потрібно|вирішено|Рішення є для всіх пар|опубліковане о/i;
  const UNKNOWN = 'Поки невідомо, чи потрібні заміни: не всі дані завантажилися.';

  /** Панель сервера на місці, але сповіщень не дала: спокійне речення мала б підказати сторінка. */
  const quietDashboard = () =>
    server.use(
      http.get(apiPath('/admin/dashboard'), ({ request }) =>
        HttpResponse.json({
          date: new URL(request.url).searchParams.get('date') ?? DAY,
          parity: 'NUMERATOR',
          absences: 2,
          uncoveredLessons: 0,
          undecidedLessons: 0,
          pending: 3,
          confirmed: 0,
          declined: 0,
          orderDraft: null,
          generation: null,
          aiSpendToday: null,
          alerts: [],
        } satisfies DashboardDto),
      ),
      http.get(apiPath('/admin/changes'), () => HttpResponse.json([])),
    );
  /** Пари одного викладача: усі вже вирішено. */
  const decidedPairs = (id: string) => {
    const absence = world().absences.get(id);
    return (absence ? affectedLessons(world(), absence) : [])
      .filter((item) => item.date === DAY)
      .map((item) => ({ ...item, decision: { changeId: 'c-1', status: 'APPLIED', kind: 'CANCEL' } }));
  };
  const failure = () => problem({ status: 503 });

  async function expectNothingCalm() {
    expect(await screen.findByText(/Спробувати ще раз/, undefined, WAIT)).toBeInTheDocument();
    const section = screen.getByRole('heading', { name: 'Потребують уваги' }).closest('section');
    if (!section) throw new Error('Немає розділу «Потребують уваги»');
    expect(await within(section).findByText(UNKNOWN, undefined, WAIT)).toBeInTheDocument();
    expect(screen.queryByText(CALM)).not.toBeInTheDocument();
    expect(screen.queryByRole('progressbar', { name: 'Вирішено пар' })).not.toBeInTheDocument();
  }

  it('впали самі відсутності', { timeout: 20_000 }, async () => {
    quietDashboard();
    server.use(http.get(apiPath('/admin/absences'), failure));
    renderWithProviders(<DashboardPage />, { route: `/admin?date=${DAY}` });
    await expectNothingCalm();
  });

  it('впали пари всіх відсутніх', { timeout: 20_000 }, async () => {
    quietDashboard();
    server.use(http.get(apiPath('/admin/absences/:id/affected'), failure));
    renderWithProviders(<DashboardPage />, { route: `/admin?date=${DAY}` });
    await expectNothingCalm();
  });

  it('впали пари одного з відсутніх, а решту вирішено: ні «Усі пари вирішено», ні числа', { timeout: 20_000 }, async () => {
    quietDashboard();
    const [lost] = [...world().absences.keys()];
    server.use(
      http.get(apiPath('/admin/absences/:id/affected'), ({ params }) =>
        params.id === lost ? failure() : HttpResponse.json(decidedPairs(String(params.id))),
      ),
    );
    renderWithProviders(<DashboardPage />, { route: `/admin?date=${DAY}` });
    await expectNothingCalm();
  });

  it('пари одного з відсутніх ще в дорозі: силует, а не спокійне речення', { timeout: 20_000 }, async () => {
    quietDashboard();
    const [slow] = [...world().absences.keys()];
    let answer = () => {};
    const gate = new Promise<void>((resolve) => {
      answer = resolve;
    });
    let others = 0;
    server.use(
      http.get(apiPath('/admin/absences/:id/affected'), async ({ params }) => {
        if (params.id === slow) await gate;
        else others += 1;
        return HttpResponse.json(decidedPairs(String(params.id)));
      }),
    );
    renderWithProviders(<DashboardPage />, { route: `/admin?date=${DAY}` });
    await waitFor(() => expect(others).toBeGreaterThan(0), WAIT);
    await act(() => new Promise((resolve) => setTimeout(resolve, 150)));
    expect(screen.queryByText(CALM)).not.toBeInTheDocument();
    expect(screen.getByText('Завантажуємо, що потребує рішення…')).toBeInTheDocument();
    answer();
    expect(await screen.findByText('Нових рішень не потрібно.', undefined, WAIT)).toBeInTheDocument();
    expect(screen.getByText('Усі пари вирішено')).toBeInTheDocument();
  });

  it('пари одного з відсутніх ще в дорозі, а в решти є пари без рішення: список зʼявляється цілим', { timeout: 20_000 }, async () => {
    const [slow] = [...world().absences.keys()];
    let answer = () => {};
    const gate = new Promise<void>((resolve) => {
      answer = resolve;
    });
    let others = 0;
    server.use(
      http.get(apiPath('/admin/absences/:id/affected'), async ({ params }) => {
        if (params.id === slow) await gate;
        else others += 1;
        const absence = world().absences.get(String(params.id));
        return HttpResponse.json(absence ? affectedLessons(world(), absence) : []);
      }),
    );
    renderWithProviders(<DashboardPage />, { route: `/admin?date=${DAY}` });
    await waitFor(() => expect(others).toBeGreaterThan(0), WAIT);
    const section = screen.getByRole('heading', { name: 'Потребують уваги' }).closest('section')!;
    // кожен стан списку, що бачить людина: рядок не має ні зникати, ні пересуватися вниз
    const seen = new Set<string>();
    const observer = new MutationObserver(() => {
      const rows = within(section).queryAllByRole('link').filter((row) => row.getAttribute('href')?.includes('lesson='));
      if (rows.length > 0) seen.add(rows.map((row) => row.getAttribute('href')).join(' '));
    });
    observer.observe(section, { childList: true, subtree: true, attributes: true });
    await act(() => new Promise((resolve) => setTimeout(resolve, 150)));
    expect(within(section).getByText('Завантажуємо, що потребує рішення…')).toBeInTheDocument();
    expect(within(section).queryByRole('link', { name: /пара/ })).not.toBeInTheDocument();
    answer();
    expect(await within(section).findByRole('link', { name: /3Ф · Ін\.мова/ }, WAIT)).toBeInTheDocument();
    await act(() => new Promise((resolve) => setTimeout(resolve, 150)));
    observer.disconnect();
    expect(seen.size).toBe(1);
  });

  it('стрічка подій теж зʼявляється цілою: розпорядження ще в дорозі — силует, а не події, які за мить підміняться', { timeout: 20_000 }, async () => {
    let answer = () => {};
    const gate = new Promise<void>((resolve) => {
      answer = resolve;
    });
    let asked = 0;
    server.use(
      http.get(apiPath('/admin/orders'), async () => {
        asked += 1;
        await gate;
        return problem({ status: 503 });
      }),
    );
    renderWithProviders(<DashboardPage />, { route: `/admin?date=${DAY}` });
    await waitFor(() => expect(asked).toBeGreaterThan(0), WAIT);
    expect(await screen.findByRole('link', { name: /3Ф · Ін\.мова/ }, WAIT)).toBeInTheDocument();
    expect(screen.getByText('Завантажуємо події…')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Останні дії' })).not.toBeInTheDocument();
    // не прийшли самі розпорядження — решту подій усе одно видно
    answer();
    expect(await screen.findByRole('list', { name: 'Останні дії' }, WAIT)).toBeInTheDocument();
  });

  it('сповіщення сервера лишаються, хоч пари й не завантажились', { timeout: 20_000 }, async () => {
    server.use(http.get(apiPath('/admin/absences/:id/affected'), failure));
    renderWithProviders(<DashboardPage />, { route: `/admin?date=${DAY}` });
    expect(await screen.findByRole('link', { name: /4 пари без викладача через відсутність/ }, WAIT)).toBeInTheDocument();
    expect(screen.queryByText(UNKNOWN)).not.toBeInTheDocument();
  });
});

describe('«Сьогодні»: підтверджені зміни, а «Розпорядження» на цю дату ще не відкривали (чернетки немає)', () => {
  const day = (date: string, patch: Partial<DashboardDto>): DashboardDto => ({
    date,
    parity: 'NUMERATOR',
    absences: 1,
    uncoveredLessons: 0,
    undecidedLessons: 0,
    pending: 0,
    confirmed: 0,
    declined: 0,
    orderDraft: null,
    generation: null,
    aiSpendToday: null,
    alerts: [],
    ...patch,
  });
  const dashboards = (patches: Record<string, Partial<DashboardDto>>) =>
    server.use(
      http.get(apiPath('/admin/dashboard'), ({ request }) => {
        const date = new URL(request.url).searchParams.get('date') ?? '';
        return HttpResponse.json(day(date, patches[date] ?? {}));
      }),
    );

  it('завтра: розпорядження ще не опубліковане', { timeout: 20_000 }, async () => {
    dashboards({ '2026-11-10': { absences: 2, confirmed: 2 } });
    renderWithProviders(<DashboardPage />, { route: '/admin?date=2026-11-09' });
    expect(await screen.findByText('На завтра усі пари вже вирішено, розпорядження ще не опубліковане.', undefined, WAIT)).toBeInTheDocument();
  });

  it('сам день: рішень не чекають, тож посилання веде до розпорядження', { timeout: 20_000 }, async () => {
    dashboards({ '2026-11-11': { confirmed: 2 } });
    server.use(http.get(apiPath('/admin/absences/:id/affected'), () => HttpResponse.json([])));
    renderWithProviders(<DashboardPage />, { route: '/admin?date=2026-11-11' });
    expect(await screen.findByRole('link', { name: 'До розпорядження' }, WAIT)).toHaveAttribute('href', '/admin/orders?date=2026-11-11');
  });

  it('вихідний за два тижні: «На понеділок», а «Завтра» — лише про справжнє завтра', { timeout: 20_000 }, async () => {
    dashboards({ '2026-11-23': { uncoveredLessons: 3 } });
    renderWithProviders(<DashboardPage />, { route: '/admin?date=2026-11-22' });
    expect(await screen.findByText('На понеділок 3 пари без заміни.', undefined, WAIT)).toBeInTheDocument();
    expect(screen.queryByText(/^Завтра/)).not.toBeInTheDocument();
  });

  it('сьогодні неділя: понеділок — справді завтра', { timeout: 20_000 }, async () => {
    vi.setSystemTime(new Date('2026-11-22T08:05:00Z'));
    dashboards({ '2026-11-23': { uncoveredLessons: 3 } });
    renderWithProviders(<DashboardPage />, { route: '/admin?date=2026-11-22' });
    expect(await screen.findByText('Завтра 3 пари без заміни.', undefined, WAIT)).toBeInTheDocument();
  });
});

describe('«Сьогодні»: стан дня', () => {
  const bells = (patch: Partial<BellsDto>) =>
    server.use(
      http.get(apiPath('/public/bells'), () =>
        HttpResponse.json({
          profile: { id: 'p-1', name: '2 зміни, 60 хв' },
          date: '2026-11-09',
          weekday: 1,
          studyDay: true,
          slots: [
            { pair: 1, startsAt: '08:30', endsAt: '09:30' },
            { pair: 2, startsAt: '09:40', endsAt: '10:40' },
          ],
          profiles: null,
          ...patch,
        } satisfies BellsDto),
      ),
    );

  it('будній день без занять (канікули, свято): «занять немає», а не «Зараз 2 пара»', async () => {
    bells({ studyDay: false });
    renderWithProviders(<DashboardPage />, { route: '/admin?date=2026-11-09' });
    expect(await screen.findByText('Сьогодні занять немає.', undefined, WAIT)).toBeInTheDocument();
    expect(screen.queryByText(/^Зараз/)).not.toBeInTheDocument();
  });

  it('навчальний день: поточна пара', async () => {
    bells({});
    renderWithProviders(<DashboardPage />, { route: '/admin?date=2026-11-09' });
    expect((await screen.findAllByText(/^Зараз 2\sпара/, undefined, WAIT)).length).toBeGreaterThan(0);
    expect(screen.queryByText('Сьогодні занять немає.')).not.toBeInTheDocument();
  });
});

describe('«Сьогодні»: окрема зміна чекає відповіді', () => {
  const DAY = '2026-11-12';

  it('відсутніх немає, а додаткова пара чекає: не «замін не потрібно», а рядок з посиланням саме на неї', { timeout: 20_000 }, async () => {
    const teacher = (await api.get<TeacherRef[]>('/public/teachers')).find((t) => t.shortName.startsWith('Алексєєнко'));
    const group = (await api.get<GroupRef[]>('/public/groups')).find((g) => g.code === '1ЕА1');
    const extra = createChange(
      { kind: 'ADDITIONAL', date: DAY, pairFrom: 6, pairTo: 6, groupId: group?.id, newTeacherId: teacher?.id, newDisciplineId: DISCIPLINES[0]?.id, reasonCode: 'OTHER', reasonText: 'Додаткова пара' },
      new Date(),
    );
    renderWithProviders(<DashboardPage />, { route: `/admin?date=${DAY}` });
    expect(await screen.findByRole('link', { name: /^Чекає відповіді: Алексєєнко.*1ЕА1, 6\sпара/ }, WAIT)).toHaveAttribute(
      'href',
      `/admin/changes?date=${DAY}&change=${extra.id}`,
    );
    expect(screen.getByRole('progressbar', { name: 'Вирішено пар' })).toHaveAttribute('aria-valuemax', '1');
    expect(screen.getByRole('progressbar', { name: 'Вирішено пар' })).toHaveAttribute('aria-valuenow', '0');
    expect(screen.queryByText(/замін не потрібно/)).not.toBeInTheDocument();
    expect(screen.queryByText('Усі пари вирішено')).not.toBeInTheDocument();
  });
});

describe('«Сьогодні»: показане не зникає, поки їде нове', () => {
  const LESSON = { name: /3Ф · Ін\.мова/ };
  const LOADING = 'Завантажуємо, що потребує рішення…';
  const held = () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    return { gate, release };
  };
  /** Нову відсутність додали деінде; її пари чекають `gate`, решта відповідає одразу. */
  const reportSlowly = async (gate: Promise<void>) => {
    const known = new Set(world().absences.keys());
    const away = new Set([...world().absences.values()].map((absence) => absence.teacher.id));
    const lesson = (await api.get<ScheduleDto>(`/public/schedule/group/${(await groupByCode('4КІ1')).id}?from=2026-11-09&to=2026-11-09`)).days[0]!.lessons.find(
      (l) => l.kind !== 'CANCELLED' && l.teacher && !away.has(l.teacher.id),
    )!;
    await api.post('/admin/absences', { teacherId: lesson.teacher!.id, dateFrom: '2026-11-09', dateTo: '2026-11-09', pairs: null, reasonCategory: 'SICK_LEAVE', comment: null });
    let asked = 0;
    server.use(
      http.get(apiPath('/admin/absences/:id/affected'), async ({ params }) => {
        if (!known.has(String(params.id))) {
          asked += 1;
          await gate;
        }
        const absence = world().absences.get(String(params.id));
        return HttpResponse.json(absence ? affectedLessons(world(), absence) : []);
      }),
    );
    return { asked: () => asked };
  };
  const groupByCode = async (code: string) => (await api.get<GroupRef[]>('/public/groups')).find((g) => g.code === code)!;

  it('наживо додали відсутнього: рядки, число, посилання й стрічка лишаються, фокус теж', { timeout: 20_000 }, async () => {
    const { queryClient } = renderWithProviders(<DashboardPage />, { route: '/admin?date=2026-11-09' });
    const row = await screen.findByRole('link', LESSON, WAIT);
    const feed = await screen.findByRole('list', { name: 'Останні дії' }, WAIT);
    row.focus();
    const { gate, release } = held();
    const slow = await reportSlowly(gate);
    await act(() => queryClient.invalidateQueries());
    await waitFor(() => expect(slow.asked()).toBeGreaterThan(0), WAIT);
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(row).toBeInTheDocument();
    expect(row).toHaveFocus();
    expect(feed).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Вирішено пар' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Усі заміни' })).toBeInTheDocument();
    expect(screen.queryByText(LOADING)).not.toBeInTheDocument();
    const before = Number(screen.getByRole('progressbar', { name: 'Вирішено пар' }).getAttribute('aria-valuemax'));
    release();
    await waitFor(() => expect(Number(screen.getByRole('progressbar', { name: 'Вирішено пар' }).getAttribute('aria-valuemax'))).toBeGreaterThan(before), WAIT);
    expect(row).toHaveFocus();
  });

  it('нікого не було, і додали першого: поки їдуть його пари — силует, а не «немає пар»', { timeout: 20_000 }, async () => {
    world().absences.clear();
    world().changes.clear();
    server.use(
      http.get(apiPath('/admin/dashboard'), () =>
        HttpResponse.json({ date: '2026-11-09', parity: 'NUMERATOR', absences: 0, uncoveredLessons: 0, undecidedLessons: 0, pending: 0, confirmed: 0, declined: 0, orderDraft: null, alerts: [] }),
      ),
    );
    const { queryClient } = renderWithProviders(<DashboardPage />, { route: '/admin?date=2026-11-09' });
    expect(await screen.findByText(/ніхто не відсутній — замін не потрібно/i, undefined, WAIT)).toBeInTheDocument();
    const { gate, release } = held();
    const slow = await reportSlowly(gate);
    await act(() => queryClient.invalidateQueries());
    await waitFor(() => expect(slow.asked()).toBeGreaterThan(0), WAIT);
    expect(await screen.findByText(LOADING, undefined, WAIT)).toBeInTheDocument();
    expect(screen.queryByText(/немає пар/)).not.toBeInTheDocument();
    release();
    expect(await screen.findByRole('link', { name: /4КІ1 · / }, WAIT)).toBeInTheDocument();
  });

  it.each([
    ['панель сервера', '/admin/dashboard'],
    ['розпорядження', '/admin/orders'],
    ['відсутності', '/admin/absences'],
  ])('%s не відповідає, і питаємо ще раз: рядок помилки й решта сторінки не блимають', { timeout: 20_000 }, async (_, path) => {
    const failing = () => problem({ status: 503 });
    server.use(http.get(apiPath(path), failing));
    const { queryClient } = renderWithProviders(<DashboardPage />, { route: '/admin?date=2026-11-09' });
    const alert = await screen.findByRole('alert', undefined, WAIT);
    const lesson = path === '/admin/absences' ? null : await screen.findByRole('link', LESSON, WAIT);
    const feed = await screen.findByRole('list', { name: 'Останні дії' }, WAIT);
    const { gate, release } = held();
    let asked = 0;
    server.use(
      http.get(apiPath(path), async () => {
        asked += 1;
        await gate;
        return failing();
      }),
    );
    let refreshed = Promise.resolve();
    act(() => {
      refreshed = queryClient.invalidateQueries();
    });
    await waitFor(() => expect(asked).toBeGreaterThan(0), WAIT);
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    for (const shown of [alert, feed, ...(lesson ? [lesson] : [])]) expect(shown).toBeInTheDocument();
    expect(screen.queryByText(LOADING)).not.toBeInTheDocument();
    expect(screen.queryByText(/замін не потрібно/)).not.toBeInTheDocument();
    release();
    await act(() => refreshed);
    expect(alert).toBeInTheDocument();
  });

  /** Кожна пара дня має рішення. */
  const decideAll = (date: string) => {
    for (const absence of world().absences.values()) {
      for (const { lesson, decision } of affectedLessons(world(), absence).filter((item) => item.date === date)) {
        if (decision && decision.status !== 'DECLINED') continue;
        createChange(
          { kind: 'CANCEL', date, pairFrom: lesson.pair, groupId: lesson.group.id, originalLessonId: lesson.id, reasonCode: 'ABSENT', absenceId: absence.id, acceptWarnings: true },
          new Date(),
        );
      }
    }
    for (const [id, change] of world().changes) if (change.date === date) world().changes.set(id, { ...change, status: 'CONFIRMED' });
  };

  it('усе було вирішено, і наживо додали відсутнього: поки їдуть його пари, «Усі пари вирішено» не кажемо', { timeout: 20_000 }, async () => {
    decideAll('2026-11-09');
    const { queryClient } = renderWithProviders(<DashboardPage />, { route: '/admin?date=2026-11-09' });
    expect(await screen.findByText('Усі пари вирішено', undefined, WAIT)).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'До розпорядження' }, WAIT)).toBeInTheDocument();
    const { gate, release } = held();
    const slow = await reportSlowly(gate);
    await act(() => queryClient.invalidateQueries());
    await waitFor(() => expect(slow.asked()).toBeGreaterThan(0), WAIT);
    await waitFor(() => expect(screen.queryByText('Усі пари вирішено')).not.toBeInTheDocument(), WAIT);
    expect(screen.queryByRole('link', { name: 'До розпорядження' })).not.toBeInTheDocument();
    release();
    expect(await screen.findByRole('progressbar', { name: 'Вирішено пар' }, WAIT)).toBeInTheDocument();
  });

  it('відсутності іншого дня не відповідають: на час повтору відсутні попереднього дня не вертаються', { timeout: 20_000 }, async () => {
    renderWithProviders(<DashboardPage />, { route: '/admin' });
    await screen.findByRole('link', LESSON, WAIT);
    server.use(http.get(apiPath('/admin/absences'), () => problem({ status: 503 })));
    act(() => useWorkingDateStore.getState().setDate('2026-11-10'));
    const retry = await screen.findByRole('button', { name: 'Спробувати ще раз' }, WAIT);
    const sections = () => ['Потребують уваги', 'Останні дії'].map((name) => screen.getByRole('heading', { name }).closest('section')?.textContent);
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    const failed = sections();
    expect(failed[1]).not.toContain('Відсутність: ');
    const { gate, release } = held();
    let asked = 0;
    server.use(
      http.get(apiPath('/admin/absences'), async () => {
        asked += 1;
        await gate;
        return problem({ status: 503 });
      }),
    );
    await userEvent.setup({ advanceTimers: () => undefined }).click(retry);
    await waitFor(() => expect(asked).toBeGreaterThan(0), WAIT);
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(sections()).toEqual(failed);
    expect(retry).toBeInTheDocument();
    expect(screen.queryByText(/пари вирішено|^Вирішено/)).not.toBeInTheDocument();
    release();
  });

  it('після збою зникла мережа: лишається одне пояснення — «немає звʼязку», а відомі пари — на місці', { timeout: 20_000 }, async () => {
    server.use(http.get(apiPath('/admin/dashboard'), () => problem({ status: 503 })));
    const { queryClient } = renderWithProviders(<DashboardPage />, { route: '/admin?date=2026-11-09' });
    await screen.findByRole('alert', undefined, WAIT);
    const row = await screen.findByRole('link', LESSON, WAIT);
    act(() => onlineManager.setOnline(false));
    act(() => void queryClient.invalidateQueries());
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument(), WAIT);
    expect(row).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Спробувати ще раз/ })).not.toBeInTheDocument();
  });

  it('після збою відсутностей зникла мережа: «немає звʼязку» без старої помилки', { timeout: 20_000 }, async () => {
    server.use(http.get(apiPath('/admin/absences'), () => problem({ status: 503 })));
    const { queryClient } = renderWithProviders(<DashboardPage />, { route: '/admin?date=2026-11-09' });
    await screen.findByRole('alert', undefined, WAIT);
    act(() => onlineManager.setOnline(false));
    act(() => void queryClient.invalidateQueries());
    expect((await screen.findAllByText('Немає звʼязку з сервером', undefined, WAIT)).length).toBeGreaterThan(0);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Спробувати ще раз/ })).not.toBeInTheDocument();
  });

  it('збій нової дати, мережа зникла й повернулася: до відповіді — силует, а не відсутні попереднього дня', { timeout: 20_000 }, async () => {
    const { queryClient } = renderWithProviders(<DashboardPage />, { route: '/admin' });
    await screen.findByRole('link', LESSON, WAIT);
    server.use(http.get(apiPath('/admin/absences'), () => problem({ status: 503 })));
    act(() => useWorkingDateStore.getState().setDate('2026-11-10'));
    await screen.findByRole('button', { name: 'Спробувати ще раз' }, WAIT);
    act(() => onlineManager.setOnline(false));
    act(() => void queryClient.invalidateQueries());
    expect((await screen.findAllByText('Немає звʼязку з сервером', undefined, WAIT)).length).toBeGreaterThan(0);
    const { gate, release } = held();
    let asked = 0;
    server.use(
      http.get(apiPath('/admin/absences'), async () => {
        asked += 1;
        await gate;
        return HttpResponse.json([]);
      }),
    );
    act(() => onlineManager.setOnline(true));
    await waitFor(() => expect(asked).toBeGreaterThan(0), WAIT);
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(screen.queryByText(/^Відсутність: /)).not.toBeInTheDocument();
    expect(screen.queryByText(/замін не потрібно|пари вирішено/)).not.toBeInTheDocument();
    expect(screen.getAllByText(LOADING).length).toBeGreaterThan(0);
    release();
    await waitFor(() => expect(screen.queryByText(LOADING)).not.toBeInTheDocument(), WAIT);
  });
});

describe('«Сьогодні»: не вдалося лише оновити', () => {
  it.each([
    ['панель', '/admin/dashboard'],
    ['розпорядження', '/admin/orders'],
    ['зміни дня', '/admin/changes'],
  ])('%s: числа лишаються, тихий рядок каже, що вони попередні', { timeout: 20_000 }, async (_, path) => {
    const { queryClient } = renderWithProviders(<DashboardPage />, { route: '/admin?date=2026-11-09' });
    expect(await screen.findByRole('link', { name: /3Ф · Ін\.мова/ }, WAIT)).toBeInTheDocument();
    expect(await screen.findByText(/^Завтра /, undefined, WAIT)).toBeInTheDocument();
    server.use(http.get(apiPath(path), () => problem({ status: 503 })));
    await act(() => queryClient.invalidateQueries());
    expect(await screen.findByText(/Не вдалося оновити дані дня, показано попередні дані\./, undefined, WAIT)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /3Ф · Ін\.мова/ })).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Вирішено пар' })).toBeInTheDocument();
  });
});
