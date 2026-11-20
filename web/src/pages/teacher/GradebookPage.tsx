import { useMemo } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { useGradebook } from '@/api/gradebook';
import type { GradebookDto } from '@/api/types';
import { GradebookColumnList } from '@/components/gradebook/GradebookColumnList';
import { GradebookGrid } from '@/components/gradebook/GradebookGrid';
import { GradebookLegend } from '@/components/gradebook/GradebookLegend';
import {
  cellScope,
  gridColumns,
  gridStudents,
  initialColumn,
  isFutureColumn,
  legendOf,
  parseSubgroupFilter,
  ROLE_LABEL,
  ROLE_TONE,
} from '@/components/gradebook/grid-model';
import { Badge, EmptyState, LoadingRegion, PageErrorScope, PageHeader, SegmentedControl, Skeleton } from '@/components/ui';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useNow } from '@/hooks/useNow';
import { formatTeacherName } from '@/lib/teacher-name';

/** Телефон: список одного стовпця замість стиснутої таблиці (DESIGN §13). */
const NARROW_QUERY = '(max-width: 767.98px)';

const ROLE_NOTE: Partial<Record<GradebookDto['gradebook']['role'], string>> = {
  CURATOR: 'Ви куратор групи: журнал лише для перегляду.',
  SUBSTITUTE: 'Тут лише пари, на яких ви замінювали.',
};

/** Журнал групи з дисципліни: сітка «студенти × пари» на широкому екрані, список стовпця — на телефоні. */
export default function GradebookPage() {
  const { gradebookId } = useParams();
  const query = useGradebook(gradebookId);
  const [params, setParams] = useSearchParams();
  const narrow = useMediaQuery(NARROW_QUERY);
  const { clock } = useNow();
  const data = query.data;
  const summary = data?.gradebook;

  const filter = parseSubgroupFilter(params.get('sub'), summary?.split ? summary.subgroups : []);
  const columns = useMemo(() => (data ? gridColumns(data.columns, filter) : []), [data, filter]);
  const students = useMemo(() => (data ? gridStudents(data.students, filter) : []), [data, filter]);
  const legend = useMemo(() => (data ? legendOf(data, columns, students) : { marks: [], labels: [] }), [data, columns, students]);
  const shows = useMemo(
    () => ({
      orphaned: columns.some((c) => c.state === 'ORPHANED'),
      future: columns.some((c) => isFutureColumn(c, clock)),
      changed: columns.some((c) => c.lesson?.origin === 'CHANGE' && c.state !== 'ORPHANED'),
      outside: columns.some((c) => students.some((s) => cellScope(s, c) !== 'ok')),
      comments: Boolean(data?.entries.some((e) => e.comment)),
    }),
    [columns, students, data, clock],
  );

  const setParam = (name: string, value: string | null) =>
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (value === null) next.delete(name);
        else next.set(name, value);
        return next;
      },
      { replace: true },
    );

  const selectedIndex = (() => {
    const fromUrl = columns.findIndex((c) => c.id === params.get('col'));
    return fromUrl >= 0 ? fromUrl : initialColumn(columns, clock);
  })();

  const teachers = summary?.teachers.map((t) => formatTeacherName(t, 'grid')).join(', ');
  const note = summary ? ROLE_NOTE[summary.role] : undefined;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={summary ? summary.discipline.name : 'Журнал'}
        size="headline"
        meta={
          summary ? (
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-[650] text-primary">{summary.group.code}</span>
              {teachers ? <span>· {teachers}</span> : null}
              <Badge tone={ROLE_TONE[summary.role]} size="sm">
                {ROLE_LABEL[summary.role]}
              </Badge>
            </span>
          ) : undefined
        }
        controls={
          summary?.split && summary.subgroups.length > 0 ? (
            <SegmentedControl
              aria-label="Підгрупа"
              size="sm"
              value={String(filter)}
              onValueChange={(value) => setParam('sub', value === '0' ? null : value)}
              options={[
                { value: '0', label: 'Уся група' },
                ...summary.subgroups.map((n) => ({ value: String(n), label: `Підгрупа ${n}` })),
              ]}
            />
          ) : undefined
        }
      />

      <PageErrorScope queries={[query]}>
        {query.isError ? null : !data ? (
          <LoadingRegion label="Завантажуємо журнал…">
            <Skeleton className="h-[28rem] w-full rounded-panel" />
          </LoadingRegion>
        ) : students.length === 0 ? (
          <EmptyState
            title={filter > 0 ? `У підгрупі ${filter} немає студентів.` : 'У журналі ще немає студентів.'}
            description="Список групи веде диспетчер у розділі «Студенти»."
          />
        ) : columns.length === 0 ? (
          <EmptyState title="У журналі ще немає стовпців." description="Стовпці зʼявляються з пар групи, щойно розклад опубліковано." />
        ) : (
          <div className="flex flex-col gap-5">
            {note ? <p className="text-caption text-secondary">{note}</p> : null}
            {narrow ? (
              <GradebookColumnList
                gradebook={data}
                columns={columns}
                students={students}
                clock={clock}
                index={selectedIndex}
                onIndexChange={(index) => setParam('col', columns[index]?.id ?? null)}
              />
            ) : (
              <GradebookGrid
                key={`${data.gradebook.id}:${filter}`}
                gradebook={data}
                columns={columns}
                students={students}
                clock={clock}
                label={`Журнал: ${data.gradebook.discipline.shortName}, ${data.gradebook.group.code}`}
              />
            )}
            <GradebookLegend legend={legend} shows={shows} />
          </div>
        )}
      </PageErrorScope>
    </div>
  );
}
