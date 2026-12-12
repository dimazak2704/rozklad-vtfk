import { useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import { cn } from '@/lib/cn';
import { centredScrollLeft, type ColumnChip } from './phone-model';

export interface ColumnChipsProps {
  chips: readonly ColumnChip[];
  /** Індекс вибраного чипа. */
  index: number;
  onIndexChange: (index: number) => void;
}

const reducedMotion = () =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Смуга стовпців на телефоні: дати пар і КП підряд, вибраний — посередині (і сьогоднішня пара на відкритті, бо
 * сторінка вибирає її першою). Гортається пальцем з прилипанням до чипів у власній області, тож сторінка вбік не
 * прокручується. Стрілки ←/→ і Home/End ходять чипами, як вкладками.
 */
export function ColumnChips({ chips, index, onIndexChange }: ColumnChipsProps) {
  const strip = useRef<HTMLDivElement>(null);
  const first = useRef(true);

  useLayoutEffect(() => {
    const container = strip.current;
    const chip = container?.querySelector<HTMLElement>(`[data-chip-index="${index}"]`);
    if (!container || !chip || typeof container.scrollTo !== 'function') return;
    const left = centredScrollLeft(chip.offsetLeft, chip.offsetWidth, container.clientWidth, container.scrollWidth);
    // відкриття — одразу на місці; далі чип «підʼїжджає» (без руху, якщо так просить система)
    container.scrollTo({ left, behavior: first.current || reducedMotion() ? 'auto' : 'smooth' });
    first.current = false;
  }, [index, chips.length]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    const target = event.key === 'Home' ? 0 : event.key === 'End' ? chips.length - 1 : step !== undefined ? index + step : null;
    if (target === null) return;
    event.preventDefault();
    const next = Math.max(0, Math.min(chips.length - 1, target));
    onIndexChange(next);
    strip.current?.querySelector<HTMLElement>(`[data-chip-index="${next}"]`)?.focus({ preventScroll: true });
  };

  return (
    <div
      ref={strip}
      role="group"
      aria-label="Стовпці журналу"
      onKeyDown={onKeyDown}
      className="relative -mx-1 flex snap-x snap-mandatory scroll-px-1 gap-1.5 overflow-x-auto overscroll-x-contain px-1 py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {chips.map((chip, i) => {
        const selected = i === index;
        return (
          <button
            key={chip.id}
            type="button"
            data-chip-index={i}
            tabIndex={selected ? 0 : -1}
            aria-pressed={selected}
            aria-label={chip.label}
            onClick={() => onIndexChange(i)}
            className={cn(
              'relative flex min-h-12 min-w-14 shrink-0 snap-center flex-col items-center justify-center rounded-control px-2.5 outline-none',
              'transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
              selected ? 'bg-accent text-on-accent' : 'bg-sunken text-primary hover-fine:bg-hover',
              !selected && chip.orphaned && 'hatch',
            )}
          >
            <span aria-hidden="true" className={cn('figures text-ui leading-5', !selected && chip.future && 'text-muted')}>
              {chip.title}
            </span>{' '}
            <span aria-hidden="true" className={cn('text-meta leading-4', selected ? 'text-on-accent' : 'text-secondary')}>
              {chip.caption}
            </span>
            {chip.today && !selected ? <span aria-hidden="true" className="absolute top-1 end-1 size-1.5 rounded-full bg-accent" /> : null}
          </button>
        );
      })}
    </div>
  );
}
