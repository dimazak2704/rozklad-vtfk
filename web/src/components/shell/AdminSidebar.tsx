import { CalendarRange, ChevronDown, ChevronRight, Menu, PanelLeftClose, PanelLeftOpen, SlidersHorizontal } from 'lucide-react';
import { useCallback, useState, type Ref } from 'react';
import { Link, useLocation, useMatch } from 'react-router';
import { navFor, routeAvailable, type AppRoute, type NavMeta, type NavSection } from '@/app/routes';
import { useRouteFeatures } from '@/app/useRouteFeatures';
import { cn } from '@/lib/cn';
import { IconButton } from '../ui/IconButton';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/Popover';
import { Tooltip } from '../ui/Tooltip';
import { useCloseOnNavigation } from './useCloseOnNavigation';
import { UserMenu } from './UserMenu';
import { Wordmark } from './Wordmark';

/** Позначка біля пункту: є щось, що чекає рішення (одна крапка, без чисел). */
export interface SidebarCount {
  value: number;
  unresolved?: boolean;
}

interface AdminSidebarProps {
  collapsed: boolean;
  onToggleCollapsed?: () => void;
  /** Рейка, яку не розгорнути (планшет): кнопка вгорі відкриває меню з назвами поверх сторінки. */
  onOpenMenu?: () => void;
  menuButtonRef?: Ref<HTMLButtonElement>;
  /** Клік по пункту (закрити шторку на планшеті). */
  onNavigate?: () => void;
  /** Що чекає рішення за id маршруту: `{ 'admin-changes': { value: 3, unresolved: true } }` — показується крапкою. */
  counts?: Readonly<Record<string, SidebarCount | undefined>>;
  /** Блок користувача внизу (на десктопі; у шторці він у верхній панелі). */
  showUser?: boolean;
  className?: string;
}

/** Групи, що згортаються: стан кожної запамʼятовується окремо. */
const GROUPS: ReadonlyArray<{ section: Exclude<NavSection, 'Щодня'>; id: string; storageKey: string }> = [
  { section: 'Планування', id: 'sidebar-planning', storageKey: 'rozklad.sidebar.planning' },
  { section: 'Система', id: 'sidebar-system', storageKey: 'rozklad.sidebar.system' },
];

function readOpen(storageKey: string): boolean {
  try {
    return localStorage.getItem(storageKey) === 'open';
  } catch {
    return false;
  }
}

type Item = AppRoute & { nav: NavMeta };

function NavItem({
  item,
  collapsed,
  count,
  onNavigate,
}: {
  item: Item;
  collapsed: boolean;
  count?: SidebarCount;
  onNavigate?: () => void;
}) {
  const { pathname } = useLocation();
  const label = item.nav.sidebarLabel ?? item.nav.label;
  const prefixActive = item.nav.activePrefix ? pathname.startsWith(item.nav.activePrefix) : false;
  // «Сьогодні» (/admin) — лише точний збіг, інші — і їхні підсторінки (як `end` у NavLink)
  const routeActive = Boolean(useMatch({ path: item.path, end: item.path === '/admin' }));
  const active = routeActive || prefixActive;
  const needsDecision = Boolean(count?.unresolved && count.value > 0);
  // клас — рядком, а не функцією NavLink: у згорнутій рейці посилання стоїть у Tooltip (Radix Slot), а Slot
  // склеює className як рядки — функція губилася, і з нею центрування, тло й підсвітка вибраного пункту
  const link = (
    <Link
      to={item.path}
      onClick={onNavigate}
      // підсвічений розділ («Довідники» на сторінці викладачів) читач екрана теж чує як поточний: це не сама
      // сторінка посилання, тож `true`, а не `page`
      aria-current={routeActive ? 'page' : prefixActive ? 'true' : undefined}
      aria-label={collapsed ? (needsDecision ? `${label}: потрібне рішення` : label) : undefined}
      className={cn(
        'group/item relative flex h-10 items-center gap-3 rounded-control text-ui transition-[background-color,color] duration-150',
        'focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus pointer-coarse:h-11',
        collapsed ? 'justify-center px-0' : 'px-3',
        active ? 'bg-selected font-[700] text-accent' : 'font-[550] text-secondary hover:bg-hover hover:text-primary active:bg-active',
      )}
    >
      <item.nav.icon aria-hidden="true" className={cn('size-[1.125rem] shrink-0', active ? 'text-accent' : 'text-muted group-hover/item:text-secondary')} />
      {!collapsed ? <span className="truncate">{label}</span> : null}
      {needsDecision ? (
        <span
          aria-hidden={collapsed || undefined}
          className={cn('size-2 shrink-0 rounded-full bg-change', collapsed ? 'absolute end-1.5 top-1.5' : 'ms-auto')}
        >
          {!collapsed ? <span className="sr-only">потрібне рішення</span> : null}
        </span>
      ) : null}
    </Link>
  );
  return (
    <li>
      {collapsed ? (
        <Tooltip content={label} side="right">
          {link}
        </Tooltip>
      ) : (
        link
      )}
    </li>
  );
}

