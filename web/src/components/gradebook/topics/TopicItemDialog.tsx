import { zodResolver } from '@hookform/resolvers/zod';
import { useId } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { z } from 'zod';
import { TOPIC_LIMITS, type TopicKind } from '@/api/topics';
import { FormDialog } from '@/components/catalog/FormParts';
import { Field, Input, NumberInput, Select, Textarea } from '@/components/ui';
import { pairsFor, pairsLabel, TOPIC_KIND_LABEL, TOPIC_KINDS, type DraftTopic, type TopicFields } from './topic-model';

const schema = z.object({
  title: z.string().trim().min(1, 'Вкажіть назву теми').max(TOPIC_LIMITS.titleMax, `Не більше ${TOPIC_LIMITS.titleMax} символів`),
  section: z.string().trim().max(TOPIC_LIMITS.sectionMax, `Не більше ${TOPIC_LIMITS.sectionMax} символів`),
  kind: z.enum(TOPIC_KINDS as [TopicKind, ...TopicKind[]], { error: 'Оберіть вид занять' }),
  hours: z
    .number({ error: 'Вкажіть години' })
    .int('Ціле число годин')
    .min(TOPIC_LIMITS.hoursMin, `Від ${TOPIC_LIMITS.hoursMin} до ${TOPIC_LIMITS.hoursMax} годин`)
    .max(TOPIC_LIMITS.hoursMax, `Від ${TOPIC_LIMITS.hoursMin} до ${TOPIC_LIMITS.hoursMax} годин`),
});
type Values = z.infer<typeof schema>;

export interface TopicItemDialogProps {
  /** null — нова тема. */
  topic: DraftTopic | null;
  /** Розділ нової теми: як у останньої теми плану (теми зазвичай додають у кінець розділу). */
  defaultSection: string | null;
  hoursPerPair: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (fields: TopicFields) => void;
}

/**
 * Тема плану: назва, розділ, вид занять, години. Змінює лише чернетку сторінки — на сервер план іде одним
 * «Зберегти план», тож тут немає ні версії, ні помилок сервера.
 */
export function TopicItemDialog({ topic, defaultSection, hoursPerPair, open, onOpenChange, onSubmit }: TopicItemDialogProps) {
  const formId = useId();
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      title: topic?.title ?? '',
      section: topic?.section ?? defaultSection ?? '',
      kind: topic?.kind ?? 'LECTURE',
      hours: topic?.hours ?? Math.max(1, hoursPerPair),
    },
  });
  const { errors, isDirty } = form.formState;
  const hours = useWatch({ control: form.control, name: 'hours' });

  const submit = form.handleSubmit((values) => {
    onSubmit({ title: values.title, section: values.section || null, kind: values.kind, hours: values.hours });
    onOpenChange(false);
  });

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={topic ? 'Змінити тему' : 'Нова тема'}
      formId={formId}
      submitLabel={topic ? 'Готово' : 'Додати тему'}
      pending={false}
      dirty={isDirty}
      size="sm"
    >
      <form id={formId} noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-4">
        <Field label="Назва" required error={errors.title?.message}>
          <Textarea {...form.register('title')} rows={2} autoFocus placeholder="Архітектурні рішення" />
        </Field>
        <Field label="Розділ" error={errors.section?.message}>
          <Input {...form.register('section')} placeholder="Розділ 2. Проєктування" />
        </Field>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Вид занять" required error={errors.kind?.message}>
            <Controller
              control={form.control}
              name="kind"
              render={({ field }) => (
                <Select<TopicKind> value={field.value} onValueChange={field.onChange} options={TOPIC_KINDS.map((kind) => ({ value: kind, label: TOPIC_KIND_LABEL[kind] }))} />
              )}
            />
          </Field>
          <Field
            label="Години"
            required
            error={errors.hours?.message}
            hint={Number.isInteger(hours) && hours > 0 ? `Це ${pairsLabel(pairsFor(hours, hoursPerPair))}` : undefined}
          >
            <Controller
              control={form.control}
              name="hours"
              render={({ field }) => (
                <NumberInput
                  value={Number.isFinite(field.value) ? field.value : null}
                  onValueChange={(value) => field.onChange(value ?? Number.NaN)}
                  min={TOPIC_LIMITS.hoursMin}
                  max={TOPIC_LIMITS.hoursMax}
                  step={Math.max(1, hoursPerPair)}
                  decrementLabel="Менше годин"
                  incrementLabel="Більше годин"
                />
              )}
            />
          </Field>
        </div>
      </form>
    </FormDialog>
  );
}
