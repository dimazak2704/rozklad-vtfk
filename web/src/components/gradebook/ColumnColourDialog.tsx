import { Check } from 'lucide-react';
import { useId, useState } from 'react';
import { useSetColumnColour } from '@/api/gradebook';
import type { ColumnColour, GradebookColumnDto, Uuid } from '@/api/types';
import { ApiError } from '@/api/errors';
import { Button, Dialog, DialogContent, Field, Input, notify } from '@/components/ui';
import { cn } from '@/lib/cn';
import { COLOUR_MEANING_MAX, COLUMN_COLOUR_LABEL, COLUMN_COLOURS, columnColour, columnTitle, knownColourMeaning } from './grid-model';
import './column-colours.css';

export interface ColumnColourDialogProps {
  gradebookId: Uuid;
  column: GradebookColumnDto;
  /** Усі стовпці журналу: звідси пояснення, яке колір уже має. */
  columns: readonly GradebookColumnDto[];
  /** Причина для ADMIN (`writeNeedsReason`), інакше null. */
  reason: string | null;
  onClose: () => void;
}

/**
 * «Колір стовпця»: вісім тонів палітри й «Без кольору», як рядок кольорів заливки в Sheets, і необовʼязкове
 * пояснення для легенди («контрольні роботи»). Колір лише групує стовпці; що він означає, легенда пише словами.
 */
export function ColumnColourDialog({ gradebookId, column, columns, reason, onClose }: ColumnColourDialogProps) {
  const formId = useId();
  const save = useSetColumnColour(gradebookId);
  const initial = columnColour(column);
  const [colour, setColour] = useState<ColumnColour | null>(initial);
  const [meaning, setMeaning] = useState(column.colourMeaning ?? '');
  const [meaningTouched, setMeaningTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tooLong = meaning.trim().length > COLOUR_MEANING_MAX;

  const pick = (next: ColumnColour | null) => {
    setColour(next);
    setError(null);
    // пояснення, яке цей колір уже має в журналі, підставляється, поки людина свого не написала
    if (!meaningTouched && next) setMeaning(knownColourMeaning(columns, next) ?? '');
  };

  const submit = async () => {
    if (tooLong) return;
    setError(null);
    try {
      await save.mutateAsync({
        columnId: column.id,
        body: { kind: column.kind, colour: colour ?? '', colourMeaning: colour ? meaning.trim() : '', version: column.version, reason },
      });
      notify.success(colour ? `Стовпець «${columnTitle(column)}»: ${COLUMN_COLOUR_LABEL[colour].toLowerCase()}` : `Колір стовпця «${columnTitle(column)}» прибрано`);
      onClose();
    } catch (failure) {
      if (failure instanceof ApiError && failure.isConflict) {
        setError('Стовпець щойно змінив хтось інший. Журнал оновлено — оберіть колір ще раз.');
        return;
      }
      setError(failure instanceof Error ? failure.message : 'Колір не збережено.');
    }
  };

  const options: Array<ColumnColour | null> = [null, ...COLUMN_COLOURS];
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent
        size="sm"
        title="Колір стовпця"
        description={columnTitle(column)}
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>
              Скасувати
            </Button>
            <Button type="submit" form={formId} variant="primary" disabled={tooLong || save.isPending}>
              {save.isPending ? 'Зберігаємо…' : 'Зберегти'}
            </Button>
          </>
        }
      >
        <form
          id={formId}
          noValidate
          className="flex flex-col gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-ui font-[650] text-primary">Заливка шапки й клітинок</legend>
            <div className="grid grid-cols-3 gap-2">
              {options.map((option) => {
                const checked = option === colour;
                const name = option ? COLUMN_COLOUR_LABEL[option] : 'Без кольору';
                return (
                  <label
                    key={option ?? 'none'}
                    data-colour={option ?? undefined}
                    className={cn(
                      'relative flex min-h-14 cursor-pointer flex-col items-center justify-center gap-1 rounded-control border px-1 py-1.5 text-center text-caption text-secondary',
                      'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus',
                      checked ? 'border-strong text-primary' : 'border-default hover-fine:bg-hover',
                    )}
                  >
                    <input type="radio" name={`${formId}-colour`} className="sr-only" checked={checked} onChange={() => pick(option)} />
                    <span
                      aria-hidden="true"
                      className={cn(
                        'flex size-6 items-center justify-center rounded-[4px] border',
                        option ? 'gb-tint-head border-transparent' : 'hatch border-default bg-surface',
                      )}
                    >
                      {option ? <span className="gb-tint-mark size-3 rounded-[2px]" /> : null}
                    </span>
                    <span className="flex items-center gap-1">
                      {checked ? <Check aria-hidden="true" className="size-3.5" /> : null}
                      {name}
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
          {colour ? (
            <Field
              label="Що означає колір"
              hint={`Для легенди під журналом, до ${COLOUR_MEANING_MAX} символів. Без пояснення колір лише виділяє стовпець.`}
              error={tooLong ? `Не більше ${COLOUR_MEANING_MAX} символів` : undefined}
            >
              <Input
                value={meaning}
                placeholder="Наприклад, контрольні роботи"
                onChange={(event) => {
                  setMeaningTouched(true);
                  setMeaning(event.target.value);
                }}
              />
            </Field>
          ) : null}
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
