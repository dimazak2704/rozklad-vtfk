import { Search } from 'lucide-react';
import { Link, useLocation } from 'react-router';
import { navFor, type LayoutKind } from '@/app/routes';
import { useNavContext } from '@/app/useNavContext';
import { useCurrentUser } from '@/auth/useCurrentUser';
import { useScrolled } from '@/hooks/useScrolled';
import { useClockState } from '@/lib/clock';
import { cn } from '@/lib/cn';
import { useCommandStore } from '@/stores/commands';
import { IconButton } from '../ui/IconButton';
import { MoreMenu } from '../ui/MoreMenu';
import { activeNavId } from './activeSection';
import { NotificationBell } from './NotificationBell';
import { SearchTrigger } from './SearchTrigger';
import { StandTimeBadge } from './StandClock';
import { UserMenu } from './UserMenu';
import { Wordmark } from './Wordmark';

/** Кабінет: куди веде знак і як підписано навігацію; у публічної частини кабінету немає. */
const CABINETS = {
  public: null,
  teacher: { home: '/me', label: 'Кабінет викладача' },
  student: { home: '/s', label: 'Кабінет студента' },
} as const;

/**
 * Скільки розділів кабінету вміщується в шапку поруч з «Розклад коледжу», пошуком, дзвіночком, аватаром і (на
 * стенді) годинником уже від 1024 px. Більше — і в рядку лишаються основні розділи (`nav.tab: 'primary'`) та
 * відкритий зараз, а решта переходить у меню «⋯» після них, як «Ще» в нижній панелі телефона.
 */
const MAX_INLINE = 5;

const LINK = [
  'nav-link relative inline-flex h-10 items-center rounded-control px-3 text-ui whitespace-nowrap transition-colors duration-150',
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
].join(' ');

/**
 * Текстове посилання шапки: активне — чорнилом з рискою 2 px акценту на 6 px нижче тексту. Мишею під
 * пунктом проїжджає та сама риска, але нейтральна (interaction.css, `.nav-link`); фокус показує її одразу.
 */
function HeaderLink({ to, label, active }: { to: string; label: string; active: boolean }) {
  return (
    <Link
      to={to}
      aria-current={active ? 'page' : undefined}
      className={cn(LINK, active ? 'font-[650] text-primary' : 'font-[550] text-secondary hover-fine:text-primary focus-visible:text-primary')}
    >
      {/* невидимий жирний дублікат тримає ширину, щоб сусіди не «стрибали» при переході */}
      <span className="inline-grid">
        <span className="col-start-1 row-start-1">{label}</span>
        <span aria-hidden="true" className="invisible col-start-1 row-start-1 font-[650]">
          {label}
        </span>
      </span>
    </Link>
  );
}

/**
 * Шапка публічного сайту й кабінету — на полотні, без смуги: знак і назва, три розділи текстом, тихе поле
 * пошуку (на головній його немає — там велике поле) і «Увійти» чи аватар. Лінія знизу зʼявляється лише
 * після прокрутки. Вужче за 1024 px — знак, назва, пошук іконкою; розділи — у нижній панелі.
 * Теми й парності в шапці немає: тема — у підвалі й меню користувача, парність — один раз на сторінці.
 */
export function PublicHeader({ layout = 'public' }: { layout?: Extract<LayoutKind, 'public' | 'teacher' | 'student'> }) {
  const nav = navFor(layout, useNavContext()).filter((route) => route.nav.header);
  const cabinet = CABINETS[layout];
  const { pathname } = useLocation();
  const activeId = activeNavId(nav, pathname);
  const collapse = nav.length > MAX_INLINE;
  const inline = collapse ? nav.filter((route) => route.nav.tab === 'primary' || route.id === activeId) : nav;
  const overflow = collapse ? nav.filter((route) => !inline.includes(route)) : [];
  const scrolled = useScrolled();
  const openSearch = useCommandStore((state) => state.setOpen);
  const onHome = layout === 'public' && pathname === '/';
  // увійшла людина на стенді: годинник стенда, пошук, дзвіночок і аватар поруч не вміщаються з назвою на вузькому
  // телефоні — тоді лишається знак (назва є в його підписі для читача екрана)
  const signedIn = useCurrentUser().status === 'authenticated';
  const { standTime } = useClockState();
  const crowded = signedIn && standTime;

  return (
    <header
      className={cn(
        'sticky top-0 z-30 border-b bg-canvas transition-[border-color] duration-150',
        scrolled ? 'border-separator' : 'border-transparent',
      )}
    >
      <div className="mx-auto flex h-(--header-height) w-full max-w-[calc(76rem+2*var(--page-gutter))] items-center gap-2 px-(--page-gutter)">
        <Wordmark to={cabinet?.home ?? '/'} className="-ms-1 px-1" textClassName={crowded ? 'max-[439.98px]:hidden' : undefined} />
        <nav aria-label={cabinet?.label ?? 'Розділи сайту'} className="ms-6 hidden lg:block">
          <ul className="flex items-center gap-1">
            {inline.map((route) => (
              <li key={route.id}>
                <HeaderLink to={route.path} label={route.nav.label} active={route.id === activeId} />
              </li>
            ))}
            {overflow.length > 0 ? (
              <li className="relative">
                <MoreMenu label="Інші розділи" align="start" items={overflow.map((route) => ({ label: route.nav.label, to: route.path }))} />
              </li>
            ) : null}
            {cabinet ? (
              <li>
                <HeaderLink to="/" label="Розклад коледжу" active={false} />
              </li>
            ) : null}
          </ul>
        </nav>

        {/* праворуч — усе, що лишилося після розділів (контейнер `tools`): ширина групи, а не вікна, вирішує, що
            влазить. Поле пошуку — лише від 22 rem групи (тоді в ньому хоча б «Пошук» і Ctrl K), інакше кнопка-іконка
            з підказкою; повний текст годинника стенда — лише коли поруч ще вміщується повне поле */}
        <div data-header-tools="" className="@container/tools ms-auto flex min-w-0 flex-1 items-center justify-end gap-2">
          <StandTimeBadge expand="tools" />
          {onHome ? null : (
            <SearchTrigger className="hidden max-w-64 min-w-0 flex-1 lg:@[22rem]/tools:flex xl:max-w-[18.5rem]" />
          )}
          <IconButton
            label="Пошук розкладу"
            shortcut="mod+k"
            icon={<Search aria-hidden="true" className="size-5" />}
            size="lg"
            className={cn('shrink-0', !onHome && 'lg:@[22rem]/tools:hidden', onHome && 'lg:hidden')}
            onClick={() => openSearch(true)}
          />
          <NotificationBell />
          <UserMenu />
        </div>
      </div>
    </header>
  );
}
