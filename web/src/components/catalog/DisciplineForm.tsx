import { zodResolver } from '@hookform/resolvers/zod';
import { useId, useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { z } from 'zod';
import { useSaveCatalogItem, type CatalogDiscipline, type DisciplineRequest } from '@/api/catalog';
import { Checkbox, Field, Input } from '@/components/ui';
import { AliasEditor } from './AliasEditor';
import { DisciplineColorField } from './DisciplineColorField';
import { HEX_COLOR_ERROR, HEX_COLOR_RE } from './discipline-palette';
import { applyServerErrors } from './forms';
import { FormAlert, FormDialog } from './FormParts';
import { useAddDraft } from './useAddDraft';
import { useCatalogJournal } from './useCatalogJournal';
import { useFormError } from './useFormError';

const disciplineSchema = z.object({
  shortName: z.string().trim().min(1, 'Вкажіть скорочення, як у розкладі: «СТП»').max(64, 'Не довше за 64 символи'),
  name: z.string().trim().min(1, 'Вкажіть повну назву дисципліни').max(300, 'Не довше за 300 символів'),
  color: z.string().regex(HEX_COLOR_RE, HEX_COLOR_ERROR).nullable(),
  needsReview: z.boolean(),
  active: z.boolean(),
});

type DisciplineValues = z.infer<typeof disciplineSchema>;

const FIELDS = ['shortName', 'name', 'color', 'needsReview', 'active'] as const;

interface DisciplineFormDialogProps {
  discipline: CatalogDiscipline | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Дисципліна: скорочення з розкладу, повна назва, колір лінії з попереднім переглядом, псевдоніми. */
export function DisciplineFormDialog({ discipline, open, onOpenChange }: DisciplineFormDialogProps) {
  const formId = useId();
  const save = useSaveCatalogItem('disciplines');
  const journal = useCatalogJournal('disciplines');
  const [defaults] = useState<DisciplineValues>(() => ({
    shortName: discipline?.shortName ?? '',
    name: discipline?.name ?? '',
    color: discipline?.color ?? null,
    needsReview: discipline?.needsReview ?? false,
    active: discipline?.active ?? true,
  }));
  const form = useForm<DisciplineValues>({ resolver: zodResolver(disciplineSchema), defaultValues: defaults });
  const [formError, setFormError] = useFormError(form);
  const { errors, isDirty, isSubmitting } = form.formState;
  const draft = useAddDraft();
  const [shortName, name] = useWatch({ control: form.control, name: ['shortName', 'name'] });

  const toBody = (values: DisciplineValues): DisciplineRequest => ({ ...values, shortName: values.shortName.trim(), name: values.name.trim(), version: discipline?.version });

  const submit = form.handleSubmit(async (values) => {
    setFormError(null);
    const added = await draft.commit();
    if (added === 'invalid') return;
    // решта форми без змін: додане вже збережено, «Змін немає» було б неправдою
    if (added === 'saved' && !isDirty) {
      onOpenChange(false);
      return;
    }
    try {
      const body = toBody(values);
      const before = discipline ? toBody(defaults) : null;
      if (journal.skipUnchanged(before, body, () => onOpenChange(false))) return;
      const saved = await save.mutateAsync({ id: discipline?.id, body });
      journal.saved({
        before,
        after: body,
        saved,
        label: discipline ? `Змінено дисципліну ${saved.shortName}` : `Додано дисципліну ${saved.shortName}`,
      });
      onOpenChange(false);
    } catch (error) {
      setFormError(applyServerErrors(error, form.setError, FIELDS));
    }
  });

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={discipline ? discipline.shortName : 'Нова дисципліна'}
      description={discipline ? discipline.name : undefined}
      formId={formId}
      submitLabel={discipline ? 'Зберегти' : 'Додати дисципліну'}
      pending={isSubmitting}
      dirty={isDirty || draft.hasDraft}
      size="xl"
    >
      <form id={formId} noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-4">
        <FormAlert message={formError} />
        <div className="grid gap-4 sm:grid-cols-[12rem_minmax(0,1fr)]">
          <Field label="Скорочення" required error={errors.shortName?.message} hint="Як у розкладі">
            <Input {...form.register('shortName')} autoComplete="off" spellCheck={false} autoFocus={!discipline} />
          </Field>
          <Field label="Повна назва" required error={errors.name?.message}>
            <Input {...form.register('name')} autoComplete="off" />
          </Field>
        </div>
        <Controller
          control={form.control}
          name="color"
          render={({ field }) => (
            <DisciplineColorField
              value={field.value}
              onChange={(value) => field.onChange(value)}
              inputRef={field.ref}
              disciplineId={discipline?.id ?? null}
              shortName={shortName}
              name={name}
              error={errors.color?.message}
            />
          )}
        />
        <div className="flex flex-col gap-3 sm:flex-row sm:gap-8">
          <Controller
            control={form.control}
            name="needsReview"
            render={({ field }) => (
              <Checkbox
                checked={field.value}
                onCheckedChange={(checked) => field.onChange(checked === true)}
                label="Назву треба перевірити"
                description="Імпорт ставить цю позначку, якщо розшифровка скорочення невідома."
              />
            )}
          />
          <Controller
            control={form.control}
            name="active"
            render={({ field }) => (
              <Checkbox
                checked={field.value}
                onCheckedChange={(checked) => field.onChange(checked === true)}
                label="Дисципліна викладається"
                description="Неактивну не пропонують у навантаженні й замінах."
              />
            )}
          />
        </div>
      </form>
      {discipline ? (
        <div className="mt-4">
          <AliasEditor {...draft.editorProps} owner="disciplines" ownerId={discipline.id} ownerLabel={discipline.shortName} example="Укр.мова." />
        </div>
      ) : null}
    </FormDialog>
  );
}
