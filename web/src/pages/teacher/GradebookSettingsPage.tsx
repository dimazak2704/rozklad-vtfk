import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { useFinals } from '@/api/finals';
import { useDeleteMyLabel, useDeleteMyMark, useGradebook, useGradebooks, useMyLabels, useMyMarks } from '@/api/gradebook';
import { usePublicMeta } from '@/api/meta';
import type { GradebookLabelDto, GradebookMarkDto, Uuid } from '@/api/types';
import { FinalFormulaEditor } from '@/components/gradebook/FinalFormulaEditor';
import { markTraits } from '@/components/gradebook/dictionary-labels';
import { LabelDialog, MarkDialog } from '@/components/gradebook/DictionaryForms';
import { tokenText } from '@/components/gradebook/grid-model';
import { Badge, Button, ErrorState, Field, LoadingRegion, notify, PageErrorScope, PageHeader, RowActions, Section, Select, SkeletonText } from '@/components/ui';
import { cn } from '@/lib/cn';
import { confirm } from '@/stores/confirm';

/** Що позначає мітка — у списку («для клітинки»). */
const TARGET_NOTE: Record<GradebookLabelDto['target'], string> = {
  CELL: 'для клітинки',
  STUDENT: 'для студента',
  COLUMN: 'для стовпця',
};

function ScopeNote({ college }: { college: boolean }) {
  return college ? (
    <Badge tone="neutral" size="sm">
      Коледж
    </Badge>
  ) : null;
}

/**
 * Формула підсумкової одного журналу (3-1b): вибір журналу (`?gradebook=` — з меню журналу), редактор формули з
 * попереднім переглядом. Адміністратор приходить сюди з чужого журналу за посиланням: його в списку «моїх» немає.
 */
function FinalFormulaSection() {
  const [params, setParams] = useSearchParams();
  const meta = usePublicMeta();
  const mine = useGradebooks(meta.data?.semester?.id);
  const owned = (mine.data ?? []).filter((g) => g.role === 'OWNER');
  const fromUrl = params.get('gradebook');
  const selected: Uuid | null = fromUrl ?? (owned.length === 1 ? (owned[0]?.id ?? null) : null);
  const gradebook = useGradebook(selected);
  const finals = useFinals(selected);
  const listed = owned.some((g) => g.id === selected);
  const options = [
    ...owned.map((g) => ({ value: g.id, label: `${g.group.code}, ${g.discipline.shortName}`, description: g.discipline.name })),
    ...(selected && !listed && gradebook.data
      ? [{ value: selected, label: `${gradebook.data.gradebook.group.code}, ${gradebook.data.gradebook.discipline.shortName}`, description: gradebook.data.gradebook.discipline.name }]
      : []),
  ];
  const pick = (id: string) =>
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.set('gradebook', id);
        return next;
      },
      { replace: true },
    );

  return (
    <Section
      title="Підсумкова оцінка"
      description="Як рахується підсумкова за семестр у журналі. Що зміниться, видно ще до збереження."
    >
      <div className="flex flex-col gap-6">
        <Field label="Журнал" className="max-w-sm">
          <Select value={selected} onValueChange={pick} options={options} placeholder={mine.isPending ? 'Завантажуємо журнали…' : 'Оберіть журнал'} />
        </Field>
        {!selected ? (
          owned.length === 0 && mine.isSuccess ? (
            <p className="text-caption text-secondary">У вас немає власних журналів цього семестру: формулу змінює власник журналу.</p>
          ) : null
        ) : finals.isError || gradebook.isError ? (
          <ErrorState error={finals.error ?? gradebook.error} title="Формулу не завантажено" onRetry={() => void Promise.all([finals.refetch(), gradebook.refetch()])} />
        ) : !finals.data || !gradebook.data ? (
          <LoadingRegion label="Завантажуємо формулу…">
            <SkeletonText lines={5} />
          </LoadingRegion>
        ) : (
          <FinalFormulaEditor key={selected} gradebookId={selected} finals={finals.data} book={gradebook.data} />
        )}
      </div>
    </Section>
  );
}

/**
 * «Налаштування журналу» (PHASE-1-JOURNAL §7, §11.6; 3-1b): формула підсумкової, власні позначки й мітки: власні позначки (код, значення, пропуск, як рахується в
 * середньому) і мітки (назва, значення, колір, що позначає). Позначки й мітки коледжу видно тут же лише для читання:
 * їх веде адміністратор, а код власної позначки не може їх повторювати.
 */