interface SectionItems {
  title: Exclude<NavSection, 'Щодня'>;
  items: readonly Item[];
  counts?: Readonly<Record<string, SidebarCount | undefined>>;
  onNavigate?: () => void;
}

/** A tablet has room for the daily tools and the active destination. Other links open with their labels. */
function CompactSection({ title, items, current, counts, onNavigate }: SectionItems & { current?: Item }) {
  const [open, setOpen] = useState(false);
  useCloseOnNavigation(useCallback(() => setOpen(false), []));
  const Icon = title === 'Планування' ? CalendarRange : SlidersHorizontal;
  const navigate = () => {
    setOpen(false);
    onNavigate?.();
  };
  return (
    <div className="mt-1 first-of-type:mt-5 first-of-type:border-t first-of-type:border-separator first-of-type:pt-3">
      <Popover open={open} onOpenChange={setOpen}>
        <Tooltip content={title} side="right">
          <PopoverTrigger
            aria-label={title}
            className={cn(
              'relative flex h-10 w-full items-center justify-center rounded-control text-secondary transition-colors hover:bg-hover hover:text-primary active:bg-active pointer-coarse:h-11',
              'focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus aria-expanded:bg-selected aria-expanded:text-accent',
            )}
          >
            <Icon aria-hidden="true" className="size-[1.125rem]" />
            <ChevronRight aria-hidden="true" className="absolute end-0 size-2.5 rtl:rotate-180" />
          </PopoverTrigger>
        </Tooltip>
        <PopoverContent title={title} aria-label={title} side="right" sideOffset={14} width="sm">
          <ul className="flex flex-col gap-0.5">
            {items.map((item) => (
              <NavItem key={item.id} item={item} collapsed={false} count={counts?.[item.id]} onNavigate={navigate} />
            ))}
          </ul>
        </PopoverContent>
      </Popover>
      {current ? (
        <ul className="mt-0.5">
          <NavItem item={current} collapsed count={counts?.[current.id]} onNavigate={onNavigate} />
        </ul>
      ) : null}
    </div>
  );
}

