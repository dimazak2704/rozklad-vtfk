import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { JournalHealthDto, JournalHealthRowDto } from '@/api/journal-health';
import { notify } from '@/components/ui';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { resetMockStores } from '@/mocks/store';
import { renderWithProviders } from '@/test/render';
import JournalHealthPage, { AdminJournalHealthPage } from './JournalHealthPage';

vi.setConfig({ testTimeout: 20_000 });

const WAIT = { timeout: 10_000 };

function row(overrides: Partial<JournalHealthRowDto> = {}): JournalHealthRowDto {
  return {
    gradebookId: 'gb-stp',
    group: { id: 'g1', code: '4КІ1', course: 4 },
    discipline: { id: 'd1', shortName: 'СТП', name: 'Сучасні технології проєктування', color: null },
    role: 'OWNER',
    ledger: { plan: 64, fact: 34, forecast: 64, status: 'ON_TRACK', hoursBehind: 0 },
    journal: {
      heldHours: 34,
      heldPairs: 17,
      markedPairs: 12,
      emptyCount: 5,
      emptyPairs: [
        { columnId: 'c1', date: '2026-11-20', pair: 1, subgroup: 0, mine: true },
        { columnId: 'c2', date: '2026-11-19', pair: 3, subgroup: 0, mine: false },
        { columnId: 'c3', date: '2026-11-18', pair: 2, subgroup: 0, mine: true },
        { columnId: 'c4', date: '2026-11-17', pair: 2, subgroup: 1, mine: true },
        { columnId: 'c5', date: '2026-11-16', pair: 2, subgroup: 0, mine: true },
      ],
      orphanCount: 0,
      orphans: [],
      scope: 'GRADEBOOK',
    },
    topics: null,
    issues: ['EMPTY_PAIRS'],
    ...overrides,
  };
}

const CLEAN = row({
  gradebookId: 'gb-km',
  discipline: { id: 'd2', shortName: 'КМ', name: 'Компʼютерні мережі', color: null },
  journal: { ...row().journal, emptyCount: 0, emptyPairs: [], markedPairs: 17 },
  issues: [],
});

function health(rows: JournalHealthRowDto[]): JournalHealthDto {
  return {
    semester: { id: 's1', name: '1 семестр 2026/2027', startsOn: '2026-09-01', endsOn: '2026-12-30' },
    today: '2026-11-20',
    hoursPerPair: 2,
    totals: {
      rows: rows.length,
      rowsWithIssues: rows.filter((r) => r.issues.length > 0).length,
      emptyPairs: rows.reduce((sum, r) => sum + r.journal.emptyCount, 0),
      orphanColumns: rows.reduce((sum, r) => sum + r.journal.orphanCount, 0),
      outOfSync: rows.filter((r) => r.issues.includes('OUT_OF_SYNC')).length,
      topicLagPairs: 0,
      behindPlan: rows.filter((r) => r.issues.includes('BEHIND_PLAN')).length,
    },
    rows,
  };
}

beforeEach(() => {
  resetMockStores();
});

