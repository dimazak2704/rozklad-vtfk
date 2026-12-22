import { useSemesterWeeks } from '@/api/calendar';
import { usePublicMeta } from '@/api/meta';
import type { IsoDate } from '@/api/types';
import { useWorkingDate } from '@/hooks/useWorkingDate';
import { cn } from '@/lib/cn';
import { DateNav } from '../ui/DateNav';
import { ParityBadge } from '../ui/ParityBadge';
import { workingParity } from './working-parity';

/**
 * Парність робочої дати — тим самим рядком, що й у публічній смузі: «Знаменник · 10-й тиждень», без плашки.
 * У неділю — знаменник, а в понеділок, на який дивиться диспетчер, — чисельник. Що показати, вирішує місце, яке
 * лишила перемикачу дати решта шапки (`@container/date`), а не ширина вікна: з кнопкою «Сьогодні», годинником
 * стенда чи станом звʼязку дата лягала на парність. Спершу зникає номер тижня, потім і слово. Пороги — для
 * найширшої мітки дати: «Сьогодні · пн, 9 листопада» або, для іншого дня, «Завтра · вт, 10 листопада» з кнопкою
 * «Сьогодні» поруч (`away`).
 */
function WorkingParity({ date, away }: { date: IsoDate; away: boolean }) {
  const meta = usePublicMeta();
  const semester = meta.data?.semester ?? null;
  const weeks = useSemesterWeeks(semester?.id);
  if (!meta.data) return null;
  const info = workingParity(date, meta.data, semester, weeks.data);
  if (!info) return null;
  return (
    <span
      className={cn(
        'hidden shrink-0 items-center gap-2',
        away ? '@[29rem]/date:inline-flex' : '@[24.5rem]/date:inline-flex',
      )}
    >
      <span aria-hidden="true" className="h-5 w-px bg-[var(--border-color-separator)]" />
      <ParityBadge
        parity={info.parity}
        weekNumber={info.week}
        size="sm"
        className={cn('hidden', away ? '@[35.5rem]/date:inline-flex' : '@[30.5rem]/date:inline-flex')}
      />
      <ParityBadge parity={info.parity} size="sm" className={away ? '@[35.5rem]/date:hidden' : '@[30.5rem]/date:hidden'} />
    </span>
  );
}

/**
 * Перемикач робочої дати диспетчера — один контрол замість двох: ‹ [Сьогодні · чт, 12 листопада] ›.
 * Стрілки перескакують вихідні (з пʼятниці › веде в понеділок), мітка відкриває календар, а кнопка
 * «Сьогодні» зʼявляється лише тоді, коли вибрано інший день. Дата живе в `?date=` — посиланням можна
 * поділитися з колегою.
 */
export function WorkingDateSwitcher() {
  const { date, today, setDate } = useWorkingDate();

  return (
    // займає все місце до правої групи: від нього залежить, чи вміститься парність (див. WorkingParity)
    <div className="@container/date flex min-w-0 flex-1 items-center gap-2 lg:gap-3">
      <DateNav value={date} onChange={(value) => setDate(value === today ? null : value)} today={today} size="sm" hotkeys />
      <WorkingParity date={date} away={date !== today} />
    </div>
  );
}
