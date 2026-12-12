import { useEffect, useRef, type ReactNode } from 'react';
import { Link } from 'react-router';
import { isSafeInboxLink, type InboxItemDto } from '@/api/inbox';
import type { IsoDate } from '@/api/types';
import { cn } from '@/lib/cn';
import { formatInstantTime } from '@/lib/date';
import { inboxTimeLabel } from './inbox-model';

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

/** Новий рядок в'їжджає згори на 8 px і проявляється, один раз; при «менше руху» — одразу на місці. */
function useSlideIn<T extends HTMLElement>(enabled: boolean) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const element = ref.current;
    if (!enabled || !element || typeof element.animate !== 'function') return;
    if (typeof window !== 'undefined' && window.matchMedia?.(REDUCED_MOTION).matches) return;
    const animation = element.animate(
      [
        { opacity: 0, transform: 'translateY(-8px)' },
        { opacity: 1, transform: 'none' },
      ],
      {
        duration: 280,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        fill: 'backwards',
      },
    );
    return () => animation.cancel();
  }, [enabled]);
  return ref;
}

export interface InboxItemRowProps {
  item: InboxItemDto;
  today: IsoDate;
  /** Прийшло, поки список був відкритий: в'їзд і тонована хвиля (`anim-arrive`), один раз. */
  fresh?: boolean;
  /** Натиснули рядок: позначити прочитаним (і закрити панель, якщо це панель). */
  onOpen: (item: InboxItemDto) => void;
  /** `compact` — у панелі дзвіночка (тіло в один рядок, час із днем); `full` — на сторінці «Вхідні» (до двох рядків, лише час). */
  density?: 'compact' | 'full';
}

const ROW = cn(
  'relative isolate flex w-full gap-3 rounded-popover px-3 py-3 text-start outline-none transition-colors duration-150',
  'focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-solid focus-visible:outline-focus',
);

/**
 * Один рядок сповіщення: крапка «непрочитане» (акцент), назва, тіло й час. Із посиланням — це посилання всередині
 * застосунку; без посилання непрочитане — кнопка «позначити прочитаним», прочитане — просто текст.
 */
export function InboxItemRow({ item, today, fresh = false, onOpen, density = 'full' }: InboxItemRowProps) {
  const slideRef = useSlideIn<HTMLLIElement>(fresh);
  // на сторінці день уже в заголовку групи — лише час; у панелі без груп — «вчора, 09:40» чи дата
  const time = density === 'full' ? formatInstantTime(item.createdAt) : inboxTimeLabel(item.createdAt, today);
  const unread = !item.read;
  const face: ReactNode = (
    <>
      <span aria-hidden="true" className="flex h-5 w-2 shrink-0 items-center">
        {unread ? <span className="size-2 rounded-full bg-accent" /> : null}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-baseline gap-3">
          <span className={cn('min-w-0 flex-1 text-ui text-pretty text-primary', unread ? 'font-[650]' : 'font-[550]')}>
            {unread ? <span className="sr-only">Непрочитане: </span> : null}
            {item.title}
          </span>
          <time dateTime={item.createdAt} className="figures shrink-0 text-caption text-muted">
            {time}
          </time>
        </span>
        {item.body ? (
          <span className={cn('text-caption text-pretty text-secondary', density === 'compact' ? 'line-clamp-1' : 'line-clamp-2')}>{item.body}</span>
        ) : null}
      </span>
    </>
  );

  const interactive = isSafeInboxLink(item.link) || unread;
  const tone = interactive ? 'hover-fine:bg-hover active:bg-active' : '';

  return (
    <li ref={slideRef} data-fresh={fresh ? '' : undefined} className="list-none">
      {isSafeInboxLink(item.link) ? (
        <Link to={item.link} onClick={() => onOpen(item)} className={cn(ROW, tone, fresh && 'anim-arrive')}>
          {face}
        </Link>
      ) : unread ? (
        <button
          type="button"
          onClick={() => onOpen(item)}
          aria-description="Позначити прочитаним"
          className={cn(ROW, tone, 'cursor-default', fresh && 'anim-arrive')}
        >
          {face}
        </button>
      ) : (
        <div className={cn(ROW, fresh && 'anim-arrive')}>{face}</div>
      )}
    </li>
  );
}
