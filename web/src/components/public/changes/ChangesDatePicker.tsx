import { CalendarDays } from 'lucide-react';
import { useState } from 'react';
import type { IsoDate } from '@/api/types';
import { IconButton, LazyDayPicker, Popover, PopoverContent, PopoverTrigger, preloadDayPicker } from '@/components/ui';
import { compareIsoDates, isoFromLocalDate, isWeekend, localDateFromIso, nearestStudyDay } from '@/lib/date';
import { DAY_PICKER_CLASSES } from '../schedule/day-picker-classes';

interface ChangesDatePickerProps {
  value: IsoDate;
  today: IsoDate;
  onChange: (date: IsoDate) => void;
  /** Найраніша дата, яку можна обрати (перше розпорядження чи межа архіву гостя); null — без межі. */
  minDate?: IsoDate | null;
  /** Найпізніша дата, яку можна обрати (останнє опубліковане розпорядження); null — без межі. */
  maxDate?: IsoDate | null;
  /** Підказка під календарем, напр. що старіші заміни бачить лише персонал; null — без неї. */
  hint?: string | null;
}

/**
 * Інша дата для «Замін» — значок календаря поруч із «Сьогодні / Завтра». Сама дата написана один раз,
 * повністю, у рядку під заголовком; другого перемикача з тією самою датою немає.
 */
export function ChangesDatePicker({ value, today, onChange, minDate = null, maxDate = null, hint = null }: ChangesDatePickerProps) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        {/* код календаря — окремою частиною: починаємо вантажити, щойно кнопку збираються натиснути */}
        <IconButton
          label="Інша дата"
          icon={<CalendarDays aria-hidden="true" className="size-[1.125rem]" />}
          onPointerEnter={preloadDayPicker}
          onPointerDown={preloadDayPicker}
          onFocus={preloadDayPicker}
        />
      </PopoverTrigger>
      <PopoverContent width="auto" align="end" className="p-2">
        <LazyDayPicker
          mode="single"
          today={localDateFromIso(today)}
          required
          selected={localDateFromIso(value)}
          defaultMonth={localDateFromIso(value)}
          startMonth={minDate ? localDateFromIso(minDate) : undefined}
          endMonth={maxDate ? localDateFromIso(maxDate) : undefined}
          onSelect={(date: Date | undefined) => {
            if (!date) return;
            onChange(nearestStudyDay(isoFromLocalDate(date)));
            setOpen(false);
          }}
          disabled={(date: Date) => {
            const iso = isoFromLocalDate(date);
            return (
              isWeekend(iso) ||
              (minDate !== null && compareIsoDates(iso, minDate) < 0) ||
              (maxDate !== null && compareIsoDates(iso, maxDate) > 0)
            );
          }}
          modifiers={{ college_today: localDateFromIso(today) }}
          modifiersClassNames={{
            college_today: '[&>button]:font-bold [&>button]:text-accent [&>button]:underline [&>button]:decoration-2 [&>button]:underline-offset-4',
          }}
          showOutsideDays
          classNames={DAY_PICKER_CLASSES}
        />
        {/* ширина — як у календаря: текст переноситься, а не розтягує спливне вікно */}
        {hint ? <p className="w-0 min-w-full border-t border-separator px-1 pt-2 text-caption text-muted">{hint}</p> : null}
      </PopoverContent>
    </Popover>
  );
}
