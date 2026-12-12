import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as SessionModule from '@/auth/session';
import { notify } from '@/components/ui';
import { Avatar } from '@/components/ui/Avatar';
import { MOCK_AVATAR_STORAGE_KEY } from '@/mocks/handlers/account-security';
import { server } from '@/mocks/server';
import { resetMockStores } from '@/mocks/store';
import { renderWithProviders } from '@/test/render';
import { ProfileHeader } from './ProfileHeader';
import { SecuritySection } from './SecuritySection';

// сервіс входу питають з токеном SPA (api/account-security.ts)
vi.mock('@/auth/session', async (importOriginal) => ({
  ...(await importOriginal<typeof SessionModule>()),
  getAccessToken: () => Promise.resolve('test-access-token'),
}));

const WAIT = { timeout: 10_000 };
const ACCOUNT = '*/auth/api/account';

function problem(status: number, code: string, detail: string) {
  return HttpResponse.json(
    { type: `urn:rozklad:auth:${code}`, title: detail, status, detail, code },
    { status, headers: { 'Content-Type': 'application/problem+json' } },
  );
}

function renderSecurity(staff = false) {
  return renderWithProviders(
    <>
      <ProfileHeader name="Олена Тестова" username="student1" />
      <SecuritySection staff={staff} username="student1" onSignOut={() => undefined} />
    </>,
  );
}

function headerAvatar(container: HTMLElement): HTMLElement {
  const node = container.querySelector<HTMLElement>('[data-initials]');
  if (!node) throw new Error('немає аватара');
  return node;
}

beforeEach(() => {
  window.sessionStorage.removeItem(MOCK_AVATAR_STORAGE_KEY);
  resetMockStores();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Avatar', () => {
  it('без адреси — ініціали; з адресою — фото поверх ініціалів, приховане від читачів екрана', () => {
    const { container, rerender } = renderWithProviders(<Avatar name="Олена Тестова" />);
    const node = headerAvatar(container);
    expect(node).toHaveAttribute('data-initials', 'ОТ');
    expect(node).toHaveAttribute('data-photo', 'none');
    expect(node.querySelector('img')).toBeNull();

    rerender(<Avatar name="Олена Тестова" src="/auth/avatars/a?v=1&sig=x" />);
    const img = node.querySelector('img');
    expect(img).toHaveAttribute('alt', '');
    expect(node).toHaveAttribute('aria-hidden', 'true');
    expect(node).toHaveAttribute('data-photo', 'loading');
    fireEvent.load(img!);
    expect(node).toHaveAttribute('data-photo', 'shown');
  });

  it('фото не завантажилось — ініціали; нова версія адреси пробує знову', () => {
    const { container, rerender } = renderWithProviders(<Avatar name="Олена Тестова" src="/auth/avatars/a?v=1&sig=x" />);
    const node = headerAvatar(container);
    fireEvent.error(node.querySelector('img')!);
    expect(node.querySelector('img')).toBeNull();
    expect(node).toHaveAttribute('data-photo', 'none');

    rerender(<Avatar name="Олена Тестова" src="/auth/avatars/a?v=2&sig=y" />);
    expect(node.querySelector('img')).toHaveAttribute('src', '/auth/avatars/a?v=2&sig=y');
  });
});

