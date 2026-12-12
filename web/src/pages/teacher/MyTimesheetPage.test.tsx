import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TeacherTimesheetDto } from '@/api/timesheet';
import type * as files from '@/lib/files';
import { saveFile } from '@/lib/files';
import { publicMetaNow } from '@/mocks/handlers/meta';
import { KRENTSIN } from '@/mocks/handlers/public';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { resetMockStores } from '@/mocks/store';
import { renderWithProviders } from '@/test/render';
import MyTimesheetPage from './MyTimesheetPage';

vi.mock('@/lib/files', async (importOriginal) => ({
  ...(await importOriginal<typeof files>()),
  saveFile: vi.fn(() => Promise.resolve()),
}));
vi.setConfig({ testTimeout: 20_000 });

const WAIT = { timeout: 10_000 };
const NBSP = ' ';

function sheet(month: string, overrides: Partial<TeacherTimesheetDto> = {}): TeacherTimesheetDto {
  const day = (n: number, held: number, planned: number, pairs: number[]) => ({
    day: n,
    heldHours: held,
    plannedHours: planned,
    totalHours: held + planned,
    pairs,
  });
  return {
    month,
    today: '2026-11-20',
    teacher: KRENTSIN,
    daysInMonth: 30,
    hoursPerPair: 2,
    rows: [
      {
        group: { id: 'g1', code: '4КІ1', course: 4 },
        discipline: { id: 'd1', shortName: 'СТП', name: 'Сучасні технології проєктування', color: null },
        subgroup: 0,
        days: [day(2, 4, 0, [1, 2]), day(23, 0, 2, [1])],
        lessons: 3,
        heldHours: 4,
        plannedHours: 2,
        totalHours: 6,
        changeLessons: 1,
        additionalLessons: 0,
        stream: true,
        progress: { plan: 60, fact: 40, forecast: 60, status: 'ON_TRACK' },
      },
      {
        group: { id: 'g2', code: '3КІ1', course: 3 },
        discipline: { id: 'd2', shortName: 'ОП', name: 'Основи програмування', color: null },
        subgroup: 2,
        days: [day(9, 2, 0, [3])],
        lessons: 1,
        heldHours: 2,
        plannedHours: 0,
        totalHours: 2,
        changeLessons: 0,
        additionalLessons: 0,
        stream: false,
        progress: null,
      },
    ],
    totals: {
      lessons: 4,
      heldHours: 6,
      plannedHours: 2,
      totalHours: 8,
      changeLessons: 1,
      additionalLessons: 0,
      days: [day(2, 4, 0, [1, 2]), day(9, 2, 0, [3]), day(23, 0, 2, [1])],
    },
    ...overrides,
  };
}

let asked: string[] = [];

beforeEach(() => {
  resetMockStores();
  asked = [];
  server.use(
    http.get(apiPath('/public/meta'), () => HttpResponse.json({ ...publicMetaNow(), today: '2026-11-20' })),
    http.get(apiPath('/me/reports/timesheet'), ({ request }) => {
      const month = new URL(request.url).searchParams.get('month') ?? '';
      asked.push(month);
      if (month === '2026-12') {
        return HttpResponse.json(sheet(month, { rows: [], totals: { ...sheet(month).totals, heldHours: 0, plannedHours: 0, totalHours: 0, days: [] } }));
      }
      return HttpResponse.json(sheet(month));
    }),
  );
});
afterEach(() => vi.clearAllMocks());

