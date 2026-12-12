import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import type { GroupStudentDto, StudentDetailDto, SubgroupAssignmentDto } from '@/api/types';
import { ConfirmDialogHost } from '@/components/ui/ConfirmDialogHost';
import { ACTIVE_SEMESTER, groupNamed } from '@/mocks/fixtures';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import StudentsPage from './StudentsPage';

const group = groupNamed('4КІ1');

function renderPage(route: string) {
  return renderWithProviders(
    <>
      <StudentsPage />
      <ConfirmDialogHost />
    </>,
    { route },
  );
}

const roster = () => api.get<GroupStudentDto[]>(`/admin/groups/${group.id}/students`);

beforeEach(() => {
  // шторка (vaul) захоплює вказівник, jsdom цього не вміє
  Element.prototype.setPointerCapture ??= () => undefined;
  // «сьогодні» і для сторінки, і для мока: після переведення, після початку академвідпустки
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-19T08:00:00Z'));
});
afterEach(() => vi.useRealTimers());

describe('сторінка «Студенти»', () => {
  it('список групи на сьогодні з підгрупою й фінансуванням; пошук на місці', async () => {
    const user = userEvent.setup();
    renderPage(`/admin/students?group=${group.id}`);
    const table = await screen.findByRole('table', { name: 'Студенти 4КІ1' });
    await waitFor(() => expect(within(table).getAllByRole('rowheader')).toHaveLength(24));
    expect(screen.getByText(/Сьогодні в 4КІ1 24 студенти/)).toBeInTheDocument();
    expect(await within(table).findByRole('columnheader', { name: 'Підгрупа' })).toBeInTheDocument();
    // переведений посеред року — з датою й причиною прямо в рядку
    expect(within(table).getByText(/з 05\.10\.2026 · переведення/)).toBeInTheDocument();

    const first = (await roster())[0] as GroupStudentDto;
    await user.type(screen.getByRole('searchbox', { name: 'Пошук студента' }), first.student.recordBookNo ?? '');
    await waitFor(() => expect(within(table).getAllByRole('rowheader')).toHaveLength(1));
    expect(within(table).getByRole('rowheader')).toHaveTextContent(first.student.fullName);
  });

  it('без групи — усі студенти зі станом: видно й академвідпустку', async () => {
    renderPage('/admin/students');
    const table = await screen.findByRole('table', { name: 'Усі студенти' });
    expect(await within(table).findByText('Академвідпустка')).toBeInTheDocument();
    expect(within(table).getAllByText('Навчається').length).toBeGreaterThan(0);
  });

  it('картка: історія навчання; академвідпустка з дати; відмова сервера — у формі', { timeout: 20_000 }, async () => {
    const user = userEvent.setup();
    const { student } = (await roster())[2] as GroupStudentDto;
    renderPage(`/admin/students?group=${group.id}&student=${student.id}`);
    const card = await screen.findByRole('dialog', { name: student.fullName });
    expect(await within(card).findByRole('list', { name: 'Історія навчання' })).toHaveTextContent('4КІ1 · зараз');

    await user.click(within(card).getByRole('button', { name: 'Змінити' }));
    let dialog = await screen.findByRole('dialog', { name: `Навчання: ${student.shortName}` });
    await user.click(within(dialog).getByRole('radio', { name: 'Перевести в іншу групу' }));
    await user.click(within(dialog).getByRole('button', { name: 'Зберегти зміну' }));
    // підказка в порожньому полі й помилка під ним
    expect(await within(dialog).findAllByText('Оберіть групу')).toHaveLength(2);

    // дата раніше за початок навчання в групі — правило сервера
    await user.click(within(dialog).getByRole('radio', { name: 'Оформити академвідпустку' }));
    const date = within(dialog).getByRole('textbox', { name: /У відпустці з/ });
    await user.clear(date);
    await user.type(date, '01.08.2026');
    await user.tab();
    await user.click(within(dialog).getByRole('button', { name: 'Зберегти зміну' }));
    expect(await within(dialog).findByRole('alert')).not.toBeEmptyDOMElement();

    await user.clear(date);
    await user.type(date, '19.11.2026');
    await user.tab();
    await user.click(within(dialog).getByRole('button', { name: 'Зберегти зміну' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: `Навчання: ${student.shortName}` })).not.toBeInTheDocument());
    const saved = await api.get<StudentDetailDto>(`/admin/students/${student.id}`);
    expect(saved.student.status).toBe('ACADEMIC_LEAVE');
    expect(saved.memberships.at(-1)).toMatchObject({ validTo: '2026-11-18', endReason: 'LEAVE' });
    expect(await within(card).findByText('Академвідпустка')).toBeInTheDocument();

    // після відпустки пропонується лише поновлення
    await user.click(within(card).getByRole('button', { name: 'Змінити' }));
    dialog = await screen.findByRole('dialog', { name: `Навчання: ${student.shortName}` });
    expect(within(dialog).getByText('Поновити')).toBeInTheDocument();
    expect(within(dialog).queryByRole('radio')).not.toBeInTheDocument();
  });

  it('картка: новий запис фінансування з дати', async () => {
    const user = userEvent.setup();
    const { student } = (await roster())[0] as GroupStudentDto;
    renderPage(`/admin/students?student=${student.id}`);
    const card = await screen.findByRole('dialog', { name: student.fullName });
    await user.click(await within(card).findByRole('button', { name: 'Додати запис' }));
    const dialog = await screen.findByRole('dialog', { name: `Фінансування: ${student.shortName}` });
    await user.click(within(dialog).getByRole('radio', { name: 'Інше' }));
    await user.click(within(dialog).getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: `Фінансування: ${student.shortName}` })).not.toBeInTheDocument());
    expect(await within(card).findByRole('list', { name: 'Історія фінансування' })).toHaveTextContent('Інше з 19.11.2026');
  });

  it('новий студент одразу в групі: перевірка полів, потім картка', { timeout: 20_000 }, async () => {
    const user = userEvent.setup();
    renderPage(`/admin/students?group=${group.id}`);
    await screen.findByRole('table', { name: 'Студенти 4КІ1' });
    await user.click(screen.getByRole('button', { name: 'Додати студента' }));
    const dialog = await screen.findByRole('dialog', { name: 'Новий студент' });
    await user.click(within(dialog).getByRole('button', { name: 'Додати студента' }));
    expect(await within(dialog).findByText('Вкажіть прізвище')).toBeInTheDocument();
    await user.type(within(dialog).getByRole('textbox', { name: /^Прізвище/ }), 'Тестовенко');
    await user.type(within(dialog).getByRole('textbox', { name: /^Імʼя/ }), 'Остап');
    await user.type(within(dialog).getByRole('textbox', { name: /^E-mail/ }), 'не-адреса');
    await user.click(within(dialog).getByRole('button', { name: 'Додати студента' }));
    expect(await within(dialog).findByText('Адреса має вигляд name@example.com')).toBeInTheDocument();
    await user.clear(within(dialog).getByRole('textbox', { name: /^E-mail/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Додати студента' }));

    expect(await screen.findByRole('dialog', { name: 'Тестовенко Остап' })).toBeInTheDocument();
    expect((await roster()).some((r) => r.student.fullName === 'Тестовенко Остап')).toBe(true);
  });
});

describe('підгрупи групи', () => {
  const list = () => api.get<SubgroupAssignmentDto[]>(`/admin/groups/${group.id}/student-subgroups`, { semesterId: ACTIVE_SEMESTER.id });

  it('перемикач у рядку, «Зберегти» шле лише змінених з дати', { timeout: 20_000 }, async () => {
    const user = userEvent.setup();
    const { student } = (await roster())[0] as GroupStudentDto;
    renderPage(`/admin/students?group=${group.id}&view=subgroups`);
    const radios = await screen.findByRole('radiogroup', { name: `Підгрупа: ${student.shortName}` });
    expect(within(radios).getByRole('radio', { name: '1' })).toBeChecked();
    await user.click(within(radios).getByRole('radio', { name: '2' }));
    expect(screen.getByText(/змінено 1 студент/)).toBeInTheDocument();
    expect(screen.getByText('було: 1 підгрупа')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Зберегти підгрупи' }));

    await waitFor(() => expect(screen.queryByText(/змінено/)).not.toBeInTheDocument());
    const rows = (await list()).filter((r) => r.studentId === student.id);
    expect(rows.map((r) => [r.subgroupNumber, r.validFrom, r.validTo])).toEqual(
      expect.arrayContaining([
        [1, ACTIVE_SEMESTER.startsOn, '2026-11-18'],
        [2, '2026-11-19', null],
      ]),
    );
  });

  it('відмову сервера по рядку показує з іменем студента; зміни лишаються', async () => {
    server.use(
      http.put(apiPath('/admin/groups/:id/student-subgroups'), () =>
        HttpResponse.json(
          { status: 400, detail: 'Перевірте поділ.', errors: [{ field: 'items[0].studentId', message: 'Студент не навчається в групі в цьому семестрі.' }] },
          { status: 400, headers: { 'Content-Type': 'application/problem+json' } },
        ),
      ),
    );
    const user = userEvent.setup();
    const { student } = (await roster())[1] as GroupStudentDto;
    renderPage(`/admin/students?group=${group.id}&view=subgroups`);
    const radios = await screen.findByRole('radiogroup', { name: `Підгрупа: ${student.shortName}` });
    await user.click(within(radios).getByRole('radio', { name: 'Без поділу' }));
    await user.click(screen.getByRole('button', { name: 'Зберегти підгрупи' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(`${student.shortName}: Студент не навчається в групі в цьому семестрі.`);
    expect(within(radios).getByRole('radio', { name: 'Без поділу' })).toBeChecked();
  });

  it('«Навпіл за списком» заповнює чернетку, «Скинути» її прибирає', async () => {
    const user = userEvent.setup();
    renderPage(`/admin/students?group=${group.id}&view=subgroups`);
    const half = await screen.findByRole('button', { name: 'Поділити навпіл за списком' });
    await waitFor(() => expect(half).toBeEnabled());
    await user.click(half);
    // типовий поділ демо-групи вже майже навпіл: змінюється лише кілька рядків
    expect(screen.getByText(/змінено/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Скинути' }));
    expect(screen.queryByText(/змінено/)).not.toBeInTheDocument();
  });
});
