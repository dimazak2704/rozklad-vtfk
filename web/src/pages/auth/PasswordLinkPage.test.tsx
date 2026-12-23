import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router';
import { describe, expect, it } from 'vitest';
import type { AccessDto, PasswordLinkDto } from '@/api/access';
import { api } from '@/api/client';
import type { InviteInfoDto } from '@/api/types';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import PasswordLinkPage from './PasswordLinkPage';

async function linkFor(email: string | null, username?: string): Promise<string> {
  const accounts = await api.get<AccessDto[]>('/admin/access');
  let account = accounts.find((a) => (username ? a.username === username : a.email === email));
  account ??= await api.post<AccessDto>('/admin/access', { email, roles: ['ADMIN'], displayName: 'Директор' });
  const link = await api.post<PasswordLinkDto>(`/admin/access/${account.id}/password-link`);
  return link.url.slice(link.url.lastIndexOf('/') + 1);
}

function renderAt(token: string) {
  return renderWithProviders(
    <Routes>
      <Route path="/password/:token" element={<PasswordLinkPage />} />
    </Routes>,
    { route: `/password/${token}` },
  );
}

describe('Новий пароль за посиланням', () => {
  it('обліковий запис з e-mail: логін не питаємо, людина входить за адресою; пароль від 8 символів з літерою, цифрою й символом', async () => {
    const user = userEvent.setup();
    let sent: unknown = null;
    server.events.on('request:start', ({ request }) => {
      if (request.method === 'POST' && request.url.includes('/accept')) void request.clone().json().then((body: unknown) => (sent = body));
    });
    renderAt(await linkFor(null, 'krentsin'));
    expect(await screen.findByText(/М\. Д\. Кренцін/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Логін/)).not.toBeInTheDocument();
    expect(screen.getByText(/Входите за e-mail/)).toHaveTextContent('Входите за e-mail krentsin@rozklad.local і цим паролем.');
    expect(screen.getByText('щонайменше 8 символів')).toBeInTheDocument();
    expect(screen.getByText('хоча б один символ, наприклад - ! _ або №')).toBeInTheDocument();

    await user.type(screen.getByLabelText(/^Пароль/), 'short-1');
    await user.type(screen.getByLabelText(/Повторіть пароль/), 'short-1');
    await user.click(screen.getByRole('button', { name: 'Зберегти пароль' }));
    expect(await screen.findByText('Щонайменше 8 символів')).toBeInTheDocument();

    await user.clear(screen.getByLabelText(/^Пароль/));
    await user.clear(screen.getByLabelText(/Повторіть пароль/));
    await user.type(screen.getByLabelText(/^Пароль/), 'Kvitucha2026');
    await user.type(screen.getByLabelText(/Повторіть пароль/), 'Kvitucha2026');
    await user.click(screen.getByRole('button', { name: 'Зберегти пароль' }));
    expect(await screen.findByText('Додайте хоча б один символ, наприклад - ! _ або №')).toBeInTheDocument();

    await user.clear(screen.getByLabelText(/^Пароль/));
    await user.clear(screen.getByLabelText(/Повторіть пароль/));
    await user.type(screen.getByLabelText(/^Пароль/), 'Long-enough-pass-1');
    await user.type(screen.getByLabelText(/Повторіть пароль/), 'Long-enough-pass-1');
    await user.click(screen.getByRole('button', { name: 'Зберегти пароль' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Пароль збережено. Входьте за e-mail krentsin@rozklad.local.');
    expect(sent).toEqual({ password: 'Long-enough-pass-1' });
    server.events.removeAllListeners();
  });

  it('доступ за e-mail без логіна: поля логіна немає, сервер сам дає технічний логін', async () => {
    const user = userEvent.setup();
    renderAt(await linkFor('mykhailo.krentsin+dispatcher@vtc.vn.ua'));
    expect(await screen.findByText(/Входите за e-mail/)).toHaveTextContent('mykhailo.krentsin+dispatcher@vtc.vn.ua');
    expect(screen.queryByLabelText(/^Логін/)).not.toBeInTheDocument();
    await user.type(screen.getByLabelText(/^Пароль/), 'Long-enough-pass-1');
    await user.type(screen.getByLabelText(/Повторіть пароль/), 'Long-enough-pass-1');
    await user.click(screen.getByRole('button', { name: 'Зберегти пароль' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Входьте за e-mail mykhailo.krentsin+dispatcher@vtc.vn.ua');
    const accounts = await api.get<AccessDto[]>('/admin/access');
    expect(accounts.find((a) => a.email === 'mykhailo.krentsin+dispatcher@vtc.vn.ua')?.username).toBe('mykhailo.krentsin.dispatcher');
  });

  it('без e-mail логін, як і досі: наявний — лише для читання, нового людина вибирає сама', async () => {
    const user = userEvent.setup();
    const token = await linkFor(null, 'nepyivoda');
    const withoutEmail = (username: string | null) =>
      server.use(
        http.get(apiPath('/public/invites/:token'), () =>
          HttpResponse.json<InviteInfoDto>({
            valid: true,
            status: 'ACTIVE',
            teacherName: 'М. В. Непийвода',
            expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
            kind: 'PASSWORD',
            username,
            email: null,
          }),
        ),
      );
    withoutEmail('nepyivoda');
    const { unmount } = renderAt(token);
    expect(await screen.findByLabelText(/^Логін/)).toHaveValue('nepyivoda');
    expect(screen.getByLabelText(/^Логін/)).toHaveAttribute('readonly');
    expect(screen.queryByText(/Входите за e-mail/)).not.toBeInTheDocument();
    unmount();

    withoutEmail(null);
    renderAt(token);
    const login = await screen.findByLabelText(/^Логін/);
    expect(login).not.toHaveAttribute('readonly');
    await user.type(screen.getByLabelText(/^Пароль/), 'Long-enough-pass-1');
    await user.type(screen.getByLabelText(/Повторіть пароль/), 'Long-enough-pass-1');
    await user.click(screen.getByRole('button', { name: 'Зберегти пароль' }));
    expect(await screen.findByText('Щонайменше 3 символи')).toBeInTheDocument();
  });

  it('замінене новим посилання — недійсне з поясненням', async () => {
    const older = await linkFor(null, 'nepyivoda');
    await linkFor(null, 'nepyivoda');
    renderAt(older);
    expect(await screen.findByText(/посилання замінили новим/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Увійти' })).toBeInTheDocument();
  });

  it('невідомий токен: заголовок каже про проблему, а не обіцяє форму, і звідси можна увійти', async () => {
    renderAt('no-such-token');
    expect(await screen.findByRole('heading', { name: 'Посилання не діє' })).toBeInTheDocument();
    expect(screen.getByText(/неповне або застаріле/)).toBeInTheDocument();
    expect(screen.queryByText('Новий пароль')).not.toBeInTheDocument();
    // після входу — кабінет, а не це саме недійсне посилання
    expect(screen.getByRole('link', { name: 'Увійти' })).toHaveAttribute('href', '/login?returnTo=%2Fme');
  });
});
