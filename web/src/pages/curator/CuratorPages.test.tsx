import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { curatorPaths } from '@/api/curator';
import { excuseFromWire, type WireExcuses, type WireOverview, type WireRules } from '@/api/curator-wire';
import { api } from '@/api/client';
import { ExcuseDialog } from '@/components/curator/ExcuseDialog';
import { ConfirmDialogHost } from '@/components/ui/ConfirmDialogHost';
import { ACTIVE_SEMESTER, groupNamed } from '@/mocks/fixtures';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import CuratorHome from './CuratorHome';
import CuratorOverviewPage from './CuratorOverviewPage';
import CuratorRulesPage from './CuratorRulesPage';

const WAIT = { timeout: 10_000 };
const group = groupNamed('4КІ1');
const semesterRef = { id: ACTIVE_SEMESTER.id, name: ACTIVE_SEMESTER.name, startsOn: ACTIVE_SEMESTER.startsOn, endsOn: ACTIVE_SEMESTER.endsOn };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-19T08:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
});

function renderOverview() {
  return renderWithProviders(
    <Routes>
      <Route path="/me/curator/:groupId" element={<CuratorOverviewPage />} />
    </Routes>,
    { route: `/me/curator/${group.id}` },
  );
}

describe('«Моя група»: огляд', () => {
  it('факти, хто дійшов до порогів, матриця; тап по студенту — його пропуски за днями', async () => {
    renderOverview();
    expect(await screen.findByRole('heading', { level: 1, name: '4КІ1' }, WAIT)).toBeInTheDocument();
    const attention = screen.getByRole('list', { name: 'Студенти від порогу пропусків' });
    const rows = within(attention).getAllByRole('button');
    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(rows[0]).toHaveTextContent('від 40 год');
    expect(await screen.findByTestId('attendance-table', {}, WAIT)).toBeInTheDocument();

    await userEvent.click(rows[0] as HTMLElement);
    const sheet = await screen.findByRole('dialog', {}, WAIT);
    expect(await within(sheet).findByRole('list', { name: 'Пропуски за днями' }, WAIT)).toBeInTheDocument();
    expect(within(sheet).getAllByText('без поважної причини').length).toBeGreaterThan(0);
  });

  it('довідка зі шторки студента: години без причини зменшуються', async () => {
    renderOverview();
    const attention = await screen.findByRole('list', { name: 'Студенти від порогу пропусків' }, WAIT);
    const first = within(attention).getAllByRole('button')[0] as HTMLElement;
    const before = Number.parseInt(first.querySelector('.figures')?.textContent ?? '', 10);
    await userEvent.click(first);
    const sheet = await screen.findByRole('dialog', {}, WAIT);
    await userEvent.click((await within(sheet).findAllByRole('button', { name: /^Додати довідку на / }, WAIT))[0] as HTMLElement);

    const form = await screen.findByRole('dialog', { name: 'Нова довідка' }, WAIT);
    await userEvent.click(within(form).getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Нова довідка' })).not.toBeInTheDocument(), WAIT);
    // шторка повертається; закриваємо — огляд уже з новими годинами
    await userEvent.click(within(await screen.findByRole('dialog', {}, WAIT)).getByRole('button', { name: 'Закрити' }));
    await waitFor(() => {
      const now = within(screen.getByRole('list', { name: 'Студенти від порогу пропусків' })).getAllByRole('button')[0];
      expect(Number.parseInt(now?.querySelector('.figures')?.textContent ?? '', 10)).toBeLessThan(before);
    }, WAIT);
  });

  it('ніхто не дійшов до порогу — речення замість списку', async () => {
    const body = await api.get<WireOverview>(curatorPaths.overview(group.id), { semesterId: ACTIVE_SEMESTER.id });
    server.use(http.get(apiPath('/me/curator/groups/:groupId/overview'), () => HttpResponse.json({ ...body, attention: [] })));
    renderOverview();
    expect(await screen.findByText(/Ніхто не має 20 год пропусків без поважної причини за семестр/, {}, WAIT)).toBeInTheDocument();
  });

  it('чужа група — одна помилка сторінки зі спробою ще раз', async () => {
    renderWithProviders(
      <Routes>
        <Route path="/me/curator/:groupId" element={<CuratorOverviewPage />} />
      </Routes>,
      { route: `/me/curator/${groupNamed('3КІ1').id}` },
    );
    expect(await screen.findByRole('button', { name: 'Спробувати ще раз' }, WAIT)).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Студенти від порогу пропусків' })).not.toBeInTheDocument();
  });
});

describe('«Моя група»: вибір групи', () => {
  it('куратор однієї групи одразу потрапляє в її огляд', async () => {
    renderWithProviders(
      <Routes>
        <Route path="/me/curator" element={<CuratorHome />} />
        <Route path="/me/curator/:groupId" element={<p>огляд групи</p>} />
      </Routes>,
      { route: '/me/curator' },
    );
    expect(await screen.findByText('огляд групи', {}, WAIT)).toBeInTheDocument();
  });

  it('не куратор — пояснення', async () => {
    server.use(http.get(apiPath('/me/curator/groups'), () => HttpResponse.json([])));
    renderWithProviders(<CuratorHome />);
    expect(await screen.findByText('Ви не куратор жодної групи.', {}, WAIT)).toBeInTheDocument();
  });
});

describe('вікно довідки', () => {
  const excuse = async () => {
    const { items } = await api.get<WireExcuses>(curatorPaths.excuses(group.id), { semesterId: ACTIVE_SEMESTER.id });
    if (!items[0]) throw new Error('немає засіяних довідок');
    return excuseFromWire(items[0]);
  };

  it('кінець раніше за початок — помилка поруч із полем, запиту немає', async () => {
    const existing = await excuse();
    const sent = vi.fn();
    server.use(http.put(apiPath('/me/curator/groups/:groupId/excuses/:id'), () => (sent(), HttpResponse.json({}))));
    renderWithProviders(
      <ExcuseDialog groupId={group.id} semester={semesterRef} students={[existing.student]} excuse={existing} open onOpenChange={() => {}} />,
    );
    const dialog = await screen.findByRole('dialog', { name: 'Змінити довідку' }, WAIT);
    const to = within(dialog).getAllByRole('textbox')[1] as HTMLElement;
    await userEvent.clear(to);
    await userEvent.type(to, '01.09.2026');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Зберегти' }));
    expect(await within(dialog).findByText('Не раніше за початок', {}, WAIT)).toBeInTheDocument();
    expect(sent).not.toHaveBeenCalled();
  });

  it('довідку змінив інший — 409 пояснюється у формі, If-Match з версією', async () => {
    const existing = await excuse();
    let header: string | null = null;
    server.use(
      http.put(apiPath('/me/curator/groups/:groupId/excuses/:id'), ({ request }) => {
        header = request.headers.get('If-Match');
        return problem({ status: 409, slug: 'stale-data', detail: 'Довідку вже змінив хтось інший.' });
      }),
    );
    renderWithProviders(
      <ExcuseDialog groupId={group.id} semester={semesterRef} students={[existing.student]} excuse={existing} open onOpenChange={() => {}} />,
    );
    const dialog = await screen.findByRole('dialog', { name: 'Змінити довідку' }, WAIT);
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Примітка' }), ' ще');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Зберегти' }));
    expect(await within(dialog).findByRole('alert', {}, WAIT)).toHaveTextContent('Дані вже змінив хтось інший');
    expect(header).toBe(`"${existing.version}"`);
  });

  it('перетин з іншою довідкою — відмова сервера словами', async () => {
    const existing = await excuse();
    renderWithProviders(
      <ExcuseDialog
        groupId={group.id}
        semester={semesterRef}
        students={[existing.student]}
        excuse={null}
        studentId={existing.student.id}
        date={existing.dateFrom}
        open
        onOpenChange={() => {}}
      />,
    );
    const dialog = await screen.findByRole('dialog', { name: 'Нова довідка' }, WAIT);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Зберегти' }));
    expect(await within(dialog).findByRole('alert', {}, WAIT)).toHaveTextContent('перетинається з іншою');
  });
});

