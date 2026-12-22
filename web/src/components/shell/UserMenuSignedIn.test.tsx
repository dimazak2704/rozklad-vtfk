import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { useLocation } from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { notify } from '@/components/ui/toast';
import { server } from '@/mocks/server';
import { useThemeStore } from '@/stores/theme';
import type * as SessionModule from '@/auth/session';
import { renderWithProviders } from '@/test/render';
import type * as PasswordDialogModule from './ChangePasswordDialog';
import { UserMenuSignedIn } from './UserMenuSignedIn';

const current = vi.hoisted(() => ({ isTeacher: true, isAdmin: false, isDispatcher: false }));
const signOut = vi.hoisted(() => vi.fn(() => Promise.resolve()));
const renewSession = vi.hoisted(() => vi.fn(() => Promise.resolve()));

vi.mock('@/auth/useCurrentUser', () => ({
  useCurrentUser: () => ({
    status: 'authenticated',
    user: { name: 'Кренцін Максим Дмитрович', username: 'krentsin' },
    isAdmin: current.isAdmin,
    isDispatcher: current.isDispatcher,
    isOffice: current.isAdmin || current.isDispatcher,
    canManageSystem: current.isAdmin,
    isTeacher: current.isTeacher,
    isDevBypass: false,
    signOut,
  }),
}));

vi.mock('@/auth/session', async (importOriginal) => ({
  ...(await importOriginal<typeof SessionModule>()),
  getAccessToken: () => Promise.resolve('test-access-token'),
  renewSession,
}));

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.pathname + location.search}</output>;
}

afterEach(() => {
  vi.restoreAllMocks();
});

const dialogCode = vi.hoisted(() => ({ missing: false }));
vi.mock('./ChangePasswordDialog', async (importOriginal) => {
  const original = await importOriginal<typeof PasswordDialogModule>();
  return {
    get ChangePasswordDialog() {
      if (dialogCode.missing) throw new TypeError('Failed to fetch dynamically imported module');
      return original.ChangePasswordDialog;
    },
  };
});

async function openMenu(route = '/me') {
  const user = userEvent.setup();
  renderWithProviders(<UserMenuSignedIn variant="avatar" />, { route });
  await user.click(screen.getByRole('button', { name: 'Обліковий запис: Кренцін Максим Дмитрович' }));
  await screen.findByRole('menu');
  return user;
}

