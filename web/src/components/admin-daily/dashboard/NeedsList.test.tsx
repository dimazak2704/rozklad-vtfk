import { act, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AbsenceDto, ChangeDto, DashboardAlert } from '@/api/types';
import { FIXTURE_LESSON, FIXTURE_TEACHERS } from '@/mocks/fixtures/lesson-options';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import type { LessonEntry } from '../model';
import { NeedsList } from './NeedsList';

const absence: AbsenceDto = {
  id: 'a-1',
  teacher: FIXTURE_TEACHERS.krysak,
  dateFrom: '2026-11-09',
  dateTo: '2026-11-09',
  pairs: null,
  reasonCategory: 'SICK_LEAVE',
  comment: null,
  source: 'BOT',
  status: 'ACTIVE',
  createdBy: 'telegram-bot',
  createdAt: '2026-11-09T04:00:00Z',
  version: 0,
};

const entry = (patch: Partial<LessonEntry['item']['lesson']>, state: LessonEntry['state'] = 'uncovered'): LessonEntry => ({
  absence,
  item: { date: '2026-11-09', lesson: { ...FIXTURE_LESSON, ...patch }, decision: null, asSubstitute: false },
  state,
  change: null,
});

const uncoveredAlert: DashboardAlert = { kind: 'UNCOVERED_LESSONS', severity: 'ERROR', message: '2 пари без рішення', link: '/admin/changes' };
const orderAlert: DashboardAlert = { kind: 'ORDER_NOT_PUBLISHED', severity: 'INFO', message: '2 зміни ще не опубліковано', link: '/admin/orders' };