describe('«Стан журналів» викладача', () => {
  it('речення підсумку, смужка й порожні пари: моя — «Відмітити» у перекличку, чужа — «Відкрити» в журналі', async () => {
    const user = userEvent.setup();
    server.use(http.get(apiPath('/me/reports/reconciliation'), () => HttpResponse.json(health([row(), CLEAN]))));
    renderWithProviders(<JournalHealthPage />, { route: '/me/journal/health' });

    expect(await screen.findByRole('heading', { name: /Потребують уваги 1 з 2.журналів/ }, WAIT)).toBeInTheDocument();
    expect(screen.getByText(/^5.пар без відмітки\.$/)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /План 64.год, проведено 34, з них без відмітки 10, за розкладом ще 30\./ })).toBeInTheDocument();
    // типово — лише журнали з проблемами
    expect(screen.queryByText('Компʼютерні мережі')).not.toBeInTheDocument();

    const mark = screen.getByRole('link', { name: /Відмітити присутність: Пт, 20\.11 · 1.пара, 4КІ1, СТП/ });
    expect(mark).toHaveAttribute('href', '/me/journal/now?columnId=c1');
    expect(screen.getByRole('link', { name: /Відкрити в журналі: Чт, 19\.11/ })).toHaveAttribute('href', '/me/journal/gb-stp?col=c2');
    expect(screen.getAllByRole('link', { name: /^Відмітити присутність/ })).toHaveLength(2);

    await user.click(screen.getByRole('button', { name: 'Показати ще 2' }));
    expect(screen.getAllByRole('link', { name: /^Відмітити присутність/ })).toHaveLength(4);
    expect(screen.getByText(/Пн, 16\.11 · 2.пара/)).toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: 'Усі' }));
    expect(await screen.findByText('Компʼютерні мережі')).toBeInTheDocument();
    expect(screen.getByText('Усе гаразд: проведені пари відмічені.')).toBeInTheDocument();
  });

  it('інші проблеми: стовпець без пари, розбіжність з розкладом, теми, заміна', async () => {
    server.use(
      http.get(apiPath('/me/reports/reconciliation'), () =>
        HttpResponse.json(
          health([
            row({
              journal: { ...row().journal, heldHours: 30, emptyCount: 0, emptyPairs: [], orphanCount: 1, orphans: [{ columnId: 'o1', date: '2026-11-09', pair: 4, subgroup: 0, entries: 12 }] },
              topics: { topics: 20, coveredTopics: 6, plannedHours: 64, coveredHours: 12, lagPairs: 3 },
              issues: ['ORPHANED_COLUMNS', 'OUT_OF_SYNC', 'TOPIC_LAG'],
            }),
            row({
              gradebookId: 'gb-sub',
              role: 'SUBSTITUTE',
              ledger: null,
              group: { id: 'g2', code: '3КІ1', course: 3 },
              journal: { ...row().journal, scope: 'OWN_PAIRS', heldPairs: 2, markedPairs: 1, emptyCount: 1, emptyPairs: [row().journal.emptyPairs[0]!] },
            }),
          ]),
        ),
      ),
    );
    renderWithProviders(<JournalHealthPage />, { route: '/me/journal/health' });

    expect(await screen.findByRole('link', { name: /Відкрити стовпець без пари: 4КІ1, СТП/ }, WAIT)).toHaveAttribute('href', '/me/journal/gb-stp?col=o1');
    expect(screen.getByText(/У журналі 30.год, в обліку 34/)).toBeInTheDocument();
    expect(screen.getByText('Повідомте диспетчера')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Синхронізувати/ })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'План тем: 4КІ1, СТП' })).toHaveAttribute('href', '/me/journal/gb-stp/plan');
    expect(screen.getByText('Заміна')).toBeInTheDocument();
    expect(screen.getByText('Ваших пар у заміні: 2, відмічено 1')).toBeInTheDocument();
  });

  it('нічого виправляти — словами й кнопкою «Показати всі журнали»', async () => {
    const user = userEvent.setup();
    server.use(http.get(apiPath('/me/reports/reconciliation'), () => HttpResponse.json(health([CLEAN]))));
    renderWithProviders(<JournalHealthPage />, { route: '/me/journal/health' });

    expect(await screen.findByRole('heading', { name: 'Журнал у порядку' }, WAIT)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Показати всі журнали' }));
    expect(await screen.findByText('Компʼютерні мережі')).toBeInTheDocument();
  });

  it('обліковий запис без викладача: пояснення замість звірки', async () => {
    server.use(
      http.get(apiPath('/me/reports/reconciliation'), () =>
        problem({ status: 403, slug: 'forbidden', detail: 'Не повʼязано.', code: 'ACCOUNT_NOT_LINKED_TO_TEACHER' }),
      ),
    );
    renderWithProviders(<JournalHealthPage />, { route: '/me/journal/health' });

    expect(await screen.findByText('Обліковий запис ще не повʼязаний з викладачем.', {}, WAIT)).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: 'Які журнали показати' })).not.toBeInTheDocument();
  });

  it('інша помилка — рядок помилки сторінки зі спробою ще раз', async () => {
    server.use(http.get(apiPath('/me/reports/reconciliation'), () => problem({ status: 500, detail: 'Збій.' })));
    renderWithProviders(<JournalHealthPage />, { route: '/me/journal/health' });

    expect(await screen.findByRole('button', { name: /Спробувати ще раз/ }, WAIT)).toBeInTheDocument();
  });
});

