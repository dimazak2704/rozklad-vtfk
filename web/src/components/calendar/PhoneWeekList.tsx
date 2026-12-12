import { ChevronDown } from 'lucide-react';
import { useState } from 'react';
import type { CalendarPeriod, CalendarWeek } from '@/api/calendar';
import type { IsoDate } from '@/api/types';
import { ParityMark, Tooltip } from '@/components/ui';
import { cn } from '@/lib/cn';
import { compareIsoDates, formatDateRange, startOfWeek } from '@/lib/date';
import { PARITY_LABEL } from '@/lib/labels';
import { dayMonthText } from './dateText';
import { KindSwatch } from './KindSwatch';
import { periodKindOf } from './periods';
import { compactAudience, WEEK_MENU_HINT, type GroupsByCourse } from './semester-gantt';
import { WeekMenu } from './WeekMenu';

interface PhoneWeekListProps {
  weeks: readonly CalendarWeek[];
  periods: readonly CalendarPeriod[];
  today: IsoDate;
  groupsByCourse: GroupsByCourse;
  onToggleWeek: ((week: CalendarWeek) => void) | null;
  onOpenPeriod: (period: CalendarPeriod) => void;
  className?: string;
}

/**
 * Тижні семестру списком — для телефона й вузького планшета, де графік не вміщується. Починається з поточного
 * тижня (минулі — за кнопкою), а в кожному тижні названо всі періоди, що в ньому йдуть, — і ті, що почались раніше.
 */
export function PhoneWeekList({ weeks, periods, today, groupsByCourse, onToggleWeek, onOpenPeriod, className }: PhoneWeekListProps) {
  const currentWeek = startOfWeek(today);
  const past = weeks.filter((week) => compareIsoDates(week.weekStart, currentWeek) < 0);
  // ховаємо минулі лише тоді, коли після них ще щось є (семестр не закінчився)
  const collapsible = past.length > 0 && past.length < weeks.length;
  const [showPast, setShowPast] = useState(false);
  const shown = collapsible && !showPast ? weeks.slice(past.length) : weeks;

  return (
    <div className={cn('flex flex-col gap-2', className)}>
      {collapsible ? (
        <button
          type="button"
          aria-expanded={showPast}
          onClick={() => setShowPast((value) => !value)}
          className={cn(
            'inline-flex min-h-11 items-center gap-1.5 self-start rounded-control px-2 text-ui font-[550] text-secondary hover-fine:bg-hover',
            'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
          )}
        >
          <ChevronDown aria-hidden="true" className={cn('size-4 transition-transform duration-150 motion-reduce:transition-none', showPast && 'rotate-180')} />
          {showPast ? 'Сховати минулі тижні' : `Показати минулі тижні (${past.length})`}
        </button>
      ) : null}
      <ol aria-label="Тижні семестру" className="flex flex-col divide-y divide-[var(--border-color-separator)] rounded-panel border border-default bg-surface">
        {shown.map((week) => {
          const isCurrent = week.weekStart === currentWeek;
          const isPast = compareIsoDates(week.weekStart, currentWeek) < 0;
          const during = periods
            .filter((p) => compareIsoDates(p.startsOn, week.weekEnd) <= 0 && compareIsoDates(p.endsOn, week.weekStart) >= 0)
            .sort((a, b) => compareIsoDates(a.startsOn, b.startsOn));
          return (
            <li key={week.weekStart} aria-current={isCurrent ? 'date' : undefined} className={cn('flex flex-col gap-1 px-4 py-2.5', isCurrent && 'bg-today-wash')}>
              {/* шапка тижня: номер, дати, парність праворуч — періоди нижче на всю ширину картки */}
              <div data-week-header className="flex items-center gap-3">
                <span className={cn('w-7 shrink-0 text-heading leading-none font-semibold figures', isCurrent ? 'text-accent' : isPast ? 'text-muted' : 'text-primary')}>
                  {week.weekNumber}
                </span>
                <span className="min-w-0 flex-1 text-ui text-primary">
                  <span className="whitespace-nowrap">{formatDateRange(week.weekStart, week.weekEnd)}</span>
                  {/* пробіл — поза nowrap: «цей тиждень» переноситься цілим, а не налазить на парність */}
                  {isCurrent ? (
                    <>
                      {' '}
                      <span className="text-caption whitespace-nowrap text-accent">· цей тиждень</span>
                    </>
                  ) : null}
                </span>
                {/* видно стан (парність), а не дію: підказка каже, що під ним меню зміни */}
                <Tooltip content={WEEK_MENU_HINT} side="left">
                  <WeekMenu week={week} onToggleWeek={onToggleWeek}>
                    <button
                      type="button"
                      aria-label={`${week.weekNumber} тиждень: ${PARITY_LABEL[week.parity]}${week.overridden ? ' (змінено вручну)' : ''}. Меню тижня`}
                      className={cn(
                        '-my-1.5 -me-2 inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-control border px-2 text-ui font-[550] text-secondary hover-fine:bg-hover',
                        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
                        week.overridden ? 'border-dashed border-control' : 'border-transparent',
                      )}
                    >
                      <ParityMark parity={week.parity} className="h-3.5 w-3" />
                      {PARITY_LABEL[week.parity]}
                    </button>
                  </WeekMenu>
                </Tooltip>
              </div>
              {during.length > 0 ? (
                <ul aria-label={`Періоди ${week.weekNumber} тижня`} className="flex flex-col gap-1 ps-10">
                  {during.map((period) => {
                    const kind = periodKindOf(period);
                    const carried = compareIsoDates(period.startsOn, week.weekStart) < 0;
                    return (
                      <li key={period.id}>
                        <button
                          type="button"
                          onClick={() => onOpenPeriod(period)}
                          className={cn(
                            '-mx-1.5 flex w-[calc(100%+0.75rem)] items-start gap-2 rounded-control px-1.5 py-1 text-start hover-fine:bg-hover',
                            'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus',
                          )}
                        >
                          <KindSwatch color={kind.color} effect={kind.effect} className="mt-1" />
                          <span className="flex min-w-0 flex-col">
                            <span className="text-caption font-[550] break-words text-primary">{period.title}</span>
                            <span className="text-caption text-secondary">
                              {compactAudience(period, groupsByCourse)} ·{' '}
                              {/* діапазон дат не рветься посередині: «14.12–» / «25.12» */}
                              <span className="figures whitespace-nowrap">
                                {carried ? `триває з ${dayMonthText(period.startsOn)} до ${dayMonthText(period.endsOn)}` : `${dayMonthText(period.startsOn)}–${dayMonthText(period.endsOn)}`}
                              </span>
                            </span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
