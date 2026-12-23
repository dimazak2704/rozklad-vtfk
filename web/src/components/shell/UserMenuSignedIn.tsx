import { Building, CalendarDays, ChevronRight, ChevronsUpDown, KeyRound, LayoutDashboard, LogOut, SunMoon } from 'lucide-react';
import { DropdownMenu } from 'radix-ui';
import { useCallback, useRef, useState, type ComponentProps, type ComponentType } from 'react';
import { Link, useLocation } from 'react-router';
import { useOwnPasswordInfo } from '@/api/account';
import { MOCK_API } from '@/api/client';
import { useCurrentUser } from '@/auth/useCurrentUser';
import { useSignOut } from '@/auth/useSignOut';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { cn } from '@/lib/cn';
import { Avatar } from '../ui/Avatar';
import { Spinner } from '../ui/Spinner';
import { notify } from '../ui/toast';
import { Tooltip, TruncatedText } from '../ui/Tooltip';
import { useThemeLabel } from './theme-options';
import { useCloseOnNavigation } from './useCloseOnNavigation';
import { useReopenAfterGoogle } from './useReopenAfterGoogle';
import type { ChangePasswordDialog } from './ChangePasswordDialog';
import { ThemeRadioItems } from './ThemeToggle';

// форма пароля (zod, react-hook-form) потрібна лише персоналу і лише після кліку: окрема частина коду,
// щоб публічна сторінка розкладу не вантажила її на старті. Код починає вантажитись, щойно меню відкрилось
const loadChangePasswordDialog = () => import('./ChangePasswordDialog').then((module) => module.ChangePasswordDialog);
/** Шапка показує розділи (і «Розклад коледжу» в кабінеті) від Tailwind `lg`. */
const HEADER_NAV_QUERY = '(min-width: 1024px)';

const ITEM =
  'flex min-h-9 cursor-default select-none items-center gap-2.5 rounded-control px-2.5 text-ui text-primary outline-none data-highlighted:bg-hover pointer-coarse:min-h-11';

const POPOVER = 'anim-pop z-50 rounded-popover border border-default bg-raised p-1.5 text-primary shadow-popover';

export interface UserMenuSignedInProps {
  /** `avatar` — коло 32 px з ціллю 44 px (шапки); `block` — аватар, імʼя й роль рядком (низ бічної панелі). */
  variant: 'avatar' | 'block';
}

/**
 * Меню користувача, що увійшов: кабінет, панель, тема, пароль і вихід (окрема частина коду, UserMenu.tsx).
 * Тема — один пункт «Тема» з підменю (три варіанти, поточний позначено); однакова в кабінеті й панелі диспетчера.
 * Пароль — лише персоналу (викладач, диспетчер): «Змінити пароль», а без пароля (вхід лише через Google) —
 * «Встановити пароль». Після підтвердження через Google сервіс входу повертає сюди з `?password=set`, і вікно
 * відкривається знову.
 */
