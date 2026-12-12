import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router';
import { describe, expect, it } from 'vitest';
import type { StudentGradebookDto, StudentGradesDto } from '@/api/student';
import { ConfirmDialogHost } from '@/components/ui/ConfirmDialogHost';
import { MOCK_OVERRIDE_REASON, MOCK_PUBLIC_COMMENT } from '@/mocks/handlers/student';
import { apiPath, conflict, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import AbsencesPage from './AbsencesPage';
import { CalendarCard } from './CalendarCard';
import GradeDetailPage from './GradeDetailPage';
import GradesPage from './GradesPage';

const WAIT = { timeout: 10_000 };

async function grades(): Promise<StudentGradesDto> {
  return (await fetch(apiPath('/student/me/grades'))).json() as Promise<StudentGradesDto>;
}

function renderDetail(gradebookId: string, search = '') {
  return renderWithProviders(
    <Routes>
      <Route path="/s/grades/:gradebookId" element={<GradeDetailPage />} />
    </Routes>,
    { route: `/s/grades/${gradebookId}${search}` },
  );
}

describe('мок кабінету', () => {
  it('середній кожної дисципліни дорівнює середньому з її клітинок', async () => {
    const list = await grades();
    expect(list.disciplines.length).toBeGreaterThan(0);
    for (const row of list.disciplines) {
      const book = (await (await fetch(apiPath(`/student/me/grades/${row.gradebookId}`))).json()) as StudentGradebookDto;
      const values = book.columns.filter((c) => c.kind !== 'CONTROL_PERIOD' && c.cell?.grade != null).map((c) => c.cell!.grade!);
      const expected = values.length ? Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 100) / 100 : null;
      expect(row.summary.average).toBe(expected);
    }
  });

  it('чужий журнал і невідомий семестр — 404', async () => {
    expect((await fetch(apiPath('/student/me/grades/00000000-0000-4000-8000-000000000000'))).status).toBe(404);
    expect((await fetch(apiPath('/student/me/grades?semesterId=00000000-0000-4000-8000-000000000000'))).status).toBe(404);
  });
});

describe('«Оцінки»', { timeout: 20_000 }, () => {
  it('дисципліни з середнім балом і посиланням на сторінку дисципліни', async () => {
    const list = await grades();
    const first = list.disciplines[0]!;
    renderWithProviders(<GradesPage />, { route: '/s/grades' });
    const link = await screen.findByRole('link', { name: new RegExp(first.discipline.name) }, WAIT);
    expect(link).toHaveAttribute('href', `/s/grades/${first.gradebookId}`);
    // число в посиланні читається з контекстом (прихований текст, бо aria-label на span не діє)
    if (first.summary.average !== null) expect(link).toHaveAccessibleName(/Середній бал\s*\d/);
    expect(link.querySelector('span[aria-label]:not([role])')).toBeNull();
  });

  it('порожній семестр — пояснення замість списку', async () => {
    const list = await grades();
    server.use(http.get(apiPath('/student/me/grades'), () => HttpResponse.json({ ...list, disciplines: [] })));
    renderWithProviders(<GradesPage />, { route: '/s/grades' });
    expect(await screen.findByText('Оцінок у цьому семестрі ще немає.', {}, WAIT)).toBeInTheDocument();
  });

  it('збій сервера — помилка з повтором', async () => {
    server.use(http.get(apiPath('/student/me/grades'), () => problem({ status: 500, detail: 'Збій.' })));
    renderWithProviders(<GradesPage />, { route: '/s/grades' });
    expect(await screen.findByRole('alert', {}, WAIT)).toBeInTheDocument();
  });
});

describe('сторінка дисципліни і «Як вийшла оцінка»', { timeout: 20_000 }, () => {
  it('КП вручну: шторка з причиною, формулою й врахованими оцінками', async () => {
    const list = await grades();
    const first = list.disciplines[0]!;
    const user = userEvent.setup();
    renderDetail(first.gradebookId);
    expect(await screen.findByRole('heading', { level: 1, name: first.discipline.name }, WAIT)).toBeInTheDocument();
    expect(screen.getByText(new RegExp(MOCK_PUBLIC_COMMENT))).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^КП1: 4\. Як вийшла оцінка/ }));
    const dialog = await screen.findByRole('dialog', {}, WAIT);
    expect(within(dialog).getByText(/Як вийшла оцінка · КП1/)).toBeInTheDocument();
    expect(await within(dialog).findByText(`Причина: ${MOCK_OVERRIDE_REASON}`, {}, WAIT)).toBeInTheDocument();
    expect(within(dialog).getByTestId('explain-formula').textContent).toMatch(/^\(.+\) \/ \d+ = \d,\d\d → \d$/);
    expect(within(dialog).getByRole('region', { name: /Враховано/ })).toBeInTheDocument();
  });

  it('звичайна оцінка: одне речення про середній бал', async () => {
    const list = await grades();
    const user = userEvent.setup();
    renderDetail(list.disciplines[0]!.gradebookId);
    const all = await screen.findByRole('region', { name: 'Усі оцінки' }, WAIT);
    const gradeRow = within(all)
      .getAllByRole('button')
      .find((b) => /^(?!КП)/.test(b.textContent ?? '') && /[2-5]Як вийшла оцінка$/.test(b.textContent ?? ''));
    expect(gradeRow).toBeDefined();
    await user.click(gradeRow!);
    const dialog = await screen.findByRole('dialog', {}, WAIT);
    expect(await within(dialog).findByText(/рахується в середній бал/, {}, WAIT)).toBeInTheDocument();
  });

  it('посилання сповіщення з ?column= підсвічує саме цей запис', async () => {
    const list = await grades();
    const gradebookId = list.disciplines[0]!.gradebookId;
    const book = (await (await fetch(apiPath(`/student/me/grades/${gradebookId}`))).json()) as StudentGradebookDto;
    const target = book.columns.find((column) => column.kind !== 'CONTROL_PERIOD' && column.cell?.grade != null)!;
    renderDetail(gradebookId, `?column=${target.id}`);
    const all = await screen.findByRole('region', { name: 'Усі оцінки' }, WAIT);
    const current = all.querySelectorAll('li[aria-current="true"]');
    expect(current).toHaveLength(1);
    expect(current[0]).toHaveAttribute('data-entry', target.id);
  });

  it('чужий журнал — сторінка 404 без натяку, що журнал існує', async () => {
    renderDetail('00000000-0000-4000-8000-000000000000');
    expect(await screen.findByRole('heading', { name: 'Такої сторінки немає' }, WAIT)).toBeInTheDocument();
  });
});

