import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { JournalTodayDto } from '@/api/attendance';
import type { SearchHitDto } from '@/api/search';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { useCommandStore } from '@/stores/commands';
import { renderWithProviders } from '@/test/render';
import { CommandPalette } from './CommandPalette';

// роль змінюється в кожному тесті: персонал, студент, гість
const who = vi.hoisted(() => ({ roles: [] as string[] }));
vi.mock('@/auth/useCurrentUser', () => ({
  useCurrentUser: () => ({
    status: who.roles.length > 0 ? 'authenticated' : 'anonymous',
    user: who.roles.length > 0 ? { id: `account-${who.roles.join('-')}`, username: 'u', name: 'U', email: null, roles: who.roles } : null,
    roles: who.roles,
    isAdmin: who.roles.includes('ADMIN'),
    isTeacher: who.roles.includes('TEACHER'),
    isStudent: who.roles.includes('STUDENT'),
    hasRole: (...roles: string[]) => roles.some((role) => who.roles.includes(role)),
  }),
}));

const GRADEBOOK = '11111111-1111-4111-8111-111111111111';
const STUDENT = '22222222-2222-4222-8222-222222222222';
const TEACHER = '33333333-3333-4333-8333-333333333333';

// ЗГЕНЕРОВАНІ імена: синтетичні дані тесту
const STAFF_HITS: SearchHitDto[] = [
  { type: 'GRADEBOOK', id: GRADEBOOK, label: 'Компʼютерні мережі', sublabel: '4КІ1', hint: 'куратор', url: `/me/journal/${GRADEBOOK}`, avatarUrl: null },
  { type: 'STUDENT', id: STUDENT, label: 'Коштестенко Олег', sublabel: '4КІ1', hint: null, url: `/me/curator/g/students/${STUDENT}`, avatarUrl: null },
  { type: 'TEACHER', id: TEACHER, label: 'Комарченко Т.Т.', sublabel: null, hint: null, url: `/t/${TEACHER}`, avatarUrl: null },
];

let staffCalls: string[] = [];
let studentCalls: string[] = [];

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname + location.search}</output>;
}

function open(query: string) {
  useCommandStore.getState().setOpen(true, query);
  return renderWithProviders(
    <>
      <CommandPalette />
      <Where />
    </>,
  );
}

beforeEach(() => {
  staffCalls = [];
  studentCalls = [];
  server.use(
    http.get(apiPath('/me/search'), ({ request }) => {
      staffCalls.push(new URL(request.url).searchParams.get('q') ?? '');
      return HttpResponse.json(STAFF_HITS);
    }),
    http.get(apiPath('/student/search'), ({ request }) => {
      studentCalls.push(new URL(request.url).searchParams.get('q') ?? '');
      return HttpResponse.json([
        { type: 'DISCIPLINE', id: GRADEBOOK, label: 'Компʼютерні мережі', sublabel: '4КІ1', hint: null, url: `/s/grades/${GRADEBOOK}`, avatarUrl: null },
      ] satisfies SearchHitDto[]);
    }),
    // поза тестами швидких дій — пар сьогодні немає, а Telegram вимкнено
    http.get(apiPath('/me/journal/today'), () => HttpResponse.json({ serverTime: '2026-11-20T08:00:00Z', date: '2026-11-20', pairs: [] } satisfies JournalTodayDto)),
  );
});

afterEach(() => {
  who.roles = [];
  useCommandStore.getState().setOpen(false);
});

