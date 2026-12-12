/**
 * Дні одного рядка табеля смужкою на весь місяць: проведена пара — заповнена клітинка, пара попереду — контур,
 * без пар — ледь помітна риска. Під доріжкою місяця вгорі сторінки ці смужки стають рядками того самого
 * календаря, тож видно, у які дні якої групи були пари. Для читача екрана — одне речення.
 */
import type { TimesheetDayDto } from '@/api/timesheet';
import { cn } from '@/lib/cn';
import { daysSentence } from './model';

export interface DayStripProps {
  month: string;
  daysInMonth: number;
  days: readonly TimesheetDayDto[];
  today: number | null;
  className?: string;
}

export function DayStrip({ month, daysInMonth, days, today, className }: DayStripProps) {
  const byDay = new Map(days.map((d) => [d.day, d]));
  return (
    <span className={cn('block', className)}>
      <span
        aria-hidden="true"
        className="grid h-3 items-center gap-px"
        style={{ gridTemplateColumns: `repeat(${daysInMonth}, minmax(0, 1fr))` }}
      >
        {Array.from({ length: daysInMonth }, (_, i) => {
          const n = i + 1;
          const day = byDay.get(n);
          const held = (day?.heldHours ?? 0) > 0;
          const planned = !held && (day?.plannedHours ?? 0) > 0;
          return (
            <span
              key={n}
              data-day={n}
              data-state={held ? 'held' : planned ? 'planned' : 'none'}
              className={cn(
                'block rounded-[2px]',
                held && 'h-3 bg-[var(--fill-track-past)]',
                planned && 'h-3 outline-1 -outline-offset-1 outline-[var(--fill-track-past)]',
                !held && !planned && (n === today ? 'h-3 w-0.5 justify-self-center bg-[var(--fill-now)]' : 'h-px bg-[var(--fill-track-future)]'),
                n === today && (held || planned) && 'outline-2 outline-offset-1 outline-[var(--fill-now)]',
              )}
            />
          );
        })}
      </span>
      <span className="sr-only">{daysSentence(month, days)}</span>
    </span>
  );
}
