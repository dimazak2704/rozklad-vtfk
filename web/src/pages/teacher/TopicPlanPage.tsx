import { Eye, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useParams } from 'react-router';
import { ApiError } from '@/api/errors';
import { useGradebook } from '@/api/gradebook';
import { useSaveTopicPlan, useTopicPlan } from '@/api/topics';
import { LessonLogPanel } from '@/components/gradebook/topics/LessonLogPanel';
import { TopicImportDialog, type TopicImportSource } from '@/components/gradebook/topics/TopicImportDialog';
import { TopicItemDialog } from '@/components/gradebook/topics/TopicItemDialog';
import {
  addTopic,
  draftOf,
  draftSummary,
  isDirty,
  moveTopic,
  planRequestItems,
  removeTopic,
  updateTopic,
  type DraftTopic,
  type TopicFields,
} from '@/components/gradebook/topics/topic-model';
import { TopicPlanList } from '@/components/gradebook/topics/TopicPlanList';
import { TopicProgressLine } from '@/components/gradebook/topics/TopicProgressLine';
import { useReasonGate } from '@/components/gradebook/topics/useReasonGate';
import {
  BottomActionBar,
  Button,
  EmptyState,
  LoadingRegion,
  notify,
  PageErrorScope,
  PageHeader,
  Skeleton,
  type MoreMenuItem,
} from '@/components/ui';
import { plural } from '@/lib/labels';

/** Діалог теми: нова (topic null) чи наявна тема чернетки. */
type ItemDialogState = { topic: DraftTopic | null } | null;

/**
 * План тем журналу (J-02, `/me/journal/:gradebookId/plan`): теми по порядку з розділами, видом і годинами, прогрес
 * «Пройдено N з M тем · відставання K пар», вставка з тематичного плану й копія тем програми з попереднім
 * переглядом, панель «Теми пар» з підказками для пар без теми.
 *
 * Зміни (додати, змінити, перемістити, видалити) збираються в чернетку і йдуть на сервер одним «Зберегти план» з
 * версією плану: перетягування не шле запит на кожен рух, а 409 не губить зроблене — чернетка лишається.
 */