describe('CommandPalette: приватний пошук', () => {
  it('персонал бачить «Журнали», «Студенти» й «Викладачі» з приватного пошуку', async () => {
    who.roles = ['TEACHER'];
    open('ко');
    const journals = await screen.findByRole('group', { name: 'Журнали' }, { timeout: 3000 });
    const journal = within(journals).getByRole('option', { name: /Компʼютерні мережі/ });
    expect(journal).toHaveTextContent('4КІ1');
    expect(journal).toHaveTextContent('куратор');
    expect(within(screen.getByRole('group', { name: 'Студенти' })).getByRole('option', { name: /Коштестенко Олег/ })).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: 'Викладачі' })).getByRole('option', { name: /Комарченко Т\.Т\./ })).toBeInTheDocument();
    expect(staffCalls).toContain('ко');
    expect(studentCalls).toEqual([]);
  });

  it('вибір студента відкриває його адресу з відповіді сервера', async () => {
    who.roles = ['TEACHER'];
    open('ко');
    const student = await screen.findByRole('option', { name: /Коштестенко Олег/ }, { timeout: 3000 });
    await userEvent.click(student);
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(`/me/curator/g/students/${STUDENT}`));
  });

  it('Enter відкриває верхнє влучання, а не рядок, виділений до відповіді сервера', async () => {
    who.roles = ['ADMIN'];
    open('ко');
    await screen.findByRole('group', { name: 'Журнали' }, { timeout: 3000 });
    await waitFor(() => expect(screen.getByRole('option', { name: /Компʼютерні мережі/ })).toHaveAttribute('aria-selected', 'true'));
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(`/me/journal/${GRADEBOOK}`));
  });

  it('персоналу викладачів дає лише приватний пошук, без нечітких публічних збігів', async () => {
    who.roles = ['ADMIN'];
    open('Кренц');
    const teachers = await screen.findByRole('group', { name: 'Викладачі' }, { timeout: 3000 });
    await waitFor(() => expect(within(teachers).getAllByRole('option')).toHaveLength(1));
    expect(within(teachers).getByRole('option', { name: /Комарченко/ })).toBeInTheDocument();
  });

  it('студент шукає лише свої дисципліни й ніколи не питає пошук персоналу', async () => {
    who.roles = ['STUDENT'];
    open('ко');
    const mine = await screen.findByRole('group', { name: 'Мої дисципліни' }, { timeout: 3000 });
    expect(within(mine).getByRole('option', { name: /Компʼютерні мережі/ })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Студенти' })).not.toBeInTheDocument();
    expect(staffCalls).toEqual([]);
    expect(studentCalls).toContain('ко');
  });

  it('гість не надсилає приватних запитів', async () => {
    open('ко');
    await screen.findByRole('listbox', { name: 'Результати пошуку' });
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(staffCalls).toEqual([]);
    expect(studentCalls).toEqual([]);
  });

  it('один символ сервер не шукає: запиту немає', async () => {
    who.roles = ['ADMIN'];
    open('к');
    await screen.findByRole('listbox', { name: 'Результати пошуку' });
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(staffCalls).toEqual([]);
  });

  it('збій приватного пошуку пояснюється, а сторінки шукаються далі', async () => {
    who.roles = ['ADMIN'];
    server.use(http.get(apiPath('/me/search'), () => HttpResponse.json({ status: 500, title: 'x' }, { status: 500 })));
    open('журнал');
    expect(await screen.findByText(/Пошук журналів і студентів зараз недоступний/, undefined, { timeout: 3000 })).toBeInTheDocument();
  });
});

describe('CommandPalette: швидкі дії', () => {
  it('викладач бачить перекличку поточної пари й журнал наступної', async () => {
    who.roles = ['TEACHER'];
    const lesson = (gradebookId: string, columnId: string) => ({
      gradebookId,
      columnId,
      group: { id: 'g1', code: '4КІ1', course: 4 },
      discipline: { id: 'd1', shortName: 'СТП', name: 'Сучасні технології проєктування', color: null },
      subgroupNumber: 0,
      role: 'OWNER' as const,
      lessonKind: null,
      online: false,
      topic: null,
      writable: true,
      readOnlyReason: null,
      revision: 1,
      columnVersion: 0,
      entryCount: 0,
    });
    const pair = (number: number, state: 'CURRENT' | 'NEXT', gradebookId: string, columnId: string) => ({
      date: '2026-11-20',
      number,
      startsAt: null,
      endsAt: null,
      state,
      discipline: { id: 'd1', shortName: 'СТП', name: 'Сучасні технології проєктування', color: null },
      lessonKind: null,
      lessons: [lesson(gradebookId, columnId)],
      studentCount: 25,
      absentCount: 0,
      attendanceTaken: false,
    });
    server.use(
      http.get(apiPath('/me/journal/today'), () =>
        HttpResponse.json({ serverTime: '2026-11-20T08:00:00Z', date: '2026-11-20', pairs: [pair(2, 'CURRENT', 'gb-now', 'col-now'), pair(3, 'NEXT', 'gb-next', 'col-next')] }),
      ),
    );
    open('');
    const quick = await screen.findByRole('group', { name: 'Швидкі дії' }, { timeout: 3000 });
    const attendance = await within(quick).findByRole('option', { name: /Відмітити присутність на поточній парі/ });
    await waitFor(() => expect(attendance).toHaveTextContent('2 пара · 4КІ1 · СТП'));
    const next = within(quick).getByRole('option', { name: /Відкрити журнал наступної пари/ });
    expect(next).toHaveTextContent('3 пара');
    await userEvent.click(next);
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/me/journal/gb-next'));
  });

  it('у студента немає дій викладача', async () => {
    who.roles = ['STUDENT'];
    open('');
    await screen.findByRole('listbox', { name: 'Результати пошуку' });
    expect(screen.queryByRole('option', { name: /Відмітити присутність/ })).not.toBeInTheDocument();
  });
});
