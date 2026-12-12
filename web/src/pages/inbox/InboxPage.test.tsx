import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InboxItemDto } from '@/api/inbox';
import { invalidateFor } from '@/api/live';
import type { Role } from '@/api/types';
import { addMockInboxItem } from '@/mocks/handlers/inbox';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import InboxPage from './InboxPage';

const auth = vi.hoisted(() => ({ roles: ['STUDENT'] as Role[] }));
vi.mock('@/auth/useCurrentUser', () => ({
  useCurrentUser: () => ({ status: 'authenticated', user: { name: 'Тестовий Студент', username: 'student1' }, roles: auth.roles, isDevBypass: false }),
}));

function Location() {
  return <output data-testid="location">{useLocation().pathname}</output>;
}

function renderPage() {
  return renderWithProviders(
    <>
      <InboxPage />
      <Location />
    </>,
    { route: '/s/inbox' },
  );
}

beforeEach(() => {
  auth.roles = ['STUDENT'];
});

describe('InboxPage', () => {
  it('заголовок, речення з кількістю, сповіщення за днями; посилання веде туди й позначає прочитаним', async () => {
    const user = userEvent.setup();
    renderPage();
    expect(screen.getByRole('heading', { level: 1, name: 'Вхідні' })).toBeInTheDocument();
    expect(await screen.findByText('2 непрочитані')).toBeInTheDocument();

    // сід мока: два сповіщення 20.11 і одне 19.11 — дві групи днів
    const days = await screen.findAllByRole('heading', { level: 2 });
    expect(days).toHaveLength(2);
    const first = screen.getByRole('region', { name: days[0]!.textContent! });
    expect(within(first).getAllByRole('listitem')).toHaveLength(2);

    await user.click(within(first).getByRole('link', { name: /Заміна на 3-й парі/ }));
    expect(screen.getByTestId('location')).toHaveTextContent('/s');
    await waitFor(() => expect(screen.getByText('1 непрочитане')).toBeInTheDocument());
  });

  it('«Прочитати все» — одна дія, зникає разом із реченням про непрочитані', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Прочитати все' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Прочитати все' })).not.toBeInTheDocument());
    expect(screen.queryByText(/непрочитан/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Непрочитане:/)).not.toBeInTheDocument();
  });

  it('«⋯ → Що надсилати» веде в налаштування сповіщень своєї ролі', async () => {
    const user = userEvent.setup();
    auth.roles = ['TEACHER'];
    renderPage();
    await user.click(screen.getByRole('button', { name: /Ще дії|Більше дій|⋯|Інші дії/ }));
    expect(await screen.findByRole('menuitem', { name: 'Що надсилати' })).toHaveAttribute('href', '/me/notifications');
  });

  it('гортає старіші сторінки, поки сервер дає курсор', async () => {
    const user = userEvent.setup();
    for (let index = 0; index < 22; index += 1) {
      addMockInboxItem({ kind: 'STUDENT_GRADES_DIGEST', title: `Оцінка №${index + 1}`, link: '/s', createdAt: `2026-11-1${index % 9}T08:${String(index).padStart(2, '0')}:00Z` });
    }
    renderPage();
    const more = await screen.findByRole('button', { name: 'Показати старіші' });
    expect(screen.getAllByRole('listitem')).toHaveLength(20);
    await user.click(more);
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(25));
    expect(screen.queryByRole('button', { name: 'Показати старіші' })).not.toBeInTheDocument();
  });

  it('помилка старішої сторінки не ховає вже показані й дає повтор', async () => {
    const user = userEvent.setup();
    for (let index = 0; index < 20; index += 1) addMockInboxItem({ kind: 'STUDENT_GRADES_DIGEST', title: `Оцінка ${index}`, createdAt: '2026-11-21T08:00:00Z' });
    renderPage();
    const more = await screen.findByRole('button', { name: 'Показати старіші' });
    let fail = true;
    server.use(
      http.get(apiPath('/notify/inbox'), ({ request }) =>
        fail && new URL(request.url).searchParams.has('cursor') ? problem({ status: 503, detail: 'Сервіс сповіщень недоступний.' }) : undefined,
      ),
    );
    await user.click(more);
    expect(await screen.findByText('Не вдалося завантажити старіші сповіщення.')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(20);
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Спробувати ще раз' }));
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(23));
  });

  it('нове сповіщення під час перегляду — згори й позначене свіжим', async () => {
    const { queryClient } = renderPage();
    await screen.findAllByRole('heading', { level: 2 });
    let added: InboxItemDto | undefined;
    act(() => {
      added = addMockInboxItem({ kind: 'STUDENT_GRADES_DIGEST', title: 'Нова оцінка з КМ', link: '/s', createdAt: new Date().toISOString() });
      invalidateFor(queryClient, { type: 'inbox.changed', data: { unread: 3 } });
    });
    const link = await screen.findByRole('link', { name: /Нова оцінка з КМ/ });
    expect(added).toBeDefined();
    expect(link.closest('li')).toHaveAttribute('data-fresh');
    expect(screen.getAllByRole('heading', { level: 2 })[0]).toHaveTextContent('Сьогодні');
    expect(document.querySelectorAll('[data-fresh]')).toHaveLength(1);
  });

  it('порожньо — речення про те, що сюди приходить, без кнопки «Прочитати все»', async () => {
    server.use(
      http.get(apiPath('/notify/inbox'), () => HttpResponse.json({ items: [], nextCursor: null })),
      http.get(apiPath('/notify/inbox/unread-count'), () => HttpResponse.json({ unread: 0 })),
    );
    renderPage();
    expect(await screen.findByText('Сповіщень поки немає.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Прочитати все' })).not.toBeInTheDocument();
  });

  it('помилка — речення і повтор', async () => {
    const user = userEvent.setup();
    let fail = true;
    server.use(http.get(apiPath('/notify/inbox'), () => (fail ? problem({ status: 503, detail: 'Сервіс сповіщень недоступний.' }) : undefined)));
    renderPage();
    expect(await screen.findByText('Не вдалося завантажити сповіщення.')).toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Спробувати ще раз' }));
    expect(await screen.findAllByRole('heading', { level: 2 })).toHaveLength(2);
  });
});
