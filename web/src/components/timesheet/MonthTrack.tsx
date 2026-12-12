/**
 * Місяць як доріжка часу: стовпчик на кожен день, висота — години дня. Минулі пари — сірим «минулим» треку,
 * пари попереду — світлим, сьогодні — тонка лінія «зараз» (єдиний синій на сторінці, як у всьому застосунку).
 * На 360 px 31 день — це ~9 px на стовпчик: читається як ритм місяця, деталі — у підказці й у списку для
 * читача екрана.
 */
import type { TimesheetDayDto } from '@/api/timesheet';
import { Tooltip } from '@/components/ui';
import { cn } from '@/lib/cn';
import { daySentence, dayOfMonth } from './model';

export interface MonthTrackProps {
  month: string;
  daysInMonth: number;
  days: readonly TimesheetDayDto[];
  /** День місяця «сьогодні», якщо місяць поточний. */
  today: number | null;
  /** Вихідні (субота, неділя) — день місяця → так. */
  weekend: (day: number) => boolean;
}

export function MonthTrack({ month, daysInMonth, days, today, weekend }: MonthTrackProps) {
  const byDay = new Map(days.map((d) => [d.day, d]));
  const max = Math.max(1, ...days.map((d) => d.totalHours));
  const numbers = Array.from({ length: daysInMonth }, (_, i) => i + 1);

  return (
    <figure className="flex flex-col gap-2">
      <div
        aria-hidden="true"
        className="grid h-20 items-end gap-px"
        style={{ gridTemplateColumns: `repeat(${daysInMonth}, minmax(0, 1fr))` }}
      >
        {numbers.map((n) => {
          const day = byDay.get(n);
          const column = (
            <span
              className={cn(
                'relative flex h-full flex-col justify-end rounded-[3px]',
                weekend(n) && 'bg-sunken',
              )}
            >
              {day ? (
                <>
                  {day.plannedHours > 0 ? (
                    <span
                      className="block rounded-t-[3px] bg-[var(--fill-track-future)] outline-1 -outline-offset-1 outline-[var(--fill-track-past)]"
                      style={{ height: `${(day.plannedHours / max) * 100}%` }}
                    />
                  ) : null}
                  {day.heldHours > 0 ? (
                    <span
                      className={cn('block bg-[var(--fill-track-past)]', day.plannedHours === 0 && 'rounded-t-[3px]')}
                      style={{ height: `${(day.heldHours / max) * 100}%` }}
                    />
                  ) : null}
                </>
              ) : null}
              {n === today ? <span className="absolute inset-y-0 start-1/2 w-0.5 -translate-x-1/2 rounded-full bg-[var(--fill-now)]" /> : null}
            </span>
          );
          return day ? (
            <Tooltip key={n} content={daySentence(month, day)}>
              {column}
            </Tooltip>
          ) : (
            <span key={n} className="contents">
              {column}
            </span>
          );
        })}
      </div>
      <div
        aria-hidden="true"
        className="grid text-meta text-muted figures"
        style={{ gridTemplateColumns: `repeat(${daysInMonth}, minmax(0, 1fr))` }}
      >
        {numbers.map((n) => (
          <span key={n} className={cn('text-center', n === today && 'font-semibold text-primary')}>
            {n === 1 || n === today || (n % 10 === 0 && Math.abs(n - (today ?? -9)) > 2) ? n : ''}
          </span>
        ))}
      </div>
      <figcaption className="sr-only">
        {days.length === 0 ? 'У цьому місяці пар немає.' : days.map((d) => daySentence(month, d)).join('. ')}
        {today ? `. Сьогодні ${dayOfMonth(month, today)}.` : ''}
      </figcaption>
    </figure>
  );
}
