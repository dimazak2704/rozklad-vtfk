import { CalendarDays, ChevronRight, ChevronsUpDown, GraduationCap, KeyRound, LayoutDashboard, LogOut, SunMoon, UserRound } from 'lucide-react';
import { DropdownMenu } from 'radix-ui';
import { Component, lazy, Suspense, useCallback, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import { useOwnPasswordInfo } from '@/api/account';
import { MOCK_API } from '@/api/client';
import { ACTIVE_ROUTES, paths } from '@/app/routes';
import { useCurrentUser } from '@/auth/useCurrentUser';
import { cn } from '@/lib/cn';
import { notify } from '../ui/toast';
import { Avatar } from '../ui/Avatar';
import { Tooltip, TruncatedText } from '../ui/Tooltip';
import { profilePath } from './tab-model';
import { useThemeLabel } from './theme-options';
import { useReopenAfterGoogle } from './useReopenAfterGoogle';
import { ThemeRadioItems } from './ThemeToggle';

/**
 * Вікно пароля з формою (react-hook-form і zod) — окрема частина коду: меню облікового запису є на кожній
 * сторінці, а вікно відкривають рідко. Частина починає вантажитися, щойно меню відкрили, тож до кліку на
 * пункт вона зазвичай уже є.
 */
const loadChangePasswordDialog = () => import('./ChangePasswordDialog');
const lazyPasswordDialog = () =>
  lazy(() => loadChangePasswordDialog().then((module) => ({ default: module.ChangePasswordDialog })));

/**
 * Частина коду вікна не завантажилась (немає мережі): замість сторінки помилки — тост, вікно закривається, а
 * наступне відкриття пробує завантажити його знову (браузер може тримати невдале завантаження до перезавантаження
 * сторінки — тоді знову тост, але сторінка працює далі).
 */
class PasswordDialogBoundary extends Component<{ onFail: () => void; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch() {
    notify.error('Не вдалося відкрити вікно пароля', undefined, {
      id: 'password-dialog-load',
      description: "Перевірте з'єднання з інтернетом і спробуйте ще раз.",
    });
    this.props.onFail();
  }

  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

const ITEM =
  'flex min-h-9 cursor-default select-none items-center gap-2.5 rounded-control px-2.5 text-ui text-primary outline-none data-highlighted:bg-hover pointer-coarse:min-h-11';

const POPOVER = 'anim-pop z-50 rounded-popover border border-default bg-raised p-1.5 text-primary shadow-popover';

interface UserMenuProps {
  /** `avatar` — коло 32 px з ціллю 44 px (шапки); `block` — аватар, імʼя й роль рядком (низ бічної панелі). */
  variant?: 'avatar' | 'block';
  /** Застаріле: колишня синя смуга. */
  tone?: 'default' | 'on-shell';
}

/**
 * Гостям — тихе текстове посилання «Увійти»; користувачу — меню з кабінетом, панеллю, профілем (коли сторінка
 * профілю є в реєстрі), темою, паролем і виходом. Студент поза /s бачить «Кабінет студента»: публічні сторінки
 * не мають іншого шляху назад.
 * Тема — один пункт «Тема» з підменю (три варіанти, поточний позначено); однакова в кабінеті й панелі диспетчера.
 * Пароль — лише персоналу (викладач, диспетчер): «Змінити пароль», а без пароля (вхід лише через Google) —
 * «Встановити пароль». Після підтвердження через Google сервіс входу повертає сюди з `?password=set`, і вікно
 * відкривається знову.
 */
export function UserMenu({ variant = 'avatar' }: UserMenuProps) {
  const { status, user, roles, isAdmin, isTeacher, isStudent, signOut, isDevBypass } = useCurrentUser();
  const location = useLocation();
  const { pathname } = location;
  const themeLabel = useThemeLabel();
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [returnedFromGoogle, setReturnedFromGoogle] = useState(false);
  // вікно монтується після першого відкриття і лишається змонтованим: анімація закриття відіграє до кінця
  const [passwordMounted, setPasswordMounted] = useState(false);
  if (passwordOpen && !passwordMounted) setPasswordMounted(true);
  // новий лінивий компонент після збою: React.lazy запам'ятовує відмову і сам уже не повторив би.
  // Вікно знімається до наступного відкриття, тож без мережі завантаження не повторюється по колу
  const [PasswordDialog, setPasswordDialog] = useState(lazyPasswordDialog);
  const [dialogAttempt, setDialogAttempt] = useState(0);
  const passwordDialogFailed = () => {
    setPasswordOpen(false);
    setReturnedFromGoogle(false);
    setPasswordMounted(false);
    setPasswordDialog(lazyPasswordDialog);
    setDialogAttempt((attempt) => attempt + 1);
  };
  const staff = status === 'authenticated' && !!user && (isTeacher || isAdmin);
  // стан пароля визначає назву пункту меню; той самий запит потім читає вікно
  const passwordInfo = useOwnPasswordInfo(staff);
  const passwordLabel = passwordInfo.data?.status === 'NO_PASSWORD' ? 'Встановити пароль' : 'Змінити пароль';
  const reopen = useCallback(() => {
    setReturnedFromGoogle(true);
    setPasswordOpen(true);
  }, []);
  // dev без сервісу входу (VITE_DEV_AUTH_ROLES, мок-API) токенів не має: оновлювати нічого
  useReopenAfterGoogle(staff, reopen, !isDevBypass && !MOCK_API);
  const changePasswordOpen = (open: boolean) => {
    setPasswordOpen(open);
    if (!open) setReturnedFromGoogle(false);
  };

  if (status !== 'authenticated' || !user) {
    const to = paths.login(pathname === '/' ? undefined : pathname + location.search);
    return (
      <Link
        to={to}
        className={cn(
          // та сама нейтральна риска наведення, що й у розділів шапки (interaction.css, `.nav-link`)
          'nav-link relative inline-flex h-10 items-center rounded-control px-3 text-ui font-[650] whitespace-nowrap text-primary',
          'active:bg-active pointer-coarse:h-11',
          'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
        )}
      >
        Увійти
      </Link>
    );
  }

  const roleLabel = isAdmin ? 'Диспетчер' : isTeacher ? 'Викладач' : roles?.includes('STUDENT') ? 'Студент' : 'Користувач';
  // «Профіль» (DEC-06) — лише коли сторінку профілю вже додано в реєстр
  const profile = profilePath(ACTIVE_ROUTES, roles ?? []);
  const inCabinet = pathname.startsWith('/me');
  const inAdmin = pathname.startsWith('/admin');
  const inStudentCabinet = pathname === '/s' || pathname.startsWith('/s/');

  return (
    <>
      <DropdownMenu.Root
        onOpenChange={(open) => {
          if (open && (isTeacher || isAdmin)) void loadChangePasswordDialog().catch(() => undefined);
        }}
      >
        {/* у шапці — лише аватар: підказка називає меню, як у сусідніх кнопок пошуку й теми; у бічній панелі імʼя видно */}
        <Tooltip content={`Обліковий запис: ${user.name}`} side="bottom" align="end" disabled={variant === 'block'}>
          <DropdownMenu.Trigger
            // у бічній панелі видно ще й роль: видимий текст кнопки має бути частиною її назви (WCAG 2.5.3)
            aria-label={variant === 'block' ? `Обліковий запис: ${user.name}, ${roleLabel}` : `Обліковий запис: ${user.name}`}
            className={cn(
              'flex shrink-0 items-center rounded-control transition-[background-color] duration-150',
              'hover:bg-hover active:bg-active aria-expanded:bg-hover',
              'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
              // у шапці — коло 44 px навколо аватара 32 px; shrink-0, бо тісна шапка стискала кнопку до овалу 32×44
              variant === 'block' ? 'h-11 w-full gap-2.5 px-2 text-start' : '-m-1 size-11 justify-center rounded-full',
            )}
          >
            <Avatar name={user.name} />
            {variant === 'block' ? (
              <>
                <span className="flex min-w-0 flex-1 flex-col">
                  {/* довге імʼя в рейці 232 px обрізається — повне в підказці, лише коли справді обрізане */}
                  <TruncatedText className="truncate text-ui font-[650] text-primary">{user.name}</TruncatedText>
                  <span className="truncate text-caption text-muted">{roleLabel}</span>
                </span>
                <ChevronsUpDown aria-hidden="true" className="size-4 text-muted" />
              </>
            ) : null}
          </DropdownMenu.Trigger>
        </Tooltip>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align={variant === 'block' ? 'start' : 'end'}
            side={variant === 'block' ? 'top' : 'bottom'}
            sideOffset={6}
            collisionPadding={8}
            className={cn(POPOVER, 'min-w-60')}
          >
            <div className="flex items-center gap-2.5 px-2.5 py-2">
              <Avatar name={user.name} size="lg" />
              <div className="flex min-w-0 flex-col">
                <TruncatedText className="truncate text-ui font-[650]">{user.name}</TruncatedText>
                <span className="truncate text-caption text-muted">
                  {roleLabel}
                  {user.username ? ` · ${user.username}` : ''}
                  {isDevBypass ? ' · dev' : ''}
                </span>
              </div>
            </div>
            {isStudent && !inStudentCabinet ? (
              <>
                <DropdownMenu.Separator className="my-1 h-px bg-[var(--border-color-separator)]" />
                <DropdownMenu.Item asChild className={ITEM}>
                  <Link to="/s">
                    <GraduationCap aria-hidden="true" className="size-4 text-muted" />
                    Кабінет студента
                  </Link>
                </DropdownMenu.Item>
              </>
            ) : null}
            {(isTeacher || isAdmin) && !inCabinet ? (
              <>
                <DropdownMenu.Separator className="my-1 h-px bg-[var(--border-color-separator)]" />
                <DropdownMenu.Item asChild className={ITEM}>
                  <Link to="/me">
                    <CalendarDays aria-hidden="true" className="size-4 text-muted" />
                    Мій розклад
                  </Link>
                </DropdownMenu.Item>
              </>
            ) : null}
            {isAdmin && !inAdmin ? (
              <>
                {inCabinet ? <DropdownMenu.Separator className="my-1 h-px bg-[var(--border-color-separator)]" /> : null}
                <DropdownMenu.Item asChild className={ITEM}>
                  <Link to="/admin">
                    <LayoutDashboard aria-hidden="true" className="size-4 text-muted" />
                    Панель диспетчера
                  </Link>
                </DropdownMenu.Item>
              </>
            ) : null}
            <DropdownMenu.Separator className="my-1 h-px bg-[var(--border-color-separator)]" />
            {profile ? (
              <DropdownMenu.Item asChild className={ITEM}>
                <Link to={profile}>
                  <UserRound aria-hidden="true" className="size-4 text-muted" />
                  Профіль
                </Link>
              </DropdownMenu.Item>
            ) : null}
            <DropdownMenu.Sub>
              <DropdownMenu.SubTrigger className={cn(ITEM, 'data-[state=open]:bg-hover')}>
                <SunMoon aria-hidden="true" className="size-4 text-muted" />
                <span className="flex-1">Тема</span>
                <span className="text-caption text-muted">{themeLabel}</span>
                <ChevronRight aria-hidden="true" className="size-4 text-muted" />
              </DropdownMenu.SubTrigger>
              <DropdownMenu.Portal>
                <DropdownMenu.SubContent sideOffset={6} alignOffset={-6} collisionPadding={8} className={cn(POPOVER, 'min-w-48')}>
                  <ThemeRadioItems />
                </DropdownMenu.SubContent>
              </DropdownMenu.Portal>
            </DropdownMenu.Sub>
            {isTeacher || isAdmin ? (
              <DropdownMenu.Item className={ITEM} onSelect={() => setPasswordOpen(true)}>
                <KeyRound aria-hidden="true" className="size-4 text-muted" />
                {passwordLabel}
              </DropdownMenu.Item>
            ) : null}
            <DropdownMenu.Separator className="my-1 h-px bg-[var(--border-color-separator)]" />
            <DropdownMenu.Item className={ITEM} onSelect={() => void signOut()}>
              <LogOut aria-hidden="true" className="size-4 text-muted" />
              Вийти
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      {(isTeacher || isAdmin) && passwordMounted ? (
        <PasswordDialogBoundary key={dialogAttempt} onFail={passwordDialogFailed}>
          <Suspense fallback={null}>
            <PasswordDialog
              open={passwordOpen}
              onOpenChange={changePasswordOpen}
              username={user.username || undefined}
              returnedFromGoogle={returnedFromGoogle}
            />
          </Suspense>
        </PasswordDialogBoundary>
      ) : null}
    </>
  );
}

