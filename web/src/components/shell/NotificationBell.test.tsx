import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { invalidateFor } from '@/api/live';
import type { Role } from '@/api/types';
import { addMockInboxItem } from '@/mocks/handlers/inbox';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import { NotificationBell } from './NotificationBell';

const auth = vi.hoisted(() => ({ status: 'authenticated', roles: ['STUDENT'] as Role[] }));
vi.mock('@/auth/useCurrentUser', () => ({
  useCurrentUser: () => ({
    status: auth.status,
    user: auth.status === 'authenticated' ? { name: 'Тестовий Студент', username: 'student1' } : null,
    roles: auth.status === 'authenticated' ? auth.roles : [],
    isDevBypass: false,
  }),
}));

/** Ширина екрана: `phone` — медіазапит «вужче 768 px» збігається (шторка замість спливної панелі). */
function setPhone(phone: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: phone && query.includes('max-width: 767.98px'),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

function Location() {
  const location = useLocation();
  return <output data-testid="location">{location.pathname}</output>;
}

function renderBell() {
  return renderWithProviders(
    <>
      <NotificationBell />
      <Location />
    </>,
    { route: '/s/profile' },
  );
}

/** Дзвіночок з уже довантаженою панеллю (спершу стоїть заглушка з тим самим підписом). */
async function bell(name: RegExp | string = /^Сповіщення/) {
  await waitFor(() => expect(screen.getByRole('button', { name })).toHaveAttribute('aria-haspopup'));
  return screen.getByRole('button', { name });
}

beforeEach(() => {
  auth.status = 'authenticated';
  auth.roles = ['STUDENT'];
  setPhone(false);
});

describe('NotificationBell', () => {
  it('гостю дзвіночка немає і лічильник не запитується', async () => {
    auth.status = 'anonymous';
    const requests = vi.fn();
    server.events.on('request:start', requests);
    renderBell();
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(screen.queryByRole('button', { name: /Сповіщення/ })).not.toBeInTheDocument();
    expect(requests).not.toHaveBeenCalled();
    server.events.removeAllListeners('request:start');
  });

  it('показує число непрочитаних і оновлює його з події inbox.changed', async () => {
    const { queryClient } = renderBell();
    const button = await bell('Сповіщення, 2 непрочитані');
    expect(within(button).getByTestId('bell-badge')).toHaveTextContent('2');

    act(() => invalidateFor(queryClient, { type: 'inbox.changed', data: { unread: 12 } }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Сповіщення, 12 непрочитаних' })).toBeInTheDocument());
    expect(screen.getByTestId('bell-badge')).toHaveTextContent('9+');

    act(() => invalidateFor(queryClient, { type: 'inbox.changed', data: { unread: 0 } }));
    await waitFor(() => expect(screen.queryByTestId('bell-badge')).not.toBeInTheDocument());
  });

  it('панель: сповіщення з посиланням веде туди, стає прочитаним, панель закривається', async () => {
    const user = userEvent.setup();
    renderBell();
    await user.click(await bell('Сповіщення, 2 непрочитані'));

    const panel = await screen.findByRole('dialog', { name: 'Сповіщення' });
    const list = await within(panel).findByRole('list', { name: 'Останні сповіщення' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(3);
    await user.click(within(list).getByRole('link', { name: /Нові оцінки за сьогодні/ }));

    expect(screen.getByTestId('location')).toHaveTextContent('/s');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Сповіщення' })).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Сповіщення, 1 непрочитане' })).toBeInTheDocument());
  });

  it('«Прочитати все» гасить лічильник; «Усі сповіщення» веде на «Вхідні» ролі', async () => {
    const user = userEvent.setup();
    auth.roles = ['TEACHER'];
    renderBell();
    await user.click(await bell('Сповіщення, 2 непрочитані'));
    const panel = await screen.findByRole('dialog', { name: 'Сповіщення' });
    await within(panel).findByRole('list', { name: 'Останні сповіщення' });

    await user.click(within(panel).getByRole('button', { name: 'Прочитати все' }));
    await waitFor(() => expect(within(panel).queryByRole('button', { name: 'Прочитати все' })).not.toBeInTheDocument());
    expect(screen.queryByTestId('bell-badge')).not.toBeInTheDocument();
    expect(within(panel).queryByText(/Непрочитане:/)).not.toBeInTheDocument();

    await user.click(within(panel).getByRole('link', { name: 'Усі сповіщення' }));
    expect(screen.getByTestId('location')).toHaveTextContent('/me/inbox');
  });

  it('без посилання непрочитане — кнопка «позначити прочитаним», прочитане без посилання — просто текст', async () => {
    const user = userEvent.setup();
    addMockInboxItem({ kind: 'CURATOR_DAILY', title: 'Підсумок дня', link: null, createdAt: '2026-11-20T12:00:00Z' });
    renderBell();
    await user.click(await bell('Сповіщення, 3 непрочитані'));
    const panel = await screen.findByRole('dialog', { name: 'Сповіщення' });
    await user.click(await within(panel).findByRole('button', { name: /Підсумок дня/ }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Сповіщення, 2 непрочитані' })).toBeInTheDocument());
    // «Документ готовий» прочитаний і без посилання: ні посилання, ні кнопки
    expect(within(panel).queryByRole('link', { name: /Документ готовий/ })).not.toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: /Документ готовий/ })).not.toBeInTheDocument();
    expect(within(panel).getByText('Документ готовий')).toBeInTheDocument();
  });

  it('нове сповіщення, що прийшло при відкритій панелі, позначене як свіже; старі — ні', async () => {
    const user = userEvent.setup();
    const { queryClient } = renderBell();
    await user.click(await bell());
    const panel = await screen.findByRole('dialog', { name: 'Сповіщення' });
    const list = await within(panel).findByRole('list', { name: 'Останні сповіщення' });
    expect(list.querySelectorAll('[data-fresh]')).toHaveLength(0);

    act(() => {
      addMockInboxItem({ kind: 'STUDENT_GRADES_DIGEST', title: 'Нова оцінка з КМ', link: '/s', createdAt: '2026-11-20T13:00:00Z' });
      invalidateFor(queryClient, { type: 'inbox.changed', data: { unread: 3 } });
    });
    const fresh = await within(panel).findByRole('link', { name: /Нова оцінка з КМ/ });
    expect(fresh.closest('li')).toHaveAttribute('data-fresh');
    expect(fresh).toHaveClass('anim-arrive');
    expect(list.querySelectorAll('[data-fresh]')).toHaveLength(1);
  });

  it('помилка списку — речення і повтор, що допомагає', async () => {
    const user = userEvent.setup();
    let fail = true;
    server.use(http.get(apiPath('/notify/inbox'), () => (fail ? problem({ status: 503, detail: 'Сервіс сповіщень недоступний.' }) : undefined)));
    renderBell();
    await user.click(await bell());
    const panel = await screen.findByRole('dialog', { name: 'Сповіщення' });
    expect(await within(panel).findByText('Не вдалося завантажити сповіщення.')).toBeInTheDocument();
    fail = false;
    await user.click(within(panel).getByRole('button', { name: 'Спробувати ще раз' }));
    expect(await within(panel).findByRole('list', { name: 'Останні сповіщення' })).toBeInTheDocument();
  });

  it('порожня скринька — спокійне речення без «Прочитати все»', async () => {
    const user = userEvent.setup();
    server.use(
      http.get(apiPath('/notify/inbox'), () => Response.json({ items: [], nextCursor: null })),
      http.get(apiPath('/notify/inbox/unread-count'), () => Response.json({ unread: 0 })),
    );
    renderBell();
    await user.click(await bell('Сповіщення'));
    const panel = await screen.findByRole('dialog', { name: 'Сповіщення' });
    expect(await within(panel).findByText('Сповіщень поки немає.')).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: 'Прочитати все' })).not.toBeInTheDocument();
  });

  it('на телефоні панель відкривається шторкою знизу', async () => {
    const user = userEvent.setup();
    setPhone(true);
    renderBell();
    const button = await bell('Сповіщення, 2 непрочитані');
    expect(button).toHaveAttribute('aria-haspopup', 'dialog');
    await user.click(button);
    const sheet = await screen.findByRole('dialog', { name: 'Сповіщення' });
    expect(sheet).toHaveAttribute('data-side', 'bottom');
    expect(await within(sheet).findByRole('list', { name: 'Останні сповіщення' })).toBeInTheDocument();
  });
});
