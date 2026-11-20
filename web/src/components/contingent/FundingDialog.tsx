import { zodResolver } from '@hookform/resolvers/zod';
import { useId, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';
import { useDeleteFunding, useSetFunding } from '@/api/contingent';
import { qk } from '@/api/queryKeys';
import type { FundingDto, StudentDto, StudentFunding } from '@/api/types';
import { DateInput } from '@/components/calendar/DateInput';
import { applyServerErrors } from '@/components/catalog/forms';
import { FormAlert, FormDialog } from '@/components/catalog/FormParts';
import { Field, RadioGroup } from '@/components/ui';
import { formatNumericDate, isIsoDate, todayInKyiv } from '@/lib/date';
import { track } from '@/lib/undo/actions';
import { FUNDING_LABEL, FUNDINGS } from './labels';

const schema = z.object({
  funding: z.enum(['REGIONAL_ORDER', 'CONTRACT', 'OTHER'], { error: 'Оберіть фінансування' }),
  validFrom: z.string().refine((value) => isIsoDate(value), 'Дата у форматі дд.мм.рррр'),
});
type Values = z.infer<typeof schema>;

interface FundingDialogProps {
  student: StudentDto;
  history: readonly FundingDto[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Фінансування з дати: діє до наступного запису. Запис на ту саму дату замінюється, тож «Скасувати» повертає
 * попереднє значення на цю дату або прибирає новий запис.
 */
export function FundingDialog({ student, history, open, onOpenChange }: FundingDialogProps) {
  const formId = useId();
  const set = useSetFunding(student.id);
  const remove = useDeleteFunding(student.id);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { funding: student.funding === 'CONTRACT' ? 'REGIONAL_ORDER' : 'CONTRACT', validFrom: todayInKyiv() },
  });
  const { errors, isDirty } = form.formState;

  const submit = form.handleSubmit(async (data) => {
    setFormError(null);
    const replaced = history.find((f) => f.validFrom === data.validFrom) ?? null;
    try {
      const detail = await set.mutateAsync(data);
      const created = detail.funding.find((f) => f.validFrom === data.validFrom);
      const ref = { id: created?.id };
      track({
        label: `${student.shortName}: ${FUNDING_LABEL[data.funding].toLocaleLowerCase('uk')} з ${formatNumericDate(data.validFrom)}`,
        invalidate: [qk.contingent.all],
        undo: async () => {
          if (replaced) await set.mutateAsync({ funding: replaced.funding, validFrom: replaced.validFrom });
          else if (ref.id) await remove.mutateAsync(ref.id);
        },
        redo: async () => {
          const again = await set.mutateAsync(data);
          ref.id = again.funding.find((f) => f.validFrom === data.validFrom)?.id;
        },
      });
      onOpenChange(false);
    } catch (error) {
      setFormError(applyServerErrors(error, form.setError, ['funding', 'validFrom']));
    }
  });

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Фінансування: ${student.shortName}`}
      description="Нове значення діє з дати й до наступного запису: рейтинг рахує його саме так."
      formId={formId}
      submitLabel="Зберегти"
      pending={set.isPending}
      dirty={isDirty}
      size="sm"
    >
      <form id={formId} noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-4">
        <FormAlert message={formError} />
        <Controller
          control={form.control}
          name="funding"
          render={({ field }) => (
            <RadioGroup<StudentFunding>
              legend="Фінансування"
              value={field.value}
              onValueChange={field.onChange}
              options={FUNDINGS.map((f) => ({ value: f, label: FUNDING_LABEL[f] }))}
            />
          )}
        />
        <Field label="Діє з" required error={errors.validFrom?.message}>
          <Controller
            control={form.control}
            name="validFrom"
            render={({ field }) => <DateInput value={field.value} onChange={field.onChange} onBlur={field.onBlur} />}
          />
        </Field>
      </form>
    </FormDialog>
  );
}