export default function TopicPlanPage() {
  const { gradebookId } = useParams();
  const id = gradebookId ?? '';
  const gradebook = useGradebook(gradebookId);
  const plan = useTopicPlan(gradebookId);
  const save = useSaveTopicPlan(id);
  const data = plan.data;
  const { withReason, dialog: reasonDialog } = useReasonGate(data?.writeNeedsReason ?? false);

  /** null — чернетки немає, показуємо план із сервера. */
  const [draft, setDraft] = useState<DraftTopic[] | null>(null);
  const [itemDialog, setItemDialog] = useState<ItemDialogState>(null);
  const [importSource, setImportSource] = useState<TopicImportSource | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [conflict, setConflict] = useState(false);

  const topics = draft ?? (data ? draftOf(data) : []);
  const dirty = Boolean(draft && data && isDirty(draft, data));
  const editable = Boolean(data?.editable);
  const hoursPerPair = data?.hoursPerPair ?? 2;
  const summary = gradebook.data?.gradebook;

  // незбережена чернетка: браузер перепитає перед закриттям вкладки чи оновленням
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const change = (next: DraftTopic[]) => setDraft(next);

  const onMove = (from: number, to: number) => change(moveTopic(topics, from, to));

  const onSubmitItem = (fields: TopicFields) => {
    const editing = itemDialog?.topic;
    if (editing) change(updateTopic(topics, editing.key, fields, hoursPerPair));
    else change(addTopic(topics, fields, hoursPerPair));
  };

  const onRemove = (topic: DraftTopic) => {
    const before = topics;
    change(removeTopic(topics, topic.key));
    notify.undo(`Тему «${topic.title}» прибрано з плану. Збережіть план, щоб видалити її.`, { onUndo: () => setDraft(before) });
  };

  const onSave = () => {
    if (!data || !draft) return;
    withReason((reason) =>
      save.mutate(
        { version: data.version, items: planRequestItems(draft), reason },
        {
          onSuccess: () => {
            setDraft(null);
            setConflict(false);
            notify.success('План тем збережено');
          },
          onError: (error) => {
            if (error instanceof ApiError && error.isConflict) {
              setConflict(true);
              return;
            }
            notify.error(error, 'План тем не збережено');
          },
        },
      ),
    );
  };

  const discard = () => {
    setDraft(null);
    setConflict(false);
  };

  const openImport = (source: TopicImportSource) => {
    if (dirty) {
      notify.info('Спершу збережіть або скасуйте зміни плану.');
      return;
    }
    setImportSource(source);
  };

  const more: MoreMenuItem[] = [
    ...(editable
      ? [
          { label: 'Вставити з тематичного плану', onSelect: () => openImport('paste') },
          ...(data?.program ? [{ label: 'Імпортувати з програми', onSelect: () => openImport('program') }] : []),
        ]
      : []),
    { label: 'Журнал групи', to: `/me/journal/${id}`, separatorBefore: editable },
  ];

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        title="План тем"
        size="headline"
        // батьківський шлях реєстру має параметр (`/me/journal/:gradebookId`) — підставляємо id журналу самі
        back={{ to: `/me/journal/${id}`, label: summary ? summary.discipline.shortName : 'Журнал групи' }}
        meta={
          summary ? (
            <span className="flex flex-wrap gap-x-2">
              <span>{summary.discipline.name}</span>
              <span className="font-[650] text-primary">· {summary.group.code}</span>
            </span>
          ) : undefined
        }
        controls={
          gradebook.data ? (
            <Button variant="secondary" onClick={() => setPanelOpen(true)}>
              Теми пар
            </Button>
          ) : undefined
        }
        primaryAction={
          editable ? (
            <Button variant="primary" iconStart={<Plus aria-hidden="true" className="size-4" />} onClick={() => setItemDialog({ topic: null })}>
              Додати тему
            </Button>
          ) : undefined
        }
        more={more}
      />

      <PageErrorScope queries={[plan]}>
        {plan.isError ? null : !data ? (
          <LoadingRegion label="Завантажуємо план тем…">
            <Skeleton className="h-4 w-72 rounded-full" />
            <Skeleton className="mt-6 h-[22rem] w-full rounded-panel" />
          </LoadingRegion>
        ) : (
          <div className="flex flex-col gap-6">
            {!editable ? (
              <p className="flex items-start gap-2 text-caption text-secondary">
                <Eye aria-hidden="true" className="mt-px size-4 shrink-0" />
                План веде викладач дисципліни, тут він лише для перегляду.
              </p>
            ) : null}
            <TopicProgressLine progress={data.progress} />

            {conflict ? (
              <div role="alert" className="flex flex-col gap-3 rounded-popover border border-change bg-change-subtle px-4 py-3 sm:flex-row sm:items-center">
                <p className="min-w-0 flex-1 text-ui text-primary">
                  План щойно змінив хтось інший. Ваші зміни лишилися тут: збережіть їх поверх або відкиньте й подивіться свіжий план.
                </p>
                <Button variant="secondary" size="sm" onClick={discard}>
                  Відкинути мої зміни
                </Button>
              </div>
            ) : null}

            {topics.length === 0 ? (
              <EmptyState
                align="start"
                title={editable ? 'План тем порожній.' : 'Викладач ще не склав план тем.'}
                description={
                  editable
                    ? data.program
                      ? `У програмі дисципліни є ${data.program.topics} ${plural(data.program.topics, ['тема', 'теми', 'тем'])} — їх можна скопіювати й поправити.`
                      : 'Вставте теми з тематичного плану або додайте їх по одній.'
                    : undefined
                }
                action={
                  editable ? (
                    <Button variant="ghost" onClick={() => openImport(data.program ? 'program' : 'paste')}>
                      {data.program ? 'Імпортувати з програми' : 'Вставити з тематичного плану'}
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <TopicPlanList
                topics={topics}
                editable={editable}
                onMove={onMove}
                onEdit={(topic) => setItemDialog({ topic })}
                onRemove={onRemove}
              />
            )}

            {dirty && data && draft ? (
              <BottomActionBar label="Збереження плану тем" status={draftSummary(draft, data)}>
                <Button variant="secondary" onClick={discard} disabled={save.isPending}>
                  Скасувати зміни
                </Button>
                <Button variant="primary" loading={save.isPending} onClick={onSave}>
                  Зберегти план
                </Button>
              </BottomActionBar>
            ) : null}
          </div>
        )}
      </PageErrorScope>

      {itemDialog ? (
        <TopicItemDialog
          key={itemDialog.topic?.key ?? 'new'}
          topic={itemDialog.topic}
          defaultSection={topics.at(-1)?.section ?? null}
          hoursPerPair={hoursPerPair}
          open
          onOpenChange={(open) => (open ? undefined : setItemDialog(null))}
          onSubmit={onSubmitItem}
        />
      ) : null}
      {importSource && data ? <TopicImportDialog source={importSource} plan={data} withReason={withReason} onClose={() => setImportSource(null)} /> : null}
      {gradebook.data ? (
        <LessonLogPanel gradebook={gradebook.data} open={panelOpen} onOpenChange={setPanelOpen} withReason={withReason} hidePlanLink />
      ) : null}
      {reasonDialog}
    </div>
  );
}
