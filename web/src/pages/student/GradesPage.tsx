import { ChevronRight } from 'lucide-react';
import { useEffect } from 'react';
import { Link } from 'react-router';
import { type DisciplineGradesDto, useMarkCabinetSeen, useStudentGrades } from '@/api/student';
import { useDocumentTitle } from '@/components/public/useDocumentTitle';
import { EmptyState, LoadingRegion, PageErrorScope, PageHeader, Skeleton } from '@/components/ui';
import { lineAttr } from '@/lib/discipline-color';
import { countSentence, formatNumber, isUnsatisfactory } from './grades-model';

const TITLE = 'Оцінки';

/**
 * «Мої оцінки»: the semester's disciplines, each with the average and the КП values, the same numbers the teacher
 * sees in the gradebook. One list column, one tap to the discipline.
 */
export default function GradesPage() {
  const grades = useStudentGrades();
  const seen = useMarkCabinetSeen();
  const markSeen = seen.mutate;
  useDocumentTitle(TITLE);
  useEffect(() => {
    if (grades.isSuccess) markSeen('grades');
  }, [grades.isSuccess, markSeen]);

  return (
    <div className="flex flex-col gap-6 lg:gap-8">
      <PageErrorScope queries={[grades]} className="gap-6 lg:gap-8">
        <PageHeader title={TITLE} size="headline" back={false} meta={grades.data?.semester.name} />
        {grades.isPending ? (
          <LoadingRegion label="Завантажуємо оцінки…" className="flex flex-col gap-2">
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-16 w-full" />
            ))}
          </LoadingRegion>
        ) : grades.data && grades.data.disciplines.length === 0 ? (
          <EmptyState align="start" title="Оцінок у цьому семестрі ще немає." description="Щойно викладач поставить першу оцінку, вона зʼявиться тут." />
        ) : grades.data ? (
          <ul className="flex max-w-3xl flex-col" aria-label="Дисципліни семестру">
            {grades.data.disciplines.map((row) => (
              <DisciplineRow key={row.gradebookId} row={row} />
            ))}
          </ul>
        ) : null}
      </PageErrorScope>
    </div>
  );
}

function DisciplineRow({ row }: { row: DisciplineGradesDto }) {
  const { summary } = row;
  const periods = row.controlPeriods.filter((p) => p.value !== null);
  return (
    <li className="border-b border-separator last:border-b-0">
      <Link
        to={`/s/grades/${row.gradebookId}`}
        className="flex min-h-16 items-center gap-3 py-3 outline-offset-2 hover:bg-sunken/60 focus-visible:outline-2 sm:-mx-3 sm:rounded-control sm:px-3"
      >
        <span {...lineAttr(row.discipline)} aria-hidden="true" className="size-2 shrink-0 rounded-full bg-[var(--line-dot)]" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-cell text-primary [overflow-wrap:anywhere]">{row.discipline.name}</span>
          <span className="text-caption text-secondary">
            {countSentence(summary)}
            {summary.twos > 0 ? <span className="font-semibold whitespace-nowrap text-danger"> · двійок: {summary.twos}</span> : null}
          </span>
        </span>
        {periods.length > 0 ? (
          <span className="hidden shrink-0 gap-3 sm:flex">
            {/* aria-label на звичайному span читачі екрана ігнорують: контекст — прихованим текстом */}
            <span className="sr-only">Контрольні періоди:</span>
            {periods.map((p) => (
              <span key={p.columnId} className="flex flex-col items-center text-caption text-secondary">
                {p.title}
                <span className={`figures text-ui ${isUnsatisfactory(p.value, row.scale) ? 'text-danger' : 'text-primary'}`}>{formatNumber(p.value, 0)}</span>
              </span>
            ))}
          </span>
        ) : null}
        <span className="flex w-14 shrink-0 flex-col items-end">
          <span className="figures text-title text-primary">
            <span className="sr-only">Середній бал </span>
            {formatNumber(summary.average)}
          </span>
          {periods.length > 0 ? (
            <span className="figures text-caption text-secondary sm:hidden">
              {periods.at(-1)!.title} {formatNumber(periods.at(-1)!.value, 0)}
            </span>
          ) : null}
        </span>
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-secondary" />
      </Link>
    </li>
  );
}
