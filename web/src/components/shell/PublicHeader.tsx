import { Search } from 'lucide-react';
import { Link, useLocation } from 'react-router';
import { navFor, type LayoutKind } from '@/app/routes';
import { useScrolled } from '@/hooks/useScrolled';
import { cn } from '@/lib/cn';
import { useCommandStore } from '@/stores/commands';
import { IconButton } from '../ui/IconButton';
import { activeNavId } from './activeSection';
import { SearchTrigger } from './SearchTrigger';
import { StandTimeBadge } from './StandClock';
import { ThemeSwitch } from './ThemeSwitch';
import { UserMenu } from './UserMenu';
import { Wordmark } from './Wordmark';

const LINK = [
  'nav-link relative inline-flex h-10 items-center rounded-control px-2 xl:px-3 text-ui whitespace-nowrap transition-colors duration-150',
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
      className={cn(LINK, active ? 'font-[700] text-accent' : 'font-[550] text-secondary hover-fine:text-accent focus-visible:text-primary')}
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
 * На сайті тут же тумблер теми (увесь вибір — у підвалі), у кабінеті тема — в меню користувача. Парності в шапці
 * немає: вона стоїть один раз на сторінці.
 */
export function PublicHeader({ layout = 'public' }: { layout?: Extract<LayoutKind, 'public' | 'teacher'> }) {
  const nav = navFor(layout).filter((route) => route.nav.header);
  const { pathname } = useLocation();
  const activeId = activeNavId(nav, pathname);
  const scrolled = useScrolled();
  const openSearch = useCommandStore((state) => state.setOpen);
  const onHome = layout === 'public' && pathname === '/';

  return (
    <header
      className={cn(
        'sticky top-0 z-30 border-b bg-surface transition-[border-color] duration-150 print:hidden',
        scrolled ? 'border-default' : 'border-separator',
      )}
    >
      {/* рядок — контейнер `header`: на тестовому стенді позначка часу забирає місце, і вужче за 26 rem назва
          «Розклад ВТФК» ховається (лишається знак), щоб позначка не лягала на неї */}
      <div className="group/header @container/header mx-auto flex h-(--header-height) w-full max-w-[calc(76rem+2*var(--page-gutter))] items-center gap-2 px-(--page-gutter)">
        <Wordmark
          to={layout === 'teacher' ? '/me' : '/'}
          className="-ms-1 px-1"
          textClassName={
            layout === 'public'
              ? 'group-has-[[data-stand-time]]/header:@max-[26rem]/header:hidden'
              : 'group-has-[[data-stand-time]]/header:@max-[22rem]/header:hidden'
          }
        />
        <nav aria-label={layout === 'teacher' ? 'Кабінет викладача' : 'Розділи сайту'} className="ms-1 hidden lg:block xl:ms-6">
          <ul className="flex items-center gap-1">
            {nav.map((route) => (
              <li key={route.id}>
                <HeaderLink to={route.path} label={route.nav.label} active={route.id === activeId} />
              </li>
            ))}
            {layout === 'teacher' ? (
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
          {/* вужче за 21 rem (телефони до 360 px) тумблер не вміщається поруч із назвою: там тема — в підвалі */}
          {layout === 'public' ? <ThemeSwitch className="hidden @[21rem]/header:inline-flex" /> : null}
          {onHome ? null : (
            <SearchTrigger className="hidden max-w-64 min-w-0 flex-1 lg:@[22rem]/tools:flex xl:max-w-[18.5rem]" />
          )}
          <IconButton
            label="Пошук розкладу"
            shortcut="mod+k"
            icon={<Search aria-hidden="true" className="size-5" />}
            size="lg"
            className={cn('shrink-0', !onHome && 'lg:@[22rem]/tools:hidden', onHome && 'lg:hidden')}
            onClick={(event) => {
              // Safari не фокусує кнопку при натисканні: без цього фокус після закриття пошуку падав на <body>
              event.currentTarget.focus({ preventScroll: true });
              openSearch(true);
            }}
          />
          <UserMenu />
        </div>
      </div>
    </header>
  );
}
