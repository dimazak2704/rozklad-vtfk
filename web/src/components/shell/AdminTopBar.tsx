import { History, Search } from 'lucide-react';
import { useLocation } from 'react-router';
import type { EventStreamState } from '@/api/useEventStream';
import { routeForPath } from '@/hooks/useBackLink';
import { cn } from '@/lib/cn';
import { useJournal } from '@/lib/undo/journal';
import { useCommandStore } from '@/stores/commands';
import { IconButton } from '../ui/IconButton';
import { LiveStatus } from './LiveStatus';
import { NotificationBell } from './NotificationBell';
import { StandTimeBadge } from './StandClock';
import { UserMenu } from './UserMenu';
import { Wordmark } from './Wordmark';
import { WorkingDateSwitcher } from './WorkingDateSwitcher';

interface AdminTopBarProps {
  live: EventStreamState;
}

/**
 * Верхня панель диспетчера — робоча дата (лише на сторінках, що її читають: Сьогодні, Заміни, Розпорядження),
 * стан звʼязку (лише коли його немає), журнал дій і пошук іконками. На інших сторінках дата нічого б не змінювала,
 * тож її немає: людина не гадає, що робить цей перемикач.
 * Користувач — унизу бічної панелі; вужче 1024 px — тут, аватаром (розділи тоді в нижніх вкладках).
 */
export function AdminTopBar({ live }: AdminTopBarProps) {
  const openPalette = useCommandStore((state) => state.setOpen);
  const openJournal = useJournal((state) => state.setPanelOpen);
  const { pathname } = useLocation();
  const dated = routeForPath(pathname)?.usesWorkingDate === true;
  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-1 border-b border-separator bg-canvas px-2 sm:gap-3 sm:px-4 lg:h-16 lg:px-8 xl:px-10">
      <div className="flex shrink-0 items-center lg:hidden">
        <Wordmark to="/admin" compact className={cn(dated ? 'hidden sm:inline-flex' : 'inline-flex', 'px-1.5')} />
      </div>
      {dated ? <WorkingDateSwitcher /> : null}
      <div className="ms-auto flex shrink-0 items-center sm:gap-2">
        {/* стан звʼязку — першим у правій групі: коли він зʼявляється, росте вліво у вільне місце, а годинник
            стенда й кнопки праворуч не зсуваються; на телефоні це крапка-кнопка 44 px, і дата лишається цілою */}
        <LiveStatus state={live} className="shrink-0" />
        {/* на телефоні панель однакова на всіх сторінках: дата чи логотип, пошук, аватар; годинник стенда й журнал —
            з ширшого екрана (журнал на телефоні — з палітри «Пошук і команди») */}
        <StandTimeBadge className="hidden sm:inline-flex" />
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
          shortcut="mod+k"
          size="lg"
          icon={<Search aria-hidden="true" className="size-5" />}
          onClick={() => openPalette(true)}
        />
        {/* дзвіночок — на всіх ширинах: «Вхідні» диспетчера живуть у кабінеті (/me/inbox), а не в його вкладках */}
        <NotificationBell />
        {/* розділи вужче 1024 px — у нижніх вкладках, тож місце колишньої кнопки меню бере аватар */}
        <div className="lg:hidden">
          <UserMenu />
        </div>
      </div>
    </header>
  );
}
