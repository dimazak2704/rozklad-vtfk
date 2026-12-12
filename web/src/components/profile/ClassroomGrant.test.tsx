import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pageNavigation } from '@/api/account';
import { classroomReturnUrl, readClassroomOutcome, withoutClassroomOutcome } from '@/api/classroom-grant';
import type * as SessionModule from '@/auth/session';
import { notify } from '@/components/ui';
import { ConfirmDialogHost } from '@/components/ui/ConfirmDialogHost';
import { MOCK_CLASSROOM_EMAIL, MOCK_CLASSROOM_GRANT_STORAGE_KEY } from '@/mocks/handlers/classroom-grant';
import { server } from '@/mocks/server';
import { resetMockStores } from '@/mocks/store';
import { renderWithProviders } from '@/test/render';
import { ClassroomGrant } from './ClassroomGrant';

vi.mock('@/auth/session', async (importOriginal) => ({
  ...(await importOriginal<typeof SessionModule>()),
  getAccessToken: () => Promise.resolve('test-access-token'),
}));

const WAIT = { timeout: 10_000 };
const GRANT = '*/auth/api/account/google-classroom';

function scenario(value: string | null) {
  if (value === null) window.sessionStorage.removeItem(MOCK_CLASSROOM_GRANT_STORAGE_KEY);
  else window.sessionStorage.setItem(MOCK_CLASSROOM_GRANT_STORAGE_KEY, value);
  resetMockStores();
}

function renderGrant() {
  return renderWithProviders(
    <>
      <ClassroomGrant />
      <ConfirmDialogHost />
    </>,
  );
}

beforeEach(() => {
  scenario(null);
  window.history.replaceState(null, '', '/me/profile');
});
afterEach(() => {
  scenario(null);
  vi.restoreAllMocks();
});

describe('адреса повернення', () => {
  it('читає лише відомі результати й прибирає їх з адреси', () => {
    expect(readClassroomOutcome('?classroom=consumer&x=1')).toBe('consumer');
    expect(readClassroomOutcome('?classroom=<script>')).toBeNull();
    expect(readClassroomOutcome('')).toBeNull();
    expect(withoutClassroomOutcome('http://localhost:5180/me/profile?tab=a&classroom=denied')).toBe('http://localhost:5180/me/profile?tab=a');
    expect(classroomReturnUrl('http://localhost:5180/me/profile?classroom=failed#security')).toBe('http://localhost:5180/me/profile');
  });
});