describe('фото в «Безпеці»', () => {
  it('студент: хто бачить фото; перемикач ховає його — шапка переходить на ініціали наживо, і назад', async () => {
    const success = vi.spyOn(notify, 'success');
    const user = userEvent.setup();
    const { container } = renderSecurity();
    const toggle = await screen.findByRole('switch', { name: 'Показувати фото' }, WAIT);
    expect(toggle).toBeChecked();
    expect(screen.getByText(/Ваші викладачі, куратор і диспетчер бачать фото/)).toBeInTheDocument();
    await waitFor(() =>
      expect(headerAvatar(container).querySelector('img')).toHaveAttribute('src', expect.stringMatching(/\/auth\/avatars\/.+\?v=1&sig=/)),
    );

    await user.click(toggle);
    await waitFor(() => expect(toggle).not.toBeChecked());
    expect(await screen.findByText('Фото сховане: усі бачать ваші ініціали.')).toBeInTheDocument();
    await waitFor(() => expect(headerAvatar(container).querySelector('img')).toBeNull());
    expect(success).toHaveBeenCalledWith('Фото сховано');

    await user.click(toggle);
    await waitFor(() => expect(toggle).toBeChecked());
    // нова версія — нова адреса (кеш браузера не покаже старе фото)
    await waitFor(() => expect(headerAvatar(container).querySelector('img')).toHaveAttribute('src', expect.stringContaining('v=3')));
  });

  it('персонал: інший текст про те, хто бачить фото', async () => {
    renderSecurity(true);
    expect(await screen.findByText(/^Колеги бачать фото/, undefined, WAIT)).toBeInTheDocument();
  });

  it('фото в Google немає: пояснення і без кнопки видалення', async () => {
    window.sessionStorage.setItem(MOCK_AVATAR_STORAGE_KEY, 'none');
    resetMockStores();
    const { container } = renderSecurity();
    expect(await screen.findByText(/Фото з Google поки немає/, undefined, WAIT)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Видалити збережене фото' })).not.toBeInTheDocument();
    expect(headerAvatar(container).querySelector('img')).toBeNull();
  });

  it('застаріла версія (409): повідомлення з текстом сервера, стан перечитано', async () => {
    const error = vi.spyOn(notify, 'error');
    let reads = 0;
    server.use(
      http.get(`${ACCOUNT}/avatar`, () => {
        reads += 1;
        return HttpResponse.json({ hasPhoto: true, hidden: false, url: null, version: reads === 1 ? 3 : 4 });
      }),
      http.put(`${ACCOUNT}/avatar/visibility`, () => problem(409, 'avatar-version-conflict', 'Обліковий запис щойно змінився.')),
    );
    const user = userEvent.setup();
    renderSecurity();
    const toggle = await screen.findByRole('switch', { name: 'Показувати фото' }, WAIT);
    await user.click(toggle);
    await waitFor(() => expect(error).toHaveBeenCalledWith(expect.objectContaining({ status: 409 }), 'Не вдалося змінити фото'));
    await waitFor(() => expect(reads).toBe(2));
    // перемикач повернувся до справжнього стану
    expect(toggle).toBeChecked();
  });

  it('видалення фото — через підтвердження з поясненням, після нього ініціали', async () => {
    const user = userEvent.setup();
    const { container } = renderSecurity();
    await user.click(await screen.findByRole('button', { name: 'Видалити збережене фото' }, WAIT));
    const dialog = await screen.findByRole('alertdialog', { name: 'Видалити збережене фото?' });
    expect(within(dialog).getByText(/Під час наступного входу через Google фото збережеться знову/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Видалити фото' }));
    expect(await screen.findByText(/Фото з Google поки немає/)).toBeInTheDocument();
    expect(headerAvatar(container).querySelector('img')).toBeNull();
  });

  it('сервіс не відповів: рядок з помилкою і повтором, шапка лишається з ініціалами', async () => {
    server.use(http.get(`${ACCOUNT}/avatar`, () => problem(500, 'internal', 'Збій сервісу входу.')));
    const { container } = renderSecurity();
    expect(await screen.findByText(/^Не вдалося перевірити фото/, undefined, { timeout: 15_000 })).toBeInTheDocument();
    expect(headerAvatar(container).querySelector('img')).toBeNull();
    expect(headerAvatar(container)).toHaveAttribute('data-initials', 'ОТ');
  }, 20_000);
});

describe('пристрої в «Безпеці»', () => {
  it('цей пристрій першим і без кнопки, інші — з назвою, часом і способом входу', async () => {
    // «3 год тому» лише вдень: о 01:00 та сама сесія — «вчора о 22:00», тож годинник тесту стоїть опівдні
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-18T12:00:00+02:00') });
    resetMockStores();
    renderSecurity();
    const list = await screen.findByRole('list', { name: 'Активні сесії' }, WAIT);
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('Chrome у macOS');
    expect(within(rows[0]!).getByText('Цей пристрій')).toBeInTheDocument();
    expect(within(rows[0]!).queryByRole('button')).not.toBeInTheDocument();
    expect(rows[1]).toHaveTextContent('Safari на iPhone');
    expect(rows[1]).toHaveTextContent(/Остання дія 3 год тому\. Вхід .+ через Google, мережа 10\.20\.31\.0\/24\./);
    expect(rows[2]).toHaveTextContent('Firefox у Windows');
    expect(within(rows[2]!).getByRole('button', { name: 'Завершити сесію: Firefox у Windows' })).toBeInTheDocument();
  });

  it('«Завершити» прибирає одну сесію', async () => {
    const success = vi.spyOn(notify, 'success');
    const user = userEvent.setup();
    renderSecurity();
    await user.click(await screen.findByRole('button', { name: 'Завершити сесію: Safari на iPhone' }, WAIT));
    await waitFor(() => expect(screen.queryByText('Safari на iPhone')).not.toBeInTheDocument());
    expect(within(screen.getByRole('list', { name: 'Активні сесії' })).getAllByRole('listitem')).toHaveLength(2);
    expect(success).toHaveBeenCalledWith('Сесію завершено: Safari на iPhone');
  });

  it('сесію вже завершили деінде (404): помилка й свіжий список', async () => {
    const error = vi.spyOn(notify, 'error');
    server.use(http.delete(`${ACCOUNT}/sessions/:id`, () => problem(404, 'session-not-found', 'Цієї сесії вже немає.')));
    const user = userEvent.setup();
    renderSecurity();
    await user.click(await screen.findByRole('button', { name: 'Завершити сесію: Safari на iPhone' }, WAIT));
    await waitFor(() => expect(error).toHaveBeenCalledWith(expect.objectContaining({ status: 404 }), 'Не вдалося завершити сесію'));
  });

  it('«Вийти на інших пристроях»: підтвердження з кількістю й строком токена, лишається лише цей пристрій', async () => {
    const user = userEvent.setup();
    renderSecurity();
    await user.click(await screen.findByRole('button', { name: 'Вийти на інших пристроях' }, WAIT));
    const dialog = await screen.findByRole('alertdialog', { name: 'Вийти на інших пристроях?' });
    expect(dialog).toHaveTextContent('Завершимо 2 сесії на інших пристроях, цей лишиться в системі.');
    expect(dialog).toHaveTextContent('до 15 хвилин');
    await user.click(within(dialog).getByRole('button', { name: 'Вийти на інших' }));

    await waitFor(() => expect(within(screen.getByRole('list', { name: 'Активні сесії' })).getAllByRole('listitem')).toHaveLength(1));
    expect(screen.getByText(/^Завершили 2 сесії на інших пристроях\. Відкриті вкладки .* до 15 хвилин/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Вийти на інших пристроях' })).not.toBeInTheDocument();
  });

  it('збій «Вийти на інших» лишає діалог із текстом помилки', async () => {
    server.use(http.post(`${ACCOUNT}/sessions/revoke-others`, () => problem(500, 'internal', 'Сервіс входу недоступний.')));
    const user = userEvent.setup();
    renderSecurity();
    await user.click(await screen.findByRole('button', { name: 'Вийти на інших пристроях' }, WAIT));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Вийти на інших' }));
    expect(await within(dialog).findByText(/Сервіс входу недоступний/)).toBeInTheDocument();
    // діалог ще відкритий, тож решта сторінки прихована від дерева доступності
    expect(document.querySelectorAll('ul[aria-label="Активні сесії"] > li')).toHaveLength(3);
  });

  it('лише цей пристрій: без кнопки, тихе речення', async () => {
    server.use(
      http.get(`${ACCOUNT}/sessions`, () =>
        HttpResponse.json({
          sessions: [
            {
              id: 's1',
              current: true,
              method: null,
              browser: null,
              os: null,
              network: null,
              signedInAt: new Date().toISOString(),
              lastActiveAt: new Date().toISOString(),
            },
          ],
          accessTokenTtlSeconds: 900,
        }),
      ),
    );
    renderSecurity();
    expect(await screen.findByText('Інших активних сесій немає.', undefined, WAIT)).toBeInTheDocument();
    expect(screen.getByText('Невідомий пристрій')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Вийти на інших пристроях' })).not.toBeInTheDocument();
  });

  it('список не отримано: помилка з повтором', async () => {
    let calls = 0;
    server.use(
      http.get(`${ACCOUNT}/sessions`, () => {
        calls += 1;
        return problem(503, 'unavailable', 'Сервіс входу перевантажений.');
      }),
    );
    const user = userEvent.setup();
    renderSecurity();
    // 5xx сервіс повторює двічі (1 с + 2 с), лише тоді показує помилку
    expect(await screen.findByText(/^Не вдалося отримати список пристроїв/, undefined, { timeout: 15_000 })).toBeInTheDocument();
    const before = calls;
    await user.click(screen.getByRole('button', { name: 'Спробувати ще раз' }));
    await waitFor(() => expect(calls).toBeGreaterThan(before));
  }, 30_000);

  it('«Останні входи» питають сервіс лише після розкриття; невдала спроба названа словом', async () => {
    let asked = 0;
    server.use(
      http.get(`${ACCOUNT}/sign-ins`, () => {
        asked += 1;
        return HttpResponse.json({
          items: [
            { at: new Date().toISOString(), method: 'PASSWORD', outcome: 'BAD_CREDENTIALS', network: '127.0.0.0/24' },
            { at: new Date().toISOString(), method: 'GOOGLE', outcome: 'SUCCESS', network: null },
            { at: new Date().toISOString(), method: 'PASSWORD', outcome: 'LOCKED', network: null },
          ],
        });
      }),
    );
    const user = userEvent.setup();
    renderSecurity();
    const summary = await screen.findByText('Останні входи', { selector: 'summary' }, WAIT);
    expect(asked).toBe(0);
    await user.click(summary);
    const list = await screen.findByRole('list', { name: 'Останні входи' });
    expect(asked).toBe(1);
    const items = within(list).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent(/^щойно, невдала спроба, паролем, мережа 127\.0\.0\.0\/24$/);
    expect(items[1]).toHaveTextContent(/^щойно, через Google$/);
    expect(items[2]).toHaveTextContent(/^щойно, спроби призупинено, паролем$/);
  });
});
