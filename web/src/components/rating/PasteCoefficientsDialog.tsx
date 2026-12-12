import { ClipboardPaste } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import type { RatingCoefficientRow } from '@/api/rating';
import type { Uuid } from '@/api/types';
import { Button, Dialog, DialogContent, DialogTrigger, Field, Textarea } from '@/components/ui';
import { countLabel } from '@/lib/labels';
import { coefficientText } from './labels';
import { parsePastedCoefficients } from './paste';

const VALUE_FORMS = ['коефіцієнт', 'коефіцієнти', 'коефіцієнтів'] as const;

export interface PasteCoefficientsDialogProps {
  rows: readonly RatingCoefficientRow[];
  onApply: (values: Map<Uuid, number>) => void;
  disabled?: boolean;
}

/**
 * «Вставити з таблиці»: the admin copies two columns (discipline, coefficient) or one column of numbers from Google
 * Sheets and sees what matched before anything goes into the list. Nothing is saved here.
 */
export function PasteCoefficientsDialog({ rows, onApply, disabled = false }: PasteCoefficientsDialogProps) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const result = useMemo(() => parsePastedCoefficients(text, rows), [text, rows]);
  const summaryId = useId();
  const count = result.values.length;

  const close = (next: boolean) => {
    setOpen(next);
    if (!next) setText('');
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogTrigger asChild>
        <Button disabled={disabled} iconStart={<ClipboardPaste aria-hidden="true" className="size-4" />}>
          Вставити з таблиці
        </Button>
      </DialogTrigger>
      <DialogContent
        title="Вставити коефіцієнти"
        size="md"
        footer={
          <>
            <Button onClick={() => close(false)}>Скасувати</Button>
            <Button
              variant="primary"
              disabled={count === 0}
              onClick={() => {
                onApply(new Map(result.values.map((v) => [v.disciplineId, v.coefficient])));
                close(false);
              }}
            >
              {count > 0 ? `Підставити ${countLabel(count, VALUE_FORMS)}` : 'Підставити'}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <Field label="Стовпці «Дисципліна» і «Коефіцієнт» з Google Таблиць" hint="Або один стовпець чисел у порядку списку.">
            <Textarea
              value={text}
              onChange={(event) => setText(event.target.value)}
              rows={6}
              autoFocus
              spellCheck={false}
              aria-describedby={summaryId}
              placeholder={'Компʼютерні мережі\t0,6\nБази даних\t0,4'}
            />
          </Field>
          <div id={summaryId} aria-live="polite" className="flex flex-col gap-3">
            {text.trim() === '' ? null : count === 0 && result.problems.length === 0 ? (
              <p className="text-ui text-secondary">Тут немає коефіцієнтів.</p>
            ) : (
              <>
                {count > 0 ? (
                  <div className="flex flex-col gap-1">
                    <p className="text-ui font-[650] text-primary">
                      {result.mode === 'names' ? 'Знайдено за назвами' : 'За порядком списку'}: {countLabel(count, VALUE_FORMS)}
                    </p>
                    <ul className="flex flex-col divide-y divide-[var(--border-color-separator)]">
                      {result.values.map((value) => (
                        <li key={value.disciplineId} className="flex items-baseline justify-between gap-3 py-1.5">
                          <span className="min-w-0 truncate text-ui text-primary">{value.disciplineName}</span>
                          <span className="figures text-ui text-primary">{coefficientText(value.coefficient)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {result.problems.length > 0 ? (
                  <div className="flex flex-col gap-1">
                    <p className="text-ui font-[650] text-danger">Не підставимо: {countLabel(result.problems.length, ['рядок', 'рядки', 'рядків'])}</p>
                    <ul className="flex flex-col gap-1">
                      {result.problems.map((problem) => (
                        <li key={problem.line} className="text-caption text-secondary text-pretty">
                          <span className="figures text-primary">Рядок {problem.line}:</span> {problem.message}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
