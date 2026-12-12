import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEMO_CLAIM_CODES } from '@/mocks/handlers/claims';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import ClaimPage from './ClaimPage';

const signIn = vi.fn((_returnTo?: string) => Promise.resolve());

vi.mock('@/auth/useCurrentUser', () => ({
  useCurrentUser: () => ({ status: 'anonymous', user: null, signIn }),
}));

function openAt(href: string) {
  window.history.replaceState(null, '', href);
  return renderWithProviders(<ClaimPage />, { route: '/claim' });
}

afterEach(() => {
  signIn.mockClear();
  window.history.replaceState(null, '', '/');
});

describe('Вхід за кодом (/claim)', () => {
  it('код з QR перевіряється одразу, зникає з адреси, а студент бачить «це ви?»', async () => {
    const user = userEvent.setup();
    openAt(`/claim#${DEMO_CLAIM_CODES.open}`);

    // фрагмент прочитано й прибрано до першого кадру
    expect(window.location.hash).toBe('');
    expect(window.location.pathname).toBe('/claim');
    const heading = await screen.findByRole('heading', { level: 1, name: /^Ви — .+ з 4КІ1\?$/ });
    expect(heading).toBeInTheDocument();
    expect(screen.getByText(/спрацює лише один раз/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Так, увійти через Google/ }));
    expect(signIn).toHaveBeenCalledWith('/s');
  });

  it('набраний вручну код у нижньому регістрі з пробілами приймається; «Ні, це не я» забуває його', async () => {
    const user = userEvent.setup();
    let cancelled = 0;
    server.use(http.post('*/auth/claim/cancel', () => {
      cancelled += 1;
      return new HttpResponse(null, { status: 204 });
    }));
    openAt('/claim');

    const field = screen.getByLabelText('Код з листка');
    await user.type(field, '7kd2m qx4pa');
    expect(field).toHaveValue('7KD2M-QX4PA');
    await user.click(screen.getByRole('button', { name: 'Далі' }));
    await screen.findByRole('heading', { level: 1, name: /^Ви — / });

    await user.click(screen.getByRole('button', { name: 'Ні, це не я' }));
    expect(await screen.findByText(/Тоді цей листок не ваш/)).toBeInTheDocument();
    expect(screen.getByLabelText('Код з листка')).toHaveValue('');
    await waitFor(() => expect(cancelled).toBe(1));
  });

  it('новий код з QR, поки сторінка відкрита, теж перевіряється й зникає з адреси', async () => {
    openAt('/claim');
    window.location.hash = DEMO_CLAIM_CODES.used;
    expect(await screen.findByText(/Цим кодом уже скористалися/)).toBeInTheDocument();
    expect(window.location.hash).toBe('');
  });

  it('вставлений код набуває вигляду листка', async () => {
    const user = userEvent.setup();
    openAt('/claim');
    const field = screen.getByLabelText('Код з листка');
    await user.click(field);
    await user.paste(' 7kd2mqx4pa ');
    expect(field).toHaveValue('7KD2M-QX4PA');
  });

  it('неповний код зупиняється ще в браузері', async () => {
    const user = userEvent.setup();
    let calls = 0;
    server.use(http.post('*/auth/claim/start', () => {
      calls += 1;
      return HttpResponse.json({});
    }));
    openAt('/claim');
    await user.type(screen.getByLabelText('Код з листка'), '7KD2');
    await user.click(screen.getByRole('button', { name: 'Далі' }));
    expect(await screen.findByText(/Код має 10 символів/)).toBeInTheDocument();
    expect(calls).toBe(0);
  });

  it.each([
    [DEMO_CLAIM_CODES.used, /Цим кодом уже скористалися/],
    [DEMO_CLAIM_CODES.expired, /Термін дії коду минув/],
    [DEMO_CLAIM_CODES.revoked, /Цей код відкликали/],
    ['7KD2MQX4PB', /Такого коду немає/],
    [DEMO_CLAIM_CODES.throttled, /Забагато спроб/],
  ])('відмова сервісу входу для %s пояснює, що робити', async (code, text) => {
    openAt(`/claim#${code}`);
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.getByLabelText('Код з листка')).toBeInTheDocument();
  });

  it('без звʼязку — просить перевірити інтернет', async () => {
    server.use(http.post('*/auth/claim/start', () => HttpResponse.error()));
    openAt(`/claim#${DEMO_CLAIM_CODES.open}`);
    expect(await screen.findByText(/Немає звʼязку із сервером/)).toBeInTheDocument();
  });

  it('сторінка входу не відкрилася — кнопка знову доступна і є пояснення', async () => {
    const user = userEvent.setup();
    signIn.mockRejectedValueOnce(new Error('offline'));
    openAt(`/claim#${DEMO_CLAIM_CODES.open}`);
    await user.click(await screen.findByRole('button', { name: /Так, увійти через Google/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Сторінка входу не відкрилася');
    expect(screen.getByRole('button', { name: /Так, увійти через Google/ })).toBeEnabled();
  });
});
