import { zodResolver } from '@hookform/resolvers/zod';
import { useId, useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { z } from 'zod';
import { useCatalogOptions } from '@/api/catalog';
import { useChangeMembership } from '@/api/contingent';
import type { MembershipAction, StudentDto } from '@/api/types';
import { DateInput } from '@/components/calendar/DateInput';
import { applyServerErrors, blankToNull } from '@/components/catalog/forms';
import { FormAlert, FormDialog } from '@/components/catalog/FormParts';
import { Combobox, Field, Input, RadioGroup } from '@/components/ui';
import { addDays, formatNumericDate, isIsoDate, todayInKyiv } from '@/lib/date';
import { trackFinal } from '@/lib/undo/actions';
import { ACTION_DATE_LABEL, ACTION_DONE, ACTION_LABEL, actionsFor, needsGroup } from './labels';

const schema = z.object({
  action: z.enum(['ENROLL', 'TRANSFER', 'LEAVE', 'EXPEL', 'RETURN']),
  groupId: z.string().nullable(),
  date: z.string().refine((value) => isIsoDate(value), 'Дата у форматі дд.мм.рррр'),
  orderRef: z.string().trim().max(100, 'Не довше за 100 символів'),
});
type Values = z.infer<typeof schema>;
const FIELDS = ['action', 'groupId', 'date', 'orderRef'] as const;

interface MembershipDialogProps {
  student: StudentDto;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Зміна навчання студента: переведення, академвідпустка, відрахування, поновлення чи зарахування. Дата — перший
 * день нового стану, попередній період закривається напередодні. Відмову за правилами пояснює сервер.
 */
export function MembershipDialog({ student, open, onOpenChange }: MembershipDialogProps) {
  const formId = useId();
  const change = useChangeMembership(student.id);
  const groups = useCatalogOptions('groups');
  const actions = actionsFor(student.status);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      action: actions[0] ?? 'ENROLL',
      // поновлюють зазвичай у ту саму групу
      groupId: student.status === 'STUDYING' ? null : (student.group?.id ?? null),
      date: todayInKyiv(),
      orderRef: '',
    },
  });
  const { errors, isDirty } = form.formState;
  const action = useWatch({ control: form.control, name: 'action' });
  const date = useWatch({ control: form.control, name: 'date' });
  const withGroup = needsGroup(action);
  const closesCurrent = student.status === 'STUDYING' && student.group && isIsoDate(date);

  const submit = form.handleSubmit(async (data) => {
    setFormError(null);
    if (needsGroup(data.action) && !data.groupId) {
      form.setError('groupId', { type: 'required', message: 'Оберіть групу' });
      return;
    }
    try {
      const detail = await change.mutateAsync({
        action: data.action,
        groupId: needsGroup(data.action) ? data.groupId : null,
        date: data.date,
        orderRef: blankToNull(data.orderRef),
      });
      const target = needsGroup(data.action) ? groups.items?.find((g) => g.id === data.groupId)?.code : undefined;
      // історію навчання не стирають: помилковий запис виправляє нова дія
      trackFinal(
        `${ACTION_DONE[data.action]}: ${detail.student.shortName}${target ? ` → ${target}` : ''} з ${formatNumericDate(data.date)}`,
        'Історія навчання лише доповнюється: помилку виправляє нова дія в картці студента.',
      );
      onOpenChange(false);
    } catch (error) {
      setFormError(applyServerErrors(error, form.setError, FIELDS));
    }
  });

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Навчання: ${student.shortName}`}
      description={student.group ? `Зараз: ${student.group.code}.` : undefined}
      formId={formId}
      submitLabel="Зберегти зміну"
      pending={change.isPending}
      dirty={isDirty}
    >
      <form id={formId} noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-4">
        <FormAlert message={formError} />
        {actions.length > 1 ? (
          <Controller
            control={form.control}
            name="action"
            render={({ field }) => (
              <RadioGroup<MembershipAction>
                legend="Що сталося"
                value={field.value}
                onValueChange={field.onChange}
                options={actions.map((a) => ({ value: a, label: ACTION_LABEL[a] }))}
              />
            )}
          />
        ) : (
          <p className="text-ui font-semibold text-primary">{ACTION_LABEL[action]}</p>
        )}
        {withGroup ? (
          <Field label={action === 'TRANSFER' ? 'Нова група' : 'Група'} required error={errors.groupId?.message}>
            <Controller
              control={form.control}
              name="groupId"
              render={({ field }) => (
                <Combobox
                  value={field.value}
                  onValueChange={field.onChange}
                  options={(groups.items ?? [])
                    .filter((g) => action !== 'TRANSFER' || g.id !== student.group?.id)
                    .map((g) => ({ value: g.id, label: g.code, description: `${g.course} курс` }))}
                  placeholder="Оберіть групу"
                  searchPlaceholder="Код: 4КІ1 або 4ki1"
                  loading={groups.isPending}
                />
              )}
            />
          </Field>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={ACTION_DATE_LABEL[action]}
            required
            error={errors.date?.message}
            hint={closesCurrent ? `Період у ${student.group?.code} закінчиться ${formatNumericDate(addDays(date, -1))}.` : undefined}
          >
            <Controller
              control={form.control}
              name="date"
              render={({ field }) => <DateInput value={field.value} onChange={field.onChange} onBlur={field.onBlur} />}
            />
          </Field>
          <Field label="Наказ" error={errors.orderRef?.message} hint="Напр., № 214-к від 02.10.2026">
            <Input {...form.register('orderRef')} autoComplete="off" />
          </Field>
        </div>
      </form>
    </FormDialog>
  );
}
