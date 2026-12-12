import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GroupAbsenceReportDto } from '@/api/absence-report';
import type { MeProfile } from '@/app/routes/model';
import type * as files from '@/lib/files';
import { saveFile } from '@/lib/files';
import { ME } from '@/mocks/handlers/me';
import { publicMetaNow } from '@/mocks/handlers/meta';
import { KRENTSIN } from '@/mocks/handlers/public';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { resetMockStores } from '@/mocks/store';
import { renderWithProviders } from '@/test/render';
import AbsenceReportPage from './AbsenceReportPage';

vi.mock('@/lib/files', async (importOriginal) => ({
  ...(await importOriginal<typeof files>()),
  saveFile: vi.fn(() => Promise.resolve()),
}));
vi.setConfig({ testTimeout: 20_000 });

const WAIT = { timeout: 10_000 };
const NBSP = ' ';
const G1 = { id: '0190f0a0-0000-7000-8000-0000000000a1', code: '4КІ1' };
const G2 = { id: '0190f0a0-0000-7000-8000-0000000000a2', code: '3КІ1' };

function curator(groups: Array<{ id: string; code: string }>): MeProfile {
  return { ...ME, extensions: { curatedGroups: groups } };
}

function report(groupId: string, code: string, from: string, to: string): GroupAbsenceReportDto {
  const stp = { id: 'd1', shortName: 'СТП', name: 'Сучасні технології проєктування', color: null };
  const bd = { id: 'd2', shortName: 'БД', name: 'Бази даних', color: null };
  return {
    group: { id: groupId, code, course: 4 },
    curator: KRENTSIN,
    from,
    to,
    today: '2026-11-20',
    month: true,
    disciplines: [bd, stp],
    students: [
      {
        student: { id: 's1', fullName: 'Антонюк Дарина', shortName: 'Антонюк Д.' },
        joined: '2026-10-12',
        left: null,
        hours: { total: 0, excused: 0, unexcused: 0 },
        disciplines: [],
      },
      {
        student: { id: 's2', fullName: 'Бондарчук Ярина Олегівна', shortName: 'Бондарчук Я. О.' },
        joined: null,
        left: null,
        hours: { total: 4, excused: 4, unexcused: 0 },
        disciplines: [{ disciplineId: 'd1', total: 4, excused: 4, unexcused: 0 }],
      },
      {
        student: { id: 's3', fullName: 'Ковальчишин Тарас', shortName: 'Ковальчишин Т.' },
        joined: null,
        left: null,
        hours: { total: 6, excused: 0, unexcused: 6 },
        disciplines: [
          { disciplineId: 'd2', total: 2, excused: 0, unexcused: 2 },
          { disciplineId: 'd1', total: 4, excused: 0, unexcused: 4 },
        ],
      },
    ],
    totals: {
      hours: { total: 10, excused: 4, unexcused: 6 },
      disciplines: [
        { disciplineId: 'd2', total: 2, excused: 0, unexcused: 2 },
        { disciplineId: 'd1', total: 8, excused: 4, unexcused: 4 },
      ],
      students: 3,
      studentsWithAbsences: 2,
    },
  };
}

let asked: string[] = [];
let me: MeProfile = curator([G1]);

beforeEach(() => {
  resetMockStores();
  asked = [];
  me = curator([G1]);
  server.use(
    http.get(apiPath('/public/meta'), () => HttpResponse.json({ ...publicMetaNow(), today: '2026-11-20' })),
    http.get(apiPath('/me'), () => HttpResponse.json(me)),
    http.get(apiPath('/me/reports/absences'), ({ request }) => {
      const url = new URL(request.url);
      const groupId = url.searchParams.get('groupId') ?? '';
      const from = url.searchParams.get('from') ?? '';
      asked.push(`${groupId === G1.id ? G1.code : G2.code} ${from}`);
      const code = groupId === G1.id ? G1.code : G2.code;
      if (from === '2026-09-01') {
        const empty = report(groupId, code, from, '2026-09-30');
        return HttpResponse.json({ ...empty, disciplines: [], students: empty.students.map((s) => ({ ...s, hours: { total: 0, excused: 0, unexcused: 0 }, disciplines: [] })), totals: { hours: { total: 0, excused: 0, unexcused: 0 }, disciplines: [], students: 3, studentsWithAbsences: 0 } });
      }
      return HttpResponse.json(report(groupId, code, from, url.searchParams.get('to') ?? ''));
    }),
  );
});
afterEach(() => vi.clearAllMocks());

