import { ToggleGroup } from 'radix-ui';
import type { DayDto, IsoDate } from '@/api/types';
import { cn } from '@/lib/cn';
import { addDays, formatWeekdayDate, isoWeekday, parseIsoDate } from '@/lib/date';
import { countLabel, PAIR_FORMS, weekdayShort } from '@/lib/labels';
import { isChangedLesson, vacatedPairs } from '@/lib/schedule';

interface WeekDayTabsProps {
  /** Понеділок тижня на екрані. */
  weekStart: IsoDate;
  /** Дні з розкладу (якщо вже завантажені) — дають кількість пар і позначку змін. */
  days?: readonly DayDto[];
  value: IsoDate;
  today: IsoDate;
  onChange: (date: IsoDate) => void;
  label?: string;
  minDate?: IsoDate | null;
  className?: string;
}

/**
 * Дні тижня в поданні «День»: пн–пт і число; сьогодні — число в акцентному кружку, день зі змінами —
 * маленька бурштинова крапка. Кількість пар — лише для читача екрана (не перевантажуємо цифрами).
 * Стрілки ←/→ усередині перемикають день (roving focus Radix), Enter/пробіл — вибір.
 */
export function WeekDayTabs({ weekStart, days, value, today, onChange, label = 'День тижня', minDate, className }: WeekDayTabsProps) {
  const dates = Array.from({ length: 5 }, (_, index) => addDays(weekStart, index));

  return (
    <ToggleGroup.Root
      type="single"
      value={value}
      onValueChange={(next) => {
        if (next) onChange(next);
      }}
      aria-label={label}
      className={cn('grid grid-cols-5 gap-1 rounded-panel border border-default bg-surface p-1', className)}
    >
      {dates.map((date) => {
        const day = days?.find((d) => d.date === date);
        const count = day?.studyDay ? new Set(day.lessons.filter((l) => l.kind !== 'CANCELLED').map((l) => l.pair)).size : null;
        // пара, звільнена перенесенням, — теж зміна дня (у розпорядженні це «Пари не буде»)
        const changes = day ? day.lessons.filter(isChangedLesson).length + vacatedPairs(day.lessons).size : 0;
        const isToday = date === today;
        const studyDay = day ? day.studyDay : true;
        const weekday = parseIsoDate(date);
        const description = [
          formatWeekdayDate(date),
          isToday ? 'сьогодні' : null,
          !studyDay ? 'не навчальний день' : count !== null ? countLabel(count, PAIR_FORMS) : null,
          changes > 0 ? `змін: ${changes}` : null,
        ]
          .filter(Boolean)
          .join(', ');
        return (
          <ToggleGroup.Item
            key={date}
            value={date}
            disabled={!!minDate && date < minDate}
            // назва починається з того, що на кнопці видно («Пн 30»), далі — повна дата й скільки пар (WCAG 2.5.3)
            aria-label={`${weekdayShort(isoWeekday(date))} ${weekday.day}. ${description}`}
            className={cn(
              'group relative flex min-h-14 min-w-0 flex-col items-center justify-center gap-1 rounded-control px-1 py-1 text-center',
              'transition-[background-color,color] duration-150 ease-out',
              'focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus',
              'enabled:hover:bg-hover enabled:active:bg-active data-[state=on]:bg-selected data-[state=on]:hover:bg-selected-hover data-[state=on]:enabled:active:bg-selected-hover',
              'disabled:cursor-not-allowed disabled:opacity-50',
            )}
          >
            <span className={cn('relative text-caption font-semibold', isToday ? 'text-accent' : 'text-secondary group-data-[state=on]:text-primary')}>
              {weekdayShort(isoWeekday(date))}
              {changes > 0 ? <span aria-hidden="true" className="absolute top-0.5 -end-2.5 size-1.5 rounded-full bg-change" /> : null}
            </span>
            <span
              className={cn(
                'inline-flex h-7 min-w-7 items-center justify-center rounded-full px-1.5 font-display text-ui font-semibold figures',
                date === value
                  ? 'bg-accent text-on-accent'
                  : isToday
                    ? 'text-accent ring-1 ring-inset ring-[var(--border-color-accent)]'
                    : studyDay ? 'text-primary' : 'text-muted',
              )}
            >
              {weekday.day}
            </span>
          </ToggleGroup.Item>
        );
      })}
    </ToggleGroup.Root>
  );
}