export function UserMenuSignedIn({ variant }: UserMenuSignedInProps) {
  const { status, user, isAdmin, isDispatcher, isOffice, isTeacher, isDevBypass } = useCurrentUser();
  const { leave, leaving } = useSignOut();
  const [menuOpen, setMenuOpen] = useState(false);
  const { pathname } = useLocation();
  const themeLabel = useThemeLabel();
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [returnedFromGoogle, setReturnedFromGoogle] = useState(false);
  // вікно монтується з першим відкриттям і далі лишається змонтованим, щоб анімація закриття не обривалась
  const [PasswordDialog, setPasswordDialog] = useState<ComponentType<ComponentProps<typeof ChangePasswordDialog>> | null>(null);
  const openPassword = useCallback(() => {
    loadChangePasswordDialog()
      .then((loaded) => {
        setPasswordDialog(() => loaded);
        setPasswordOpen(true);
      })
      // немає мережі: сторінка лишається на місці, а не йде в межу помилок; наступний клік пробує знову
      .catch(() => notify.error('Не вдалося відкрити вікно пароля', undefined, { description: 'Перевірте звʼязок і спробуйте ще раз.' }));
  }, []);
  // вікно відкриваємо, коли меню вже закрилося й повернуло фокус: інакше воно забирало фокус із поля, і порожній
  // «Поточний пароль» одразу ставав червоним
  const passwordChosen = useRef(false);
  useCloseOnNavigation(useCallback(() => setMenuOpen(false), []));
  const staff = status === 'authenticated' && !!user && (isTeacher || isOffice);
  // стан пароля визначає назву пункту меню; той самий запит потім читає вікно
  const passwordInfo = useOwnPasswordInfo(staff);
  const passwordLabel = passwordInfo.data?.status === 'NO_PASSWORD' ? 'Встановити пароль' : 'Змінити пароль';
  const reopen = useCallback(() => {
    setReturnedFromGoogle(true);
    openPassword();
  }, [openPassword]);
  // dev без сервісу входу (VITE_DEV_AUTH_ROLES, мок-API) токенів не має: оновлювати нічого
  useReopenAfterGoogle(staff, reopen, !isDevBypass && !MOCK_API);
  const changePasswordOpen = (open: boolean) => {
    setPasswordOpen(open);
    if (!open) setReturnedFromGoogle(false);
  };

  // від 1024 px «Розклад коледжу» вже стоїть у шапці кабінету (PublicHeader, lg:block)
  const headerNav = useMediaQuery(HEADER_NAV_QUERY);

  if (!user) return null;

  // найширша з ролей: адміністратор, що ще й викладає, — «Адміністратор»
  const roleLabel = isAdmin ? 'Адміністратор' : isDispatcher ? 'Диспетчер' : isTeacher ? 'Викладач' : 'Користувач';
  const inCabinet = pathname.startsWith('/me');
  const inAdmin = pathname.startsWith('/admin');

  return (
    <>
      <DropdownMenu.Root
        open={menuOpen}
        onOpenChange={(open) => {
          setMenuOpen(open);
          if (open && staff) loadChangePasswordDialog().catch(() => undefined); // скаже вікно, коли його відкриють
        }}
      >
        {/* у шапці — лише аватар: підказка називає меню, як у сусідніх кнопок пошуку й теми; у бічній панелі імʼя видно */}
        <Tooltip content={`Обліковий запис: ${user.name}`} side="bottom" align="end" disabled={variant === 'block'}>
          <DropdownMenu.Trigger
            // у бічній панелі видно імʼя й роль — назва починається з них (WCAG 2.5.3); у шапці — лише аватар
            aria-label={variant === 'block' ? `${user.name}, ${roleLabel}. Обліковий запис` : `Обліковий запис: ${user.name}`}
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
            onCloseAutoFocus={() => {
              if (!passwordChosen.current) return;
              passwordChosen.current = false;
              openPassword();
            }}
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
            {/* «Мій розклад» — лише тим, хто викладає: у диспетчера без ролі викладача свого розкладу немає */}
            {isTeacher && !inCabinet ? (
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
            {isOffice && !inAdmin ? (
              <>
                {inCabinet || !isTeacher ? <DropdownMenu.Separator className="my-1 h-px bg-[var(--border-color-separator)]" /> : null}
                <DropdownMenu.Item asChild className={ITEM}>
                  <Link to="/admin">
                    <LayoutDashboard aria-hidden="true" className="size-4 text-muted" />
                    Панель диспетчера
                  </Link>
                </DropdownMenu.Item>
              </>
            ) : null}
            {/* з кабінету на телефоні й планшеті іншого шляху до публічного розкладу немає: «Розклад коледжу» є лише
                в шапці від 1024 px, а нижні вкладки — розділи кабінету. Від 1024 px пункт не дублює посилання шапки */}
            {inCabinet && !headerNav ? (
              <>
                <DropdownMenu.Separator className="my-1 h-px bg-[var(--border-color-separator)]" />
                <DropdownMenu.Item asChild className={ITEM}>
                  <Link to="/">
                    <Building aria-hidden="true" className="size-4 text-muted" />
                    Розклад коледжу
                  </Link>
                </DropdownMenu.Item>
              </>
            ) : null}
            <DropdownMenu.Separator className="my-1 h-px bg-[var(--border-color-separator)]" />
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
            {isTeacher || isOffice ? (
              <DropdownMenu.Item className={ITEM} onSelect={() => (passwordChosen.current = true)}>
                <KeyRound aria-hidden="true" className="size-4 text-muted" />
                {passwordLabel}
              </DropdownMenu.Item>
            ) : null}
            <DropdownMenu.Separator className="my-1 h-px bg-[var(--border-color-separator)]" />
            <DropdownMenu.Item
              className={ITEM}
              aria-disabled={leaving || undefined}
              onSelect={(event) => {
                // меню лишається відкритим, доки сервіс входу не відповів: видно, що вихід триває
                event.preventDefault();
                if (!leaving) void leave().finally(() => setMenuOpen(false));
              }}
            >
              {leaving ? <Spinner size="sm" label="" className="text-muted" /> : <LogOut aria-hidden="true" className="size-4 text-muted" />}
              {leaving ? 'Виходимо…' : 'Вийти'}
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      {(isTeacher || isOffice) && PasswordDialog ? (
        <PasswordDialog
          open={passwordOpen}
          onOpenChange={changePasswordOpen}
          username={user.username || undefined}
          returnedFromGoogle={returnedFromGoogle}
        />
      ) : null}
    </>
  );
}