export default function GradebookSettingsPage() {
  const marks = useMyMarks();
  const labels = useMyLabels();
  const deleteMark = useDeleteMyMark();
  const deleteLabel = useDeleteMyLabel();
  const [markDialog, setMarkDialog] = useState<{ mark: GradebookMarkDto | null } | null>(null);
  const [labelDialog, setLabelDialog] = useState<{ label: GradebookLabelDto | null } | null>(null);

  const removeMark = (mark: GradebookMarkDto) =>
    void confirm({
      title: 'Видалити позначку?',
      description: 'Поставлену в журналах позначку не видалити: її можна вимкнути.',
      objectName: `«${mark.code}» — ${mark.meaning}`,
      tone: 'danger',
      confirmLabel: 'Видалити',
      onConfirm: async () => {
        await deleteMark.mutateAsync({ id: mark.id, version: mark.version });
        notify.success(`Позначку «${mark.code}» видалено`);
      },
    });

  const removeLabel = (label: GradebookLabelDto) =>
    void confirm({
      title: 'Видалити мітку?',
      description: 'Поставлену в журналах мітку не видалити: її можна вимкнути.',
      objectName: `«${label.name}» — ${label.meaning}`,
      tone: 'danger',
      confirmLabel: 'Видалити',
      onConfirm: async () => {
        await deleteLabel.mutateAsync({ id: label.id, version: label.version });
        notify.success(`Мітку «${label.name}» видалено`);
      },
    });

  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <PageHeader title="Налаштування журналу" size="headline" />
      <FinalFormulaSection />
      <PageErrorScope queries={[marks, labels]}>
        <Section
          title="Позначки"
          description="Що можна написати в клітинці замість оцінки чи разом з нею. «Н» і «н» — та сама позначка."
          actions={
            <Button size="sm" variant="secondary" onClick={() => setMarkDialog({ mark: null })}>
              <Plus aria-hidden="true" className="size-4" />
              Додати позначку
            </Button>
          }
        >
          {!marks.data ? (
            <LoadingRegion label="Завантажуємо позначки…">
              <SkeletonText lines={4} />
            </LoadingRegion>
          ) : (
            <ul aria-label="Позначки" className="flex flex-col divide-y divide-separator rounded-panel border border-default bg-surface">
              {marks.data.map((mark) => {
                const college = mark.scope === 'COLLEGE';
                return (
                  <li key={mark.id} className="group flex items-center gap-3 px-4 py-3">
                    <span className={cn('min-w-10 text-center text-body font-[700]', tokenText(mark.colorToken), !mark.active && 'opacity-50')}>{mark.code}</span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="text-ui text-primary">{mark.meaning}</span>
                      <span className="text-caption text-secondary">{markTraits(mark)}</span>
                    </span>
                    <ScopeNote college={college} />
                    {!college ? (
                      <RowActions
                        rowLabel={`позначка «${mark.code}»`}
                        actions={[
                          { label: 'Змінити', onSelect: () => setMarkDialog({ mark }) },
                          { label: 'Видалити…', tone: 'danger', onSelect: () => removeMark(mark) },
                        ]}
                      />
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </Section>

        <Section
          title="Мітки"
          description="Кольорові позначки студентів, клітинок і стовпців. Значення мітки видно в легенді кожного журналу."
          actions={
            <Button size="sm" variant="secondary" onClick={() => setLabelDialog({ label: null })}>
              <Plus aria-hidden="true" className="size-4" />
              Додати мітку
            </Button>
          }
        >
          {!labels.data ? (
            <LoadingRegion label="Завантажуємо мітки…">
              <SkeletonText lines={3} />
            </LoadingRegion>
          ) : (
            <ul aria-label="Мітки" className="flex flex-col divide-y divide-separator rounded-panel border border-default bg-surface">
              {labels.data.map((label) => {
                const college = label.scope === 'COLLEGE';
                return (
                  <li key={label.id} className="group flex items-center gap-3 px-4 py-3">
                    <span aria-hidden="true" className={cn('size-2.5 shrink-0 rounded-full bg-current', tokenText(label.colorToken), !label.active && 'opacity-50')} />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="text-ui font-[650] text-primary">{label.name}</span>
                      <span className="text-caption text-secondary">
                        {label.meaning} · {TARGET_NOTE[label.target]}
                        {label.active ? '' : ' · вимкнена'}
                      </span>
                    </span>
                    <ScopeNote college={college} />
                    {!college ? (
                      <RowActions
                        rowLabel={`мітка «${label.name}»`}
                        actions={[
                          { label: 'Змінити', onSelect: () => setLabelDialog({ label }) },
                          { label: 'Видалити…', tone: 'danger', onSelect: () => removeLabel(label) },
                        ]}
                      />
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </Section>
      </PageErrorScope>

      {markDialog ? <MarkDialog mark={markDialog.mark} open onOpenChange={(open) => (open ? undefined : setMarkDialog(null))} /> : null}
      {labelDialog ? <LabelDialog label={labelDialog.label} open onOpenChange={(open) => (open ? undefined : setLabelDialog(null))} /> : null}
    </div>
  );
}

