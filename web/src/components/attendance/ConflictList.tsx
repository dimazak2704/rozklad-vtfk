import type { NowStudentDto } from '@/api/attendance';
import type { GradebookEntryDto, GradebookMarkDto } from '@/api/types';
import { Button } from '@/components/ui';
import type { QueuedOp } from '@/lib/offline';

export interface ConflictListProps {
  /** Дії пари в конфлікті чи відхилені сервером. */
  ops: readonly QueuedOp[];
  students: readonly NowStudentDto[];
  marks: readonly GradebookMarkDto[];
  onKeepMine: (op: QueuedOp) => void;
  onDiscard: (op: QueuedOp) => void;
}

function valueText(code: string | null): string {
  return code === null ? 'присутній' : `«${code}»`;
}

function serverValue(entry: GradebookEntryDto | null | undefined, marks: readonly GradebookMarkDto[]): string {
  if (!entry?.markId) return 'присутній';
  const code = marks.find((mark) => mark.id === entry.markId)?.code;
  return code ? `«${code}»` : 'інша позначка';
}

/**
 * Що потребує рішення викладача: клітинку тим часом змінив хтось інший (обидва значення поруч) або сервер не
 * прийняв відмітку (з його причиною). Сама черга такі дії більше не надсилає.
 */
export function ConflictList({ ops, students, marks, onKeepMine, onDiscard }: ConflictListProps) {
  if (ops.length === 0) return null;
  const names = new Map(students.map((row) => [`${row.columnId}:${row.student.id}`, row.student.fullName]));
  return (
    <section aria-labelledby="rc-conflicts" className="flex flex-col gap-2">
      <h2 id="rc-conflicts" className="text-heading font-bold text-primary">
        Потрібне ваше рішення
      </h2>
      <ul className="flex flex-col divide-y divide-separator border-y border-separator">
        {ops.map((op) => {
          const name = names.get(op.key) ?? 'Студент цієї пари';
          return (
            <li key={op.key} className="flex flex-col gap-2 py-3">
              <p className="text-ui text-primary">
                <span className="font-[650]">{name}</span>
                {op.state === 'conflict' ? (
                  <>
                    {' — '}ви поставили {valueText(op.markCode)}, а в журналі вже {serverValue(op.current, marks)}
                    {op.current?.updatedBy ? ` (${op.current.updatedBy})` : ''}.
                  </>
                ) : (
                  <>
                    {' — '}
                    {valueText(op.markCode)} не збережено: {op.problem?.detail ?? 'сервер не прийняв відмітку.'}
                  </>
                )}
              </p>
              <div className="flex flex-wrap gap-2">
                {op.state === 'conflict' ? (
                  <>
                    <Button size="sm" variant="secondary" onClick={() => onKeepMine(op)}>
                      Залишити моє
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => onDiscard(op)}>
                      Як у журналі
                    </Button>
                  </>
                ) : (
                  <Button size="sm" variant="secondary" onClick={() => onDiscard(op)}>
                    Прибрати
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
