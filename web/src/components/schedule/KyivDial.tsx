import type { BellSlotDto } from '@/api/types';
import { useNow } from '@/hooks/useNow';
import { cn } from '@/lib/cn';
import { minutesToTime } from '@/lib/date';

const marks = Array.from({ length: 60 }, (_, minute) => {
  const hour = minute % 5 === 0;
  return (
    <path
      key={minute}
      d={hour ? 'M0 -52v7' : 'M0 -52v3'}
      transform={`rotate(${minute * 6})`}
      stroke="currentColor"
      strokeWidth={hour ? 2.4 : 1}
      className={hour ? 'text-primary' : 'text-muted'}
      opacity={hour ? 1 : 0.56}
    />
  );
});

/** Радіус дуг на ободі: зовні від рисок годин (−52…−45), усередині кола циферблата. */
const ARC_RADIUS = 55.5;

/** Кут стрілки годин (від 12, за годинниковою) для хвилин від півночі. */
function hourAngle(minutes: number): number {
  return ((minutes % 720) / 720) * 360;
}

/** Дуга на ободі від хвилини `from` до хвилини `to` за шкалою годин: година пари — 30°. */
function arcPath(from: number, to: number): string {
  const start = hourAngle(from);
  const sweep = Math.min(359.9, Math.max(0, ((to - from) / 720) * 360));
  const end = start + sweep;
  const point = (angle: number) => {
    const rad = (angle * Math.PI) / 180;
    return `${(ARC_RADIUS * Math.sin(rad)).toFixed(2)} ${(-ARC_RADIUS * Math.cos(rad)).toFixed(2)}`;
  };
  return `M${point(start)} A${ARC_RADIUS} ${ARC_RADIUS} 0 ${sweep > 180 ? 1 : 0} 1 ${point(end)}`;
}

/**
 * Київський годинник. З дзвінками (`slots`) на ободі видно поточну пару дугою акценту — від її початку до
 * кінця за шкалою годин (година пари — 30°): стрілка годин іде вздовж дуги, тож видно, скільки пари лишилось.
 * Пройдена частина дуги тихіша. Наступна перерва — сіра дуга одразу за нею; у перерві — навпаки.
 */
export function KyivDial({ slots, className }: { slots?: readonly BellSlotDto[] | null; className?: string }) {
  const { clock, status } = useNow(slots ?? null);
  const minutes = clock.minutes;
  const exact = minutes + clock.seconds / 60;
  const time = minutesToTime(minutes);

  let pair: { start: number; end: number } | null = null;
  let pause: { start: number; end: number } | null = null;
  if (status?.kind === 'in-pair') {
    pair = { start: status.current.start, end: status.current.end };
    if (status.next) pause = { start: status.current.end, end: status.next.start };
  } else if (status?.kind === 'break') {
    pause = { start: status.previous.end, end: status.next.start };
    pair = { start: status.next.start, end: status.next.end };
  }

  return (
    <time dateTime={time} className={cn('block rounded-full bg-surface text-primary shadow-lift', className)}>
      <span className="sr-only">
        Київський час {time}
        {status?.kind === 'in-pair' ? `, ${status.current.pair} пара до ${status.current.endsAt}` : ''}
      </span>
      <svg aria-hidden="true" viewBox="-60 -60 120 120" className="size-full" fill="none" strokeLinecap="round">
        <circle r="59.5" stroke="var(--border-color-separator)" />
        {pause && pause.end > pause.start ? (
          <path d={arcPath(pause.start, pause.end)} stroke="var(--stroke-muted)" strokeWidth="4" strokeLinecap="butt" />
        ) : null}
        {pair ? (
          <>
            {/* уся пара тихо, а те, що лишилось, — повним акцентом */}
            <path d={arcPath(pair.start, pair.end)} stroke="var(--stroke-accent)" strokeOpacity="0.3" strokeWidth="4" strokeLinecap="butt" />
            <path
              d={arcPath(Math.max(pair.start, exact), pair.end)}
              stroke="var(--stroke-accent)"
              strokeWidth="4"
              strokeLinecap="butt"
            />
          </>
        ) : null}
        {marks}
        <path d="M0 4V-27" stroke="currentColor" strokeWidth="5.5" transform={`rotate(${(minutes % 720) / 2})`} />
        <path d="M0 8V-40" className="text-accent" stroke="currentColor" strokeWidth="3.5" transform={`rotate(${(minutes % 60) * 6})`} />
        <circle r="4.8" className="text-accent" fill="currentColor" />
        <circle r="1.8" fill="var(--c-bg-surface)" />
      </svg>
    </time>
  );
}
