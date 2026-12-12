import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import type { GroupAccessDto } from '@/api/curator-access';
import { notify } from '@/components/ui';
import { ConfirmDialogHost } from '@/components/ui/ConfirmDialogHost';
import { setMockTelegram } from '@/mocks/features';
import { groupNamed } from '@/mocks/fixtures';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import CuratorAccessPage from './CuratorAccessPage';

const WAIT = { timeout: 10_000 };
const SLOW = { timeout: 30_000 };
const group = groupNamed('4КІ1');
const accessPath = `/me/curator/groups/${group.id}/students/access`;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-19T08:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
});

function renderPage(search = '', groupId = group.id) {
  return renderWithProviders(
    <>
      <Routes>
        <Route path="/me/curator/:groupId/access" element={<CuratorAccessPage />} />
      </Routes>
      <ConfirmDialogHost />
    </>,
    { route: `/me/curator/${groupId}/access${search}` },
  );
}

describe('доступи групи куратора', () => {
  it('кільце «N/M підключено», речення про решту й список зі станом кожного словами', SLOW, async () => {
    const data = await api.get<GroupAccessDto>(accessPath);
    renderPage();
    expect(await screen.findByRole('heading', { name: 'Доступи 4КІ1' }, WAIT)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: `Підключено ${data.counts.connected} з ${data.counts.total}` })).toBeInTheDocument();
    expect(screen.getByText(/^Ще не входять: /)).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Студенти групи' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(data.counts.total);
    expect(within(list).getAllByText('Входить до кабінету').length).toBe(data.counts.connected);
    expect(within(list).getByText('Доступ вимкнено')).toBeInTheDocument();
    expect(within(list).getByText('Без доступу: термін коду минув')).toBeInTheDocument();
    // бот вимкнений, як у курсовій: про Telegram ні слова
    expect(screen.queryByText(/Telegram/)).not.toBeInTheDocument();
  });

  it('з ботом каже, у скількох він підключений', SLOW, async () => {
    setMockTelegram(true);
    const data = await api.get<GroupAccessDto>(accessPath);
    renderPage();
    expect(await screen.findByText(`Бот у Telegram — у ${data.counts.telegram} з ${data.counts.total}.`, undefined, WAIT)).toBeInTheDocument();
  });

  it('«Не входять» лишає тих, хто ще не входить; пошук у адресі', SLOW, async () => {
    const data = await api.get<GroupAccessDto>(accessPath);
    const pending = data.counts.total - data.counts.connected;
    renderPage();
    await screen.findByRole('list', { name: 'Студенти групи' }, WAIT);
    await userEvent.click(screen.getByRole('radio', { name: new RegExp(`^Не входять · ${pending}`) }));
    await waitFor(() => expect(within(screen.getByRole('list', { name: 'Студенти групи' })).getAllByRole('listitem')).toHaveLength(pending), WAIT);
    expect(screen.queryByText('Входить до кабінету')).not.toBeInTheDocument();

    await userEvent.type(screen.getByRole('searchbox', { name: 'Пошук студента' }), 'жоднеїтакоїприхвища');
    expect(await screen.findByText(/^Нікого не знайдено за/)).toBeInTheDocument();
  });

  it('куратор видає код з «⋯» рядка й бачить листок з кодом; список перечитується', SLOW, async () => {
    renderPage('?show=pending');
    const list = await screen.findByRole('list', { name: 'Студенти групи' }, WAIT);
    const target = within(list).getAllByRole('listitem').find((item) => within(item).queryByText('Без доступу: термін коду минув'));
    expect(target).toBeDefined();
    await userEvent.click(within(target as HTMLElement).getByRole('button', { name: /^Дії: / }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Видати код доступу' }));

    const dialog = await screen.findByRole('dialog', { name: 'Код доступу створено' }, WAIT);
    expect(within(dialog).getByText(/^[0-9A-Z]{5}-[0-9A-Z]{5}$/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Друкувати листок' })).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Закрити' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    // той самий студент тепер запрошений з чинним кодом
    await waitFor(() => expect(within(target as HTMLElement).getByText(/^Код видано, діє до /)).toBeInTheDocument(), WAIT);
  });

  it('новий код замість чинного — лише після підтвердження; «Не зараз» нічого не створює', SLOW, async () => {
    const posted = vi.fn();
    server.use(http.post(apiPath('/me/curator/students/:id/claim-code'), () => {
      posted();
      return HttpResponse.json({}, { status: 500 });
    }));
    renderPage('?show=pending');
    const list = await screen.findByRole('list', { name: 'Студенти групи' }, WAIT);
    const withCode = within(list).getAllByRole('listitem').find((item) => within(item).queryByText(/^Код видано/));
    await userEvent.click(within(withCode as HTMLElement).getByRole('button', { name: /^Дії: / }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Новий код доступу' }));
    const confirmDialog = await screen.findByRole('alertdialog', { name: 'Створити новий код?' });
    await userEvent.click(within(confirmDialog).getByRole('button', { name: 'Не зараз' }));
    expect(posted).not.toHaveBeenCalled();
  });

  it('відмова сервера (уже входить) — зрозуміле повідомлення, без листка', SLOW, async () => {
    server.use(http.post(apiPath('/me/curator/students/:id/claim-code'), () =>
      problem({ status: 409, code: 'STUDENT_ALREADY_SIGNED_IN', detail: 'Студент уже входить через Google: код доступу йому не потрібен.' })));
    const error = vi.spyOn(notify, 'error');
    renderPage('?show=pending');
    const list = await screen.findByRole('list', { name: 'Студенти групи' }, WAIT);
    const target = within(list).getAllByRole('listitem').find((item) => within(item).queryByText('Без доступу: термін коду минув'));
    await userEvent.click(within(target as HTMLElement).getByRole('button', { name: /^Дії: / }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Видати код доступу' }));
    await waitFor(() => expect(error).toHaveBeenCalledWith(expect.objectContaining({ status: 409 }), 'Код не створено'), WAIT);
    expect(screen.queryByRole('dialog', { name: 'Код доступу створено' })).not.toBeInTheDocument();
  });

  it('«Нагадати» показує текст для чату групи без імен', SLOW, async () => {
    const data = await api.get<GroupAccessDto>(accessPath);
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Нагадати' }, WAIT));
    const dialog = await screen.findByRole('dialog', { name: 'Нагадування для групи' });
    expect(within(dialog).getByText(/Нагадування від куратора групи 4КІ1/)).toBeInTheDocument();
    const lastName = data.students[0]?.student.fullName.split(' ')[0] ?? '';
    expect(dialog.textContent).not.toContain(lastName);
  });

  it('чужа чи невідома група — «не знайдено»', SLOW, async () => {
    renderPage('', '00000000-0000-4000-8000-000000000000');
    expect((await screen.findAllByText(/не знайдено/i, undefined, WAIT)).length).toBeGreaterThan(0);
    expect(screen.queryByRole('list', { name: 'Студенти групи' })).not.toBeInTheDocument();
  });

  it('сервіс входу не відповідає — помилка з повтором', SLOW, async () => {
    server.use(http.get(apiPath(accessPath), () =>
      problem({ status: 503, code: 'IDENTITY_UNAVAILABLE', detail: 'Сервер входу не відповідає.' })));
    renderPage();
    expect(await screen.findByRole('button', { name: /Спробувати ще раз/ }, WAIT)).toBeInTheDocument();
  });
});
