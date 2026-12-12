import { HelpCircle } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { isNotFound, type StudentColumnDto, type StudentGradebookDto, useStudentGradebook } from '@/api/student';
import { useDocumentTitle } from '@/components/public/useDocumentTitle';
import { EmptyState, LoadingRegion, PageErrorScope, PageHeader, Skeleton } from '@/components/ui';
import { formatShortWeekdayDate } from '@/lib/date';
import { lessonKindShown } from '@/lib/labels';
import NotFoundPage from '@/pages/system/NotFoundPage';
import { ExplainSheet } from './ExplainSheet';
import { cellText, formatNumber, isUnsatisfactory, summarySentence, visibleEntries } from './grades-model';

/**
 * One discipline: the КП values on top, then every entry the student may see, newest first, with the teacher's
 * public comments. Any row opens «Як вийшла оцінка». A gradebook that is not mine is a 404 page, never a hint that it
 * exists.
 */
export default function GradeDetailPage() {
  const { gradebookId } = useParams();
  const [params] = useSearchParams();
  // ?column= з посилання сповіщення («Нові оцінки»): цей запис підсвічено й прокручено до нього
  const highlight = params.get('column');
  const query = useStudentGradebook(gradebookId);
  const [open, setOpen] = useState<StudentColumnDto | null>(null);
  useDocumentTitle(query.data ? `${query.data.discipline.name} — оцінки` : null);

  if (query.isError && isNotFound(query.error)) return <NotFoundPage />;

  return (
    <div className="flex flex-col gap-6 lg:gap-8">
      <PageErrorScope queries={[query]} className="gap-6 lg:gap-8">
        <PageHeader
          title={query.data?.discipline.name ?? 'Оцінки'}
          size="headline"
          meta={query.data ? summarySentence(query.data.summary) : undefined}
        />
        {query.isPending ? (
          <LoadingRegion label="Завантажуємо оцінки…" className="flex flex-col gap-2">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </LoadingRegion>
        ) : query.data ? (
          <Entries data={query.data} onOpen={setOpen} highlight={highlight} />
        ) : null}
      </PageErrorScope>
      {query.data ? (
        <ExplainSheet
          gradebookId={query.data.gradebookId}
          columnId={open?.id ?? null}
          title={open ? entryTitle(open) : ''}
          marks={query.data.marks}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </div>
  );
}

function entryTitle(column: StudentColumnDto): string {
  if (column.kind === 'CONTROL_PERIOD') return column.controlPeriod?.title ?? column.title ?? 'КП';
  return column.date ? formatShortWeekdayDate(column.date) : (column.title ?? 'Оцінка');
}

function entryKind(column: StudentColumnDto): string | null {
  if (column.title && column.kind !== 'CONTROL_PERIOD') return column.title;
  return lessonKindShown(column.lessonKind);
}

function Entries({ data, onOpen, highlight }: { data: StudentGradebookDto; onOpen: (column: StudentColumnDto) => void; highlight: string | null }) {
  const entries = useMemo(() => visibleEntries(data.columns), [data.columns]);
  const highlighted = highlight && entries.some((column) => column.id === highlight) ? highlight : null;
  useEffect(() => {
    if (!highlighted) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    document.querySelector(`[data-entry="${CSS.escape(highlighted)}"]`)?.scrollIntoView?.({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
  }, [highlighted]);
  const periods = data.columns.filter((c) => c.kind === 'CONTROL_PERIOD' && c.controlPeriod);
  if (entries.length === 0) {
    return <EmptyState align="start" title="Оцінок з цієї дисципліни ще немає." description="Вони зʼявляться тут одразу після того, як викладач їх поставить." />;
  }
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      {periods.length > 0 ? (
        <section aria-label="Контрольні періоди" className="flex flex-wrap gap-2">
          {periods.map((column) => {
            const period = column.controlPeriod!;
            return (
              <button
                key={column.id}
                type="button"
                onClick={() => onOpen(column)}
                className="flex min-h-14 min-w-28 flex-col items-start gap-0.5 rounded-control border border-default bg-surface px-4 py-2 text-start hover:bg-sunken focus-visible:outline-2"
                aria-label={`${period.title}: ${period.value === null ? 'ще немає' : formatNumber(period.value, 0)}. Як вийшла оцінка`}
              >
                <span className="text-caption text-secondary">{period.title}</span>
                <span className={`figures text-title ${isUnsatisfactory(period.value, data.scale) ? 'text-danger' : 'text-primary'}`}>
                  {formatNumber(period.value, 0)}
                </span>
              </button>
            );
          })}
        </section>
      ) : null}
      <section aria-label="Усі оцінки" className="flex flex-col">
        <h2 className="pb-1 text-heading text-primary">Усі записи</h2>
        <ul className="flex flex-col">
          {entries.map((column) => {
            const text = cellText(column, data.marks);
            const kind = entryKind(column);
            const grade = column.kind === 'CONTROL_PERIOD' ? (column.controlPeriod?.value ?? null) : (column.cell?.grade ?? null);
            return (
              <li
                key={column.id}
                data-entry={column.id}
                aria-current={column.id === highlighted ? 'true' : undefined}
                className={`border-b border-separator last:border-b-0 ${column.id === highlighted ? 'rounded-control bg-selected motion-safe:animate-[live-flash_2.4s_var(--ease-out)]' : ''}`}
              >
                <button
                  type="button"
                  onClick={() => onOpen(column)}
                  className="flex min-h-12 w-full items-center gap-3 py-2.5 text-start hover:bg-sunken/60 focus-visible:outline-2 sm:-mx-3 sm:w-[calc(100%+1.5rem)] sm:rounded-control sm:px-3"
                >
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="text-ui text-primary first-letter:uppercase">
                      {entryTitle(column)}
                      {column.pair ? <span className="text-secondary"> · {column.pair} пара</span> : null}
                    </span>
                    {kind || column.cell?.comment ? (
                      <span className="text-caption text-secondary [overflow-wrap:anywhere]">
                        {kind}
                        {kind && column.cell?.comment ? ' · ' : ''}
                        {column.cell?.comment ? `«${column.cell.comment}»` : ''}
                      </span>
                    ) : null}
                  </span>
                  <span
                    className={`figures w-10 shrink-0 text-end text-title ${isUnsatisfactory(grade, data.scale) ? 'text-danger' : text && grade === null ? 'text-secondary' : 'text-primary'}`}
                  >
                    {text ?? '—'}
                  </span>
                  <HelpCircle aria-hidden="true" className="size-4 shrink-0 text-secondary" />
                  <span className="sr-only">Як вийшла оцінка</span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
