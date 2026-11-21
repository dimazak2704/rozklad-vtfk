import { useId, useState } from 'react';
import { useSaveLessonTopic } from '@/api/gradebook';
import type { GradebookColumnDto, GradebookLessonLogDto, Uuid } from '@/api/types';
import { ApiError } from '@/api/errors';
import { Button, Dialog, DialogContent, Field, notify, Textarea } from '@/components/ui';
import { columnTitle, lessonTopic, TOPIC_MAX } from './grid-model';

export interface LessonTopicDialogProps {
  gradebookId: Uuid;
  column: GradebookColumnDto;
  /** Поточний запис про пару (живий, з кешу журналу): з нього версія для оптимістичного блокування. */
  log: GradebookLessonLogDto | undefined;
  /** Причина для ADMIN (`writeNeedsReason`), інакше null. */
  reason: string | null;
  onClose: () => void;
}

/**
 * Тема пари (OWNER-FEEDBACK D-F3): вільний текст до 500 символів. Порожнє поле прибирає тему. Якщо тему тим
 * часом змінив хтось інший (409), діалог лишається відкритим з набраним текстом і показує тему з журналу.
 */
export function LessonTopicDialog({ gradebookId, column, log, reason, onClose }: LessonTopicDialogProps) {
  const formId = useId();
  const save = useSaveLessonTopic(gradebookId);
  const [opened] = useState(() => lessonTopic(log));
  const [text, setText] = useState(opened ?? '');
  const [error, setError] = useState<string | null>(null);
  const length = text.trim().length;
  const tooLong = length > TOPIC_MAX;
  const current = lessonTopic(log);
  // хтось змінив тему, поки діалог відкритий: людина бачить обидва тексти й вирішує сама
  const changedMeanwhile = current !== opened;

  const submit = async () => {
    if (tooLong) return;
    setError(null);
    try {
      await save.mutateAsync({ columnId: column.id, body: { topic: text.trim() || null, version: log?.version ?? null, reason } });
      notify.success(text.trim() ? `Тему пари збережено: ${columnTitle(column)}` : `Тему пари прибрано: ${columnTitle(column)}`);
      onClose();
    } catch (failure) {
      if (failure instanceof ApiError && failure.isConflict) {
        setError('Тему щойно змінив хтось інший. Перевірте її нижче й збережіть свій текст ще раз, якщо він кращий.');
        return;
      }
      setError(failure instanceof Error ? failure.message : 'Тему не збережено.');
    }
  };

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent
        size="sm"
        title="Тема пари"
        description={columnTitle(column)}
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>
              Скасувати
            </Button>
            <Button type="submit" form={formId} variant="primary" disabled={tooLong || save.isPending}>
              {save.isPending ? 'Зберігаємо…' : text.trim() === '' && opened ? 'Прибрати тему' : 'Зберегти'}
            </Button>
          </>
        }
      >
        <form
          id={formId}
          noValidate
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <Field
            label="Тема"
            hint={`${length} з ${TOPIC_MAX} символів.`}
            error={tooLong ? `Не більше ${TOPIC_MAX} символів` : undefined}
          >
            <Textarea value={text} onChange={(event) => setText(event.target.value)} rows={3} autoFocus />
          </Field>
          {changedMeanwhile ? (
            <p className="text-caption text-secondary">
              Зараз у журналі: <span className="text-primary">{current ? `«${current}»` : 'тему прибрано'}</span>
            </p>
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
