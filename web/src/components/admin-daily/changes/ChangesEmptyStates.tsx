import { FilePlus2, Plus } from 'lucide-react';
import type { ReactNode } from 'react';
import type { IsoDate } from '@/api/types';
import { studyWeek, weekPhrase } from '@/components/public/schedule/schedule-params';
import { Button, EmptyState, LoadingRegion, Skeleton, Tooltip } from '@/components/ui';
import { formatWeekdayDate, formatWeekdayDateAfterDo, formatWeekdayDateAfterNa, todayInKyiv } from '@/lib/date';
import type { Period } from './useChangesWorkspace';

/** Вихідний: пар немає — дорога до найближчого навчального дня або до тижня. */
export function WeekendState({ date, nextStudyDay, onNextDay, onShowWeek }: { date: IsoDate; nextStudyDay: IsoDate; onNextDay: () => void; onShowWeek: () => void }) {
  return (
    <EmptyState
      title={`${formatWeekdayDate(date)} — вихідний, пар немає.`}
      description="Відсутності на вихідні не потрібні."
      action={
        <Button variant="secondary" onClick={onNextDay}>
          До {formatWeekdayDateAfterDo(nextStudyDay)}
        </Button>
      }
      secondaryAction={
        <Button variant="ghost" onClick={onShowWeek}>
          Показати тиждень
        </Button>
      }
    />
  );
}

interface NoAbsencesStateProps {
  date: IsoDate;
  period: Period;
  onNewAbsence: () => void;
  onNewChange: () => void;
  /** Окремі зміни без відсутності (якщо є) — під порожнім станом. */
  others: ReactNode;
}

/** Ніхто не відсутній: як зʼявляються відсутні й де додати зміну без відсутності. */
export function NoAbsencesState({ date, period, onNewAbsence, onNewChange, others }: NoAbsencesStateProps) {
  return (
    <div className="flex flex-col gap-4">
      <EmptyState
        title={period === 'day' ? `На ${formatWeekdayDateAfterNa(date)} ніхто не відсутній.` : `${weekPhrase(todayInKyiv(), studyWeek(date))} ніхто не відсутній.`}
        description="Коли викладач повідомить про відсутність, його пари зʼявляться тут разом з варіантами заміни. Додаткову пару, іншу аудиторію чи ручну заміну без відсутності додає «Нова зміна»."
        action={
          <Tooltip content={null} shortcut="n">
            <Button variant="ghost" className="-ms-3" onClick={onNewAbsence} iconStart={<Plus aria-hidden="true" className="size-4" />}>
              Додати відсутність
            </Button>
          </Tooltip>
        }
        secondaryAction={
          <Button variant="ghost" onClick={onNewChange} iconStart={<FilePlus2 aria-hidden="true" className="size-4" />}>
            Нова зміна
          </Button>
        }
      />
      {others ? <div className="rounded-panel border border-default bg-surface p-3">{others}</div> : null}
    </div>
  );
}

/** Пари обраного відсутнього ще в дорозі — не порожня колонка, а силует. */
export function LessonsPlaceholder({ before }: { before?: ReactNode }) {
  return (
    <div className="flex flex-col gap-3">
      {before}
      <LoadingRegion label="Завантажуємо пари…" className="flex flex-col gap-2 px-2">
        <Skeleton className="h-5 w-1/2" />
        {[0, 1, 2].map((key) => (
          <Skeleton key={key} className="h-16 w-full rounded-popover" />
        ))}
      </LoadingRegion>
    </div>
  );
}
