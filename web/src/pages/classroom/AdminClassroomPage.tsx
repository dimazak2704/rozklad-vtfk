import { useSearchParams } from 'react-router';
import { useCatalogOptions } from '@/api/catalog';
import { useAdminClassroom, useClassroomSettings, type ClassroomRowDto } from '@/api/classroom';
import { ClassroomBoard } from '@/components/classroom/ClassroomBoard';
import { ClassroomSettingsForm } from '@/components/classroom/ClassroomSettingsForm';
import {
  Combobox,
  EmptyState,
  ErrorState,
  Field,
  LoadingRegion,
  PageErrorScope,
  PageHeader,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ui';

/**
 * «Google Classroom» адміністратора (I-01): класи журналів обраної групи (лише перегляд і експорт для куратора) і вкладка
 * «Налаштування» з шаблоном назви та живим прикладом. Вкладка й група — в адресі (`?tab=settings`, `?group=<id>`).
 */
export default function AdminClassroomPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'settings' ? 'settings' : 'classes';
  const groupId = params.get('group');

  const update = (patch: Record<string, string | null>) =>
    setParams(
      (current) => {
        const copy = new URLSearchParams(current);
        for (const [key, value] of Object.entries(patch)) {
          if (value === null) copy.delete(key);
          else copy.set(key, value);
        }
        return copy;
      },
      { replace: true },
    );

  return (
    <div className="flex flex-col gap-8">
      <PageHeader title="Google Classroom" size="headline" />
      <Tabs value={tab} onValueChange={(value) => update({ tab: value === 'settings' ? 'settings' : null })}>
        <TabsList aria-label="Розділи класрумів">
          <TabsTrigger value="classes">Класи</TabsTrigger>
          <TabsTrigger value="settings">Налаштування</TabsTrigger>
        </TabsList>
        <TabsContent value="classes" className="flex flex-col gap-6 pt-6">
          <ClassesTab groupId={groupId} onGroup={(id) => update({ group: id })} />
        </TabsContent>
        <TabsContent value="settings" className="pt-6">
          <SettingsTab />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function ClassesTab({ groupId, onGroup }: { groupId: string | null; onGroup: (id: string | null) => void }) {
  const groups = useCatalogOptions('groups', { active: true });
  const overview = useAdminClassroom(groupId);
  const options = (groups.items ?? []).map((g) => ({
    value: g.id,
    label: g.code,
  }));
  const group = groupId ? (groups.items ?? []).find((g) => g.id === groupId) : undefined;
  const journalHref = (row: ClassroomRowDto) => `/admin/journals/${row.gradebookId}`;

  return (
    <>
      <Field label="Група" className="max-w-xs">
        <Combobox
          value={groupId}
          onValueChange={onGroup}
          options={options}
          loading={groups.isPending}
          placeholder="Оберіть групу"
          searchPlaceholder="Код групи"
          emptyText="Такої групи немає"
        />
      </Field>
      {groupId === null ? (
        <EmptyState size="sm" align="start" title="Оберіть групу, щоб побачити класи її журналів." />
      ) : (
        <PageErrorScope queries={[overview]}>
          {overview.isPending ? (
            <LoadingRegion label="Завантажуємо класи…" className="flex flex-col gap-4">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-14 w-full" />
              ))}
            </LoadingRegion>
          ) : overview.data ? (
            <ClassroomBoard
              overview={overview.data}
              journalHref={journalHref}
              manage={false}
              exportGroup={{
                id: groupId,
                code: group?.code ?? overview.data.group?.code ?? '',
              }}
              emptyTitle="У групи немає журналів у цьому семестрі."
            />
          ) : null}
        </PageErrorScope>
      )}
    </>
  );
}

function SettingsTab() {
  const settings = useClassroomSettings();
  if (settings.isPending) {
    return (
      <LoadingRegion label="Завантажуємо налаштування…" className="flex max-w-3xl flex-col gap-4">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-11 w-full" />
        ))}
      </LoadingRegion>
    );
  }
  if (settings.isError) {
    return <ErrorState error={settings.error} title="Налаштування не завантажено" onRetry={() => void settings.refetch()} retrying={settings.isFetching} />;
  }
  return <ClassroomSettingsForm settings={settings.data} />;
}
