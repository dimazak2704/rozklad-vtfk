import { useId, useState } from 'react';
import { useSetGradeScale } from '@/api/gradebook';
import { ApiError } from '@/api/errors';
import type { GradebookScaleDto, GradeScale, Uuid } from '@/api/types';
import { Button, Dialog, DialogContent, notify, RadioGroup } from '@/components/ui';
import { GRADE_SCALE_LABEL } from './grid-model';

/** «Типова» у виборі: шкала журналу не своя, а з дисципліни чи коледжу (`gradeScale: null`). */
const INHERIT = 'INHERIT';
type Choice = GradeScale | typeof INHERIT;

const SOURCE_TEXT: Readonly<Record<GradebookScaleDto['source'], string>> = {
  GRADEBOOK: 'обрано для цього журналу',
  DISCIPLINE: 'типова шкала дисципліни',
  COLLEGE: 'типова шкала коледжу',
};

export interface GradeScaleDialogProps {
  gradebookId: Uuid;
  scale: GradebookScaleDto;
  /** Причина для ADMIN (`useGradebookWriter.withReason`): запитує її, якщо треба, і викликає дію з нею. */
  withReason: (run: (reason: string | null) => void) => void;
  onClose: () => void;
}

/**
 * Шкала оцінок журналу (OWNER-FEEDBACK D-F1): 5, 12 чи 100 балів або типова. Власник обирає, поки в журналі немає
 * оцінок; пізніше — лише адміністратор із причиною, і тільки якщо всі оцінки вкладаються в нову шкалу.
 */
export function GradeScaleDialog({ gradebookId, scale, withReason, onClose }: GradeScaleDialogProps) {
  const formId = useId();
  const save = useSetGradeScale(gradebookId);
  const initial: Choice = scale.source === 'GRADEBOOK' ? scale.scale : INHERIT;
  const [choice, setChoice] = useState<Choice>(initial);
  const [error, setError] = useState<string | null>(null);
  const locked = !scale.changeable;

  const submit = () => {
    setError(null);
    const run = (reason: string | null) => {
      void (async () => {
        try {
          const saved = await save.mutateAsync({ gradeScale: choice === INHERIT ? null : choice, version: scale.version, reason });
          notify.success(`Шкала журналу: ${saved.min}–${saved.max}`);
          onClose();
        } catch (failure) {
          if (failure instanceof ApiError && failure.isConflict) {
            setError('Журнал щойно змінився. Перевірте шкалу ще раз і збережіть.');
            return;
          }
          setError(failure instanceof Error ? failure.message : 'Шкалу не змінено.');
        }
      })();
    };
    withReason(run);
  };

  const options = [
    ...(['FIVE', 'TWELVE', 'HUNDRED'] as const).map((value) => ({ value, label: GRADE_SCALE_LABEL[value] })),
    {
      value: INHERIT,
      label: 'Типова',
      description: scale.source === 'GRADEBOOK' ? 'Як у дисципліни чи коледжу.' : `Зараз ${scale.min}–${scale.max}: ${SOURCE_TEXT[scale.source]}.`,
    },
  ] satisfies ReadonlyArray<{ value: Choice; label: string; description?: string }>;

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent
        size="sm"
        title="Шкала оцінок"
        description={`Зараз ${scale.min}–${scale.max}, ${SOURCE_TEXT[scale.source]}.`}
        footer={
          locked ? (
            <Button variant="secondary" onClick={onClose}>
              Закрити
            </Button>
          ) : (
            <>
              <Button variant="secondary" onClick={onClose}>
                Скасувати
              </Button>
              <Button type="submit" form={formId} variant="primary" disabled={choice === initial || save.isPending}>
                {save.isPending ? 'Зберігаємо…' : 'Зберегти'}
              </Button>
            </>
          )
        }
      >
        <form
          id={formId}
          noValidate
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          {locked ? (
            <p className="text-ui text-secondary">У журналі вже є оцінки, тож шкалу змінює адміністратор із зазначенням причини.</p>
          ) : (
            <>
              <RadioGroup aria-label="Шкала оцінок" value={choice} onValueChange={setChoice} options={options} />
              {scale.hasGrades ? (
                <p className="text-caption text-secondary">Усі оцінки журналу мають вкластися в нову шкалу, інакше її не змінить.</p>
              ) : (
                <p className="text-caption text-secondary">Поки оцінок немає, шкалу можна змінювати вільно.</p>
              )}
            </>
          )}
          {error ? (
            <p role="alert" className="text-caption text-danger">
              {error}
            </p>
          ) : null}
        </form>
      </DialogContent>
    </Dialog>
  );
}
