import { useMemo } from 'react';
import { useStudentAbsences, type CuratorStudent, type StudentAbsencesDto } from '@/api/curator';
import type { IsoDate, Uuid } from '@/api/types';
import { Button, Dialog, DialogContent, ErrorState, LoadingRegion, Skeleton } from '@/components/ui';
import { formatShortWeekdayDate } from '@/lib/date';
import { lineAttr } from '@/lib/discipline-color';
import { hoursSentence, hoursShort } from './labels';
import { groupByDay } from './model';

interface StudentAbsencesSheetProps {
  groupId: Uuid;
  semesterId: Uuid;
  /** Чиї пропуски; null — шторка закрита. */
  student: CuratorStudent | null;
  onClose: () => void;
  /** «Додати довідку» з цієї шторки: студент і, якщо обрано, день. */
  onAddExcuse: (student: CuratorStudent, date: IsoDate | null) => void;
}

const STATUS: Record<'MARK' | 'EXCUSE' | 'NONE', string> = {
  MARK: 'поважна, позначка в журналі',
  EXCUSE: 'поважна, довідка',
  NONE: 'без поважної причини',
};

/**
 * Шторка (вікно на широкому екрані) з пропусками одного студента за днями: пара, дисципліна, години й чому
 * пропуск поважний. Звідси куратор одразу додає довідку на потрібний день.
 */
export function StudentAbsencesSheet({ groupId, semesterId, student, onClose, onAddExcuse }: StudentAbsencesSheetProps) {
  const query = useStudentAbsences(groupId, student?.id ?? null, semesterId);
  return (
    <Dialog open={student !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      {student ? (
        <DialogContent
          title={student.fullName}
          description={query.data ? hoursSentence(query.data.hours) : undefined}
          size="md"
          footer={
            <Button variant="primary" onClick={() => onAddExcuse(student, null)}>
              Додати довідку
            </Button>
          }
        >
          {query.isPending ? (
            <LoadingRegion label="Завантажуємо пропуски…" className="flex flex-col gap-3">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </LoadingRegion>
          ) : query.isError ? (
            <ErrorState error={query.error} title="Пропуски не завантажено" onRetry={() => void query.refetch()} retrying={query.isFetching} size="sm" />
          ) : (
            <AbsenceDays data={query.data} onAddExcuse={(date) => onAddExcuse(student, date)} />
          )}
        </DialogContent>
      ) : null}
    </Dialog>
  );
}

function AbsenceDays({ data, onAddExcuse }: { data: StudentAbsencesDto; onAddExcuse: (date: IsoDate) => void }) {
  const days = useMemo(() => groupByDay(data.items), [data.items]);
  if (days.length === 0) return <p className="text-ui text-secondary">У цьому семестрі пропусків немає.</p>;
  return (
    <ol className="flex flex-col" aria-label="Пропуски за днями">
      {days.map((day) => {
        const open = day.items.some((item) => item.excusedBy === null);
        return (
          <li key={day.date} className="flex flex-col gap-1 border-b border-separator py-3 last:border-b-0">
            <div className="flex items-baseline justify-between gap-3">
              <h3 className="text-ui font-semibold text-primary first-letter:uppercase">{formatShortWeekdayDate(day.date)}</h3>
              {open ? (
                <Button variant="ghost" size="sm" onClick={() => onAddExcuse(day.date)} aria-label={`Додати довідку на ${formatShortWeekdayDate(day.date)}`}>
                  Довідка на цей день
                </Button>
              ) : null}
            </div>
            <ul className="flex flex-col gap-1">
              {day.items.map((item) => {
                const status = item.excusedBy ?? 'NONE';
                return (
                  <li key={`${item.date}-${item.pair}`} className="flex min-w-0 items-baseline gap-2 text-ui">
                    {item.discipline ? (
                      <span {...lineAttr(item.discipline)} aria-hidden="true" className="size-2 shrink-0 translate-y-[-1px] rounded-full bg-[var(--line-dot)]" />
                    ) : null}
                    <span className="min-w-0 flex-1 text-primary">
                      {item.pair ? <span className="figures text-secondary">{item.pair} пара · </span> : null}
                      {item.discipline?.name ?? 'Без дисципліни'}
                    </span>
                    <span className="flex shrink-0 flex-col items-end text-right">
                      <span className="figures text-primary">{hoursShort(item.hours)}</span>
                      <span data-excused={status} className={status === 'NONE' ? 'text-caption font-semibold text-primary' : 'text-caption text-secondary'}>
                        {STATUS[status]}
                      </span>
                    </span>
                  </li>
                );
              })}
            </ul>
          </li>
        );
      })}
    </ol>
  );
}
