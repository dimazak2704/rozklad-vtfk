import { zodResolver } from '@hookform/resolvers/zod';
import { useId, useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { z } from 'zod';
import { useSaveMyLabel, useSaveMyMark } from '@/api/gradebook';
import type { GradebookColorToken, GradebookLabelDto, GradebookLabelTarget, GradebookMarkDto, MarkAverageMode } from '@/api/types';
import { applyServerErrors } from '@/components/catalog/forms';
import { FormAlert, FormDialog } from '@/components/catalog/FormParts';
import { Checkbox, Field, Input, NumberInput, RadioGroup } from '@/components/ui';
import { cn } from '@/lib/cn';
import { AVERAGE_MODE_TEXT, COLOR_TOKENS, COLOR_TOKEN_TEXT, LABEL_TARGET_TEXT } from './dictionary-labels';
import { tokenText } from './grid-model';

const colorSchema = z.enum(['neutral', 'accent', 'change', 'cancel', 'add', 'room', 'danger']);

/** Колір довідника: тон дизайн-системи, а не hex (§3) — кружечок і назва словами. */
function ColorPicker({ value, onChange }: { value: GradebookColorToken; onChange: (value: GradebookColorToken) => void }) {
  return (
    <RadioGroup<GradebookColorToken>
      legend="Колір у журналі"
      orientation="horizontal"
      value={value}
      onValueChange={onChange}
      options={COLOR_TOKENS.map((token) => ({
        value: token,
        label: (
          <span className="flex items-center gap-1.5">
            <span aria-hidden="true" className={cn('size-2.5 rounded-full bg-current', tokenText(token))} />
            {COLOR_TOKEN_TEXT[token]}
          </span>
        ),
      }))}
    />
  );
}

// ───────────────────────── Позначка ─────────────────────────

const markSchema = z
  .object({
    code: z.string().trim().min(1, 'Обовʼязкове поле').max(8, 'Не більше 8 символів').regex(/^\S+$/u, 'Код без пробілів'),
    meaning: z.string().trim().min(1, 'Обовʼязкове поле').max(200, 'Не більше 200 символів'),
    absence: z.boolean(),
    absenceHours: z.number().int().min(1, 'Від 1 до 8 годин').max(8, 'Від 1 до 8 годин').nullable(),
    excused: z.boolean(),
    averageMode: z.enum(['IGNORE', 'ZERO', 'VALUE']),
    numericValue: z.number().min(0, 'Від 0 до 12').max(12, 'Від 0 до 12').nullable(),
    colorToken: colorSchema,
    active: z.boolean(),
  })
  .superRefine((values, context) => {
    if (values.averageMode === 'VALUE' && values.numericValue === null) {
      context.addIssue({ code: 'custom', path: ['numericValue'], message: 'Вкажіть число від 0 до 12' });
    }
  });
type MarkValues = z.infer<typeof markSchema>;

interface MarkDialogProps {
  mark: GradebookMarkDto | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Власна позначка викладача: код, що вона означає, чи це пропуск (і скільки годин), як рахується в середньому.
 * Код не може повторювати позначку коледжу чи мою власну, «Н» і «н» — те саме (§11.6); це перевіряє сервер.
 */
export function MarkDialog({ mark, open, onOpenChange }: MarkDialogProps) {
  const formId = useId();
  const save = useSaveMyMark();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<MarkValues>({
    resolver: zodResolver(markSchema),
    defaultValues: {
      code: mark?.code ?? '',
      meaning: mark?.meaning ?? '',
      absence: mark?.absence ?? false,
      absenceHours: mark?.absenceHours ?? null,
      excused: mark?.excused ?? false,
      averageMode: mark?.averageMode ?? 'IGNORE',
      numericValue: mark?.numericValue ?? null,
      colorToken: mark?.colorToken ?? 'neutral',
      active: mark?.active ?? true,
    },
  });
  const { errors, isDirty } = form.formState;
  const [absence, mode] = useWatch({ control: form.control, name: ['absence', 'averageMode'] });

  const submit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      await save.mutateAsync({
        id: mark?.id ?? null,
        body: {
          code: values.code.trim(),
          meaning: values.meaning.trim(),
          absence: values.absence,
          absenceHours: values.absence ? values.absenceHours : null,
          // поважна причина — лише в пропуску (core інакше відмовить на полі `excused`)
          excused: values.absence && values.excused,
          averageMode: values.averageMode,
          numericValue: values.averageMode === 'VALUE' ? values.numericValue : null,
          colorToken: values.colorToken,
          active: values.active,
          ...(mark ? { version: mark.version, position: mark.position } : {}),
        },
      });
      onOpenChange(false);
    } catch (error) {
      setFormError(applyServerErrors(error, form.setError, ['code', 'meaning', 'absenceHours', 'excused', 'numericValue', 'colorToken']));
    }
  });

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={mark ? `Позначка «${mark.code}»` : 'Нова позначка'}
      formId={formId}
      submitLabel={mark ? 'Зберегти' : 'Додати позначку'}
      pending={save.isPending}
      dirty={isDirty}
      size="sm"
    >
      <form id={formId} noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-4">
        <FormAlert message={formError} />
        <Field label="Код" required hint="Що пишете в клітинці: до 8 символів без пробілів" error={errors.code?.message}>
          <Input {...form.register('code')} autoFocus className="max-w-32" />
        </Field>
        <Field label="Що означає" required hint="Це бачать у легенді журналу" error={errors.meaning?.message}>
          <Input {...form.register('meaning')} placeholder="Допущено до захисту" />
        </Field>
        <Controller
          control={form.control}
          name="absence"
          render={({ field }) => (
            <Checkbox
              label="Це пропуск"
              description="Рахується в години пропусків студента."
              checked={field.value}
              onCheckedChange={(checked) => field.onChange(checked === true)}
            />
          )}
        />
        {absence ? (
          <Field label="Годин пропуску" hint="Порожньо — скільки триває пара" error={errors.absenceHours?.message}>
            <Controller
              control={form.control}
              name="absenceHours"
              render={({ field }) => <NumberInput value={field.value} onValueChange={field.onChange} min={1} max={8} precision={0} className="max-w-32" />}
            />
          </Field>
        ) : null}
        {absence ? (
          <Controller
            control={form.control}
            name="excused"
            render={({ field }) => (
              <Checkbox
                label="Поважна причина"
                description={errors.excused?.message ?? 'Такі години куратор і студент бачать окремо від пропусків без причини.'}
                checked={field.value}
                onCheckedChange={(checked) => field.onChange(checked === true)}
              />
            )}
          />
        ) : null}
        <Controller
          control={form.control}
          name="averageMode"
          render={({ field }) => (
            <RadioGroup<MarkAverageMode>
              legend="У середньому балі"
              value={field.value}
              onValueChange={field.onChange}
              options={(['IGNORE', 'ZERO', 'VALUE'] as const).map((value) => ({ value, label: AVERAGE_MODE_TEXT[value] }))}
            />
          )}
        />
        {mode === 'VALUE' ? (
          <Field label="Число в середньому" required error={errors.numericValue?.message}>
            <Controller
              control={form.control}
              name="numericValue"
              render={({ field }) => <NumberInput value={field.value} onValueChange={field.onChange} min={0} max={12} precision={1} className="max-w-32" />}
            />
          </Field>
        ) : null}
        <Controller control={form.control} name="colorToken" render={({ field }) => <ColorPicker value={field.value} onChange={field.onChange} />} />
        <Controller
          control={form.control}
          name="active"
          render={({ field }) => (
            <Checkbox
              label="Увімкнена"
              description="Вимкнену позначку не підказує журнал, але вже поставлені лишаються."
              checked={field.value}
              onCheckedChange={(checked) => field.onChange(checked === true)}
            />
          )}
        />
      </form>
    </FormDialog>
  );
}

