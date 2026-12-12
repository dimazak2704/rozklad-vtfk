import { zodResolver } from '@hookform/resolvers/zod';
import { useId, useMemo, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useSaveExcuse, type CuratorExcuseDto, type CuratorStudent, type ExcuseKind } from '@/api/curator';
import { EXCUSE_FIELD_ALIASES } from '@/api/curator-wire';
import { isApiError, STALE_DATA_MESSAGE } from '@/api/errors';
import type { IsoDate, SemesterRef, Uuid } from '@/api/types';
import { DateInput } from '@/components/calendar/DateInput';
import { applyServerErrors } from '@/components/catalog/forms';
import { FormAlert, FormDialog } from '@/components/catalog/FormParts';
import { Field, notify, Select, Textarea } from '@/components/ui';
import { countLabel } from '@/lib/labels';
import { EXCUSE_KINDS, EXCUSE_NOTE_MAX, excuseDefaults, excuseRequest, excuseSchema, type ExcuseFormValues } from './excuse-schema';
import { EXCUSE_KIND_LABEL, HOUR_FORMS } from './labels';

export interface ExcuseDialogProps {
  groupId: Uuid;
  semester: SemesterRef;
  /** Студенти групи для вибору (нова довідка без наперед обраного студента). */
  students: readonly CuratorStudent[];
  /** Наявна довідка — режим зміни; null — нова. */
  excuse: CuratorExcuseDto | null;
  /** Нова довідка для цього студента (з картки студента): вибору студента немає. */
  studentId?: Uuid | null;
  /** Перша дата нової довідки (день пропуску, з якого її відкрили). */
  date?: IsoDate | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const FIELDS = ['studentId', 'dateFrom', 'dateTo', 'kind', 'note'] as const;
const KIND_OPTIONS = EXCUSE_KINDS.map((kind) => ({ value: kind, label: EXCUSE_KIND_LABEL[kind] }));

/**
 * Довідка: студент, дні й вид, примітка для себе. Пропуски студента в ці дні стають поважними (DEC-14), і після
 * збереження години в огляді й матриці оновлюються. Застаріла версія (довідку змінив інший куратор чи адміністратор)
 * — пояснення у формі; перетин з іншою довідкою — відмова сервера словами.
 */
export function ExcuseDialog({ groupId, semester, students, excuse, studentId = null, date = null, open, onOpenChange }: ExcuseDialogProps) {
  const formId = useId();
  const save = useSaveExcuse(groupId);
  const [formError, setFormError] = useState<string | null>(null);
  const schema = useMemo(() => excuseSchema(semester), [semester]);
  const form = useForm<ExcuseFormValues>({
    resolver: zodResolver(schema),
    defaultValues: excuseDefaults(excuse, studentId, date),
  });
  const { errors, isDirty } = form.formState;
  const fixedStudent = excuse?.student ?? (studentId ? students.find((s) => s.id === studentId) : undefined);
  const studentOptions = useMemo(() => students.map((s) => ({ value: s.id, label: s.fullName })), [students]);

  const submit = form.handleSubmit(async (values) => {
    setFormError(null);
    const { studentId: chosen, ...update } = excuseRequest(values);
    try {
      const saved = excuse
        ? await save.mutateAsync({ id: excuse.id, version: excuse.version, body: update })
        : await save.mutateAsync({ body: { studentId: chosen, ...update } });
      notify.success(
        saved.hoursCovered > 0
          ? `Довідку збережено: ${countLabel(saved.hoursCovered, HOUR_FORMS)} тепер поважні`
          : 'Довідку збережено',
      );
      form.reset(values);
      onOpenChange(false);
    } catch (error) {
      if (isApiError(error) && error.status === 409) setFormError(STALE_DATA_MESSAGE);
      else setFormError(applyServerErrors(error, form.setError, FIELDS, EXCUSE_FIELD_ALIASES));
    }
  });

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={excuse ? 'Змінити довідку' : 'Нова довідка'}
      description={fixedStudent ? fixedStudent.fullName : undefined}
      formId={formId}
      submitLabel="Зберегти"
      pending={save.isPending}
      dirty={isDirty}
      size="sm"
    >
      <form id={formId} noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-4">
        <FormAlert message={formError} />
        {fixedStudent ? null : (
          <Field label="Студент" error={errors.studentId?.message} required>
            <Controller
              control={form.control}
              name="studentId"
              render={({ field }) => (
                <Select value={field.value || null} onValueChange={field.onChange} options={studentOptions} placeholder="Оберіть студента" name={field.name} />
              )}
            />
          </Field>
        )}
        <div className="grid grid-cols-1 gap-4 min-[420px]:grid-cols-2">
          <Field label="З" error={errors.dateFrom?.message} required>
            <Controller
              control={form.control}
              name="dateFrom"
              render={({ field }) => (
                <DateInput
                  value={field.value}
                  onChange={(value) => {
                    field.onChange(value);
                    // одноденна довідка — найчастіша: кінець іде за початком, поки його не змінили
                    if (!form.getFieldState('dateTo').isDirty) form.setValue('dateTo', value);
                  }}
                  onBlur={field.onBlur}
                  min={semester.startsOn}
                  max={semester.endsOn}
                  name={field.name}
                  ref={field.ref}
                />
              )}
            />
          </Field>
          <Field label="По" error={errors.dateTo?.message} required>
            <Controller
              control={form.control}
              name="dateTo"
              render={({ field }) => (
                <DateInput
                  value={field.value}
                  onChange={(value) => form.setValue('dateTo', value, { shouldDirty: true, shouldValidate: form.formState.isSubmitted })}
                  onBlur={field.onBlur}
                  min={semester.startsOn}
                  max={semester.endsOn}
                  name={field.name}
                  ref={field.ref}
                />
              )}
            />
          </Field>
        </div>
        <Field label="Вид" error={errors.kind?.message} required>
          <Controller
            control={form.control}
            name="kind"
            render={({ field }) => (
              <Select<ExcuseKind> value={field.value} onValueChange={field.onChange} options={KIND_OPTIONS} name={field.name} />
            )}
          />
        </Field>
        <Field label="Примітка" hint="Бачите лише ви й адміністратор." error={errors.note?.message}>
          <Textarea rows={2} maxLength={EXCUSE_NOTE_MAX} {...form.register('note')} />
        </Field>
      </form>
    </FormDialog>
  );
}
