import { History, Menu, Search } from 'lucide-react';
import type { Ref } from 'react';
import { useLocation } from 'react-router';
import type { EventStreamState } from '@/api/useEventStream';
import { routeForPath } from '@/hooks/useBackLink';
import { cn } from '@/lib/cn';
import { useJournal } from '@/lib/undo/journal';
import { useCommandStore } from '@/stores/commands';
import { IconButton } from '../ui/IconButton';
import { SearchTrigger } from './SearchTrigger';
import { LiveStatus } from './LiveStatus';
import { StandTimeBadge } from './StandClock';
import { UserMenu } from './UserMenu';
import { Wordmark } from './Wordmark';
import { WorkingDateSwitcher } from './WorkingDateSwitcher';

interface AdminTopBarProps {
  live: EventStreamState;
  onOpenMenu: () => void;
  /** Сюди повертається фокус після закриття меню. */
  menuButtonRef?: Ref<HTMLButtonElement>;
}

/**
 * Верхня панель диспетчера — робоча дата (лише на сторінках, що її читають: Сьогодні, Заміни, Розпорядження),
 * стан звʼязку (лише коли його немає), журнал дій і пошук — завжди праворуч (поле на широкому екрані). На інших сторінках дата нічого б не змінювала,
 * тож її немає: людина не гадає, що робить цей перемикач.
 * Користувач — унизу бічної панелі (і шторки на телефоні); на планшеті — тут, аватаром.
 */
export function AdminTopBar({ live, onOpenMenu, menuButtonRef }: AdminTopBarProps) {
  const openPalette = useCommandStore((state) => state.setOpen);
  const openJournal = useJournal((state) => state.setPanelOpen);
  const { pathname } = useLocation();
  const dated = routeForPath(pathname)?.usesWorkingDate === true;
  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-1 border-b border-separator bg-surface px-2 sm:gap-3 sm:px-4 lg:h-16 lg:px-8">
      <div className="flex shrink-0 items-center lg:hidden">
        <IconButton ref={menuButtonRef} label="Меню розділів" icon={<Menu aria-hidden="true" className="size-5" />} size="lg" onClick={onOpenMenu} />
        {/* з робочою датою емблема — з 768 px: на 640 px дата з «Сьогодні» вже впиралася в годинник стенда */}
        <Wordmark to="/admin" compact className={cn(dated ? 'hidden md:inline-flex' : 'inline-flex', 'px-1.5')} />
      </div>
      {/* ліве місце — лише робоча дата; на інших сторінках воно порожнє, а пошук стоїть праворуч завжди */}
      {dated ? <WorkingDateSwitcher /> : null}
      <div className="ms-auto flex shrink-0 items-center sm:gap-2">
        {/* стан звʼязку — першим у правій групі: коли він зʼявляється, росте вліво у вільне місце, а годинник
            стенда й кнопки праворуч не зсуваються; на телефоні це крапка-кнопка 44 px, і дата лишається цілою */}
        <LiveStatus state={live} className="shrink-0" />
        {/* на телефоні панель однакова на всіх сторінках: меню, дата чи логотип, пошук; годинник стенда й журнал —
            з ширшого екрана (журнал на телефоні — з палітри «Пошук і команди») */}
        <StandTimeBadge className="hidden sm:inline-flex" />
        {/* пошук — одне місце на всіх сторінках: поле праворуч на широкому екрані, іконка вужче */}
        <SearchTrigger label="Пошук і команди" accessibleLabel="Пошук і команди" className="hidden w-[12rem] lg:flex xl:w-[18rem]" />
        <IconButton
          label="Журнал дій"
          shortcut="mod+shift+h"
          size="lg"
          icon={<History aria-hidden="true" className="size-5" />}
          className="hidden sm:inline-flex"
          onClick={() => openJournal(true)}
        />
        <IconButton
          label="Пошук і команди"
          className="lg:hidden"
          shortcut="mod+k"
          size="lg"
          icon={<Search aria-hidden="true" className="size-5" />}
          onClick={(event) => {
            // Safari не фокусує кнопку при натисканні: без цього фокус після закриття пошуку падав на <body>
            event.currentTarget.focus({ preventScroll: true });
            openPalette(true);
          }}
        />
        {/* на телефоні користувач — унизу шторки з розділами, щоб у верхній панелі вмістилася дата */}
        <div className="hidden sm:block lg:hidden">
          <UserMenu />
        </div>
      </div>
    </header>
  );
}
