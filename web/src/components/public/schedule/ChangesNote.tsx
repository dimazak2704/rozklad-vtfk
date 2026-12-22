import { useEffect, useState, type RefObject } from 'react';
import type { IsoDate, LessonView } from '@/api/types';
import { cn } from '@/lib/cn';
import { compareIsoDates } from '@/lib/date';
import { countLabel } from '@/lib/labels';
import { Tooltip } from '../../ui/Tooltip';
import type { ScheduleView } from './schedule-params';
import type { ChangedLesson } from './schedule-utils';

const CHANGE_FORMS = ['заміна', 'заміни', 'замін'] as const;

/** Видима клітинка заняття (`LessonCell`): сітка, список дня чи тиждень на телефоні — що зараз на екрані. */
function visibleCell(region: HTMLElement | null, lesson: LessonView): HTMLElement | null {
  const cells = region?.querySelectorAll<HTMLElement>('[data-lesson]') ?? [];
  return [...cells].find((cell) => cell.dataset.lesson === lesson.id && cell.getClientRects().length > 0) ?? null;
}

/** Показати клітинку: прокрутити до неї й поставити видимий фокус — реакцію видно й після дотику чи миші. */
function reveal(cell: HTMLElement): void {
  cell.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  cell.focus({ preventScroll: true, focusVisible: true });
}

interface ChangesNoteProps {
  items: readonly ChangedLesson[];
  view: ScheduleView;
  today: IsoDate;
  /** День на екрані (подання «День»): якщо це вже день тієї зміни, рядок одразу веде до її клітинки. */
  date?: IsoDate;
  /** Обгортка розкладу на екрані (тижнева сітка або список дня): у ній рядок шукає клітинку зміни. */
  weekRegion: RefObject<HTMLElement | null>;
  /** Відкрити день зміни (подання «День»), коли клітинки на екрані немає. */
  onOpenDay: (date: IsoDate) => void;
  /** На екрані тиждень, у якому сьогодні: лише тоді «цього тижня», інакше нейтральне «на тижні». */
  currentWeek: boolean;
  className?: string;
}

/**
 * «• 2 заміни цього тижня» — один рядок замість окремої смуги над сіткою: самі зміни видно в клітинках.
 * Натискання веде фокус до найближчої зміни від сьогодні (у пʼятницю вівторкова заміна вже нікому не потрібна), а
 * коли попереду змін немає — до першої за тиждень; у поданні «День» спершу відкриває її день, а тоді так само веде до
 * клітинки (інакше на телефоні заміна могла лишитися нижче екрана, а на її дні натискання не робило нічого видимого).
 * Рядок читається як факт, а не дія, тож підказка каже, що станеться.
 */
export function ChangesNote({ items, view, today, date, weekRegion, onOpenDay, currentWeek, className }: ChangesNoteProps) {
  // зміна, до клітинки якої треба перейти, щойно її день зʼявиться на екрані
  const [pending, setPending] = useState<ChangedLesson | null>(null);
  useEffect(() => {
    if (pending === null || view !== 'day' || date !== pending.day.date) return;
    // список дня вже в DOM (дані тижня ті самі), але чекаємо кадр, щоб прокрутка рахувала готову розкладку
    const frame = requestAnimationFrame(() => {
      const cell = visibleCell(weekRegion.current, pending.lesson);
      if (cell) reveal(cell);
      setPending(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [pending, view, date, weekRegion]);

  const upcoming = items.find((item) => compareIsoDates(item.day.date, today) >= 0);
  const target = upcoming ?? items[0];
  if (!target) return null;
  const go = () => {
    const onItsDay = view === 'week' || date === target.day.date;
    const cell = onItsDay ? visibleCell(weekRegion.current, target.lesson) : null;
    if (cell) {
      reveal(cell);
    } else {
      onOpenDay(target.day.date);
      setPending(target);
    }
  };
  return (
    <Tooltip content={upcoming ? 'Показати найближчу заміну' : 'Показати першу заміну'} side="top" align="start">
      <button
        type="button"
        onClick={go}
        className={cn(
          'press-text inline-flex min-h-8 w-fit items-center gap-2 rounded-tag text-ui font-[650] text-change pointer-coarse:min-h-11',
          'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
          className,
        )}
      >
        <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-change" />
        {/* на телефоні досить «2 заміни»: тиждень названо поруч, а довший рядок переносився б і зсував керування під ним */}
        <span className="u-line">
          {countLabel(items.length, CHANGE_FORMS)}
          <span className="max-md:sr-only"> {currentWeek ? 'цього тижня' : 'на тижні'}</span>
        </span>
      </button>
    </Tooltip>
  );
}
