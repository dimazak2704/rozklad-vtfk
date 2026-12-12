import type { GradebookEntryDto, GradebookLabelDto, GradebookMarkDto } from '@/api/types';
import { cn } from '@/lib/cn';
import { tokenText } from '../grid-model';

/** Що показати в рядку: оцінка й позначка, стан запису. */
export interface CellShown {
  entry: GradebookEntryDto | undefined;
  mark: GradebookMarkDto | undefined;
  label: GradebookLabelDto | undefined;
  pending: boolean;
  failed: boolean;
}

/** «5 н» праворуч у рядку; поки пишеться — притушено, не записане — червоне слово, а не лише колір. */
export function CellValueText({ entry, mark, pending, failed }: Pick<CellShown, 'entry' | 'mark' | 'pending' | 'failed'>) {
  if (failed) return <span className="shrink-0 text-caption font-[650] text-danger">не записано</span>;
  if (!entry || (entry.grade === null && !mark)) return <span className="shrink-0 text-ui text-muted">—</span>;
  return (
    <span className={cn('flex shrink-0 items-baseline gap-1.5 text-cell transition-opacity duration-150', pending && 'opacity-55')}>
      {entry.grade !== null ? <span className="text-primary figures">{entry.grade}</span> : null}
      {entry.grade !== null && mark ? ' ' : null}
      {mark ? <span className={tokenText(mark.colorToken)}>{mark.code}</span> : null}
    </span>
  );
}

/** Мітка й коментар клітинки під іменем (чи датою): видно, чому стоїть «н» або що треба донести. */
export function CellNote({ entry, label }: Pick<CellShown, 'entry' | 'label'>) {
  if (!entry?.comment && !label) return null;
  return (
    <span className="text-caption text-secondary [overflow-wrap:anywhere]">
      {label ? (
        <span className="inline-flex items-center gap-1">
          <span aria-hidden="true" className={cn('size-2 rounded-full bg-current', tokenText(label.colorToken))} />
          {label.name}
        </span>
      ) : null}
      {label && entry?.comment ? ', ' : null}
      {entry?.comment}
    </span>
  );
}
