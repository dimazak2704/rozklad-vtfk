import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeDto } from '@/api/types';
import type * as SessionModule from '@/auth/session';
import type { MeProfile } from '@/app/routes/model';
import { setMockTelegram } from '@/mocks/features';
import { STUDENT_ME } from '@/mocks/handlers/me';
import { redeemMockStudentCode, setMockTelegramAudience } from '@/mocks/handlers/my-telegram';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { useThemeStore } from '@/stores/theme';
import { renderWithProviders } from '@/test/render';
import ProfilePage from './ProfilePage';

const current = vi.hoisted(() => ({ roles: ['STUDENT'] as string[], signOut: (): Promise<void> => Promise.resolve() }));

vi.mock('@/auth/useCurrentUser', () => ({
  useCurrentUser: () => ({
    status: 'authenticated',
    user: {
      id: 'u-1',
      name: current.roles.includes('STUDENT') ? 'Олена Тестова' : 'Микола Кренцін',
      username: current.roles.includes('STUDENT') ? 'student1' : 'krentsin',
      email: null,
      roles: current.roles,
    },
    roles: current.roles,
    isAdmin: current.roles.includes('ADMIN'),
    isTeacher: current.roles.includes('TEACHER'),
    isStudent: current.roles.includes('STUDENT'),
    hasRole: (...roles: string[]) => roles.some((role) => current.roles.includes(role)),
    signOut: () => current.signOut(),
    isDevBypass: false,
  }),
}));

// пароль питають у сервісу входу з токеном SPA (api/account.ts)
vi.mock('@/auth/session', async (importOriginal) => ({
  ...(await importOriginal<typeof SessionModule>()),
  getAccessToken: () => Promise.resolve('test-access-token'),
}));

const WAIT = { timeout: 10_000 };

function me(profile: MeProfile | MeDto | Response) {
  server.use(http.get(apiPath('/me'), () => (profile instanceof Response ? profile : HttpResponse.json(profile))));
}

afterEach(() => vi.restoreAllMocks());

describe('профіль студента', () => {
  beforeEach(() => {
    current.roles = ['STUDENT'];
    setMockTelegramAudience('STUDENT');
    me(STUDENT_ME);
  });

  it('хто я, група з підгрупою й розклад групи, вхід лише через Google', async () => {
    setMockTelegram(true);
    renderWithProviders(<ProfilePage />, { route: '/s/profile' });
    expect(await screen.findByRole('heading', { level: 1, name: 'Профіль' }, WAIT)).toBeInTheDocument();
    expect(screen.getByText('Олена Тестова')).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Ролі' })).getByText('Студент 4КІ1, 1 підгрупа')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Розклад групи' })).toHaveAttribute('href', '/g/4%D0%9A%D0%861?sub=1');
    expect(screen.getByText(/Пароля в кабінеті студента немає/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /пароль/ })).not.toBeInTheDocument();
  });

  it('wow: Telegram підключається наживо — кільце з 1/2 стає 2/2, сегмент домальовується', async () => {
    setMockTelegram(true);
    const user = userEvent.setup();
    const { container } = renderWithProviders(<ProfilePage />, { route: '/s/profile' });
    expect(await screen.findByRole('img', { name: 'Профіль готовий: 1 з 2' }, WAIT)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Підключити Telegram' }));
    await screen.findByRole('link', { name: /Відкрити Telegram/ }, WAIT);
    redeemMockStudentCode();
    expect(await screen.findByRole('img', { name: 'Профіль готовий: 2 з 2' }, { timeout: 8_000 })).toBeInTheDocument();
    expect(container.querySelector('[data-step="telegram"] .anim-mark-draw')).not.toBeNull();
    expect(screen.getByText(/^Усе готово/)).toBeInTheDocument();
  }, 15_000);

  it('без бота — ані Telegram, ані кільця з одного пункту', async () => {
    renderWithProviders(<ProfilePage />, { route: '/s/profile' });
    expect(await screen.findByRole('heading', { name: 'Навчання' }, WAIT)).toBeInTheDocument();
    expect(screen.queryByText(/Telegram/)).not.toBeInTheDocument();
    expect(screen.queryByRole('img', { name: /Профіль готовий/ })).not.toBeInTheDocument();
  });

  it('обліковий запис ще без студента — пояснення в рядку групи', async () => {
    me({ ...STUDENT_ME, extensions: {} });
    renderWithProviders(<ProfilePage />, { route: '/s/profile' });
    expect(await screen.findByText(/Обліковий запис ще не повʼязаний зі студентом/, {}, WAIT)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Розклад групи' })).not.toBeInTheDocument();
  });

  it('збій /api/me — помилка сторінки з повтором', async () => {
    me(problem({ status: 503, slug: 'unavailable', detail: 'Сервіс недоступний.' }));
    renderWithProviders(<ProfilePage />, { route: '/s/profile' });
    expect(await screen.findByRole('alert', {}, WAIT)).toHaveTextContent(/Не вдалося відкрити профіль/);
  });

  it('«Вийти» і тема працюють з профілю', async () => {
    const signOut = vi.fn(() => Promise.resolve());
    current.signOut = signOut;
    const user = userEvent.setup();
    renderWithProviders(<ProfilePage />, { route: '/s/profile' });
    await user.click(await screen.findByRole('button', { name: 'Вийти' }, WAIT));
    expect(signOut).toHaveBeenCalledOnce();
    await user.click(screen.getByRole('radio', { name: 'Темна' }));
    expect(useThemeStore.getState().preference).toBe('dark');
    useThemeStore.getState().setPreference('system');
  });
});