// ───────────────────────── Мітка ─────────────────────────

const labelSchema = z.object({
  target: z.enum(['STUDENT', 'CELL', 'COLUMN']),
  name: z.string().trim().min(1, 'Обовʼязкове поле').max(60, 'Не більше 60 символів'),
  meaning: z.string().trim().min(1, 'Обовʼязкове поле: це легенда журналу').max(300, 'Не більше 300 символів'),
  colorToken: colorSchema,
  visibleToStudent: z.boolean(),
  active: z.boolean(),
});
type LabelValues = z.infer<typeof labelSchema>;

interface LabelDialogProps {
  label: GradebookLabelDto | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Власна мітка: що позначає (студента, клітинку, стовпець), назва, значення для легенди й колір. */
export function LabelDialog({ label, open, onOpenChange }: LabelDialogProps) {
  const formId = useId();
  const save = useSaveMyLabel();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<LabelValues>({
    resolver: zodResolver(labelSchema),
    defaultValues: {
      target: label?.target ?? 'CELL',
      name: label?.name ?? '',
      meaning: label?.meaning ?? '',
      colorToken: label?.colorToken ?? 'accent',
      visibleToStudent: label?.visibleToStudent ?? false,
      active: label?.active ?? true,
    },
  });
  const { errors, isDirty } = form.formState;

  const submit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      await save.mutateAsync({
        id: label?.id ?? null,
        body: {
          target: values.target,
          name: values.name.trim(),
          meaning: values.meaning.trim(),
          colorToken: values.colorToken,
          visibleToStudent: values.visibleToStudent,
          active: values.active,
          ...(label ? { version: label.version, position: label.position } : {}),
        },
      });
      onOpenChange(false);
    } catch (error) {
      setFormError(applyServerErrors(error, form.setError, ['target', 'name', 'meaning', 'colorToken']));
    }
  });

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={label ? `Мітка «${label.name}»` : 'Нова мітка'}
      formId={formId}
      submitLabel={label ? 'Зберегти' : 'Додати мітку'}
      pending={save.isPending}
      dirty={isDirty}
      size="sm"
    >
      <form id={formId} noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-4">
        <FormAlert message={formError} />
        <Controller
          control={form.control}
          name="target"
          render={({ field }) => (
            <RadioGroup<GradebookLabelTarget>
              legend="Що позначає"
              value={field.value}
              onValueChange={field.onChange}
              options={(['CELL', 'STUDENT', 'COLUMN'] as const).map((value) => ({ value, label: LABEL_TARGET_TEXT[value] }))}
            />
          )}
        />
        <Field label="Назва" required error={errors.name?.message}>
          <Input {...form.register('name')} autoFocus placeholder="Відпрацьовано" />
        </Field>
        <Field label="Що означає" required hint="Це бачать у легенді журналу" error={errors.meaning?.message}>
          <Input {...form.register('meaning')} placeholder="Пропуск відпрацьовано" />
        </Field>
        <Controller control={form.control} name="colorToken" render={({ field }) => <ColorPicker value={field.value} onChange={field.onChange} />} />
        <Controller
          control={form.control}
          name="visibleToStudent"
          render={({ field }) => (
            <Checkbox
              label="Видно студенту"
              description="Студент побачить мітку і її значення у «Моїх оцінках». Інакше мітка лише для викладачів."
              checked={field.value}
              onCheckedChange={(checked) => field.onChange(checked === true)}
            />
          )}
        />
        <Controller
          control={form.control}
          name="active"
          render={({ field }) => (
            <Checkbox
              label="Увімкнена"
              description="Вимкнену мітку не пропонує меню міток, але вже поставлені лишаються."
              checked={field.value}
              onCheckedChange={(checked) => field.onChange(checked === true)}
            />
          )}
        />
      </form>
    </FormDialog>
  );
}
