import { ChevronRight } from 'lucide-react';
import { Link, Navigate } from 'react-router';
import { useCuratedGroups } from '@/api/curator';
import { STUDENT_FORMS } from '@/components/contingent/labels';
import { curatorPages } from '@/components/curator/labels';
import { EmptyState, LoadingRegion, PageErrorScope, PageHeader, Skeleton } from '@/components/ui';
import { countLabel } from '@/lib/labels';

/**
 * «Моя група»: куратор однієї групи (звичайний випадок) одразу потрапляє в її огляд; куратор кількох груп
 * обирає групу зі списку; не куратор бачить пояснення.
 */
export default function CuratorHome() {
  const groups = useCuratedGroups();
  const list = groups.data ?? [];
  const only = list.length === 1 ? list[0] : undefined;
  if (only) return <Navigate to={curatorPages.overview(only.id)} replace />;

  return (
    <div className="flex flex-col gap-8">
      <PageHeader title="Моя група" size="headline" />
      <PageErrorScope queries={[groups]}>
        {groups.isError ? null : groups.isPending ? (
          <LoadingRegion label="Завантажуємо групи…">
            <div className="flex flex-col gap-3">
              {[0, 1].map((i) => (
                <Skeleton key={i} className="h-14 w-full rounded-popover" />
              ))}
            </div>
          </LoadingRegion>
        ) : list.length === 0 ? (
          <EmptyState
            title="Ви не куратор жодної групи."
            description="Куратора групи призначає диспетчер у довіднику груп. Щойно це станеться, тут зʼявиться огляд групи."
          />
        ) : (
          <ul className="flex flex-col" aria-label="Мої групи">
            {list.map((group) => (
              <li key={group.id} className="border-b border-separator">
                <Link
                  to={curatorPages.overview(group.id)}
                  className="flex min-h-14 items-center gap-3 rounded-control px-2 py-3 outline-none hover-fine:bg-hover focus-visible:outline-2 focus-visible:outline-focus"
                >
                  <span className="font-display text-title font-semibold text-primary">{group.code}</span>
                  <span className="flex-1 text-ui text-secondary">{countLabel(group.studentCount, STUDENT_FORMS)}</span>
                  <ChevronRight aria-hidden="true" className="size-4 text-muted" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </PageErrorScope>
    </div>
  );
}
