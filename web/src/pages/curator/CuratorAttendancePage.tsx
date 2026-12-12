import { useMemo } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { useCuratorAttendance, useCuratorExcuses, type AttendanceBy } from '@/api/curator';
import { usePublicMeta } from '@/api/meta';
import { AttendanceHeatmap } from '@/components/curator/AttendanceHeatmap';
import { ExcuseList } from '@/components/curator/ExcuseList';
import { CuratorTabs } from '@/components/curator/CuratorTabs';
import { curatorPages } from '@/components/curator/labels';
import { useCuratorDialogs } from '@/components/curator/useCuratorDialogs';
import { Button, EmptyState, ErrorState, LoadingRegion, PageErrorScope, PageHeader, Section, SegmentedControl, Skeleton } from '@/components/ui';

const BY_OPTIONS = [
  { value: 'month', label: 'За місяцями' },
  { value: 'discipline', label: 'За дисциплінами' },
] as const satisfies ReadonlyArray<{ value: AttendanceBy; label: string }>;

/**
 * Пропуски групи: години кожного студента за місяцями або дисциплінами (`?by=`, адресу можна переслати) і довідки
 * семестру зі зміною й видаленням.
 */
export default function CuratorAttendancePage() {
  const { groupId } = useParams();
  const [search, setSearch] = useSearchParams();
  const by: AttendanceBy = search.get('by') === 'discipline' ? 'discipline' : 'month';
  const meta = usePublicMeta();
  const semester = meta.data?.semester ?? undefined;
  const attendance = useCuratorAttendance(groupId, semester?.id, by);
  const excuses = useCuratorExcuses(groupId, semester?.id);
  const students = useMemo(() => attendance.data?.rows.map((row) => row.student) ?? [], [attendance.data]);
  const dialogs = useCuratorDialogs(groupId, semester, students);
  const data = attendance.data;

  return (
    <div className="flex min-w-0 flex-col gap-10">
      <PageHeader
        title={data ? `Пропуски ${data.group.code}` : 'Пропуски групи'}
        size="headline"
        meta={data ? <span>{data.semester.name}</span> : undefined}
        controls={
          <SegmentedControl<AttendanceBy>
            aria-label="Групувати пропуски"
            value={by}
            options={BY_OPTIONS}
            onValueChange={(next) =>
              setSearch(
                (params) => {
                  if (next === 'month') params.delete('by');
                  else params.set('by', next);
                  return params;
                },
                { replace: true },
              )
            }
          />
        }
        more={groupId ? [{ label: 'Звіт про пропуски (Excel, Word, PDF)', to: curatorPages.absenceReport(groupId) }] : undefined}
        primaryAction={
          data ? (
            <Button variant="primary" onClick={() => dialogs.addExcuse()}>
              Додати довідку
            </Button>
          ) : undefined
        }
      />
      {groupId ? <CuratorTabs groupId={groupId} /> : null}
      <PageErrorScope queries={[meta, attendance]}>
        {meta.isError || attendance.isError ? null : meta.isPending || attendance.isLoading ? (
          <LoadingRegion label="Завантажуємо пропуски…">
            <Skeleton className="h-96 w-full rounded-panel" />
          </LoadingRegion>
        ) : !semester ? (
          <EmptyState title="Зараз немає навчального семестру." description="Пропуски зʼявляться, коли диспетчер почне семестр." />
        ) : data ? (
          <>
            <Section
              title={by === 'month' ? 'Години без поважної причини за місяцями' : 'Години без поважної причини за дисциплінами'}
              description="Оберіть студента, щоб побачити пропуски за днями й додати довідку."
            >
              {data.rows.length === 0 ? (
                <p className="text-ui text-secondary">У групі цього семестру немає студентів.</p>
              ) : data.columns.length === 0 ? (
                <p className="text-ui text-secondary">У цьому семестрі пропусків ще немає.</p>
              ) : (
                <div aria-busy={attendance.isPlaceholderData || undefined} className={attendance.isPlaceholderData ? 'opacity-60 transition-opacity' : undefined}>
                  <AttendanceHeatmap data={data} onOpenStudent={dialogs.openStudent} />
                </div>
              )}
            </Section>
            <Section title="Довідки">
              {excuses.isPending ? (
                <Skeleton className="h-24 w-full" />
              ) : excuses.isError ? (
                <ErrorState error={excuses.error} title="Довідки не завантажено" onRetry={() => void excuses.refetch()} size="sm" />
              ) : groupId ? (
                <ExcuseList groupId={groupId} excuses={excuses.data} onEdit={dialogs.editExcuse} />
              ) : null}
            </Section>
          </>
        ) : null}
      </PageErrorScope>
      {dialogs.dialogs}
    </div>
  );
}