describe('«Звіт про пропуски»', () => {
  it('куратор бачить речення, таблицю з колонкою на дисципліну й список на телефоні', async () => {
    renderWithProviders(<AbsenceReportPage />, { route: '/me/reports/absences?month=2026-10' });

    expect(await screen.findByRole('heading', { name: `У жовтні 4КІ1 пропустила 10${NBSP}год` }, WAIT)).toBeInTheDocument();
    expect(screen.getByText('Поважні — 4 год, неповажні — 6 год. Пропуски у 2 з 3 студентів.')).toBeInTheDocument();
    expect(asked).toEqual(['4КІ1 2026-10-01']);
    // одна група — без вибору групи
    expect(screen.queryByRole('combobox', { name: 'Група' })).not.toBeInTheDocument();
    expect(screen.getByText(/^4КІ1 · куратор Кренцін/)).toBeInTheDocument();

    const table = screen.getByRole('table', { name: /Пропуски 4КІ1: години студентів за дисциплінами/ });
    const headers = within(table).getAllByRole('columnheader').map((th) => th.textContent);
    expect(headers).toEqual(['Студент', 'Разом', 'БД', 'СТП']);
    const koval = within(table).getByRole('rowheader', { name: 'Ковальчишин Тарас' }).closest('tr');
    expect(koval).not.toBeNull();
    expect(within(koval as HTMLElement).getByText('усі неповажні')).toBeInTheDocument();
    expect(within(table).getByRole('rowheader', { name: /Антонюк Дарина/ })).toHaveTextContent('у групі з 12.10.2026');
    expect(within(table).getByRole('rowheader', { name: 'Разом' })).toBeInTheDocument();

    const list = screen.getByRole('list', { name: 'Пропуски 4КІ1 за студентами' });
    const items = within(list).getAllByRole('listitem');
    // спершу найбільше неповажних; без пропусків — окремим рядком
    expect(items[0]).toHaveTextContent('Ковальчишин Тарас');
    expect(items[0]).toHaveTextContent('БД 2 · СТП 4');
    expect(items[1]).toHaveTextContent('усі поважні');
    expect(items).toHaveLength(2);
    expect(screen.getByText('Без пропусків: 1')).toBeInTheDocument();
  });

  it('гортає місяці; порожній місяць — словами, без таблиці; наступного після поточного немає', async () => {
    const user = userEvent.setup();
    renderWithProviders(<AbsenceReportPage />, { route: '/me/reports/absences?month=2026-10' });
    await screen.findByRole('heading', { name: `У жовтні 4КІ1 пропустила 10${NBSP}год` }, WAIT);

    await user.click(screen.getByRole('button', { name: 'Попередній місяць' }));

    expect(await screen.findByRole('heading', { name: 'У вересні у 4КІ1 пропусків немає.' }, WAIT)).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Наступний місяць' }));
    await user.click(screen.getByRole('button', { name: 'Наступний місяць' }));
    await waitFor(() => expect(asked.at(-1)).toBe('4КІ1 2026-11-01'), WAIT);
    expect(screen.getByRole('button', { name: 'Наступний місяць' })).toBeDisabled();
  });

  it('куратор кількох груп перемикає групу; група в адресі', async () => {
    const user = userEvent.setup();
    me = curator([G1, G2]);
    renderWithProviders(<AbsenceReportPage />, { route: `/me/reports/absences?group=${G2.id}&month=2026-10` });

    expect(await screen.findByRole('heading', { name: `У жовтні 3КІ1 пропустила 10${NBSP}год` }, WAIT)).toBeInTheDocument();
    await user.click(screen.getByRole('combobox', { name: 'Група' }));
    await user.click(await screen.findByRole('option', { name: '4КІ1' }));

    expect(await screen.findByRole('heading', { name: `У жовтні 4КІ1 пропустила 10${NBSP}год` }, WAIT)).toBeInTheDocument();
    expect(asked).toEqual(['3КІ1 2026-10-01', '4КІ1 2026-10-01']);
  });

  it('завантажує звіт документом за групу й місяць сторінки', async () => {
    const user = userEvent.setup();
    let body: unknown = null;
    server.use(
      http.post(apiPath('/me/reports/group-absences'), async ({ request }) => {
        body = await request.json();
        expect(new URL(request.url).searchParams.get('format')).toBe('docx');
        return new HttpResponse('docx', {
          headers: {
            'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent('Пропуски.docx')}`,
            'X-Report-Job-Id': 'job-1',
          },
        });
      }),
    );
    renderWithProviders(<AbsenceReportPage />, { route: '/me/reports/absences?month=2026-10' });
    await screen.findByRole('heading', { name: `У жовтні 4КІ1 пропустила 10${NBSP}год` }, WAIT);

    await user.click(screen.getByRole('button', { name: 'Завантажити DOCX' }));

    await waitFor(() => expect(saveFile).toHaveBeenCalledTimes(1), WAIT);
    expect(body).toEqual({ groupId: G1.id, from: '2026-10-01', to: '2026-10-31' });
  });

  it('не куратор — пояснення замість звіту, без запиту', async () => {
    me = { ...ME };
    renderWithProviders(<AbsenceReportPage />, { route: '/me/reports/absences' });

    expect(await screen.findByText('Звіт про пропуски бачить куратор групи.', {}, WAIT)).toBeInTheDocument();
    expect(asked).toEqual([]);
  });

  it('помилка сервера — рядок помилки зі спробою ще раз', async () => {
    server.use(http.get(apiPath('/me/reports/absences'), () => problem({ status: 500, detail: 'Збій.' })));
    renderWithProviders(<AbsenceReportPage />, { route: '/me/reports/absences' });

    expect(await screen.findByRole('button', { name: /Спробувати ще раз/ }, WAIT)).toBeInTheDocument();
  });
});
