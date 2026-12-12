import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import { insightPaths } from '@/api/curator';
import { ConfirmDialogHost } from '@/components/ui/ConfirmDialogHost';
import { ACTIVE_SEMESTER, groupNamed } from '@/mocks/fixtures';
import { mockId } from '@/mocks/ids';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import CuratorGradesPage from './CuratorGradesPage';
import CuratorRulesPage from './CuratorRulesPage';
import CuratorStudentPage from './CuratorStudentPage';
import CuratorStudentsPage from './CuratorStudentsPage';

const WAIT = { timeout: 10_000 };
/** Картка й підрахунок правил рахують оцінки та пропуски семестру в моку — повільніше за 5 с типового ліміту. */
const SLOW = { timeout: 30_000 };
const group = groupNamed('4КІ1');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-19T08:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
});

type Risks = { rows: Array<{ student: { id: string; fullName: string }; atRisk: boolean; reasons: Array<{ rule: string }> }> };
const risks = () => api.get<Risks>(insightPaths.risks(group.id), { semesterId: ACTIVE_SEMESTER.id });

function renderStudents(search = '') {
  return renderWithProviders(
    <Routes>
      <Route path="/me/curator/:groupId/students" element={<CuratorStudentsPage />} />
      <Route path="/me/curator/:groupId/students/:studentId" element={<p>картка</p>} />
    </Routes>,
    { route: `/me/curator/${group.id}/students${search}` },
  );
}

function renderCard(studentId: string) {
  return renderWithProviders(
    <>
      <Routes>
        <Route path="/me/curator/:groupId/students/:studentId" element={<CuratorStudentPage />} />
      </Routes>
      <ConfirmDialogHost />
    </>,
    { route: `/me/curator/${group.id}/students/${studentId}` },
  );
}

describe('студенти групи куратора', () => {
  it('фільтр «Ризик» лишає тих, хто в ризику, з причиною реченням; рядок веде в картку', SLOW, async () => {
    const data = await risks();
    const atRisk = data.rows.filter((r) => r.atRisk);
    renderStudents();
    const list = await screen.findByRole('list', { name: 'Студенти групи' }, WAIT);
    expect(within(list).getAllByRole('link')).toHaveLength(data.rows.length);

    await userEvent.click(screen.getByRole('radio', { name: new RegExp(`^Ризик · ${atRisk.length}`) }));
    await waitFor(() => expect(within(screen.getByRole('list', { name: 'Студенти групи' })).getAllByRole('link')).toHaveLength(atRisk.length), WAIT);
    expect(screen.getAllByText(/поріг —/).length).toBeGreaterThan(0);
    expect(screen.getByText(/^У ризику \d+ з/)).toBeInTheDocument();

    await userEvent.click(within(screen.getByRole('list', { name: 'Студенти групи' })).getAllByRole('link')[0] as HTMLElement);
    expect(await screen.findByText('картка', {}, WAIT)).toBeInTheDocument();
  });

  it('пошук без збігів — речення замість списку', async () => {
    renderStudents('?q=Ґудзь-Неіснуючий');
    expect(await screen.findByText('Нікого не знайдено за «Ґудзь-Неіснуючий».', {}, WAIT)).toBeInTheDocument();
  });

  it('помилка сервера — повідомлення з повтором, а не порожній список', async () => {
    server.use(http.get(apiPath('/me/curator/groups/:groupId/risks'), () => problem({ status: 500, detail: 'Збій.' })));
    renderStudents();
    expect(await screen.findByRole('button', { name: /Спробувати ще раз|Повторити/ }, WAIT)).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Студенти групи' })).not.toBeInTheDocument();
  });
});

