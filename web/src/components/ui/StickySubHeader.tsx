import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface StickySubHeaderProps {
  /** Що зараз на екрані: «4КІ1 · Основи програмування», «Вівторок, 17 листопада». */
  title?: ReactNode;
  /** Елементи керування праворуч: перемикач дня, підгрупа, «Фільтри». Не більше двох (§7). */
  children?: ReactNode;
  /** Назва області для читача екрана, коли заголовка немає. */
  label?: string;
  className?: string;
}

/**
 * Підзаголовок, що прилипає під шапкою макета (`--sticky-top`), коли список під ним довгий: людина
 * гортає журнал на телефоні й не губить, яка це група і який день. Поки він на своєму місці, лінії немає;
 * щойно прилип — знизу зʼявляється тонка лінія, як у шапки після прокрутки. Тло суцільне, без розмиття.
 */
export function StickySubHeader({ title, children, label, className }: StickySubHeaderProps) {
  const sentinel = useRef<HTMLDivElement | null>(null);
  const bar = useRef<HTMLDivElement | null>(null);
  const [stuck, setStuck] = useState(false);
  const titleId = useId();

  useEffect(() => {
    const marker = sentinel.current;
    const element = bar.current;
    if (!marker || !element || typeof IntersectionObserver === 'undefined') return;
    const top = Number.parseFloat(getComputedStyle(element).top) || 0;
    // мітка над панеллю зникає під шапкою рівно тоді, коли панель прилипає
    const observer = new IntersectionObserver(
      ([entry]) => setStuck(entry !== undefined && !entry.isIntersecting && entry.boundingClientRect.top < top + 1),
      { rootMargin: `-${Math.ceil(top) + 1}px 0px 0px 0px`, threshold: 0 },
    );
    observer.observe(marker);
    return () => observer.disconnect();
  }, []);

  return (
    <>
      <div ref={sentinel} aria-hidden="true" className="h-px" />
      <div
        ref={bar}
        role="region"
        aria-label={label}
        aria-labelledby={label ? undefined : title ? titleId : undefined}
        data-stuck={stuck ? '' : undefined}
        className={cn(
          'sticky top-(--sticky-top) z-20 -mt-px flex min-h-12 flex-wrap items-center gap-x-3 gap-y-2 border-b bg-canvas py-2',
          'transition-[border-color] duration-150',
          stuck ? 'border-separator' : 'border-transparent',
          className,
        )}
      >
        {title ? (
          <h2 id={titleId} className="min-w-0 flex-1 text-ui font-[650] text-pretty text-primary">
            {title}
          </h2>
        ) : null}
        {children ? <div className="ms-auto flex shrink-0 items-center gap-2">{children}</div> : null}
      </div>
    </>
  );
}