describe('NeedsList', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // 12:00 за Києвом: 1 пара (08:30–09:30) минула, 3 пара (11:50–12:50) йде, 5 пара попереду
    vi.setSystemTime(new Date('2026-11-09T10:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('distinguishes absent substitutes from objections and keeps both lesson links', () => {
    renderWithProviders(
      <NeedsList date="2026-11-09" pairsKnown calm="—" alerts={[]} entries={[
        entry({ id: 'missing' }, 'substituteAbsent'),
        entry({ id: 'correction' }, 'objected'),
      ]} />,
    );
    expect(screen.getByRole('link', { name: /Замінник відсутній/ })).toHaveAttribute('href', '/admin/changes?date=2026-11-09&lesson=missing&absence=a-1');
    expect(screen.getByRole('link', { name: /Потрібне виправлення/ })).toHaveAttribute('href', '/admin/changes?date=2026-11-09&lesson=correction&absence=a-1');
  });

  it('пари без рішення за часом: минула, «вже йде», «за …»; сповіщення про ці ж пари не дублюються', () => {
    renderWithProviders(
      <NeedsList
        date="2026-11-09"
        pairsKnown
        calm="—"
        alerts={[uncoveredAlert, orderAlert]}
        entries={[
          entry({ id: 'l5', pair: 5, startsAt: '13:30', endsAt: '14:30' }),
          entry({ id: 'l1', pair: 1, startsAt: '08:30', endsAt: '09:30' }, 'declined'),
          entry({ id: 'l3' }),
          entry({ id: 'l4', pair: 4, startsAt: '13:00', endsAt: '14:00' }, 'confirmed'),
        ]}
      />,
    );
    const links = screen.getAllByRole('link');
    // три пари без рішення за номером і одне сповіщення про розпорядження; підтверджена — не тут
    expect(links).toHaveLength(4);
    expect(links[0]).toHaveTextContent('Відмова · уже минула');
    expect(links[1]).toHaveTextContent('вже йде');
    expect(links[2]).toHaveTextContent(/за\s1\sгод\s30\sхв/);
    expect(links[3]).toHaveTextContent('2 зміни ще не опубліковано');
    expect(screen.queryByText('2 пари без рішення')).not.toBeInTheDocument();
    expect(links[1]).toHaveAttribute('href', '/admin/changes?date=2026-11-09&lesson=l3&absence=a-1');
  });

  it('пара, чий замінник теж відсутній, — один рядок, що веде до замінника', () => {
    const cover = { changeId: 'c-1', status: 'CONFIRMED' as const, kind: 'REPLACE_TEACHER' as const };
    const own = entry({ id: 'shared' }, 'substituteAbsent');
    own.item.decision = cover;
    const substitute: LessonEntry = { ...own, absence: { ...absence, id: 'a-2' }, item: { ...own.item, asSubstitute: true } };
    renderWithProviders(<NeedsList date="2026-11-09" pairsKnown calm="—" alerts={[]} entries={[own, substitute]} />);
    expect(screen.getAllByRole('link', { name: /Замінник відсутній/ })).toHaveLength(1);
    expect(screen.getByRole('link', { name: /Замінник відсутній/ })).toHaveAttribute('href', '/admin/changes?date=2026-11-09&lesson=shared&absence=a-2');
  });

  it('зміни поза парами відсутніх — рядками з посиланням на саму зміну, без речень сервера про те саме', () => {
    const outside: DashboardAlert[] = [
      { kind: 'DECLINED', severity: 'ERROR', message: 'Відмова: Крисак Л. В., 1М, 6 пара. Потрібне інше рішення.', link: '/admin/changes?date=2026-11-09&change=c-1' },
    ];
    const server: DashboardAlert[] = [
      { kind: 'DECLINED', severity: 'ERROR', message: 'Крисак Л.В. відмовився від заміни: 1М, 6 пара', link: '/admin/changes?date=2026-11-09' },
      { kind: 'SUBSTITUTE_ABSENT', severity: 'ERROR', message: 'Стець О.В. відсутній, але призначений на заміну', link: '/admin/changes?date=2026-11-09' },
    ];
    const { rerender } = renderWithProviders(<NeedsList date="2026-11-09" pairsKnown calm="Замін не потрібно." entries={[]} alerts={server} outside={outside} />);
    expect(screen.getAllByRole('link')).toHaveLength(1);
    expect(screen.getByRole('link', { name: /^Відмова: Крисак/ })).toHaveAttribute('href', '/admin/changes?date=2026-11-09&change=c-1');
    expect(screen.queryByText('Замін не потрібно.')).not.toBeInTheDocument();
    // пари не завантажились: кажемо те, що знає сервер
    rerender(<NeedsList date="2026-11-09" pairsKnown={false} calm="—" entries={[]} alerts={server} outside={[]} />);
    expect(screen.getAllByRole('link').map((link) => link.textContent)).toEqual(server.map((alert) => alert.message));
  });

  it('рядок пари веде на дату самої пари й на рядок саме цієї відсутності', () => {
    const second: AbsenceDto = { ...absence, id: 'a-2' };
    const tomorrow: LessonEntry = {
      absence: second,
      item: { date: '2026-11-10', lesson: { ...FIXTURE_LESSON, id: 'shared' }, decision: null, asSubstitute: false },
      state: 'uncovered',
      change: null,
    };
    renderWithProviders(<NeedsList date="2026-11-09" pairsKnown calm="—" alerts={[]} entries={[tomorrow]} />);
    expect(screen.getByRole('link', { name: /Потрібне рішення/ })).toHaveAttribute(
      'href',
      '/admin/changes?date=2026-11-10&lesson=shared&absence=a-2',
    );
  });

  it('натискання: рядок-посилання темнішає під пальцем чи мишею; рядок без переходу не реагує', () => {
    const silent: DashboardAlert = { kind: 'CUSTOM', severity: 'INFO', message: 'Лише до відома', link: null };
    renderWithProviders(
      <NeedsList date="2026-11-09" pairsKnown calm="—" alerts={[silent]} entries={[entry({ id: 'l-1' })]} />,
    );
    const row = screen.getByRole('link', { name: /Потрібне рішення/ });
    expect(row).toHaveClass('hover-fine:bg-hover', 'active:bg-active');
    // без зсуву й масштабу: лише заливка
    expect(row.className).not.toMatch(/scale|translate/);
    const plain = screen.getByText('Лише до відома').closest('div');
    expect(plain).not.toBeNull();
    expect(plain?.className).not.toMatch(/active:|hover-fine:bg/);
  });

  it('uses the confirmed count for unpublished changes and preserves unknown service alerts', () => {
    const unknown: DashboardAlert = { ...orderAlert, kind: 'NEW_NOTICE', message: 'Повідомлення сервера', link: null };
    renderWithProviders(
      <NeedsList date="2026-11-09" pairsKnown calm="—" confirmed={1} entries={[]} alerts={[orderAlert, unknown]} />,
    );
    expect(screen.getByRole('link', { name: /Не опубліковано 1\sпідтверджену зміну/ })).toHaveAttribute('href', '/admin/orders');
    expect(screen.getByText(unknown.message)).toBeVisible();
  });

  it('коли пара — одразу після слова стану; зламаний сервіс — рядок із переходом у розділ', () => {
    renderWithProviders(
      <NeedsList
        date="2026-11-09"
        pairsKnown
        calm="—"
        alerts={[]}
        serviceAlerts={[{ kind: 'BOT_OFFLINE', severity: 'ERROR', message: 'Telegram-бот не відповідає', link: '/admin/telegram' }]}
        entries={[entry({ id: 'l5', pair: 5, startsAt: '13:30', endsAt: '14:30' })]}
      />,
    );
    const [pair, bot] = screen.getAllByRole('link');
    expect(pair).toHaveTextContent(/Потрібне рішення · за\s1\sгод\s30\sхв/);
    expect(bot).toHaveTextContent('Telegram-бот не відповідає');
    expect(bot).toHaveAttribute('href', '/admin/telegram');
  });

  it('без пар і сповіщень — одне спокійне речення; пари невідомі — сповіщення сервера показуються всі', () => {
    const { unmount } = renderWithProviders(<NeedsList date="2026-11-09" pairsKnown calm="Сьогодні ніхто не відсутній — замін не потрібно." alerts={[]} entries={[]} />);
    expect(screen.getByText('Сьогодні ніхто не відсутній — замін не потрібно.')).toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    unmount();

    renderWithProviders(<NeedsList date="2026-11-09" pairsKnown={false} calm="—" alerts={[uncoveredAlert]} entries={[]} />);
    expect(screen.getByRole('link', { name: '2 пари без рішення' })).toBeInTheDocument();
  });

  it('пара, що чекає відповіді, — тут, коли до строку менше години; із запасом часу — ні', () => {
    const waiting = (id: string, deadline: string, pair: number, startsAt: string, endsAt: string): LessonEntry => ({
      ...entry({ id, pair, startsAt, endsAt }, 'pending'),
      change: { confirmDeadline: deadline, new: { teacher: null } } as ChangeDto,
    });
    renderWithProviders(
      <NeedsList
        date="2026-11-09"
        pairsKnown
        calm="—"
        alerts={[]}
        entries={[
          // 12:00 за Києвом: строк о 12:50 — за 50 хв, о 15:00 — за 3 год
          waiting('soon', '2026-11-09T10:50:00Z', 5, '13:30', '14:30'),
          waiting('later', '2026-11-09T13:00:00Z', 6, '14:40', '15:40'),
        ]}
      />,
    );
    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveTextContent(/Чекає відповіді · ще\s50\sхв$/);
    expect(links[0]).toHaveAttribute('href', '/admin/changes?date=2026-11-09&lesson=soon&absence=a-1');
  });

  describe('загальне сповіщення про прострочені прохання', () => {
    // 12:00 за Києвом; строк о 11:40 минув 20 хв тому
    const overdueAlert: DashboardAlert = {
      kind: 'PENDING_OVERDUE',
      severity: 'WARN',
      message: '1 заміна довше встановленого часу чекає підтвердження',
      link: '/admin/changes?date=2026-11-09',
    };
    const change = (id: string, deadline = '2026-11-09T09:40:00Z') =>
      ({ id, date: '2026-11-09', status: 'PENDING_CONFIRMATION', confirmDeadline: deadline, new: { teacher: null } }) as ChangeDto;
    const waitingRow = (lessonId: string, changeId: string, pair = 5): LessonEntry => ({
      ...entry({ id: lessonId, pair, startsAt: '13:30', endsAt: '14:30' }, 'pending'),
      change: change(changeId),
    });

    it('та сама подія, що й рядок «прострочено 20 хв», — один шлях до неї', () => {
      renderWithProviders(
        <NeedsList date="2026-11-09" pairsKnown calm="—" alerts={[overdueAlert]} changes={[change('c-1')]} entries={[waitingRow('l5', 'c-1')]} />,
      );
      const links = screen.getAllByRole('link');
      expect(links).toHaveLength(1);
      expect(links[0]).toHaveTextContent(/Чекає відповіді · прострочено\s20\sхв/);
      expect(screen.queryByText(overdueAlert.message)).not.toBeInTheDocument();
    });

    it('ширша черга (окрема зміна без відсутності) — коротко «Ще 1 заміна…» з переходом', () => {
      renderWithProviders(
        <NeedsList
          date="2026-11-09"
          pairsKnown
          calm="—"
          alerts={[{ ...overdueAlert, message: '2 заміни довше встановленого часу чекають підтвердження' }]}
          changes={[change('c-1'), change('c-standalone')]}
          entries={[waitingRow('l5', 'c-1')]}
        />,
      );
      expect(screen.getByRole('link', { name: /^Ще 1\sзаміна понад строк чекає підтвердження$/ })).toHaveAttribute('href', '/admin/changes?date=2026-11-09');
    });

    it('прострочене за межею шести рядків не губиться', () => {
      const uncovered = [1, 2, 3, 4, 5, 6].map((pair) => entry({ id: `u${pair}`, pair, startsAt: null, endsAt: null }));
      renderWithProviders(
        <NeedsList
          date="2026-11-09"
          pairsKnown
          calm="—"
          alerts={[overdueAlert]}
          changes={[change('c-7')]}
          entries={[...uncovered, waitingRow('l7', 'c-7', 7)]}
        />,
      );
      // жодного рядка з цим проханням не видно — речення сервера як є, і перехід до решти пар
      expect(screen.getByRole('link', { name: overdueAlert.message })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Ще 1 — до замін' })).toBeInTheDocument();
    });

    it('зміни невідомі, пари не завантажились чи годинник розійшовся з сервером — речення сервера як є', () => {
      const { unmount } = renderWithProviders(
        <NeedsList date="2026-11-09" pairsKnown calm="—" alerts={[overdueAlert]} entries={[waitingRow('l5', 'c-1')]} />,
      );
      expect(screen.getByRole('link', { name: overdueAlert.message })).toBeInTheDocument();
      unmount();

      const failed = renderWithProviders(
        <NeedsList date="2026-11-09" pairsKnown={false} calm="—" alerts={[overdueAlert]} changes={[change('c-1')]} entries={[waitingRow('l5', 'c-1')]} />,
      );
      expect(screen.getByRole('link', { name: overdueAlert.message })).toBeInTheDocument();
      failed.unmount();

      // сервер уже вважає прохання простроченим, а за годинником застосунку строк ще не минув
      renderWithProviders(
        <NeedsList date="2026-11-09" pairsKnown calm="—" alerts={[overdueAlert]} changes={[change('c-1', '2026-11-09T10:30:00Z')]} entries={[]} />,
      );
      expect(screen.getByRole('link', { name: overdueAlert.message })).toBeInTheDocument();
    });
  });

  describe('чекає відповіді викладача', () => {
    const extra = (patch: Partial<ChangeDto> = {}) =>
      ({
        id: 'c-extra',
        date: '2026-11-09',
        status: 'PENDING_CONFIRMATION',
        pairFrom: 6,
        pairTo: 6,
        originalLessonId: null,
        group: { id: 'g-1', code: '1ЕА1', course: 1 },
        new: { discipline: null, teacher: FIXTURE_TEACHERS.krysak, room: null },
        confirmDeadline: '2026-11-09T12:00:00Z',
        ...patch,
      }) as ChangeDto;

    it('додаткова пара — рядок зі строком і посиланням саме на неї, без спокійного речення', () => {
      renderWithProviders(<NeedsList date="2026-11-09" pairsKnown calm="Замін не потрібно." alerts={[]} entries={[]} waiting={[extra()]} />);
      expect(screen.getByRole('link', { name: /^Чекає відповіді: Крисак.*, 1ЕА1, 6\sпара\s· ще 2\sгод$/ })).toHaveAttribute(
        'href',
        '/admin/changes?date=2026-11-09&change=c-extra',
      );
      expect(screen.queryByText('Замін не потрібно.')).not.toBeInTheDocument();
    });

    it('пара однієї підгрупи — сказано, якої', () => {
      renderWithProviders(<NeedsList date="2026-11-09" pairsKnown calm={null} alerts={[]} entries={[]} waiting={[extra({ subgroup: 2 })]} />);
      expect(screen.getByRole('link', { name: /^Чекає відповіді: Крисак.*, 1ЕА1 \(2 п\/г\), 6\sпара/ })).toBeInTheDocument();
    });

    it('її ж прострочення сповіщенням удруге не кажемо, а минулого дня строк не підганяє', () => {
      const late = extra({ confirmDeadline: '2026-11-09T09:40:00Z' });
      const alert: DashboardAlert = { kind: 'PENDING_OVERDUE', severity: 'WARN', message: '1 заміна довше встановленого часу чекає підтвердження', link: '/admin/changes' };
      const { unmount } = renderWithProviders(
        <NeedsList date="2026-11-09" pairsKnown calm="—" alerts={[alert]} changes={[late]} entries={[]} waiting={[late]} />,
      );
      expect(screen.getAllByRole('link')).toHaveLength(1);
      expect(screen.getByRole('link')).toHaveTextContent(/прострочено\s20\sхв/);
      unmount();
      vi.setSystemTime(new Date('2026-11-10T10:00:00Z'));
      renderWithProviders(<NeedsList date="2026-11-09" pairsKnown calm="—" alerts={[]} entries={[]} waiting={[late]} />);
      expect(screen.getByRole('link')).toHaveTextContent(/6\sпара$/);
    });

    describe('прохання до викладача не дійшло', () => {
      /** Сервер листів: до кого прохання не дійде; повертає адреси запитів. */
      const reach = (...unreached: string[]) => {
        const asked: string[][] = [];
        server.use(
          http.get(apiPath('/notify/email/reach'), ({ request }) => {
            const params = new URL(request.url).searchParams;
            expect(params.get('mode')).toBe('CONFIRM');
            asked.push(params.getAll('teacherId'));
            return HttpResponse.json(
              params.getAll('teacherId').map((teacherId) => {
                const obstacle = unreached.includes(teacherId) ? 'NO_ACCOUNT' : null;
                return { teacherId, reached: obstacle === null, obstacle };
              }),
            );
          }),
        );
        return asked;
      };
      const { krysak, nepyivoda } = FIXTURE_TEACHERS;
      const soon = (id: string, pair: number, teacher: ChangeDto['new']['teacher']): LessonEntry => ({
        ...entry({ id, pair, startsAt: '13:30', endsAt: '14:30' }, 'pending'),
        change: extra({ id: `c-${id}`, confirmDeadline: '2026-11-09T10:50:00Z', new: { discipline: null, teacher, room: null } }),
      });

      it('рядок пари й окрема зміна кажуть «потрібен дзвінок», решта — відлік; запит один на всі рядки', async () => {
        const asked = reach(krysak.id);
        renderWithProviders(
          <NeedsList date="2026-11-09" pairsKnown calm="—" alerts={[]} entries={[soon('l5', 5, krysak), soon('l6', 6, nepyivoda)]} waiting={[extra()]} />,
        );
        await waitFor(() => expect(screen.getAllByRole('link', { name: /потрібен дзвінок$/ })).toHaveLength(2));
        const [first, second, other] = screen.getAllByRole('link');
        expect(first).toHaveTextContent(/Чекає відповіді · потрібен дзвінок$/);
        expect(second).toHaveTextContent(/Чекає відповіді · ще\s50\sхв$/);
        expect(other).toHaveTextContent(/^Чекає відповіді: Крисак.*, 1ЕА1, 6\sпара\s· потрібен дзвінок$/);
        expect(asked).toEqual([[krysak.id, nepyivoda.id].sort()]);
      });

      it('прохання не дійшло — пара в списку одразу, а не лише в останню годину строку', async () => {
        reach(krysak.id);
        const early = (id: string, pair: number, teacher: ChangeDto['new']['teacher']): LessonEntry => {
          const lesson = soon(id, pair, teacher);
          return { ...lesson, change: lesson.change && { ...lesson.change, confirmDeadline: '2026-11-09T14:00:00Z' } };
        };
        renderWithProviders(
          <NeedsList date="2026-11-09" pairsKnown calm="Рішення є для всіх пар." alerts={[]} entries={[early('l5', 5, krysak), early('l6', 6, nepyivoda)]} />,
        );
        expect(await screen.findByRole('link', { name: /Чекає відповіді · потрібен дзвінок$/ })).toBeInTheDocument();
        // до другого викладача прохання дійшло, і строк далеко: його пара уваги ще не потребує
        expect(screen.getAllByRole('link')).toHaveLength(1);
      });

      it('пара вже минула: ні дзвінка, ні відліку, як у «Замінах»', async () => {
        const asked = reach(krysak.id);
        renderWithProviders(<NeedsList date="2026-11-09" pairsKnown calm="—" alerts={[]} entries={[]} waiting={[extra({ pairFrom: 1, pairTo: 1 })]} />);
        await waitFor(() => expect(screen.getByRole('link')).toHaveTextContent(/1ЕА1, 1\sпара$/));
        expect(asked.length).toBeLessThanOrEqual(1);
      });

      it('ніхто не чекає відповіді — нічого не питаємо', async () => {
        const asked = reach();
        renderWithProviders(<NeedsList date="2026-11-09" pairsKnown calm="—" alerts={[]} entries={[entry({ id: 'l-1' })]} />);
        await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
        expect(asked).toEqual([]);
      });
    });

    it('рішення є, а відповіді ще немає: речення без зеленої галочки веде до самої пари', () => {
      const calm = 'Рішення є для всіх пар, 1 пара ще чекає відповіді викладача.';
      const { container, unmount } = renderWithProviders(
        <NeedsList date="2026-11-09" pairsKnown calm={calm} alerts={[]} entries={[entry({ id: 'l-wait' }, 'pending')]} />,
      );
      expect(screen.getByRole('link', { name: calm })).toHaveAttribute('href', '/admin/changes?date=2026-11-09&lesson=l-wait&absence=a-1');
      expect(container.querySelector('.text-add')).toBeNull();
      unmount();
      const settled = renderWithProviders(<NeedsList date="2026-11-09" pairsKnown calm={calm} alerts={[]} entries={[entry({ id: 'l-ok' }, 'confirmed')]} />);
      expect(settled.container.querySelector('.text-add')).not.toBeNull();
    });
  });
});