describe('Google Classroom у профілі', () => {
  it('не підключено: кнопка відкриває згоду Google, повернення на цю ж адресу', async () => {
    const user = userEvent.setup();
    const assign = vi.spyOn(pageNavigation, 'assign').mockImplementation(() => undefined);
    let body: unknown;
    server.use(
      http.post(`${GRANT}/start`, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ authorizationUrl: 'https://accounts.example.test/consent' });
      }),
    );
    renderGrant();

    expect(await screen.findByText(/Дозвольте системі створювати класи Google Classroom/, {}, WAIT)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Підключити' }));

    await vi.waitFor(() => expect(assign).toHaveBeenCalledWith('https://accounts.example.test/consent'));
    expect(body).toEqual({ returnTo: `${window.location.origin}/me/profile` });
  });

  it('після згоди рядок одразу «Підключено» з рухом появи, а результат зникає з адреси', async () => {
    const success = vi.spyOn(notify, 'success');
    scenario('connected');
    window.history.replaceState(null, '', '/me/profile?classroom=connected');
    renderGrant();

    const status = await screen.findByRole('status', {}, WAIT);
    expect(status).toHaveTextContent('Підключено');
    expect(status).toHaveTextContent(MOCK_CLASSROOM_EMAIL);
    expect(status).toHaveTextContent('демо-Google');
    expect(status).toHaveClass('anim-word-in');
    expect(window.location.search).toBe('');
    expect(success).toHaveBeenCalledWith('Google Classroom підключено');
  });

  it('особиста Gmail: пояснення, що Google дозволяє активні класи лише для Workspace', async () => {
    window.history.replaceState(null, '', '/me/profile?classroom=consumer');
    renderGrant();

    const alert = await screen.findByRole('alert', {}, WAIT);
    expect(alert).toHaveTextContent('Активні класи Google дозволяє лише для облікових записів Google Workspace');
    expect(screen.getByRole('button', { name: 'Підключити' })).toBeEnabled();
    expect(window.location.search).toBe('');
  });

  it('«Відключити» з підтвердженням повертає до «Підключити»', async () => {
    const user = userEvent.setup();
    const success = vi.spyOn(notify, 'success');
    scenario('connected');
    renderGrant();

    await user.click(await screen.findByRole('button', { name: 'Відключити' }, WAIT));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('Класи, які вже створено, лишаться в Google Classroom.');
    await user.click(within(dialog).getByRole('button', { name: 'Відключити' }));

    expect(await screen.findByRole('button', { name: 'Підключити' }, WAIT)).toBeInTheDocument();
    expect(success).toHaveBeenCalledWith('Google Classroom відключено');
  });

  it('Google не відповів на відкликання — попередження з адресою, де відкликати вручну', async () => {
    const user = userEvent.setup();
    const warning = vi.spyOn(notify, 'warning');
    scenario('connected');
    server.use(http.delete(GRANT, () => HttpResponse.json({ revokedAtGoogle: false })));
    renderGrant();

    await user.click(await screen.findByRole('button', { name: 'Відключити' }, WAIT));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Відключити' }));

    await vi.waitFor(() =>
      expect(warning).toHaveBeenCalledWith('Відключено в системі, але Google не відповів', {
        description: expect.stringContaining('myaccount.google.com/permissions'),
      }),
    );
  });

  it('Google відкликав доступ — «Підключити знову» як головна дія', async () => {
    scenario('reconnect');
    renderGrant();

    expect(await screen.findByRole('status', {}, WAIT)).toHaveTextContent('Google відкликав доступ');
    expect(screen.getByRole('button', { name: 'Підключити знову' })).toBeInTheDocument();
  });

  it('сервер без налаштувань — пояснення без кнопки', async () => {
    scenario('unavailable');
    renderGrant();

    expect(await screen.findByText(/на цьому сервері не налаштоване/, {}, WAIT)).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('у вбудованому браузері Telegram кнопка вимкнена з підказкою', async () => {
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36 Telegram-Android/11.0',
    );
    renderGrant();

    expect(await screen.findByRole('button', { name: 'Підключити' }, WAIT)).toBeDisabled();
    expect(screen.getByText(/Google не дозволяє вхід у вбудованому браузері/)).toBeInTheDocument();
  });

  it('збій перевірки — помилка з повтором', async () => {
    server.use(http.get(GRANT, () => HttpResponse.json({ title: 'down' }, { status: 404 })));
    renderGrant();

    expect(await screen.findByText(/^Не вдалося перевірити Google Classroom/, {}, { timeout: 15_000 })).toBeInTheDocument();
  }, 20_000);

  it('збій початку — сповіщення, браузер нікуди не йде', async () => {
    const user = userEvent.setup();
    const error = vi.spyOn(notify, 'error');
    const assign = vi.spyOn(pageNavigation, 'assign').mockImplementation(() => undefined);
    server.use(http.post(`${GRANT}/start`, () => HttpResponse.json({ title: 'x' }, { status: 503 })));
    renderGrant();

    await user.click(await screen.findByRole('button', { name: 'Підключити' }, WAIT));

    await vi.waitFor(() => expect(error).toHaveBeenCalledWith(expect.anything(), 'Не вдалося почати підключення Google Classroom'));
    expect(assign).not.toHaveBeenCalled();
  });
});
