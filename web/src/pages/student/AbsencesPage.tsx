import { useEffect, useMemo } from 'react';
import { type StudentAbsencesDto, useMarkCabinetSeen, useStudentAbsences } from '@/api/student';
import type { DisciplineRef } from '@/api/types';
import { useDocumentTitle } from '@/components/public/useDocumentTitle';
import { EmptyState, LoadingRegion, PageErrorScope, PageHeader, Skeleton } from '@/components/ui';
import { formatDateRange, formatShortWeekdayDate } from '@/lib/date';
import { lineAttr } from '@/lib/discipline-color';
import { MONTHS_NOMINATIVE } from '@/lib/labels';
import { absencesByDay, EXCUSED_BY, hoursSentence, hoursText } from './grades-model';

const TITLE = 'Пропуски';

const EXCUSE_REASON: Record<StudentAbsencesDto['excuses'][number]['reason'], string> = {
  MEDICAL: 'медична довідка',
  FAMILY: 'заява батьків',
  OFFICIAL: 'службова',
  OTHER: 'інша причина',
};

function monthTitle(month: string): string {
  const index = Number(month.slice(5, 7));
  return MONTHS_NOMINATIVE[index - 1] ?? month;
}

/**
 * «Мої пропуски» in hours: one sentence for the semester, then by discipline, by month and by day, with why a
 * pass is excused (a mark or the curator's note). The note text itself is never shown (DEC-14).
 */
export default function AbsencesPage() {
  const query = useStudentAbsences();
  const seen = useMarkCabinetSeen();
  const markSeen = seen.mutate;
  useDocumentTitle(TITLE);
  useEffect(() => {
    if (query.isSuccess) markSeen('absences');
  }, [query.isSuccess, markSeen]);

  return (
    <div className="flex flex-col gap-6 lg:gap-8">
      <PageErrorScope queries={[query]} className="gap-6 lg:gap-8">
        <PageHeader title={TITLE} size="headline" back={false} meta={query.data?.semester.name} />
        {query.isPending ? (
          <LoadingRegion label="Завантажуємо пропуски…" className="flex flex-col gap-3">
            <Skeleton className="h-7 w-64" />
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </LoadingRegion>
        ) : query.data ? (
          <Absences data={query.data} />
        ) : null}
      </PageErrorScope>
    </div>
  );
}

function Absences({ data }: { data: StudentAbsencesDto }) {
  const days = useMemo(() => absencesByDay(data.items), [data.items]);
  const disciplines = useMemo(() => new Map<string, DisciplineRef>(data.byDiscipline.map((row) => [row.discipline.id, row.discipline])), [data.byDiscipline]);
  if (data.total.hours === 0) {
    return <EmptyState align="start" title="У цьому семестрі пропусків немає." description="Якщо викладач поставить «н», пропуск зʼявиться тут у годинах." />;
  }
  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <p className="text-title text-primary" data-testid="absences-total">
        {hoursSentence(data.total)}
      </p>

      <section aria-labelledby="by-discipline" className="flex flex-col gap-1">
        <h2 id="by-discipline" className="text-heading text-primary">
          За дисциплінами
        </h2>
        <ul className="flex flex-col">
          {data.byDiscipline.map((row) => (
            <li key={row.discipline.id} className="flex min-h-11 items-center gap-3 border-b border-separator py-2 last:border-b-0">
              <span {...lineAttr(row.discipline)} aria-hidden="true" className="size-2 shrink-0 rounded-full bg-[var(--line-dot)]" />
              <span className="min-w-0 flex-1 text-ui text-primary [overflow-wrap:anywhere]">{row.discipline.name}</span>
              <span className="flex shrink-0 flex-col items-end">
                <span className="figures text-ui text-primary">{row.hours.hours}&nbsp;год</span>
                {row.hours.excusedHours > 0 ? <span className="text-caption text-secondary">поважні: {row.hours.excusedHours}</span> : null}
              </span>
            </li>
          ))}
        </ul>
      </section>

      {data.byMonth.length > 1 ? (
        <section aria-labelledby="by-month" className="flex flex-col gap-1">
          <h2 id="by-month" className="text-heading text-primary">
            За місяцями
          </h2>
          <ul className="flex flex-wrap gap-x-6 gap-y-2">
            {data.byMonth.map((row) => (
              <li key={row.month} className="flex items-baseline gap-2 text-ui">
                <span className="text-secondary">{monthTitle(row.month)}</span>
                <span className="figures text-primary">{row.hours.hours}&nbsp;год</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="by-day" className="flex flex-col gap-1">
        <h2 id="by-day" className="text-heading text-primary">
          По днях
        </h2>
        <ol className="flex flex-col">
          {days.map((day) => (
            <li key={day.date} className="flex flex-col gap-1 border-b border-separator py-3 last:border-b-0">
              <h3 className="text-ui font-semibold text-primary first-letter:uppercase">{formatShortWeekdayDate(day.date)}</h3>
              <ul className="flex flex-col gap-1">
                {day.items.map((item) => {
                  const discipline = item.disciplineId ? disciplines.get(item.disciplineId) : undefined;
                  return (
                    <li key={`${item.date}-${item.pair}`} className="flex min-w-0 items-baseline gap-2 text-ui">
                      <span className="min-w-0 flex-1 text-primary">
                        <span className="figures text-secondary">{item.pair} пара · </span>
                        {discipline?.name ?? 'Дисципліна'}
                      </span>
                      <span className="flex shrink-0 flex-col items-end text-right">
                        <span className="figures text-primary">{hoursText(item.hours)}</span>
                        <span className={item.excusedBy ? 'text-caption text-secondary' : 'text-caption font-semibold text-primary'}>
                          {item.excusedBy ? EXCUSED_BY[item.excusedBy] : 'без поважної причини'}
                        </span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
        </ol>
      </section>

      {data.excuses.length > 0 ? (
        <section aria-labelledby="excuses" className="flex flex-col gap-1">
          <h2 id="excuses" className="text-heading text-primary">
            Довідки
          </h2>
          <ul className="flex flex-col gap-1 text-ui">
            {data.excuses.map((excuse) => (
              <li key={`${excuse.from}-${excuse.to}`} className="flex flex-wrap gap-x-2">
                <span className="text-primary">{excuse.from === excuse.to ? formatShortWeekdayDate(excuse.from) : formatDateRange(excuse.from, excuse.to)}</span>
                <span className="text-secondary">{EXCUSE_REASON[excuse.reason]}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
