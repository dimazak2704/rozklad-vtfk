import { ArrowLeftRight } from 'lucide-react';
import { DropdownMenu } from 'radix-ui';
import type { ComponentPropsWithRef, ReactElement } from 'react';
import type { CalendarWeek } from '@/api/calendar';
import { cn } from '@/lib/cn';
import { formatDateRange } from '@/lib/date';
import { PARITY_LABEL } from '@/lib/labels';
import { parityActionLabel } from './parity-confirmation';

const MENU_ITEM = cn(
  'flex min-h-9 cursor-default select-none items-center gap-2.5 rounded-control px-2.5 py-2 text-ui text-primary outline-none',
  'data-highlighted:bg-hover data-disabled:text-disabled pointer-coarse:min-h-11',
);

/**
 * Меню тижня: що це за тиждень і одна дія — поміняти парність (з підтвердженням на сторінці).
 * Решту пропсів і ref пропускаємо на тригер: зовнішній `Tooltip` (Slot) вішає свої обробники й ref саме
 * сюди, і без цього підказка тижня ніколи не відкривається.
 */
export function WeekMenu({
  week,
  onToggleWeek,
  children,
  ...triggerProps
}: Omit<ComponentPropsWithRef<'button'>, 'children'> & {
  week: CalendarWeek;
  onToggleWeek: ((week: CalendarWeek) => void) | null;
  children: ReactElement;
}) {
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild {...triggerProps}>
        {children}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          sideOffset={6}
          collisionPadding={8}
          className="anim-pop z-50 min-w-60 rounded-popover border border-default bg-raised p-1.5 text-primary shadow-popover"
        >
          <DropdownMenu.Label className="px-2.5 pt-1.5 pb-1 text-caption text-muted">
            {week.weekNumber} тиждень · {formatDateRange(week.weekStart, week.weekEnd)} · {PARITY_LABEL[week.parity]}
            {week.overridden ? ' (вручну)' : ''}
          </DropdownMenu.Label>
          <DropdownMenu.Item disabled={!onToggleWeek} onSelect={() => onToggleWeek?.(week)} className={MENU_ITEM}>
            <ArrowLeftRight aria-hidden="true" className="size-4 text-muted" />
            {parityActionLabel(week)}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