/** An expanded sidebar always exposes the current page, independently of the saved preference. */
function SidebarGroup({
  title,
  id,
  storageKey,
  items,
  collapsed,
  counts,
  onNavigate,
}: SectionItems & {
  id: string;
  storageKey: string;
  collapsed: boolean;
}) {
  const { pathname } = useLocation();
  const [open, setOpen] = useState(() => readOpen(storageKey));
  const current = items.find((item) =>
    item.nav.activePrefix ? pathname.startsWith(item.nav.activePrefix) : pathname.startsWith(item.path),
  );
  const active = Boolean(current);
  const shown = open || active;

  const toggle = () => {
    const next = !open;
    setOpen(next);
    try {
      localStorage.setItem(storageKey, next ? 'open' : 'closed');
    } catch {
      /* приватний режим: просто не запамʼятовуємо */
    }
  };

  if (items.length === 0) return null;
  if (collapsed) return <CompactSection title={title} items={items} current={current} counts={counts} onNavigate={onNavigate} />;
  // заголовок групи — тихий підпис, а не ще один пункт; пункти групи — з відступом і лінією зліва, тож видно,
  // де група закінчується. Стрілка є завжди: у групі з відкритою сторінкою вона дивиться вниз і не згортає
  return (
    <div className="mt-3 first-of-type:mt-5 first-of-type:border-t first-of-type:border-separator first-of-type:pt-3">
      <button
        type="button"
        aria-expanded={shown}
        aria-controls={shown ? id : undefined}
        // не `disabled`: кнопка лишається в порядку Tab, а читач екрана чує, чому групу не згорнути
        aria-disabled={active || undefined}
        aria-describedby={active ? `${id}-why` : undefined}
        onClick={active ? undefined : toggle}
        className={cn(
          'flex h-8 w-full items-center gap-2 rounded-control px-3 text-caption font-semibold text-muted transition-colors duration-150',
          'focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus',
          'pointer-coarse:h-11',
          active ? 'cursor-default' : 'hover:bg-hover hover:text-primary active:bg-active',
        )}
      >
        {title}
        <ChevronDown aria-hidden="true" className={cn('ms-auto size-3.5 transition-transform duration-200', !shown && '-rotate-90 rtl:rotate-90')} />
      </button>
      {/* опис для aria-describedby: прихований, але читач екрана його бере; у назву кнопки не входить */}
      {active ? (
        <span id={`${id}-why`} hidden>
          містить відкриту сторінку
        </span>
      ) : null}
      {shown ? (
        <ul id={id} className="ms-3 mt-0.5 flex flex-col gap-0.5 border-s border-separator ps-2">
          {items.map((item) => (
            <NavItem key={item.id} item={item} collapsed={collapsed} count={counts?.[item.id]} onNavigate={onNavigate} />
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * Бічна панель диспетчера на полотні, відділена тонкою лінією: щоденні інструменти («Сьогодні, Заміни,
 * Розпорядження, Розклад»), далі групи, що згортаються (стан запамʼятовується): «Планування» (навантаження,
 * календар, довідники) і «Система» (налаштування, сповіщення, доступи). Вибраний пункт — тонування й вага,
 * без лічильників; лише крапка біля «Замін», коли щось чекає рішення. Унизу — користувач.
 */
export function AdminSidebar({
  collapsed,
  onToggleCollapsed,
  onOpenMenu,
  menuButtonRef,
  onNavigate,
  counts,
  showUser = false,
  className,
}: AdminSidebarProps) {
  const features = useRouteFeatures();
  const items = navFor('admin').filter((item) => item.nav.sidebar !== false && routeAvailable(item, features));
  const grouped = new Set<NavSection | undefined>(GROUPS.map((group) => group.section));
  const daily = items.filter((item) => !grouped.has(item.nav.section));

  return (
    <div className={cn('office-surface flex h-full flex-col border-e border-separator bg-surface text-primary', className)}>
      <div className={cn('flex h-16 shrink-0 items-center gap-2', collapsed ? 'justify-center px-2' : 'ps-5 pe-2')}>
        {collapsed ? <Wordmark to="/admin" compact tooltipSide="right" /> : <Wordmark to="/admin" />}
        {onToggleCollapsed && !collapsed ? (
          <IconButton
            label="Згорнути панель"
            icon={<PanelLeftClose aria-hidden="true" className="size-[1.125rem] rtl:rotate-180" />}
            tooltipSide="right"
            className="ms-auto"
            onClick={onToggleCollapsed}
          />
        ) : null}
      </div>
      {collapsed && onOpenMenu ? (
        <div className="flex shrink-0 justify-center">
          <IconButton
            ref={menuButtonRef}
            label="Меню розділів"
            icon={<Menu aria-hidden="true" className="size-5" />}
            size="lg"
            tooltipSide="right"
            onClick={onOpenMenu}
          />
        </div>
      ) : null}
      <nav aria-label="Розділи панелі диспетчера" className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-3 pt-2 pb-3 [&>*]:shrink-0">
        <ul className="flex flex-col gap-0.5">
          {daily.map((item) => (
            <NavItem key={item.id} item={item} collapsed={collapsed} count={counts?.[item.id]} onNavigate={onNavigate} />
          ))}
        </ul>
        {GROUPS.map((group) => (
          <SidebarGroup
            key={group.section}
            title={group.section}
            id={group.id}
            storageKey={group.storageKey}
            items={items.filter((item) => item.nav.section === group.section)}
            collapsed={collapsed}
            counts={counts}
            onNavigate={onNavigate}
          />
        ))}
        {!collapsed ? <div className="office-skyline" aria-hidden="true" /> : null}
      </nav>
      {showUser || (collapsed && onToggleCollapsed) ? (
        <div className={cn('flex shrink-0 items-center gap-2 border-t border-separator py-3', collapsed ? 'flex-col px-2' : 'px-3')}>
          {showUser ? <UserMenu variant={collapsed ? 'avatar' : 'block'} /> : null}
          {collapsed && onToggleCollapsed ? (
            <IconButton
              label="Розгорнути панель"
              icon={<PanelLeftOpen aria-hidden="true" className="size-[1.125rem] rtl:rotate-180" />}
              tooltipSide="right"
              onClick={onToggleCollapsed}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