describe('картка студента', () => {
  it('причини ризику, нова нотатка зʼявляється в списку', SLOW, async () => {
    const weak = (await risks()).rows.find((r) => r.reasons.some((x) => x.rule === 'TWOS'));
    renderCard(weak?.student.id as string);
    expect(await screen.findByRole('heading', { level: 1, name: weak?.student.fullName }, WAIT)).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Причини ризику' })).getAllByRole('listitem').length).toBeGreaterThan(0);

    await userEvent.click(screen.getByRole('button', { name: 'Додати нотатку' }));
    const field = await screen.findByRole('textbox', { name: /Нова нотатка/ }, WAIT);
    // кнопка шапки зникла, тож фокус має бути вже в полі: набране одразу після кліку не губиться
    await waitFor(() => expect(field).toHaveFocus(), WAIT);
    await userEvent.keyboard('Демо-дані: домовились про консультацію');
    await userEvent.click(screen.getAllByRole('button', { name: 'Додати нотатку' }).at(-1) as HTMLElement);
    const notes = await screen.findByRole('list', { name: 'Нотатки куратора' }, WAIT);
    expect(await within(notes).findByText('Демо-дані: домовились про консультацію', {}, WAIT)).toBeInTheDocument();
    // щойно додана нотатка не позначена «змінено», хоч core і повертає час зміни, рівний створенню
    expect(within(notes).queryByText(/змінено/)).toBeNull();
  });

  it('зміна нотатки, яку вже змінив хтось інший, — пояснення 409 у формі', SLOW, async () => {
    const weak = (await risks()).rows.find((r) => r.reasons.some((x) => x.rule === 'TWOS'));
    server.use(http.put(apiPath('/me/curator/groups/:groupId/notes/:noteId'), () => problem({ status: 409, slug: 'stale-data', code: 'CURATOR_NOTE_CHANGED', detail: 'Змінено.' })));
    renderWithProviders(
      <Routes>
        <Route path="/me/curator/:groupId/students/:studentId" element={<CuratorStudentPage />} />
      </Routes>,
      { route: `/me/curator/${group.id}/students/${weak?.student.id}?tab=notes` },
    );
    const notes = await screen.findByRole('list', { name: 'Нотатки куратора' }, WAIT);
    await userEvent.click(within(notes).getAllByRole('button', { name: 'Дії з нотаткою' })[0] as HTMLElement);
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Змінити' }, WAIT));
    const text = await screen.findByRole('textbox', { name: 'Текст нотатки' }, WAIT);
    await userEvent.type(text, ' ще');
    await userEvent.click(screen.getByRole('button', { name: 'Зберегти' }));
    expect(await screen.findByText(/змінив хтось інший|Оновіть|вже змінили/i, {}, WAIT)).toBeInTheDocument();
  });

  it('мітка в усіх журналах групи додається з картки', SLOW, async () => {
    const plain = (await risks()).rows[12];
    renderCard(plain?.student.id as string);
    await userEvent.click(await screen.findByRole('button', { name: 'Додати мітку' }, WAIT));
    const dialog = await screen.findByRole('dialog', { name: 'Мітка в журналах групи' }, WAIT);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Додати' }));
    expect(await within(dialog).findByText('Оберіть мітку.', {}, WAIT)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('combobox'));
    await userEvent.click(await screen.findByRole('option', { name: /Індивідуальний графік/ }, WAIT));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Додати' }));
    const labels = await screen.findByRole('list', { name: 'Мітки студента' }, WAIT);
    expect(await within(labels).findByText('Індивідуальний графік', {}, WAIT)).toBeInTheDocument();
  });

  it('студент не з моїх груп — пояснення й шлях до списку', async () => {
    renderCard(mockId('student', 'чужий'));
    expect(await screen.findByText('Такого студента немає у ваших групах.', {}, WAIT)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'До списку студентів' })).toBeInTheDocument();
  });
});

describe('зведення оцінок групи', () => {
  it('на телефоні — акордеон: студент розгортається в дисципліни з посиланням у журнал з ?student=', async () => {
    renderWithProviders(
      <Routes>
        <Route path="/me/curator/:groupId/grades" element={<CuratorGradesPage />} />
      </Routes>,
      { route: `/me/curator/${group.id}/grades` },
    );
    const list = await screen.findByRole('list', { name: 'Оцінки студентів' }, WAIT);
    expect(screen.getByText(/^Середній бал групи/)).toBeInTheDocument();
    const first = within(list).getAllByRole('listitem')[0] as HTMLElement;
    await userEvent.click(first.querySelector('summary') as HTMLElement);
    const journal = within(first).getAllByRole('link', { name: /Відкрити журнал/ })[0];
    expect(journal?.getAttribute('href')).toMatch(/^\/me\/journal\/[^?]+\?student=/);
  });

  it('у групи немає журналів — пояснення', async () => {
    const body = await api.get<Record<string, unknown>>(insightPaths.grades(group.id), { semesterId: ACTIVE_SEMESTER.id });
    server.use(http.get(apiPath('/me/curator/groups/:groupId/grades'), () => HttpResponse.json({ ...body, disciplines: [], rows: (body.rows as Array<Record<string, unknown>>).map((r) => ({ ...r, cells: [] })) })));
    renderWithProviders(
      <Routes>
        <Route path="/me/curator/:groupId/grades" element={<CuratorGradesPage />} />
      </Routes>,
      { route: `/me/curator/${group.id}/grades` },
    );
    expect(await screen.findByText('У групи ще немає журналів цього семестру.', {}, WAIT)).toBeInTheDocument();
  });
});

describe('редактор правил ризику', () => {
  it('живий підрахунок оновлюється після зміни правила; невалідна чернетка не рахується', SLOW, async () => {
    renderWithProviders(<CuratorRulesPage />);
    const count = await screen.findByTestId('rules-live-count', {}, WAIT);
    await waitFor(() => expect(count).toHaveTextContent(/^Зараз у ризику \d+ з/), WAIT);
    const before = Number(/у ризику (\d+)/.exec(count.textContent ?? '')?.[1]);

    const average = screen.getByRole('spinbutton', { name: 'Середній бал нижче' });
    await userEvent.clear(average);
    await userEvent.type(average, '4,6');
    await userEvent.tab();
    await waitFor(() => expect(Number(/у ризику (\d+)/.exec(count.textContent ?? '')?.[1])).toBeGreaterThan(before), WAIT);

    const critical = screen.getByRole('spinbutton', { name: 'Другий поріг, год' });
    await userEvent.clear(critical);
    await userEvent.type(critical, '5');
    await userEvent.tab();
    await waitFor(() => expect(count).toHaveTextContent('Виправте значення'), WAIT);
  });
});
