import { ChevronRight } from 'lucide-react';
import { useMemo } from 'react';
import { Link } from 'react-router';
import { useGradebookLinkPrefetch, useGradebooks } from '@/api/gradebook';
import { usePublicMeta } from '@/api/meta';
import type { GradebookSummaryDto } from '@/api/types';
import { groupGradebooks, ROLE_LABEL, ROLE_TONE } from '@/components/gradebook/grid-model';
import { Badge, EmptyState, LoadingRegion, PageErrorScope, PageHeader, Skeleton } from '@/components/ui';
import { STUDENT_FORMS } from '@/components/contingent/labels';
import { lineAttr } from '@/lib/discipline-color';
import { countLabel } from '@/lib/labels';
import { formatTeacherName } from '@/lib/teacher-name';

const COLUMN_FORMS = ['стовпець', 'стовпці', 'стовпців'] as const;
const ORPHAN_FORMS = ['стовпець без пари', 'стовпці без пари', 'стовпців без пари'] as const;

/** «Журнал»: мої журнали в поточному семестрі — власні, заміни й групи, де я куратор. */
export default function MyGradebooksPage() {
  const meta = usePublicMeta();
  const semester = meta.data?.semester ?? null;
  const list = useGradebooks(semester?.id);
  const sections = useMemo(() => groupGradebooks(list.data ?? []), [list.data]);
  // вимкнений запит (ще немає семестру) у TanStack Query 5 лишається «pending», тож для списку — isLoading
  const loading = meta.isPending || list.isLoading;
  const failed = meta.isError || list.isError;

  return (
    <div className="flex flex-col gap-8">
      <PageHeader title="Журнал" size="headline" meta={semester ? <span>{semester.name}</span> : undefined} />
      <PageErrorScope queries={[meta, list]}>
        {failed ? null : loading ? (
          <LoadingRegion label="Завантажуємо журнали…">
            <div className="flex flex-col gap-3">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-16 w-full rounded-popover" />
              ))}
            </div>
          </LoadingRegion>
        ) : !semester ? (
          <EmptyState title="Зараз немає навчального семестру." description="Журнали зʼявляться, коли диспетчер почне семестр." />
        ) : sections.length === 0 ? (
          <EmptyState
            title="У цьому семестрі у вас немає журналів."
            description="Журнал зʼявляється, коли у вас є пари групи за навантаженням чи розкладом, або коли ви куратор групи."
          />
        ) : (
          <div className="flex flex-col gap-10">
            {sections.map((section) => (
              <section key={section.code} aria-labelledby={`gradebooks-${section.code}`} className="flex flex-col gap-2">
                <h2 id={`gradebooks-${section.code}`} className="font-display text-title font-semibold text-primary">
                  {section.code}
                </h2>
                <ul className="flex flex-col">
                  {section.gradebooks.map((gradebook) => (
                    <GradebookRow key={gradebook.id} gradebook={gradebook} />
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </PageErrorScope>
    </div>
  );
}

function GradebookRow({ gradebook }: { gradebook: GradebookSummaryDto }) {
  // журнал читається ще до кліку: наведення, фокус чи дотик (хвиля 1f-3, PERFORMANCE §6)
  const prefetch = useGradebookLinkPrefetch();
  const teachers = gradebook.teachers.map((teacher) => formatTeacherName(teacher, 'grid')).join(', ');
  const facts = [countLabel(gradebook.studentCount, STUDENT_FORMS), countLabel(gradebook.columnCount, COLUMN_FORMS)];
  if (gradebook.split) facts.push(`підгрупи ${gradebook.subgroups.join(', ')}`);
  return (
    <li className="border-b border-separator">
      <Link
        to={`/me/journal/${gradebook.id}`}
        {...prefetch(gradebook.id)}
        className="group/row flex items-center gap-3 rounded-control px-2 py-3 outline-none hover-fine:bg-hover focus-visible:outline-2 focus-visible:outline-focus"
      >
        <span {...lineAttr(gradebook.discipline)} aria-hidden="true" className="size-2 shrink-0 rounded-full bg-[var(--line-dot)]" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-cell text-primary">{gradebook.discipline.name}</span>
            <Badge tone={ROLE_TONE[gradebook.role]} size="sm">
              {ROLE_LABEL[gradebook.role]}
            </Badge>
          </span>
          <span className="text-caption text-secondary">
            {teachers ? `${teachers} · ` : null}
            {facts.join(' · ')}
          </span>
          {gradebook.orphanedCount > 0 ? (
            <span className="text-caption font-[650] text-change">
              {countLabel(gradebook.orphanedCount, ORPHAN_FORMS)}: пари скасовано, а оцінки лишилися
            </span>
          ) : null}
        </span>
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted transition-transform duration-150 group-hover/row:translate-x-0.5" />
      </Link>
    </li>
  );
}
