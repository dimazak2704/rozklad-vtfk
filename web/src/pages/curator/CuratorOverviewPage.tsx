import { ChevronRight } from 'lucide-react';
import { useMemo } from 'react';
import { Link, useParams } from 'react-router';
import { useCuratorAttendance, useCuratorOverview, type CuratorOverviewDto, type CuratorStudent, type CuratorStudentLineDto } from '@/api/curator';
import { usePublicMeta } from '@/api/meta';
import { AttendanceHeatmap } from '@/components/curator/AttendanceHeatmap';
import { curatorPages, hoursShort, levelWord, scopeWords } from '@/components/curator/labels';
import { OverviewFacts } from '@/components/curator/OverviewFacts';
import { CuratorTabs } from '@/components/curator/CuratorTabs';
import { useCuratorDialogs } from '@/components/curator/useCuratorDialogs';
import { Button, EmptyState, ErrorState, LoadingRegion, PageErrorScope, PageHeader, Section, Skeleton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatLongDate } from '@/lib/date';

/**
 * Огляд групи куратора: чотири факти, хто дійшов до порогів пропусків (тап — пропуски студента за днями) і години
 * кожного студента за місяцями. «Додати довідку» — єдина головна дія сторінки.
 */
export default function CuratorOverviewPage() {
  const { groupId } = useParams();
  const meta = usePublicMeta();
  const semester = meta.data?.semester ?? undefined;
  const overview = useCuratorOverview(groupId, semester?.id);
  const attendance = useCuratorAttendance(groupId, semester?.id, 'month');
  const students = useMemo(() => attendance.data?.rows.map((row) => row.student) ?? [], [attendance.data]);
  const dialogs = useCuratorDialogs(groupId, semester, students);
  const data = overview.data;
  const loading = meta.isPending || overview.isLoading;

  return (
    <div className="flex min-w-0 flex-col gap-10">
      <PageHeader
        title={data ? data.group.code : 'Моя група'}
        size="headline"
        meta={data ? <span>{`${data.semester.name} · на ${formatLongDate(data.asOf)}`}</span> : undefined}
        more={
          groupId
            ? [
                { label: 'Звіт про пропуски', to: curatorPages.absenceReport(groupId) },
                { label: 'Класи Google Classroom', to: curatorPages.classroom(groupId) },
              ]
            : undefined
        }
        primaryAction={
          data ? (
            <Button variant="primary" onClick={() => dialogs.addExcuse()}>
              Додати довідку
            </Button>
          ) : undefined
        }
      />
      {groupId ? <CuratorTabs groupId={groupId} /> : null}
      <PageErrorScope queries={[meta, overview]}>
        {meta.isError || overview.isError ? null : loading ? (
          <OverviewSkeleton />
        ) : !semester ? (
          <EmptyState title="Зараз немає навчального семестру." description="Огляд групи зʼявиться, коли диспетчер почне семестр." />
        ) : data ? (
          <>
            <OverviewFacts data={data} />
            <AttentionSection data={data} onOpen={dialogs.openStudent} />
            <Section
              title="Пропуски за місяцями"
              actions={
                groupId ? (
                  <Link
                    to={curatorPages.attendance(groupId)}
                    className="inline-flex min-h-11 items-center gap-1 rounded-control px-2 text-ui font-semibold text-accent outline-none hover-fine:bg-hover focus-visible:outline-2 focus-visible:outline-focus"
                  >
                    Детально й довідки
                    <ChevronRight aria-hidden="true" className="size-4" />
                  </Link>
                ) : undefined
              }
            >
              {attendance.isPending ? (
                <Skeleton className="h-64 w-full rounded-panel" />
              ) : attendance.isError ? (
                <ErrorState error={attendance.error} title="Матрицю пропусків не завантажено" onRetry={() => void attendance.refetch()} size="sm" />
              ) : attendance.data.rows.length === 0 ? (
                <p className="text-ui text-secondary">У групі цього семестру немає студентів.</p>
              ) : (
                <AttendanceHeatmap data={attendance.data} onOpenStudent={dialogs.openStudent} />
              )}
            </Section>
          </>
        ) : null}
      </PageErrorScope>
      {dialogs.dialogs}
    </div>
  );
}

function OverviewSkeleton() {
  return (
    <LoadingRegion label="Завантажуємо огляд групи…" className="flex flex-col gap-10">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-20 w-full" />
        ))}
      </div>
      <Skeleton className="h-40 w-full" />
    </LoadingRegion>
  );
}

function AttentionSection({ data, onOpen }: { data: CuratorOverviewDto; onOpen: (student: CuratorStudent) => void }) {
  const { thresholds } = data;
  return (
    <Section title="Потребують уваги">
      {data.attention.length === 0 ? (
        <p className="text-ui text-secondary text-pretty">
          Ніхто не має {thresholds.warnHours} год пропусків без поважної причини {scopeWords(thresholds)}.
        </p>
      ) : (
        <ul className="flex flex-col" aria-label="Студенти від порогу пропусків">
          {data.attention.map((line) => (
            <AttentionRow key={line.student.id} line={line} data={data} onOpen={onOpen} />
          ))}
        </ul>
      )}
    </Section>
  );
}

function AttentionRow({ line, data, onOpen }: { line: CuratorStudentLineDto; data: CuratorOverviewDto; onOpen: (student: CuratorStudent) => void }) {
  const word = levelWord(line.level, data.thresholds);
  return (
    <li className="border-b border-separator last:border-b-0">
      <button
        type="button"
        onClick={() => onOpen(line.student)}
        className="flex min-h-14 w-full min-w-0 items-center gap-3 rounded-control px-2 py-2.5 text-left outline-none hover-fine:bg-hover focus-visible:outline-2 focus-visible:outline-focus"
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-cell font-semibold text-pretty text-primary">{line.student.fullName}</span>
          <span className="text-caption text-secondary">без поважної причини {scopeWords(data.thresholds)}</span>
        </span>
        <span className="flex shrink-0 flex-col items-end">
          <span className="figures text-heading font-semibold text-primary">{hoursShort(line.unexcusedHours)}</span>
          {word ? (
            <span data-level={line.level} className={cn('text-caption font-semibold', line.level === 'CRITICAL' ? 'text-danger' : 'text-secondary')}>
              {word}
            </span>
          ) : null}
        </span>
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted" />
      </button>
    </li>
  );
}
