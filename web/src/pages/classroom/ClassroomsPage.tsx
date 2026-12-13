import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { useClassroomOverview, type ClassroomRowDto } from '@/api/classroom';
import { curatedGroupsOf, useMe } from '@/api/me';
import { ClassroomBoard } from '@/components/classroom/ClassroomBoard';
import { CreateMissingDialog } from '@/components/classroom/CreateMissingDialog';
import { missingRows } from '@/components/classroom/model';
import { Button, PageErrorScope, PageHeader, SegmentedControl, Skeleton } from '@/components/ui';

const OWN = 'own';

/**
 * «Google Classroom» (I-01): класи Google Classroom біля журналів. Викладач бачить свої журнали й одним натисканням створює
 * класи для тих, що ще без класу; куратор перемикається на журнали своєї групи (`?group=<id>`), бачить коди всіх
 * дисциплін і вивантажує список для групи. Код — «квиток», що копіюється одним дотиком.
 */
export default function ClassroomsPage() {
  const me = useMe();
  const curated = curatedGroupsOf(me.data);
  const [params, setParams] = useSearchParams();
  const groupId = params.get('group');
  const overview = useClassroomOverview(groupId);
  const [createOpen, setCreateOpen] = useState(false);
  // новий ключ на кожне відкриття: шторка починає з перегляду назв
  const [createKey, setCreateKey] = useState(0);

  const missing = overview.data ? missingRows(overview.data.rows) : [];
  const isAdmin = me.data?.roles.includes('ADMIN') ?? false;
  const curatedGroup = groupId ? curated.find((g) => g.id === groupId) : undefined;
  const exportGroup =
    groupId && (curatedGroup || isAdmin)
      ? {
          id: groupId,
          code: curatedGroup?.code ?? overview.data?.group?.code ?? '',
        }
      : null;

  const view = groupId ?? OWN;
  const setView = (next: string) =>
    setParams(
      (current) => {
        const copy = new URLSearchParams(current);
        if (next === OWN) copy.delete('group');
        else copy.set('group', next);
        return copy;
      },
      { replace: true },
    );

  const switcher =
    curated.length > 0 ? (
      <SegmentedControl
        aria-label="Чиї журнали"
        value={view}
        onValueChange={setView}
        options={[
          // own and the curated groups' gradebooks together (ClassroomService.list), hence not «Мої журнали»
          { value: OWN, label: 'Усі мої' },
          ...curated.map((g) => ({
            value: g.id,
            label: <span className="figures">{`Група ${g.code}`}</span>,
            ariaLabel: `Група ${g.code}`,
          })),
        ]}
      />
    ) : null;

  const createButton =
    missing.length > 0 ? (
      <Button
        variant="primary"
        iconStart={<Plus aria-hidden="true" className="size-4" />}
        onClick={() => {
          setCreateKey((key) => key + 1);
          setCreateOpen(true);
        }}
      >
        Створити відсутні
      </Button>
    ) : null;

  const journalHref = (row: ClassroomRowDto) => `/me/journal/${row.gradebookId}`;

  return (
    <div className="flex flex-col gap-8">
      <PageHeader title="Google Classroom" size="headline" controls={switcher} primaryAction={createButton} />
      <PageErrorScope queries={[overview]}>
        {overview.isPending ? (
          <div className="flex flex-col gap-4" aria-busy="true" aria-label="Завантажуємо класи">
            <Skeleton className="h-8 w-64" />
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-14 w-full" />
            ))}
          </div>
        ) : overview.data ? (
          <ClassroomBoard
            overview={overview.data}
            journalHref={journalHref}
            manage
            exportGroup={exportGroup}
            emptyTitle={groupId ? 'У групи немає журналів у цьому семестрі.' : 'У вас немає журналів у цьому семестрі.'}
            emptyDescription={groupId ? undefined : 'Журнали зʼявляються з навантаження й розкладу; класи створюються для них.'}
          />
        ) : null}
      </PageErrorScope>
      <CreateMissingDialog key={createKey} open={createOpen} onOpenChange={setCreateOpen} rows={missing} demo={overview.data?.provider === 'FAKE'} />
    </div>
  );
}
