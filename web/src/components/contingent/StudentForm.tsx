import { zodResolver } from '@hookform/resolvers/zod';
import { useId, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';
import { api } from '@/api/client';
import { useCatalogOptions } from '@/api/catalog';
import { useCreateGroupStudent, useDeleteStudent, useSaveStudent } from '@/api/contingent';
import { qk } from '@/api/queryKeys';
import type { StudentDetailDto, StudentDto, StudentFunding, Uuid } from '@/api/types';
import { DateInput } from '@/components/calendar/DateInput';
import { applyServerErrors, blankToNull } from '@/components/catalog/forms';
import { FormAlert, FormDialog } from '@/components/catalog/FormParts';
import { Checkbox, Combobox, Field, Input, Select, Textarea } from '@/components/ui';
import { isIsoDate, todayInKyiv } from '@/lib/date';
import { track } from '@/lib/undo/actions';
import { skipUnchanged, trackSavedRecord } from '@/lib/undo/records';
import { FUNDING_LABEL, FUNDINGS, studentRequest, type StudentBody } from './labels';

const NO_FUNDING = 'none';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const studentSchema = z.object({
  lastName: z.string().trim().min(1, 'Вкажіть прізвище').max(100, 'Не довше за 100 символів'),
  firstName: z.string().trim().min(1, 'Вкажіть імʼя').max(100, 'Не довше за 100 символів'),
  middleName: z.string().trim().max(100, 'Не довше за 100 символів'),
  recordBookNo: z.string().trim().max(32, 'Не довше за 32 символи'),
  email: z
    .string()
    .trim()
    .max(254, 'Не довше за 254 символи')
    .refine((value) => value === '' || EMAIL_RE.test(value), 'Адреса має вигляд name@example.com'),
  note: z.string().trim().max(500, 'Не довше за 500 символів'),
  needsReview: z.boolean(),
  // лише для нового студента: куди й з якої дати зарахувати
  groupId: z.string().nullable(),
  enrolledOn: z.string(),
  funding: z.string(),
  orderRef: z.string().trim().max(100, 'Не довше за 100 символів'),
});

type StudentValues = z.infer<typeof studentSchema>;
const FIELDS = ['lastName', 'firstName', 'middleName', 'recordBookNo', 'email', 'note', 'needsReview', 'groupId', 'enrolledOn', 'funding', 'orderRef'] as const;

interface StudentFormDialogProps {
  /** null — новий студент, одразу в групі. */
  student: StudentDto | null;
  /** Група за замовчуванням для нового студента (вибрана на сторінці). */
  defaultGroupId?: Uuid | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Новий студент збережений: сторінка відкриває його картку. */
  onCreated?: (detail: StudentDetailDto) => void;
}

/**
 * Дані студента: ПІБ, залікова, e-mail, примітка. Новий студент одразу зараховується в групу з дати —
 * без групи його не видно в жодному списку. Зміни групи потім — дії в картці («Перевести», «Академвідпустка»).
 */
export function StudentFormDialog({ student, defaultGroupId, open, onOpenChange, onCreated }: StudentFormDialogProps) {
  const formId = useId();
  const save = useSaveStudent();
  const remove = useDeleteStudent();
  const [groupId, setGroupId] = useState<Uuid | null>(defaultGroupId ?? null);
  const createInGroup = useCreateGroupStudent(groupId ?? '');
  const groups = useCatalogOptions('groups', {}, { enabled: student === null });
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<StudentValues>({
    resolver: zodResolver(studentSchema),
    defaultValues: {
      lastName: student?.lastName ?? '',
      firstName: student?.firstName ?? '',
      middleName: student?.middleName ?? '',
      recordBookNo: student?.recordBookNo ?? '',
      email: student?.email ?? '',
      note: student?.note ?? '',
      needsReview: student?.needsReview ?? false,
      groupId: defaultGroupId ?? null,
      enrolledOn: todayInKyiv(),
      funding: NO_FUNDING,
      orderRef: '',
    },
  });
  const { errors, isDirty } = form.formState;

  const toBody = (data: StudentValues): StudentBody => ({
    lastName: data.lastName.trim(),
    firstName: data.firstName.trim(),
    middleName: blankToNull(data.middleName),
    recordBookNo: blankToNull(data.recordBookNo),
    email: blankToNull(data.email),
    needsReview: data.needsReview,
    note: blankToNull(data.note),
  });

  const create = async (data: StudentValues, body: StudentBody) => {
    let failed = false;
    if (!data.groupId) {
      form.setError('groupId', { type: 'required', message: 'Оберіть групу' });
      failed = true;
    }
    if (!isIsoDate(data.enrolledOn)) {
      form.setError('enrolledOn', { type: 'required', message: 'Дата у форматі дд.мм.рррр' });
      failed = true;
    }
    if (failed) return;
    const detail = await createInGroup.mutateAsync({
      ...body,
      enrolledOn: data.enrolledOn,
      funding: data.funding === NO_FUNDING ? null : (data.funding as StudentFunding),
      orderRef: blankToNull(data.orderRef),
    });
    const groupCode = detail.student.group?.code ?? detail.memberships[0]?.group.code ?? '';
    const ref = { id: detail.student.id };
    track({
      label: `Додано студента ${detail.student.shortName}${groupCode ? ` у ${groupCode}` : ''}`,
      invalidate: [qk.contingent.all],
      // щойно доданого прибираємо разом з історією; повернути — додати знову з тими самими даними
      undo: () => remove.mutateAsync(ref.id),
      redo: async () => {
        const again = await api.post<StudentDetailDto>(`/admin/groups/${data.groupId}/students`, {
          ...body,
          enrolledOn: data.enrolledOn,
          funding: data.funding === NO_FUNDING ? null : data.funding,
          orderRef: blankToNull(data.orderRef),
        });
        ref.id = again.student.id;
      },
    });
    onOpenChange(false);
    onCreated?.(detail);
  };

  const update = async (current: StudentDto, body: StudentBody) => {
    if (skipUnchanged(studentRequest(current), body, () => onOpenChange(false))) return;
    const detail = await save.mutateAsync({ id: current.id, body: { ...body, version: current.version } });
    trackSavedRecord<StudentBody>({
      kind: 'students',
      label: `Змінено дані студента ${detail.student.shortName}`,
      invalidate: [qk.contingent.all],
      before: studentRequest(current),
      after: body,
      saved: detail.student,
      create: async (next) => (await save.mutateAsync({ body: next })).student,
      update: async (id, next) => (await save.mutateAsync({ id, body: next })).student,
      remove: (id) => remove.mutateAsync(id),
    });
    onOpenChange(false);
  };

  const submit = form.handleSubmit(async (data) => {
    setFormError(null);
    try {
      const body = toBody(data);
      if (student) await update(student, body);
      else await create(data, body);
    } catch (error) {
      setFormError(applyServerErrors(error, form.setError, FIELDS));
    }
  });

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={student ? student.fullName : 'Новий студент'}
      description={student ? undefined : 'Студент одразу зʼявиться в списку групи з дати зарахування.'}
      formId={formId}
      submitLabel={student ? 'Зберегти' : 'Додати студента'}
      pending={save.isPending || createInGroup.isPending}
      dirty={isDirty}
      size="lg"
    >
      <form id={formId} noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-4">
        <FormAlert message={formError} />
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Прізвище" required error={errors.lastName?.message}>
            <Input {...form.register('lastName')} autoComplete="off" />
          </Field>
          <Field label="Імʼя" required error={errors.firstName?.message}>
            <Input {...form.register('firstName')} autoComplete="off" />
          </Field>
          <Field label="По батькові" error={errors.middleName?.message}>
            <Input {...form.register('middleName')} autoComplete="off" />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="№ залікової книжки" error={errors.recordBookNo?.message}>
            <Input {...form.register('recordBookNo')} autoComplete="off" spellCheck={false} />
          </Field>
          <Field label="E-mail" error={errors.email?.message} hint="Для входу студента згодом; можна лишити порожнім.">
            <Input {...form.register('email')} type="email" autoComplete="off" spellCheck={false} />
          </Field>
        </div>

        {student ? null : (
          <fieldset className="grid gap-4 border-t border-separator pt-4 sm:grid-cols-2">
            <legend className="sr-only">Зарахування</legend>
            <Field label="Група" required error={errors.groupId?.message}>
              <Controller
                control={form.control}
                name="groupId"
                render={({ field }) => (
                  <Combobox
                    value={field.value}
                    onValueChange={(value) => {
                      field.onChange(value);
                      setGroupId(value);
                    }}
                    options={(groups.items ?? []).map((g) => ({ value: g.id, label: g.code, description: `${g.course} курс` }))}
                    placeholder="Оберіть групу"
                    searchPlaceholder="Код: 4КІ1 або 4ki1"
                    loading={groups.isPending}
                  />
                )}
              />
            </Field>
            <Field label="Навчається з" required error={errors.enrolledOn?.message}>
              <Controller
                control={form.control}
                name="enrolledOn"
                render={({ field }) => <DateInput value={field.value} onChange={field.onChange} onBlur={field.onBlur} />}
              />
            </Field>
            <Field label="Фінансування" error={errors.funding?.message}>
              <Controller
                control={form.control}
                name="funding"
                render={({ field }) => (
                  <Select<string>
                    value={field.value}
                    onValueChange={field.onChange}
                    options={[{ value: NO_FUNDING, label: 'Не вказано' }, ...FUNDINGS.map((f) => ({ value: f, label: FUNDING_LABEL[f] }))]}
                  />
                )}
              />
            </Field>
            <Field label="Наказ" error={errors.orderRef?.message} hint="Напр., № 101-к від 28.08.2026">
              <Input {...form.register('orderRef')} autoComplete="off" />
            </Field>
          </fieldset>
        )}

        <Field label="Примітка" error={errors.note?.message}>
          <Textarea {...form.register('note')} rows={2} />
        </Field>
        <Controller
          control={form.control}
          name="needsReview"
          render={({ field }) => (
            <Checkbox
              checked={field.value}
              onCheckedChange={(checked) => field.onChange(checked === true)}
              label="Перевірити дані"
              description="Позначка для себе: щось у даних треба звірити з наказом чи особовою справою."
            />
          )}
        />
      </form>
    </FormDialog>
  );
}
