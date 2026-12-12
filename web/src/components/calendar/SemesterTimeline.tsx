import { useMemo } from 'react';
import type { CalendarPeriod, CalendarWeek } from '@/api/calendar';
import type { IsoDate } from '@/api/types';
import { PhoneWeekList } from './PhoneWeekList';
import { groupsByCourseOf, type GroupsByCourse } from './semester-gantt';
import { SemesterGantt } from './SemesterGantt';

interface SemesterTimelineProps {
  weeks: readonly CalendarWeek[];
  periods: readonly CalendarPeriod[];
  today: IsoDate;
  /** Групи за курсами (з довідника); без них — лише групи, що є в самих періодах. */
  groupsByCourse?: GroupsByCourse;
  /**
   * Поміняти парність тижня (null — недоступно, наприклад під час збереження). Натиск на тиждень лише відкриває
   * меню з цією дією, а сторінка ще перепитує: парність міняють рідко, і випадковий клік не має перебудувати розклад.
   */
  onToggleWeek: ((week: CalendarWeek) => void) | null;
  onOpenPeriod: (period: CalendarPeriod) => void;
}

/**
 * Семестр: на широкому екрані — графік «хто × дні» з парністю тижнів і періодами, на телефоні й планшеті —
 * список тижнів з періодами кожного тижня. Обидва в DOM, видно один (за шириною екрана).
 */
export function SemesterTimeline({ weeks, periods, today, groupsByCourse, onToggleWeek, onOpenPeriod }: SemesterTimelineProps) {
  const fallback = useMemo(() => groupsByCourseOf(undefined, periods), [periods]);
  const groups = groupsByCourse ?? fallback;
  return (
    <>
      <PhoneWeekList
        className="lg:hidden"
        weeks={weeks}
        periods={periods}
        today={today}
        groupsByCourse={groups}
        onToggleWeek={onToggleWeek}
        onOpenPeriod={onOpenPeriod}
      />
      <div className="max-lg:hidden">
        <SemesterGantt weeks={weeks} periods={periods} today={today} groupsByCourse={groups} onToggleWeek={onToggleWeek} onOpenPeriod={onOpenPeriod} />
      </div>
    </>
  );
}
