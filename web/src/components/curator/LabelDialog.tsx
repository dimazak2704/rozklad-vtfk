import { useId, useMemo, useState } from 'react';
import { useAssignLabel, type CuratorStudent, type LabelOptionDto, type StudentLabelDto } from '@/api/curator';
import { isApiError } from '@/api/errors';
import type { SemesterRef, Uuid } from '@/api/types';
import { DateInput } from '@/components/calendar/DateInput';
import { FormAlert, FormDialog } from '@/components/catalog/FormParts';
import { Field, notify, Select } from '@/components/ui';
import { isIsoDate } from '@/lib/date';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  groupId: Uuid;
  semester: SemesterRef;
  student: CuratorStudent;
  options: LabelOptionDto[];
  /** Мітки студента, що вже стоять у всіх журналах групи: їх не пропонуємо вдруге. */
  current: StudentLabelDto[];
}

/**
 * Мітка студента в усіх журналах групи («Староста», «Індивідуальний графік»). Діє з початку семестру; кінець
 * необов'язковий. Мітка з'являється в легенді кожного журналу групи.
 */
export function LabelDialog({ open, onOpenChange, groupId, semester, student, options, current }: Props) {
  const formId = useId();
  const assign = useAssignLabel(groupId);
  const taken = useMemo(() => new Set(current.filter((l) => l.groupWide).map((l) => l.labelId)), [current]);
  const choices = useMemo(
    () => options.map((o) => ({ value: o.id, label: o.name, description: o.visibleToStudent ? `${o.meaning ?? ''} · бачить студент`.replace(/^ · /, '') : (o.meaning ?? undefined), disabled: taken.has(o.id) })),
    [options, taken],
  );
  const [labelId, setLabelId] = useState<Uuid | null>(null);
  const [validTo, setValidTo] = useState<string>('');
  const [errors, setErrors] = useState<{ labelId?: string; validTo?: string; form?: string }>({});

  const close = (next: boolean) => {
    if (!next) {
      setLabelId(null);
      setValidTo('');
      setErrors({});
    }
    onOpenChange(next);
  };

  const submit = async () => {
    if (!labelId) {
      setErrors({ labelId: 'Оберіть мітку.' });
      return;
    }
    if (validTo && !isIsoDate(validTo)) {
      setErrors({ validTo: 'Дата у форматі ДД.ММ.РРРР.' });
      return;
    }
    setErrors({});
    try {
      const saved = await assign.mutateAsync({ studentId: student.id, labelId, semesterId: semester.id, validFrom: null, validTo: validTo || null });
      notify.success(`Мітку «${saved.name}» додано в усі журнали групи`);
      close(false);
    } catch (error) {
      if (isApiError(error)) {
        const field = (name: string) => error.errors.find((e) => e.field === name)?.message;
        const labelError = field('labelId');
        const toError = field('validTo') ?? field('validFrom');
        setErrors({ labelId: labelError, validTo: toError, form: labelError || toError ? undefined : error.message });
      } else {
        setErrors({ form: 'Не вдалося додати мітку. Спробуйте ще раз.' });
      }
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={close}
      title="Мітка в журналах групи"
      description={student.fullName}
      formId={formId}
      submitLabel="Додати"
      pending={assign.isPending}
      dirty={labelId !== null || validTo !== ''}
      size="sm"
    >
      <form
        id={formId}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
        className="flex flex-col gap-4"
      >
        <FormAlert message={errors.form ?? null} />
        <Field label="Мітка" error={errors.labelId} required>
          <Select value={labelId} onValueChange={setLabelId} options={choices} placeholder="Оберіть мітку" />
        </Field>
        <Field label="Діє до" hint="Порожньо — до кінця семестру." error={errors.validTo}>
          <DateInput value={validTo} onChange={setValidTo} min={semester.startsOn} max={semester.endsOn} />
        </Field>
      </form>
    </FormDialog>
  );
}
