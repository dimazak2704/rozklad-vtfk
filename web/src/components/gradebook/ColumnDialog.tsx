import { zodResolver } from '@hookform/resolvers/zod';
import { useId, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';
import { useSaveGradebookColumn } from '@/api/gradebook';
import type { GradebookColumnDto, GradebookColumnRequest, GradebookDto, IsoDate } from '@/api/types';
import { DateInput } from '@/components/calendar/DateInput';
import { applyServerErrors } from '@/components/catalog/forms';
import { FormAlert, FormDialog } from '@/components/catalog/FormParts';
import { Checkbox, Field, Input, Select } from '@/components/ui';
import { isIsoDate } from '@/lib/date';
import { COLUMN_KIND_LABEL } from './grid-model';

/**
 * Власні стовпці кроку W4 і стовпець екзамену (його бере формула «Семестр і екзамен», 3-1b); КП і підсумкову
 * семестру створює core сам.
 */
const CUSTOM_COLUMN_KINDS = ['MODULE', 'CONTROL', 'LAB', 'COURSE_PROJECT', 'EXAM', 'OTHER'] as const;
type CustomKind = (typeof CUSTOM_COLUMN_KINDS)[number];
const isCustomKind = (kind: string): kind is CustomKind => (CUSTOM_COLUMN_KINDS as readonly string[]).includes(kind);

const schema = z.object({
  kind: z.enum(CUSTOM_COLUMN_KINDS, { error: 'Оберіть вид стовпця' }),
  title: z.string().trim().min(1, 'Обовʼязкове поле').max(60, 'Не більше 60 символів'),
  shortTitle: z.string().trim().max(8, 'Не більше 8 символів'),
  date: z.string().refine((value) => isIsoDate(value), 'Дата у форматі дд.мм.рррр'),
  subgroup: z.string(),
  labelId: z.string(),
  countsInAverage: z.boolean(),
});
type Values = z.infer<typeof schema>;

interface ColumnDialogProps {
  gradebook: GradebookDto;
  /** null — новий стовпець. */
  column: GradebookColumnDto | null;
  /** Дата нового стовпця: біля стовпця у фокусі. */
  defaultDate: IsoDate;
  /** Причина адміністратора (`writeNeedsReason`): сторінка питає її до відкриття діалогу. */
  reason?: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: (column: GradebookColumnDto) => void;
}

/** Власний стовпець журналу: модуль, контрольна, лабораторна, курсовий проєкт чи інший; стоїть після пар свого дня. */
export function ColumnDialog({ gradebook, column, defaultDate, reason = null, open, onOpenChange, onSaved }: ColumnDialogProps) {
  const formId = useId();
  const save = useSaveGradebookColumn(gradebook.gradebook.id);
  const [formError, setFormError] = useState<string | null>(null);
  const summary = gradebook.gradebook;
  const columnLabels = gradebook.labels.filter((label) => label.target === 'COLUMN' && ((label.active && !label.foreign) || label.id === column?.labelId));
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      kind: column && isCustomKind(column.kind) ? column.kind : 'MODULE',
      title: column?.title ?? '',
      shortTitle: column?.shortTitle ?? '',
      date: column?.date ?? defaultDate,
      subgroup: String(column?.subgroupNumber ?? 0),
      labelId: column?.labelId ?? '',
      countsInAverage: column?.countsInAverage ?? true,
    },
  });
  const { errors, isDirty } = form.formState;

  const submit = form.handleSubmit(async (values) => {
    setFormError(null);
    const body: GradebookColumnRequest = {
      kind: values.kind,
      title: values.title.trim(),
      shortTitle: values.shortTitle.trim() || null,
      date: values.date,
      subgroupNumber: Number(values.subgroup),
      labelId: values.labelId || null,
      countsInAverage: values.countsInAverage,
      ...(column ? { version: column.version } : {}),
      ...(gradebook.writeNeedsReason ? { reason } : {}),
    };
    try {
      const saved = await save.mutateAsync({ columnId: column?.id ?? null, body });
      onSaved?.(saved);
      onOpenChange(false);
    } catch (error) {
      setFormError(applyServerErrors(error, form.setError, ['kind', 'title', 'shortTitle', 'date', 'labelId'], { subgroupNumber: 'subgroup' }));
    }
  });

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={column ? `Стовпець «${column.title ?? ''}»` : 'Новий стовпець'}
      description="Власний стовпець стоїть після пар свого дня. Стовпці пар створює розклад."
      formId={formId}
      submitLabel={column ? 'Зберегти' : 'Додати стовпець'}
      pending={save.isPending}
      dirty={isDirty}
      size="sm"
    >
      <form id={formId} noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-4">
        <FormAlert message={formError} />
        <Field
          label="Вид"
          required
          error={errors.kind?.message}
          hint={column ? 'Вид не змінюється: для іншого виду створіть новий стовпець.' : undefined}
          disabled={column !== null}
        >
          <Controller
            control={form.control}
            name="kind"
            render={({ field }) => (
              <Select<CustomKind>
                value={field.value}
                onValueChange={field.onChange}
                disabled={column !== null}
                options={CUSTOM_COLUMN_KINDS.map((kind) => ({ value: kind, label: COLUMN_KIND_LABEL[kind] }))}
              />
            )}
          />
        </Field>
        <Field label="Назва" required error={errors.title?.message}>
          <Input {...form.register('title')} placeholder="Модуль 1" autoFocus />
        </Field>
        <Field label="Коротко в шапці" hint="До 8 символів, наприклад «М1»" error={errors.shortTitle?.message}>
          <Input {...form.register('shortTitle')} />
        </Field>
        <Field label="Дата" required error={errors.date?.message}>
          <Controller
            control={form.control}
            name="date"
            render={({ field }) => <DateInput value={field.value} onChange={field.onChange} onBlur={field.onBlur} />}
          />
        </Field>
        {summary.split && summary.subgroups.length > 0 ? (
          <Field label="Для кого" error={errors.subgroup?.message}>
            <Controller
              control={form.control}
              name="subgroup"
              render={({ field }) => (
                <Select
                  value={field.value}
                  onValueChange={field.onChange}
                  options={[{ value: '0', label: 'Уся група' }, ...summary.subgroups.map((n) => ({ value: String(n), label: `Підгрупа ${n}` }))]}
                />
              )}
            />
          </Field>
        ) : null}
        {columnLabels.length > 0 ? (
          <Field label="Мітка стовпця" error={errors.labelId?.message}>
            <Controller
              control={form.control}
              name="labelId"
              render={({ field }) => (
                <Select
                  value={field.value}
                  onValueChange={field.onChange}
                  options={[{ value: '', label: 'Без мітки' }, ...columnLabels.map((label) => ({ value: label.id, label: label.name, description: label.meaning }))]}
                />
              )}
            />
          </Field>
        ) : null}
        <Controller
          control={form.control}
          name="countsInAverage"
          render={({ field }) => (
            <Checkbox
              label="Рахувати в середньому"
              description="Оцінки стовпця входять у середній бал контрольного періоду."
              checked={field.value}
              onCheckedChange={(checked) => field.onChange(checked === true)}
            />
          )}
        />
      </form>
    </FormDialog>
  );
}
