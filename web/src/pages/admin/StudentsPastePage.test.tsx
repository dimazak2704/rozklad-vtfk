import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import type { BulkStudentsRequest, GroupStudentDto } from '@/api/types';
import { groupNamed } from '@/mocks/fixtures';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import StudentsPastePage from './StudentsPastePage';

const group = groupNamed('4КІ1');
const CLEAN = ['ПІБ\tНомер залікової книжки\tФінансування\tПідгрупа', 'Нестеренко Ілля Олегович\tКІ-26-900\tконтракт\t1', 'Кириленко Мирослава Андріївна\t\tбюджет\t2'].join(
  '\n',
);
const WITH_ERROR = `${CLEAN}\nПомилка\t\tгроші\t7`;

/** countLabel ставить нерозривний пробіл між числом і словом. */
const SAVE_TWO = /^Зберегти 2\sстуденти$/;

const roster = () => api.get<GroupStudentDto[]>(`/admin/groups/${group.id}/students`);

/** Вставка — як з буфера: одним значенням, без набору по літері. */
function paste(text: string) {
  fireEvent.change(screen.getByRole('textbox', { name: /Рядки з таблиці/ }), { target: { value: text } });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-19T08:00:00Z'));
});
afterEach(() => vi.useRealTimers());

describe('вставка списку групи', () => {
  it('без групи й тексту — пояснення, запиту немає', async () => {
    const user = userEvent.setup();
    renderWithProviders(<StudentsPastePage />, { route: '/admin/students/paste' });
    await user.click(screen.getByRole('button', { name: 'Перевірити' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Оберіть групу, у яку вставляєте список.');
  });

  it('перевірка показує рядки з помилками першими; зберегти не можна, доки їх не виправлено', async () => {
    const user = userEvent.setup();
    renderWithProviders(<StudentsPastePage />, { route: `/admin/students/paste?group=${group.id}` });
    paste(WITH_ERROR);
    await user.click(screen.getByRole('button', { name: 'Перевірити' }));
    const table = await screen.findByRole('table', { name: 'Рядки вставленого списку' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows[0]).toHaveTextContent('Помилка');
    expect(rows[0]).toHaveTextContent(/Фінансування: /);
    expect(within(table).getAllByText('Новий')).toHaveLength(2);
    expect(screen.getByText(/2 нових, 1 рядок з помилками/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Спершу виправте помилки' })).toBeDisabled();
    expect(await roster()).toHaveLength(24);
  });

  it('чиста вставка: перевірка, потім збереження; повтор — без змін', { timeout: 20_000 }, async () => {
    const sent: boolean[] = [];
    server.use(
      http.post(apiPath('/admin/students/bulk'), ({ request }) => {
        sent.push(new URL(request.url).searchParams.get('dryRun') === 'true');
        return undefined;
      }),
    );
    const user = userEvent.setup();
    renderWithProviders(<StudentsPastePage />, { route: `/admin/students/paste?group=${group.id}` });
    paste(CLEAN);
    const textarea = screen.getByRole('textbox', { name: /Рядки з таблиці/ });
    textarea.focus();
    await user.keyboard('{Control>}{Enter}{/Control}');
    await user.click(await screen.findByRole('button', { name: SAVE_TWO }));

    expect(await screen.findByRole('link', { name: 'Відкрити список 4КІ1' })).toHaveAttribute('href', `/admin/students?group=${group.id}`);
    expect(within(screen.getByRole('table', { name: 'Рядки вставленого списку' })).getAllByText('Додано')).toHaveLength(2);
    expect(sent).toEqual([true, false]);
    expect(await roster()).toHaveLength(26);

    paste(CLEAN);
    await user.click(screen.getByRole('button', { name: 'Перевірити' }));
    expect(await screen.findByRole('button', { name: 'Нічого зберігати' })).toBeDisabled();
  });

  it('після перевірки текст змінився — зберегти не пропонуємо, доки не перевірено знову', async () => {
    const user = userEvent.setup();
    renderWithProviders(<StudentsPastePage />, { route: `/admin/students/paste?group=${group.id}` });
    paste(CLEAN);
    await user.click(screen.getByRole('button', { name: 'Перевірити' }));
    await screen.findByRole('button', { name: SAVE_TWO });
    paste(`${CLEAN}\n`);
    expect(screen.queryByRole('button', { name: /Зберегти/ })).not.toBeInTheDocument();
    expect(screen.getByText(/Дані змінилися після перевірки/)).toBeInTheDocument();
  });

  it('сервер відмовив при збереженні (422 з рядками) — показуємо рядки й причину', async () => {
    server.use(
      http.post(apiPath('/admin/students/bulk'), async ({ request }) => {
        if (new URL(request.url).searchParams.get('dryRun') === 'true') return undefined;
        const body = (await request.clone().json()) as BulkStudentsRequest;
        expect(body.groupId).toBe(group.id);
        return HttpResponse.json(
          {
            status: 422,
            code: 'STUDENT_PASTE_INVALID',
            detail: 'У вставці є помилки (рядків: 1). Нічого не збережено.',
            rows: [
              {
                line: 2,
                action: 'ERROR',
                studentId: null,
                lastName: 'Нестеренко',
                firstName: 'Ілля',
                middleName: 'Олегович',
                recordBookNo: 'КІ-26-900',
                email: null,
                funding: 'CONTRACT',
                subgroup: 1,
                changes: [],
                errors: [{ column: 'recordBookNo', message: 'Номер щойно зайняв інший студент.' }],
              },
            ],
          },
          { status: 422, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }),
    );
    const user = userEvent.setup();
    renderWithProviders(<StudentsPastePage />, { route: `/admin/students/paste?group=${group.id}` });
    paste(CLEAN);
    await user.click(screen.getByRole('button', { name: 'Перевірити' }));
    await user.click(await screen.findByRole('button', { name: SAVE_TWO }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Нічого не збережено');
    await waitFor(() => expect(screen.getByText('№ залікової: Номер щойно зайняв інший студент.')).toBeInTheDocument());
  });
});
