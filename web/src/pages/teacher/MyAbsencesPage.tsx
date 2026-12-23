import { useSearchParams } from 'react-router';
import { useMe, useMyAbsences } from '@/api/me';
import { usePublicMeta } from '@/api/meta';
import { AbsenceForm } from '@/components/teacher/AbsenceForm';
import { AbsenceList } from '@/components/teacher/AbsenceList';
import { NoTeacher } from '@/components/teacher/NoTeacher';
import { useDeferredDelete } from '@/components/teacher/useDeferredDelete';
import { useFirstAbsenceDay } from '@/components/teacher/useFirstAbsenceDay';
import type { IsoDate, Uuid } from '@/api/types';
import { PageErrorScope, PageHeader, Skeleton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { todayInKyiv } from '@/lib/date';

/** Форма, щойно відомо, з якого дня їй починати: календар з одразу обраним днем, а не день, що стрибає на очах. */
function NewAbsence({ teacherId, today, deleted, autoFocus }: { teacherId: Uuid; today: IsoDate; deleted: ReadonlySet<Uuid>; autoFocus: boolean }) {
  const start = useFirstAbsenceDay(teacherId, today, deleted);
  if (start === null) return <Skeleton className="h-96 w-full rounded-panel" />;
  return <AbsenceForm teacherId={teacherId} today={today} first={start.first} nextDay={start.next} deleted={deleted} autoFocus={autoFocus} />;
}

/**
 * Мої відсутності: форма нової й те, що вже повідомлено (попереду й минулі). На телефоні спершу короткий
 * список, потім форма; перехід «Повідомити про відсутність» (`?new=1`) ставить форму першою й фокусує календар.
 */
export default function MyAbsencesPage() {
  const me = useMe();
  const teacher = me.data?.teacher ?? null;
  const absences = useMyAbsences({ enabled: teacher !== null });
  // черга видалень — спільна для списку й форми поруч: видаленого дня вже немає в обох
  const deletion = useDeferredDelete();
  const [params] = useSearchParams();
  const meta = usePublicMeta();
  // «сьогодні» стенду (core meta), як на інших сторінках; до відповіді — годинник застосунку
  const today = meta.data?.today ?? todayInKyiv();
  const reporting = params.get('new') === '1';

  return (
    <div className="flex flex-col gap-8">
      <PageHeader title={<span className="whitespace-nowrap">Мої відсутності</span>} size="headline" />
      <PageErrorScope queries={[me, absences]}>
        {me.isPending || meta.isPending ? (
          <Skeleton className="h-64 w-full rounded-panel" />
        ) : me.isLoadingError ? null : !teacher ? (
          <NoTeacher why="Повідомляти про відсутність може лише викладач." />
        ) : (
          <div className="grid items-start gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1fr)_20rem]">
            {/*
              на телефоні спершу короткий список повідомленого, на десктопі він — праворуч від форми;
              прийшли з «Повідомити про відсутність» — форма перша й на телефоні, без прокрутки посеред сторінки
            */}
            <div className={cn('lg:order-last', reporting && 'order-last')}>
              <AbsenceList today={today} deletion={deletion} />
            </div>
            <div className="lg:rounded-panel lg:border lg:border-default lg:bg-surface lg:p-8">
              <NewAbsence teacherId={teacher.id} today={today} deleted={deletion.hidden} autoFocus={reporting} />
            </div>
          </div>
        )}
      </PageErrorScope>
    </div>
  );
}