describe('профіль викладача', () => {
  beforeEach(() => {
    current.roles = ['TEACHER'];
    setMockTelegramAudience('TEACHER');
  });

  it('викладач, пошта для листів, пароль і кільце з трьох пунктів', async () => {
    setMockTelegram(true);
    renderWithProviders(<ProfilePage />, { route: '/me/profile' });
    expect(await screen.findByRole('img', { name: /Профіль готовий: \d з 3/ }, WAIT)).toBeInTheDocument();
    const account = screen.getByRole('region', { name: 'Обліковий запис' });
    expect(within(account).getByText('Викладач')).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Ролі' })).getByText('Викладач')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /(Змінити|Встановити) пароль/ }, WAIT)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Налаштувати' })).toHaveAttribute('href', '/me/notifications');
    expect(await screen.findByText(/Telegram привʼязано/, {}, WAIT)).toBeInTheDocument();
  }, 20_000);

  it('сервіс входу не відповів — рядок пароля з помилкою й повтором, без кнопки зміни', async () => {
    server.use(http.get('*/auth/api/account/password', () => problem({ status: 503, slug: 'unavailable', detail: 'Сервіс недоступний.' })));
    renderWithProviders(<ProfilePage />, { route: '/me/profile' });
    expect(await screen.findByText(/Не вдалося перевірити пароль/, {}, WAIT)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /(Змінити|Встановити) пароль/ })).not.toBeInTheDocument();
  });

  it('«Змінити пароль» відкриває те саме вікно, що й меню облікового запису', async () => {
    const user = userEvent.setup();
    renderWithProviders(<ProfilePage />, { route: '/me/profile' });
    await user.click(await screen.findByRole('button', { name: /(Змінити|Встановити) пароль/ }, WAIT));
    expect(await screen.findByRole('dialog', {}, WAIT)).toBeInTheDocument();
  });

  it('диспетчер без викладача — без Telegram і кільця, з поясненням', async () => {
    current.roles = ['ADMIN'];
    setMockTelegram(true);
    me({ userId: 'u-2', username: 'admin', roles: ['ADMIN'], teacher: null });
    renderWithProviders(<ProfilePage />, { route: '/me/profile' });
    expect(await screen.findByText('Обліковий запис диспетчера без розкладу викладача.', {}, WAIT)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Telegram' })).not.toBeInTheDocument();
    expect(screen.queryByRole('img', { name: /Профіль готовий/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Сповіщення' })).not.toBeInTheDocument();
  });
});