describe('«Мій табель»', () => {
  it('одне речення про проведене, доріжка місяця й рядки з семестром з обліку', async () => {
    renderWithProviders(<MyTimesheetPage />, { route: '/me/timesheet' });

    expect(await screen.findByRole('heading', { name: `Проведено 6${NBSP}год` }, WAIT)).toBeInTheDocument();
    expect(screen.getByText(/^Ще 2.год за розкладом до кінця місяця$/)).toBeInTheDocument();
    expect(asked).toEqual(['2026-11']);
    // доріжка місяця для читача екрана — реченнями
    expect(screen.getByText(/2 листопада: проведено 4.год, 1 і 2 пара\. 9 листопада/)).toBeInTheDocument();

    const table = screen.getByRole('table', { name: /Табель за листопад 2026/ });
    expect(within(table).getByRole('rowheader', { name: /4КІ1/ })).toHaveTextContent('Сучасні технології проєктування');
    expect(within(table).getByRole('rowheader', { name: /3КІ1, підгрупа 2/ })).toBeInTheDocument();
    expect(within(table).getByText(/^40 з 60.год$/)).toBeInTheDocument();
    expect(within(table).getByText('За планом')).toBeInTheDocument();
    expect(within(table).getByText('Поза навантаженням групи')).toBeInTheDocument();
    expect(within(table).getByText('1 за розпорядженням, потокові пари')).toBeInTheDocument();
    expect(within(table).getByRole('rowheader', { name: 'Разом' })).toBeInTheDocument();
    expect(screen.getByText('Потокова пара рахується в кожній групі потоку, як в обліку годин.')).toBeInTheDocument();
    // телефонний список: ті самі рядки
    expect(screen.getByRole('list', { name: 'Табель за листопад 2026' })).toBeInTheDocument();
  });

  it('гортає місяці; порожній місяць — словами й кнопкою назад до поточного', async () => {
    const user = userEvent.setup();
    renderWithProviders(<MyTimesheetPage />, { route: '/me/timesheet' });
    await screen.findByRole('heading', { name: `Проведено 6${NBSP}год` }, WAIT);

    await user.click(screen.getByRole('button', { name: 'Наступний місяць' }));

    expect(await screen.findByText('У грудні у вашому розкладі пар немає.', {}, WAIT)).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Завантажити документ' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Наступний місяць' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'До поточного місяця' }));
    expect(await screen.findByRole('heading', { name: `Проведено 6${NBSP}год` }, WAIT)).toBeInTheDocument();
    expect(asked).toEqual(['2026-11', '2026-12', '2026-11']);
  });

  it('місяць з адреси, а некоректний — поточний', async () => {
    renderWithProviders(<MyTimesheetPage />, { route: '/me/timesheet?month=2026-10' });
    await screen.findByRole('heading', { name: `Проведено 6${NBSP}год` }, WAIT);
    expect(asked).toEqual(['2026-10']);
  });

  it('завантажує табель документом за місяць сторінки', async () => {
    const user = userEvent.setup();
    let body: unknown = null;
    server.use(
      http.post(apiPath('/me/reports/teacher-timesheet'), async ({ request }) => {
        body = await request.json();
        expect(new URL(request.url).searchParams.get('format')).toBe('xlsx');
        return new HttpResponse('xlsx', {
          headers: {
            'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent('Табель.xlsx')}`,
            'X-Report-Job-Id': 'job-1',
          },
        });
      }),
    );
    renderWithProviders(<MyTimesheetPage />, { route: '/me/timesheet' });
    await screen.findByRole('heading', { name: `Проведено 6${NBSP}год` }, WAIT);

    await user.click(screen.getByRole('button', { name: 'Завантажити XLSX' }));

    await waitFor(() => expect(saveFile).toHaveBeenCalledTimes(1), WAIT);
    expect(body).toEqual({ teacherId: KRENTSIN.id, month: '2026-11' });
  });

  it('обліковий запис без викладача: пояснення замість табеля', async () => {
    server.use(
      http.get(apiPath('/me/reports/timesheet'), () =>
        problem({ status: 403, slug: 'forbidden', detail: 'Не повʼязано.', code: 'ACCOUNT_NOT_LINKED_TO_TEACHER' }),
      ),
    );
    renderWithProviders(<MyTimesheetPage />, { route: '/me/timesheet' });

    expect(await screen.findByText('Обліковий запис ще не повʼязаний з викладачем.', {}, WAIT)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Наступний місяць' })).not.toBeInTheDocument();
  });

  it('інша помилка — один рядок помилки сторінки зі спробою ще раз', async () => {
    server.use(http.get(apiPath('/me/reports/timesheet'), () => problem({ status: 500, detail: 'Збій.' })));
    renderWithProviders(<MyTimesheetPage />, { route: '/me/timesheet' });

    expect(await screen.findByRole('button', { name: /Спробувати ще раз/ }, WAIT)).toBeInTheDocument();
  });
});
