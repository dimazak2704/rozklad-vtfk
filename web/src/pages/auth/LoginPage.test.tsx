import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LoginPage from './LoginPage';

const signIn = vi.hoisted(() => vi.fn<(returnTo?: string) => Promise<void>>());
const auth = vi.hoisted((): { error: unknown } => ({ error: null }));

vi.mock('@/auth/useCurrentUser', () => ({
  useCurrentUser: () => ({ status: 'anonymous', roles: [], error: auth.error, signIn }),
}));

function renderLogin(entry = '/login?returnTo=%2Fadmin') {
  render(
    <MemoryRouter initialEntries={[entry]}>
      <LoginPage />
    </MemoryRouter>,
  );
}

describe('LoginPage', () => {
  it('сервер входу недоступний: пояснення українською, без «Failed to fetch»', async () => {
    auth.error = null;
    signIn.mockRejectedValue(new TypeError('Failed to fetch'));
    renderLogin();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Немає звʼязку із сервером входу коледжу. Перевірте, чи працює сервер входу, і спробуйте ще раз.');
    expect(alert).not.toHaveTextContent('Failed to fetch');
    expect(signIn).toHaveBeenCalledWith('/admin');
    expect(screen.getByRole('button', { name: 'Спробувати ще раз' })).toBeEnabled();
    // сторінка без шапки сайту: назад до розкладу — посиланням на самій сторінці
    expect(screen.getByRole('link', { name: 'До розкладу' })).toHaveAttribute('href', '/');
  });

  it('після невдалого фонового оновлення (сесії немає) просто веде на вхід, без помилки', async () => {
    auth.error = { name: 'ErrorResponse', message: 'login_required', source: 'renewSilent' };
    signIn.mockReturnValue(new Promise(() => undefined));
    renderLogin();
    await vi.waitFor(() => expect(signIn).toHaveBeenCalledWith('/admin'));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('Відкриваємо сторінку входу…');
  });

  describe('мить переходу', () => {
    afterEach(() => vi.useRealTimers());

    it('лише знак, рядок і кільце — без великої сторінки з поясненнями й кнопкою', async () => {
      auth.error = null;
      signIn.mockReset();
      signIn.mockReturnValue(new Promise(() => undefined));
      renderLogin();
      await vi.waitFor(() => expect(signIn).toHaveBeenCalledTimes(1));
      expect(screen.getByRole('status')).toHaveTextContent('Відкриваємо сторінку входу…');
      expect(screen.queryByRole('heading')).toBeNull();
      expect(screen.queryByRole('button')).toBeNull();
      expect(screen.queryByText(/Обліковий запис коледжу/)).toBeNull();
    });

    it('перехід затягнувся понад 3 с — пропонує спробувати ще раз, і спроба знову веде на вхід', async () => {
      vi.useFakeTimers();
      auth.error = null;
      signIn.mockReset();
      signIn.mockReturnValue(new Promise(() => undefined));
      renderLogin();
      expect(signIn).toHaveBeenCalledTimes(1);
      await act(() => vi.advanceTimersByTimeAsync(2_900));
      expect(screen.queryByRole('button', { name: 'Спробувати ще раз' })).toBeNull();
      await act(() => vi.advanceTimersByTimeAsync(200));
      expect(screen.getByText('Сторінка входу відкривається довше, ніж зазвичай.')).toBeInTheDocument();
      vi.useRealTimers();
      await userEvent.click(screen.getByRole('button', { name: 'Спробувати ще раз' }));
      expect(signIn).toHaveBeenCalledTimes(2);
      expect(signIn).toHaveBeenLastCalledWith('/admin');
      // нова спроба знову дає повні 3 с, тож підказка ховається
      expect(screen.queryByText('Сторінка входу відкривається довше, ніж зазвичай.')).toBeNull();
    });
  });

  describe('вбудоване вікно Telegram (ROADMAP §5.6)', () => {
    const TELEGRAM_ANDROID =
      'Mozilla/5.0 (Linux; Android 14; Pixel 7; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0 Mobile Safari/537.36 Telegram-Android/11.5.3';
    const IPHONE_SAFARI =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

    beforeEach(() => {
      auth.error = null;
      signIn.mockReset();
      signIn.mockReturnValue(new Promise(() => undefined));
    });
    afterEach(() => {
      vi.restoreAllMocks();
      delete (window as { TelegramWebviewProxy?: unknown }).TelegramWebviewProxy;
    });

    it('Android: не веде на вхід одразу, а пропонує браузер intent-посиланням; «Продовжити тут» — звичайний вхід', async () => {
      vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(TELEGRAM_ANDROID);
      renderLogin();
      expect(await screen.findByRole('heading', { name: 'Відкрийте в браузері' })).toBeInTheDocument();
      expect(screen.getByText(/Telegram відкрив сторінку у своєму вікні/)).toBeInTheDocument();
      const open = screen.getByRole('link', { name: 'Відкрити в браузері' });
      expect(open.getAttribute('href')).toMatch(/^intent:\/\/.+#Intent;scheme=https?;end$/);
      expect(signIn).not.toHaveBeenCalled();

      await userEvent.click(screen.getByRole('button', { name: 'Продовжити тут' }));
      await vi.waitFor(() => expect(signIn).toHaveBeenCalledWith('/admin'));
      expect(screen.getByRole('status')).toHaveTextContent('Відкриваємо сторінку входу…');
    });

    it('iPhone з мостом TelegramWebviewProxy: копіює посилання без позначки бота й підказує Safari', async () => {
      const user = userEvent.setup();
      vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(IPHONE_SAFARI);
      (window as { TelegramWebviewProxy?: unknown }).TelegramWebviewProxy = { postEvent: () => undefined };
      const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
      renderLogin('/login?from=tg');
      await user.click(await screen.findByRole('button', { name: 'Скопіювати посилання' }));
      expect(writeText).toHaveBeenCalledTimes(1);
      expect(writeText.mock.calls[0]?.[0]).not.toContain('from=tg');
      expect(await screen.findByRole('button', { name: 'Посилання скопійовано' })).toBeInTheDocument();
      expect(screen.getByText(/вставте посилання в адресний рядок/)).toBeInTheDocument();
      expect(signIn).not.toHaveBeenCalled();
    });

    it('буфер обміну заборонений — поле з посиланням для ручного копіювання', async () => {
      const user = userEvent.setup();
      vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(IPHONE_SAFARI);
      (window as { TelegramWebviewProxy?: unknown }).TelegramWebviewProxy = {};
      vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new DOMException('denied', 'NotAllowedError'));
      renderLogin();
      await user.click(await screen.findByRole('button', { name: 'Скопіювати посилання' }));
      expect(await screen.findByRole('textbox', { name: 'Скопіюйте посилання вручну' })).toHaveValue(window.location.href);
    });

    it('лише ?from=tg у звичайному вікні: головна дія — «Увійти», підказка про браузер поруч', async () => {
      vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(IPHONE_SAFARI);
      renderLogin(`/login?returnTo=${encodeURIComponent('/s?from=tg')}`);
      expect(await screen.findByRole('heading', { name: 'Вхід до розкладу' })).toBeInTheDocument();
      expect(screen.getByText(/Якщо сторінка відкрилася всередині Telegram/)).toBeInTheDocument();
      expect(signIn).not.toHaveBeenCalled();
      await userEvent.click(screen.getByRole('button', { name: 'Увійти' }));
      await vi.waitFor(() => expect(signIn).toHaveBeenCalledWith('/s?from=tg'));
    });

    it('після відмови сервера (rejected=1) пояснює відмову, а не показує підказку', async () => {
      vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(TELEGRAM_ANDROID);
      renderLogin('/login?rejected=1');
      expect(await screen.findByRole('heading', { name: 'Сторінка входу не відкрилася' })).toBeInTheDocument();
      expect(screen.queryByText('Відкрийте в браузері')).toBeNull();
    });
  });
});