describe('меню облікового запису', () => {
  // вікно пароля — окрема лінива частина коду: перше перетворення модуля (zod, react-hook-form) у vitest
  // повільне, тож прогріваємо його заздалегідь, щоб findBy не впирався в тайм-аут
  beforeAll(async () => {
    await import('./ChangePasswordDialog');
  });

  beforeEach(() => {
    current.isTeacher = true;
    current.isAdmin = false;
    current.isDispatcher = false;
    renewSession.mockReset();
    renewSession.mockImplementation(() => Promise.resolve());
    useThemeStore.getState().setPreference('system');
  });

  it('код вікна пароля не завантажився (немає мережі): сторінка лишається, є пояснення, повтор відкриває', async () => {
    const error = vi.spyOn(notify, 'error').mockReturnValue('');
    dialogCode.missing = true;
    const user = await openMenu();
    await user.click(await screen.findByRole('menuitem', { name: /пароль$/ }));
    await waitFor(() => expect(error).toHaveBeenCalledWith('Не вдалося відкрити вікно пароля', undefined, expect.anything()));
    dialogCode.missing = false;
    await user.click(screen.getByRole('button', { name: /^Обліковий запис/ }));
    await user.click(await screen.findByRole('menuitem', { name: /пароль$/ }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('у бічній панелі назва кнопки починається з видимих імені й ролі (WCAG 2.5.3), у шапці — «Обліковий запис»', () => {
    renderWithProviders(
      <>
        <UserMenuSignedIn variant="avatar" />
        <UserMenuSignedIn variant="block" />
      </>,
      { route: '/me' },
    );
    expect(screen.getByRole('button', { name: 'Обліковий запис: Кренцін Максим Дмитрович' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Кренцін Максим Дмитрович, Викладач. Обліковий запис' })).toBeInTheDocument();
  });

  it('тема — один пункт із підменю: три варіанти, поточний позначено, усе з клавіатури', async () => {
    const user = await openMenu();
    // замість трьох окремих пунктів у самому меню — один «Тема» з поточним вибором
    expect(screen.queryByRole('menuitemradio')).toBeNull();
    const theme = screen.getByRole('menuitem', { name: /Тема/ });
    expect(theme).toHaveAttribute('aria-haspopup', 'menu');
    expect(theme).toHaveTextContent('як у системі');

    theme.focus();
    await user.keyboard('{ArrowRight}');
    const radios = await screen.findAllByRole('menuitemradio');
    expect(radios.map((item) => item.textContent)).toEqual(['Як у системі', 'Світла', 'Темна']);
    expect(radios[0]).toHaveAttribute('aria-checked', 'true');
    await waitFor(() => expect(radios[0]).toHaveFocus());

    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    expect(useThemeStore.getState().preference).toBe('dark');
  });

  it('викладач бачить «Змінити пароль»; пункт відкриває вікно', async () => {
    const user = await openMenu();
    await user.click(screen.getByRole('menuitem', { name: 'Змінити пароль' }));
    expect(await screen.findByRole('dialog', { name: 'Змінити пароль' })).toBeInTheDocument();
    expect(await screen.findByLabelText(/Поточний пароль/)).toHaveAttribute('autocomplete', 'current-password');
  });

  it('вікно пароля відкривається без червоної помилки, а після закриття фокус — на кнопці меню', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query: string) => ({ matches: query === '(pointer: fine)', media: query, addEventListener: () => {}, removeEventListener: () => {} }) as never,
    );
    const user = await openMenu();
    // вікно вже в памʼяті: воно відкривається одразу, поки меню ще закривається
    await user.click(screen.getByRole('menuitem', { name: 'Змінити пароль' }));
    const current = await screen.findByLabelText(/Поточний пароль/);
    await waitFor(() => expect(current).toHaveFocus());
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    await new Promise((done) => setTimeout(done, 100));
    expect(screen.queryByText('Введіть поточний пароль')).not.toBeInTheDocument();

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole('button', { name: /^Обліковий запис/ })).toHaveFocus());
  });

  it('без пароля (вхід лише через Google) пункт — «Встановити пароль»', async () => {
    server.use(
      http.get('*/auth/api/account/password', () =>
        HttpResponse.json({ status: 'NO_PASSWORD', minLength: 8, maxLength: 64, reauthRequired: true }),
      ),
    );
    const user = userEvent.setup();
    renderWithProviders(<UserMenuSignedIn variant="avatar" />, { route: '/me' });
    await user.click(screen.getByRole('button', { name: 'Обліковий запис: Кренцін Максим Дмитрович' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Встановити пароль' }));
    expect(screen.queryByRole('menuitem', { name: 'Змінити пароль' })).toBeNull();
    expect(await screen.findByRole('dialog', { name: 'Встановити пароль' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Підтвердити через Google' })).toBeInTheDocument();
  });

  it('повернення з Google (?password=set) знову відкриває вікно й прибирає позначку з адреси', async () => {
    server.use(
      http.get('*/auth/api/account/password', () =>
        HttpResponse.json({ status: 'NO_PASSWORD', minLength: 8, maxLength: 64, reauthRequired: false }),
      ),
    );
    renderWithProviders(
      <>
        {/* меню буває двічі (шапка й бічна панель) — вікно має відкритися один раз */}
        <UserMenuSignedIn variant="avatar" />
        <UserMenuSignedIn variant="block" />
        <LocationProbe />
      </>,
      { route: '/me?week=2&password=set' },
    );
    expect(await screen.findByRole('dialog', { name: 'Встановити пароль' })).toBeInTheDocument();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(await screen.findByLabelText(/^Новий пароль/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/me?week=2'));
    expect(screen.getByTestId('location')).not.toHaveTextContent('password');
    // повторний вхід дав сесії новий id: токени оновлено один раз (інакше «Вийти» не завершило б сесію)
    expect(renewSession).toHaveBeenCalledOnce();
  });

  it('після повернення з Google вікно відкривається лише після тихого оновлення токенів і читає стан заново', async () => {
    let finishRenew: () => void = () => undefined;
    renewSession.mockImplementation(() => new Promise<void>((done) => (finishRenew = done)));
    let statusReads = 0;
    server.use(
      http.get('*/auth/api/account/password', () => {
        statusReads += 1;
        return HttpResponse.json({ status: 'NO_PASSWORD', minLength: 8, maxLength: 64, reauthRequired: false });
      }),
    );
    renderWithProviders(<UserMenuSignedIn variant="avatar" />, { route: '/me?password=set' });
    await waitFor(() => expect(renewSession).toHaveBeenCalledOnce());
    await waitFor(() => expect(statusReads).toBe(1));
    expect(screen.queryByRole('dialog')).toBeNull();

    finishRenew();
    expect(await screen.findByRole('dialog', { name: 'Встановити пароль' })).toBeInTheDocument();
    // стан пароля прочитано вже з новими токенами
    await waitFor(() => expect(statusReads).toBeGreaterThanOrEqual(2));
  });

  it('«Вийти» показує роботу, доки сервіс входу не відповів, і не починає другого виходу; далі меню закривається', async () => {
    let finish: () => void = () => undefined;
    signOut.mockImplementation(() => new Promise<void>((done) => (finish = done)));
    const user = await openMenu();
    await user.click(screen.getByRole('menuitem', { name: 'Вийти' }));
    const item = await screen.findByRole('menuitem', { name: /Виходимо…/ });
    expect(item).toHaveAttribute('aria-disabled', 'true');
    await user.click(item);
    expect(signOut).toHaveBeenCalledOnce();

    finish();
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(screen.getByRole('button', { name: 'Обліковий запис: Кренцін Максим Дмитрович' })).toHaveFocus();
  });

  it('адміністратор і диспетчер теж можуть змінити свій пароль', async () => {
    current.isTeacher = false;
    current.isAdmin = true;
    await openMenu();
    expect(screen.getByRole('menuitem', { name: 'Змінити пароль' })).toBeInTheDocument();
  });

  it('диспетчер без ролі адміністратора: пароль і «Панель диспетчера» поза панеллю', async () => {
    current.isTeacher = false;
    current.isDispatcher = true;
    await openMenu('/');
    expect(screen.getByRole('menuitem', { name: 'Змінити пароль' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Панель диспетчера' })).toHaveAttribute('href', '/admin');
    expect(screen.queryByRole('menuitem', { name: 'Мій розклад' })).toBeNull();
  });

  it.each([
    [{ isAdmin: true, isDispatcher: false, isTeacher: false }, 'Адміністратор'],
    [{ isAdmin: false, isDispatcher: true, isTeacher: false }, 'Диспетчер'],
    [{ isAdmin: false, isDispatcher: true, isTeacher: true }, 'Диспетчер'],
    [{ isAdmin: true, isDispatcher: false, isTeacher: true }, 'Адміністратор'],
    [{ isAdmin: false, isDispatcher: false, isTeacher: true }, 'Викладач'],
  ])('роль під іменем: %o → «%s»', (roles, label) => {
    Object.assign(current, roles);
    renderWithProviders(<UserMenuSignedIn variant="block" />, { route: '/' });
    expect(screen.getByRole('button', { name: `Кренцін Максим Дмитрович, ${label}. Обліковий запис` })).toBeInTheDocument();
  });

  it('обліковий запис без ролі персоналу пароля тут не змінює', async () => {
    current.isTeacher = false;
    await openMenu();
    expect(screen.queryByRole('menuitem', { name: 'Змінити пароль' })).toBeNull();
    expect(screen.getByRole('menuitem', { name: 'Вийти' })).toBeInTheDocument();
  });

  describe('«Мій розклад» і «Панель диспетчера»', () => {
    it('диспетчер без ролі викладача не бачить «Мій розклад»: свого розкладу в нього немає', async () => {
      current.isTeacher = false;
      current.isAdmin = true;
      await openMenu('/');
      expect(screen.queryByRole('menuitem', { name: 'Мій розклад' })).toBeNull();
      const panel = screen.getByRole('menuitem', { name: 'Панель диспетчера' });
      expect(panel).toHaveAttribute('href', '/admin');
      // пункт відділено від шапки меню, хоч блоку викладача над ним немає
      expect(panel.previousElementSibling).toHaveAttribute('role', 'separator');
    });

    it('викладач, який ще й диспетчер, бачить обидва пункти поза кабінетом і панеллю', async () => {
      current.isTeacher = true;
      current.isAdmin = true;
      await openMenu('/');
      expect(screen.getByRole('menuitem', { name: 'Мій розклад' })).toHaveAttribute('href', '/me');
      expect(screen.getByRole('menuitem', { name: 'Панель диспетчера' })).toHaveAttribute('href', '/admin');
    });

    it('у кабінеті викладач без ролі диспетчера не бачить жодного з них', async () => {
      await openMenu('/me');
      expect(screen.queryByRole('menuitem', { name: 'Мій розклад' })).toBeNull();
      expect(screen.queryByRole('menuitem', { name: 'Панель диспетчера' })).toBeNull();
    });

    it('у кабінеті є шлях до публічного розкладу: на телефоні його більше ніде немає', async () => {
      await openMenu('/me/absences');
      expect(screen.getByRole('menuitem', { name: 'Розклад коледжу' })).toHaveAttribute('href', '/');
    });

    it('від 1024 px «Розклад коледжу» вже є в шапці кабінету, тож меню його не повторює', async () => {
      vi.spyOn(window, 'matchMedia').mockImplementation(
        (query: string) => ({ matches: query === '(min-width: 1024px)', media: query, addEventListener: () => {}, removeEventListener: () => {} }) as never,
      );
      await openMenu('/me/absences');
      expect(screen.queryByRole('menuitem', { name: 'Розклад коледжу' })).toBeNull();
    });

    it('поза кабінетом «Розклад коледжу» не дублюється', async () => {
      await openMenu('/g/4КІ1');
      expect(screen.queryByRole('menuitem', { name: 'Розклад коледжу' })).toBeNull();
    });

    it('у панелі диспетчера сам диспетчер не бачить жодного з них', async () => {
      current.isTeacher = false;
      current.isAdmin = true;
      await openMenu('/admin');
      expect(screen.queryByRole('menuitem', { name: 'Мій розклад' })).toBeNull();
      expect(screen.queryByRole('menuitem', { name: 'Панель диспетчера' })).toBeNull();
    });
  });
});
