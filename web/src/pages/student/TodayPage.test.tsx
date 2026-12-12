import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeProfile } from '@/app/routes/model';
import { apiPath, problem } from '@/mocks/kit';
import { STUDENT_ME } from '@/mocks/handlers/me';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import TodayPage from './TodayPage';

vi.mock('@/auth/useCurrentUser', () => ({
  useCurrentUser: () => ({
    status: 'authenticated',
    user: { name: 'Студент', username: 'student1' },
    roles: ['STUDENT'],
    isAdmin: false,
    isTeacher: false,
    isStudent: true,
    hasRole: (...roles: string[]) => roles.includes('STUDENT'),
  }),
}));

const WAIT = { timeout: 10_000 };

function profile(me: MeProfile | Response) {
  server.use(http.get(apiPath('/me'), () => (me instanceof Response ? me : HttpResponse.json(me))));
}

/** Час Києва: вівторок 10.11.2026, 10:00 — посеред навчального дня. */
function at(instant: string) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(instant));
}

/**
 * Секція дня за заголовком: пошук за роллю region на повному дні (кнопки занять, лінія «зараз») надто повільний
 * для jsdom, тож шукаємо h2 за текстом і беремо його секцію.
 */
async function daySection(date: RegExp): Promise<HTMLElement> {
  const heading = await screen.findByText(date, { selector: 'h2' }, WAIT);
  const section = heading.closest('section');
  if (!section) throw new Error('Заголовок дня поза секцією');
  return section;
}

beforeEach(() => profile(STUDENT_ME));
afterEach(() => vi.useRealTimers());

describe('«Сьогодні» студента', { timeout: 20_000 }, () => {
  it('день моєї групи: заголовок, група з підгрупою, пари дня й шлях до тижня групи з підгрупою', async () => {
    at('2026-11-10T08:00:00Z');
    renderWithProviders(<TodayPage />, { route: '/s' });
    expect(await screen.findByRole('heading', { level: 1, name: 'Сьогодні' }, WAIT)).toBeInTheDocument();
    expect(screen.getByText('4КІ1, 1 підгрупа')).toBeInTheDocument();
    const dayList = await daySection(/10 листопада/);
    expect(dayList).toHaveAccessibleName(/^Вівторок, 10\sлистопада$/);
    expect(screen.queryByText(/Сьогодні вихідний|Сьогодні пар немає/)).not.toBeInTheDocument();
    expect(within(dayList).getAllByRole('listitem').length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: 'Розклад групи на тиждень' })).toHaveAttribute('href', '/g/4%D0%9A%D0%861?sub=1');
  });

  it('у вихідний показує найближчий навчальний день, а не «пар немає»', async () => {
    at('2026-11-14T08:00:00Z'); // субота
    renderWithProviders(<TodayPage />, { route: '/s' });
    expect(await daySection(/16 листопада/)).toHaveAccessibleName(/^Понеділок, 16\sлистопада$/);
    expect(screen.queryByText('Не навчальний день.')).not.toBeInTheDocument();
    // сторінка «Сьогодні» не видає понеділок за сьогодні
    expect(screen.getByText('Сьогодні вихідний.')).toBeInTheDocument();
    expect(screen.getByText(/Нижче — пари найближчого навчального дня/)).toBeInTheDocument();
  });

  it('обліковий запис не повʼязаний зі студентом — пояснення й шлях до розкладу коледжу', async () => {
    profile({ ...STUDENT_ME, extensions: undefined });
    renderWithProviders(<TodayPage />, { route: '/s' });
    expect(await screen.findByText('Обліковий запис ще не повʼязаний зі студентом.', {}, WAIT)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Розклад коледжу' })).toHaveAttribute('href', '/');
  });

  it('профіль не завантажився — помилка з повтором, після повтору кабінет відкривається', async () => {
    profile(problem({ status: 503, detail: 'Сервіс тимчасово недоступний.' }));
    const user = userEvent.setup();
    renderWithProviders(<TodayPage />, { route: '/s' });
    expect(await screen.findByText(/Не вдалося відкрити кабінет/, {}, WAIT)).toBeInTheDocument();
    profile(STUDENT_ME);
    await user.click(screen.getByRole('button', { name: 'Спробувати ще раз' }));
    expect(await screen.findByText('4КІ1, 1 підгрупа', {}, WAIT)).toBeInTheDocument();
  });

  it('розклад групи не завантажився — один рядок помилки під заголовком, заголовок лишається', async () => {
    at('2026-11-10T08:00:00Z');
    server.use(http.get(apiPath('/student/me/schedule'), () => problem({ status: 500, detail: 'Збій.' })));
    renderWithProviders(<TodayPage />, { route: '/s' });
    expect(await screen.findByRole('alert', {}, WAIT)).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Сьогодні' })).toBeInTheDocument();
  });

  it('заміна дня — речення про зміну, а пара позначена як заміна', async () => {
    at('2026-11-10T08:00:00Z');
    server.use(
      http.get(apiPath('/student/me/schedule'), () => {
        return HttpResponse.json({
          from: '2026-11-10',
          to: '2026-11-10',
          seenAt: null,
          unseenChanges: 1,
          days: [
            {
              date: '2026-11-10',
              weekday: 2,
              weekdayLabel: 'ВІВТОРОК',
              parity: 'NUMERATOR',
              studyDay: true,
              note: null,
              group: { id: STUDENT_ME.extensions!.student!.groupId, code: '4КІ1' },
              practices: [],
              lessons: [
                {
                  id: 'l-sub',
                  pair: 2,
                  startsAt: '10:05',
                  endsAt: '11:25',
                  discipline: { id: 'd-os', shortName: 'ОС', name: 'Операційні системи', color: null },
                  teacher: { id: 't-1', shortName: 'Синтетичний С. С.', displayName: 'Синтетичний С. С.' },
                  room: null,
                  subgroup: 1,
                  subgroupUnknown: false,
                  parity: null,
                  kind: 'SUBSTITUTED',
                  online: false,
                  original: null,
                  reasonText: null,
                  changeId: 'c-1',
                  changed: true,
                  unseen: true,
                },
              ],
            },
          ],
        });
      }),
    );
    renderWithProviders(<TodayPage />, { route: '/s' });
    expect(await screen.findByTestId('today-changes', {}, WAIT)).toHaveTextContent('1 зміна у розкладі цього дня.');
    expect(await screen.findByText('Операційні системи', {}, WAIT)).toBeInTheDocument();
  });
});