describe('«Стан журналів» диспетчера', () => {
  it('синхронізує журнал з розкладом і створює журнали, яких немає; відкриває журнал в адмінці', async () => {
    const user = userEvent.setup();
    const success = vi.spyOn(notify, 'success');
    const synced: string[] = [];
    const created: string[] = [];
    let semesterAsked: string | null = 'unset';
    server.use(
      http.get(apiPath('/admin/reports/reconciliation'), ({ request }) => {
        semesterAsked = new URL(request.url).searchParams.get('semesterId');
        return HttpResponse.json(
          health([
            row({ role: null, journal: { ...row().journal, heldHours: 30, emptyCount: 0, emptyPairs: [] }, issues: ['OUT_OF_SYNC'] }),
            row({
              gradebookId: null,
              role: null,
              discipline: { id: 'd3', shortName: 'БЖД', name: 'Безпека життєдіяльності', color: null },
              ledger: { plan: 20, fact: 0, forecast: 0, status: 'WILL_UNDERRUN', hoursBehind: 20 },
              journal: { ...row().journal, heldHours: 0, heldPairs: 0, markedPairs: 0, emptyCount: 0, emptyPairs: [] },
              issues: ['BEHIND_PLAN', 'NO_GRADEBOOK'],
            }),
          ]),
        );
      }),
      http.post(apiPath('/admin/journal/gradebooks/:id/sync'), ({ params }) => {
        synced.push(String(params.id));
        return HttpResponse.json({ groups: 1, gradebooksCreated: 0, inserted: 2, relinked: 0, moved: 0, orphaned: 0, deleted: 0 });
      }),
      http.post(apiPath('/admin/journal/semesters/:id/gradebooks'), ({ params }) => {
        created.push(String(params.id));
        return HttpResponse.json({ semesterId: params.id, gradebooks: 1, sync: { groups: 1, gradebooksCreated: 1, inserted: 0, relinked: 0, moved: 0, orphaned: 0, deleted: 0 } });
      }),
    );
    renderWithProviders(<AdminJournalHealthPage />, { route: '/admin/journal-health?semesterId=s1' });

    const list = await screen.findByRole('list', { name: /Що виправити: 4КІ1, СТП/ }, WAIT);
    expect(semesterAsked).toBe('s1');
    expect(screen.getByRole('link', { name: /4КІ1\s*Сучасні технології проєктування/ })).toHaveAttribute('href', '/admin/journals/gb-stp');
    await user.click(within(list).getByRole('button', { name: 'Синхронізувати з розкладом: 4КІ1, СТП' }));
    await waitFor(() => expect(synced).toEqual(['gb-stp']));
    await waitFor(() => expect(success).toHaveBeenCalledWith('Журнал синхронізовано з розкладом'));

    expect(screen.getByRole('link', { name: 'Облік годин групи 4КІ1' })).toHaveAttribute('href', '/admin/accounting?group=g1');
    await user.click(screen.getByRole('button', { name: /Створити журнали семестру/ }));
    await waitFor(() => expect(created).toEqual(['s1']));
    await waitFor(() => expect(success).toHaveBeenCalledWith('Створено журналів: 1'));
    success.mockRestore();
  });

  it('сотні журналів диспетчера — порціями по 40 з «Показати ще», перемикач починає знову з першої', async () => {
    const user = userEvent.setup();
    const many = Array.from({ length: 45 }, (_, i) =>
      row({ gradebookId: `gb-${i}`, group: { id: `g${i}`, code: `${(i % 4) + 1}КІ${i}`, course: (i % 4) + 1 } }),
    );
    server.use(http.get(apiPath('/admin/reports/reconciliation'), () => HttpResponse.json(health([...many, CLEAN]))));
    renderWithProviders(<AdminJournalHealthPage />, { route: '/admin/journal-health' });

    const rowsShown = () => screen.getAllByRole('list', { name: /^Що виправити: / });
    await screen.findByRole('button', { name: 'Показати ще 5' }, WAIT);
    expect(rowsShown()).toHaveLength(40);
    expect(screen.getByText('Показано 40 з 45')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Показати ще 5' }));
    expect(rowsShown()).toHaveLength(45);
    expect(screen.queryByText(/^Показано \d+ з \d+$/)).not.toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: 'Усі' }));
    expect(await screen.findByRole('button', { name: 'Показати ще 6' }, WAIT)).toBeInTheDocument();
    expect(screen.getByText('Показано 40 з 46')).toBeInTheDocument();
  });
});