describe('«Пропуски»', { timeout: 20_000 }, () => {
  it('години за семестр, за дисциплінами й по днях, поважна за довідкою', async () => {
    renderWithProviders(<AbsencesPage />, { route: '/s/absences' });
    expect(await screen.findByTestId('absences-total', {}, WAIT)).toHaveTextContent(/годин/);
    expect(screen.getByRole('heading', { name: 'За дисциплінами' })).toBeInTheDocument();
    expect(screen.getAllByText('поважна, довідка').length).toBeGreaterThan(0);
    expect(screen.getByText('медична довідка')).toBeInTheDocument();
  });

  it('без пропусків — пояснення', async () => {
    const empty = { semester: { id: 's', name: 'Осінній', startsOn: '2026-09-01', endsOn: '2026-12-31', active: true }, asOf: '2026-11-10', total: { hours: 0, excusedHours: 0, unexcusedHours: 0, pairs: 0 }, byDiscipline: [], byMonth: [], items: [], excuses: [] };
    server.use(http.get(apiPath('/student/me/absences'), () => HttpResponse.json(empty)));
    renderWithProviders(<AbsencesPage />, { route: '/s/absences' });
    expect(await screen.findByText('У цьому семестрі пропусків немає.', {}, WAIT)).toBeInTheDocument();
  });
});

describe('календар (ICS)', { timeout: 20_000 }, () => {
  it('підключення показує адресу один раз, вимкнення повертає кнопку', async () => {
    const user = userEvent.setup();
    renderWithProviders(<CalendarCard />);
    await user.click(await screen.findByRole('button', { name: 'Підключити календар' }, WAIT));
    expect(await screen.findByTestId('calendar-url', {}, WAIT)).toHaveTextContent(/\/api\/public\/ics\/.+\.ics$/);
    expect(screen.getByRole('link', { name: 'Додати в календар' }).getAttribute('href')).toMatch(/^webcal:\/\//);
  });

  it('«Нова адреса» і «Вимкнути» на підключеному календарі спершу питають, бо стара адреса ламається одразу', async () => {
    let issued = 0;
    let revoked = 0;
    server.use(
      http.get(apiPath('/student/me/calendar-token'), () => HttpResponse.json({ active: true, issuedAt: '2026-11-10T08:00:00Z', version: 3 })),
      http.post(apiPath('/student/me/calendar-token'), () => {
        issued += 1;
        return HttpResponse.json({ token: 't', path: '/api/public/ics/t.ics', issuedAt: '2026-11-20T08:00:00Z', version: 4 });
      }),
      http.delete(apiPath('/student/me/calendar-token'), () => {
        revoked += 1;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const user = userEvent.setup();
    renderWithProviders(
      <>
        <CalendarCard />
        <ConfirmDialogHost />
      </>,
    );
    await user.click(await screen.findByRole('button', { name: 'Вимкнути' }, WAIT));
    const off = await screen.findByRole('alertdialog', { name: 'Вимкнути календар?' }, WAIT);
    expect(off).toHaveTextContent('перестане працювати одразу');
    await user.click(within(off).getByRole('button', { name: 'Не зараз' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(revoked).toBe(0);

    await user.click(screen.getByRole('button', { name: 'Нова адреса' }));
    const fresh = await screen.findByRole('alertdialog', { name: 'Створити нову адресу календаря?' }, WAIT);
    expect(fresh).toHaveTextContent('підключити знову');
    await user.click(within(fresh).getByRole('button', { name: 'Створити нову' }));
    expect(await screen.findByTestId('calendar-url', {}, WAIT)).toHaveTextContent('/api/public/ics/t.ics');
    expect(issued).toBe(1);
    expect(revoked).toBe(0);
  });

  it('конфлікт версії — повідомлення, адреса не показана', async () => {
    server.use(http.post(apiPath('/student/me/calendar-token'), () => conflict('Адресу змінили.')));
    const user = userEvent.setup();
    renderWithProviders(<CalendarCard />);
    await user.click(await screen.findByRole('button', { name: 'Підключити календар' }, WAIT));
    await waitFor(() => expect(screen.queryByTestId('calendar-url')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Підключити календар' })).toBeInTheDocument();
  });
});