describe('пороги пропусків (адміністратор)', () => {
  it('збереження з версією; чужа зміна — пояснення', async () => {
    renderWithProviders(
      <>
        <CuratorRulesPage />
        <ConfirmDialogHost />
      </>,
    );
    const warn = await screen.findByRole('spinbutton', { name: 'Перший поріг, год' }, WAIT);
    await userEvent.clear(warn);
    await userEvent.type(warn, '18');
    await userEvent.click(screen.getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(screen.getByText(/^Змінено/)).toBeInTheDocument(), WAIT);
    expect((await api.get<WireRules>(curatorPaths.rules)).absenceWarnHours).toBe(18);

    server.use(http.put(apiPath('/admin/curator/rules'), () => problem({ status: 409, slug: 'stale-data', detail: 'Змінено.' })));
    await userEvent.clear(warn);
    await userEvent.type(warn, '19');
    await userEvent.click(screen.getByRole('button', { name: 'Зберегти' }));
    expect(await screen.findByRole('alert', {}, WAIT)).toHaveTextContent('Правила вже змінив інший адміністратор');
  });

  it('другий поріг не більший за перший — помилка поруч із полем', async () => {
    renderWithProviders(<CuratorRulesPage />);
    const critical = await screen.findByRole('spinbutton', { name: 'Другий поріг, год' }, WAIT);
    await userEvent.clear(critical);
    await userEvent.type(critical, '10');
    await userEvent.click(screen.getByRole('button', { name: 'Зберегти' }));
    expect(await screen.findByText('Має бути більшим за перший поріг', {}, WAIT)).toBeInTheDocument();
  });

  it('середній бал — за 5-бальною шкалою: це сказано під полем', async () => {
    renderWithProviders(<CuratorRulesPage />);
    const average = await screen.findByRole('spinbutton', { name: 'Середній бал нижче' }, WAIT);
    expect(average).toHaveAccessibleDescription(/5-бальною шкалою/);
  });
});
