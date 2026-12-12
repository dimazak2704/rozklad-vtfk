import { Bell } from 'lucide-react';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';
import { buttonClass } from '../ui/styles';
import { bellLabel, unreadBadgeText } from './inbox-model';

export interface BellButtonProps extends ComponentProps<'button'> {
  unread: number;
}

/** Кнопка 44 px: дзвіночок і кружок з числом непрочитаних (нуль не показуємо). */
export function BellButton({ unread, className, ref, ...props }: BellButtonProps) {
  return (
    <button
      ref={ref}
      type="button"
      aria-label={bellLabel(unread)}
      className={cn(buttonClass({ variant: 'quiet' }), 'relative size-11 shrink-0 px-0 enabled:active:scale-[0.96]', className)}
      {...props}
    >
      <Bell aria-hidden="true" className="size-5" />
      {unread > 0 ? (
        <span
          aria-hidden="true"
          data-testid="bell-badge"
          className={cn(
            'figures pointer-events-none absolute start-[1.45rem] top-1.5 flex h-[1.125rem] min-w-[1.125rem] items-center justify-center',
            'rounded-full bg-accent px-1 text-[0.6875rem] leading-none font-[700] text-on-accent',
            'shadow-[0_0_0_2px_var(--background-color-canvas)]',
          )}
        >
          {unreadBadgeText(unread)}
        </span>
      ) : null}
    </button>
  );
}
